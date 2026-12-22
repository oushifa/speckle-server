import type { Knex } from 'knex'
import { ensureError } from '@speckle/shared'
import { logger } from '@/observability/logging'
import { getProjectDbClient } from '@/modules/multiregion/utils/dbSelector'
import {
  getObjectChildrenStreamFactory,
  getObjectFactory
} from '@/modules/core/repositories/objects'
import { BranchCommits, Branches, Commits } from '@/modules/core/dbSchema'
import {
  createModelValidationReportFactory,
  getModelValidationReportFactory,
  updateModelValidationReportFactory,
  type ModelValidationReportRecord
} from '@/modules/model-validation/repositories/reports'
import { extractModelData } from '@/modules/model-validation/services/extractor'
import { runModelValidation } from '@/modules/model-validation/services/validator'
import {
  buildDataConsistencyCsv,
  buildSpatialRelationCsv
} from '@/modules/model-validation/services/csvBuilder'
import { buildValidationReportDocx } from '@/modules/model-validation/services/docxBuilder'
import { uploadValidationArtifacts } from '@/modules/model-validation/services/storage'
import type { RawSpeckleObject } from '@/modules/model-validation/services/geometry'
import type {
  DeclaredDiscipline,
  SourceCountsOrigin,
  SourceDisciplineCounts
} from '@/modules/model-validation/services/types'
import {
  aggregateRvtCategoryCountsToSourceCounts,
  loadIfcSourceCountsFromStorage
} from '@/modules/model-validation/services/sourceParser'
import { getVersionCategoryCountsFactory } from '@/modules/rvt-conversion/repositories/categoryCounts'
import { NotFoundError } from '@/modules/shared/errors'

const validationLogger = logger.child({ module: 'model-validation' })

export type ResolvedValidationTarget = {
  projectId: string
  modelId: string | null
  versionId: string | null
  objectId: string
  modelName: string
  fileUploadId: string | null
  fileFormat: string | null
  fileSize: number | null
  uploadTime: Date | null
}

const resolveValidationTarget = async (params: {
  projectDb: Knex
  projectId: string
  modelId?: string | null
  versionId?: string | null
  objectId?: string | null
  fileUploadId?: string | null
  modelName?: string | null
}): Promise<ResolvedValidationTarget> => {
  const { projectDb, projectId } = params
  let modelId = params.modelId || null
  let versionId = params.versionId || null
  let objectId = params.objectId || null
  let modelName = params.modelName || ''
  let fileUploadId = params.fileUploadId || null
  let fileFormat: string | null = null
  let fileSize: number | null = null
  let uploadTime: Date | null = null

  if (modelId && !modelName) {
    const branch = await projectDb(Branches.name)
      .where({ id: modelId, streamId: projectId })
      .first<{ id: string; name: string } | undefined>()
    if (branch?.name) {
      modelName = branch.name
    }
  }

  if (!objectId) {
    if (versionId) {
      const commit = await projectDb(Commits.name)
        .where({ id: versionId })
        .first<{ id: string; referencedObject: string; createdAt?: Date } | undefined>()
      if (!commit?.referencedObject) {
        throw new NotFoundError(`Version ${versionId} not found`)
      }
      objectId = commit.referencedObject
      uploadTime = commit.createdAt ? new Date(commit.createdAt) : null

      if (!modelId) {
        const bc = await projectDb(BranchCommits.name)
          .where({ commitId: versionId })
          .first<{ branchId: string } | undefined>()
        if (bc?.branchId) {
          modelId = bc.branchId
          if (!modelName) {
            const branch = await projectDb(Branches.name)
              .where({ id: modelId, streamId: projectId })
              .first<{ name: string } | undefined>()
            if (branch?.name) modelName = branch.name
          }
        }
      }
    } else if (modelId) {
      const latest = await projectDb(BranchCommits.name)
        .join(Commits.name, `${Commits.name}.id`, `${BranchCommits.name}.commitId`)
        .where(`${BranchCommits.name}.branchId`, modelId)
        .orderBy(`${Commits.name}.createdAt`, 'desc')
        .select<{
          id: string
          referencedObject: string
          createdAt?: Date
        }>(
          `${Commits.name}.id as id`,
          `${Commits.name}.referencedObject as referencedObject`,
          `${Commits.name}.createdAt as createdAt`
        )
        .first()
      if (!latest?.referencedObject) {
        throw new NotFoundError(`No versions found for model ${modelId}`)
      }
      versionId = latest.id
      objectId = latest.referencedObject
      uploadTime = latest.createdAt ? new Date(latest.createdAt) : null
    } else {
      throw new NotFoundError('Must provide versionId, modelId, or objectId')
    }
  }

  // Try to enrich from file_uploads (by fileUploadId or convertedCommitId)
  try {
    const fileUploadRow = await projectDb('file_uploads')
      .where((qb) => {
        qb.where({ streamId: projectId })
        if (fileUploadId) qb.andWhere({ id: fileUploadId })
        else if (versionId) qb.andWhere({ convertedCommitId: versionId })
        else qb.whereRaw('1 = 0')
      })
      .orderBy('uploadDate', 'desc')
      .first<
        | {
            id: string
            fileName: string
            fileType: string
            fileSize: string | number | null
            uploadDate: Date | string | null
          }
        | undefined
      >()

    if (fileUploadRow) {
      fileUploadId = fileUploadRow.id
      if (!modelName && fileUploadRow.fileName) modelName = fileUploadRow.fileName
      if (fileUploadRow.fileType) {
        fileFormat = fileUploadRow.fileType.startsWith('.')
          ? fileUploadRow.fileType
          : `.${fileUploadRow.fileType}`
      }
      if (fileUploadRow.fileSize !== null && fileUploadRow.fileSize !== undefined) {
        const parsedSize = Number(fileUploadRow.fileSize)
        if (Number.isFinite(parsedSize)) fileSize = parsedSize
      }
      if (fileUploadRow.uploadDate) {
        uploadTime = new Date(fileUploadRow.uploadDate)
      }
    }
  } catch (err) {
    validationLogger.warn(
      { err: ensureError(err), projectId, versionId },
      'Failed to enrich model validation metadata from file_uploads'
    )
  }

  if (!modelName) {
    modelName = `model-${modelId || objectId.slice(0, 10)}`
  }

  return {
    projectId,
    modelId,
    versionId,
    objectId,
    modelName,
    fileUploadId,
    fileFormat,
    fileSize,
    uploadTime
  }
}

