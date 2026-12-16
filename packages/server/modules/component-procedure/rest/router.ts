import crypto from 'crypto'
import { Router, type Request, type Response } from 'express'
import type Busboy from 'busboy'
import { z } from 'zod'
import { validateRequest } from 'zod-express'
import { db } from '@/db/knex'
import { corsMiddlewareFactory } from '@/modules/core/configs/cors'
import { getStreamFactory } from '@/modules/core/repositories/streams'
import { getUserFactory } from '@/modules/core/repositories/users'
import { getProjectDbClient } from '@/modules/multiregion/utils/dbSelector'
import { createBusboy } from '@/modules/blobstorage/rest/busboy'
import {
  streamReadPermissionsPipelineFactory,
  streamWritePermissionsPipelineFactory
} from '@/modules/shared/authz'
import { authMiddlewareCreator } from '@/modules/shared/middleware'
import { allowCrossOriginResourceAccessMiddelware } from '@/modules/shared/middleware/security'
import {
  deleteComponentProcedureFactory,
  findDuplicateComponentProcedureFactory,
  getComponentProcedureByIdFactory,
  insertComponentProcedureFactory,
  listComponentProcedureOptionsFactory,
  listComponentProceduresPageFactory,
  updateComponentProcedureFactory
} from '@/modules/component-procedure/repositories/componentProcedures'
import {
  buildComponentProcedureTemplateBuffer,
  importComponentProceduresFromBuffer,
  normalizeComponentProcedureInput,
  validateComponentProcedureInput
} from '@/modules/component-procedure/services/componentProcedureExcel'

const MAX_EXCEL_FILE_BYTES = 10 * 1024 * 1024

const projectParamsSchema = z.object({
  projectId: z.string().trim().min(1)
})

const itemParamsSchema = projectParamsSchema.extend({
  id: z.string().trim().min(1)
})

const listQuerySchema = z.object({
  componentType: z.string().optional(),
  search: z.string().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(20)
})

const upsertBodySchema = z.object({
  componentType: z.string().optional().default(''),
  procedureName: z.string().optional().default('')
})

const isUniqueViolation = (err: unknown): boolean => {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: string }).code === '23505'
  )
}

