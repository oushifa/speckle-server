import crs from 'crypto-random-string'
import type { Knex } from 'knex'
import { UnifiedWorkSyncRecords } from '@/modules/core/dbSchema'

export const UnifiedWorkSyncStatus = {
  Success: 'SUCCESS',
  Failed: 'FAILED'
} as const

export type UnifiedWorkSyncStatusValue =
  (typeof UnifiedWorkSyncStatus)[keyof typeof UnifiedWorkSyncStatus]

export type UnifiedWorkSyncRecord = {
  id: string
  instanceId: string
  taskId: string
  systemCode: string
  stepIndex: number
  approverId: string | null
  account: string | null
  status: UnifiedWorkSyncStatusValue
  errorType: string | null
  errorMessage: string | null
  errorDetail: Record<string, unknown> | null
  attempts: number
  lastAttemptAt: Date
  createdAt: Date
  updatedAt: Date
}

const jsonValue = (db: Knex, value: unknown) =>
  value === null || value === undefined
    ? null
    : db.raw('?::json', [JSON.stringify(value)])

export const upsertUnifiedWorkSyncRecordFactory =
  (deps: { db: Knex }) =>
  async (params: {
    instanceId: string
    taskId: string
    systemCode: string
    stepIndex: number
    approverId?: string | null
    account?: string | null
    status: UnifiedWorkSyncStatusValue
    errorType?: string | null
    errorMessage?: string | null
    errorDetail?: Record<string, unknown> | null
  }) => {
    const { db } = deps
    const now = new Date()
    const existing = await db<UnifiedWorkSyncRecord>(UnifiedWorkSyncRecords.name)
      .where('taskId', params.taskId)
      .first()

    const payload = {
      instanceId: params.instanceId,
      taskId: params.taskId,
      systemCode: params.systemCode,
      stepIndex: params.stepIndex,
      approverId: params.approverId ?? null,
      account: params.account ?? null,
      status: params.status,
      errorType: params.errorType ?? null,
      errorMessage: params.errorMessage ?? null,
      errorDetail: jsonValue(db, params.errorDetail ?? null),
      lastAttemptAt: now,
      updatedAt: now
    }

    if (existing) {
      await db(UnifiedWorkSyncRecords.name)
        .where('taskId', params.taskId)
        .update({
          ...payload,
          attempts: (existing.attempts || 0) + 1
        })
      return
    }

    await db(UnifiedWorkSyncRecords.name).insert({
      id: crs({ length: 10 }),
      ...payload,
      attempts: 1,
      createdAt: now
    })
  }

/**
 * 查询单个审批人在指定流程实例上的最新推送状态，用于前端展示推送徽章与重试按钮。
 *
 * 同一实例共用固定 taskId（SPK-${instanceId}）时，当前节点如有多个审批人，记录的
 * approverId 字段仅保存其中一个；因此先按 approverId 精确查询（兼容存量按人拆分记录），
 * 未命中时再回退按固定 taskId 查询该实例最新记录。
 */
export const getUnifiedWorkSyncRecordForUserFactory =
  (deps: { db: Knex }) => async (params: { instanceId: string; userId: string }) => {
    const byApprover = await deps
      .db<UnifiedWorkSyncRecord>(UnifiedWorkSyncRecords.name)
      .where('instanceId', params.instanceId)
      .where('approverId', params.userId)
      .orderBy('updatedAt', 'desc')
      .first()

    if (byApprover) return byApprover

    return (
      (await deps
        .db<UnifiedWorkSyncRecord>(UnifiedWorkSyncRecords.name)
        .where('instanceId', params.instanceId)
        .where('taskId', `SPK-${params.instanceId}`)
        .orderBy('updatedAt', 'desc')
        .first()) || null
    )
  }

export const deleteUnifiedWorkSyncRecordFactory =
  (deps: { db: Knex }) => async (params: { taskId: string }) => {
    await deps.db(UnifiedWorkSyncRecords.name).where('taskId', params.taskId).del()
  }
