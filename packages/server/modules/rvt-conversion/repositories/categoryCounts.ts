import type { Knex } from 'knex'
import cryptoRandomString from 'crypto-random-string'
import { BranchCommits, Commits, Objects, StreamCommits } from '@/modules/core/dbSchema'
import { RvtVersionCategoryCounts } from '@/modules/rvt-conversion/dbSchema'
import type { CategoryCounts } from '@/modules/rvt-conversion/services/categoryCounts'

export type CategoryCountsRecordStatus =
  | 'bound'
  | 'pending_ingestion'
  | 'unverified'
  | 'invalidated'

export type RvtVersionCategoryCountsRecord = {
  id: string
  projectId: string
  modelId: string | null
  jobId: string | null
  ingestionId: string | null
  versionId: string | null
  status: CategoryCountsRecordStatus
  categoryCounts: CategoryCounts
  sourceFormat: string
  verificationNote: string | null
  createdAt: Date
  updatedAt: Date
}

const table = (db: Knex) =>
  db<RvtVersionCategoryCountsRecord>(RvtVersionCategoryCounts.name)
const cols = RvtVersionCategoryCounts.withoutTablePrefix.col

const generateId = () => cryptoRandomString({ length: 10 })

export type VersionOwnershipCheckResult =
  | { ok: true; commitId: string; referencedObject: string }
  | {
      ok: false
      reason:
        | 'placeholder_latest'
        | 'is_root_object_id'
        | 'commit_not_found'
        | 'project_mismatch'
        | 'model_mismatch'
      detail: string
    }

/**
 * Verifies that `versionId` is a real commit ID belonging to `projectId` (and `modelId`
 * if provided), and is NOT the placeholder `latest` nor a root object ID.
 */
export const verifyVersionOwnershipFactory =
  (deps: { db: Knex }) =>
  async (params: {
    projectId: string
    modelId?: string | null
    versionId: string
  }): Promise<VersionOwnershipCheckResult> => {
    const trimmed = params.versionId.trim()
    if (!trimmed || trimmed.toLowerCase() === 'latest') {
      return {
        ok: false,
        reason: 'placeholder_latest',
        detail: `versionId "${params.versionId}" is a placeholder and cannot be bound directly.`
      }
    }

    const commit = await deps
      .db(Commits.name)
      .where(Commits.col.id, trimmed)
      .first<{ id: string; referencedObject: string | null } | undefined>(
        Commits.col.id,
        Commits.col.referencedObject
      )

    if (!commit) {
      const obj = await deps
        .db(Objects.name)
        .where({
          [Objects.withoutTablePrefix.col.id]: trimmed,
          [Objects.withoutTablePrefix.col.streamId]: params.projectId
        })
        .first<{ id: string } | undefined>(Objects.withoutTablePrefix.col.id)

      if (obj) {
        return {
          ok: false,
          reason: 'is_root_object_id',
          detail: `versionId "${trimmed}" matches a Speckle object ID instead of a commit ID.`
        }
      }

      return {
        ok: false,
        reason: 'commit_not_found',
        detail: `Commit "${trimmed}" does not exist.`
      }
    }

    if (commit.referencedObject && commit.referencedObject === trimmed) {
      return {
        ok: false,
        reason: 'is_root_object_id',
        detail: `versionId "${trimmed}" matches its commit referencedObject (root object ID).`
      }
    }

    const streamCommit = await deps
      .db(StreamCommits.name)
      .where({
        [StreamCommits.withoutTablePrefix.col.streamId]: params.projectId,
        [StreamCommits.withoutTablePrefix.col.commitId]: trimmed
      })
      .first()
    if (!streamCommit) {
      return {
        ok: false,
        reason: 'project_mismatch',
        detail: `Commit "${trimmed}" does not belong to project "${params.projectId}".`
      }
    }

    if (params.modelId) {
      const branchCommit = await deps
        .db(BranchCommits.name)
        .where({
          [BranchCommits.withoutTablePrefix.col.branchId]: params.modelId,
          [BranchCommits.withoutTablePrefix.col.commitId]: trimmed
        })
        .first()
      if (!branchCommit) {
        return {
          ok: false,
          reason: 'model_mismatch',
          detail: `Commit "${trimmed}" does not belong to model "${params.modelId}".`
        }
      }
    }

    return {
      ok: true,
      commitId: commit.id,
      referencedObject: commit.referencedObject || ''
    }
  }

/**
 * Replaces the full categoryCounts snapshot for a verified versionId.
 * Never accumulates; duplicate arrivals overwrite with the new snapshot.
 */
