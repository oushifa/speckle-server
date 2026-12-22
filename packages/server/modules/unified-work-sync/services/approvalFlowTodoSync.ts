import axios from 'axios'
import crs from 'crypto-random-string'
import { db } from '@/db/knex'
import { BadRequestError } from '@/modules/shared/errors'
import {
  ApprovalFlowActions,
  ApprovalFlowInstances,
  ApprovalFlowInstanceSteps,
  Streams,
  UnifiedWorkSyncRecords,
  Users
} from '@/modules/core/dbSchema'
import { ApprovalFlowActionType } from '@/modules/flow/repositories/approvalFlows'
import {
  UnifiedWorkSyncStatus,
  type UnifiedWorkSyncRecord,
  deleteUnifiedWorkSyncRecordFactory,
  upsertUnifiedWorkSyncRecordFactory
} from '@/modules/unified-work-sync/repositories/unifiedWorkSyncRecords'
import {
  getUnifiedWorkSyncHost,
  getUnifiedWorkSyncSystemCode,
  getUnifiedWorkSyncToken
} from '@/modules/shared/helpers/envHelper'
import {
  REQUEST_TIMEOUT_MS,
  buildPublicRouteLink,
  extractToken,
  formatErrorDetails,
  getAuthToken,
  getCachedAuthToken,
  getSyncConfig,
  isRecord,
  isRemoveSuccess,
  isUnifiedWorkSyncEnabled,
  pushUnifiedWorkItem,
  removeUnifiedWorkItem,
  resolveExternalUserCode,
  unifiedWorkSyncLogger,
  type ExternalUserRow,
  type UnifiedWorkPushPayload,
  type UnifiedWorkReviewer,
  type UnifiedWorkSyncResult,
  type UnifiedWorkTaskMeta
} from '@/modules/unified-work-sync/services/unifiedWorkClient'

export type {
  UnifiedWorkReviewer,
  UnifiedWorkPushPayload,
  UnifiedWorkTaskMeta,
  UnifiedWorkSyncResult
}

const SYNC_DEBOUNCE_MS = 500
const SYNC_RETRY_DELAY_MS = 2000
const START_STEP_INDEX = 0
const TERMINAL_INSTANCE_STATUSES = new Set(['APPROVED', 'REJECTED', 'CANCELED'])

const pendingSyncTimers = new Map<string, ReturnType<typeof setTimeout>>()

type ApprovalFlowInstanceRow = {
  id: string
  projectId: string | null
  resourceType: string
  resourceId: string | null
  formData: Record<string, unknown> | null
  flowSnapshot: Record<string, unknown> | null
  status: string
  currentStep: number
  createdBy: string
  createdAt: Date
  updatedAt: Date
}

type ApprovalFlowInstanceStepRow = {
  id: string
  name: string
  stepIndex: number
  status: string
  approverIds: string[]
  approvedByIds: string[]
  startedAt: Date | null
  dueAt: Date | null
  completedAt: Date | null
}

type UserRow = ExternalUserRow

export type InstanceSnapshot = {
  instance: ApprovalFlowInstanceRow
  steps: ApprovalFlowInstanceStepRow[]
  projectName: string | null
  userMap: Map<string, UserRow>
  flowName: string | null
  templateId: string | null
  /**
   * 仅用于恢复上线前旧版转办动作中产生的历史审批人旧格式 taskId，以便清理存量残留待办。
   */
  historicalApproverTaskIds: string[]
  /**
   * unified_work_sync_records 中为该实例记录过的 taskId（含存量旧格式），用于清理残留待办。
   */
  recordedTaskIds: string[]
}

export type UnifiedWorkDesiredItem = {
  payload: UnifiedWorkPushPayload
  meta: UnifiedWorkTaskMeta
}

export type UnifiedWorkSkippedItem = {
  meta: UnifiedWorkTaskMeta
  errorType: string
  errorMessage: string
}

const toIsoString = (date: Date | null | undefined) => {
  if (!date) return ''
  return date.toISOString()
}

export const buildTaskId = (instanceId: string) => `SPK-${instanceId}`

const buildLegacyTaskId = (instanceId: string, stepIndex: number, assigneeId: string) =>
  `SPK-${instanceId}-S${stepIndex}-${assigneeId}`

const getFormResource = (resourceId: string | null | undefined) => {
  if (!resourceId) return null
  const separatorIndex = resourceId.indexOf(':')
  if (separatorIndex === -1) return null

  const formTable = resourceId.slice(0, separatorIndex)
  const formId = resourceId.slice(separatorIndex + 1)

  if (!formTable || !formId) return null

  return {
    formTable,
    formId
  }
}

export const buildRoute = (snapshot: InstanceSnapshot) => {
  const { instance } = snapshot
  const formResource = getFormResource(instance.resourceId)

  if (instance.projectId && formResource?.formTable === 'monthly_measurements') {
    return `/projects/${instance.projectId}/work-valuation/monthly-measurement/${formResource.formId}/acceptance?mode=edit`
  }

  if (instance.projectId && formResource?.formTable === 'safety_measures') {
    return `/projects/${instance.projectId}/work-valuation/safety-measure/${formResource.formId}?mode=edit`
  }

  if (instance.projectId && formResource?.formTable === 'boq_review_records') {
    return `/projects/${instance.projectId}/work-valuation/boq-review/${formResource.formId}`
  }

  if (instance.projectId && formResource?.formTable === 'quality_acceptance_forms') {
    return `/projects/${instance.projectId}/quality-acceptance/${formResource.formId}`
  }

  return '/flow'
}

/**
 * Single-page route in the frontend where the approver can handle the flow.
 * Kept in sync with `pages/flow/detail/[id].vue`.
 */
export const buildApprovalFlowHandleRoute = (instanceId: string) =>
  `/flow/detail/${instanceId}`

const buildApprovalFlowHandleLink = (instanceId: string) =>
  buildPublicRouteLink(buildApprovalFlowHandleRoute(instanceId))

const buildTaskTitle = (snapshot: InstanceSnapshot) => {
  const { instance, projectName, flowName } = snapshot
  const formResource = getFormResource(instance.resourceId)
  const normalizedFlowName = typeof flowName === 'string' ? flowName.trim() : ''

  if (formResource?.formTable === 'quality_acceptance_forms') {
    const titleCore = normalizedFlowName || '质量验收'
    return projectName ? `${projectName} - ${titleCore}` : titleCore
  }

  const formDataTitle =
    instance.formData && typeof instance.formData.title === 'string'
      ? instance.formData.title.trim()
      : ''

  const titleCore = formDataTitle || normalizedFlowName || '流程审批'
  return projectName ? `${projectName} - ${titleCore}` : titleCore
}

