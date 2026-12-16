/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unused-vars, @typescript-eslint/consistent-type-imports */
import crypto from 'crypto'
import { Router, type RequestHandler } from 'express'
import { db } from '@/db/knex'
import { getStreamFactory } from '@/modules/core/repositories/streams'
import { getProjectDbClient } from '@/modules/multiregion/utils/dbSelector'
import { getProjectObjectStorage } from '@/modules/multiregion/utils/blobStorageSelector'
import { getBlobMetadataFactory } from '@/modules/blobstorage/repositories'
import { getFileStreamFactory } from '@/modules/blobstorage/services/management'
import { getObjectStreamFactory } from '@/modules/blobstorage/repositories/blobs'
import {
  listProgressPlanTasksFactory,
  type ProgressPlanTaskRecord
} from '@/modules/progress/repositories/progressPlanTasks'
import {
  listProgressTaskSnapshotsFactory,
  type ProgressTaskSnapshotRecord,
  type ProgressTaskSnapshotStatus
} from '@/modules/progress/repositories/progressTaskSnapshots'
import { listProgressActualRecordsFactory } from '@/modules/progress/repositories/progressActualRecords'
import { buildComponentCodeLookup } from '@/modules/progress/services/componentCodeLookup'
import { buildComponentCodeLookupWithIndexFactory } from '@/modules/progress/services/componentCodeIndex'
import {
  listProgressV2ActualRecordsFactory,
  normalizeActualProcedures
} from '@/modules/progress-v2/repositories/progressV2ActualRecords'
import { listProgressV2MilestonesFactory } from '@/modules/progress-v2/repositories/progressV2Milestones'
import {
  getQualityAcceptanceFormsFactory,
  countQualityAcceptanceFormsFactory
} from '@/modules/quality-acceptance-form/repositories/qualityAcceptanceForms'
import { normalizeBIM } from '@/modules/quality-acceptance-form/services/qualityAcceptanceForms'
import { getSessionSecret } from '@/modules/shared/helpers/envHelper'
import contentDisposition from 'content-disposition'

const requireExternalToken: RequestHandler = (req, res, next) => {
  const configuredToken = process.env.EXTERNAL_API_TOKEN
  if (!configuredToken) {
    return res.status(500).json({
      error: 'EXTERNAL_API_TOKEN is not configured on the server.'
    })
  }

  const authHeader = req.headers['authorization']
  let bearerToken: string | undefined = undefined
  if (
    typeof authHeader === 'string' &&
    authHeader.toLowerCase().startsWith('bearer ')
  ) {
    bearerToken = authHeader.substring(7).trim()
  }

  const token = req.headers['x-external-token'] || bearerToken || req.query.token

  if (!token || token !== configuredToken) {
    return res.status(401).json({
      error: 'Unauthorized: Invalid or missing external API token.'
    })
  }

  next()
}

// ==========================================
// 附件 24 小时限时签名链接生成
// ==========================================
const generatePresignedDownloadUrl = (
  req: any,
  projectId: string,
  blobId: string
): string => {
  const expires = Date.now() + 24 * 60 * 60 * 1000 // 24小时后过期
  const secret = getSessionSecret()
  const signature = crypto
    .createHmac('sha256', secret)
    .update(`${projectId}:${blobId}:${expires}`)
    .digest('hex')

  const origin = `${req.protocol}://${req.get('host')}`
  return `${origin}/api/v1/external/projects/${projectId}/blobs/${blobId}?expires=${expires}&signature=${signature}`
}

// ==========================================
// 进度计划树状加权聚合辅助逻辑
// ==========================================
type SerializedPlanTaskAggregate = {
  totalElementCount: number
  finishedElementCount: number
  inProgressElementCount: number
  notStartedElementCount: number
  delayedElementCount: number
  completionRate: number
  taskStatus: ProgressTaskSnapshotStatus | null
  totalTaskCount: number
  linkedTaskCount: number
  finishedTaskCount: number
  delayedTaskCount: number
  BIM: import('@/modules/progress/repositories/progressPlanTasks').ProgressPlanTaskBIM
}

type SerializedPlanTaskNode = {
  task: ProgressPlanTaskRecord
  resolvedParentId: string | null
  level: number
  children: SerializedPlanTaskNode[]
  hasChildren: boolean
  aggregate: SerializedPlanTaskAggregate & {
    inProgressTaskCount: number
    notStartedTaskCount: number
    noBimLinkTaskCount: number
    finishedDelayedTaskCount: number
  }
}

const getParentWbs = (wbs?: string | null) => {
  if (!wbs) return null
  const segments = wbs.split('.').filter(Boolean)
  if (segments.length <= 1) return null
  return segments.slice(0, -1).join('.')
}

const getWbsLevel = (wbs?: string | null, fallbackLevel = 0) => {
  if (!wbs) return fallbackLevel
  const segments = wbs.split('.').filter(Boolean)
  return Math.max(segments.length - 1, 0)
}

const parseWbsSegments = (wbs?: string | null) => {
  if (!wbs) return []
  return wbs
    .split('.')
    .filter(Boolean)
    .map((segment) => Number.parseInt(segment, 10))
}

const compareWbs = (left?: string | null, right?: string | null) => {
  if (!left && !right) return 0
  if (left && !right) return -1
  if (!left && right) return 1

  const leftSegments = parseWbsSegments(left)
  const rightSegments = parseWbsSegments(right)
  const maxLength = Math.max(leftSegments.length, rightSegments.length)

  for (let index = 0; index < maxLength; index++) {
    const leftSegment = leftSegments[index]
    const rightSegment = rightSegments[index]

    if (leftSegment === undefined) return -1
    if (rightSegment === undefined) return 1
    if (leftSegment !== rightSegment) return leftSegment - rightSegment
  }

  return 0
}

