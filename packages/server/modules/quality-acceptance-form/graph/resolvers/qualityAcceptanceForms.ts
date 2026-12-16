import type { Resolvers } from '@/modules/core/graph/generated/graphql'
import { db } from '@/db/knex'
import { getBlobsFactory } from '@/modules/blobstorage/repositories'
import {
  buildApprovalBindingSubjectKey,
  getApprovalFlowBindingBySubjectKeyFactory
} from '@/modules/flow/repositories/approvalBindings'
import { getApprovalSubjectHandler } from '@/modules/flow/services/subjectHandlers'
import {
  countQualityAcceptanceFormsFactory,
  deleteQualityAcceptanceFormFactory,
  getQualityAcceptanceFormsFactory,
  updateQualityAcceptanceFormFactory
} from '@/modules/quality-acceptance-form/repositories/qualityAcceptanceForms'
import { getBoqItemFactory } from '@/modules/bop-item/repositories/boq'
import { BadRequestError, ForbiddenError } from '@/modules/shared/errors'
import { getProjectDbClient } from '@/modules/multiregion/utils/dbSelector'
import { throwIfAuthNotOk } from '@/modules/shared/helpers/errorHelper'
import type { GraphQLContext } from '@/modules/shared/helpers/typeHelper'
import type { BIM } from '@/modules/quality-acceptance-form/helpers/types'
import { adminOverrideEnabled } from '@/modules/shared/helpers/envHelper'
import { isNonNullable, Roles } from '@speckle/shared'
import { keyBy } from 'lodash-es'
import { recalculateProjectCostSummaryFactory } from '@/modules/project-statistics/services/projectCostSummaries'
import { ApprovalFlowInstanceStatus } from '@/modules/flow/repositories/approvalFlows'
import { scheduleApprovalFlowTodoSync } from '@/modules/unified-work-sync/services/approvalFlowTodoSync'
import {
  ApprovalFlowSubscriptions,
  publish
} from '@/modules/shared/utils/subscriptions'
import {
  createQualityAcceptanceFormEntryFactory,
  importQualityAcceptanceFormsFactory,
  normalizeApproveStatus,
  normalizeAttachments,
  normalizeBIM,
  QUALITY_ACCEPTANCE_FORM_TABLE
} from '@/modules/quality-acceptance-form/services/qualityAcceptanceForms'
import {
  canDeleteQualityAcceptanceForm,
  canEditQualityAcceptanceForm,
  isQualityAcceptanceFormStatusLocked,
  QUALITY_ACCEPTANCE_LOCKED_BY_STATUS_MESSAGE,
  QUALITY_ACCEPTANCE_OCCUPIED_MESSAGE,
  resolveQualityAcceptanceReviewStatus
} from '@/modules/quality-acceptance-form/helpers/formLock'

const hasServerAdminOverride = (ctx: GraphQLContext) =>
  adminOverrideEnabled() && ctx.role === Roles.Server.Admin

const loadFormBindingState = async (params: {
  projectId: string
  formId: string
  formReviewStatus?: string | null
}) => {
  const subjectKey = buildApprovalBindingSubjectKey({
    subjectType: 'FORM_RECORD',
    subjectTable: QUALITY_ACCEPTANCE_FORM_TABLE,
    subjectId: params.formId
  })
  const rawBinding = await getApprovalFlowBindingBySubjectKeyFactory({ db })(subjectKey)
  const binding =
    rawBinding && rawBinding.projectId === params.projectId ? rawBinding : null
  return {
    binding,
    reviewStatus: resolveQualityAcceptanceReviewStatus({
      bindingStatus: binding?.status || null,
      reviewStatus: params.formReviewStatus
    }),
    lastSubmittedBy: binding?.lastSubmittedBy ? String(binding.lastSubmittedBy) : null
  }
}

