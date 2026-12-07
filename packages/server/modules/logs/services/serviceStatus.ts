import { HeadBucketCommand } from '@aws-sdk/client-s3'
import type { Knex } from 'knex'
import { db } from '@/db/knex'
import { configureClient } from '@/knexfile'
import { areAllPostgresAlive } from '@/healthchecks/postgres'
import { isRedisAlive } from '@/healthchecks/redis'
import { calculatePercentageFreeConnections } from '@/healthchecks/connectionPool'
import { getKnexFreeDbConnectionSamplerReadiness } from '@/healthchecks/index'
import { getGenericRedis } from '@/modules/shared/redis/redis'
import { getMainObjectStorage } from '@/modules/blobstorage/clients/objectStorage'
import {
  disablePreviews,
  getFileImporterQueuePostgresUrl,
  getOdaBaseUrl
} from '@/modules/shared/helpers/envHelper'
import { getPreviewRequestQueue } from '@/modules/previews/queues/previews'
import { THIRD_PARTY_STATIC_BASE } from '@/modules/auth/services/thirdPartyToken'
import { listOpenRvtWorkers } from '@/modules/rvt-conversion/services/workerRegistry'
import { listClusterWorkers } from '@/modules/rvt-conversion/services/clusterRegistry'

export type ServiceHealthStatus = 'healthy' | 'degraded' | 'unhealthy' | 'disabled'
export type ServiceCategory = 'core' | 'conversion' | 'integration'

export type ServiceStatusItem = {
  id: string
  name: string
  category: ServiceCategory
  status: ServiceHealthStatus
  latencyMs: number | null
  message: string
  details?: Record<string, unknown>
  checkedAt: string
}

export type ServiceStatusSummary = {
  overallStatus: 'healthy' | 'degraded' | 'unhealthy'
  checkedAt: string
  cached: boolean
  counts: {
    total: number
    healthy: number
    degraded: number
    unhealthy: number
    disabled: number
  }
  services: ServiceStatusItem[]
}

export type ServiceProbe = {
  id: string
  name: string
  category: ServiceCategory
  timeoutMs?: number
  check: () => Promise<{
    status: ServiceHealthStatus
    message: string
    details?: Record<string, unknown>
  }>
}

const DEFAULT_PROBE_TIMEOUT_MS = 3000
const DEFAULT_CACHE_TTL_MS = 15_000
const STALE_QUEUED_THRESHOLD_MINUTES = 5

let cachedQueueDb: Knex | null = null
let cachedQueueDbUri: string | null = null

const getSharedQueueDb = (): Knex => {
  const connectionUri = getFileImporterQueuePostgresUrl()
  if (!connectionUri) return db
  if (cachedQueueDb && cachedQueueDbUri === connectionUri) {
    return cachedQueueDb
  }
  cachedQueueDb = configureClient({ postgres: { connectionUri } }).public
  cachedQueueDbUri = connectionUri
  return cachedQueueDb
}

const formatErrorMessage = (err: unknown): string => {
  if (err instanceof Error && err.message) return err.message
  if (typeof err === 'string' && err) return err
  return '未知异常'
}

export const withTimeout = async <T>(
  promise: Promise<T>,
  timeoutMs: number,
  timeoutMessage: string
): Promise<T> => {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error(timeoutMessage))
        }, timeoutMs)
      })
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export const summarizeServiceStatuses = (
  services: ServiceStatusItem[],
  checkedAt: string,
  cached: boolean
): ServiceStatusSummary => {
  const counts = {
    total: services.length,
    healthy: 0,
    degraded: 0,
    unhealthy: 0,
    disabled: 0
  }

  for (const item of services) {
    counts[item.status] += 1
  }

  let overallStatus: 'healthy' | 'degraded' | 'unhealthy' = 'healthy'
  if (counts.unhealthy > 0) {
    overallStatus = 'unhealthy'
  } else if (counts.degraded > 0) {
    overallStatus = 'degraded'
  }

  return {
    overallStatus,
    checkedAt,
    cached,
    counts,
    services
  }
}