const loadInstanceSnapshot = async (
  instanceId: string
): Promise<InstanceSnapshot | null> => {
  const instance =
    (await db<ApprovalFlowInstanceRow>(ApprovalFlowInstances.name)
      .select<ApprovalFlowInstanceRow[]>([
        'id',
        'projectId',
        'resourceType',
        'resourceId',
        'formData',
        'flowSnapshot',
        'status',
        'currentStep',
        'createdBy',
        'createdAt',
        'updatedAt'
      ])
      .where('id', instanceId)
      .first()) || null

  if (!instance) return null

  const steps = await db<ApprovalFlowInstanceStepRow>(ApprovalFlowInstanceSteps.name)
    .select<ApprovalFlowInstanceStepRow[]>([
      'id',
      'name',
      'stepIndex',
      'status',
      'approverIds',
      'approvedByIds',
      'startedAt',
      'dueAt',
      'completedAt'
    ])
    .where('instanceId', instanceId)
    .orderBy('stepIndex', 'asc')

  const project = instance.projectId
    ? await db(Streams.name)
        .select<{ id: string; name: string | null }[]>('id', 'name')
        .where('id', instance.projectId)
        .first()
    : null

  const userIds = Array.from(
    new Set(
      [
        instance.createdBy,
        ...steps.flatMap((step) => [
          ...(step.approverIds || []),
          ...(step.approvedByIds || [])
        ])
      ].filter((id): id is string => Boolean(id))
    )
  )

  const users = userIds.length
    ? await db<UserRow>(Users.name)
        .select<UserRow[]>(['id', 'name', 'email'])
        .whereIn('id', userIds)
    : []

  const flowSnapshot = isRecord(instance.flowSnapshot) ? instance.flowSnapshot : null
  const flowName =
    flowSnapshot && typeof flowSnapshot.name === 'string'
      ? flowSnapshot.name.trim()
      : null
  const templateId =
    flowSnapshot && typeof flowSnapshot.templateId === 'string'
      ? flowSnapshot.templateId.trim()
      : null

  // Admin transfers replace a step's approverIds, so the previous approver's task
  // id is no longer derivable from the step rows. Recover them from the action log.
  const transferActions = await db<{
    stepId: string | null
    metadata: Record<string, unknown> | null
  }>(ApprovalFlowActions.name)
    .select('stepId', 'metadata')
    .where('instanceId', instanceId)
    .where('action', ApprovalFlowActionType.TransferredAssignee)

  const stepIndexById = new Map(steps.map((step) => [step.id, step.stepIndex]))
  const historicalApproverTaskIds = Array.from(
    new Set(
      transferActions.flatMap((action) => {
        const stepIndex = action.stepId ? stepIndexById.get(action.stepId) : undefined
        if (stepIndex === undefined) return []

        const metadata = isRecord(action.metadata) ? action.metadata : null
        const fromApproverIds = Array.isArray(metadata?.fromApproverIds)
          ? metadata.fromApproverIds
          : []

        return fromApproverIds
          .filter((approverId): approverId is string => typeof approverId === 'string')
          .map((approverId) => buildLegacyTaskId(instanceId, stepIndex, approverId))
      })
    )
  )

  const syncRecords = await db<{ taskId: string }>(UnifiedWorkSyncRecords.name)
    .select('taskId')
    .where('instanceId', instanceId)

  const recordedTaskIds = Array.from(
    new Set(
      syncRecords
        .map((r) => r.taskId?.trim())
        .filter((taskId): taskId is string => Boolean(taskId))
    )
  )

  return {
    instance,
    steps,
    projectName: project?.name || null,
    userMap: new Map(users.map((user) => [user.id, user])),
    flowName: flowName || null,
    templateId: templateId || null,
    historicalApproverTaskIds,
    recordedTaskIds
  }
}

/**
 * 将本地用户 ID 列表解析为去重后的统一待办平台账号列表。
 */
const resolveExternalAccounts = (params: {
  snapshot: InstanceSnapshot
  userIds: string[]
  fallbackAccount: string
  stepIndex: number
}) => {
  const { snapshot, userIds, fallbackAccount, stepIndex } = params
  const accounts: string[] = []
  const accountSet = new Set<string>()

  for (const userId of userIds) {
    const user = snapshot.userMap.get(userId)
    const mapped = resolveExternalUserCode(user)
    const resolved = mapped || fallbackAccount
    if (!mapped) {
      unifiedWorkSyncLogger.warn(
        {
          instanceId: snapshot.instance.id,
          currentStep: stepIndex,
          approverId: userId,
          fallbackAccount: fallbackAccount || null
        },
        '[WORK_SYNC] Approver has no unified work account mapping, falling back to the configured account'
      )
    }
    if (resolved && !accountSet.has(resolved)) {
      accountSet.add(resolved)
      accounts.push(resolved)
    }
  }

  return accounts
}