const loadModelObjectsFromDb = async (params: {
  projectDb: Knex
  projectId: string
  objectId: string
}): Promise<{ rootObject: RawSpeckleObject; allObjects: RawSpeckleObject[] }> => {
  const getObject = getObjectFactory({ db: params.projectDb })
  const getObjectChildrenStream = getObjectChildrenStreamFactory({
    db: params.projectDb
  })

  const rootRow = await getObject(params.objectId, params.projectId)
  if (!rootRow?.data) {
    throw new NotFoundError(
      `SRJ BIM root object ${params.objectId} not found in project ${params.projectId}`
    )
  }

  const rootObject = rootRow.data as unknown as RawSpeckleObject
  const allObjects: RawSpeckleObject[] = [rootObject]

  const stream = await getObjectChildrenStream({
    streamId: params.projectId,
    objectId: params.objectId
  })

  await new Promise<void>((resolve, reject) => {
    stream.on(
      'data',
      (row: { id: string; dataText?: string; data?: RawSpeckleObject }) => {
        try {
          if (row.dataText) {
            allObjects.push(JSON.parse(row.dataText) as RawSpeckleObject)
          } else if (row.data) {
            allObjects.push(row.data)
          }
        } catch (parseErr) {
          validationLogger.warn(
            { err: ensureError(parseErr), objectId: row.id },
            'Skipped unparseable child object during model validation'
          )
        }
      }
    )
    stream.on('error', reject)
    stream.on('end', resolve)
  })

  return { rootObject, allObjects }
}

export type ExecuteValidationReportParams = {
  projectId: string
  reportId: string
  updater: string
  enableTopologyCheck?: boolean
  uploadTime?: Date | null
  conversionTaskId?: string | null
  platformInfo?: string | null
}