export const upsertBoundVersionCategoryCountsFactory =
  (deps: { db: Knex }) =>
  async (params: {
    projectId: string
    modelId: string | null
    jobId: string | null
    ingestionId?: string | null
    versionId: string
    categoryCounts: CategoryCounts
    sourceFormat?: string
  }): Promise<RvtVersionCategoryCountsRecord> => {
    const now = new Date()
    const [row] = await deps.db.raw<{ rows: RvtVersionCategoryCountsRecord[] }>(
      `
      INSERT INTO "${RvtVersionCategoryCounts.name}" (
        "${cols.id}",
        "${cols.projectId}",
        "${cols.modelId}",
        "${cols.jobId}",
        "${cols.ingestionId}",
        "${cols.versionId}",
        "${cols.status}",
        "${cols.categoryCounts}",
        "${cols.sourceFormat}",
        "${cols.verificationNote}",
        "${cols.createdAt}",
        "${cols.updatedAt}"
      ) VALUES (?, ?, ?, ?, ?, ?, 'bound', ?::jsonb, ?, NULL, ?, ?)
      ON CONFLICT ("${cols.versionId}") WHERE "${cols.versionId}" IS NOT NULL
      DO UPDATE SET
        "${cols.projectId}" = EXCLUDED."${cols.projectId}",
        "${cols.modelId}" = COALESCE(EXCLUDED."${cols.modelId}", "${RvtVersionCategoryCounts.name}"."${cols.modelId}"),
        "${cols.jobId}" = COALESCE(EXCLUDED."${cols.jobId}", "${RvtVersionCategoryCounts.name}"."${cols.jobId}"),
        "${cols.ingestionId}" = COALESCE(EXCLUDED."${cols.ingestionId}", "${RvtVersionCategoryCounts.name}"."${cols.ingestionId}"),
        "${cols.status}" = 'bound',
        "${cols.categoryCounts}" = EXCLUDED."${cols.categoryCounts}",
        "${cols.sourceFormat}" = EXCLUDED."${cols.sourceFormat}",
        "${cols.verificationNote}" = NULL,
        "${cols.updatedAt}" = EXCLUDED."${cols.updatedAt}"
      RETURNING *
      `,
      [
        generateId(),
        params.projectId,
        params.modelId,
        params.jobId,
        params.ingestionId ?? null,
        params.versionId,
        JSON.stringify(params.categoryCounts),
        params.sourceFormat || 'rvt',
        now,
        now
      ]
    ).then((res) => res.rows)

    return row
  }

/**
 * Stages a valid categoryCounts snapshot when `ingestionId` arrives before the version exists.
 * Duplicate arrivals for the same `(projectId, jobId, ingestionId)` replace the snapshot.
 */
export const upsertPendingIngestionCategoryCountsFactory =
  (deps: { db: Knex }) =>
  async (params: {
    projectId: string
    modelId: string | null
    jobId: string
    ingestionId: string
    categoryCounts: CategoryCounts
    sourceFormat?: string
  }): Promise<RvtVersionCategoryCountsRecord> => {
    const now = new Date()
    const [row] = await deps.db
      .raw<{ rows: RvtVersionCategoryCountsRecord[] }>(
        `
      INSERT INTO "${RvtVersionCategoryCounts.name}" (
        "${cols.id}",
        "${cols.projectId}",
        "${cols.modelId}",
        "${cols.jobId}",
        "${cols.ingestionId}",
        "${cols.versionId}",
        "${cols.status}",
        "${cols.categoryCounts}",
        "${cols.sourceFormat}",
        "${cols.verificationNote}",
        "${cols.createdAt}",
        "${cols.updatedAt}"
      ) VALUES (?, ?, ?, ?, ?, NULL, 'pending_ingestion', ?::jsonb, ?, NULL, ?, ?)
      ON CONFLICT ("${cols.projectId}", "${cols.jobId}", "${cols.ingestionId}")
        WHERE "${cols.ingestionId}" IS NOT NULL AND "${cols.versionId}" IS NULL AND "${cols.status}" = 'pending_ingestion'
      DO UPDATE SET
        "${cols.categoryCounts}" = EXCLUDED."${cols.categoryCounts}",
        "${cols.updatedAt}" = EXCLUDED."${cols.updatedAt}"
      RETURNING *
      `,
        [
          generateId(),
          params.projectId,
          params.modelId,
          params.jobId,
          params.ingestionId,
          JSON.stringify(params.categoryCounts),
          params.sourceFormat || 'rvt',
          now,
          now
        ]
      )
      .then((res) => res.rows)

    return row
  }

/**
 * Records a snapshot whose version correlation could not be verified (e.g., `latest` or root
 * object ID without `ingestionId`). Never guesses the model's latest version.
 */