export const buildDesiredTasks = (snapshot: InstanceSnapshot) => {
  const taskId = buildTaskId(snapshot.instance.id)
  const legacyRemovableTaskIds = Array.from(
    new Set(
      [
        ...(snapshot.recordedTaskIds || []),
        ...(snapshot.historicalApproverTaskIds || [])
      ].filter((id) => Boolean(id) && id !== taskId)
    )
  )

  const config = getSyncConfig()
  const fallbackAccount = config.account || config.username
  const title = buildTaskTitle(snapshot)
  const route = buildRoute(snapshot)
  const handleLink = buildApprovalFlowHandleLink(snapshot.instance.id)
  const pushRoute = handleLink || route
  const creatorUser = snapshot.userMap.get(snapshot.instance.createdBy)
  const mappedCreatorAccount = resolveExternalUserCode(creatorUser)
  const creatorAccount = mappedCreatorAccount || fallbackAccount

  if (!mappedCreatorAccount) {
    unifiedWorkSyncLogger.warn(
      {
        instanceId: snapshot.instance.id,
        createdBy: snapshot.instance.createdBy,
        fallbackAccount: fallbackAccount || null
      },
      '[WORK_SYNC] Flow initiator has no unified work account mapping, falling back to the configured account'
    )
  }

  const baseExtraData = {
    source: config.systemCode,
    ...(handleLink ? { link: handleLink, route: handleLink } : {}),
    projectId: snapshot.instance.projectId,
    projectName: snapshot.projectName,
    resourceType: snapshot.instance.resourceType,
    resourceId: snapshot.instance.resourceId,
    flowName: snapshot.flowName,
    templateId: snapshot.templateId,
    instanceId: snapshot.instance.id,
    creatorId: snapshot.instance.createdBy,
    creatorAccount
  }

  // 终态（APPROVED / REJECTED / CANCELED）：先用固定 taskId 推送 status='done'，再移除待办
  if (TERMINAL_INSTANCE_STATUSES.has(snapshot.instance.status)) {
    const removableTaskIds = Array.from(new Set([taskId, ...legacyRemovableTaskIds]))
    const completionItems: UnifiedWorkDesiredItem[] = []

    const relatedApproverIds = Array.from(
      new Set(
        snapshot.steps
          .filter((step) => step.stepIndex !== START_STEP_INDEX)
          .flatMap((step) => [
            ...(step.approvedByIds || []),
            ...(step.approverIds || [])
          ])
          .filter((id): id is string => Boolean(id))
      )
    )

    let doneAccounts = resolveExternalAccounts({
      snapshot,
      userIds: relatedApproverIds,
      fallbackAccount,
      stepIndex: snapshot.instance.currentStep
    })

    if (!doneAccounts.length && creatorAccount) {
      doneAccounts = [creatorAccount]
    }

    if (creatorAccount && doneAccounts.length > 0) {
      const lastCompletedStep =
        [...snapshot.steps].reverse().find((step) => Boolean(step.completedAt)) || null
      const createTime = toIsoString(snapshot.instance.createdAt)
      const reviewTime = toIsoString(
        lastCompletedStep?.completedAt || snapshot.instance.updatedAt || new Date()
      )
      const firstApproverId = relatedApproverIds[0] || null
      const firstApproverAccount = doneAccounts[0]

      completionItems.push({
        payload: {
          systemCode: config.systemCode,
          taskId,
          title,
          creator: creatorAccount,
          assignee: firstApproverAccount,
          reviewer: doneAccounts.map((user) => ({ user, status: 'done' })),
          createTime,
          reviewTime,
          route: pushRoute,
          extraData: {
            ...baseExtraData,
            currentStep: snapshot.instance.currentStep,
            dueAt: lastCompletedStep?.dueAt ? lastCompletedStep.dueAt.getTime() : null,
            status: 'done',
            instanceStatus: snapshot.instance.status,
            approverId: firstApproverId,
            approverIds: relatedApproverIds,
            approverAccount: firstApproverAccount,
            approverAccounts: doneAccounts
          }
        },
        meta: {
          instanceId: snapshot.instance.id,
          taskId,
          stepIndex: snapshot.instance.currentStep,
          approverId: firstApproverId,
          account: firstApproverAccount
        }
      })
    }

    return {
      desiredItems: [] as UnifiedWorkDesiredItem[],
      completionItems,
      skippedItems: [] as UnifiedWorkSkippedItem[],
      removableTaskIds
    }
  }

  // 非终态（PENDING / RETURNED）：复用固定 taskId，绝不删除当前 SPK-${instanceId}
  const removableTaskIds = legacyRemovableTaskIds
  const currentStep =
    snapshot.steps.find((step) => step.status === 'PENDING') ||
    snapshot.steps.find((step) => step.stepIndex === snapshot.instance.currentStep) ||
    null

  if (!currentStep) {
    return {
      desiredItems: [] as UnifiedWorkDesiredItem[],
      completionItems: [] as UnifiedWorkDesiredItem[],
      skippedItems: [] as UnifiedWorkSkippedItem[],
      removableTaskIds
    }
  }

  let pendingAssigneeIds = Array.from(
    new Set(
      (currentStep.approverIds || []).filter(
        (approverId) => !(currentStep.approvedByIds || []).includes(approverId)
      )
    )
  )

  if (
    snapshot.instance.status === 'RETURNED' &&
    pendingAssigneeIds.length === 0 &&
    snapshot.instance.createdBy
  ) {
    pendingAssigneeIds = [snapshot.instance.createdBy]
  }

  if (!pendingAssigneeIds.length) {
    unifiedWorkSyncLogger.warn(
      {
        instanceId: snapshot.instance.id,
        currentStep: currentStep.stepIndex
      },
      '[WORK_SYNC] Skip unified work push because the current step has no pending approvers'
    )
    return {
      desiredItems: [] as UnifiedWorkDesiredItem[],
      completionItems: [] as UnifiedWorkDesiredItem[],
      skippedItems: [] as UnifiedWorkSkippedItem[],
      removableTaskIds
    }
  }

  const approverAccounts = resolveExternalAccounts({
    snapshot,
    userIds: pendingAssigneeIds,
    fallbackAccount,
    stepIndex: currentStep.stepIndex
  })
  const firstAssigneeId = pendingAssigneeIds[0] || null
  const firstAssigneeUser = firstAssigneeId
    ? snapshot.userMap.get(firstAssigneeId)
    : undefined
  const firstApproverAccount = approverAccounts[0] || ''

  const meta: UnifiedWorkTaskMeta = {
    instanceId: snapshot.instance.id,
    taskId,
    stepIndex: currentStep.stepIndex,
    approverId: firstAssigneeId,
    account: firstApproverAccount || null
  }

  const desiredItems: UnifiedWorkDesiredItem[] = []
  const skippedItems: UnifiedWorkSkippedItem[] = []

  if (!approverAccounts.length) {
    unifiedWorkSyncLogger.warn(
      {
        instanceId: snapshot.instance.id,
        currentStep: currentStep.stepIndex,
        approverIds: pendingAssigneeIds
      },
      '[WORK_SYNC] Skip unified work item because no approver account could be resolved at all'
    )
    skippedItems.push({
      meta,
      errorType: 'NO_ACCOUNT',
      errorMessage: 'No unified work account could be resolved for the approver'
    })
  } else if (!creatorAccount) {
    unifiedWorkSyncLogger.warn(
      {
        instanceId: snapshot.instance.id,
        createdBy: snapshot.instance.createdBy
      },
      '[WORK_SYNC] Skip unified work item because no creator account could be resolved at all'
    )
    skippedItems.push({
      meta,
      errorType: 'NO_CREATOR_ACCOUNT',
      errorMessage: 'No unified work account could be resolved for the flow initiator'
    })
  } else {
    const pendingSince = currentStep.startedAt || snapshot.instance.createdAt
    const createTime = toIsoString(pendingSince)
    const reviewTime = createTime

    desiredItems.push({
      payload: {
        systemCode: config.systemCode,
        taskId,
        title,
        creator: creatorAccount,
        assignee: firstApproverAccount,
        reviewer: approverAccounts.map((user) => ({ user, status: 'pending' })),
        createTime,
        reviewTime,
        route: pushRoute,
        extraData: {
          ...baseExtraData,
          currentStep: currentStep.stepIndex,
          dueAt: currentStep.dueAt ? currentStep.dueAt.getTime() : null,
          status: snapshot.instance.status,
          approverId: firstAssigneeId,
          approverIds: pendingAssigneeIds,
          approverName: firstAssigneeUser?.name || null,
          approverAccount: firstApproverAccount,
          approverAccounts
        }
      },
      meta
    })
  }

  return {
    desiredItems,
    completionItems: [] as UnifiedWorkDesiredItem[],
    skippedItems,
    removableTaskIds
  }
}