const buildPlanTaskHierarchy = (tasks: ProgressPlanTaskRecord[]) => {
  const orderedTasks = [...tasks].sort((left, right) => {
    const wbsOrder = compareWbs(left.wbs, right.wbs)
    if (wbsOrder !== 0) return wbsOrder
    if (!left.wbs && !right.wbs && left.sortOrder !== right.sortOrder) {
      return left.sortOrder - right.sortOrder
    }
    if (left.name !== right.name) {
      return left.name.localeCompare(right.name, 'zh-CN')
    }
    return left.sortOrder - right.sortOrder
  })

  const originalParentIds = new Map(
    orderedTasks.map((task) => [task.id, task.parentId || null])
  )
  const nodeMap = new Map<string, SerializedPlanTaskNode>(
    orderedTasks.map((task) => [
      task.id,
      {
        task,
        resolvedParentId: null,
        level: getWbsLevel(task.wbs, task.level),
        children: [],
        hasChildren: false,
        aggregate: {
          totalElementCount: 0,
          finishedElementCount: 0,
          inProgressElementCount: 0,
          notStartedElementCount: 0,
          delayedElementCount: 0,
          completionRate: 0,
          taskStatus: null,
          totalTaskCount: 0,
          linkedTaskCount: 0,
          finishedTaskCount: 0,
          delayedTaskCount: 0,
          inProgressTaskCount: 0,
          notStartedTaskCount: 0,
          noBimLinkTaskCount: 0,
          finishedDelayedTaskCount: 0,
          BIM: []
        }
      }
    ])
  )
  const nodeByWbs = new Map(
    orderedTasks.flatMap((task) =>
      task.wbs ? [[task.wbs, nodeMap.get(task.id)!] as const] : []
    )
  )

  nodeMap.forEach((node) => {
    node.children = []
    node.resolvedParentId = null
    node.level = getWbsLevel(node.task.wbs, node.task.level)
  })

  const rootNodes: SerializedPlanTaskNode[] = []

  orderedTasks.forEach((task) => {
    const node = nodeMap.get(task.id)
    if (!node) return

    const wbsParent = getParentWbs(task.wbs)
    const originalParentId = originalParentIds.get(task.id)
    const parent = task.wbs
      ? wbsParent
        ? nodeByWbs.get(wbsParent)
        : undefined
      : originalParentId
      ? nodeMap.get(originalParentId)
      : undefined

    if (!parent) {
      rootNodes.push(node)
      return
    }

    node.resolvedParentId = parent.task.id
    node.level = parent.level + 1
    parent.children.push(node)
  })

  nodeMap.forEach((node) => {
    node.hasChildren = node.children.length > 0
  })

  return {
    orderedNodes: orderedTasks
      .map((task) => nodeMap.get(task.id))
      .filter((node): node is SerializedPlanTaskNode => !!node),
    nodeMap,
    rootNodes
  }
}

const resolveAggregatedTaskStatus = (
  aggregate: SerializedPlanTaskNode['aggregate']
): ProgressTaskSnapshotStatus | null => {
  if (!aggregate.totalTaskCount) return aggregate.taskStatus
  if (aggregate.finishedTaskCount === aggregate.totalTaskCount) {
    return aggregate.finishedDelayedTaskCount > 0
      ? 'finished_delayed'
      : 'finished_on_time'
  }
  if (aggregate.delayedTaskCount > 0) return 'delayed'
  if (aggregate.inProgressTaskCount > 0) return 'in_progress'
  if (aggregate.notStartedTaskCount > 0) return 'not_started'
  if (aggregate.noBimLinkTaskCount > 0) return 'no_bim_link'
  return aggregate.taskStatus
}

const aggregatePlanTaskNode = (
  node: SerializedPlanTaskNode,
  snapshotByTaskId: Map<string, ProgressTaskSnapshotRecord>
) => {
  if (!node.hasChildren) {
    const snapshot = snapshotByTaskId.get(node.task.id)
    const taskBIM = node.task.BIM || []
    const hasBimLink = taskBIM.some((e) => e.applicationIds.length > 0)

    node.aggregate = {
      totalElementCount: snapshot?.totalElementCount || 0,
      finishedElementCount: snapshot?.finishedElementCount || 0,
      inProgressElementCount: snapshot?.inProgressElementCount || 0,
      notStartedElementCount: snapshot?.notStartedElementCount || 0,
      delayedElementCount: snapshot?.delayedElementCount || 0,
      completionRate: Number(snapshot?.completionRate || 0),
      taskStatus: snapshot?.taskStatus || null,
      totalTaskCount: 1,
      linkedTaskCount: hasBimLink ? 1 : 0,
      finishedTaskCount:
        snapshot?.taskStatus === 'finished_on_time' ||
        snapshot?.taskStatus === 'finished_delayed'
          ? 1
          : 0,
      delayedTaskCount: snapshot?.taskStatus === 'delayed' ? 1 : 0,
      inProgressTaskCount: snapshot?.taskStatus === 'in_progress' ? 1 : 0,
      notStartedTaskCount: snapshot?.taskStatus === 'not_started' ? 1 : 0,
      noBimLinkTaskCount: snapshot?.taskStatus === 'no_bim_link' ? 1 : 0,
      finishedDelayedTaskCount: snapshot?.taskStatus === 'finished_delayed' ? 1 : 0,
      BIM: taskBIM
    }
    return node
  }

  node.children.forEach((child) => aggregatePlanTaskNode(child, snapshotByTaskId))

  const aggregate = node.children.reduce<SerializedPlanTaskNode['aggregate']>(
    (acc, child) => ({
      totalElementCount: acc.totalElementCount + child.aggregate.totalElementCount,
      finishedElementCount:
        acc.finishedElementCount + child.aggregate.finishedElementCount,
      inProgressElementCount:
        acc.inProgressElementCount + child.aggregate.inProgressElementCount,
      notStartedElementCount:
        acc.notStartedElementCount + child.aggregate.notStartedElementCount,
      delayedElementCount:
        acc.delayedElementCount + child.aggregate.delayedElementCount,
      completionRate: 0,
      taskStatus: null,
      totalTaskCount: acc.totalTaskCount + child.aggregate.totalTaskCount,
      linkedTaskCount: acc.linkedTaskCount + child.aggregate.linkedTaskCount,
      finishedTaskCount: acc.finishedTaskCount + child.aggregate.finishedTaskCount,
      delayedTaskCount: acc.delayedTaskCount + child.aggregate.delayedTaskCount,
      inProgressTaskCount:
        acc.inProgressTaskCount + child.aggregate.inProgressTaskCount,
      notStartedTaskCount:
        acc.notStartedTaskCount + child.aggregate.notStartedTaskCount,
      noBimLinkTaskCount: acc.noBimLinkTaskCount + child.aggregate.noBimLinkTaskCount,
      finishedDelayedTaskCount:
        acc.finishedDelayedTaskCount + child.aggregate.finishedDelayedTaskCount,
      BIM: []
    }),
    {
      totalElementCount: 0,
      finishedElementCount: 0,
      inProgressElementCount: 0,
      notStartedElementCount: 0,
      delayedElementCount: 0,
      completionRate: 0,
      taskStatus: null,
      totalTaskCount: 0,
      linkedTaskCount: 0,
      finishedTaskCount: 0,
      delayedTaskCount: 0,
      inProgressTaskCount: 0,
      notStartedTaskCount: 0,
      noBimLinkTaskCount: 0,
      finishedDelayedTaskCount: 0,
      BIM: []
    }
  )

  const bimMap = new Map<string, Set<string>>()
  node.children.forEach((child) => {
    ;(child.aggregate.BIM || []).forEach((entry) => {
      let appIds = bimMap.get(entry.modelId)
      if (!appIds) {
        appIds = new Set<string>()
        bimMap.set(entry.modelId, appIds)
      }
      entry.applicationIds.forEach((id) => appIds!.add(id))
    })
  })

  aggregate.BIM = [...bimMap.entries()].map(([modelId, appIds]) => ({
    modelId,
    applicationIds: [...appIds],
    bimIds: [...appIds].map(() => null)
  }))

  let sumWeight = 0
  let sumWeightedRate = 0
  node.children.forEach((child) => {
    const planStart = child.task.planStart
      ? new Date(child.task.planStart).getTime()
      : 0
    const planEnd = child.task.planEnd ? new Date(child.task.planEnd).getTime() : 0
    const duration = planStart && planEnd ? planEnd - planStart + 86400000 : 0

    sumWeight += duration
    sumWeightedRate += duration * child.aggregate.completionRate
  })

  if (sumWeight > 0) {
    aggregate.completionRate = Number((sumWeightedRate / sumWeight).toFixed(2))
  } else {
    const avg =
      node.children.reduce((acc, child) => acc + child.aggregate.completionRate, 0) /
      node.children.length
    aggregate.completionRate = Number(avg.toFixed(2))
  }

  aggregate.taskStatus = resolveAggregatedTaskStatus(aggregate)
  node.aggregate = aggregate
  return node
}