/** 把表单上存的 blob id 数组还原成 BlobMetadata（附件 / 过程文件共用） */
const resolveQualityAcceptanceBlobMetadata = async (params: {
  blobIds?: string[] | null
  projectId?: string | null
}) => {
  const blobIds = params.blobIds || []
  const projectId = params.projectId
  if (!blobIds.length || !projectId) return []

  const projectDb = await getProjectDbClient({ projectId })
  const blobs = await getBlobsFactory({ db: projectDb })({
    blobIds,
    streamId: projectId
  })
  const blobsById = keyBy(blobs, (blob) => blob.id)
  return blobIds.map((blobId) => blobsById[blobId] || null).filter(isNonNullable)
}

type CreateQualityAcceptanceFormArgs = {
  projectId: string
  flowId?: string | null
  name?: string | null
  boqItemId?: string | null
  code?: string | null
  inspectionLotNumber?: string | null
  acceptancePart?: string | null
  acceptanceContent?: string | null
  actualStartDate?: string | null
  actualFinishDate?: string | null
  inspector?: string | null
  attachments?: string[] | null
  processAttachments?: string[] | null
  workVolume?: number | null
  unit?: string | null
  BIM?: BIM | null
  BIMelement?: string[] | null
  timeZone?: string | null
  approveStatus?: string | null
}