export const createServiceStatusChecker = (deps: {
  probes: ServiceProbe[]
  cacheTtlMs?: number
}) => {
  const cacheTtlMs = deps.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS
  let cachedEntry: { summary: ServiceStatusSummary; expiresAt: number } | null = null
  let inFlightPromise: Promise<ServiceStatusSummary> | null = null

  const runProbe = async (probe: ServiceProbe): Promise<ServiceStatusItem> => {
    const start = Date.now()
    const timeoutMs = probe.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS
    try {
      const res = await withTimeout(
        probe.check(),
        timeoutMs,
        `检测超时（>${timeoutMs}ms）`
      )
      return {
        id: probe.id,
        name: probe.name,
        category: probe.category,
        status: res.status,
        latencyMs: Date.now() - start,
        message: res.message,
        ...(res.details ? { details: res.details } : {}),
        checkedAt: new Date().toISOString()
      }
    } catch (err) {
      return {
        id: probe.id,
        name: probe.name,
        category: probe.category,
        status: 'unhealthy',
        latencyMs: Date.now() - start,
        message: formatErrorMessage(err),
        checkedAt: new Date().toISOString()
      }
    }
  }

  return async (params?: { forceRefresh?: boolean }): Promise<ServiceStatusSummary> => {
    const forceRefresh = Boolean(params?.forceRefresh)
    const now = Date.now()

    if (!forceRefresh && cachedEntry && cachedEntry.expiresAt > now) {
      return {
        ...cachedEntry.summary,
        cached: true
      }
    }

    if (!forceRefresh && inFlightPromise) {
      return await inFlightPromise
    }

    const execution = (async () => {
      const results = await Promise.all(deps.probes.map((probe) => runProbe(probe)))
      const checkedAt = new Date().toISOString()
      const summary = summarizeServiceStatuses(results, checkedAt, false)
      cachedEntry = {
        summary,
        expiresAt: Date.now() + cacheTtlMs
      }
      return summary
    })()

    if (!forceRefresh) {
      inFlightPromise = execution
    }

    try {
      return await execution
    } finally {
      if (inFlightPromise === execution) {
        inFlightPromise = null
      }
    }
  }
}

const probePostgres = async (): Promise<{
  status: ServiceHealthStatus
  message: string
  details?: Record<string, unknown>
}> => {
  const allResults = await areAllPostgresAlive()
  const entries = Object.entries(allResults)
  const deadRegions = entries.filter(([, r]) => !r.isAlive).map(([key]) => key)

  const freePercentages = calculatePercentageFreeConnections({
    getFreeConnectionsCalculators: getKnexFreeDbConnectionSamplerReadiness
  })
  const freeValues = Object.values(freePercentages)
  const minFreePercentage = freeValues.length ? Math.min(...freeValues) : null
  const lowPoolRegions = Object.entries(freePercentages)
    .filter(([, pct]) => pct < 10)
    .map(([key]) => key)

  if (deadRegions.length > 0) {
    return {
      status: 'unhealthy',
      message: `数据库连接不可用（${deadRegions.join(', ')}）`,
      details: {
        regionCount: entries.length,
        deadRegions
      }
    }
  }

  if (lowPoolRegions.length > 0) {
    return {
      status: 'degraded',
      message: `连接池空闲率过低（${lowPoolRegions.join(', ')} < 10%）`,
      details: {
        regionCount: entries.length,
        minFreeConnectionPct: minFreePercentage
      }
    }
  }

  return {
    status: 'healthy',
    message:
      minFreePercentage !== null
        ? `连接正常（${entries.length} 个库，连接池空闲 ${minFreePercentage}%）`
        : `连接正常（${entries.length} 个库）`,
    details: {
      regionCount: entries.length,
      ...(minFreePercentage !== null ? { minFreeConnectionPct: minFreePercentage } : {})
    }
  }
}

const probeRedis = async (): Promise<{
  status: ServiceHealthStatus
  message: string
}> => {
  const client = getGenericRedis()
  const check = await isRedisAlive({ client })
  if (check.isAlive) {
    return {
      status: 'healthy',
      message: 'PING 响应正常'
    }
  }
  return {
    status: 'unhealthy',
    message: check.err ? formatErrorMessage(check.err) : 'Redis 连接异常'
  }
}

const probeMinio = async (): Promise<{
  status: ServiceHealthStatus
  message: string
  details?: Record<string, unknown>
}> => {
  const storage = getMainObjectStorage()
  await storage.client.send(new HeadBucketCommand({ Bucket: storage.bucket }), {
    abortSignal: AbortSignal.timeout(DEFAULT_PROBE_TIMEOUT_MS)
  })
  return {
    status: 'healthy',
    message: `存储桶 ${storage.bucket} 正常`,
    details: {
      bucket: storage.bucket
    }
  }
}