const serializePlanTask = (node: SerializedPlanTaskNode) => ({
  id: node.task.id,
  projectId: node.task.projectId,
  planFileId: node.task.planFileId,
  externalId: node.task.externalId,
  wbs: node.task.wbs,
  taskName: node.task.name,
  parentId: node.resolvedParentId,
  level: node.level,
  sortOrder: node.task.sortOrder,
  duration: node.task.duration,
  startDate: node.task.planStart?.toISOString() || null,
  endDate: node.task.planEnd?.toISOString() || null,
  milestoneType: node.task.milestoneType,
  milestoneDescription: node.task.milestoneDescription,
  isCriticalTask: node.task.isCriticalTask,
  predecessor: node.task.predecessor,
  inspection: node.task.inspectionBatch,
  BIM: node.aggregate.BIM,
  hasChildren: node.hasChildren,
  canEditBimAssociation: !node.hasChildren,
  totalElementCount: node.aggregate.totalElementCount,
  finishedElementCount: node.aggregate.finishedElementCount,
  inProgressElementCount: node.aggregate.inProgressElementCount,
  notStartedElementCount: node.aggregate.notStartedElementCount,
  delayedElementCount: node.aggregate.delayedElementCount,
  completionRate: node.aggregate.completionRate,
  taskStatus: node.aggregate.taskStatus,
  totalTaskCount: node.aggregate.totalTaskCount,
  linkedTaskCount: node.aggregate.linkedTaskCount,
  finishedTaskCount: node.aggregate.finishedTaskCount,
  delayedTaskCount: node.aggregate.delayedTaskCount,
  createdAt: node.task.createdAt.toISOString(),
  updatedAt: node.task.updatedAt.toISOString()
})

const serializePlanTasksWithAggregation = (
  tasks: ProgressPlanTaskRecord[],
  snapshots: ProgressTaskSnapshotRecord[]
) => {
  const hierarchy = buildPlanTaskHierarchy(tasks)
  const snapshotByTaskId = new Map(
    snapshots.map((snapshot) => [snapshot.taskId, snapshot])
  )
  hierarchy.rootNodes.forEach((node) => aggregatePlanTaskNode(node, snapshotByTaskId))
  return hierarchy.orderedNodes.map(serializePlanTask)
}

// ==========================================
// 实际进度序列化辅助逻辑
// ==========================================
const buildWeekDay = (reportDate: string) => {
  const match = reportDate.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!match) return ''

  const [, year, month, day] = match
  const date = new Date(Number(year), Math.max(0, Number(month) - 1), Number(day))
  const dayMap = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六']
  return Number.isNaN(date.getTime()) ? '' : dayMap[date.getDay()]
}

