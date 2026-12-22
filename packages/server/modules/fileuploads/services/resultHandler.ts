import type { Logger } from '@/observability/logging'
import type {
  GetFileInfoV2,
  ProcessFileImportResult,
  UpdateFileUpload
} from '@/modules/fileuploads/domain/operations'
import {
  jobResultStatusToFileUploadStatus,
  jobResultToConvertedMessage
} from '@/modules/fileuploads/helpers/convert'
import { ensureError } from '@speckle/shared'
import type { FileUploadRecord } from '@/modules/fileuploads/helpers/types'
import { FileImportJobNotFoundError } from '@/modules/fileuploads/helpers/errors'
import type { EventBusEmit } from '@/modules/shared/services/eventBus'
import { FileuploadEvents } from '@/modules/fileuploads/domain/events'
import {
  BackgroundJobStatus,
  type UpdateBackgroundJob
} from '@/modules/backgroundjobs/domain/types'
import {
  type FileImportJobPayloadV1,
  JobResultStatus
} from '@speckle/shared/workers/fileimport'
import { getProjectDbClient } from '@/modules/multiregion/utils/dbSelector'
import { emitModelSyncTaskUpdated } from '@/modules/model-sync/services/events'
import type { ProjectModelSyncTaskRecord } from '@/modules/model-sync/repositories/tasks'
import { runModelSyncTaskFactory } from '@/modules/model-sync/services/taskRunner'
import { triggerAutoModelValidation } from '@/modules/model-validation/services/runner'
import {
  DISCIPLINE_KEYS,
  type SourceDisciplineCounts
} from '@/modules/model-validation/services/types'

type OnFileImportResultDeps = {
  getFileInfo: GetFileInfoV2
  updateFileUpload: UpdateFileUpload
  updateBackgroundJob: UpdateBackgroundJob<FileImportJobPayloadV1>
  eventEmit: EventBusEmit
  logger: Logger
  FF_NEXT_GEN_FILE_IMPORTER_ENABLED: boolean
}

/**
 * 转换成功后继续后续的中海（DTP）同步。
 *
 * 新版导入器（IFC / SKP / DXF 等）转换完成时只会回写
 * `project_model_sync_tasks` 的状态，不会再拉起同步编排，任务会永远停在
 * `speckle_converting`（进度 100%「模型转换完成」）而进不了中海。
 * RVT 链路在 `rvt-conversion/services/lifecycle.ts` 里有同样的续跑逻辑，
 * 这里补齐其余走新版导入器的文件类型。
 */
const resumeRelatedModelSyncTasks = (
  tasks: ProjectModelSyncTaskRecord[],
  logger: Logger
) => {
  if (!tasks.length) return

  const runModelSyncTask = runModelSyncTaskFactory()
  for (const task of tasks) {
    void runModelSyncTask({
      projectId: task.projectId,
      modelId: task.modelId,
      taskId: task.id,
      userId: task.creator
    }).catch((error) => {
      logger.warn(
        {
          err: ensureError(error),
          taskId: task.id,
          projectId: task.projectId,
          modelId: task.modelId
        },
        '模型转换完成后续跑中海同步任务失败'
      )
    })
  }
}