export const executeValidationReport = async (
  params: ExecuteValidationReportParams
): Promise<ModelValidationReportRecord> => {
  const projectDb = await getProjectDbClient({ projectId: params.projectId })
  const getReport = getModelValidationReportFactory({ db: projectDb })
  const updateReport = updateModelValidationReportFactory({ db: projectDb })

  const report = await getReport({
    projectId: params.projectId,
    reportId: params.reportId
  })
  if (!report) {
    throw new NotFoundError(`Validation report ${params.reportId} not found`)
  }

  await updateReport({
    projectId: params.projectId,
    reportId: params.reportId,
    patch: {
      status: 'running',
      updater: params.updater
    }
  })

  const t0 = Date.now()
  try {
    const { rootObject, allObjects } = await loadModelObjectsFromDb({
      projectDb,
      projectId: params.projectId,
      objectId: report.objectId
    })

    const extracted = extractModelData({
      rootObject,
      allObjects
    })

    // Resolve sourceCounts & raw categoryCounts for Section 1.3 reconciliation.
    let resolvedSourceCounts: SourceDisciplineCounts | null = report.sourceCounts ?? null
    let resolvedSourceCategoryCounts: Record<string, number> | null = null
    let resolvedSourceOrigin: SourceCountsOrigin | null = resolvedSourceCounts
      ? 'worker_reported'
      : null
    let resolvedExcludedSourceAux: number | null = null

    if (report.versionId) {
      try {
        const getVersionCategoryCounts = getVersionCategoryCountsFactory({
          db: projectDb
        })
        const rvtCategoryCounts = await getVersionCategoryCounts({
          projectId: params.projectId,
          versionId: report.versionId
        })
        if (rvtCategoryCounts !== null) {
          const aggregated = aggregateRvtCategoryCountsToSourceCounts(rvtCategoryCounts)
          resolvedSourceCategoryCounts = aggregated.categoryCounts
          resolvedExcludedSourceAux = aggregated.excludedAuxiliaryCount
          if (!resolvedSourceCounts) {
            resolvedSourceCounts = aggregated.sourceCounts
            resolvedSourceOrigin = 'rvt_worker'
          }
        }
      } catch (err) {
        validationLogger.warn(
          {
            err: ensureError(err),
            projectId: params.projectId,
            reportId: params.reportId,
            versionId: report.versionId
          },
          'Failed to load RVT version categoryCounts for validation reconciliation'
        )
      }
    }

    const normalizedExt = (
      report.fileFormat ||
      report.modelName.slice(report.modelName.lastIndexOf('.') + 1) ||
      ''
    )
      .replace(/^\./, '')
      .toLowerCase()

    if (!resolvedSourceCounts && normalizedExt === 'ifc' && report.fileUploadId) {
      try {
        const parsedIfc = await loadIfcSourceCountsFromStorage({
          projectId: params.projectId,
          fileUploadId: report.fileUploadId
        })
        resolvedSourceCounts = parsedIfc.sourceCounts
        resolvedSourceCategoryCounts = parsedIfc.categoryCounts
        resolvedExcludedSourceAux = parsedIfc.excludedAuxiliaryCount
        resolvedSourceOrigin = 'ifc_local_parse'
      } catch (err) {
        validationLogger.warn(
          {
            err: ensureError(err),
            projectId: params.projectId,
            reportId: params.reportId,
            fileUploadId: report.fileUploadId
          },
          'Failed to locally parse IFC source file for validation reconciliation'
        )
      }
    }

    const validationResult = runModelValidation(extracted, {
      reportNo: report.reportNo,
      modelName: report.modelName,
      fileFormat: report.fileFormat,
      fileSizeBytes:
        report.fileSize !== null && report.fileSize !== undefined
          ? Number(report.fileSize)
          : null,
      uploadTime: params.uploadTime ?? report.createdAt,
      validationTime: new Date(),
      conversionTaskId:
        params.conversionTaskId || report.fileUploadId || report.versionId,
      declaredDiscipline: report.declaredDiscipline,
      platformInfo: params.platformInfo || undefined,
      sourceCounts: resolvedSourceCounts,
      sourceCategoryCounts: resolvedSourceCategoryCounts,
      sourceCountsOrigin: resolvedSourceOrigin,
      excludedSourceAuxiliaryCount: resolvedExcludedSourceAux,
      enableTopologyCheck: params.enableTopologyCheck
    })

    const totalDurationMs = Math.max(1, Date.now() - t0)
    validationResult.summary.metadata.durationMs = totalDurationMs
    validationResult.summary.metadata.durationDisplay =
      totalDurationMs < 1000
        ? `${totalDurationMs} ms`
        : `${(totalDurationMs / 1000).toFixed(2)} s`

    const docxBuffer = buildValidationReportDocx(validationResult.summary)
    const csvDataBuffer = buildDataConsistencyCsv(validationResult.dataIssues)
    const csvSpatialBuffer = buildSpatialRelationCsv(validationResult.spatialIssues)

    const artifactKeys = await uploadValidationArtifacts({
      projectId: params.projectId,
      reportId: params.reportId,
      docxBuffer,
      csvDataBuffer,
      csvSpatialBuffer
    })

    const updated = await updateReport({
      projectId: params.projectId,
      reportId: params.reportId,
      patch: {
        status: 'succeeded',
        sourceCounts: resolvedSourceCounts,
        durationMs: totalDurationMs,
        totalElements: validationResult.summary.metadata.totalElements,
        passedChecks: validationResult.summary.overview.passedCount,
        failedChecks: validationResult.summary.overview.pendingCount,
        dataIssueCount: validationResult.dataIssues.length,
        spatialIssueCount: validationResult.spatialIssues.length,
        summaryJson: validationResult.summary,
        docxObjectKey: artifactKeys.docxObjectKey,
        csvDataObjectKey: artifactKeys.csvDataObjectKey,
        csvSpatialObjectKey: artifactKeys.csvSpatialObjectKey,
        errorMessage: null,
        updater: params.updater
      }
    })

    validationLogger.info(
      {
        projectId: params.projectId,
        reportId: params.reportId,
        reportNo: report.reportNo,
        totalElements: validationResult.summary.metadata.totalElements,
        dataIssueCount: validationResult.dataIssues.length,
        spatialIssueCount: validationResult.spatialIssues.length,
        durationMs: totalDurationMs
      },
      'Model validation report generated successfully'
    )

    return updated!
  } catch (err) {
    const error = ensureError(err)
    validationLogger.error(
      {
        err: error,
        projectId: params.projectId,
        reportId: params.reportId
      },
      'Model validation report generation failed'
    )
    const failed = await updateReport({
      projectId: params.projectId,
      reportId: params.reportId,
      patch: {
        status: 'failed',
        durationMs: Math.max(1, Date.now() - t0),
        errorMessage: error.message,
        updater: params.updater
      }
    })
    return failed || report
  }
}

