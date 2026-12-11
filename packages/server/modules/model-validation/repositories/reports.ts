import cryptoRandomString from 'crypto-random-string'
import type { Knex } from 'knex'
import type {
  DeclaredDiscipline,
  SourceDisciplineCounts,
  ValidationSummary
} from '@/modules/model-validation/services/types'

export const MODEL_VALIDATION_REPORTS_TABLE = 'model_validation_reports'

export type ModelValidationReportStatus = 'queued' | 'running' | 'succeeded' | 'failed'

export type ModelValidationReportRecord = {
  id: string
  reportNo: string
  projectId: string
  modelId: string | null
  versionId: string | null
  objectId: string
  fileUploadId: string | null
  modelName: string
  fileFormat: string | null
  fileSize: string | number | null
  declaredDiscipline: DeclaredDiscipline
  sourceCounts: SourceDisciplineCounts | null
  status: ModelValidationReportStatus
  durationMs: number | null
  totalElements: number | null
  passedChecks: number | null
  failedChecks: number | null
  dataIssueCount: number | null
  spatialIssueCount: number | null
  summaryJson: ValidationSummary | null
  docxObjectKey: string | null
  csvDataObjectKey: string | null
  csvSpatialObjectKey: string | null
  errorMessage: string | null
  creator: string
  updater: string
  createdAt: Date
  updatedAt: Date
}

export const generateReportId = () => cryptoRandomString({ length: 10 })

export const generateReportNo = () => {
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const datePart = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`
  const suffix = cryptoRandomString({ length: 6, type: 'alphanumeric' }).toUpperCase()
  return `MV-${datePart}-${suffix}`
}

export type CreateModelValidationReportInput = {
  projectId: string
  modelId?: string | null
  versionId?: string | null
  objectId: string
  fileUploadId?: string | null
  modelName: string
  fileFormat?: string | null
  fileSize?: number | null
  declaredDiscipline?: DeclaredDiscipline
  sourceCounts?: SourceDisciplineCounts | null
  status?: ModelValidationReportStatus
  creator: string
}

export const createModelValidationReportFactory =
  (deps: { db: Knex }) =>
  async (
    input: CreateModelValidationReportInput
  ): Promise<ModelValidationReportRecord> => {
    const now = new Date()
    const record = {
      id: generateReportId(),
      reportNo: generateReportNo(),
      projectId: input.projectId,
      modelId: input.modelId ?? null,
      versionId: input.versionId ?? null,
      objectId: input.objectId,
      fileUploadId: input.fileUploadId ?? null,
      modelName: input.modelName,
      fileFormat: input.fileFormat ?? null,
      fileSize: input.fileSize ?? null,
      declaredDiscipline: input.declaredDiscipline || 'auto',
      sourceCounts: input.sourceCounts ?? null,
      status: input.status || 'queued',
      durationMs: null,
      totalElements: null,
      passedChecks: null,
      failedChecks: null,
      dataIssueCount: null,
      spatialIssueCount: null,
      summaryJson: null,
      docxObjectKey: null,
      csvDataObjectKey: null,
      csvSpatialObjectKey: null,
      errorMessage: null,
      creator: input.creator,
      updater: input.creator,
      createdAt: now,
      updatedAt: now
    }

    const [created] = await deps
      .db<ModelValidationReportRecord>(MODEL_VALIDATION_REPORTS_TABLE)
      .insert(record)
      .returning('*')

    return created
  }

export const updateModelValidationReportFactory =
  (deps: { db: Knex }) =>
  async (params: {
    projectId: string
    reportId: string
    patch: Partial<
      Omit<ModelValidationReportRecord, 'id' | 'projectId' | 'creator' | 'createdAt'>
    >
  }): Promise<ModelValidationReportRecord | null> => {
    const [updated] = await deps
      .db<ModelValidationReportRecord>(MODEL_VALIDATION_REPORTS_TABLE)
      .where({ id: params.reportId, projectId: params.projectId })
      .update({
        ...params.patch,
        updatedAt: new Date()
      })
      .returning('*')

    return updated || null
  }

export const getModelValidationReportFactory =
  (deps: { db: Knex }) =>
  async (params: {
    projectId: string
    reportId: string
  }): Promise<ModelValidationReportRecord | null> => {
    const row = await deps
      .db<ModelValidationReportRecord>(MODEL_VALIDATION_REPORTS_TABLE)
      .where({ id: params.reportId, projectId: params.projectId })
      .first()
    return row || null
  }

export const listModelValidationReportsFactory =
  (deps: { db: Knex }) =>
  async (params: {
    projectId: string
    modelId?: string | null
    versionId?: string | null
    limit?: number
  }): Promise<ModelValidationReportRecord[]> => {
    const q = deps
      .db<ModelValidationReportRecord>(MODEL_VALIDATION_REPORTS_TABLE)
      .where({ projectId: params.projectId })
      .orderBy('createdAt', 'desc')
      .limit(Math.max(1, Math.min(params.limit ?? 20, 100)))

    if (params.modelId) q.andWhere({ modelId: params.modelId })
    if (params.versionId) q.andWhere({ versionId: params.versionId })

    return await q
  }