const probeRvtWorker = async (): Promise<{
  status: ServiceHealthStatus
  message: string
  details?: Record<string, unknown>
}> => {
  const localOpenWorkers = listOpenRvtWorkers()
  const clusterWorkers = await listClusterWorkers().catch(() => [])

  const combined = new Map<
    string,
    {
      workerId: string
      capabilities: string[]
      version: string | null
      lastSeenAt: string
    }
  >()

  for (const cw of clusterWorkers) {
    combined.set(cw.workerId, {
      workerId: cw.workerId,
      capabilities: cw.capabilities,
      version: cw.version,
      lastSeenAt: cw.lastSeenAt
    })
  }

  for (const lw of localOpenWorkers) {
    combined.set(lw.workerId, {
      workerId: lw.workerId,
      capabilities: lw.capabilities,
      version: lw.version,
      lastSeenAt: lw.lastSeenAt.toISOString()
    })
  }

  const workers = Array.from(combined.values())
  const capabilities = Array.from(new Set(workers.flatMap((w) => w.capabilities || [])))

  if (workers.length === 0) {
    return {
      status: 'degraded',
      message: '暂无在线 Worker 节点',
      details: {
        onlineCount: 0,
        capabilities: [],
        workers: []
      }
    }
  }

  return {
    status: 'healthy',
    message: `${workers.length} 个节点在线${
      capabilities.length ? `（支持 ${capabilities.join(', ').toUpperCase()}）` : ''
    }`,
    details: {
      onlineCount: workers.length,
      capabilities,
      workers
    }
  }
}

const probeHttpEndpoint = async (url: string): Promise<Response> => {
  return await fetch(url, {
    method: 'GET',
    signal: AbortSignal.timeout(DEFAULT_PROBE_TIMEOUT_MS)
  })
}

const createFileImportConverterProbe = (params: {
  id: string
  name: string
  fileType: string
  healthUrlEnvKey: string
}): ServiceProbe => ({
  id: params.id,
  name: params.name,
  category: 'conversion',
  check: async () => {
    const healthUrl = process.env[params.healthUrlEnvKey]?.trim()
    if (healthUrl) {
      const res = await probeHttpEndpoint(healthUrl)
      if (res.ok) {
        return {
          status: 'healthy',
          message: `服务健康接口正常 (HTTP ${res.status})`,
          details: { mode: 'http', httpStatus: res.status }
        }
      }
      return {
        status: 'unhealthy',
        message: `健康接口异常 (HTTP ${res.status})`,
        details: { mode: 'http', httpStatus: res.status }
      }
    }

    const queueKnex = getSharedQueueDb()
    const stats = await queueKnex('background_jobs')
      .whereRaw('lower("jobType") = ?', ['fileimport'])
      .whereRaw("lower(payload ->> 'fileType') = ?", [params.fileType.toLowerCase()])
      .whereIn('status', ['queued', 'processing'])
      .select(
        queueKnex.raw(
          "COUNT(*) FILTER (WHERE status = 'processing')::int AS processing"
        ),
        queueKnex.raw("COUNT(*) FILTER (WHERE status = 'queued')::int AS queued"),
        queueKnex.raw(
          `COUNT(*) FILTER (WHERE status = 'queued' AND "updatedAt" < NOW() - INTERVAL '${STALE_QUEUED_THRESHOLD_MINUTES} minutes')::int AS "staleQueued"`
        )
      )
      .first<{ processing?: number; queued?: number; staleQueued?: number }>()

    const processing = Number(stats?.processing || 0)
    const queued = Number(stats?.queued || 0)
    const staleQueued = Number(stats?.staleQueued || 0)

    if (staleQueued > 0) {
      return {
        status: 'degraded',
        message: `队列存在 ${staleQueued} 个超时未消费任务（处理中 ${processing}，排队 ${queued}）`,
        details: { mode: 'queue', processing, queued, staleQueued }
      }
    }

    return {
      status: 'healthy',
      message: `队列正常（处理中 ${processing}，排队 ${queued}）`,
      details: { mode: 'queue', processing, queued, staleQueued }
    }
  }
})

const probeDwgToDxf = async (): Promise<{
  status: ServiceHealthStatus
  message: string
  details?: Record<string, unknown>
}> => {
  const odaBaseUrl = getOdaBaseUrl().replace(/\/+$/, '')
  const res = await probeHttpEndpoint(odaBaseUrl)
  if (res.status >= 500) {
    return {
      status: 'degraded',
      message: `服务返回异常状态 (HTTP ${res.status})`,
      details: { httpStatus: res.status }
    }
  }
  return {
    status: 'healthy',
    message: `服务可达 (HTTP ${res.status})`,
    details: { httpStatus: res.status }
  }
}