export const syncApprovalFlowTodoToUnifiedWork = async (params: {
  instanceId: string
  reason: string
}): Promise<UnifiedWorkSyncResult> => {
  const result: UnifiedWorkSyncResult = {
    pushCount: 0,
    failCount: 0,
    removeCount: 0
  }

  if (!isUnifiedWorkSyncEnabled()) {
    unifiedWorkSyncLogger.debug(
      {
        instanceId: params.instanceId,
        reason: params.reason
      },
      '[WORK_SYNC] Unified work sync is disabled (UNIFIED_WORK_SYNC_HOST not set)'
    )
    return result
  }

  unifiedWorkSyncLogger.info(
    {
      instanceId: params.instanceId,
      reason: params.reason
    },
    '[WORK_SYNC] Starting approval flow todo sync'
  )

  const snapshot = await loadInstanceSnapshot(params.instanceId)
  if (!snapshot) {
    unifiedWorkSyncLogger.warn(
      {
        instanceId: params.instanceId,
        reason: params.reason
      },
      '[WORK_SYNC] Skip unified work sync because approval flow instance was not found'
    )
    return result
  }

  const config = getSyncConfig()
  const { desiredItems, completionItems, skippedItems, removableTaskIds } =
    buildDesiredTasks(snapshot)

  const upsertRecord = upsertUnifiedWorkSyncRecordFactory({ db })
  const deleteRecord = deleteUnifiedWorkSyncRecordFactory({ db })

  // Persisting the status must never break the sync itself.
  const recordResult = async (record: Parameters<typeof upsertRecord>[0]) => {
    try {
      await upsertRecord(record)
    } catch (err) {
      unifiedWorkSyncLogger.error(
        {
          error: formatErrorDetails(err),
          instanceId: params.instanceId,
          taskId: record.taskId
        },
        '[WORK_SYNC] Failed to persist unified work push status'
      )
    }
  }

  for (const skipped of skippedItems) {
    result.failCount += 1
    await recordResult({
      ...skipped.meta,
      systemCode: config.systemCode,
      status: UnifiedWorkSyncStatus.Failed,
      errorType: skipped.errorType,
      errorMessage: skipped.errorMessage,
      errorDetail: null
    })
  }

  if (!desiredItems.length && !completionItems.length && !removableTaskIds.length) {
    unifiedWorkSyncLogger.info(
      {
        instanceId: params.instanceId,
        reason: params.reason,
        instanceStatus: snapshot.instance.status,
        currentStep: snapshot.instance.currentStep
      },
      '[WORK_SYNC] Skip unified work sync because there are no push or remove actions needed'
    )
    return result
  }

  const token = await getAuthToken()
  if (!token) {
    const authDetail = {
      host: config.host,
      hasStaticToken: Boolean(config.token),
      hasCredentials: Boolean(config.username && config.password),
      systemCode: config.systemCode
    }
    for (const item of desiredItems) {
      result.failCount += 1
      await recordResult({
        ...item.meta,
        systemCode: config.systemCode,
        status: UnifiedWorkSyncStatus.Failed,
        errorType: 'AUTH_UNAVAILABLE',
        errorMessage:
          'Could not obtain a unified work access token (check UNIFIED_WORK_SYNC_TOKEN or the configured credentials)',
        errorDetail: authDetail
      })
    }
    unifiedWorkSyncLogger.warn(
      {
        instanceId: params.instanceId,
        reason: params.reason
      },
      '[WORK_SYNC] Skip unified work sync because auth token is unavailable'
    )
    return result
  }

  // 终态先以固定 taskId 推送一次 status='done'，即使失败也不阻断后续 remove 清理
  for (const item of completionItems) {
    const { payload } = item
    try {
      const res = await pushUnifiedWorkItem({
        token,
        payload
      })
      result.pushCount += 1
      unifiedWorkSyncLogger.info(
        {
          instanceId: params.instanceId,
          reason: params.reason,
          taskId: payload.taskId,
          instanceStatus: snapshot.instance.status,
          responseData: res
        },
        '[WORK_SYNC] Successfully pushed done status before removal'
      )
    } catch (err) {
      const errorDetails = formatErrorDetails(err)
      result.failCount += 1
      unifiedWorkSyncLogger.error(
        {
          error: errorDetails,
          instanceId: params.instanceId,
          reason: params.reason,
          taskId: payload.taskId,
          payload
        },
        `[WORK_SYNC] Failed to push done status before removal, continuing with remove (${payload.taskId}): ${errorDetails.message}`
      )
    }
  }

  for (const taskId of removableTaskIds) {
    try {
      const res = await removeUnifiedWorkItem({
        token,
        taskId
      })
      if (isRemoveSuccess(res)) {
        result.removeCount += 1
        try {
          await deleteRecord({ taskId })
        } catch (err) {
          unifiedWorkSyncLogger.error(
            {
              error: formatErrorDetails(err),
              instanceId: params.instanceId,
              taskId
            },
            '[WORK_SYNC] Failed to delete unified work push status after removal'
          )
        }
        unifiedWorkSyncLogger.info(
          {
            instanceId: params.instanceId,
            reason: params.reason,
            taskId,
            responseData: res
          },
          '[WORK_SYNC] Successfully removed unified work item'
        )
      } else {
        try {
          await deleteRecord({ taskId })
        } catch (err) {
          unifiedWorkSyncLogger.error(
            {
              error: formatErrorDetails(err),
              instanceId: params.instanceId,
              taskId
            },
            '[WORK_SYNC] Failed to delete unified work push status after absent removal'
          )
        }
        unifiedWorkSyncLogger.debug(
          {
            instanceId: params.instanceId,
            reason: params.reason,
            taskId,
            responseData: res
          },
          '[WORK_SYNC] Unified work item was already absent, nothing to remove'
        )
      }
    } catch (err) {
      const errorDetails = formatErrorDetails(err)
      unifiedWorkSyncLogger.error(
        {
          error: errorDetails,
          instanceId: params.instanceId,
          reason: params.reason,
          taskId
        },
        `[WORK_SYNC] Failed to remove unified work item (${taskId}): ${errorDetails.message}`
      )
    }
  }

  for (const item of desiredItems) {
    const { payload, meta } = item
    try {
      const res = await pushUnifiedWorkItem({
        token,
        payload
      })
      result.pushCount += 1
      await recordResult({
        ...meta,
        systemCode: payload.systemCode,
        status: UnifiedWorkSyncStatus.Success,
        errorType: null,
        errorMessage: null,
        errorDetail: null
      })
      unifiedWorkSyncLogger.info(
        {
          instanceId: params.instanceId,
          reason: params.reason,
          taskId: payload.taskId,
          assignee: payload.assignee,
          title: payload.title,
          route: payload.route,
          link: payload.extraData.link || null,
          responseData: res
        },
        '[WORK_SYNC] Successfully pushed unified work item'
      )
    } catch (err) {
      const errorDetails = formatErrorDetails(err)
      result.failCount += 1
      await recordResult({
        ...meta,
        systemCode: payload.systemCode,
        status: UnifiedWorkSyncStatus.Failed,
        errorType:
          typeof errorDetails.status === 'number'
            ? `HTTP_${errorDetails.status}`
            : errorDetails.code || 'UNKNOWN',
        errorMessage: errorDetails.message,
        errorDetail: errorDetails as unknown as Record<string, unknown>
      })
      unifiedWorkSyncLogger.error(
        {
          error: errorDetails,
          instanceId: params.instanceId,
          reason: params.reason,
          taskId: payload.taskId,
          assignee: payload.assignee,
          payload
        },
        `[WORK_SYNC] Failed to push unified work item (${payload.taskId}): ${errorDetails.message}`
      )
    }
  }

  unifiedWorkSyncLogger.info(
    {
      instanceId: params.instanceId,
      reason: params.reason,
      pushCount: result.pushCount,
      failCount: result.failCount,
      removeCount: result.removeCount,
      attemptedRemoveCount: removableTaskIds.length,
      pushedTaskIds: [...completionItems, ...desiredItems].map(
        (item) => item.meta.taskId
      ),
      removedTaskIds: removableTaskIds
    },
    '[WORK_SYNC] Completed unified work sync for approval flow instance'
  )

  return result
}