const serializeActualRecord = (record: any) => {
  const [year = '', month = '', day = ''] = (record.reportDate || '').split('-')
  const startBIM = record.startBIM || record.BIM
  const finishBIM = record.finishBIM

  return {
    id: record.id,
    projectId: record.projectId,
    taskName: record.taskName,
    year,
    month,
    day,
    weekDay: buildWeekDay(record.reportDate),
    reportDate: record.reportDate,
    startElementCodes: record.startElementCodes || '',
    finishElementCodes: record.finishElementCodes || '',
    startBIM: startBIM || [],
    finishBIM: finishBIM || [],
    remark: record.remark || '',
    highTemperature: record.highTemperature || '',
    lowTemperature: record.lowTemperature || '',
    morningWeather: record.morningWeather || '',
    afternoonWeather: record.afternoonWeather || '',
    nightCondition: record.nightCondition || '',
    constructionRecord: record.constructionRecord || '',
    qualityRecord: record.qualityRecord || '',
    safetyRecord: record.safetyRecord || '',
    mortarConcreteSampleRecord: record.mortarConcreteSampleRecord || '',
    materialEquipmentRecord: record.materialEquipmentRecord || '',
    siteAppearanceRecord: record.siteAppearanceRecord || '',
    overtimeRecord: record.overtimeRecord || '',
    otherRecord: record.otherRecord || '',
    siteLeader: record.siteLeader || '',
    reporter: record.reporter || '',
    constructionLog: record.constructionLog || '',
    createdAt:
      record.createdAt instanceof Date
        ? record.createdAt.toISOString()
        : record.createdAt,
    updatedAt:
      record.updatedAt instanceof Date
        ? record.updatedAt.toISOString()
        : record.updatedAt
  }
}

const isProjectInfoNode = (raw: any): boolean => {
  if (!raw) return false

  const ifcType = raw.ifcType
  if (
    typeof ifcType === 'string' &&
    (ifcType === 'IfcSite' || ifcType === 'IfcBuilding' || ifcType === 'IfcProject')
  ) {
    return true
  }

  const category = raw.category
  if (
    typeof category === 'string' &&
    (category === '项目信息' ||
      category.toLowerCase() === 'project information' ||
      category.toLowerCase() === 'project info')
  ) {
    return true
  }

  const name = raw.name
  if (
    typeof name === 'string' &&
    (name === '项目信息' ||
      name.toLowerCase() === 'project information' ||
      name.toLowerCase() === 'project info')
  ) {
    return true
  }

  const type = raw.type || raw.speckle_type
  if (
    typeof type === 'string' &&
    (type.includes('ProjectInformation') ||
      type.includes('ProjectInfo') ||
      type.includes('项目信息'))
  ) {
    return true
  }

  return false
}

// ==========================================
// 进度管理 V2（进度信息 / 里程碑信息）序列化辅助逻辑
// ==========================================
type ExternalBimEntry = {
  modelId: string
  applicationIds: string[]
  componentCodes: string[]
}

const toIsoStringOrNull = (value: unknown): string | null => {
  if (value === null || value === undefined || value === '') return null
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString()
  }

  const parsed = new Date(String(value))
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString()
}

// 解析进度记录上存储的 BIM 关联（兼容 JSONB 数组与 JSON 字符串两种形态）
const parseBimEntries = (raw: unknown): ExternalBimEntry[] => {
  let list: unknown = raw
  if (typeof list === 'string') {
    try {
      list = JSON.parse(list)
    } catch {
      return []
    }
  }
  if (!Array.isArray(list)) return []

  const normalizeList = (value: unknown): string[] =>
    Array.isArray(value)
      ? value
          .map((item) => (typeof item === 'string' ? item.trim() : ''))
          .filter(Boolean)
      : []

  return list
    .filter((entry) => !!entry && typeof entry === 'object')
    .map((entry: any) => ({
      modelId: typeof entry.modelId === 'string' ? entry.modelId : '',
      applicationIds: normalizeList(entry.applicationIds),
      componentCodes: normalizeList(entry.componentCodes)
    }))
}

// 汇总一条进度记录的构件编码：手填编码 + 关联构件已存编码 + 反查得到的完整编码。
//
// `resolveAll` 为真时，即使关联构件已存编码也继续按构件 ID 反查完整编码：
// 进度台账的「序号码」列存的是局部的序号码（如 `W04`），而对外查询用的是完整
// 构件编码（如 `14-94.01.05.00.00.1NB01020102DQ1-W04`）。两者是构件上两个不同的
// 属性，序号码并不是完整编码的截断，因此不能靠字符串比对补齐，必须反查。
const collectRecordComponentCodes = (
  manualCode: string | null | undefined,
  bimEntries: ExternalBimEntry[],
  bimCodesLookup: Map<string, string>,
  options: { resolveAll?: boolean } = {}
): string[] => {
  const codes: string[] = []
  const seen = new Set<string>()
  const push = (raw?: string | null) => {
    const code = typeof raw === 'string' ? raw.trim() : ''
    if (!code || seen.has(code)) return
    seen.add(code)
    codes.push(code)
  }

  push(manualCode)
  bimEntries.forEach((entry) => {
    entry.componentCodes.forEach(push)
    // 关联构件未存储编码时（或调用方要求全量反查时），按构件 ID 反查第三方完整构件编码
    if (options.resolveAll || !entry.componentCodes.length) {
      entry.applicationIds.forEach((appId) => push(bimCodesLookup.get(appId)))
    }
  })

  return codes
}

/**
 * 进度记录的对外序列化（「进度信息」的字段口径）。
 *
 * 按项目查询与按构件编码查询共用这一份映射，避免两个接口的字段含义漂移。
 */
const serializeProgressV2Record = (
  record: any,
  bimEntries: ExternalBimEntry[],
  bimCodesLookup: Map<string, string>,
  options: { resolveAll?: boolean } = {}
) => ({
  id: record.id,
  projectId: record.projectId,
  taskName: record.taskName,
  componentType: record.componentType || null,
  componentCode: record.componentCode || null,
  componentCodes: collectRecordComponentCodes(
    record.componentCode,
    bimEntries,
    bimCodesLookup,
    options
  ),
  planStartDate: toIsoStringOrNull(record.planStartDate),
  planEndDate: toIsoStringOrNull(record.planEndDate),
  actualStartDate: toIsoStringOrNull(record.actualStartDate),
  actualEndDate: toIsoStringOrNull(record.actualEndDate),
  procedures: normalizeActualProcedures(record.procedures).map((proc) => ({
    procedureName: proc.procedureName,
    actualStartDate: proc.actualStartDate || null,
    actualEndDate: proc.actualEndDate || null,
    remark: proc.remark || null
  })),
  remark: record.remark || null
})