export type CreateAndRunValidationParams = {
  projectId: string
  modelId?: string | null
  versionId?: string | null
  objectId?: string | null
  fileUploadId?: string | null
  modelName?: string | null
  declaredDiscipline?: DeclaredDiscipline
  sourceCounts?: SourceDisciplineCounts | null
  enableTopologyCheck?: boolean
  runAsync?: boolean
  userId: string
  conversionTaskId?: string | null
}

export const createAndRunModelValidation = async (
  params: CreateAndRunValidationParams
): Promise<ModelValidationReportRecord> => {
  const projectDb = await getProjectDbClient({ projectId: params.projectId })
  const target = await resolveValidationTarget({
    projectDb,
    projectId: params.projectId,
    modelId: params.modelId,
    versionId: params.versionId,
    objectId: params.objectId,
    fileUploadId: params.fileUploadId,
    modelName: params.modelName
  })

  const createReport = createModelValidationReportFactory({ db: projectDb })
  const created = await createReport({
    projectId: target.projectId,
    modelId: target.modelId,
    versionId: target.versionId,
    objectId: target.objectId,
    fileUploadId: target.fileUploadId,
    modelName: target.modelName,
    fileFormat: target.fileFormat,
    fileSize: target.fileSize,
    declaredDiscipline: params.declaredDiscipline || 'auto',
    sourceCounts: params.sourceCounts ?? null,
    status: 'queued',
    creator: params.userId
  })

  const runArgs: ExecuteValidationReportParams = {
    projectId: target.projectId,
    reportId: created.id,
    updater: params.userId,
    enableTopologyCheck: params.enableTopologyCheck,
    uploadTime: target.uploadTime,
    conversionTaskId: params.conversionTaskId || target.fileUploadId || target.versionId
  }

  if (params.runAsync) {
    void executeValidationReport(runArgs).catch((err) => {
      validationLogger.warn(
        { err: ensureError(err), projectId: target.projectId, reportId: created.id },
        'Async model validation report execution failed'
      )
    })
    return created
  }

  return await executeValidationReport(runArgs)
}

const isAutoValidationEnabled = (): boolean =>
  process.env.FF_AUTO_MODEL_VALIDATION_ENABLED !== 'false'

const AUTO_VALIDATION_EXTENSIONS = new Set(['rvt', 'ifc', 'skp', 'nwd', 'nwc'])

/**
 * Fire-and-forget trigger called after RVT / IFC / SKP / NWD / NWC file import succeeds.
 * Never throws or blocks the primary import / DTP sync pipeline.
 */
export const triggerAutoModelValidation = (params: {
  projectId: string
  modelId?: string | null
  versionId: string
  fileUploadId?: string | null
  fileType?: string | null
  userId?: string | null
  conversionTaskId?: string | null
  sourceCounts?: SourceDisciplineCounts | null
}): void => {
  if (!isAutoValidationEnabled()) return

  const ext = (params.fileType || '').replace(/^\./, '').toLowerCase()
  if (ext && !AUTO_VALIDATION_EXTENSIONS.has(ext)) return

  void createAndRunModelValidation({
    projectId: params.projectId,
    modelId: params.modelId,
    versionId: params.versionId,
    fileUploadId: params.fileUploadId,
    declaredDiscipline: 'auto',
    sourceCounts: params.sourceCounts ?? null,
    runAsync: true,
    userId: params.userId || 'model-validation-auto',
    conversionTaskId: params.conversionTaskId
  }).catch((err) => {
    validationLogger.warn(
      {
        err: ensureError(err),
        projectId: params.projectId,
        modelId: params.modelId,
        versionId: params.versionId
      },
      'Auto model validation trigger failed'
    )
  })
}