export const insertUnverifiedCategoryCountsFactory =
  (deps: { db: Knex }) =>
  async (params: {
    projectId: string
    modelId: string | null
    jobId: string | null
    ingestionId?: string | null
    categoryCounts: CategoryCounts
    verificationNote: string
    sourceFormat?: string
  }): Promise<RvtVersionCategoryCountsRecord> => {
    const now = new Date()
    const [row] = await table(deps.db)
      .insert({
        [cols.id]: generateId(),
        [cols.projectId]: params.projectId,
        [cols.modelId]: params.modelId,
        [cols.jobId]: params.jobId,
        [cols.ingestionId]: params.ingestionId ?? null,
        [cols.versionId]: null,
        [cols.status]: 'unverified',
        [cols.categoryCounts]: params.categoryCounts,
        [cols.sourceFormat]: params.sourceFormat || 'rvt',
        [cols.verificationNote]: params.verificationNote,
        [cols.createdAt]: now,
        [cols.updatedAt]: now
      })
      .returning('*')

    return row
  }

/**
 * Binds any pending_ingestion snapshot to the final created versionId (supports result-first order).
 */
export const bindPendingCategoryCountsByIngestionFactory =
  (deps: { db: Knex }) =>
  async (params: {
    projectId: string
    jobId?: string | null
    ingestionId: string
    versionId: string
  }): Promise<RvtVersionCategoryCountsRecord | null> => {
    const query = table(deps.db)
      .where({
        [cols.projectId]: params.projectId,
        [cols.ingestionId]: params.ingestionId,
        [cols.status]: 'pending_ingestion'
      })
      .orderBy(cols.updatedAt, 'desc')

    if (params.jobId) {
      query.andWhere(cols.jobId, params.jobId)
    }

    const pending = await query.first()
    if (!pending) return null

    const upsertBound = upsertBoundVersionCategoryCountsFactory(deps)
    const bound = await upsertBound({
      projectId: pending.projectId,
      modelId: pending.modelId,
      jobId: pending.jobId,
      ingestionId: pending.ingestionId,
      versionId: params.versionId,
      categoryCounts: pending.categoryCounts,
      sourceFormat: pending.sourceFormat
    })

    await table(deps.db).where(cols.id, pending.id).delete()
    return bound
  }

/**
 * Marks pending_ingestion snapshots as invalidated when the ingestion ultimately fails.
 */
export const invalidatePendingCategoryCountsByIngestionFactory =
  (deps: { db: Knex }) =>
  async (params: {
    projectId: string
    ingestionId: string
    reason?: string
  }): Promise<number> => {
    const count = await table(deps.db)
      .where({
        [cols.projectId]: params.projectId,
        [cols.ingestionId]: params.ingestionId,
        [cols.status]: 'pending_ingestion'
      })
      .update({
        [cols.status]: 'invalidated',
        [cols.verificationNote]: params.reason || 'Ingestion failed.',
        [cols.updatedAt]: new Date()
      })

    return count
  }

export const getVersionCategoryCountsFactory =
  (deps: { db: Knex }) =>
  async (params: {
    projectId: string
    versionId: string
  }): Promise<CategoryCounts | null> => {
    const row = await table(deps.db)
      .where({
        [cols.projectId]: params.projectId,
        [cols.versionId]: params.versionId,
        [cols.status]: 'bound'
      })
      .first<Pick<RvtVersionCategoryCountsRecord, 'categoryCounts'> | undefined>(
        cols.categoryCounts
      )

    if (!row || row.categoryCounts === null || row.categoryCounts === undefined) {
      return null
    }
    return row.categoryCounts
  }

export const getVersionCategoryCountsBatchFactory =
  (deps: { db: Knex }) =>
  async (params: {
    projectId: string
    versionIds: readonly string[]
  }): Promise<Map<string, CategoryCounts>> => {
    const map = new Map<string, CategoryCounts>()
    const uniqueIds = Array.from(new Set(params.versionIds.filter(Boolean)))
    if (!uniqueIds.length) return map

    const rows = await table(deps.db)
      .where({
        [cols.projectId]: params.projectId,
        [cols.status]: 'bound'
      })
      .whereIn(cols.versionId, uniqueIds)
      .select<Array<Pick<RvtVersionCategoryCountsRecord, 'versionId' | 'categoryCounts'>>>(
        cols.versionId,
        cols.categoryCounts
      )

    for (const row of rows) {
      if (row.versionId && row.categoryCounts) {
        map.set(row.versionId, row.categoryCounts)
      }
    }
    return map
  }
