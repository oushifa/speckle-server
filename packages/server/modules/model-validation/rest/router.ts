import { Router, type NextFunction, type Request, type Response } from 'express'
import cors from 'cors'
import { ensureError } from '@speckle/shared'
import { db } from '@/db/knex'
import { buildAuthPolicies } from '@/modules'
import { MODEL_LIBRARY_PROJECT_ID } from '@/modules/core/constants/modelLibrary'
import { resolveStatusCode } from '@/modules/core/rest/defaultErrorHandler'
import { ensureModelLibraryProjectAccessFactory } from '@/modules/core/services/streams/modelLibrary'
import { allowCrossOriginResourceAccessMiddelware } from '@/modules/shared/middleware/security'
import { throwIfAuthNotOk } from '@/modules/shared/helpers/errorHelper'
import {
  BadRequestError,
  NotFoundError,
  UnauthorizedError
} from '@/modules/shared/errors'
import { getProjectDbClient } from '@/modules/multiregion/utils/dbSelector'
import {
  getModelValidationReportFactory,
  listModelValidationReportsFactory,
  type ModelValidationReportRecord
} from '@/modules/model-validation/repositories/reports'
import { createAndRunModelValidation } from '@/modules/model-validation/services/runner'
import { downloadValidationArtifact } from '@/modules/model-validation/services/storage'
import { parseDeclaredDiscipline } from '@/modules/model-validation/services/discipline'
import {
  DISCIPLINE_KEYS,
  type SourceDisciplineCounts
} from '@/modules/model-validation/services/types'
import { writeZipEntries } from '@/modules/model-validation/services/zipUtil'

const modelReportsBase =
  '/api/v1/projects/:projectId/models/:modelId/validation-reports'
const projectReportsBase = '/api/v1/projects/:projectId/validation-reports'
const reportDetailBase = '/api/v1/projects/:projectId/validation-reports/:reportId'
const reportDownloadBase =
  '/api/v1/projects/:projectId/validation-reports/:reportId/download/:artifact'

const validationErrHandler = (
  err: unknown,
  _req: Request,
  res: Response,
  next: NextFunction
) => {
  if (!err) return next()
  const error = ensureError(err)
  const status = resolveStatusCode(error)
  res.status(status).json({ error: error.message })
}

const requireAuthenticatedUser = (req: Request) => {
  if (!req.context.userId) {
    throw new UnauthorizedError('User not authenticated.')
  }
}

const requireProjectRead = async (req: Request, projectId: string) => {
  if (projectId === MODEL_LIBRARY_PROJECT_ID) {
    requireAuthenticatedUser(req)
    await ensureModelLibraryProjectAccessFactory({ db })({
      userId: req.context.userId as string
    })
    return
  }

  const authz = await buildAuthPolicies({ authContext: req.context })
  throwIfAuthNotOk(
    await authz.project.canRead({
      userId: req.context.userId,
      projectId
    })
  )
}

const parseSourceCounts = (raw: unknown): SourceDisciplineCounts | null => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const input = raw as Record<string, unknown>
  const out: SourceDisciplineCounts = {}
  let hasAny = false
  for (const key of DISCIPLINE_KEYS) {
    const val = input[key]
    if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
      out[key] = Math.floor(val)
      hasAny = true
    }
  }
  return hasAny ? out : null
}