// 解析里程碑标签（兼容 JSONB 数组、JSON 字符串与逗号分隔字符串）
const parseMilestoneTags = (raw: unknown): string[] => {
  if (Array.isArray(raw)) {
    return raw
      .map((item) => (typeof item === 'string' ? item.trim() : ''))
      .filter(Boolean)
  }
  if (typeof raw !== 'string' || !raw.trim()) return []

  const trimmed = raw.trim()
  if (trimmed.startsWith('[')) {
    try {
      return parseMilestoneTags(JSON.parse(trimmed))
    } catch {
      return []
    }
  }

  return trimmed
    .split(/[,，;；、\s]+/)
    .map((item) => item.trim())
    .filter(Boolean)
}

const MILESTONE_TAG = 'milestone'

// ==========================================
// 外部 REST API 路由器工厂
// ==========================================
export const externalRouterFactory = (): Router => {
  const app = Router()
  const getStream = getStreamFactory({ db })

  // 1. 获取项目基本信息
  app.get(
    '/api/v1/external/projects/:projectId',
    requireExternalToken,
    async (req, res) => {
      const { projectId } = req.params
      const project = await getStream({ streamId: projectId })
      if (!project) {
        return res.status(404).json({ error: 'Project not found.' })
      }

      return res.status(200).json({
        id: project.id,
        name: project.name,
        description: project.description,
        isPublic: project.visibility === 'public',
        projectGuid: project.projectGuid || null,
        bidSection: project.bidSection || null,
        contractPrice:
          project.contractPrice !== null && project.contractPrice !== undefined
            ? Number(project.contractPrice)
            : null,
        createdAt: project.createdAt.toISOString(),
        updatedAt: project.updatedAt.toISOString()
      })
    }
  )

  // 2. 获取进度计划数据
  app.get(
    '/api/v1/external/projects/:projectId/progress/plan-tasks',
    requireExternalToken,
    async (req, res) => {
      const { projectId } = req.params
      const project = await getStream({ streamId: projectId })
      if (!project) {
        return res.status(404).json({ error: 'Project not found.' })
      }

      const projectDb = await getProjectDbClient({ projectId })
      const [tasks, snapshots] = await Promise.all([
        listProgressPlanTasksFactory({ db: projectDb })({ projectId }),
        listProgressTaskSnapshotsFactory({ db: projectDb })({ projectId })
      ])

      const serializedTasks = serializePlanTasksWithAggregation(tasks, snapshots)

      const bimCodesLookup = await buildComponentCodeLookup(
        projectDb,
        projectId,
        serializedTasks.flatMap((task) =>
          (task.BIM || []).map((entry) => ({
            modelId: entry.modelId,
            applicationIds: entry.applicationIds
          }))
        )
      )

      const enrichedTasks = serializedTasks.map((task) => {
        const enrichedBIM = (task.BIM || []).map((entry) => {
          const bimCodes = entry.applicationIds.map(
            (appId) => bimCodesLookup.get(appId) || null
          )
          return {
            ...entry,
            bimCodes
          }
        })
        return {
          ...task,
          BIM: enrichedBIM
        }
      })

      return res.status(200).json({
        projectId,
        planTasks: enrichedTasks
      })
    }
  )

  // 3. 获取实际进度数据
  app.get(
    '/api/v1/external/projects/:projectId/progress/actual-records',
    requireExternalToken,
    async (req, res) => {
      const { projectId } = req.params
      const project = await getStream({ streamId: projectId })
      if (!project) {
        return res.status(404).json({ error: 'Project not found.' })
      }

      const projectDb = await getProjectDbClient({ projectId })
      const records = await listProgressActualRecordsFactory({ db: projectDb })({
        projectId
      })
      const recordsSerialized = records.map(serializeActualRecord)

      const bimCodesLookup = await buildComponentCodeLookup(
        projectDb,
        projectId,
        recordsSerialized.flatMap((rec) =>
          [...(rec.startBIM || []), ...(rec.finishBIM || [])].map((entry: any) => ({
            modelId: entry.modelId,
            applicationIds: entry.applicationIds
          }))
        )
      )

      const enrichedRecords = recordsSerialized.map((rec) => {
        const enrichedStartBIM = (rec.startBIM || []).map((entry: any) => {
          const bimCodes = entry.applicationIds.map(
            (appId: any) => bimCodesLookup.get(appId) || null
          )
          return { ...entry, bimCodes }
        })
        const enrichedFinishBIM = (rec.finishBIM || []).map((entry: any) => {
          const bimCodes = entry.applicationIds.map(
            (appId: any) => bimCodesLookup.get(appId) || null
          )
          return { ...entry, bimCodes }
        })
        return {
          ...rec,
          startBIM: enrichedStartBIM,
          finishBIM: enrichedFinishBIM
        }
      })

      return res.status(200).json({
        projectId,
        actualRecords: enrichedRecords
      })
    }
  )

  // 4. 获取质量验收数据
  app.get(
    '/api/v1/external/projects/:projectId/quality-acceptance/forms',
    requireExternalToken,
    async (req, res) => {
      const { projectId } = req.params
      const project = await getStream({ streamId: projectId })
      if (!project) {
        return res.status(404).json({ error: 'Project not found.' })
      }

      const limit = req.query.limit ? parseInt(String(req.query.limit), 10) : 25
      const cursor = req.query.cursor ? String(req.query.cursor) : null
      const search = req.query.search ? String(req.query.search) : null

      const projectDb = await getProjectDbClient({ projectId })
      const [formsResult, totalCount] = await Promise.all([
        getQualityAcceptanceFormsFactory({ db: projectDb })({
          projectId,
          cursor,
          limit,
          search
        }),
        countQualityAcceptanceFormsFactory({ db: projectDb })({
          projectId,
          search
        })
      ])

      const items = formsResult.items.map((form) => {
        // 处理附件：将附件 ID 转换为有时效性的绝对下载链接
        const attachments = (form.attachments || []).map((blobId) =>
          generatePresignedDownloadUrl(req, projectId, blobId)
        )
        const processAttachments = (form.processAttachments || []).map((blobId) =>
          generatePresignedDownloadUrl(req, projectId, blobId)
        )

        return {
          form,
          attachments,
          processAttachments
        }
      })

      const bimCodesLookup = await buildComponentCodeLookup(
        projectDb,
        projectId,
        items.flatMap(({ form }) =>
          (normalizeBIM(form.BIM, form.BIMelement) || []).map((entry: any) => ({
            modelId: entry.modelId,
            applicationIds: entry.applicationIds
          }))
        )
      )

      const enrichedItems = items.map(({ form, attachments, processAttachments }) => {
        const normalizedBIM = normalizeBIM(form.BIM, form.BIMelement) || []
        const enrichedBIM = normalizedBIM.map((entry: any) => {
          const bimCodes = entry.applicationIds.map(
            (appId: any) => bimCodesLookup.get(appId) || null
          )
          return {
            ...entry,
            bimCodes
          }
        })

        return {
          id: form.id,
          projectId: form.project_id,
          boqItemId: form.boqItemId,
          name: form.name,
          code: form.code,
          inspectionLotNumber: form.inspectionLotNumber,
          acceptancePart: form.acceptancePart,
          acceptanceContent: form.acceptanceContent,
          actualStartDate: form.actualStartDate,
          actualFinishDate: form.actualFinishDate,
          inspectorId: form.inspector,
          creatorId: form.creator,
          workVolume: form.workVolume,
          unit: form.unit,
          BIM: enrichedBIM,
          approveStatus: form.approveStatus,
          attachments,
          processAttachments,
          createdAt: form.createdAt.toISOString(),
          updatedAt: form.updatedAt.toISOString()
        }
      })

      return res.status(200).json({
        totalCount,
        cursor: formsResult.cursor,
        items: enrichedItems
      })
    }
  )

  // 5. 24小时时效性附件下载端点
  app.get('/api/v1/external/projects/:projectId/blobs/:blobId', async (req, res) => {
    const { projectId, blobId } = req.params
    const { expires, signature } = req.query

    if (!expires || !signature) {
      return res.status(400).json({
        error: 'Missing expiration or signature parameters.'
      })
    }

    const expiresTime = parseInt(String(expires), 10)
    if (Date.now() > expiresTime) {
      return res.status(410).json({
        error: 'Download link has expired.'
      })
    }

    const secret = getSessionSecret()
    const expectedSignature = crypto
      .createHmac('sha256', secret)
      .update(`${projectId}:${blobId}:${expires}`)
      .digest('hex')

    if (signature !== expectedSignature) {
      return res.status(403).json({
        error: 'Forbidden: Invalid signature.'
      })
    }

    // 获取对象存储和文件流
    const [projectDb, projectStorage] = await Promise.all([
      getProjectDbClient({ projectId }),
      getProjectObjectStorage({ projectId })
    ])

    const getBlobMetadata = getBlobMetadataFactory({ db: projectDb })
    const getFileStream = getFileStreamFactory({ getBlobMetadata })
    const getObjectStream = getObjectStreamFactory({
      storage: projectStorage.private
    })

    try {
      const metadata = await getBlobMetadata({
        streamId: projectId,
        blobId
      })

      if (!metadata) {
        return res.status(404).json({
          error: 'File not found.'
        })
      }

      const fileStream = await getFileStream({
        getObjectStream,
        streamId: projectId,
        blobId
      })

      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': contentDisposition(metadata.fileName)
      })
      fileStream.pipe(res)
    } catch (err) {
      req.log.error(err, 'Failed to fetch blob file stream for external API.')
      return res.status(500).json({
        error: 'Failed to retrieve file from storage.'
      })
    }
  })

  // 6. 根据构件编码查询质量验收信息
  app.post(
    [
      '/api/v1/external/projects/:projectId/quality-acceptance/by-component-codes',
      '/api/v1/external/quality-acceptance/by-component-codes'
    ],
    requireExternalToken,
    async (req, res) => {
      const { componentCodes } = req.body
      if (!componentCodes || !Array.isArray(componentCodes)) {
        return res.status(400).json({
          error: 'Invalid request: componentCodes is required and must be an array.'
        })
      }

      const rawProjectId =
        req.body.projectId ||
        req.body.project_id ||
        req.query.projectId ||
        req.query.project_id ||
        (req.params.projectId && req.params.projectId !== ':projectId'
          ? req.params.projectId
          : null)
      const projectId =
        typeof rawProjectId === 'string' && rawProjectId.trim()
          ? rawProjectId.trim()
          : null

      const rawModelId =
        req.body.modelId || req.body.model_id || req.query.modelId || req.query.model_id
      const modelId =
        typeof rawModelId === 'string' && rawModelId.trim() ? rawModelId.trim() : null

      // 空请求直接返回：否则仍会为「没有任何待查编码」的调用做全量反查与序列化
      if (!componentCodes.length) {
        return res.status(200).json({ projectId, modelId, results: [] })
      }

      const requestedCodeSet = new Set<string>(
        componentCodes.filter(
          (code: unknown): code is string => typeof code === 'string'
        )
      )

      let forms: any[] = []
      if (projectId) {
        const project = await getStream({ streamId: projectId })
        if (!project) {
          return res.status(404).json({ error: 'Project not found.' })
        }
        const projectDb = await getProjectDbClient({ projectId })
        forms = await projectDb('quality_acceptance_forms').where(
          'project_id',
          projectId
        )
      } else {
        forms = await db('quality_acceptance_forms').select('*')
      }

      // BIM 只归一化一次，后面筛选 / 收集构件 / 序列化三处复用，
      // 避免同一张表单反复 normalizeBIM（递归 + 逐条 trim）
      const formsWithBim = forms.map((form: any) => ({
        form,
        bim: normalizeBIM(form.BIM, form.BIMelement) || []
      }))

      // 若指定了 modelId，筛选出包含对应 modelId 构件记录的表单
      const targetForms = formsWithBim.filter(({ bim }) =>
        modelId ? bim.some((entry: any) => entry.modelId === modelId) : true
      )

      // 按项目分组收集待反查构件（携带 modelId，构件自身没有空间代码时按所属模型回退）
      const entriesByProject = new Map<
        string,
        Array<{ modelId: string; applicationIds: string[] }>
      >()
      for (const { form, bim } of targetForms) {
        const pId = form.project_id || projectId
        if (!pId) continue

        bim.forEach((entry: any) => {
          if (modelId && entry.modelId !== modelId) return

          const applicationIds = (entry.applicationIds || []).filter(
            (id: any) => typeof id === 'string' && !!id
          )
          if (!applicationIds.length) return

          const entries = entriesByProject.get(pId) || []
          entries.push({ modelId: entry.modelId, applicationIds })
          entriesByProject.set(pId, entries)
        })
      }

      const projectBimCodesLookups = new Map<string, Map<string, string>>()
      for (const [pId, entries] of entriesByProject.entries()) {
        const pDb = await getProjectDbClient({ projectId: pId })
        // 索引切片新鲜的模型直接查 component_code_index（完全不碰 objects），
        // 切片缺失/落后者自动回退到实时解析
        const lookup = await buildComponentCodeLookupWithIndexFactory({ db: pDb })({
          projectId: pId,
          entries
        })
        projectBimCodesLookups.set(pId, lookup)
      }

      const formMap = new Map<string, any[]>()
      for (const { form, bim } of targetForms) {
        const pId = form.project_id || projectId
        const bimCodesLookup =
          (pId ? projectBimCodesLookups.get(pId) : null) || new Map()

        const filteredBIM = modelId
          ? bim.filter((entry: any) => entry.modelId === modelId)
          : bim

        const enrichedBIM = filteredBIM.map((entry: any) => {
          const bimCodes = entry.applicationIds.map(
            (appId: any) => bimCodesLookup.get(appId) || null
          )
          return {
            ...entry,
            bimCodes
          }
        })

        // 先判断这张表单是否命中请求的编码：没命中就整张跳过。
        // 附件签名（每附件一次 HMAC）与表单 JSON 组装都不便宜，而 formMap
        // 只会被请求的编码读取，跳过不影响响应内容。
        const matchedCodes: string[] = []
        const seenCodes = new Set<string>()
        for (const entry of enrichedBIM) {
          for (const code of entry.bimCodes) {
            if (!code || seenCodes.has(code) || !requestedCodeSet.has(code)) continue
            seenCodes.add(code)
            matchedCodes.push(code)
          }
        }
        if (!matchedCodes.length) continue

        const attachments = (form.attachments || []).map((blobId: string) =>
          generatePresignedDownloadUrl(req, pId, blobId)
        )
        const processAttachments = (form.processAttachments || []).map(
          (blobId: string) => generatePresignedDownloadUrl(req, pId, blobId)
        )

        const serializedForm = {
          id: form.id,
          projectId: form.project_id,
          boqItemId: form.boqItemId,
          name: form.name,
          code: form.code,
          inspectionLotNumber: form.inspectionLotNumber,
          acceptancePart: form.acceptancePart,
          acceptanceContent: form.acceptanceContent,
          actualStartDate: form.actualStartDate,
          actualFinishDate: form.actualFinishDate,
          acceptanceTime: form.actualFinishDate || null,
          inspectorId: form.inspector,
          creatorId: form.creator,
          workVolume: form.workVolume,
          unit: form.unit,
          BIM: enrichedBIM,
          approveStatus: form.approveStatus,
          attachments,
          processAttachments,
          createdAt: form.createdAt
            ? typeof form.createdAt === 'string'
              ? form.createdAt
              : form.createdAt.toISOString()
            : null,
          updatedAt: form.updatedAt
            ? typeof form.updatedAt === 'string'
              ? form.updatedAt
              : form.updatedAt.toISOString()
            : null
        }

        for (const code of matchedCodes) {
          let list = formMap.get(code)
          if (!list) {
            list = []
            formMap.set(code, list)
          }
          list.push(serializedForm)
        }
      }

      const results = componentCodes.map((code: string) => ({
        componentCode: code,
        forms: formMap.get(code) || []
      }))

      return res.status(200).json({
        projectId,
        modelId,
        results
      })
    }
  )

  // 7. 获取进度信息（进度管理实际填报记录：任务名称 / 构件编码 / 计划与实际起止时间 / 备注）
  app.get(
    '/api/v1/external/projects/:projectId/progress-v2/actual-records',
    requireExternalToken,
    async (req, res) => {
      const { projectId } = req.params
      const project = await getStream({ streamId: projectId })
      if (!project) {
        return res.status(404).json({ error: 'Project not found.' })
      }

      const search = req.query.search ? String(req.query.search) : undefined
      const projectDb = await getProjectDbClient({ projectId })
      const records = await listProgressV2ActualRecordsFactory({ db: projectDb })({
        projectId,
        search
      })

      const parsedRecords = records.map((record) => ({
        record,
        bimEntries: parseBimEntries(record.BIM as unknown)
      }))

      // 仅对未存储构件编码的关联构件做一次反查，避免无谓的模型数据扫描
      const unresolvedEntries = parsedRecords.flatMap(({ bimEntries }) =>
        bimEntries
          .filter((entry) => !entry.componentCodes.length)
          .map((entry) => ({
            modelId: entry.modelId,
            applicationIds: entry.applicationIds
          }))
      )

      const bimCodesLookup = unresolvedEntries.length
        ? await buildComponentCodeLookup(projectDb, projectId, unresolvedEntries)
        : new Map<string, string>()

      const progressRecords = parsedRecords.map(({ record, bimEntries }) =>
        serializeProgressV2Record(record, bimEntries, bimCodesLookup)
      )

      return res.status(200).json({
        projectId,
        totalCount: progressRecords.length,
        progressRecords
      })
    }
  )

  // 8. 获取里程碑信息（仅返回标签包含 milestone 的里程碑）
  app.get(
    '/api/v1/external/projects/:projectId/progress-v2/milestones',
    requireExternalToken,
    async (req, res) => {
      const { projectId } = req.params
      const project = await getStream({ streamId: projectId })
      if (!project) {
        return res.status(404).json({ error: 'Project not found.' })
      }

      const search = req.query.search ? String(req.query.search) : undefined
      const projectDb = await getProjectDbClient({ projectId })
      const milestones = await listProgressV2MilestonesFactory({ db: projectDb })({
        projectId,
        search
      })

      const milestoneItems = milestones
        .filter((milestone) =>
          parseMilestoneTags(milestone.tags).some(
            (tag) => tag.toLowerCase() === MILESTONE_TAG
          )
        )
        .map((milestone) => ({
          id: milestone.id,
          projectId: milestone.projectId,
          taskName: milestone.taskName,
          plannedStart: toIsoStringOrNull(milestone.plannedStart),
          plannedEnd: toIsoStringOrNull(milestone.plannedEnd),
          actualStart: toIsoStringOrNull(milestone.actualStart),
          actualEnd: toIsoStringOrNull(milestone.actualEnd),
          status: milestone.status || null,
          remark: milestone.remark || null,
          tags: parseMilestoneTags(milestone.tags)
        }))

      return res.status(200).json({
        projectId,
        totalCount: milestoneItems.length,
        milestones: milestoneItems
      })
    }
  )

  // 9. 根据构件编码查询进度信息（进度管理填报记录）
  app.post(
    [
      '/api/v1/external/projects/:projectId/progress/by-component-codes',
      '/api/v1/external/progress/by-component-codes'
    ],
    requireExternalToken,
    async (req, res) => {
      const { componentCodes } = req.body
      if (!componentCodes || !Array.isArray(componentCodes)) {
        return res.status(400).json({
          error: 'Invalid request: componentCodes is required and must be an array.'
        })
      }

      const rawProjectId =
        req.body.projectId ||
        req.body.project_id ||
        req.query.projectId ||
        req.query.project_id ||
        (req.params.projectId && req.params.projectId !== ':projectId'
          ? req.params.projectId
          : null)
      const projectId =
        typeof rawProjectId === 'string' && rawProjectId.trim()
          ? rawProjectId.trim()
          : null

      const rawModelId =
        req.body.modelId || req.body.model_id || req.query.modelId || req.query.model_id
      const modelId =
        typeof rawModelId === 'string' && rawModelId.trim() ? rawModelId.trim() : null

      // 空请求直接返回：否则仍会为「没有任何待查编码」的调用做全量反查与序列化
      if (!componentCodes.length) {
        return res.status(200).json({ projectId, modelId, results: [] })
      }

      const requestedCodeSet = new Set<string>(
        componentCodes.filter(
          (code: unknown): code is string => typeof code === 'string'
        )
      )

      let records: any[] = []
      if (projectId) {
        const project = await getStream({ streamId: projectId })
        if (!project) {
          return res.status(404).json({ error: 'Project not found.' })
        }
        const projectDb = await getProjectDbClient({ projectId })
        records = await listProgressV2ActualRecordsFactory({ db: projectDb })({
          projectId
        })
      } else {
        records = await db('project_progress_v2_actual_records').select('*')
      }

      // BIM 只解析一次；指定 modelId 时仅保留该模型下的构件关联
      const parsedRecords = records.map((record: any) => {
        const bimEntries = parseBimEntries(record.BIM)
        return {
          record,
          bimEntries: modelId
            ? bimEntries.filter((entry) => entry.modelId === modelId)
            : bimEntries
        }
      })

      // 仅对未存储构件编码的关联构件做一次反查，避免无谓的模型数据扫描
      const entriesByProject = new Map<
        string,
        Array<{ modelId: string; applicationIds: string[] }>
      >()
      for (const { record, bimEntries } of parsedRecords) {
        const pId = record.projectId || projectId
        if (!pId) continue

        bimEntries.forEach((entry) => {
          const applicationIds = entry.applicationIds.filter((id) => !!id)
          if (!applicationIds.length) return

          const entries = entriesByProject.get(pId) || []
          entries.push({ modelId: entry.modelId, applicationIds })
          entriesByProject.set(pId, entries)
        })
      }

      const projectBimCodesLookups = new Map<string, Map<string, string>>()
      for (const [pId, entries] of entriesByProject.entries()) {
        const pDb = await getProjectDbClient({ projectId: pId })
        // 索引切片新鲜的模型直接查 component_code_index（完全不碰 objects），
        // 切片缺失/落后者自动回退到实时解析
        const lookup = await buildComponentCodeLookupWithIndexFactory({ db: pDb })({
          projectId: pId,
          entries
        })
        projectBimCodesLookups.set(pId, lookup)
      }

      const recordMap = new Map<string, any[]>()
      for (const { record, bimEntries } of parsedRecords) {
        const pId = record.projectId || projectId
        const bimCodesLookup =
          (pId ? projectBimCodesLookups.get(pId) : null) || new Map<string, string>()

        // 先判断这条进度记录是否命中请求的编码：没命中就整条跳过，
        // 记录序列化只会被请求的编码读取，跳过不影响响应内容。
        // 候选编码里必须包含关联构件反查出来的完整构件编码，否则按完整编码查询时，
        // 台账里只存了序号码的记录会永远命不中。
        const matchedCodes: string[] = []
        const seenCodes = new Set<string>()
        for (const code of collectRecordComponentCodes(
          record.componentCode,
          bimEntries,
          bimCodesLookup,
          { resolveAll: true }
        )) {
          if (seenCodes.has(code) || !requestedCodeSet.has(code)) continue
          seenCodes.add(code)
          matchedCodes.push(code)
        }
        if (!matchedCodes.length) continue

        const serializedRecord = serializeProgressV2Record(
          record,
          bimEntries,
          bimCodesLookup,
          { resolveAll: true }
        )

        for (const code of matchedCodes) {
          let list = recordMap.get(code)
          if (!list) {
            list = []
            recordMap.set(code, list)
          }
          list.push(serializedRecord)
        }
      }

      const results = componentCodes.map((code: string) => ({
        componentCode: code,
        progressRecords: recordMap.get(code) || []
      }))

      return res.status(200).json({
        projectId,
        modelId,
        results
      })
    }
  )

  return app
}