const runScheduledSync = async (params: {
  instanceId: string
  reason: string
  attempt: number
}) => {
  try {
    await syncApprovalFlowTodoToUnifiedWork({
      instanceId: params.instanceId,
      reason: params.reason
    })
  } catch (err) {
    const errorDetails = formatErrorDetails(err)
    unifiedWorkSyncLogger.error(
      {
        error: errorDetails,
        instanceId: params.instanceId,
        reason: params.reason,
        attempt: params.attempt
      },
      `[WORK_SYNC] Unified work sync task failed with unhandled exception: ${errorDetails.message}`
    )

    if (params.attempt >= 2) return

    unifiedWorkSyncLogger.info(
      {
        instanceId: params.instanceId,
        nextAttempt: params.attempt + 1,
        delayMs: SYNC_RETRY_DELAY_MS
      },
      `[WORK_SYNC] Retrying unified work sync in ${SYNC_RETRY_DELAY_MS}ms`
    )

    setTimeout(() => {
      void runScheduledSync({
        ...params,
        attempt: params.attempt + 1
      })
    }, SYNC_RETRY_DELAY_MS)
  }
}

export const scheduleApprovalFlowTodoSync = (params: {
  instanceId: string
  reason: string
}) => {
  if (!isUnifiedWorkSyncEnabled()) {
    unifiedWorkSyncLogger.debug(
      {
        instanceId: params.instanceId,
        reason: params.reason
      },
      '[WORK_SYNC] Skip scheduling sync because UNIFIED_WORK_SYNC_HOST is not configured'
    )
    return
  }

  unifiedWorkSyncLogger.info(
    {
      instanceId: params.instanceId,
      reason: params.reason,
      debounceMs: SYNC_DEBOUNCE_MS
    },
    '[WORK_SYNC] Scheduled approval flow todo sync'
  )

  const currentTimer = pendingSyncTimers.get(params.instanceId)
  if (currentTimer) clearTimeout(currentTimer)

  const timer = setTimeout(() => {
    pendingSyncTimers.delete(params.instanceId)
    void runScheduledSync({
      ...params,
      attempt: 1
    })
  }, SYNC_DEBOUNCE_MS)

  pendingSyncTimers.set(params.instanceId, timer)
}

/**
 * Browser-side push fallback.
 *
 * The server may be deployed on a network that cannot reach the unified work
 * platform while the user's browser can (and the other way around), so the
 * frontend can POST the same payloads itself and report the outcome back.
 * Only a static token can be handed out - username/password credentials must
 * never reach the browser. The browser reuses UNIFIED_WORK_SYNC_HOST, so that
 * address must also be reachable from the client network.
 */

export type UnifiedWorkBrowserPushConfig = {
  host: string
  systemCode: string
  token: string
}

export type UnifiedWorkBrowserPushRequest = {
  taskId: string
  payload: UnifiedWorkPushPayload
}

export const getUnifiedWorkBrowserPushConfig =
  (): UnifiedWorkBrowserPushConfig | null => {
    const host = getUnifiedWorkSyncHost()
    const token = getUnifiedWorkSyncToken()
    if (!host || !token) return null

    return {
      host,
      systemCode: getUnifiedWorkSyncSystemCode(),
      token
    }
  }

const isUserPendingApprover = (item: UnifiedWorkDesiredItem, userId: string) => {
  if (item.meta.approverId === userId) return true
  const approverIds = item.payload.extraData?.approverIds
  return Array.isArray(approverIds) && approverIds.includes(userId)
}

export const getUnifiedWorkBrowserPushRequests = async (params: {
  instanceId: string
  userId: string
  isAdmin: boolean
}): Promise<UnifiedWorkBrowserPushRequest[]> => {
  const snapshot = await loadInstanceSnapshot(params.instanceId)
  if (!snapshot) return []

  const { desiredItems } = buildDesiredTasks(snapshot)
  return desiredItems
    .filter((item) => params.isAdmin || isUserPendingApprover(item, params.userId))
    .map((item) => ({
      taskId: item.meta.taskId,
      payload: item.payload
    }))
}