const resolvers = {
  QualityAcceptanceForm: {
    boqItem: async (parent: {
      boqItemId?: string | null
      project_id?: string | null
    }) => {
      if (!parent.boqItemId || !parent.project_id) return null
      const projectDb = await getProjectDbClient({ projectId: parent.project_id })
      return await getBoqItemFactory({ db: projectDb })({
        projectId: parent.project_id,
        id: parent.boqItemId
      })
    },
    inspector: async (
      parent: { inspector?: string | null },
      _args: unknown,
      ctx: GraphQLContext
    ) => {
      if (!parent.inspector) return null
      return await ctx.loaders.users.getUser.load(parent.inspector)
    },
    inspectorId: (parent: { inspector?: string | null }) => parent.inspector || null,
    creator: async (
      parent: { creator?: string | null },
      _args: unknown,
      ctx: GraphQLContext
    ) => {
      if (!parent.creator) return null
      return await ctx.loaders.users.getUser.load(parent.creator)
    },
    creatorId: (parent: { creator?: string | null }) => parent.creator || null,
    projectId: (parent: { project_id?: string | null }) => parent.project_id || null,
    BIM: (parent: { BIM?: BIM | null; BIMelement?: string[] | null }) =>
      normalizeBIM(parent.BIM, parent.BIMelement),
    BIMelement: (parent: { BIM?: BIM | null; BIMelement?: string[] | null }) =>
      normalizeBIM(parent.BIM, parent.BIMelement)?.flatMap((e) => e.applicationIds) ||
      null,
    attachments: (parent: {
      attachments?: string[] | null
      project_id?: string | null
    }) =>
      resolveQualityAcceptanceBlobMetadata({
        blobIds: parent.attachments,
        projectId: parent.project_id
      }),
    processAttachments: (parent: {
      processAttachments?: string[] | null
      project_id?: string | null
    }) =>
      resolveQualityAcceptanceBlobMetadata({
        blobIds: parent.processAttachments,
        projectId: parent.project_id
      }),
    occupiedMeasurementId: (parent: { occupiedMeasurementId?: string | null }) =>
      parent.occupiedMeasurementId || null
  },
  Project: {
    qualityAcceptanceForms: async (
      parent: { id: string },
      args: {
        input?: { search?: string | null; cursor?: string | null; limit?: number }
      },
      ctx: GraphQLContext
    ) => {
      if (!hasServerAdminOverride(ctx)) {
        const canRead = await ctx.authPolicies.project.canRead({
          projectId: parent.id,
          userId: ctx.userId
        })
        throwIfAuthNotOk(canRead)
      }

      const projectDb = await getProjectDbClient({ projectId: parent.id })
      const [res, totalCount] = await Promise.all([
        getQualityAcceptanceFormsFactory({ db: projectDb })({
          projectId: parent.id,
          search: args.input?.search ?? null,
          cursor: args.input?.cursor ?? null,
          limit: args.input?.limit ?? 25
        }),
        countQualityAcceptanceFormsFactory({ db: projectDb })({
          projectId: parent.id,
          search: args.input?.search ?? null
        })
      ])

      return {
        totalCount,
        cursor: res.cursor,
        items: res.items
      }
    }
  },
  ProjectMutations: {
    qualityAcceptanceMutations: () => ({})
  },
  QualityAcceptanceMutations: {
    createForm: async (
      _parent: unknown,
      args: { input: CreateQualityAcceptanceFormArgs },
      ctx: GraphQLContext
    ) => {
      if (!hasServerAdminOverride(ctx)) {
        const canUpdate = await ctx.authPolicies.project.canRead({
          projectId: args.input.projectId,
          userId: ctx.userId
        })
        throwIfAuthNotOk(canUpdate)
      }

      const projectDb = await getProjectDbClient({ projectId: args.input.projectId })
      if (!ctx.userId) throw new BadRequestError('Authentication required')
      const created = await createQualityAcceptanceFormEntryFactory({
        db,
        projectDb
      })({
        input: args.input,
        actorUserId: ctx.userId
      })
      await recalculateProjectCostSummaryFactory({ db: projectDb })({
        projectId: args.input.projectId
      })
      return created
    },
    importForms: async (
      _parent: unknown,
      args: {
        input: {
          projectId: string
          items: Array<
            Omit<CreateQualityAcceptanceFormArgs, 'projectId'> & { rowNumber: number }
          >
        }
      },
      ctx: GraphQLContext
    ) => {
      if (!hasServerAdminOverride(ctx)) {
        const canUpdate = await ctx.authPolicies.project.canRead({
          projectId: args.input.projectId,
          userId: ctx.userId
        })
        throwIfAuthNotOk(canUpdate)
      }
      if (!ctx.userId) throw new BadRequestError('Authentication required')

      const projectDb = await getProjectDbClient({ projectId: args.input.projectId })
      const result = await importQualityAcceptanceFormsFactory({
        db,
        projectDb
      })({
        projectId: args.input.projectId,
        items: args.input.items,
        actorUserId: ctx.userId
      })

      await recalculateProjectCostSummaryFactory({ db: projectDb })({
        projectId: args.input.projectId
      })

      return {
        createdCount: result.createdCount,
        failedCount: result.failedCount,
        failedRows: result.failedRows.map(
          (row) => `第 ${row.rowNumber} 行：${row.error}`
        )
      }
    },
    updateForm: async (
      _parent: unknown,
      args: {
        input: {
          projectId: string
          id: string
          name?: string | null
          boqItemId?: string | null
          code?: string | null
          inspectionLotNumber?: string | null
          acceptancePart?: string | null
          acceptanceContent?: string | null
          actualStartDate?: string | null
          actualFinishDate?: string | null
          inspector?: string | null
          attachments?: string[] | null
          processAttachments?: string[] | null
          workVolume?: number | null
          unit?: string | null
          BIM?: BIM | null
          BIMelement?: string[] | null
          timeZone?: string | null
          approveStatus?: string | null
        }
      },
      ctx: GraphQLContext
    ) => {
      if (!hasServerAdminOverride(ctx)) {
        const canUpdate = await ctx.authPolicies.project.canRead({
          projectId: args.input.projectId,
          userId: ctx.userId
        })
        throwIfAuthNotOk(canUpdate)
      }
      if (!ctx.userId) throw new BadRequestError('Authentication required')

      const projectDb = await getProjectDbClient({ projectId: args.input.projectId })
      const existingForm = await projectDb(QUALITY_ACCEPTANCE_FORM_TABLE)
        .where('id', args.input.id)
        .andWhere('project_id', args.input.projectId)
        .first()
      if (!existingForm) throw new BadRequestError('Quality acceptance form not found')

      const { binding, reviewStatus, lastSubmittedBy } = await loadFormBindingState({
        projectId: args.input.projectId,
        formId: args.input.id,
        formReviewStatus: existingForm.reviewStatus
      })
      const isAdmin = ctx.role === Roles.Server.Admin

      if (binding) {
        if (binding.status === 'IN_REVIEW') {
          throw new BadRequestError(
            'Quality acceptance form cannot be edited while approval is in review'
          )
        }

        if (binding.status === 'RETURNED') {
          const subjectHandler = getApprovalSubjectHandler({
            subjectType: 'FORM_RECORD',
            subjectTable: QUALITY_ACCEPTANCE_FORM_TABLE
          })
          await subjectHandler.canEditWhenReturned({
            projectId: args.input.projectId,
            subjectType: 'FORM_RECORD',
            subjectId: args.input.id,
            subjectTable: QUALITY_ACCEPTANCE_FORM_TABLE
          })
        }
      }

      if (
        !canEditQualityAcceptanceForm({
          reviewStatus,
          creatorId: existingForm.creator,
          lastSubmittedBy,
          occupiedMeasurementId: existingForm.occupiedMeasurementId,
          userId: ctx.userId,
          isAdmin
        })
      ) {
        throw new ForbiddenError('当前状态下无权编辑该质量验收单')
      }

      // 查验中 / 已查验：不可编辑（含附件）
      if (isQualityAcceptanceFormStatusLocked(existingForm)) {
        throw new BadRequestError(QUALITY_ACCEPTANCE_LOCKED_BY_STATUS_MESSAGE)
      }
      if (existingForm.occupiedMeasurementId) {
        throw new BadRequestError(QUALITY_ACCEPTANCE_OCCUPIED_MESSAGE)
      }

      const updated = await updateQualityAcceptanceFormFactory({ db: projectDb })(
        args.input.id,
        {
          name: args.input.name ?? null,
          boqItemId: args.input.boqItemId ?? null,
          code: args.input.code ?? null,
          inspectionLotNumber: args.input.inspectionLotNumber ?? null,
          acceptancePart: args.input.acceptancePart ?? null,
          acceptanceContent: args.input.acceptanceContent ?? null,
          actualStartDate: args.input.actualStartDate ?? null,
          actualFinishDate: args.input.actualFinishDate ?? null,
          inspector: args.input.inspector ?? null,
          attachments: args.input.attachments ?? null,
          processAttachments: args.input.processAttachments ?? null,
          ['project_id']: args.input.projectId,
          workVolume: args.input.workVolume ?? null,
          unit: args.input.unit ?? null,
          BIM: normalizeBIM(args.input.BIM ?? null, args.input.BIMelement ?? null),
          timeZone: args.input.timeZone ?? null,
          approveStatus: normalizeApproveStatus(args.input.approveStatus)
        }
      )
      if (!updated) throw new BadRequestError('Quality acceptance form not found')
      await recalculateProjectCostSummaryFactory({ db: projectDb })({
        projectId: args.input.projectId
      })
      return updated
    },
    /**
     * 只更新附件 / 过程文件。
     * 与 updateForm 不同：这里**不做**"查验中/已查验""被月度验工占用"的锁定校验，
     * 因为验收完成后经常需要补传过程文件；权限仍与其它写操作一致。
     */
    updateFormAttachments: async (
      _parent: unknown,
      args: {
        input: {
          projectId: string
          id: string
          attachments?: string[] | null
          processAttachments?: string[] | null
        }
      },
      ctx: GraphQLContext
    ) => {
      if (!hasServerAdminOverride(ctx)) {
        const canUpdate = await ctx.authPolicies.project.canRead({
          projectId: args.input.projectId,
          userId: ctx.userId
        })
        throwIfAuthNotOk(canUpdate)
      }
      if (!ctx.userId) throw new BadRequestError('Authentication required')

      const projectDb = await getProjectDbClient({ projectId: args.input.projectId })
      const existingForm = await projectDb(QUALITY_ACCEPTANCE_FORM_TABLE)
        .where('id', args.input.id)
        .andWhere('project_id', args.input.projectId)
        .first()
      if (!existingForm) throw new BadRequestError('Quality acceptance form not found')

      const { reviewStatus, lastSubmittedBy } = await loadFormBindingState({
        projectId: args.input.projectId,
        formId: args.input.id,
        formReviewStatus: existingForm.reviewStatus
      })
      if (
        !canEditQualityAcceptanceForm({
          reviewStatus,
          creatorId: existingForm.creator,
          lastSubmittedBy,
          occupiedMeasurementId: existingForm.occupiedMeasurementId,
          userId: ctx.userId,
          isAdmin: ctx.role === Roles.Server.Admin
        })
      ) {
        throw new ForbiddenError('当前状态下无权修改该质量验收单附件')
      }

      const updated = await updateQualityAcceptanceFormFactory({ db: projectDb })(
        args.input.id,
        {
          attachments: normalizeAttachments(args.input.attachments),
          processAttachments: normalizeAttachments(args.input.processAttachments)
        }
      )
      if (!updated) throw new BadRequestError('Quality acceptance form not found')
      return updated
    },
    deleteForm: async (
      _parent: unknown,
      args: { input: { projectId: string; id: string } },
      ctx: GraphQLContext
    ) => {
      if (!hasServerAdminOverride(ctx)) {
        const canUpdate = await ctx.authPolicies.project.canRead({
          projectId: args.input.projectId,
          userId: ctx.userId
        })
        throwIfAuthNotOk(canUpdate)
      }
      if (!ctx.userId) throw new BadRequestError('Authentication required')

      const projectDb = await getProjectDbClient({ projectId: args.input.projectId })
      const existingForm = await projectDb(QUALITY_ACCEPTANCE_FORM_TABLE)
        .where('id', args.input.id)
        .andWhere('project_id', args.input.projectId)
        .first()
      if (existingForm?.occupiedMeasurementId) {
        throw new BadRequestError('该质量验收单已被月度验工关联，不可删除')
      }

      if (existingForm) {
        const { binding, reviewStatus, lastSubmittedBy } = await loadFormBindingState({
          projectId: args.input.projectId,
          formId: args.input.id,
          formReviewStatus: existingForm.reviewStatus
        })
        if (
          !canDeleteQualityAcceptanceForm({
            reviewStatus,
            creatorId: existingForm.creator,
            lastSubmittedBy,
            occupiedMeasurementId: existingForm.occupiedMeasurementId,
            approveStatus: existingForm.approveStatus,
            userId: ctx.userId,
            isAdmin: ctx.role === Roles.Server.Admin
          })
        ) {
          throw new ForbiddenError('当前状态下无权删除该质量验收单')
        }

        if (binding) {
          const nonTerminalInstances = await db('approval_flow_instances')
            .where('bindingId', binding.id)
            .whereIn('status', [
              ApprovalFlowInstanceStatus.Pending,
              ApprovalFlowInstanceStatus.Returned
            ])
            .select('id')

          if (nonTerminalInstances.length > 0) {
            const instanceIds = nonTerminalInstances.map((inst: { id: string }) =>
              String(inst.id)
            )
            await db('approval_flow_instances').whereIn('id', instanceIds).update({
              status: ApprovalFlowInstanceStatus.Canceled,
              updatedAt: new Date()
            })
            await db('approval_flow_instance_steps')
              .whereIn('instanceId', instanceIds)
              .whereIn('status', ['PENDING', 'WAITING'])
              .update({
                status: 'CANCELED',
                completedAt: new Date()
              })
            for (const instanceId of instanceIds) {
              scheduleApprovalFlowTodoSync({
                instanceId,
                reason: 'quality-acceptance-form-deleted'
              })
            }
          }

          await db('approval_flow_bindings').where('id', binding.id).delete()
          await publish(ApprovalFlowSubscriptions.ApprovalFlowTodoCountUpdated, {
            approvalFlowTodoCountUpdated: {
              pendingForMeCount: 0
            }
          })
        }
      }

      const deleted = await deleteQualityAcceptanceFormFactory({ db: projectDb })(
        args.input.id
      )
      await recalculateProjectCostSummaryFactory({ db: projectDb })({
        projectId: args.input.projectId
      })
      return deleted
    }
  }
} as unknown as Resolvers

export default resolvers