export const onFileImportResultFactory =
  (deps: OnFileImportResultDeps): ProcessFileImportResult =>
  async (params) => {
    const { logger } = deps
    const { blobId, jobResult } = params

    const fileInfo = await deps.getFileInfo({ fileId: blobId })
    if (!fileInfo) {
      throw new FileImportJobNotFoundError(`File upload with ID ${blobId} not found`)
    }

    const boundLogger = logger.child({
      blobId,
      fileId: fileInfo.id,
      fileSize: fileInfo.fileSize,
      fileName: fileInfo.fileName,
      fileType: fileInfo.fileType,
      projectId: fileInfo.projectId,
      streamId: fileInfo.projectId, // legacy for backwards compatibility
      modelId: fileInfo.modelId,
      branchId: fileInfo.modelId, // legacy for backwards compatibility
      userId: fileInfo.userId
    })

    let convertedCommitId = null
    let newStatusForBackgroundJob: BackgroundJobStatus = BackgroundJobStatus.Processing

    switch (jobResult.status) {
      case JobResultStatus.Error:
        boundLogger.warn(
          {
            duration: jobResult.result.durationSeconds,
            err: { message: jobResult.reason }
          },
          'Processing error result for file upload'
        )
        newStatusForBackgroundJob = BackgroundJobStatus.Failed
        break
      case JobResultStatus.Success:
        convertedCommitId = jobResult.result.versionId
        newStatusForBackgroundJob = BackgroundJobStatus.Succeeded
        boundLogger.info(
          {
            duration: jobResult.result.durationSeconds,
            versionId: jobResult.result.versionId
          },
          'Processing success result for file upload'
        )
        break
    }

    const status = jobResultStatusToFileUploadStatus(jobResult.status)
    const convertedMessage = jobResultToConvertedMessage(jobResult)
    const progressUpload = {
      progressPercent:
        jobResult.status === JobResultStatus.Success ? 100 : fileInfo.progressPercent,
      progressPhase:
        jobResult.status === JobResultStatus.Success
          ? 'completed'
          : fileInfo.progressPhase || 'failed',
      progressMessage:
        jobResult.status === JobResultStatus.Success
          ? null
          : fileInfo.progressMessage || jobResult.reason
    }

    if (deps.FF_NEXT_GEN_FILE_IMPORTER_ENABLED) {
      try {
        await deps.updateBackgroundJob({
          payloadFilter: { blobId },
          status: newStatusForBackgroundJob
        })
      } catch (e) {
        const err = ensureError(e)
        logger.error(
          { err, blobId },
          'Error updating background jobs status in database. Blob ID: {blobId}'
        )
        throw err
      }
    }

    let updatedFile: FileUploadRecord
    try {
      updatedFile = await deps.updateFileUpload({
        id: blobId,
        upload: {
          convertedStatus: status,
          convertedLastUpdate: new Date(),
          convertedMessage,
          ...progressUpload,
          convertedCommitId,
          performanceData: {
            durationSeconds: jobResult.result.durationSeconds,
            downloadDurationSeconds: jobResult.result.downloadDurationSeconds,
            parseDurationSeconds: jobResult.result.parseDurationSeconds
          }
        }
      })
    } catch (e) {
      const err = ensureError(e)
      logger.error(
        { err, info: { fileId: blobId } },
        'Error updating imported file status in database. File ID: {fileId}'
      )
      throw err
    }

    await deps.eventEmit({
      eventName: FileuploadEvents.Updated,
      payload: {
        upload: {
          ...updatedFile,
          projectId: updatedFile.streamId
        },
        isNewModel: false // next gen file uploads don't support this
      }
    })

    await deps.eventEmit({
      eventName: FileuploadEvents.Finished,
      payload: {
        jobId: blobId,
        jobResult
      }
    })

    // 联动同步更新关联的 project_model_sync_tasks 状态，解除前端卡在 speckle_converting 的问题
    try {
      const projectDb = await getProjectDbClient({ projectId: fileInfo.projectId })
      if (jobResult.status === JobResultStatus.Error) {
        const affectedTasks = await projectDb<ProjectModelSyncTaskRecord>(
          'project_model_sync_tasks'
        )
          .where({ fileUploadId: blobId })
          .whereIn('status', ['speckle_converting', 'waiting_upload'])
          .update({
            status: 'failed',
            error: convertedMessage || jobResult.reason || '模型转换失败',
            errorCode: 'FILE_CONVERSION_FAILED',
            retriable: true,
            updatedAt: new Date()
          })
          .returning('*')

        for (const task of affectedTasks) {
          emitModelSyncTaskUpdated(task)
        }
      } else if (jobResult.status === JobResultStatus.Success && convertedCommitId) {
        const affectedTasks = await projectDb<ProjectModelSyncTaskRecord>(
          'project_model_sync_tasks'
        )
          .where({ fileUploadId: blobId })
          .where({ status: 'speckle_converting' })
          .update({
            versionId: convertedCommitId,
            progressPercent: 100,
            progressMessage: '模型转换完成',
            updatedAt: new Date()
          })
          .returning('*')

        for (const task of affectedTasks) {
          emitModelSyncTaskUpdated(task)
        }

        resumeRelatedModelSyncTasks(affectedTasks, boundLogger)

        const rawSourceCountsObj = (
          jobResult.result as { sourceCounts?: unknown }
        )?.sourceCounts
        let sanitizedSourceCounts: SourceDisciplineCounts | null = null
        if (
          rawSourceCountsObj &&
          typeof rawSourceCountsObj === 'object' &&
          !Array.isArray(rawSourceCountsObj)
        ) {
          const rec = rawSourceCountsObj as Record<string, unknown>
          const out: SourceDisciplineCounts = {}
          let hasAny = false
          for (const key of DISCIPLINE_KEYS) {
            const val = rec[key]
            if (
              typeof val === 'number' &&
              Number.isFinite(val) &&
              Number.isInteger(val) &&
              Number.isSafeInteger(val) &&
              val >= 0
            ) {
              out[key] = val
              hasAny = true
            }
          }
          if (hasAny) sanitizedSourceCounts = out
        }
        triggerAutoModelValidation({
          projectId: fileInfo.projectId,
          modelId: fileInfo.modelId,
          versionId: convertedCommitId,
          fileUploadId: blobId,
          fileType: fileInfo.fileType,
          userId: fileInfo.userId,
          conversionTaskId: blobId,
          ...(sanitizedSourceCounts ? { sourceCounts: sanitizedSourceCounts } : {})
        })
      }
    } catch (taskSyncErr) {
      logger.warn(
        { err: taskSyncErr, blobId },
        '同步更新 project_model_sync_tasks 状态失败'
      )
    }

    logger.info('File upload status updated')
  }