const sanitizeFilePart = (name: string): string =>
  name.replace(/[\\/:*?"<>|\r\n]+/g, '_').trim() || 'model'

const encodeContentDisposition = (filename: string, fallbackAscii: string): string =>
  `attachment; filename="${fallbackAscii}"; filename*=UTF-8''${encodeURIComponent(
    filename
  )}`

const serializeReport = (r: ModelValidationReportRecord, includeSummary = false) => ({
  id: r.id,
  reportNo: r.reportNo,
  projectId: r.projectId,
  modelId: r.modelId,
  versionId: r.versionId,
  objectId: r.objectId,
  fileUploadId: r.fileUploadId,
  modelName: r.modelName,
  fileFormat: r.fileFormat,
  fileSize: r.fileSize === null ? null : Number(r.fileSize),
  declaredDiscipline: r.declaredDiscipline,
  sourceCounts: r.sourceCounts,
  status: r.status,
  durationMs: r.durationMs,
  totalElements: r.totalElements,
  passedChecks: r.passedChecks,
  failedChecks: r.failedChecks,
  dataIssueCount: r.dataIssueCount,
  spatialIssueCount: r.spatialIssueCount,
  errorMessage: r.errorMessage,
  downloads:
    r.status === 'succeeded'
      ? {
          docx: `/api/v1/projects/${r.projectId}/validation-reports/${r.id}/download/docx`,
          dataCsv: `/api/v1/projects/${r.projectId}/validation-reports/${r.id}/download/data-csv`,
          spatialCsv: `/api/v1/projects/${r.projectId}/validation-reports/${r.id}/download/spatial-csv`,
          bundle: `/api/v1/projects/${r.projectId}/validation-reports/${r.id}/download/bundle`
        }
      : null,
  ...(includeSummary ? { summary: r.summaryJson } : {}),
  creator: r.creator,
  updater: r.updater,
  createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : r.createdAt,
  updatedAt: r.updatedAt instanceof Date ? r.updatedAt.toISOString() : r.updatedAt
})

export const modelValidationRouterFactory = () => {
  const router = Router()

  for (const path of [
    modelReportsBase,
    projectReportsBase,
    reportDetailBase,
    reportDownloadBase
  ]) {
    router.options(path, cors(), allowCrossOriginResourceAccessMiddelware())
  }

  /**
   * Manually trigger a model validation report (sync by default, or async: true for 202 polling).
   */
  router.post(
    modelReportsBase,
    cors(),
    allowCrossOriginResourceAccessMiddelware(),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        requireAuthenticatedUser(req)
        const { projectId, modelId } = req.params
        await requireProjectRead(req, projectId)

        const body = (req.body || {}) as Record<string, unknown>
        const versionId =
          typeof body.versionId === 'string' && body.versionId.trim()
            ? body.versionId.trim()
            : null
        const objectId =
          typeof body.objectId === 'string' && body.objectId.trim()
            ? body.objectId.trim()
            : null
        const fileUploadId =
          typeof body.fileUploadId === 'string' && body.fileUploadId.trim()
            ? body.fileUploadId.trim()
            : null
        const modelName =
          typeof body.modelName === 'string' && body.modelName.trim()
            ? body.modelName.trim()
            : null
        const declaredDiscipline = parseDeclaredDiscipline(
          typeof body.declaredDiscipline === 'string' ? body.declaredDiscipline : 'auto'
        )
        const sourceCounts = parseSourceCounts(body.sourceCounts)
        const enableTopologyCheck = body.enableTopologyCheck === true
        const runAsync = body.async === true

        const report = await createAndRunModelValidation({
          projectId,
          modelId,
          versionId,
          objectId,
          fileUploadId,
          modelName,
          declaredDiscipline,
          sourceCounts,
          enableTopologyCheck,
          runAsync,
          userId: req.context.userId as string
        })

        res
          .status(runAsync ? 202 : 200)
          .json({ data: serializeReport(report, !runAsync) })
      } catch (err) {
        next(err)
      }
    },
    validationErrHandler
  )

  /**
   * List validation reports for a model.
   */
  router.get(
    modelReportsBase,
    cors(),
    allowCrossOriginResourceAccessMiddelware(),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const { projectId, modelId } = req.params
        await requireProjectRead(req, projectId)

        const versionId =
          typeof req.query.versionId === 'string' && req.query.versionId.trim()
            ? req.query.versionId.trim()
            : null
        const limit =
          typeof req.query.limit === 'string' ? parseInt(req.query.limit, 10) : 20

        const projectDb = await getProjectDbClient({ projectId })
        const listReports = listModelValidationReportsFactory({ db: projectDb })
        const reports = await listReports({
          projectId,
          modelId,
          versionId,
          limit: Number.isFinite(limit) ? limit : 20
        })

        res.json({
          data: reports.map((r) => serializeReport(r, false))
        })
      } catch (err) {
        next(err)
      }
    },
    validationErrHandler
  )

  /**
   * List validation reports across a project.
   */
  router.get(
    projectReportsBase,
    cors(),
    allowCrossOriginResourceAccessMiddelware(),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const { projectId } = req.params
        await requireProjectRead(req, projectId)

        const modelId =
          typeof req.query.modelId === 'string' && req.query.modelId.trim()
            ? req.query.modelId.trim()
            : null
        const versionId =
          typeof req.query.versionId === 'string' && req.query.versionId.trim()
            ? req.query.versionId.trim()
            : null
        const limit =
          typeof req.query.limit === 'string' ? parseInt(req.query.limit, 10) : 20

        const projectDb = await getProjectDbClient({ projectId })
        const listReports = listModelValidationReportsFactory({ db: projectDb })
        const reports = await listReports({
          projectId,
          modelId,
          versionId,
          limit: Number.isFinite(limit) ? limit : 20
        })

        res.json({
          data: reports.map((r) => serializeReport(r, false))
        })
      } catch (err) {
        next(err)
      }
    },
    validationErrHandler
  )

  /**
   * Get detailed validation report including full structured summary (9 tables).
   */
  router.get(
    reportDetailBase,
    cors(),
    allowCrossOriginResourceAccessMiddelware(),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const { projectId, reportId } = req.params
        await requireProjectRead(req, projectId)

        const projectDb = await getProjectDbClient({ projectId })
        const getReport = getModelValidationReportFactory({ db: projectDb })
        const report = await getReport({ projectId, reportId })
        if (!report) {
          throw new NotFoundError(`Validation report ${reportId} not found`)
        }

        res.json({ data: serializeReport(report, true) })
      } catch (err) {
        next(err)
      }
    },
    validationErrHandler
  )

  /**
   * Download report artifacts: docx | data-csv | spatial-csv | bundle
   */
  router.get(
    reportDownloadBase,
    cors(),
    allowCrossOriginResourceAccessMiddelware(),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const { projectId, reportId, artifact } = req.params
        await requireProjectRead(req, projectId)

        const projectDb = await getProjectDbClient({ projectId })
        const getReport = getModelValidationReportFactory({ db: projectDb })
        const report = await getReport({ projectId, reportId })
        if (!report) {
          throw new NotFoundError(`Validation report ${reportId} not found`)
        }
        if (report.status !== 'succeeded') {
          throw new BadRequestError(
            `Validation report is not ready for download (status: ${report.status})`
          )
        }

        const safeModel = sanitizeFilePart(report.modelName)

        if (artifact === 'docx') {
          if (!report.docxObjectKey) throw new NotFoundError('DOCX artifact missing')
          const buf = await downloadValidationArtifact({
            projectId,
            objectKey: report.docxObjectKey
          })
          res.setHeader(
            'Content-Type',
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
          )
          res.setHeader(
            'Content-Disposition',
            encodeContentDisposition(
              `模型导入基础校验报告_${safeModel}.docx`,
              `validation_report_${report.reportNo}.docx`
            )
          )
          res.send(buf)
          return
        }

        if (artifact === 'data-csv' || artifact === 'attachment1') {
          if (!report.csvDataObjectKey)
            throw new NotFoundError('Attachment 1 CSV missing')
          const buf = await downloadValidationArtifact({
            projectId,
            objectKey: report.csvDataObjectKey
          })
          res.setHeader('Content-Type', 'text/csv; charset=utf-8')
          res.setHeader(
            'Content-Disposition',
            encodeContentDisposition(
              '附件1_构件数据一致性问题明细.csv',
              `attachment1_data_consistency_${report.reportNo}.csv`
            )
          )
          res.send(buf)
          return
        }

        if (artifact === 'spatial-csv' || artifact === 'attachment2') {
          if (!report.csvSpatialObjectKey) {
            throw new NotFoundError('Attachment 2 CSV missing')
          }
          const buf = await downloadValidationArtifact({
            projectId,
            objectKey: report.csvSpatialObjectKey
          })
          res.setHeader('Content-Type', 'text/csv; charset=utf-8')
          res.setHeader(
            'Content-Disposition',
            encodeContentDisposition(
              '附件2_构件空间关系问题明细.csv',
              `attachment2_spatial_relation_${report.reportNo}.csv`
            )
          )
          res.send(buf)
          return
        }

        if (artifact === 'bundle') {
          if (
            !report.docxObjectKey ||
            !report.csvDataObjectKey ||
            !report.csvSpatialObjectKey
          ) {
            throw new NotFoundError('Report artifacts incomplete')
          }
          const [docxBuf, csv1Buf, csv2Buf] = await Promise.all([
            downloadValidationArtifact({ projectId, objectKey: report.docxObjectKey }),
            downloadValidationArtifact({
              projectId,
              objectKey: report.csvDataObjectKey
            }),
            downloadValidationArtifact({
              projectId,
              objectKey: report.csvSpatialObjectKey
            })
          ])
          const zipBuf = writeZipEntries([
            {
              name: `模型导入基础校验报告_${safeModel}.docx`,
              data: docxBuf
            },
            {
              name: '附件1_构件数据一致性问题明细.csv',
              data: csv1Buf
            },
            {
              name: '附件2_构件空间关系问题明细.csv',
              data: csv2Buf
            }
          ])
          res.setHeader('Content-Type', 'application/zip')
          res.setHeader(
            'Content-Disposition',
            encodeContentDisposition(
              `模型导入基础校验报告_${safeModel}.zip`,
              `validation_report_${report.reportNo}.zip`
            )
          )
          res.send(zipBuf)
          return
        }

        throw new BadRequestError(
          `Unknown artifact "${artifact}". Expected one of: docx, data-csv, spatial-csv, bundle.`
        )
      } catch (err) {
        next(err)
      }
    },
    validationErrHandler
  )

  return router
}