export const componentProcedureRouterFactory = (): Router => {
  const app = Router()
  const basePath = '/api/v1/projects/:projectId/component-procedures'
  const cors = corsMiddlewareFactory()
  const getStream = getStreamFactory({ db })
  const getUser = getUserFactory({ db })

  const readAuth = authMiddlewareCreator(
    streamReadPermissionsPipelineFactory({ getStream })
  )
  const writeAuth = authMiddlewareCreator(
    streamWritePermissionsPipelineFactory({ getStream })
  )

  // 1. 分页查询构件-工序配置列表（默认按添加时间倒序）
  app.get(
    basePath,
    cors,
    allowCrossOriginResourceAccessMiddelware(),
    readAuth,
    validateRequest({
      params: projectParamsSchema,
      query: listQuerySchema
    }),
    async (req: Request, res: Response) => {
      const { projectId } = req.params
      const { componentType, search, page, limit } = req.query as unknown as z.infer<
        typeof listQuerySchema
      >

      try {
        const project = await getStream({ streamId: projectId })
        if (!project) {
          return res.status(404).json({ error: '项目不存在' })
        }

        const projectDb = await getProjectDbClient({ projectId })
        const offset = (page - 1) * limit

        const { items, totalCount, totalAll, componentTypes } =
          await listComponentProceduresPageFactory({ db: projectDb })({
            projectId,
            componentType,
            search,
            offset,
            limit
          })

        return res.status(200).json({
          data: items,
          meta: {
            total: totalCount,
            totalAll,
            page,
            limit,
            componentTypes
          }
        })
      } catch (err) {
        req.log.error(err, 'Get component procedures error')
        return res.status(500).json({ error: '获取构件-工序配置列表失败' })
      }
    }
  )

  // 1.5 查询项目下所有构件类型及联动工序选项（必须注册在 /:id 之前）
  app.get(
    `${basePath}/options`,
    cors,
    allowCrossOriginResourceAccessMiddelware(),
    readAuth,
    validateRequest({ params: projectParamsSchema }),
    async (req: Request, res: Response) => {
      const { projectId } = req.params
      try {
        const project = await getStream({ streamId: projectId })
        if (!project) {
          return res.status(404).json({ error: '项目不存在' })
        }

        const projectDb = await getProjectDbClient({ projectId })
        const data = await listComponentProcedureOptionsFactory({ db: projectDb })({
          projectId
        })

        return res.status(200).json({ data })
      } catch (err) {
        req.log.error(err, 'Get component procedure options error')
        return res.status(500).json({ error: '获取构件-工序联动选项失败' })
      }
    }
  )

  // 2. 下载 Excel 导入模板（必须注册在 /:id 之前）
  app.get(
    `${basePath}/import-template`,
    cors,
    allowCrossOriginResourceAccessMiddelware(),
    readAuth,
    validateRequest({ params: projectParamsSchema }),
    async (req: Request, res: Response) => {
      const { projectId } = req.params
      try {
        const project = await getStream({ streamId: projectId })
        if (!project) {
          return res.status(404).json({ error: '项目不存在' })
        }

        const buffer = buildComponentProcedureTemplateBuffer()
        const encodedFileName = encodeURIComponent('构件-工序配置导入模板.xlsx')
        res.setHeader(
          'Content-Type',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        )
        res.setHeader(
          'Content-Disposition',
          `attachment; filename*=UTF-8''${encodedFileName}`
        )
        return res.send(buffer)
      } catch (err) {
        req.log.error(err, 'Download component procedure template error')
        return res.status(500).json({ error: '生成导入模板失败' })
      }
    }
  )

  // 3. 后端解析 Excel 批量导入构件-工序配置（必须注册在 /:id 之前）
  app.post(
    `${basePath}/import-excel`,
    cors,
    allowCrossOriginResourceAccessMiddelware(),
    writeAuth,
    validateRequest({ params: projectParamsSchema }),
    async (req: Request, res: Response) => {
      const { projectId } = req.params
      const actorId = req.context?.userId || null

      try {
        const project = await getStream({ streamId: projectId })
        if (!project) {
          return res.status(404).json({ error: '项目不存在' })
        }

        const actorUser = actorId ? await getUser(actorId) : null
        const createdBy = actorUser?.name?.trim() || '当前用户'

        let busboy: Busboy.Busboy
        try {
          busboy = createBusboy(req, MAX_EXCEL_FILE_BYTES)
        } catch (err) {
          return res.status(400).json({
            error: err instanceof Error ? err.message : '无法解析上传文件'
          })
        }

        let isFinished = false
        let fileFound = false
        let fileSizeExceeded = false

        busboy.on('file', (_fieldName, file) => {
          if (fileFound) {
            file.resume()
            return
          }
          fileFound = true

          const chunks: Buffer[] = []
          file.on('limit', () => {
            fileSizeExceeded = true
            chunks.length = 0
          })

          file.on('data', (chunk: Buffer) => {
            if (!fileSizeExceeded) {
              chunks.push(chunk)
            }
          })

          file.on('end', async () => {
            if (isFinished) return
            if (fileSizeExceeded) {
              isFinished = true
              return res.status(400).json({
                error: '上传文件大小不能超过 10MB'
              })
            }

            try {
              const buffer = Buffer.concat(chunks)
              const projectDb = await getProjectDbClient({ projectId })
              const result = await importComponentProceduresFromBuffer({
                db: projectDb,
                projectId,
                buffer,
                createdByUserId: actorId,
                createdBy
              })

              isFinished = true
              return res.status(200).json({
                success: true,
                ...result
              })
            } catch (err) {
              isFinished = true
              return res.status(400).json({
                error: err instanceof Error ? err.message : '导入失败'
              })
            }
          })
        })

        busboy.on('finish', () => {
          if (!fileFound && !isFinished) {
            isFinished = true
            return res.status(400).json({ error: '请先选择要导入的 Excel 文件' })
          }
        })

        busboy.on('error', (err: unknown) => {
          if (!isFinished) {
            isFinished = true
            return res.status(400).json({
              error: err instanceof Error ? err.message : '文件上传失败'
            })
          }
        })

        req.pipe(busboy)
      } catch (err) {
        req.log.error(err, 'Import component procedures excel error')
        return res.status(500).json({ error: '导入构件-工序配置失败' })
      }
    }
  )

  // 4. 新增单条配置
  app.post(
    basePath,
    cors,
    allowCrossOriginResourceAccessMiddelware(),
    writeAuth,
    validateRequest({
      params: projectParamsSchema,
      body: upsertBodySchema
    }),
    async (req: Request, res: Response) => {
      const { projectId } = req.params
      const actorId = req.context?.userId || null
      const normalized = normalizeComponentProcedureInput(req.body)
      const validationError = validateComponentProcedureInput(normalized)
      if (validationError) {
        return res.status(400).json({ error: validationError })
      }

      try {
        const project = await getStream({ streamId: projectId })
        if (!project) {
          return res.status(404).json({ error: '项目不存在' })
        }

        const projectDb = await getProjectDbClient({ projectId })
        const dup = await findDuplicateComponentProcedureFactory({ db: projectDb })({
          projectId,
          componentType: normalized.componentType,
          procedureName: normalized.procedureName
        })
        if (dup) {
          return res.status(409).json({
            error: `「${normalized.componentType}」下已有工序「${normalized.procedureName}」，无需重复添加`
          })
        }

        const actorUser = actorId ? await getUser(actorId) : null
        const createdBy = actorUser?.name?.trim() || '当前用户'
        const now = new Date()

        const newItem = {
          id: crypto.randomBytes(8).toString('hex'),
          projectId,
          componentType: normalized.componentType,
          procedureName: normalized.procedureName,
          createdByUserId: actorId,
          createdBy,
          createdAt: now,
          updatedAt: now
        }

        await insertComponentProcedureFactory({ db: projectDb })(newItem)

        return res.status(201).json({ data: newItem })
      } catch (err) {
        if (isUniqueViolation(err)) {
          return res.status(409).json({
            error: `「${normalized.componentType}」下已有工序「${normalized.procedureName}」，无需重复添加`
          })
        }
        req.log.error(err, 'Create component procedure error')
        return res.status(500).json({ error: '创建构件-工序配置失败' })
      }
    }
  )

  // 5. 行内编辑保存单条配置（不改添加人与添加时间）
  app.put(
    `${basePath}/:id`,
    cors,
    allowCrossOriginResourceAccessMiddelware(),
    writeAuth,
    validateRequest({
      params: itemParamsSchema,
      body: upsertBodySchema
    }),
    async (req: Request, res: Response) => {
      const { projectId, id } = req.params
      const normalized = normalizeComponentProcedureInput(req.body)
      const validationError = validateComponentProcedureInput(normalized)
      if (validationError) {
        return res.status(400).json({ error: validationError })
      }

      try {
        const project = await getStream({ streamId: projectId })
        if (!project) {
          return res.status(404).json({ error: '项目不存在' })
        }

        const projectDb = await getProjectDbClient({ projectId })
        const existing = await getComponentProcedureByIdFactory({ db: projectDb })({
          projectId,
          id
        })
        if (!existing) {
          return res.status(404).json({ error: '该配置已不存在，请刷新后重试' })
        }

        const dup = await findDuplicateComponentProcedureFactory({ db: projectDb })({
          projectId,
          componentType: normalized.componentType,
          procedureName: normalized.procedureName,
          excludeId: id
        })
        if (dup) {
          return res.status(409).json({
            error: `「${normalized.componentType}」下已有工序「${normalized.procedureName}」，无需重复添加`
          })
        }

        const updated = {
          componentType: normalized.componentType,
          procedureName: normalized.procedureName,
          updatedAt: new Date()
        }

        await updateComponentProcedureFactory({ db: projectDb })({
          projectId,
          id,
          item: updated
        })

        return res.status(200).json({
          data: {
            ...existing,
            ...updated
          }
        })
      } catch (err) {
        if (isUniqueViolation(err)) {
          return res.status(409).json({
            error: `「${normalized.componentType}」下已有工序「${normalized.procedureName}」，无需重复添加`
          })
        }
        req.log.error(err, 'Update component procedure error')
        return res.status(500).json({ error: '更新构件-工序配置失败' })
      }
    }
  )

  // 6. 删除单条配置
  app.delete(
    `${basePath}/:id`,
    cors,
    allowCrossOriginResourceAccessMiddelware(),
    writeAuth,
    validateRequest({
      params: itemParamsSchema
    }),
    async (req: Request, res: Response) => {
      const { projectId, id } = req.params

      try {
        const project = await getStream({ streamId: projectId })
        if (!project) {
          return res.status(404).json({ error: '项目不存在' })
        }

        const projectDb = await getProjectDbClient({ projectId })
        const existing = await getComponentProcedureByIdFactory({ db: projectDb })({
          projectId,
          id
        })
        if (!existing) {
          return res.status(404).json({ error: '该配置已不存在，请刷新后重试' })
        }

        await deleteComponentProcedureFactory({ db: projectDb })({ projectId, id })
        return res.status(200).json({ data: { id } })
      } catch (err) {
        req.log.error(err, 'Delete component procedure error')
        return res.status(500).json({ error: '删除构件-工序配置失败' })
      }
    }
  )

  return app
}