export const recordUnifiedWorkBrowserPushResult = async (params: {
  instanceId: string
  taskId: string
  userId: string
  isAdmin: boolean
  success: boolean
  errorType?: string | null
  errorMessage?: string | null
  errorDetail?: Record<string, unknown> | null
}): Promise<boolean> => {
  const snapshot = await loadInstanceSnapshot(params.instanceId)
  if (!snapshot) return false

  // Recompute the expected tasks instead of trusting the client: only tasks that
  // belong to the current step of this instance can be recorded.
  const { desiredItems } = buildDesiredTasks(snapshot)
  const item = desiredItems.find((entry) => entry.meta.taskId === params.taskId)
  if (!item) return false
  if (!params.isAdmin && !isUserPendingApprover(item, params.userId)) return false

  await upsertUnifiedWorkSyncRecordFactory({ db })({
    ...item.meta,
    systemCode: item.payload.systemCode,
    status: params.success
      ? UnifiedWorkSyncStatus.Success
      : UnifiedWorkSyncStatus.Failed,
    errorType: params.success
      ? null
      : params.errorType?.trim() || 'BROWSER_PUSH_FAILED',
    errorMessage: params.success ? null : params.errorMessage?.trim() || null,
    errorDetail: params.success ? null : params.errorDetail || null
  })

  unifiedWorkSyncLogger.info(
    {
      instanceId: params.instanceId,
      taskId: params.taskId,
      success: params.success
    },
    '[WORK_SYNC] Recorded browser push result'
  )

  return true
}

export type UnifiedWorkConfigOverrides = {
  host?: string
  systemCode?: string
  token?: string
}

export type UnifiedWorkSyncDebugConfig = {
  host: string
  systemCode: string
  token: string
  hasStaticToken: boolean
  hasCredentials: boolean
}

export const getUnifiedWorkSyncDebugConfig = (): UnifiedWorkSyncDebugConfig => {
  const config = getSyncConfig()
  const staticToken = config.token || ''
  const effectiveToken = staticToken || getCachedAuthToken()

  return {
    host: config.host || '',
    systemCode: config.systemCode || '',
    token: effectiveToken,
    hasStaticToken: Boolean(staticToken),
    hasCredentials: Boolean(config.username && config.password)
  }
}

export const getEffectiveUnifiedWorkConfig = (
  overrides?: UnifiedWorkConfigOverrides
) => {
  const base = getSyncConfig()
  return {
    host: overrides?.host?.trim() || base.host || '',
    systemCode: overrides?.systemCode?.trim() || base.systemCode || '',
    tokenOverride: overrides?.token?.trim() || null
  }
}

const resolveEffectiveToken = async (
  effectiveHost: string,
  tokenOverride?: string | null
): Promise<string> => {
  if (tokenOverride) return tokenOverride

  const baseConfig = getSyncConfig()
  if (
    effectiveHost &&
    effectiveHost !== baseConfig.host &&
    baseConfig.username &&
    baseConfig.password
  ) {
    try {
      const response = await axios.post(
        `${effectiveHost}/api/v1/auth/login2`,
        {
          username: baseConfig.username,
          password: baseConfig.password,
          routerId: baseConfig.routerId
        },
        {
          headers: { 'Content-Type': 'application/json' },
          timeout: REQUEST_TIMEOUT_MS
        }
      )
      const token = extractToken(response.data)
      if (token) return token
    } catch (err) {
      unifiedWorkSyncLogger.warn(
        { error: formatErrorDetails(err), host: effectiveHost },
        '[WORK_SYNC] Failed to login to overridden host'
      )
    }
  }

  return await getAuthToken()
}

export type UnifiedWorkPushDiagnosisItem = {
  taskId: string
  approverId: string | null
  account: string | null
  url: string
  payload: UnifiedWorkPushPayload
  dryRun: boolean
  success: boolean
  statusCode?: number
  durationMs: number
  responseBody?: unknown
  error?: string | null
  savedRecord: boolean
}

export type UnifiedWorkPushDiagnosisResult = {
  instanceId: string
  dryRun: boolean
  effectiveConfig: {
    host: string
    systemCode: string
    hasToken: boolean
    tokenPreview?: string
  }
  items: UnifiedWorkPushDiagnosisItem[]
  skippedItems: Array<{
    meta: UnifiedWorkTaskMeta
    errorType: string
    errorMessage: string
  }>
  summary: {
    total: number
    successCount: number
    failCount: number
  }
  message?: string
}