const probePreviewService = async (): Promise<{
  status: ServiceHealthStatus
  message: string
  details?: Record<string, unknown>
}> => {
  if (disablePreviews()) {
    return {
      status: 'disabled',
      message: '预览服务已禁用'
    }
  }

  const healthUrl = process.env['PREVIEW_SERVICE_HEALTH_URL']?.trim()
  if (healthUrl) {
    const res = await probeHttpEndpoint(healthUrl)
    if (res.ok) {
      return {
        status: 'healthy',
        message: `服务健康接口正常 (HTTP ${res.status})`,
        details: { mode: 'http', httpStatus: res.status }
      }
    }
    return {
      status: 'unhealthy',
      message: `健康接口异常 (HTTP ${res.status})`,
      details: { mode: 'http', httpStatus: res.status }
    }
  }

  const queue = getPreviewRequestQueue()
  if (!queue) {
    return {
      status: 'unhealthy',
      message: '预览请求队列未初始化'
    }
  }

  const counts = await queue.getJobCounts()
  const waiting = Number(counts.waiting || 0)
  const active = Number(counts.active || 0)
  const failed = Number(counts.failed || 0)

  if (waiting > 20 || failed > 50) {
    return {
      status: 'degraded',
      message: `队列积压告警（等待 ${waiting}，失败 ${failed}）`,
      details: { waiting, active, failed }
    }
  }

  return {
    status: 'healthy',
    message: `队列正常（处理中 ${active}，等待 ${waiting}）`,
    details: { waiting, active, failed }
  }
}

const probeDtpService = async (): Promise<{
  status: ServiceHealthStatus
  message: string
  details?: Record<string, unknown>
}> => {
  let res = await fetch(THIRD_PARTY_STATIC_BASE, {
    method: 'HEAD',
    signal: AbortSignal.timeout(DEFAULT_PROBE_TIMEOUT_MS)
  })
  if (res.status === 405) {
    res = await fetch(THIRD_PARTY_STATIC_BASE, {
      method: 'GET',
      signal: AbortSignal.timeout(DEFAULT_PROBE_TIMEOUT_MS)
    })
  }

  const { getLatestDtpToken } = await import('@/modules/dtp-token/services/tokenStore')
  const cachedToken = await getLatestDtpToken().catch(() => undefined)
  const hasCachedToken = Boolean(cachedToken?.token)

  if (res.status >= 500) {
    return {
      status: 'degraded',
      message: `平台响应异常 (HTTP ${res.status})`,
      details: { httpStatus: res.status, hasCachedToken }
    }
  }

  return {
    status: 'healthy',
    message: `平台可达 (HTTP ${res.status})${hasCachedToken ? '，已缓存凭证' : ''}`,
    details: { httpStatus: res.status, hasCachedToken }
  }
}

export const defaultServiceProbes: ServiceProbe[] = [
  {
    id: 'postgres',
    name: 'PostgreSQL 数据库',
    category: 'core',
    check: probePostgres
  },
  {
    id: 'redis',
    name: 'Redis 缓存与队列',
    category: 'core',
    check: probeRedis
  },
  {
    id: 'minio',
    name: 'MinIO / S3 对象存储',
    category: 'core',
    check: probeMinio
  },
  {
    id: 'rvt-worker',
    name: '第三方 RVT / NWD / NWC Worker',
    category: 'conversion',
    check: probeRvtWorker
  },
  createFileImportConverterProbe({
    id: 'ifc-converter',
    name: 'IFC 模型转换服务',
    fileType: 'ifc',
    healthUrlEnvKey: 'IFC_IMPORT_HEALTH_URL'
  }),
  createFileImportConverterProbe({
    id: 'skp-converter',
    name: 'SKP 模型转换服务',
    fileType: 'skp',
    healthUrlEnvKey: 'SKP_IMPORT_HEALTH_URL'
  }),
  createFileImportConverterProbe({
    id: 'dxf-converter',
    name: 'DXF 文件转换服务',
    fileType: 'dxf',
    healthUrlEnvKey: 'DXF_IMPORT_HEALTH_URL'
  }),
  {
    id: 'dwg-to-dxf',
    name: 'DWG 转 DXF 服务（ODA）',
    category: 'conversion',
    check: probeDwgToDxf
  },
  {
    id: 'preview-service',
    name: '模型缩略图预览服务',
    category: 'integration',
    check: probePreviewService
  },
  {
    id: 'dtp-service',
    name: '中海 DTP 第三方平台',
    category: 'integration',
    check: probeDtpService
  }
]

export const getSystemServiceStatus = createServiceStatusChecker({
  probes: defaultServiceProbes,
  cacheTtlMs: DEFAULT_CACHE_TTL_MS
})