export const debugApprovalFlowTodoPush = async (params: {
  instanceId: string
  configOverrides?: UnifiedWorkConfigOverrides
  dryRun?: boolean
  userId: string
  isAdmin: boolean
}): Promise<UnifiedWorkPushDiagnosisResult> => {
  const snapshot = await loadInstanceSnapshot(params.instanceId)
  if (!snapshot) {
    throw new BadRequestError('Approval instance not found')
  }

  const currentStep =
    snapshot.steps.find((step) => step.status === 'PENDING') ||
    snapshot.steps.find((step) => step.stepIndex === snapshot.instance.currentStep) ||
    null

  const isCreator = snapshot.instance.createdBy === params.userId
  const isApprover =
    !!currentStep && (currentStep.approverIds || []).includes(params.userId)

  if (!params.isAdmin && !isCreator && !isApprover) {
    throw new BadRequestError('You are not allowed to debug push this instance')
  }

  const effective = getEffectiveUnifiedWorkConfig(params.configOverrides)
  const dryRun = Boolean(params.dryRun)
  const upsertRecord = upsertUnifiedWorkSyncRecordFactory({ db })

  const recordResult = async (record: Parameters<typeof upsertRecord>[0]) => {
    try {
      await upsertRecord(record)
    } catch (err) {
      unifiedWorkSyncLogger.error(
        {
          error: formatErrorDetails(err),
          instanceId: params.instanceId,
          taskId: record.taskId
        },
        '[WORK_SYNC] Failed to persist unified work push status in debug push'
      )
    }
  }

  const { desiredItems, completionItems, skippedItems } = buildDesiredTasks(snapshot)
  const isCompletionPush = desiredItems.length === 0 && completionItems.length > 0
  const targetItems = desiredItems.length > 0 ? desiredItems : completionItems

  if (params.configOverrides?.systemCode?.trim()) {
    const overrideCode = params.configOverrides.systemCode.trim()
    for (const item of targetItems) {
      item.payload.systemCode = overrideCode
      if (item.payload.extraData) {
        item.payload.extraData.source = overrideCode
      }
    }
  }

  const diagnosisItems: UnifiedWorkPushDiagnosisItem[] = []
  let token = ''

  if (!dryRun) {
    token = await resolveEffectiveToken(effective.host, effective.tokenOverride)
  }

  const tokenPreview = token
    ? `${token.slice(0, 6)}...${token.slice(-4)}`
    : effective.tokenOverride
    ? `${effective.tokenOverride.slice(0, 6)}...${effective.tokenOverride.slice(-4)}`
    : undefined

  if (dryRun) {
    for (const item of targetItems) {
      diagnosisItems.push({
        taskId: item.meta.taskId,
        approverId: item.meta.approverId,
        account: item.meta.account,
        url: `${effective.host}/api/v1/unifiedWork/work-item/push`,
        payload: item.payload,
        dryRun: true,
        success: true,
        statusCode: 200,
        durationMs: 0,
        responseBody: {
          dryRun: true,
          message: 'Dry run mode: payload prepared but not sent'
        },
        savedRecord: false
      })
    }
  } else if (!token) {
    for (const item of targetItems) {
      const errorMsg =
        'Could not obtain a unified work access token (check UNIFIED_WORK_SYNC_TOKEN or configured credentials)'
      if (!isCompletionPush) {
        await recordResult({
          ...item.meta,
          systemCode: item.payload.systemCode,
          status: UnifiedWorkSyncStatus.Failed,
          errorType: 'AUTH_UNAVAILABLE',
          errorMessage: errorMsg,
          errorDetail: {
            host: effective.host,
            systemCode: item.payload.systemCode
          }
        })
      }
      diagnosisItems.push({
        taskId: item.meta.taskId,
        approverId: item.meta.approverId,
        account: item.meta.account,
        url: `${effective.host}/api/v1/unifiedWork/work-item/push`,
        payload: item.payload,
        dryRun: false,
        success: false,
        durationMs: 0,
        error: errorMsg,
        responseBody: null,
        savedRecord: !isCompletionPush
      })
    }
  } else {
    for (const item of targetItems) {
      const { payload, meta } = item
      const startTime = Date.now()
      const url = `${effective.host}/api/v1/unifiedWork/work-item/push`
      try {
        const response = await axios.post(url, payload, {
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json'
          },
          timeout: REQUEST_TIMEOUT_MS
        })
        const durationMs = Date.now() - startTime
        if (!isCompletionPush) {
          await recordResult({
            ...meta,
            systemCode: payload.systemCode,
            status: UnifiedWorkSyncStatus.Success,
            errorType: null,
            errorMessage: null,
            errorDetail: null
          })
        }
        diagnosisItems.push({
          taskId: meta.taskId,
          approverId: meta.approverId,
          account: meta.account,
          url,
          payload,
          dryRun: false,
          success: true,
          statusCode: response.status,
          durationMs,
          responseBody: response.data,
          savedRecord: !isCompletionPush
        })
      } catch (err) {
        const durationMs = Date.now() - startTime
        const errorDetails = formatErrorDetails(err)
        if (!isCompletionPush) {
          await recordResult({
            ...meta,
            systemCode: payload.systemCode,
            status: UnifiedWorkSyncStatus.Failed,
            errorType:
              typeof errorDetails.status === 'number'
                ? `HTTP_${errorDetails.status}`
                : errorDetails.code || 'UNKNOWN',
            errorMessage: errorDetails.message,
            errorDetail: errorDetails as unknown as Record<string, unknown>
          })
        }
        diagnosisItems.push({
          taskId: meta.taskId,
          approverId: meta.approverId,
          account: meta.account,
          url,
          payload,
          dryRun: false,
          success: false,
          statusCode:
            typeof errorDetails.status === 'number' ? errorDetails.status : undefined,
          durationMs,
          responseBody: errorDetails.responseBody,
          error: errorDetails.message,
          savedRecord: !isCompletionPush
        })
      }
    }

    for (const skipped of skippedItems) {
      await recordResult({
        ...skipped.meta,
        systemCode: effective.systemCode,
        status: UnifiedWorkSyncStatus.Failed,
        errorType: skipped.errorType,
        errorMessage: skipped.errorMessage,
        errorDetail: null
      })
    }
  }

  return {
    instanceId: params.instanceId,
    dryRun,
    effectiveConfig: {
      host: effective.host,
      systemCode: effective.systemCode,
      hasToken: Boolean(token),
      tokenPreview
    },
    items: diagnosisItems,
    skippedItems: skippedItems.map((item) => ({
      meta: item.meta,
      errorType: item.errorType,
      errorMessage: item.errorMessage
    })),
    summary: {
      total: diagnosisItems.length,
      successCount: diagnosisItems.filter((i) => i.success).length,
      failCount: diagnosisItems.filter((i) => !i.success).length
    },
    message:
      diagnosisItems.length === 0
        ? `No desired items found (instance status: ${snapshot.instance.status}, currentStep: ${snapshot.instance.currentStep})`
        : undefined
  }
}

export type UnifiedWorkMockPushResult = {
  url: string
  payload: UnifiedWorkPushPayload
  dryRun: boolean
  success: boolean
  statusCode?: number
  durationMs: number
  responseBody?: unknown
  error?: string | null
  effectiveConfig: {
    host: string
    systemCode: string
    hasToken: boolean
  }
}

export const debugUnifiedWorkMockPush = async (params: {
  mockData?: Partial<UnifiedWorkPushPayload>
  configOverrides?: UnifiedWorkConfigOverrides
  dryRun?: boolean
  userId: string
  isAdmin: boolean
}): Promise<UnifiedWorkMockPushResult> => {
  const effective = getEffectiveUnifiedWorkConfig(params.configOverrides)
  const dryRun = Boolean(params.dryRun)
  const baseConfig = getSyncConfig()

  const defaultSystemCode = effective.systemCode || 'BIM'
  const defaultTaskId = `MOCK-${Date.now()}-${crs({ length: 6 })}`
  const defaultUser = baseConfig.account || baseConfig.username || 'mock_user'
  const nowIso = new Date().toISOString()

  const fullPayload: UnifiedWorkPushPayload = {
    systemCode: params.mockData?.systemCode?.trim() || defaultSystemCode,
    taskId: params.mockData?.taskId?.trim() || defaultTaskId,
    title: params.mockData?.title?.trim() || '测试待办任务 - Mock Push',
    creator: params.mockData?.creator?.trim() || defaultUser,
    assignee: params.mockData?.assignee?.trim() || defaultUser,
    reviewer:
      params.mockData?.reviewer && params.mockData.reviewer.length > 0
        ? params.mockData.reviewer
        : [
            {
              user: params.mockData?.assignee?.trim() || defaultUser,
              status: 'pending'
            }
          ],
    createTime: params.mockData?.createTime?.trim() || nowIso,
    reviewTime:
      params.mockData?.reviewTime?.trim() ||
      params.mockData?.createTime?.trim() ||
      nowIso,
    route: params.mockData?.route?.trim() || '/flow',
    extraData: params.mockData?.extraData || {
      source: defaultSystemCode,
      mock: true,
      createdAt: nowIso
    }
  }

  const url = `${effective.host}/api/v1/unifiedWork/work-item/push`

  if (dryRun) {
    return {
      url,
      payload: fullPayload,
      dryRun: true,
      success: true,
      statusCode: 200,
      durationMs: 0,
      responseBody: {
        dryRun: true,
        message: 'Dry run mode: mock payload prepared but not pushed'
      },
      effectiveConfig: {
        host: effective.host,
        systemCode: effective.systemCode,
        hasToken: Boolean(effective.tokenOverride || baseConfig.token)
      }
    }
  }

  const token = await resolveEffectiveToken(effective.host, effective.tokenOverride)
  if (!token) {
    return {
      url,
      payload: fullPayload,
      dryRun: false,
      success: false,
      statusCode: 401,
      durationMs: 0,
      error: 'Could not obtain a unified work access token',
      responseBody: null,
      effectiveConfig: {
        host: effective.host,
        systemCode: effective.systemCode,
        hasToken: false
      }
    }
  }

  const startTime = Date.now()
  try {
    const response = await axios.post(url, fullPayload, {
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      timeout: REQUEST_TIMEOUT_MS
    })
    const durationMs = Date.now() - startTime
    return {
      url,
      payload: fullPayload,
      dryRun: false,
      success: true,
      statusCode: response.status,
      durationMs,
      responseBody: response.data,
      effectiveConfig: {
        host: effective.host,
        systemCode: effective.systemCode,
        hasToken: true
      }
    }
  } catch (err) {
    const durationMs = Date.now() - startTime
    const errorDetails = formatErrorDetails(err)
    return {
      url,
      payload: fullPayload,
      dryRun: false,
      success: false,
      statusCode:
        typeof errorDetails.status === 'number' ? errorDetails.status : undefined,
      durationMs,
      responseBody: errorDetails.responseBody,
      error: errorDetails.message,
      effectiveConfig: {
        host: effective.host,
        systemCode: effective.systemCode,
        hasToken: true
      }
    }
  }
}

export type UnifiedWorkRemoveDiagnosisItem = {
  taskId: string
  url: string
  statusCode?: number
  durationMs: number
  responseBody?: unknown
  error?: string | null
  success: boolean
  localRecordDeleted: boolean
}

export type UnifiedWorkRemoveDiagnosisResult = {
  effectiveConfig: {
    host: string
    systemCode: string
    hasToken: boolean
  }
  results: UnifiedWorkRemoveDiagnosisItem[]
  summary: {
    total: number
    successCount: number
    failCount: number
    localDeletedCount: number
  }
}

export const debugUnifiedWorkRemove = async (params: {
  taskId?: string
  instanceId?: string
  configOverrides?: UnifiedWorkConfigOverrides
  userId: string
  isAdmin: boolean
}): Promise<UnifiedWorkRemoveDiagnosisResult> => {
  if (!params.taskId && !params.instanceId) {
    throw new BadRequestError('Either taskId or instanceId must be provided')
  }

  const effective = getEffectiveUnifiedWorkConfig(params.configOverrides)
  const taskIdsToRemove = new Set<string>()

  if (params.taskId?.trim()) {
    taskIdsToRemove.add(params.taskId.trim())
  }

  if (params.instanceId?.trim()) {
    const instanceId = params.instanceId.trim()
    taskIdsToRemove.add(buildTaskId(instanceId))
    const snapshot = await loadInstanceSnapshot(instanceId)
    if (snapshot) {
      const { removableTaskIds } = buildDesiredTasks(snapshot)
      for (const id of removableTaskIds) {
        taskIdsToRemove.add(id)
      }
    }
    const syncRecords = await db<UnifiedWorkSyncRecord>(UnifiedWorkSyncRecords.name)
      .where('instanceId', instanceId)
      .select('taskId')
    for (const record of syncRecords) {
      if (record.taskId) {
        taskIdsToRemove.add(record.taskId)
      }
    }
  }

  const deleteRecord = deleteUnifiedWorkSyncRecordFactory({ db })
  const results: UnifiedWorkRemoveDiagnosisItem[] = []
  const token = await resolveEffectiveToken(effective.host, effective.tokenOverride)
  const url = `${effective.host}/api/v1/unifiedWork/removeWorkItem`

  for (const taskId of taskIdsToRemove) {
    if (!token) {
      let localRecordDeleted = false
      try {
        await deleteRecord({ taskId })
        localRecordDeleted = true
      } catch {}
      results.push({
        taskId,
        url,
        durationMs: 0,
        error: 'Could not obtain a unified work access token',
        success: false,
        localRecordDeleted
      })
      continue
    }

    const startTime = Date.now()
    try {
      const response = await axios.post(
        url,
        {
          systemCode: effective.systemCode,
          taskId
        },
        {
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json'
          },
          timeout: REQUEST_TIMEOUT_MS
        }
      )
      const durationMs = Date.now() - startTime
      const success = isRemoveSuccess(response.data) || response.status === 200
      let localRecordDeleted = false
      try {
        await deleteRecord({ taskId })
        localRecordDeleted = true
      } catch (delErr) {
        unifiedWorkSyncLogger.warn(
          { taskId, error: formatErrorDetails(delErr) },
          '[WORK_SYNC] Failed to delete local record after remove'
        )
      }
      results.push({
        taskId,
        url,
        statusCode: response.status,
        durationMs,
        responseBody: response.data,
        success,
        localRecordDeleted
      })
    } catch (err) {
      const durationMs = Date.now() - startTime
      const errorDetails = formatErrorDetails(err)
      let localRecordDeleted = false
      try {
        await deleteRecord({ taskId })
        localRecordDeleted = true
      } catch {}
      results.push({
        taskId,
        url,
        statusCode:
          typeof errorDetails.status === 'number' ? errorDetails.status : undefined,
        durationMs,
        responseBody: errorDetails.responseBody,
        error: errorDetails.message,
        success: false,
        localRecordDeleted
      })
    }
  }

  return {
    effectiveConfig: {
      host: effective.host,
      systemCode: effective.systemCode,
      hasToken: Boolean(token)
    },
    results,
    summary: {
      total: results.length,
      successCount: results.filter((r) => r.success).length,
      failCount: results.filter((r) => !r.success).length,
      localDeletedCount: results.filter((r) => r.localRecordDeleted).length
    }
  }
}
