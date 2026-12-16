/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unused-vars, no-restricted-imports, camelcase */
import { Router, json, type RequestHandler } from 'express'
import type { Request, Response } from 'express'
import {
  compressComponentCodeRanges,
  expandComponentCodeRange,
  findInvalidComponentCodeRanges
} from '@/modules/shared/utils/componentCodeRange'
import {
  preciseAdd,
  preciseMul,
  roundWan6,
  wanToYuan,
  yuanToWan
} from '@/modules/shared/helpers/preciseMath'
import { z } from 'zod'
import { validateRequest } from 'zod-express'
import type Busboy from 'busboy'
import * as XLSX from 'xlsx'
import dayjs from 'dayjs'
import type { Knex } from 'knex'
import { db } from '@/db/knex'
import { getStreamFactory } from '@/modules/core/repositories/streams'
import { getProjectDbClient } from '@/modules/multiregion/utils/dbSelector'
import { recalculateProjectCostSummaryFactory } from '@/modules/project-statistics/services/projectCostSummaries'
import { getBoqItemFactory } from '@/modules/bop-item/repositories/boq'
import {
  createQualityAcceptanceFormEntryFactory,
  importQualityAcceptanceFormsFactory,
  normalizeAttachments,
  normalizeBIM,
  QUALITY_ACCEPTANCE_FORM_TABLE
} from '@/modules/quality-acceptance-form/services/qualityAcceptanceForms'
import {
  normalizeSectionIds,
  resolveSafetyMeasureBoqItemIds
} from '@/modules/quality-acceptance-form/services/safetyMeasureSync'
import {
  getQualityAcceptanceFormsFactory,
  getQualityAcceptanceFormByIdFactory,
  countQualityAcceptanceFormsFactory,
  deleteQualityAcceptanceFormFactory,
  updateQualityAcceptanceFormFactory,
  normalizeQualityAcceptanceFormsSort
} from '@/modules/quality-acceptance-form/repositories/qualityAcceptanceForms'
import {
  canDeleteQualityAcceptanceForm,
  canEditQualityAcceptanceForm,
  canSubmitQualityAcceptanceForm,
  resolveQualityAcceptanceReviewStatus
} from '@/modules/quality-acceptance-form/helpers/formLock'
import { getBlobsFactory } from '@/modules/blobstorage/repositories'
import { authMiddlewareCreator } from '@/modules/shared/middleware'
import { streamReadPermissionsPipelineFactory } from '@/modules/shared/authz'
import { createBusboy } from '@/modules/blobstorage/rest/busboy'
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError
} from '@/modules/shared/errors'
import { adminOverrideEnabled } from '@/modules/shared/helpers/envHelper'
import { ensureError, Roles } from '@speckle/shared'
import cryptoRandomString from 'crypto-random-string'

import {
  getMonthlyMeasurementsFactory,
  countMonthlyMeasurementsFactory,
  getMonthlyMeasurementByIdFactory,
  getMonthlyMeasurementDetailsFactory,
  upsertMonthlyMeasurementDetailsFactory,
  getMonthlyPaymentDetailsFactory,
  upsertMonthlyPaymentDetailsFactory,
  getMonthlyPaymentRequestsFactory,
  upsertMonthlyPaymentRequestsFactory,
  insertMonthlyPaymentRequestEditLogFactory,
  getMonthlyPaymentRequestEditLogsFactory,
  getMonthlyMeasurementItemsFactory,
  updateMonthlyMeasurementItemsBatchFactory,
  deleteMonthlyMeasurementByIdFactory,
  createMonthlyMeasurementFactory,
  updateMonthlyMeasurementFactory,
  insertMonthlyMeasurementItemsFactory,
  deleteMonthlyMeasurementItemsByMeasurementIdFactory,
  getQualityAcceptanceFormsBeforeBaseDateFactory,
  getProjectBoqItemsFactory,
  getQualityAcceptanceFormsByIdsFactory,
  updateQualityAcceptanceApproveStatusByIdsFactory
} from '../repositories/monthlyMeasurements'
import type { MonthlyPaymentRequestEditChange } from '@/modules/core/helpers/types'
import {
  syncSettlementInfoToBudget,
  syncIntermediatePaymentInfoToBudget,
  syncPaymentPoolToBudget,
  getBudgetSyncPreview
} from '../services/budgetSync'

import {
  buildMonthlyMeasurementPreviewFactory,
  createMonthlyMeasurementFromPreviewFactory
} from '../services/monthlyMeasurements'

import { updateApprovalFlowStatusFactory } from '@/modules/flow/services/approvalFlows'
import {
  ApprovalFlowActionType,
  ApprovalFlowInstanceStatus,
  getActiveApprovalFlowByCategoryFactory
} from '@/modules/flow/repositories/approvalFlows'
import { isAssignedApprover } from '@/modules/flow/helpers/approverIdentity'
import {
  approveApprovalInstanceFactory,
  resubmitApprovalBindingFactory,
  returnApprovalInstanceToStartFactory,
  submitApprovalBindingFactory
} from '@/modules/flow/services/approvalBindings'
import { scheduleApprovalFlowTodoSync } from '@/modules/unified-work-sync/services/approvalFlowTodoSync'
import {
  ApprovalFlowSubscriptions,
  publish
} from '@/modules/shared/utils/subscriptions'

// Node ESM 下 `import * as XLSX from 'xlsx'` 拿到的是 CJS 命名空间，
// cjs-module-lexer 探测不到运行时挂载的 `SSF`，必须从 default 上兜底取，
// 否则读取 Excel 数字日期（含日期公式的缓存值）会报
// "Cannot read properties of undefined (reading 'parse_date_code')"。
const XLSXSSF = ((XLSX as unknown as { default?: typeof XLSX }).default || XLSX).SSF

const thirdPartyTokenHeader = 'x-file-conversion-token'
const serviceCreator = 'quality-acceptance-import-service'

const hasServerAdminOverride = (req: Request) =>
  adminOverrideEnabled() && req.context.role === Roles.Server.Admin

const isServerAdminRole = (req: Request) => req.context.role === Roles.Server.Admin

const isStartStepRow = (step: { stepIndex?: number | null; name?: string | null }) =>
  Number(step?.stepIndex) === 0 || String(step?.name || '').trim() === '开始'

const assertRecordCreatorOrAdmin = (params: {
  creatorId: string | null | undefined
  userId: string
  isAdmin: boolean
  message: string
}) => {
  if (params.isAdmin) return
  if (!params.creatorId || params.creatorId !== params.userId) {
    throw new ForbiddenError(params.message)
  }
}

const normalizeApprovalStatus = (status: string | null | undefined) =>
  String(status || 'START')
    .trim()
    .toUpperCase()

const isRegularDeleteAllowedStatus = (status: string | null | undefined) => {
  const normalized = normalizeApprovalStatus(status)
  return ['START', 'RETURNED', 'REJECTED', 'CANCELED', 'CANCELLED'].includes(normalized)
}

const isAdminDeleteAllowedStatus = (status: string | null | undefined) => {
  const normalized = normalizeApprovalStatus(status)
  return (
    isRegularDeleteAllowedStatus(normalized) ||
    normalized === 'PENDING' ||
    normalized === 'IN_REVIEW'
  )
}

const publishApprovalFlowTodoCountUpdated = async () => {
  await publish(ApprovalFlowSubscriptions.ApprovalFlowTodoCountUpdated, {
    approvalFlowTodoCountUpdated: {
      pendingForMeCount: 0
    }
  })
}

const cancelPendingApprovalFlowBeforeDelete = async (params: {
  instanceId?: string | null
  userId: string
}) => {
  if (!params.instanceId) return false

  const instance = await db('approval_flow_instances')
    .where('id', params.instanceId)
    .select('id', 'status')
    .first()
  if (!instance || instance.status !== ApprovalFlowInstanceStatus.Pending) return false

  await updateApprovalFlowStatusFactory({ db })({
    instanceId: params.instanceId,
    userId: params.userId,
    targetStatus: ApprovalFlowInstanceStatus.Canceled,
    comment: '表单已删除，系统自动取消审批流程',
    forceByAdmin: true
  })

  return true
}

const routeParamsSchema = z.object({
  projectId: z.string().trim().min(1)
})

const importItemSchema = z.object({
  rowNumber: z.coerce.number().int().min(1).optional(),
  boqItemId: z.string().trim().max(10).nullable().optional(),
  name: z.string().trim().max(255).optional(),
  code: z.string().trim().max(255).optional(),
  inspectionLotNumber: z.string().trim().min(1).max(255),
  acceptancePart: z.string().trim().min(1).max(1024),
  acceptanceContent: z.string().trim().max(4096).optional(),
  actualStartDate: z.coerce.number().int().nullable().optional(),
  actualFinishDate: z.coerce.number().int(),
  inspector: z.string().trim().max(64).optional(),
  workVolume: z.coerce.number().finite(),
  unit: z.string().trim().max(64).optional(),
  timeZone: z.string().trim().max(128).optional(),
  approveStatus: z.string().trim().max(64).nullable().optional()
})

const importBodySchema = z.object({
  items: z.array(importItemSchema).min(1).max(500)
})

const requireServiceToken: RequestHandler = (req, res, next) => {
  const configuredToken = process.env['FILE_CONVERSION_SERVICE_TOKEN']
  if (!configuredToken) {
    return res
      .status(500)
      .send({ error: 'FILE_CONVERSION_SERVICE_TOKEN is not configured.' })
  }

  const token = req.headers[thirdPartyTokenHeader]
  if (!token || typeof token !== 'string') {
    return res.status(401).send({
      error: `Missing ${thirdPartyTokenHeader} request header.`
    })
  }

  if (token !== configuredToken) {
    return res.status(403).send({ error: 'Invalid service token.' })
  }

  return next()
}

const calculatePaymentRequestAmounts = async (
  projectDb: any,
  measurementId: string
) => {
  const items = await getMonthlyMeasurementItemsFactory({ db: projectDb })(
    measurementId
  )
  const paymentDetails = await getMonthlyPaymentDetailsFactory({ db: projectDb })(
    measurementId
  )
  const extraPayItems = Array.isArray(paymentDetails?.extraPayItems)
    ? paymentDetails.extraPayItems
    : []

  const boqIds = items.map((i: any) => i.boqItemId).filter(Boolean)
  const boqRows =
    boqIds.length > 0
      ? await projectDb('boq_items')
          .whereIn('id', boqIds)
          .select('id', 'reviewPrice', 'price')
      : []
  const boqPriceMap = new Map<string, number>()
  for (const b of boqRows) {
    const rPrice =
      b.reviewPrice !== null &&
      b.reviewPrice !== undefined &&
      b.reviewPrice !== '' &&
      !isNaN(Number(b.reviewPrice))
        ? Number(b.reviewPrice)
        : b.price !== null &&
          b.price !== undefined &&
          b.price !== '' &&
          !isNaN(Number(b.price))
        ? Number(b.price)
        : null
    if (rPrice !== null) {
      boqPriceMap.set(b.id, rPrice)
    }
  }

  let contractorPayAmtSum = 0
  let supervisionPayAmtSum = 0
  let headquartersPayAmtSum = 0
  let investmentPayAmtSum = 0
  let contractPayAmtSum = 0
  let leaderPayAmtSum = 0

  for (const item of items) {
    if (!item.isSummaryRow) {
      const price = boqPriceMap.has(item.boqItemId)
        ? boqPriceMap.get(item.boqItemId)!
        : Number(item.price || 0)
      const contractorQty = Number(item.contractorQty || 0)
      const supervisionQty = Number(item.supervisionQty || 0)
      const headquartersQty = Number(item.headquartersQty || 0)
      const investmentQty = Number(item.investmentQty || 0)

      const contractorAmt = preciseMul(contractorQty, price)
      const supervisionAmt = preciseMul(supervisionQty, price)
      const headquartersAmt = preciseMul(headquartersQty, price)
      const investmentAmt = preciseMul(investmentQty, price)
      const contractAmt = investmentAmt
      const leaderAmt = investmentAmt

      contractorPayAmtSum = preciseAdd(contractorPayAmtSum, contractorAmt)
      supervisionPayAmtSum = preciseAdd(supervisionPayAmtSum, supervisionAmt)
      headquartersPayAmtSum = preciseAdd(headquartersPayAmtSum, headquartersAmt)
      investmentPayAmtSum = preciseAdd(investmentPayAmtSum, investmentAmt)
      contractPayAmtSum = preciseAdd(contractPayAmtSum, contractAmt)
      leaderPayAmtSum = preciseAdd(leaderPayAmtSum, leaderAmt)
    }
  }

  for (const extra of extraPayItems) {
    const contractorAmt = Number(extra.contractorPayAmt || 0)
    const investmentAmt = Number(extra.investmentPayAmt || 0)
    const contractAmt = Number(extra.contractPayAmt || 0)
    const leaderAmt = Number(extra.leaderPayAmt || 0)

    contractorPayAmtSum = preciseAdd(contractorPayAmtSum, contractorAmt)
    investmentPayAmtSum = preciseAdd(investmentPayAmtSum, investmentAmt)
    contractPayAmtSum = preciseAdd(contractPayAmtSum, contractAmt)
    leaderPayAmtSum = preciseAdd(leaderPayAmtSum, leaderAmt)
  }

  const round2 = (num: number) => Math.round(num * 100) / 100

  return {
    contractorPayAmt: round2(contractorPayAmtSum),
    supervisionPayAmt: round2(supervisionPayAmtSum),
    headquartersPayAmt: round2(headquartersPayAmtSum),
    investmentPayAmt: round2(investmentPayAmtSum),
    contractPayAmt: round2(contractPayAmtSum),
    leaderPayAmt: round2(leaderPayAmtSum)
  }
}

type PaymentRequestAmountRole =
  | 'contractor'
  | 'supervision'
  | 'headquarters'
  | 'investment'
  | 'contract'
  | 'leader'

const ALL_PAYMENT_REQUEST_ROLES: PaymentRequestAmountRole[] = [
  'contractor',
  'supervision',
  'headquarters',
  'investment',
  'contract',
  'leader'
]

/**
 * 当月度验工明细或附加支付项变更时，清空对应角色的持久化申请支付金额快照，
 * 使 GET /payment-requests 回退使用实时汇总计算值（保留意见、日期、审批人及附件）。
 */
const clearStalePaymentRequestAmounts = async (
  dbClient: any,
  measurementId: string,
  roles: PaymentRequestAmountRole[]
) => {
  const uniqueRoles = Array.from(new Set(roles))
  if (!uniqueRoles.length) return

  const updatePayload: Record<string, any> = {
    updatedAt: new Date()
  }
  for (const role of uniqueRoles) {
    updatePayload[`${role}PayAmt`] = null
  }

  await dbClient('monthly_payment_requests')
    .where({ measurementId })
    .update(updatePayload)
}

/**
 * 同步中间支付单「本期应支付进度款 (万元)」，使其与本期实际支付款（leaderPayAmt，含附加支付项）一致并保留角分（6 位小数）。
 */
const syncInterimPayProgress = async (
  dbClient: any,
  measurementId: string
): Promise<number> => {
  const calculatedAmts = await calculatePaymentRequestAmounts(dbClient, measurementId)
  const nextInterimPayProgress = yuanToWan(calculatedAmts.leaderPayAmt)

  await dbClient('monthly_payment_details').where({ measurementId }).update({
    interimPayProgress: nextInterimPayProgress,
    updatedAt: new Date()
  })

  return nextInterimPayProgress
}

const getLeaderPayAmtSum = async (
  projectDb: any,
  measurementId: string
): Promise<number> => {
  const items = await getMonthlyMeasurementItemsFactory({ db: projectDb })(
    measurementId
  )
  const paymentDetails = await getMonthlyPaymentDetailsFactory({ db: projectDb })(
    measurementId
  )
  const extraPayItems = Array.isArray(paymentDetails?.extraPayItems)
    ? paymentDetails.extraPayItems
    : []

  const boqIds = items.map((i: any) => i.boqItemId).filter(Boolean)
  const boqRows =
    boqIds.length > 0
      ? await projectDb('boq_items')
          .whereIn('id', boqIds)
          .select('id', 'reviewPrice', 'price')
      : []
  const boqPriceMap = new Map<string, number>()
  for (const b of boqRows) {
    const rPrice =
      b.reviewPrice !== null &&
      b.reviewPrice !== undefined &&
      b.reviewPrice !== '' &&
      !isNaN(Number(b.reviewPrice))
        ? Number(b.reviewPrice)
        : b.price !== null &&
          b.price !== undefined &&
          b.price !== '' &&
          !isNaN(Number(b.price))
        ? Number(b.price)
        : null
    if (rPrice !== null) {
      boqPriceMap.set(b.id, rPrice)
    }
  }

  let sum = 0
  for (const item of items) {
    if (!item.isSummaryRow) {
      const price = boqPriceMap.has(item.boqItemId)
        ? boqPriceMap.get(item.boqItemId)!
        : Number(item.price || 0)
      const investmentQty = Number(item.investmentQty || 0)
      const amt = preciseMul(investmentQty, price)
      sum = preciseAdd(sum, amt)
    }
  }

  for (const extra of extraPayItems) {
    const leaderAmt = Number(extra.leaderPayAmt || 0)
    sum = preciseAdd(sum, leaderAmt)
  }

  return sum
}

/**
 * 计算费用支付申请单（Tab 3）上的「合同金额」与「上期末累计付款」。
 *
 * ⚠️ 中间支付单里存的是**万元**，这两个字段对外是**元**，
 * 换算与累加必须走 wanToYuan / preciseAdd：
 * 直接写 `x * 10000` 会产生 230284474.99999999 之类的浮点尾差
 * （例如 23028.4475 * 10000 === 230284474.99999997），
 * 该值会直接渲染进前端的 input[type=number]，用户可见。
 */
const calculateContractAndCumulativePayment = async (
  projectDb: any,
  projectId: string,
  measurementId: string
): Promise<{ contractAmount: number; lastCumulativePayment: number }> => {
  const measurement = await getMonthlyMeasurementByIdFactory({ db: projectDb })(
    measurementId
  )
  if (!measurement) {
    return { contractAmount: 0, lastCumulativePayment: 0 }
  }

  const items = await getMonthlyMeasurementItemsFactory({ db: projectDb })(
    measurementId
  )
  const boqItems = await projectDb('boq_items')
    .where('projectId', projectId)
    .select(
      'id',
      'amount',
      'price',
      'reviewPrice',
      'reviewQuantity',
      'changeQuantity',
      'reviewAmount'
    )

  const toNum = (val: unknown): number | null => {
    if (val === null || val === undefined || val === '') return null
    const n = Number(val)
    return Number.isNaN(n) ? null : n
  }

  const boqContractAmountMap = new Map<string, number>()
  for (const boq of boqItems) {
    const boqAmt = toNum(boq.amount)
    if (boqAmt !== null) {
      boqContractAmountMap.set(boq.id, boqAmt)
    }
  }

  let contractAmount = 0
  for (const item of items) {
    if (!item.isSummaryRow) {
      const price = Number(item.price || 0)
      const boqAmt = boqContractAmountMap.get(item.boqItemId)
      if (boqAmt !== undefined && boqAmt !== null) {
        contractAmount = preciseAdd(contractAmount, boqAmt)
      } else {
        contractAmount = preciseAdd(
          contractAmount,
          Number(item.pendingTotalQty || 0) * price
        )
      }
    }
  }
  contractAmount = Math.round(contractAmount * 100) / 100

  // 历史已付款：所有历史已审批通过的月度支付单的进度款之和（万元折合元）
  const approvedPayments: Array<{ interimPayProgress: number | string | null }> =
    await projectDb('monthly_payment_details')
      .join(
        'monthly_measurements',
        'monthly_payment_details.measurementId',
        'monthly_measurements.id'
      )
      .where('monthly_measurements.project_id', projectId)
      .andWhere('monthly_measurements.approveStatus', 'APPROVED')
      .andWhere('monthly_measurements.id', '!=', measurementId)
      .select('monthly_payment_details.interimPayProgress')

  const lastCumulativePayment = approvedPayments.reduce(
    (sum, p) => preciseAdd(sum, wanToYuan(p.interimPayProgress || 0)),
    0
  )

  return { contractAmount, lastCumulativePayment }
}

const getEffectiveExtraPayAmt = (item: {
  leaderPayAmt?: number | null
  contractPayAmt?: number | null
  investmentPayAmt?: number | null
  contractorPayAmt?: number | null
}) => {
  const candidates = [
    Number(item.leaderPayAmt || 0),
    Number(item.contractPayAmt || 0),
    Number(item.investmentPayAmt || 0),
    Number(item.contractorPayAmt || 0)
  ]
  const firstNonZero = candidates.find((value) => value !== 0)
  return firstNonZero ?? 0
}

export const qualityAcceptanceRouterFactory = (): Router => {
  const app = Router()
  const getStream = getStreamFactory({ db })

  // 1. 第三方导入接口 (服务间通信鉴权)
  app.post(
    '/api/v1/internal/projects/:projectId/quality-acceptance/forms/import',
    requireServiceToken,
    validateRequest({
      params: routeParamsSchema,
      body: importBodySchema
    }),
    async (req, res) => {
      const { projectId } = req.params
      const project = await getStream({ streamId: projectId })
      if (!project) {
        return res.status(404).send({ error: 'Project not found.' })
      }

      const projectDb = await getProjectDbClient({ projectId })
      const result = await importQualityAcceptanceFormsFactory({
        db,
        projectDb
      })({
        projectId,
        creator: serviceCreator,
        items: req.body.items.map((item, index) => ({
          ...item,
          rowNumber: item.rowNumber ?? index + 1
        }))
      })

      if (result.createdCount > 0) {
        await recalculateProjectCostSummaryFactory({ db: projectDb })({
          projectId
        })
      }

      return res.status(200).send({
        projectId,
        createdCount: result.createdCount,
        failedCount: result.failedCount,
        createdItems: result.createdItems,
        failedRows: result.failedRows
      })
    }
  )

  const normalizeQualityAcceptanceOptionalString = (value: unknown): string | null => {
    if (typeof value !== 'string') return null
    const trimmed = value.trim()
    return trimmed.length ? trimmed : null
  }

  const normalizeQualityAcceptanceOptionalDateValue = (
    value: unknown
  ): string | null => {
    if (value === null || value === undefined || value === '') return null
    if (typeof value === 'number') {
      return Number.isFinite(value) ? String(value) : null
    }
    if (typeof value === 'string') {
      const trimmed = value.trim()
      return trimmed.length ? trimmed : null
    }
    return null
  }

  const handleQualityAcceptanceRouteError = (
    req: Request,
    res: Response,
    err: unknown,
    logLabel: string
  ) => {
    if (err instanceof UnauthorizedError) {
      return res.status(401).json({ error: err.message })
    }
    if (err instanceof ForbiddenError) {
      return res.status(403).json({ error: err.message })
    }
    if (err instanceof NotFoundError) {
      return res.status(404).json({ error: err.message })
    }
    if (err instanceof BadRequestError) {
      return res.status(400).json({ error: err.message })
    }
    req.log.error(ensureError(err), logLabel)
    return res.status(400).json({ error: getErrorMessage(err) })
  }

  const loadQualityAcceptanceApprovalState = async (
    formId: string,
    formReviewStatus?: string | null
  ) => {
    const binding = await db('approval_flow_bindings')
      .where('subjectKey', `${QUALITY_ACCEPTANCE_FORM_TABLE}:${formId}`)
      .first()
    return {
      binding: binding || null,
      reviewStatus: resolveQualityAcceptanceReviewStatus({
        bindingStatus: binding?.status || null,
        reviewStatus: formReviewStatus
      }),
      lastSubmittedBy: binding?.lastSubmittedBy ? String(binding.lastSubmittedBy) : null
    }
  }

  const validateQualityAcceptanceSubmitFields = (data: {
    boqItemId?: unknown
    inspectionLotNumber?: unknown
    acceptancePart?: unknown
    actualFinishDate?: unknown
    workVolume?: unknown
    unit?: unknown
  }) => {
    const missing: string[] = []
    if (!normalizeQualityAcceptanceOptionalString(data.boqItemId)) {
      missing.push('清单项')
    }
    if (!normalizeQualityAcceptanceOptionalString(data.inspectionLotNumber)) {
      missing.push('检验批编号')
    }
    if (!normalizeQualityAcceptanceOptionalString(data.acceptancePart)) {
      missing.push('区域部位')
    }
    if (!normalizeQualityAcceptanceOptionalDateValue(data.actualFinishDate)) {
      missing.push('验收日期')
    }
    const rawVolume = data.workVolume
    const numericVolume =
      rawVolume === null || rawVolume === undefined || String(rawVolume).trim() === ''
        ? NaN
        : Number(rawVolume)
    if (!Number.isFinite(numericVolume)) {
      missing.push('工程量')
    }
    if (!normalizeQualityAcceptanceOptionalString(data.unit)) {
      missing.push('单位')
    }
    if (missing.length > 0) {
      throw new BadRequestError(`提交审核前请填写必填项：${missing.join('、')}`)
    }
  }

  const QUALITY_ACCEPTANCE_EDITABLE_FIELDS = [
    'name',
    'boqItemId',
    'code',
    'inspectionLotNumber',
    'acceptancePart',
    'acceptanceContent',
    'actualStartDate',
    'actualFinishDate',
    'inspector',
    'attachments',
    'processAttachments',
    'workVolume',
    'unit',
    'BIM',
    'BIMelement',
    'timeZone'
  ] as const

  const buildQualityAcceptanceUpdatePayload = async (params: {
    body: Record<string, unknown>
    projectId: string
    projectDb: Knex
  }) => {
    const { body, projectId, projectDb } = params
    const payload: Record<string, any> = {}

    if (body.name !== undefined) {
      payload.name = normalizeQualityAcceptanceOptionalString(body.name)
    }
    if (body.boqItemId !== undefined) {
      const nextBoqItemId = normalizeQualityAcceptanceOptionalString(body.boqItemId)
      if (nextBoqItemId) {
        const boqItem = await getBoqItemFactory({ db: projectDb })({
          projectId,
          id: nextBoqItemId
        })
        if (!boqItem) {
          throw new BadRequestError(
            `清单项（${nextBoqItemId}）在当前项目中不存在，请刷新页面后重试`
          )
        }
      }
      payload.boqItemId = nextBoqItemId
    }
    if (body.code !== undefined) {
      payload.code = normalizeQualityAcceptanceOptionalString(body.code)
    }
    if (body.inspectionLotNumber !== undefined) {
      payload.inspectionLotNumber = normalizeQualityAcceptanceOptionalString(
        body.inspectionLotNumber
      )
    }
    if (body.acceptancePart !== undefined) {
      payload.acceptancePart = normalizeQualityAcceptanceOptionalString(
        body.acceptancePart
      )
    }
    if (body.acceptanceContent !== undefined) {
      payload.acceptanceContent = normalizeQualityAcceptanceOptionalString(
        body.acceptanceContent
      )
    }
    if (body.actualStartDate !== undefined) {
      payload.actualStartDate = normalizeQualityAcceptanceOptionalDateValue(
        body.actualStartDate
      )
    }
    if (body.actualFinishDate !== undefined) {
      payload.actualFinishDate = normalizeQualityAcceptanceOptionalDateValue(
        body.actualFinishDate
      )
    }
    if (body.inspector !== undefined) {
      payload.inspector = normalizeQualityAcceptanceOptionalString(body.inspector)
    }
    if (body.attachments !== undefined) {
      payload.attachments = normalizeAttachments(
        body.attachments as string[] | null | undefined
      )
    }
    if (body.processAttachments !== undefined) {
      payload.processAttachments = normalizeAttachments(
        body.processAttachments as string[] | null | undefined
      )
    }
    if (body.workVolume !== undefined) {
      if (
        body.workVolume === null ||
        body.workVolume === '' ||
        body.workVolume === undefined
      ) {
        payload.workVolume = null
      } else {
        const parsed = Number(body.workVolume)
        if (!Number.isFinite(parsed)) {
          throw new BadRequestError('工程量必须是有效数字')
        }
        payload.workVolume = parsed
      }
    }
    if (body.unit !== undefined) {
      payload.unit = normalizeQualityAcceptanceOptionalString(body.unit)
    }
    if (body.BIM !== undefined || body.BIMelement !== undefined) {
      payload.BIM = normalizeBIM(
        (body.BIM as any) ?? null,
        (body.BIMelement as string[] | null | undefined) ?? null
      )
    }
    if (body.timeZone !== undefined) {
      payload.timeZone = normalizeQualityAcceptanceOptionalString(body.timeZone)
    }

    return payload
  }

  const enrichQualityAcceptanceFormsWithApproval = async (params: {
    forms: any[]
    projectId: string
    projectDb: Knex
    userId: string
    isAdmin: boolean
    includeHistory?: boolean
  }) => {
    const {
      forms,
      projectId,
      projectDb,
      userId,
      isAdmin,
      includeHistory = false
    } = params
    if (!forms.length) return []

    const formIds = forms.map((item) => String(item.id))
    const subjectKeys = formIds.map((id) => `${QUALITY_ACCEPTANCE_FORM_TABLE}:${id}`)

    const bindings = await db('approval_flow_bindings').whereIn(
      'subjectKey',
      subjectKeys
    )
    const bindingByFormId = new Map<string, any>()
    const bindingIds: string[] = []
    for (const b of bindings) {
      const sid = String(b.subjectId || '').trim()
      if (sid) bindingByFormId.set(sid, b)
      if (b.id) bindingIds.push(String(b.id))
    }

    const fallbackInstanceIds = new Set<string>()
    for (const item of forms) {
      const b = bindingByFormId.get(String(item.id))
      const fid = b?.currentInstanceId || item.flowInstanceId
      if (fid) fallbackInstanceIds.add(String(fid))
    }

    let instances: any[] = []
    if (includeHistory) {
      if (bindingIds.length > 0 || fallbackInstanceIds.size > 0) {
        instances = await db('approval_flow_instances')
          .where((qb) => {
            if (bindingIds.length > 0) {
              qb.whereIn('bindingId', bindingIds)
            }
            if (fallbackInstanceIds.size > 0) {
              qb.orWhereIn('id', Array.from(fallbackInstanceIds))
            }
          })
          .orderBy('roundNo', 'asc')
          .orderBy('createdAt', 'asc')
      }
    } else if (fallbackInstanceIds.size > 0) {
      instances = await db('approval_flow_instances').whereIn(
        'id',
        Array.from(fallbackInstanceIds)
      )
    }

    const instanceById = new Map<string, any>()
    const instancesByBindingId = new Map<string, any[]>()
    for (const inst of instances) {
      const iid = String(inst.id)
      instanceById.set(iid, inst)
      if (inst.bindingId) {
        const bid = String(inst.bindingId)
        const list = instancesByBindingId.get(bid) || []
        list.push(inst)
        instancesByBindingId.set(bid, list)
      }
    }

    const allInstanceIds = instances.map((inst) => String(inst.id))
    const [stepsRows, actionsRows] =
      allInstanceIds.length > 0
        ? await Promise.all([
            db('approval_flow_instance_steps')
              .whereIn('instanceId', allInstanceIds)
              .orderBy('stepIndex', 'asc'),
            db('approval_flow_actions')
              .whereIn('instanceId', allInstanceIds)
              .orderBy('createdAt', 'asc')
              .orderBy('id', 'asc')
          ])
        : [[], []]

    const stepsByInstanceId = new Map<string, any[]>()
    const stepNameById = new Map<string, string>()
    for (const step of stepsRows) {
      const iid = String(step.instanceId)
      const list = stepsByInstanceId.get(iid) || []
      list.push(step)
      stepsByInstanceId.set(iid, list)
      if (step.id) stepNameById.set(String(step.id), String(step.name || ''))
    }

    const actionsByInstanceId = new Map<string, any[]>()
    for (const act of actionsRows) {
      const iid = String(act.instanceId)
      const list = actionsByInstanceId.get(iid) || []
      list.push(act)
      actionsByInstanceId.set(iid, list)
    }

    const userIdSet = new Set<string>()
    if (userId) userIdSet.add(userId)
    for (const item of forms) {
      if (item.inspector) userIdSet.add(String(item.inspector))
      if (item.creator) userIdSet.add(String(item.creator))
    }
    for (const b of bindings) {
      if (b.lastSubmittedBy) userIdSet.add(String(b.lastSubmittedBy))
    }
    for (const inst of instances) {
      if (inst.createdBy && inst.createdBy !== 'system') {
        userIdSet.add(String(inst.createdBy))
      }
    }
    for (const step of stepsRows) {
      if (Array.isArray(step.approverIds)) {
        step.approverIds.forEach((uid: string) => {
          if (uid) userIdSet.add(String(uid))
        })
      }
      if (Array.isArray(step.approvedByIds)) {
        step.approvedByIds.forEach((uid: string) => {
          if (uid) userIdSet.add(String(uid))
        })
      }
    }
    for (const act of actionsRows) {
      if (act.actorId && act.actorId !== 'system') {
        userIdSet.add(String(act.actorId))
      }
    }

    const userIds = Array.from(userIdSet)
    const users =
      userIds.length > 0
        ? await db('users').whereIn('id', userIds).select('id', 'name', 'email')
        : []
    const userMap = new Map<string, { id: string; name: string; email: string | null }>(
      users.map((u: any) => [
        String(u.id),
        {
          id: String(u.id),
          name: String(u.name || u.id),
          email: u.email ? String(u.email).trim().toLowerCase() : null
        }
      ])
    )

    const allBlobIds = Array.from(
      new Set(
        forms
          .flatMap((item: any) => [
            ...(item.attachments || []),
            ...(item.processAttachments || [])
          ])
          .filter(Boolean)
      )
    )
    const blobs =
      allBlobIds.length > 0
        ? await getBlobsFactory({ db: projectDb })({
            blobIds: allBlobIds,
            streamId: projectId
          })
        : []
    const blobMap = new Map<string, any>(blobs.map((b: any) => [b.id, b]))
    const mapBlobIds = (blobIds: string[] | null | undefined) =>
      (blobIds || []).map((bid: string) => blobMap.get(bid)).filter(Boolean)

    const currentUserProfile = userMap.get(userId)

    return forms.map((item: any) => {
      const formId = String(item.id)
      const binding = bindingByFormId.get(formId) || null
      const reviewStatus = resolveQualityAcceptanceReviewStatus({
        bindingStatus: binding?.status || null,
        reviewStatus: item.reviewStatus
      })
      const flowInstanceId = binding?.currentInstanceId || item.flowInstanceId || null
      const bindingId = binding?.id ? String(binding.id) : null
      const creatorId = item.creator ? String(item.creator) : null
      const lastSubmittedBy = binding?.lastSubmittedBy
        ? String(binding.lastSubmittedBy)
        : null

      const currentInstance = flowInstanceId
        ? instanceById.get(String(flowInstanceId)) || null
        : null
      const currentStepsRaw = flowInstanceId
        ? stepsByInstanceId.get(String(flowInstanceId)) || []
        : []
      const pendingStep =
        currentStepsRaw.find((step: any) => step.status === 'PENDING') || null

      let currentStepName: string | null = null
      if (reviewStatus === 'PENDING') {
        currentStepName = pendingStep?.name ? String(pendingStep.name) : null
      } else if (reviewStatus === 'RETURNED') {
        currentStepName = '开始节点（已回退）'
      }

      let currentHandlers: Array<{ id: string; name: string }> = []
      if (reviewStatus === 'PENDING' && pendingStep) {
        const approvedSet = new Set(
          Array.isArray(pendingStep.approvedByIds)
            ? pendingStep.approvedByIds.map(String)
            : []
        )
        const remainingIds = (
          Array.isArray(pendingStep.approverIds) ? pendingStep.approverIds : []
        )
          .map(String)
          .filter((uid: string) => Boolean(uid) && !approvedSet.has(uid))
        currentHandlers = remainingIds.map((uid: string) => ({
          id: uid,
          name: userMap.get(uid)?.name || uid
        }))
      } else if (reviewStatus === 'RETURNED') {
        const handlerId = currentInstance?.createdBy || creatorId
        if (handlerId) {
          const hid = String(handlerId)
          currentHandlers = [{ id: hid, name: userMap.get(hid)?.name || hid }]
        }
      }
      const currentHandlerNames = currentHandlers.map((h) => h.name)

      const formInstances =
        includeHistory && bindingId
          ? instancesByBindingId.get(bindingId) ||
            (currentInstance ? [currentInstance] : [])
          : currentInstance
          ? [currentInstance]
          : []
      const formInstanceList =
        currentInstance &&
        !formInstances.some((inst) => String(inst.id) === String(currentInstance.id))
          ? [...formInstances, currentInstance]
          : formInstances

      const formActionsRaw = formInstanceList
        .flatMap((inst) => actionsByInstanceId.get(String(inst.id)) || [])
        .sort((a, b) => {
          const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0
          const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0
          if (ta !== tb) return ta - tb
          return String(a.id).localeCompare(String(b.id))
        })

      let lastReturnComment: string | null = null
      for (let i = formActionsRaw.length - 1; i >= 0; i--) {
        const act = formActionsRaw[i]
        if (
          act.action === ApprovalFlowActionType.ReturnedToStart ||
          act.action === ApprovalFlowActionType.Rejected
        ) {
          lastReturnComment = act.comment ? String(act.comment) : null
          break
        }
      }

      const canEdit = canEditQualityAcceptanceForm({
        reviewStatus,
        creatorId,
        lastSubmittedBy,
        occupiedMeasurementId: item.occupiedMeasurementId,
        userId,
        isAdmin
      })
      const canManageAttachments = canEdit
      const canSubmit = canSubmitQualityAcceptanceForm({
        reviewStatus,
        creatorId,
        lastSubmittedBy,
        userId,
        isAdmin
      })
      const canApprove =
        reviewStatus === 'PENDING' &&
        Boolean(pendingStep) &&
        (isAdmin ||
          isAssignedApprover(
            (Array.isArray(pendingStep.approverIds) ? pendingStep.approverIds : []).map(
              String
            ),
            userId,
            currentUserProfile?.email || null,
            currentUserProfile?.name || null
          ))
      const canDelete = canDeleteQualityAcceptanceForm({
        reviewStatus,
        creatorId,
        lastSubmittedBy,
        occupiedMeasurementId: item.occupiedMeasurementId,
        approveStatus: item.approveStatus,
        userId,
        isAdmin
      })

      const inspectorUser = item.inspector ? userMap.get(String(item.inspector)) : null
      const creatorUser = item.creator ? userMap.get(String(item.creator)) : null

      const base = {
        ...item,
        projectId: item.project_id,
        inspector: inspectorUser
          ? { id: inspectorUser.id, name: inspectorUser.name }
          : null,
        creator: creatorUser ? { id: creatorUser.id, name: creatorUser.name } : null,
        creatorId,
        attachments: mapBlobIds(item.attachments),
        processAttachments: mapBlobIds(item.processAttachments),
        BIM: normalizeBIM(item.BIM, item.BIMelement),
        reviewStatus,
        flowInstanceId,
        bindingId,
        currentStepName,
        currentHandlers,
        currentHandlerNames,
        lastReturnComment,
        canEdit,
        canManageAttachments,
        canSubmit,
        canApprove,
        canDelete,
        isAdmin
      }

      if (!includeHistory) {
        return base
      }

      const mapSimpleUser = (uid: string) => {
        const u = userMap.get(uid)
        return { id: uid, name: u?.name || uid }
      }

      const steps = currentStepsRaw.map((step: any) => {
        const approverIds = Array.isArray(step.approverIds)
          ? step.approverIds.map(String)
          : []
        const approvedByIds = Array.isArray(step.approvedByIds)
          ? step.approvedByIds.map(String)
          : []
        const approvers = approverIds.map(mapSimpleUser)
        const approvedBy = approvedByIds.map(mapSimpleUser)
        return {
          id: String(step.id),
          instanceId: String(step.instanceId),
          stepIndex: Number(step.stepIndex ?? 0),
          name: String(step.name || ''),
          status: String(step.status || 'WAITING'),
          approverIds,
          approvers,
          approverNames: approvers.map((u: { id: string; name: string }) => u.name),
          approvedByIds,
          approvedBy,
          approvedByNames: approvedBy.map((u: { id: string; name: string }) => u.name),
          requiredApprovals: Number(step.requiredApprovals ?? 1),
          startedAt: step.startedAt ? new Date(step.startedAt).toISOString() : null,
          dueAt: step.dueAt ? new Date(step.dueAt).toISOString() : null,
          completedAt: step.completedAt
            ? new Date(step.completedAt).toISOString()
            : null
        }
      })

      const actions = formActionsRaw.map((act: any) => {
        const actorId = act.actorId ? String(act.actorId) : ''
        const actor = actorId && actorId !== 'system' ? userMap.get(actorId) : null
        const stepId = act.stepId ? String(act.stepId) : null
        const inst = instanceById.get(String(act.instanceId))
        return {
          id: String(act.id),
          instanceId: String(act.instanceId),
          roundNo: inst?.roundNo ?? null,
          stepId,
          stepName: stepId ? stepNameById.get(stepId) || null : null,
          action: String(act.action || ''),
          actorId,
          actorName: actor ? actor.name : actorId || '系统',
          actor: actor ? { id: actor.id, name: actor.name } : null,
          fromStatus: act.fromStatus ? String(act.fromStatus) : null,
          toStatus: act.toStatus ? String(act.toStatus) : null,
          comment: act.comment ? String(act.comment) : null,
          metadata: act.metadata || null,
          createdAt: act.createdAt ? new Date(act.createdAt).toISOString() : ''
        }
      })

      return {
        ...base,
        steps,
        actions
      }
    })
  }

  const submitQualityAcceptanceFormWorkflow = async (params: {
    form: any
    projectId: string
    projectDb: Knex
    userId: string
    isAdmin: boolean
    comment?: string | null
  }) => {
    const { form, projectId, projectDb, userId, isAdmin } = params
    validateQualityAcceptanceSubmitFields(form)

    const { binding, reviewStatus } = await loadQualityAcceptanceApprovalState(
      form.id,
      form.reviewStatus
    )
    const formTitle =
      normalizeQualityAcceptanceOptionalString(form.name) ||
      normalizeQualityAcceptanceOptionalString(form.acceptancePart) ||
      normalizeQualityAcceptanceOptionalString(form.inspectionLotNumber) ||
      '质量验收单'

    const formData = {
      formTable: QUALITY_ACCEPTANCE_FORM_TABLE,
      formId: form.id,
      projectId,
      title: formTitle
    }

    let bindingResult
    if (reviewStatus === 'RETURNED' && binding) {
      type ResubmitParams = Parameters<
        ReturnType<typeof resubmitApprovalBindingFactory>
      >[0] & { forceByAdmin?: boolean }
      bindingResult = await resubmitApprovalBindingFactory({ db })({
        bindingId: binding.id,
        formData,
        comment: params.comment || '重新送审',
        actorUserId: userId,
        forceByAdmin: isAdmin
      } as ResubmitParams)
    } else {
      const activeDef = await getActiveApprovalFlowByCategoryFactory({ db })({
        projectId,
        category: 'QUALITY_ACCEPTANCE'
      })
      if (!activeDef) {
        throw new BadRequestError(
          '未找到启用的质量验收审批流程，请先前往「项目设置 -> 审批流程 -> 质量验收」创建并启用。'
        )
      }
      bindingResult = await submitApprovalBindingFactory({ db })({
        projectId,
        subjectType: 'FORM_RECORD',
        subjectId: form.id,
        subjectTable: QUALITY_ACCEPTANCE_FORM_TABLE,
        definitionId: activeDef.id,
        formData,
        comment: params.comment || '送审',
        actorUserId: userId
      })
    }

    await updateQualityAcceptanceFormFactory({ db: projectDb })(form.id, {
      reviewStatus: 'PENDING',
      flowInstanceId: bindingResult.currentInstanceId
    })
    await publishApprovalFlowTodoCountUpdated()

    return bindingResult.currentInstanceId
  }

  // 1.1 查询质量验收单列表接口 (REST API, 避开 GraphQL 缓存)
  app.get(
    '/api/v1/projects/:projectId/quality-acceptance/forms',
    authMiddlewareCreator(streamReadPermissionsPipelineFactory({ getStream })),
    async (req: Request, res: Response) => {
      const userId = req.context.userId
      if (!userId) {
        throw new UnauthorizedError('User not authenticated.')
      }

      const { projectId } = req.params
      const search = req.query.search ? String(req.query.search).trim() : null
      const cursor = req.query.cursor ? String(req.query.cursor).trim() : null
      const limit = req.query.limit ? Number(req.query.limit) : 25
      const approveStatus = req.query.approveStatus
        ? String(req.query.approveStatus).trim()
        : null
      const reviewStatus = req.query.reviewStatus
        ? String(req.query.reviewStatus).trim()
        : null
      const { sortBy, sortOrder } = normalizeQualityAcceptanceFormsSort({
        sortBy: req.query.sortBy ? String(req.query.sortBy).trim() : null,
        sortOrder: req.query.sortOrder ? String(req.query.sortOrder).trim() : null
      })

      const projectDb = await getProjectDbClient({ projectId })

      const [formsData, totalCount] = await Promise.all([
        getQualityAcceptanceFormsFactory({ db: projectDb })({
          projectId,
          search,
          cursor,
          limit,
          sortBy,
          sortOrder,
          approveStatus,
          reviewStatus
        }),
        countQualityAcceptanceFormsFactory({ db: projectDb })({
          projectId,
          search,
          approveStatus,
          reviewStatus
        })
      ])

      const payloadItems = await enrichQualityAcceptanceFormsWithApproval({
        forms: formsData.items,
        projectId,
        projectDb,
        userId,
        isAdmin: isServerAdminRole(req),
        includeHistory: false
      })

      return res.status(200).json({
        totalCount,
        cursor: formsData.cursor,
        items: payloadItems
      })
    }
  )

  // 2. 导出 Excel 接口 (普通用户 Session 鉴权)
  app.get(
    '/api/v1/projects/:projectId/quality-acceptance/forms/export-excel',
    authMiddlewareCreator(
      streamReadPermissionsPipelineFactory({
        getStream
      })
    ),
    async (req: Request, res: Response) => {
      const { projectId } = req.params
      const userId = req.context.userId
      if (!userId) {
        throw new UnauthorizedError('User not authenticated.')
      }

      try {
        const project = await getStream({ streamId: projectId })
        if (!project) {
          return res.status(404).json({ error: 'Project not found.' })
        }

        const projectDb = await getProjectDbClient({ projectId })
        const isTemplate = req.query.template === 'true'

        const headers = [
          '验收单ID',
          '验收单名称',
          '编码',
          '清单项编码',
          '清单项名称',
          '检验批编号',
          '区域部位',
          '检验批内容',
          '验收日期',
          '工程量',
          '单位',
          '月度验工',
          '关联构件ID',
          '审核状态'
        ]

        let rows: any[] = []

        if (!isTemplate) {
          const q = projectDb('quality_acceptance_forms')
            .where('project_id', projectId)
            .orderBy('updatedAt', 'desc')

          const approveStatus = req.query.approveStatus as string | undefined
          if (approveStatus) {
            if (approveStatus === '__NULL__') {
              q.andWhere(function () {
                this.whereNull('approveStatus').orWhere('approveStatus', '')
              })
            } else {
              q.andWhere('approveStatus', approveStatus)
            }
          }

          const reviewStatusRaw = req.query.reviewStatus
            ? String(req.query.reviewStatus).trim().toUpperCase()
            : ''
          if (reviewStatusRaw) {
            q.andWhere('reviewStatus', reviewStatusRaw)
          }

          const search = req.query.search as string | undefined
          if (search && search.trim()) {
            const searchPattern = `%${search.trim()}%`
            q.andWhere(function () {
              this.whereILike('name', searchPattern)
                .orWhereILike('code', searchPattern)
                .orWhereILike('inspectionLotNumber', searchPattern)
                .orWhereILike('acceptancePart', searchPattern)
                .orWhereILike('acceptanceContent', searchPattern)
            })
          }

          const [items, allBoqItems] = await Promise.all([
            q,
            getProjectBoqItemsFactory({ db: projectDb })({ projectId })
          ])
          const boqItemById = new Map(
            allBoqItems
              .filter((item) => item.type === 'ITEM')
              .map((item) => [item.id, item])
          )

          rows = items.map((item) => {
            const id = item.id
            const name = item.name || ''
            const code = item.code || ''
            const boqItem = item.boqItemId ? boqItemById.get(item.boqItemId) : undefined
            const inspectionLotNumber = item.inspectionLotNumber || ''
            const acceptancePart = item.acceptancePart || ''
            const acceptanceContent = item.acceptanceContent || ''
            const actualFinishDate = formatExportDate(item.actualFinishDate)
            const workVolumeVal =
              item.workVolume === null || item.workVolume === undefined
                ? ''
                : Number.parseFloat(item.workVolume)
            const unit = item.unit || ''
            const approveStatusVal = getStatusText(item.approveStatus)
            const bimIdsStr = getBimIdsString(item.BIM)
            const reviewStatusVal = getReviewStatusText(item.reviewStatus)

            return [
              id,
              name,
              code,
              boqItem?.code || '',
              boqItem?.name || '',
              inspectionLotNumber,
              acceptancePart,
              acceptanceContent,
              actualFinishDate,
              Number.isNaN(workVolumeVal) ? '' : workVolumeVal,
              unit,
              approveStatusVal,
              bimIdsStr,
              reviewStatusVal
            ]
          })
        }

        const worksheet = XLSX.utils.aoa_to_sheet([headers, ...rows])
        const workbook = XLSX.utils.book_new()
        XLSX.utils.book_append_sheet(workbook, worksheet, '质量验收')

        const fileContent = XLSX.write(workbook, { bookType: 'xlsx', type: 'buffer' })
        const safeProjectName = project.name.replace(/[\\/:*?"<>|]/g, '_')
        const encodedFileName = encodeURIComponent(`${safeProjectName}-质量验收.xlsx`)

        res.setHeader(
          'Content-Type',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        )
        res.setHeader(
          'Content-Disposition',
          `attachment; filename*=UTF-8''${encodedFileName}`
        )
        return res.send(fileContent)
      } catch (e) {
        req.log.error(ensureError(e), 'Quality acceptance export error')
        return res.status(500).json({ error: getErrorMessage(e) })
      }
    }
  )

  // 3. 导入 Excel 接口 (普通用户 Session 鉴权)
  app.post(
    '/api/v1/projects/:projectId/quality-acceptance/forms/import-excel',
    authMiddlewareCreator(
      streamReadPermissionsPipelineFactory({
        getStream
      })
    ),
    async (req: Request, res: Response) => {
      const { projectId } = req.params
      const userId = req.context.userId
      if (!userId) {
        throw new UnauthorizedError('User not authenticated.')
      }

      const project = await getStream({ streamId: projectId })
      if (!project) {
        return res.status(404).json({ error: 'Project not found.' })
      }

      let busboy: Busboy.Busboy
      try {
        busboy = createBusboy(req)
      } catch (err) {
        return res.status(400).json({ error: getErrorMessage(err) })
      }

      let isFinished = false
      let fileProcessed = false

      busboy.on('file', (name, file, info) => {
        if (fileProcessed) {
          file.resume()
          return
        }
        fileProcessed = true

        const chunks: Buffer[] = []
        file.on('data', (chunk) => {
          chunks.push(chunk)
        })

        file.on('end', async () => {
          try {
            const buffer = Buffer.concat(chunks)
            if (buffer.length === 0) {
              throw new Error('上传的 Excel 文件为空')
            }

            const workbook = XLSX.read(buffer, { type: 'buffer' })
            const firstSheetName = workbook.SheetNames[0]
            if (!firstSheetName) {
              throw new Error('Excel 中未找到工作表')
            }

            const sheet = workbook.Sheets[firstSheetName]

            // 构建项目下的构件唯一编码映射表，以便补全完整的 BIM
            const projectDb = await getProjectDbClient({ projectId })
            const [bimMap, allBoqItems] = await Promise.all([
              buildBimNodesMap(projectDb, projectId),
              getProjectBoqItemsFactory({ db: projectDb })({ projectId })
            ])
            // 只有末级清单项才能与质量验收单关联
            const boqItems = allBoqItems.filter((item) => item.type === 'ITEM')
            const importRows = parseImportRows(sheet, bimMap, boqItems)

            const result = await importQualityAcceptanceFormsFactory({
              db,
              projectDb
            })({
              projectId,
              actorUserId: userId,
              items: importRows
            })

            if (result.createdCount > 0) {
              await recalculateProjectCostSummaryFactory({ db: projectDb })({
                projectId
              })
            }

            isFinished = true
            return res.status(200).json({
              success: true,
              createdCount: result.createdCount,
              failedCount: result.failedCount,
              failedRows:
                result.failedRows?.map((fr) => `第 ${fr.rowNumber} 行: ${fr.error}`) ||
                []
            })
          } catch (e) {
            req.log.error(ensureError(e), 'Quality acceptance import error')
            isFinished = true
            return res.status(400).json({ error: getErrorMessage(e) })
          }
        })
      })

      busboy.on('error', (err: unknown) => {
        if (!isFinished) {
          isFinished = true
          return res.status(400).json({ error: getErrorMessage(err) })
        }
      })

      busboy.on('finish', () => {
        if (!fileProcessed && !isFinished) {
          isFinished = true
          return res.status(400).json({ error: '没有上传文件' })
        }
      })

      req.pipe(busboy)
    }
  )

  // 4. 查询质量验收单详情（含当前步骤链与跨轮次审批日志）
  app.get(
    '/api/v1/projects/:projectId/quality-acceptance/forms/:formId',
    authMiddlewareCreator(streamReadPermissionsPipelineFactory({ getStream })),
    async (req: Request, res: Response) => {
      const userId = req.context.userId
      if (!userId) {
        throw new UnauthorizedError('User not authenticated.')
      }

      try {
        const { projectId, formId } = req.params
        const projectDb = await getProjectDbClient({ projectId })
        const form = await getQualityAcceptanceFormByIdFactory({ db: projectDb })({
          formId,
          projectId
        })
        if (!form) {
          return res.status(404).json({ error: '质量验收单不存在' })
        }

        const [enrichedDetail] = await enrichQualityAcceptanceFormsWithApproval({
          forms: [form],
          projectId,
          projectDb,
          userId,
          isAdmin: isServerAdminRole(req),
          includeHistory: true
        })

        return res.status(200).json({
          record: enrichedDetail,
          ...enrichedDetail
        })
      } catch (e) {
        return handleQualityAcceptanceRouteError(
          req,
          res,
          e,
          'Quality acceptance detail error'
        )
      }
    }
  )

  // 5. 创建质量验收单（支持草稿或保存并直接提审）
  app.post(
    '/api/v1/projects/:projectId/quality-acceptance/forms',
    json({ limit: '10mb' }),
    authMiddlewareCreator(streamReadPermissionsPipelineFactory({ getStream })),
    async (req: Request, res: Response) => {
      const userId = req.context.userId
      if (!userId) {
        throw new UnauthorizedError('User not authenticated.')
      }

      try {
        const { projectId } = req.params
        const project = await getStream({ streamId: projectId })
        if (!project) {
          return res.status(404).json({ error: 'Project not found.' })
        }

        const projectDb = await getProjectDbClient({ projectId })
        const body = (req.body || {}) as Record<string, any>
        const shouldSubmit = Boolean(body.submit)

        if (shouldSubmit) {
          const activeDef = await getActiveApprovalFlowByCategoryFactory({ db })({
            projectId,
            category: 'QUALITY_ACCEPTANCE'
          })
          if (!activeDef) {
            return res.status(400).json({
              error:
                '未找到启用的质量验收审批流程，请先前往「项目设置 -> 审批流程 -> 质量验收」创建并启用。'
            })
          }

          const boqItemId = normalizeQualityAcceptanceOptionalString(body.boqItemId)
          const boqItem = boqItemId
            ? await getBoqItemFactory({ db: projectDb })({ projectId, id: boqItemId })
            : null
          validateQualityAcceptanceSubmitFields({
            boqItemId,
            inspectionLotNumber: body.inspectionLotNumber,
            acceptancePart: body.acceptancePart,
            actualFinishDate: body.actualFinishDate,
            workVolume: body.workVolume,
            unit:
              normalizeQualityAcceptanceOptionalString(body.unit) ??
              boqItem?.unit ??
              null
          })
        }

        const created = await createQualityAcceptanceFormEntryFactory({
          db,
          projectDb
        })({
          input: {
            projectId,
            name: body.name ?? null,
            boqItemId: body.boqItemId ?? null,
            code: body.code ?? null,
            inspectionLotNumber: body.inspectionLotNumber ?? null,
            acceptancePart: body.acceptancePart ?? null,
            acceptanceContent: body.acceptanceContent ?? null,
            actualStartDate: body.actualStartDate ?? null,
            actualFinishDate: body.actualFinishDate ?? null,
            inspector: body.inspector ?? null,
            attachments: body.attachments ?? null,
            processAttachments: body.processAttachments ?? null,
            workVolume:
              body.workVolume === null ||
              body.workVolume === undefined ||
              body.workVolume === ''
                ? null
                : Number(body.workVolume),
            unit: body.unit ?? null,
            BIM: body.BIM ?? null,
            BIMelement: body.BIMelement ?? null,
            timeZone: body.timeZone ?? null
          },
          actorUserId: userId,
          creator: userId
        })

        if (shouldSubmit) {
          await submitQualityAcceptanceFormWorkflow({
            form: created,
            projectId,
            projectDb,
            userId,
            isAdmin: isServerAdminRole(req),
            comment:
              normalizeQualityAcceptanceOptionalString(body.comment) ||
              normalizeQualityAcceptanceOptionalString(body.remark) ||
              '送审'
          })
        }

        await recalculateProjectCostSummaryFactory({ db: projectDb })({ projectId })

        const latest =
          (await getQualityAcceptanceFormByIdFactory({ db: projectDb })({
            formId: created.id,
            projectId
          })) || created

        const [enriched] = await enrichQualityAcceptanceFormsWithApproval({
          forms: [latest],
          projectId,
          projectDb,
          userId,
          isAdmin: isServerAdminRole(req),
          includeHistory: true
        })

        return res.status(201).json({
          success: true,
          record: enriched,
          ...enriched
        })
      } catch (e) {
        return handleQualityAcceptanceRouteError(
          req,
          res,
          e,
          'Quality acceptance create error'
        )
      }
    }
  )

  // 6. 更新质量验收单（保留原 approveStatus 与 reviewStatus）
  app.put(
    '/api/v1/projects/:projectId/quality-acceptance/forms/:formId',
    json({ limit: '10mb' }),
    authMiddlewareCreator(streamReadPermissionsPipelineFactory({ getStream })),
    async (req: Request, res: Response) => {
      const userId = req.context.userId
      if (!userId) {
        throw new UnauthorizedError('User not authenticated.')
      }

      try {
        const { projectId, formId } = req.params
        const projectDb = await getProjectDbClient({ projectId })
        const existing = await getQualityAcceptanceFormByIdFactory({ db: projectDb })({
          formId,
          projectId
        })
        if (!existing) {
          return res.status(404).json({ error: '质量验收单不存在' })
        }

        const isAdmin = isServerAdminRole(req)
        const { reviewStatus, lastSubmittedBy } =
          await loadQualityAcceptanceApprovalState(formId, existing.reviewStatus)

        if (
          !canEditQualityAcceptanceForm({
            reviewStatus,
            creatorId: existing.creator,
            lastSubmittedBy,
            occupiedMeasurementId: existing.occupiedMeasurementId,
            userId,
            isAdmin
          })
        ) {
          return res.status(403).json({ error: '当前状态下无权编辑该质量验收单' })
        }

        const updatePayload = await buildQualityAcceptanceUpdatePayload({
          body: (req.body || {}) as Record<string, unknown>,
          projectId,
          projectDb
        })

        const updated =
          Object.keys(updatePayload).length > 0
            ? await updateQualityAcceptanceFormFactory({ db: projectDb })(
                formId,
                updatePayload
              )
            : existing

        await recalculateProjectCostSummaryFactory({ db: projectDb })({ projectId })

        const [enriched] = await enrichQualityAcceptanceFormsWithApproval({
          forms: [updated || existing],
          projectId,
          projectDb,
          userId,
          isAdmin,
          includeHistory: true
        })

        return res.status(200).json({
          success: true,
          record: enriched,
          ...enriched
        })
      } catch (e) {
        return handleQualityAcceptanceRouteError(
          req,
          res,
          e,
          'Quality acceptance update error'
        )
      }
    }
  )

  // 7. 更新质量验收单附件 / 过程文件
  app.put(
    '/api/v1/projects/:projectId/quality-acceptance/forms/:formId/attachments',
    json({ limit: '10mb' }),
    authMiddlewareCreator(streamReadPermissionsPipelineFactory({ getStream })),
    async (req: Request, res: Response) => {
      const userId = req.context.userId
      if (!userId) {
        throw new UnauthorizedError('User not authenticated.')
      }

      try {
        const { projectId, formId } = req.params
        const projectDb = await getProjectDbClient({ projectId })
        const existing = await getQualityAcceptanceFormByIdFactory({ db: projectDb })({
          formId,
          projectId
        })
        if (!existing) {
          return res.status(404).json({ error: '质量验收单不存在' })
        }

        const isAdmin = isServerAdminRole(req)
        const { reviewStatus, lastSubmittedBy } =
          await loadQualityAcceptanceApprovalState(formId, existing.reviewStatus)

        if (
          !canEditQualityAcceptanceForm({
            reviewStatus,
            creatorId: existing.creator,
            lastSubmittedBy,
            occupiedMeasurementId: existing.occupiedMeasurementId,
            userId,
            isAdmin
          })
        ) {
          return res.status(403).json({ error: '当前状态下无权修改附件' })
        }

        const body = (req.body || {}) as Record<string, any>
        const attachmentPayload: Record<string, any> = {}
        if (body.attachments !== undefined) {
          attachmentPayload.attachments = normalizeAttachments(body.attachments)
        }
        if (body.processAttachments !== undefined) {
          attachmentPayload.processAttachments = normalizeAttachments(
            body.processAttachments
          )
        }

        const updated =
          Object.keys(attachmentPayload).length > 0
            ? await updateQualityAcceptanceFormFactory({ db: projectDb })(
                formId,
                attachmentPayload
              )
            : existing

        const [enriched] = await enrichQualityAcceptanceFormsWithApproval({
          forms: [updated || existing],
          projectId,
          projectDb,
          userId,
          isAdmin,
          includeHistory: true
        })

        return res.status(200).json({
          success: true,
          record: enriched,
          ...enriched
        })
      } catch (e) {
        return handleQualityAcceptanceRouteError(
          req,
          res,
          e,
          'Quality acceptance attachments update error'
        )
      }
    }
  )

  // 8. 删除质量验收单（清理未终结审批实例、数智南北待办与绑定）
  app.delete(
    '/api/v1/projects/:projectId/quality-acceptance/forms/:formId',
    authMiddlewareCreator(streamReadPermissionsPipelineFactory({ getStream })),
    async (req: Request, res: Response) => {
      const userId = req.context.userId
      if (!userId) {
        throw new UnauthorizedError('User not authenticated.')
      }

      try {
        const { projectId, formId } = req.params
        const projectDb = await getProjectDbClient({ projectId })
        const existing = await getQualityAcceptanceFormByIdFactory({ db: projectDb })({
          formId,
          projectId
        })
        if (!existing) {
          return res.status(404).json({ error: '质量验收单不存在' })
        }

        const isAdmin = isServerAdminRole(req)
        const { binding, reviewStatus, lastSubmittedBy } =
          await loadQualityAcceptanceApprovalState(formId, existing.reviewStatus)

        if (
          !canDeleteQualityAcceptanceForm({
            reviewStatus,
            creatorId: existing.creator,
            lastSubmittedBy,
            occupiedMeasurementId: existing.occupiedMeasurementId,
            approveStatus: existing.approveStatus,
            userId,
            isAdmin
          })
        ) {
          return res.status(403).json({ error: '当前状态下无权删除该质量验收单' })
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
            const instanceIds = nonTerminalInstances.map((inst: any) => String(inst.id))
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
        }

        await deleteQualityAcceptanceFormFactory({ db: projectDb })(formId)
        await publishApprovalFlowTodoCountUpdated()
        await recalculateProjectCostSummaryFactory({ db: projectDb })({ projectId })

        return res.status(200).json({ success: true })
      } catch (e) {
        return handleQualityAcceptanceRouteError(
          req,
          res,
          e,
          'Quality acceptance delete error'
        )
      }
    }
  )

  // 9. 提交/重新提交质量验收单审批
  app.post(
    '/api/v1/projects/:projectId/quality-acceptance/forms/:formId/submit',
    json({ limit: '10mb' }),
    authMiddlewareCreator(streamReadPermissionsPipelineFactory({ getStream })),
    async (req: Request, res: Response) => {
      const userId = req.context.userId
      if (!userId) {
        throw new UnauthorizedError('User not authenticated.')
      }

      try {
        const { projectId, formId } = req.params
        const projectDb = await getProjectDbClient({ projectId })
        let existing = await getQualityAcceptanceFormByIdFactory({ db: projectDb })({
          formId,
          projectId
        })
        if (!existing) {
          return res.status(404).json({ error: '质量验收单不存在' })
        }

        const isAdmin = isServerAdminRole(req)
        const { reviewStatus, lastSubmittedBy } =
          await loadQualityAcceptanceApprovalState(formId, existing.reviewStatus)

        if (
          !canSubmitQualityAcceptanceForm({
            reviewStatus,
            creatorId: existing.creator,
            lastSubmittedBy,
            userId,
            isAdmin
          })
        ) {
          return res.status(403).json({ error: '当前状态下无权提交审核' })
        }

        const body = (req.body || {}) as Record<string, unknown>
        const hasEditableBodyFields = QUALITY_ACCEPTANCE_EDITABLE_FIELDS.some(
          (key) => body[key] !== undefined
        )
        if (hasEditableBodyFields) {
          if (
            !canEditQualityAcceptanceForm({
              reviewStatus,
              creatorId: existing.creator,
              lastSubmittedBy,
              occupiedMeasurementId: existing.occupiedMeasurementId,
              userId,
              isAdmin
            })
          ) {
            return res.status(403).json({ error: '当前状态下无权编辑该质量验收单' })
          }
          const updatePayload = await buildQualityAcceptanceUpdatePayload({
            body,
            projectId,
            projectDb
          })
          if (Object.keys(updatePayload).length > 0) {
            const updated = await updateQualityAcceptanceFormFactory({ db: projectDb })(
              formId,
              updatePayload
            )
            if (updated) existing = updated
            await recalculateProjectCostSummaryFactory({ db: projectDb })({ projectId })
          }
        }

        await submitQualityAcceptanceFormWorkflow({
          form: existing,
          projectId,
          projectDb,
          userId,
          isAdmin,
          comment:
            normalizeQualityAcceptanceOptionalString(body.comment) ||
            normalizeQualityAcceptanceOptionalString(body.remark)
        })

        const latest =
          (await getQualityAcceptanceFormByIdFactory({ db: projectDb })({
            formId,
            projectId
          })) || existing

        const [enriched] = await enrichQualityAcceptanceFormsWithApproval({
          forms: [latest],
          projectId,
          projectDb,
          userId,
          isAdmin,
          includeHistory: true
        })

        return res.status(200).json({
          success: true,
          instanceId: enriched?.flowInstanceId || null,
          record: enriched,
          ...enriched
        })
      } catch (e) {
        return handleQualityAcceptanceRouteError(
          req,
          res,
          e,
          'Quality acceptance submit error'
        )
      }
    }
  )

  // 10. 质量验收单当前节点审批通过
  app.post(
    '/api/v1/projects/:projectId/quality-acceptance/forms/:formId/approve',
    json({ limit: '10mb' }),
    authMiddlewareCreator(streamReadPermissionsPipelineFactory({ getStream })),
    async (req: Request, res: Response) => {
      const userId = req.context.userId
      if (!userId) {
        throw new UnauthorizedError('User not authenticated.')
      }

      try {
        const { projectId, formId } = req.params
        const projectDb = await getProjectDbClient({ projectId })
        const existing = await getQualityAcceptanceFormByIdFactory({ db: projectDb })({
          formId,
          projectId
        })
        if (!existing) {
          return res.status(404).json({ error: '质量验收单不存在' })
        }

        const isAdmin = isServerAdminRole(req)
        const [detailBefore] = await enrichQualityAcceptanceFormsWithApproval({
          forms: [existing],
          projectId,
          projectDb,
          userId,
          isAdmin,
          includeHistory: false
        })

        if (detailBefore.reviewStatus !== 'PENDING') {
          return res.status(400).json({ error: '当前质量验收单不处于审核中状态' })
        }
        if (!detailBefore.flowInstanceId) {
          return res.status(400).json({ error: '该质量验收单尚未关联审批流程实例' })
        }
        if (!detailBefore.canApprove) {
          return res.status(403).json({ error: '当前用户不是该审核节点的审批人' })
        }

        const body = (req.body || {}) as Record<string, unknown>
        const comment =
          normalizeQualityAcceptanceOptionalString(body.comment) ||
          normalizeQualityAcceptanceOptionalString(body.remark)
        const userRow = await db('users')
          .where('id', userId)
          .select('email', 'name')
          .first()

        await approveApprovalInstanceFactory({ db })({
          instanceId: detailBefore.flowInstanceId,
          comment,
          actorUserId: userId,
          actorEmail: userRow?.email
            ? String(userRow.email).trim().toLowerCase()
            : null,
          actorName: userRow?.name ? String(userRow.name).trim() : null,
          forceByAdmin: isAdmin
        })

        const updatedBinding = await db('approval_flow_bindings')
          .where('subjectKey', `${QUALITY_ACCEPTANCE_FORM_TABLE}:${formId}`)
          .select('status')
          .first()
        const nextReviewStatus = resolveQualityAcceptanceReviewStatus({
          bindingStatus: updatedBinding?.status || null,
          reviewStatus: existing.reviewStatus
        })
        if (nextReviewStatus !== existing.reviewStatus) {
          await updateQualityAcceptanceFormFactory({ db: projectDb })(formId, {
            reviewStatus: nextReviewStatus
          })
        }

        await publishApprovalFlowTodoCountUpdated()

        const latest =
          (await getQualityAcceptanceFormByIdFactory({ db: projectDb })({
            formId,
            projectId
          })) || existing

        const [enriched] = await enrichQualityAcceptanceFormsWithApproval({
          forms: [latest],
          projectId,
          projectDb,
          userId,
          isAdmin,
          includeHistory: true
        })

        return res.status(200).json({
          success: true,
          record: enriched,
          ...enriched
        })
      } catch (e) {
        return handleQualityAcceptanceRouteError(
          req,
          res,
          e,
          'Quality acceptance approve error'
        )
      }
    }
  )

  // 11. 质量验收单回退开始节点
  app.post(
    '/api/v1/projects/:projectId/quality-acceptance/forms/:formId/return',
    json({ limit: '10mb' }),
    authMiddlewareCreator(streamReadPermissionsPipelineFactory({ getStream })),
    async (req: Request, res: Response) => {
      const userId = req.context.userId
      if (!userId) {
        throw new UnauthorizedError('User not authenticated.')
      }

      try {
        const { projectId, formId } = req.params
        const body = (req.body || {}) as Record<string, unknown>
        const comment = String(body.comment || body.reason || body.remark || '').trim()
        if (!comment) {
          return res.status(400).json({ error: '回退必须填写审核意见' })
        }

        const projectDb = await getProjectDbClient({ projectId })
        const existing = await getQualityAcceptanceFormByIdFactory({ db: projectDb })({
          formId,
          projectId
        })
        if (!existing) {
          return res.status(404).json({ error: '质量验收单不存在' })
        }

        const isAdmin = isServerAdminRole(req)
        const [detailBefore] = await enrichQualityAcceptanceFormsWithApproval({
          forms: [existing],
          projectId,
          projectDb,
          userId,
          isAdmin,
          includeHistory: false
        })

        if (detailBefore.reviewStatus !== 'PENDING') {
          return res.status(400).json({ error: '当前质量验收单不处于审核中状态' })
        }
        if (!detailBefore.flowInstanceId) {
          return res.status(400).json({ error: '该质量验收单尚未关联审批流程实例' })
        }
        if (!detailBefore.canApprove) {
          return res.status(403).json({ error: '当前用户不是该审核节点的审批人' })
        }

        const userRow = await db('users')
          .where('id', userId)
          .select('email', 'name')
          .first()

        type ReturnToStartParams = Parameters<
          ReturnType<typeof returnApprovalInstanceToStartFactory>
        >[0] & { forceByAdmin?: boolean }
        await returnApprovalInstanceToStartFactory({ db })({
          instanceId: detailBefore.flowInstanceId,
          comment,
          actorUserId: userId,
          actorEmail: userRow?.email
            ? String(userRow.email).trim().toLowerCase()
            : null,
          actorName: userRow?.name ? String(userRow.name).trim() : null,
          forceByAdmin: isAdmin
        } as ReturnToStartParams)

        await updateQualityAcceptanceFormFactory({ db: projectDb })(formId, {
          reviewStatus: 'RETURNED'
        })

        await publishApprovalFlowTodoCountUpdated()

        const latest =
          (await getQualityAcceptanceFormByIdFactory({ db: projectDb })({
            formId,
            projectId
          })) || existing

        const [enriched] = await enrichQualityAcceptanceFormsWithApproval({
          forms: [latest],
          projectId,
          projectDb,
          userId,
          isAdmin,
          includeHistory: true
        })

        return res.status(200).json({
          success: true,
          record: enriched,
          ...enriched
        })
      } catch (e) {
        return handleQualityAcceptanceRouteError(
          req,
          res,
          e,
          'Quality acceptance return error'
        )
      }
    }
  )

  // -------------------------------------------------------------
  // 月度验工调整：多副表 REST 接口与权限/聚合逻辑
  // -------------------------------------------------------------

  interface ApprovalFlowPendingStepRow {
    id: string
    instanceId: string
    stepIndex: number
    name: string
    status: string
    approverIds: string[] | null
  }

  const checkEditableBeforeFlowEnd = async (
    projectDb: any,
    measurementId: string,
    userId: string,
    isAdmin = false
  ) => {
    const measurement = await projectDb('monthly_measurements')
      .where('id', measurementId)
      .first()
    if (!measurement) {
      throw new BadRequestError('月度验工不存在')
    }

    const normalizedStatus = normalizeApprovalStatus(measurement.approveStatus)
    const isDraft =
      !measurement.approveStatus ||
      normalizedStatus === 'START' ||
      normalizedStatus === 'RETURNED'
    if (isDraft) {
      assertRecordCreatorOrAdmin({
        creatorId: measurement.creator,
        userId,
        isAdmin,
        message: '仅单据创建人或管理员可编辑月度验工'
      })
      return {
        measurement,
        pendingStep: null
      }
    }

    if (measurement.flowInstanceId) {
      const pendingStep = (await db('approval_flow_instance_steps')
        .where('instanceId', measurement.flowInstanceId)
        .andWhere('status', 'PENDING')
        .orderBy('stepIndex', 'asc')
        .first()) as ApprovalFlowPendingStepRow | undefined

      if (!pendingStep) {
        throw new BadRequestError('当前无可编辑的审批流节点')
      }

      if (isStartStepRow(pendingStep)) {
        assertRecordCreatorOrAdmin({
          creatorId: measurement.creator,
          userId,
          isAdmin,
          message: '仅单据创建人或管理员可在退回开始节点后编辑月度验工'
        })
      } else if (
        !isAdmin &&
        pendingStep.approverIds &&
        pendingStep.approverIds.length > 0 &&
        !pendingStep.approverIds.includes(userId)
      ) {
        throw new BadRequestError('您不是当前步骤的审批负责人')
      }

      return {
        measurement,
        pendingStep
      }
    }

    throw new BadRequestError('流程已结束，数据无法修改')
  }

  const checkWritePermission = async (
    projectDb: any,
    measurementId: string,
    userId: string,
    requiredRole:
      | 'contractor'
      | 'supervision'
      | 'headquarters'
      | 'investment'
      | 'contract'
      | 'leader'
      | 'owner',
    isAdminOverride = false
  ) => {
    const { measurement, pendingStep } = await checkEditableBeforeFlowEnd(
      projectDb,
      measurementId,
      userId,
      isAdminOverride
    )
    const normalizedStatus = normalizeApprovalStatus(measurement.approveStatus)
    const isDraft =
      !measurement.approveStatus ||
      normalizedStatus === 'START' ||
      normalizedStatus === 'RETURNED'
    if (isDraft) {
      if (requiredRole === 'contractor') {
        return true
      }
      throw new BadRequestError('草稿期仅允许施工单位填报数据')
    }

    if (pendingStep) {
      const stepName = (pendingStep.name || '').trim()
      const isStep = (names: string[]) => names.includes(stepName)
      // 流程回退到开始节点后，待办步骤为「开始」，视为发起人重新填报，等同施工方权限
      const isStartStep = Number(pendingStep.stepIndex) === 0 || isStep(['开始'])
      if (requiredRole === 'contractor' && (isStep(['施工单位']) || isStartStep))
        return true
      if (
        requiredRole === 'supervision' &&
        isStep(['施工监理经办人', '施工监理总监', '施工监理', '监理', '专业监理'])
      )
        return true
      if (
        requiredRole === 'headquarters' &&
        isStep([
          '现场指挥部经办人',
          '现场指挥部审核人',
          '现场指挥',
          '现场指挥部',
          '指挥部'
        ])
      )
        return true
      if (
        requiredRole === 'investment' &&
        isStep(['投资监理经办人', '投资监理总监', '投资监理'])
      )
        return true
      if (
        requiredRole === 'contract' &&
        isStep([
          '合约管理部经办人',
          '合约管理部负责人',
          '计划合同部',
          '合约部',
          '合约管理部'
        ])
      )
        return true
      if (requiredRole === 'leader' && isStep(['分管领导'])) return true
      if (
        requiredRole === 'owner' &&
        isStep([
          '合约管理部经办人',
          '合约管理部负责人',
          '计划合同部',
          '合约部',
          '合约管理部',
          '分管领导'
        ])
      )
        return true

      throw new BadRequestError(
        `当前审批步骤【${stepName}】不允许【${requiredRole}】角色修改数据`
      )
    }

    throw new BadRequestError('流程已结束，数据无法修改')
  }

  const checkWriteBeforeFlowEndPermission = async (
    projectDb: any,
    measurementId: string,
    userId: string,
    isAdminOverride = false
  ) => {
    await checkEditableBeforeFlowEnd(projectDb, measurementId, userId, isAdminOverride)
    return true
  }

  // 4. 获取月度验工列表
  app.get(
    '/api/v1/projects/:projectId/monthly-measurements',
    authMiddlewareCreator(streamReadPermissionsPipelineFactory({ getStream })),
    async (req: Request, res: Response) => {
      const { projectId } = req.params
      const search = (req.query.search as string) || null
      const cursor = (req.query.cursor as string) || null
      const limit = req.query.limit ? parseInt(req.query.limit as string, 10) : 20

      const projectDb = await getProjectDbClient({ projectId })
      const [data, totalCount] = await Promise.all([
        getMonthlyMeasurementsFactory({ db: projectDb })({
          projectId,
          search,
          cursor,
          limit
        }),
        countMonthlyMeasurementsFactory({ db: projectDb })({ projectId, search })
      ])

      const project = await db('streams')
        .where({ id: projectId })
        .select('contractCode')
        .first()
      const projectContractCode = project?.contractCode || ''

      const itemsWithDetails = await Promise.all(
        data.items.map(async (item) => {
          // 1. 获取创建人信息
          let creatorUser = null
          if (item.creator) {
            const u = await db('users')
              .where('id', item.creator)
              .select('id', 'name')
              .first()
            if (u) {
              creatorUser = { id: u.id, name: u.name }
            }
          }

          // 2. 计算验工总额 (中间支付单中分管领导列的合计值)
          const totalAmount = await getLeaderPayAmtSum(projectDb, item.id)

          // 获取绑定信息
          const binding = await db('approval_flow_bindings')
            .where('subjectKey', `monthly_measurements:${item.id}`)
            .select('status', 'currentInstanceId')
            .first()

          let actualApproveStatus = item.approveStatus || 'START'
          let actualFlowInstanceId = item.flowInstanceId

          if (binding) {
            actualApproveStatus = binding.status
            actualFlowInstanceId = binding.currentInstanceId
          } else if (item.flowInstanceId) {
            const inst = await db('approval_flow_instances')
              .where('id', item.flowInstanceId)
              .select('status')
              .first()
            if (inst) {
              if (inst.status === 'APPROVED') {
                actualApproveStatus = 'APPROVED'
              } else if (inst.status === 'REJECTED') {
                actualApproveStatus = 'REJECTED'
              } else if (inst.status === 'CANCELED' || inst.status === 'CANCELLED') {
                actualApproveStatus = 'CANCELED'
              } else if (inst.status === 'RETURNED') {
                actualApproveStatus = 'RETURNED'
              } else {
                actualApproveStatus = 'PENDING'
              }
            }
          }

          // 3. 查询当前负责人
          let currentStepApprovers: string[] = []
          let currentStepApproverIds: string[] = []
          let currentStepIndex: number | null = null
          let currentStepName = ''
          if (actualFlowInstanceId) {
            const pendingStep = await db('approval_flow_instance_steps')
              .where('instanceId', actualFlowInstanceId)
              .andWhere('status', 'PENDING')
              .orderBy('stepIndex', 'asc')
              .first()
            if (pendingStep) {
              currentStepIndex = Number(pendingStep.stepIndex ?? null)
              currentStepName = String(pendingStep.name || '')
            }
            if (
              pendingStep &&
              pendingStep.approverIds &&
              pendingStep.approverIds.length > 0
            ) {
              currentStepApproverIds = pendingStep.approverIds
              const users = await db<{ name: string | null }>('users')
                .whereIn('id', pendingStep.approverIds)
                .select('name')
              currentStepApprovers = users
                .map((u) => u.name)
                .filter((name): name is string => Boolean(name))
            }
          }

          return {
            ...item,
            contractCode: projectContractCode,
            approveStatus: actualApproveStatus,
            flowInstanceId: actualFlowInstanceId,
            creator: creatorUser,
            totalAmount,
            currentStepIndex,
            currentStepName,
            currentStepApprovers,
            currentStepApproverIds
          }
        })
      )

      return res.status(200).json({
        items: itemsWithDetails,
        cursor: data.cursor,
        totalCount
      })
    }
  )

  // 5. 获取特定月度验工主表信息
  app.get(
    '/api/v1/projects/:projectId/monthly-measurements/:id',
    authMiddlewareCreator(streamReadPermissionsPipelineFactory({ getStream })),
    async (req: Request, res: Response) => {
      const { projectId, id } = req.params
      const projectDb = await getProjectDbClient({ projectId })
      const measurement = await getMonthlyMeasurementByIdFactory({ db: projectDb })(id)
      if (!measurement || measurement.project_id !== projectId) {
        return res.status(404).json({ error: '月度验工不存在' })
      }

      // 查询项目合同编号与计算验工总额
      const project = await db('streams')
        .where({ id: projectId })
        .select('contractCode')
        .first()
      const projectContractCode = project?.contractCode || ''
      const totalAmount = await getLeaderPayAmtSum(projectDb, id)

      // 查询审批绑定
      const binding = await db('approval_flow_bindings')
        .where('subjectKey', `monthly_measurements:${id}`)
        .select('status', 'currentInstanceId')
        .first()

      let actualApproveStatus = measurement.approveStatus || 'START'
      let actualFlowInstanceId = measurement.flowInstanceId

      if (binding) {
        actualApproveStatus = binding.status
        actualFlowInstanceId = binding.currentInstanceId
      } else if (measurement.flowInstanceId) {
        const inst = await db('approval_flow_instances')
          .where('id', measurement.flowInstanceId)
          .select('status')
          .first()
        if (inst) {
          if (inst.status === 'APPROVED') {
            actualApproveStatus = 'APPROVED'
          } else if (inst.status === 'REJECTED') {
            actualApproveStatus = 'REJECTED'
          } else if (inst.status === 'CANCELED' || inst.status === 'CANCELLED') {
            actualApproveStatus = 'CANCELED'
          } else if (inst.status === 'RETURNED') {
            actualApproveStatus = 'RETURNED'
          } else {
            actualApproveStatus = 'PENDING'
          }
        }
      }

      // 获取创建人姓名
      let creatorUser = null
      if (measurement.creator) {
        const u = await db('users')
          .where('id', measurement.creator)
          .select('id', 'name')
          .first()
        if (u) {
          creatorUser = { id: u.id, name: u.name }
        }
      }

      let flowInitiatorUser = null
      let currentStepName = ''
      let currentStepApprovers: string[] = []
      if (actualFlowInstanceId) {
        const flowInstance = await db('approval_flow_instances')
          .where('id', actualFlowInstanceId)
          .select('createdBy')
          .first()
        if (flowInstance?.createdBy) {
          const u = await db('users')
            .where('id', flowInstance.createdBy)
            .select('id', 'name')
            .first()
          if (u) {
            flowInitiatorUser = { id: u.id, name: u.name }
          }
        }

        const pendingStep = await db('approval_flow_instance_steps')
          .where('instanceId', actualFlowInstanceId)
          .andWhere('status', 'PENDING')
          .orderBy('stepIndex', 'asc')
          .first()
        if (pendingStep) {
          currentStepName = pendingStep.name || ''
          if (pendingStep.approverIds && pendingStep.approverIds.length > 0) {
            const users = await db<{ name: string | null }>('users')
              .whereIn('id', pendingStep.approverIds)
              .select('name')
            currentStepApprovers = users
              .map((u) => u.name)
              .filter((name): name is string => Boolean(name))
          }
        }
      }

      return res.status(200).json({
        ...measurement,
        contractCode: projectContractCode,
        totalAmount,
        approveStatus: actualApproveStatus,
        flowInstanceId: actualFlowInstanceId,
        creator: creatorUser,
        flowInitiator: flowInitiatorUser,
        currentStepName,
        currentStepApprovers
      })
    }
  )

  // 5.1 预览月度验工明细
  app.post(
    '/api/v1/projects/:projectId/monthly-measurements/preview',
    authMiddlewareCreator(streamReadPermissionsPipelineFactory({ getStream })),
    async (req: Request, res: Response) => {
      const { projectId } = req.params
      const body = req.body || {}
      const baseDate = Number(body.baseDate)
      const startDate = body.startDate ? Number(body.startDate) : null
      const endDate = body.endDate ? Number(body.endDate) : null
      if (Number.isNaN(baseDate)) {
        return res.status(400).json({ error: '基准时间无效' })
      }

      const projectDb = await getProjectDbClient({ projectId })
      const buildPreview = buildMonthlyMeasurementPreviewFactory({
        getQualityAcceptanceFormsBeforeBaseDate:
          getQualityAcceptanceFormsBeforeBaseDateFactory({ db: projectDb }),
        getProjectBoqItems: getProjectBoqItemsFactory({ db: projectDb }),
        getQualityAcceptanceFormsByIds: getQualityAcceptanceFormsByIdsFactory({
          db: projectDb
        })
      })

      const preview = await buildPreview({
        projectId,
        baseDate,
        startDate,
        endDate,
        excludedAcceptanceIds: body.excludedAcceptanceIds || [],
        pinnedAcceptanceIds: body.pinnedAcceptanceIds || []
      })

      return res.status(200).json(preview)
    }
  )

  // 0 期并入安全文明措施费：解析前端传入的并入参数
  // includeSafetyMeasure === undefined 表示"前端未提供该字段"。
  // 编辑时按"保持原值"处理，避免其他入口的编辑请求意外清空已配置的并入。
  const parseSafetyMeasureMergeInput = (body: Record<string, unknown>) => {
    const raw = body.includeSafetyMeasure
    const includeSafetyMeasure =
      raw === undefined || raw === null ? undefined : Boolean(raw)
    const safetySectionIds = Array.isArray(body.safetySectionIds)
      ? body.safetySectionIds.filter(
          (item): item is string => typeof item === 'string' && Boolean(item.trim())
        )
      : undefined
    return { includeSafetyMeasure, safetySectionIds }
  }

  // 0 期并入安全文明措施费：校验（防重复计量 + 必须选分部工程）
  const assertSafetyMeasureMergeAllowed = async (params: {
    projectDb: Knex
    projectId: string
    baseDate: number
    measurementId?: string | null
    includeSafetyMeasure: boolean
    safetySectionIds: string[]
  }) => {
    const {
      projectDb,
      projectId,
      baseDate,
      measurementId,
      includeSafetyMeasure,
      safetySectionIds
    } = params
    if (!includeSafetyMeasure) return
    if (!safetySectionIds.length) {
      throw new BadRequestError('并入安全文明措施费时，必须至少选择一个分部工程')
    }

    // 同期不允许"既有手工安全文明措施费、又有月度验工并入"，否则两本账重复计量
    const manualMeasure = await projectDb('safety_measures')
      .where('project_id', projectId)
      .whereNull('sourceMeasurementId')
      .andWhere('baseDate', String(baseDate))
      .first()
    if (manualMeasure) {
      throw new BadRequestError(
        `同期已存在安全文明措施费单据 ${manualMeasure.code}，不能再并入月度验工`
      )
    }

    // 同期只允许一张并入单，否则安全文明措施费的累计会重复累加
    const otherMeasurement = await projectDb('monthly_measurements')
      .where('project_id', projectId)
      .andWhere('includeSafetyMeasure', true)
      .andWhere('baseDate', String(baseDate))
      .andWhereNot('id', measurementId || '')
      .first()
    if (otherMeasurement) {
      throw new BadRequestError(
        `同期月度验工 ${otherMeasurement.code} 已经并入安全文明措施费，不能重复并入`
      )
    }
  }

  // 5.2 创建月度验工
  app.post(
    '/api/v1/projects/:projectId/monthly-measurements',
    authMiddlewareCreator(streamReadPermissionsPipelineFactory({ getStream })),
    async (req: Request, res: Response) => {
      const { projectId } = req.params
      const userId = req.context.userId!
      const body = req.body || {}

      const roundName = body.roundName?.trim()
      const baseDate = Number(body.baseDate)
      const startDate = body.startDate ? Number(body.startDate) : null
      const endDate = body.endDate ? Number(body.endDate) : null
      const unit = body.unit?.trim()

      if (!baseDate || Number.isNaN(baseDate)) {
        return res.status(400).json({ error: '基准时间/年月无效' })
      }

      const projectDb = await getProjectDbClient({ projectId })

      const mergeInput = parseSafetyMeasureMergeInput(body)
      const includeSafetyMeasure = mergeInput.includeSafetyMeasure ?? false
      const safetySectionIds = mergeInput.safetySectionIds ?? []
      await assertSafetyMeasureMergeAllowed({
        projectDb,
        projectId,
        baseDate,
        includeSafetyMeasure,
        safetySectionIds
      })

      // 自动生成编码 YG-YYYY-XXX
      const yearStr = dayjs(baseDate).format('YYYY')
      const prefix = `YG-${yearStr}-`
      const existingList = await projectDb('monthly_measurements')
        .where('project_id', projectId)
        .whereILike('code', `${prefix}%`)
        .select('code')

      let maxNum = 0
      for (const item of existingList) {
        const suffix = item.code.replace(prefix, '')
        const num = parseInt(suffix, 10)
        if (!Number.isNaN(num) && num > maxNum) {
          maxNum = num
        }
      }
      const nextNum = maxNum + 1
      const nextCode = `${prefix}${String(nextNum).padStart(3, '0')}`

      // 调用服务进行创建
      const buildPreview = buildMonthlyMeasurementPreviewFactory({
        getQualityAcceptanceFormsBeforeBaseDate:
          getQualityAcceptanceFormsBeforeBaseDateFactory({ db: projectDb }),
        getProjectBoqItems: getProjectBoqItemsFactory({ db: projectDb }),
        getQualityAcceptanceFormsByIds: getQualityAcceptanceFormsByIdsFactory({
          db: projectDb
        })
      })

      const createMonthlyMeasurement = createMonthlyMeasurementFromPreviewFactory({
        db: projectDb,
        buildPreview,
        createMeasurement: createMonthlyMeasurementFactory({ db: projectDb }),
        insertMeasurementItems: insertMonthlyMeasurementItemsFactory({ db: projectDb })
      })

      const created = await createMonthlyMeasurement({
        projectId,
        unit: unit || null,
        code: nextCode,
        baseDate,
        startDate,
        endDate,
        creator: userId,
        measuredItems: (body.measuredItems || []).map((item: any) => ({
          boqItemId: item.boqItemId,
          measuredQty: item.measuredQty ?? null,
          remark: item.remark ?? undefined
        })),
        excludedAcceptanceIds: body.excludedAcceptanceIds || [],
        safetyMeasureId: body.safetyMeasureId || null,
        safetySectionIds: includeSafetyMeasure ? safetySectionIds : []
      })

      // 获取当前项目合同编号
      const project = await db('streams')
        .where({ id: projectId })
        .select('contractCode')
        .first()
      const projectContractCode = project?.contractCode || ''

      // 存入新加字段 roundName, startDate, endDate, contractCode, safetyMeasureId, paymentPhase, detailedDescription
      const paymentPhase = body.paymentPhase?.trim() || null
      const detailedDescription = body.detailedDescription?.trim() || null
      await projectDb('monthly_measurements')
        .where('id', created.measurement.id)
        .update({
          roundName: roundName || null,
          startDate: startDate ? String(startDate) : null,
          endDate: endDate ? String(endDate) : null,
          contractCode: projectContractCode,
          safetyMeasureId: body.safetyMeasureId || null,
          includeSafetyMeasure,
          safetySectionIds: includeSafetyMeasure
            ? JSON.stringify(safetySectionIds)
            : null,
          paymentPhase,
          detailedDescription
        })

      const prepaymentItemsSnapshot = await projectDb('prepayment_items')
        .where('projectId', projectId)
        .select('id', 'category', 'name')
        .orderBy('createdAt', 'desc')

      const initialAmts = await calculatePaymentRequestAmounts(
        projectDb,
        created.measurement.id
      )

      await upsertMonthlyPaymentDetailsFactory({ db: projectDb })(
        created.measurement.id,
        {
          interimPayProgress: yuanToWan(initialAmts.leaderPayAmt),
          extraPayItems: prepaymentItemsSnapshot.map((it: any) => ({
            prepaymentItemId: it.id,
            category: it.category,
            name: it.name,
            contractorPayAmt: 0,
            investmentPayAmt: 0,
            contractPayAmt: 0,
            leaderPayAmt: 0
          }))
        }
      )

      return res.status(200).json({
        ...created.measurement,
        roundName: roundName || null,
        startDate: startDate ? String(startDate) : null,
        endDate: endDate ? String(endDate) : null,
        contractCode: projectContractCode,
        safetyMeasureId: body.safetyMeasureId || null,
        includeSafetyMeasure,
        safetySectionIds: includeSafetyMeasure ? safetySectionIds : null,
        paymentPhase,
        detailedDescription
      })
    }
  )

  // 5.3 修改月度验工
  app.put(
    '/api/v1/projects/:projectId/monthly-measurements/:id',
    authMiddlewareCreator(streamReadPermissionsPipelineFactory({ getStream })),
    async (req: Request, res: Response) => {
      const { projectId, id } = req.params
      const body = req.body || {}

      const roundName = body.roundName?.trim()
      const baseDate = Number(body.baseDate)
      const startDate = body.startDate ? Number(body.startDate) : null
      const endDate = body.endDate ? Number(body.endDate) : null
      const unit = body.unit?.trim()

      if (!baseDate || Number.isNaN(baseDate)) {
        return res.status(400).json({ error: '基准时间/年月无效' })
      }

      const projectDb = await getProjectDbClient({ projectId })
      const existing = await getMonthlyMeasurementByIdFactory({ db: projectDb })(id)
      if (!existing || existing.project_id !== projectId) {
        return res.status(404).json({ error: '月度验工不存在' })
      }
      const userId = req.context.userId!
      assertRecordCreatorOrAdmin({
        creatorId: existing.creator,
        userId,
        isAdmin: isServerAdminRole(req),
        message: '仅单据创建人或管理员可编辑月度验工'
      })

      const mergeInput = parseSafetyMeasureMergeInput(body)
      // 未提供该字段的客户端（如详情页编辑）保持原值，避免误清空
      const includeSafetyMeasure =
        mergeInput.includeSafetyMeasure ?? Boolean(existing.includeSafetyMeasure)
      const safetySectionIds =
        mergeInput.safetySectionIds ?? normalizeSectionIds(existing.safetySectionIds)
      await assertSafetyMeasureMergeAllowed({
        projectDb,
        projectId,
        baseDate,
        measurementId: id,
        includeSafetyMeasure,
        safetySectionIds
      })

      const binding = await db('approval_flow_bindings')
        .where('subjectKey', `monthly_measurements:${id}`)
        .select('status')
        .first()
      const currentStatus = binding ? binding.status : existing.approveStatus || 'START'
      if (currentStatus !== 'START' && currentStatus !== 'RETURNED') {
        throw new BadRequestError('已送审，不可编辑修改')
      }

      const existingItems = await getMonthlyMeasurementItemsFactory({ db: projectDb })(
        id
      )
      const newBaseDate = Number(baseDate)
      const oldBaseDate = Number(existing.baseDate)
      const oldStartDate = existing.startDate ? Number(existing.startDate) : null
      const oldEndDate = existing.endDate ? Number(existing.endDate) : null
      const baseDateChanged = newBaseDate !== oldBaseDate
      const windowChanged = startDate !== oldStartDate || endDate !== oldEndDate
      const safetyMeasureIdChanged = body.safetyMeasureId !== existing.safetyMeasureId
      // 并入开关或所选分部工程变化时，需要重建明细以重算 isSafetyMeasure
      const existingSectionIds = normalizeSectionIds(existing.safetySectionIds)
      const safetyMeasureMergeChanged =
        includeSafetyMeasure !== Boolean(existing.includeSafetyMeasure) ||
        (includeSafetyMeasure &&
          JSON.stringify(safetySectionIds) !== JSON.stringify(existingSectionIds))

      const excludedIds = new Set(body.excludedAcceptanceIds || [])
      let selectedRows: any[]

      if (
        baseDateChanged ||
        windowChanged ||
        safetyMeasureIdChanged ||
        safetyMeasureMergeChanged
      ) {
        const currentPinnedIds = Array.from(
          new Set(
            existingItems
              .flatMap((r) => r.sourceAcceptanceIds || [])
              .filter((id) => !excludedIds.has(id))
          )
        )
        const buildPreview = buildMonthlyMeasurementPreviewFactory({
          getQualityAcceptanceFormsBeforeBaseDate:
            getQualityAcceptanceFormsBeforeBaseDateFactory({ db: projectDb }),
          getProjectBoqItems: getProjectBoqItemsFactory({ db: projectDb }),
          getQualityAcceptanceFormsByIds: getQualityAcceptanceFormsByIdsFactory({
            db: projectDb
          })
        })
        const preview = await buildPreview({
          projectId,
          baseDate: newBaseDate,
          startDate,
          endDate,
          excludedAcceptanceIds: body.excludedAcceptanceIds || [],
          pinnedAcceptanceIds: currentPinnedIds,
          currentMeasurementId: id,
          safetySectionIds: includeSafetyMeasure ? safetySectionIds : []
        })

        // 获取安全文明措施费非汇总清单项数据
        const safetyMap = new Map<
          string,
          {
            contractorQty: number
            supervisionQty: number
            headquartersQty: number
            investmentQty: number
          }
        >()
        const currentSafetyMeasureId = body.safetyMeasureId || null
        if (currentSafetyMeasureId) {
          const safetyItems = await projectDb('safety_measure_items')
            .where('safetyMeasureId', currentSafetyMeasureId)
            .andWhere('isSummaryRow', false)
            .select(
              'boqItemId',
              'contractorQty',
              'supervisionQty',
              'headquartersQty',
              'engineeringQty'
            )
          for (const s of safetyItems) {
            safetyMap.set(s.boqItemId, {
              contractorQty: Number(s.contractorQty) || 0,
              supervisionQty: Number(s.supervisionQty) || 0,
              headquartersQty: Number(s.headquartersQty) || 0,
              investmentQty: Number(s.engineeringQty) || 0
            })
          }
        }

        // 1. 获取所有的历史已通过的明细记录（投资监理审定量），用于重新计算 lastCumulativeQty, yearlyCumulativeQty, lastCumulativePay
        const currentYear = dayjs(newBaseDate).year()
        const approvedItems = await projectDb('monthly_measurement_items')
          .join(
            'monthly_measurements',
            'monthly_measurement_items.measurementId',
            'monthly_measurements.id'
          )
          .where('monthly_measurements.project_id', projectId)
          .andWhere('monthly_measurements.approveStatus', 'APPROVED')
          .andWhere('monthly_measurements.id', '!=', id) // 排除自身
          .select(
            'monthly_measurement_items.boqItemId',
            'monthly_measurement_items.investmentQty',
            'monthly_measurement_items.leaderPayAmt',
            'monthly_measurements.baseDate'
          )

        const historyMap = new Map<string, number>()
        const yearlyMap = new Map<string, number>()
        const payMap = new Map<string, number>()

        for (const row of approvedItems) {
          const qty = Number(row.investmentQty || 0)
          const pay = Number(row.leaderPayAmt || 0) // 只加分管领导的支付额
          const rowYear = dayjs(Number(row.baseDate)).year()

          historyMap.set(row.boqItemId, (historyMap.get(row.boqItemId) || 0) + qty)
          payMap.set(row.boqItemId, (payMap.get(row.boqItemId) || 0) + pay)
          if (rowYear === currentYear) {
            yearlyMap.set(row.boqItemId, (yearlyMap.get(row.boqItemId) || 0) + qty)
          }
        }

        const customValues = new Map(
          (body.measuredItems || []).map((item: any) => [item.boqItemId, item])
        )
        const nowTs = new Date()
        selectedRows = preview.items.map((row: any) => {
          const custom = customValues.get(row.boqItemId) as any
          const measuredQty = row.isSummaryRow
            ? 0
            : custom?.measuredQty !== null && custom?.measuredQty !== undefined
            ? Number(custom.measuredQty)
            : row.measuredQtyDefault
          const finalQty = Number.isNaN(measuredQty)
            ? row.measuredQtyDefault
            : measuredQty

          // 覆盖各角色工程量为安全文明措施量（若存在）
          const safetyVals = !row.isSummaryRow ? safetyMap.get(row.boqItemId) : null

          return {
            id: cryptoRandomString({ length: 10 }),
            measurementId: id,
            boqItemId: row.boqItemId,
            boqCode: row.boqCode,
            boqName: row.boqName,
            boqParentId: row.boqParentId,
            boqDepth: row.boqDepth,
            isSummaryRow: row.isSummaryRow,
            isSafetyMeasure: Boolean(row.isSafetyMeasure),
            sortIndex: row.sortIndex,
            uom: row.uom,
            price: row.price,
            pendingTotalQty: row.pendingTotalQty,
            approvedCumulativeQty: row.approvedCumulativeQty,
            measuredQty: finalQty,
            contractorQty: safetyVals ? safetyVals.contractorQty : finalQty,
            supervisionQty: safetyVals ? safetyVals.supervisionQty : finalQty,
            headquartersQty: safetyVals ? safetyVals.headquartersQty : finalQty,
            investmentQty: safetyVals ? safetyVals.investmentQty : finalQty,
            contractorPayAmt: 0,
            investmentPayAmt: 0,
            contractPayAmt: 0,
            leaderPayAmt: 0,
            lastCumulativeQty: historyMap.get(row.boqItemId) || 0,
            yearlyCumulativeQty: yearlyMap.get(row.boqItemId) || 0,
            lastCumulativePay: payMap.get(row.boqItemId) || 0,
            remark: row.isSummaryRow ? null : custom?.remark?.trim() || null,
            sourceAcceptanceIds: row.sourceAcceptanceIds,
            createdAt: nowTs,
            updatedAt: nowTs
          }
        })
      } else {
        const refIds = Array.from(
          new Set(
            existingItems
              .flatMap((item: any) => item.sourceAcceptanceIds || [])
              .filter(Boolean)
          )
        )
        const approvedRows = refIds.length
          ? await projectDb('quality_acceptance_forms')
              .whereIn('id', refIds)
              .andWhere('reviewStatus', 'APPROVED')
              .select('id')
          : []
        const approvedIdSet = new Set(approvedRows.map((row: any) => row.id))
        selectedRows = existingItems.map((item: any) => {
          if (item.isSummaryRow) return item
          const nextIds = (item.sourceAcceptanceIds || []).filter(
            (aid: any) => !excludedIds.has(aid) && approvedIdSet.has(aid)
          )
          return { ...item, sourceAcceptanceIds: nextIds }
        })
      }

      if (!selectedRows.length) {
        throw new BadRequestError('未找到可生成验工明细的清单项')
      }

      const customValues2 = new Map(
        (body.measuredItems || []).map((item: any) => [item.boqItemId, item])
      )

      // 如果年月没有变化，需要获取最新历史通过，以防在此期间其它月度单据审批通过了
      const currentYear = dayjs(newBaseDate).year()
      const approvedItems = await projectDb('monthly_measurement_items')
        .join(
          'monthly_measurements',
          'monthly_measurement_items.measurementId',
          'monthly_measurements.id'
        )
        .where('monthly_measurements.project_id', projectId)
        .andWhere('monthly_measurements.approveStatus', 'APPROVED')
        .andWhere('monthly_measurements.id', '!=', id)
        .select(
          'monthly_measurement_items.boqItemId',
          'monthly_measurement_items.investmentQty',
          'monthly_measurement_items.leaderPayAmt',
          'monthly_measurements.baseDate'
        )

      const historyMap = new Map<string, number>()
      const yearlyMap = new Map<string, number>()
      const payMap = new Map<string, number>()

      for (const row of approvedItems) {
        const qty = Number(row.investmentQty || 0)
        const pay = Number(row.leaderPayAmt || 0)
        const rowYear = dayjs(Number(row.baseDate)).year()

        historyMap.set(row.boqItemId, (historyMap.get(row.boqItemId) || 0) + qty)
        payMap.set(row.boqItemId, (payMap.get(row.boqItemId) || 0) + pay)
        if (rowYear === currentYear) {
          yearlyMap.set(row.boqItemId, (yearlyMap.get(row.boqItemId) || 0) + qty)
        }
      }

      const now = new Date()
      const nextItems =
        baseDateChanged ||
        windowChanged ||
        safetyMeasureIdChanged ||
        safetyMeasureMergeChanged
          ? selectedRows
          : selectedRows.map((row: any) => {
              const custom = customValues2.get(row.boqItemId) as any
              const measuredQty = row.isSummaryRow ? 0 : Number(custom?.measuredQty)
              return {
                id: cryptoRandomString({ length: 10 }),
                measurementId: id,
                boqItemId: row.boqItemId,
                boqCode: row.boqCode,
                boqName: row.boqName,
                boqParentId: row.boqParentId,
                boqDepth: row.boqDepth,
                isSummaryRow: row.isSummaryRow,
                isSafetyMeasure: Boolean(row.isSafetyMeasure),
                sortIndex: row.sortIndex,
                uom: row.uom,
                price: row.price,
                pendingTotalQty: row.pendingTotalQty,
                approvedCumulativeQty: row.approvedCumulativeQty,
                measuredQty: Number.isNaN(measuredQty)
                  ? row.measuredQty ?? 0
                  : measuredQty,
                contractorQty: row.contractorQty ?? 0,
                supervisionQty: row.supervisionQty ?? 0,
                headquartersQty: row.headquartersQty ?? 0,
                investmentQty: row.investmentQty ?? 0,
                contractorPayAmt: row.contractorPayAmt ?? 0,
                investmentPayAmt: row.investmentPayAmt ?? 0,
                contractPayAmt: row.contractPayAmt ?? 0,
                leaderPayAmt: row.leaderPayAmt ?? 0,
                lastCumulativeQty: historyMap.get(row.boqItemId) || 0,
                yearlyCumulativeQty: yearlyMap.get(row.boqItemId) || 0,
                lastCumulativePay: payMap.get(row.boqItemId) || 0,
                remark: row.isSummaryRow
                  ? null
                  : custom?.remark?.trim() || row.remark || null,
                sourceAcceptanceIds: row.sourceAcceptanceIds,
                createdAt: now,
                updatedAt: now
              }
            })

      await projectDb.transaction(async (trx) => {
        await updateMonthlyMeasurementFactory({ db: trx })(id, {
          unit: unit || null,
          baseDate: String(baseDate),
          roundName: roundName || null,
          startDate: startDate ? String(startDate) : null,
          endDate: endDate ? String(endDate) : null,
          safetyMeasureId: body.safetyMeasureId || null,
          paymentPhase:
            body.paymentPhase !== undefined
              ? body.paymentPhase?.trim() || null
              : existing.paymentPhase,
          detailedDescription:
            body.detailedDescription !== undefined
              ? body.detailedDescription?.trim() || null
              : existing.detailedDescription
        })
        // 并入开关/分部工程用非类型化更新写入（jsonb 需序列化，与新建保持一致）
        await trx('monthly_measurements')
          .where('id', id)
          .update({
            includeSafetyMeasure,
            safetySectionIds: includeSafetyMeasure
              ? JSON.stringify(safetySectionIds)
              : null,
            updatedAt: new Date()
          })
        await deleteMonthlyMeasurementItemsByMeasurementIdFactory({ db: trx })(id)
        await insertMonthlyMeasurementItemsFactory({ db: trx })(nextItems)

        // 释放原有占用的质量验收单，重新将新 nextItems 关联的质量验收单占用
        await trx('quality_acceptance_forms')
          .where('occupiedMeasurementId', id)
          .update({ occupiedMeasurementId: null, updatedAt: new Date() })

        const allSourceAcceptanceIds = Array.from(
          new Set(
            nextItems.flatMap((it: any) => it.sourceAcceptanceIds || []).filter(Boolean)
          )
        )
        if (allSourceAcceptanceIds.length > 0) {
          await trx('quality_acceptance_forms')
            .whereIn('id', allSourceAcceptanceIds)
            .andWhere('reviewStatus', 'APPROVED')
            .update({
              occupiedMeasurementId: id,
              updatedAt: new Date()
            })
        }

        if (body.excludedAcceptanceIds?.length) {
          await updateQualityAcceptanceApproveStatusByIdsFactory({ db: trx })({
            ids: body.excludedAcceptanceIds,
            approveStatus: null
          })
        }

        await clearStalePaymentRequestAmounts(trx, id, ALL_PAYMENT_REQUEST_ROLES)
        await syncInterimPayProgress(trx, id)
      })

      return res.status(200).json({ success: true })
    }
  )

  // 6. 删除月度验工
  app.delete(
    '/api/v1/projects/:projectId/monthly-measurements/:id',
    authMiddlewareCreator(streamReadPermissionsPipelineFactory({ getStream })),
    async (req: Request, res: Response) => {
      const { projectId, id } = req.params
      const isAdminOverride = hasServerAdminOverride(req)
      const userId = req.context.userId!
      const projectDb = await getProjectDbClient({ projectId })
      const measurement = await getMonthlyMeasurementByIdFactory({ db: projectDb })(id)
      if (!measurement) {
        return res.status(404).json({ error: '月度验工不存在' })
      }
      assertRecordCreatorOrAdmin({
        creatorId: measurement.creator,
        userId,
        isAdmin: isServerAdminRole(req),
        message: '仅单据创建人或管理员可删除月度验工'
      })
      const binding = await db('approval_flow_bindings')
        .where('subjectKey', `monthly_measurements:${id}`)
        .select('status', 'currentInstanceId')
        .first()
      const currentStatus = binding
        ? binding.status
        : measurement.approveStatus || 'START'
      if (
        (!isAdminOverride && !isRegularDeleteAllowedStatus(currentStatus)) ||
        (isAdminOverride && !isAdminDeleteAllowedStatus(currentStatus))
      ) {
        throw new BadRequestError(
          isAdminOverride ? '已审核通过单据暂不支持管理员删除' : '送审后不可删除'
        )
      }

      const didCancelPendingFlow = await cancelPendingApprovalFlowBeforeDelete({
        instanceId: binding?.currentInstanceId || measurement.flowInstanceId,
        userId
      })

      await projectDb.transaction(async (trx) => {
        // 释放占用的质量验收单，并清空其月度验工审批状态。
        // 送审/取消/驳回时，审批流会把关联质量验收单的 approveStatus 同步为
        // START/PENDING/REJECTED/CANCELED；如果删除时只清 occupiedMeasurementId，
        // 单据在列表里会显示为“-”（未占用），但新建月度验工预览只纳入
        // approveStatus 为空的质量验收单，导致这些单据无法再次被关联。
        await trx('quality_acceptance_forms')
          .where('occupiedMeasurementId', id)
          .update({
            occupiedMeasurementId: null,
            approveStatus: null,
            updatedAt: new Date()
          })

        await deleteMonthlyMeasurementByIdFactory({ db: trx })(id)
      })

      if (binding) {
        await db('approval_flow_bindings')
          .where('subjectKey', `monthly_measurements:${id}`)
          .delete()
      }
      if (didCancelPendingFlow) {
        await publishApprovalFlowTodoCountUpdated()
      }

      return res.status(200).json({ success: true })
    }
  )

  // 6.5 关联安全文明措施费
  app.post(
    '/api/v1/projects/:projectId/monthly-measurements/:id/associate-safety-measure',
    authMiddlewareCreator(streamReadPermissionsPipelineFactory({ getStream })),
    async (req: Request, res: Response) => {
      const { projectId, id } = req.params
      const body = req.body || {}
      const targetSafetyMeasureId = body.safetyMeasureId || null

      const projectDb = await getProjectDbClient({ projectId })
      const measurement = await getMonthlyMeasurementByIdFactory({ db: projectDb })(id)
      if (!measurement || measurement.project_id !== projectId) {
        return res.status(404).json({ error: '月度验工不存在' })
      }
      assertRecordCreatorOrAdmin({
        creatorId: measurement.creator,
        userId: req.context.userId!,
        isAdmin: isServerAdminRole(req),
        message: '仅单据创建人或管理员可修改关联配置'
      })

      const binding = await db('approval_flow_bindings')
        .where('subjectKey', `monthly_measurements:${id}`)
        .select('status')
        .first()
      const currentStatus = binding
        ? binding.status
        : measurement.approveStatus || 'START'
      if (currentStatus !== 'START' && currentStatus !== 'RETURNED') {
        throw new BadRequestError('已送审，不可修改关联')
      }

      await projectDb.transaction(async (trx) => {
        // 1. 更新主表关联
        await trx('monthly_measurements').where('id', id).update({
          safetyMeasureId: targetSafetyMeasureId,
          updatedAt: new Date()
        })

        // 2. 查询该月度验工项的所有 items
        const items = await trx('monthly_measurement_items')
          .where('measurementId', id)
          .orderBy('sortIndex', 'asc')

        // 3. 如果有关联新措施费，拉取对应的 Qty
        const safetyMap = new Map<
          string,
          {
            contractorQty: number
            supervisionQty: number
            headquartersQty: number
            investmentQty: number
          }
        >()
        if (targetSafetyMeasureId) {
          const safetyItems = await trx('safety_measure_items')
            .where('safetyMeasureId', targetSafetyMeasureId)
            .andWhere('isSummaryRow', false)
            .select(
              'boqItemId',
              'contractorQty',
              'supervisionQty',
              'headquartersQty',
              'engineeringQty'
            )
          for (const s of safetyItems) {
            safetyMap.set(s.boqItemId, {
              contractorQty: Number(s.contractorQty) || 0,
              supervisionQty: Number(s.supervisionQty) || 0,
              headquartersQty: Number(s.headquartersQty) || 0,
              investmentQty: Number(s.engineeringQty) || 0
            })
          }
        }

        // 4. 批量更新月度验工项
        const itemsToUpdate = items
          .map((item: any) => {
            if (item.isSummaryRow) return null

            const defaultQty = item.measuredQty || 0 // 默认值（还原为质量验收累计工程量）
            const safetyVals = targetSafetyMeasureId
              ? safetyMap.get(item.boqItemId)
              : null

            return {
              boqItemId: item.boqItemId,
              contractorQty: safetyVals ? safetyVals.contractorQty : defaultQty,
              supervisionQty: safetyVals ? safetyVals.supervisionQty : defaultQty,
              headquartersQty: safetyVals ? safetyVals.headquartersQty : defaultQty,
              investmentQty: safetyVals ? safetyVals.investmentQty : defaultQty
            }
          })
          .filter(Boolean) as Array<any>

        await updateMonthlyMeasurementItemsBatchFactory({ db: trx })(id, itemsToUpdate)
        await clearStalePaymentRequestAmounts(trx, id, ALL_PAYMENT_REQUEST_ROLES)
        await syncInterimPayProgress(trx, id)
      })

      return res.status(200).json({ success: true })
    }
  )

  // 6.6 设置月度验工的"是否并入安全文明措施费"（0 期在发起送审时调用）
  //     只更新并入配置与清单项标记，不重建明细，避免冲掉已录入的各方数量。
  app.post(
    '/api/v1/projects/:projectId/monthly-measurements/:id/safety-measure-merge',
    authMiddlewareCreator(streamReadPermissionsPipelineFactory({ getStream })),
    async (req: Request, res: Response) => {
      const { projectId, id } = req.params
      const body = req.body || {}
      const projectDb = await getProjectDbClient({ projectId })

      const measurement = await getMonthlyMeasurementByIdFactory({ db: projectDb })(id)
      if (!measurement || measurement.project_id !== projectId) {
        return res.status(404).json({ error: '月度验工不存在' })
      }
      assertRecordCreatorOrAdmin({
        creatorId: measurement.creator,
        userId: req.context.userId!,
        isAdmin: isServerAdminRole(req),
        message: '仅单据创建人或管理员可修改并入配置'
      })

      // 以单据自身状态判断是否可编辑。
      // 注意：不能用 approval_flow_bindings.status —— 流程被"重置未送审"后 binding 会残留
      // CANCELED，会误判为已送审。
      const isDraft =
        !measurement.approveStatus ||
        measurement.approveStatus === 'START' ||
        measurement.approveStatus === 'RETURNED'
      if (!isDraft) {
        throw new BadRequestError('已送审，不可修改安全文明措施费并入配置')
      }

      const mergeInput = parseSafetyMeasureMergeInput(body)
      const include = mergeInput.includeSafetyMeasure ?? false
      const sectionIds = mergeInput.safetySectionIds ?? []

      await assertSafetyMeasureMergeAllowed({
        projectDb,
        projectId,
        baseDate: Number(measurement.baseDate),
        measurementId: id,
        includeSafetyMeasure: include,
        safetySectionIds: sectionIds
      })

      const boqItems = await projectDb('boq_items')
        .where('projectId', projectId)
        .select('id', 'parentId', 'type')
      const safetyBoqItemIds = Array.from(
        resolveSafetyMeasureBoqItemIds({
          boqItems,
          sectionIds: include ? sectionIds : []
        })
      )

      const now = new Date()
      await projectDb.transaction(async (trx) => {
        await trx('monthly_measurements')
          .where('id', id)
          .update({
            includeSafetyMeasure: include,
            safetySectionIds: include ? JSON.stringify(sectionIds) : null,
            updatedAt: now
          })

        // 幂等打标：先全部清除，再按命中集合置位
        await trx('monthly_measurement_items')
          .where('measurementId', id)
          .update({ isSafetyMeasure: false, updatedAt: now })
        if (safetyBoqItemIds.length) {
          await trx('monthly_measurement_items')
            .where('measurementId', id)
            .whereIn('boqItemId', safetyBoqItemIds)
            .update({ isSafetyMeasure: true, updatedAt: now })
        }
      })

      return res.status(200).json({
        success: true,
        includeSafetyMeasure: include,
        safetySectionIds: include ? sectionIds : [],
        safetyItemCount: safetyBoqItemIds.length
      })
    }
  )

  // 7. GET/PATCH Tab 1 月度验工审核意见与附件
  app.get(
    '/api/v1/projects/:projectId/monthly-measurements/:id/acceptance',
    authMiddlewareCreator(streamReadPermissionsPipelineFactory({ getStream })),
    async (req: Request, res: Response) => {
      const { projectId, id } = req.params
      const projectDb = await getProjectDbClient({ projectId })
      const details = await getMonthlyMeasurementDetailsFactory({ db: projectDb })(id)

      let acceptanceAttachments: Array<{ blobId: string; name: string }> = []
      if (
        details &&
        Array.isArray(details.acceptanceAttachments) &&
        details.acceptanceAttachments.length > 0
      ) {
        const blobIds = details.acceptanceAttachments
        const blobs = await projectDb('blob_storage')
          .where('streamId', projectId)
          .whereIn('id', blobIds)
          .select('id', 'fileName')
        acceptanceAttachments = blobIds.map((bid: string) => {
          const b = blobs.find((x: any) => x.id === bid)
          return { blobId: bid, name: b ? b.fileName : bid }
        })
      }

      return res.status(200).json(
        details
          ? { ...details, acceptanceAttachments }
          : {
              measurementId: id,
              acceptanceAttachments: [],
              supervisionOpinion: '',
              supervisionAuditor: '',
              headquartersOpinion: '',
              headquartersAuditor: '',
              investmentOpinion: '',
              investmentAuditor: '',
              ownerOpinion: '',
              ownerAuditor: ''
            }
      )
    }
  )

  app.patch(
    '/api/v1/projects/:projectId/monthly-measurements/:id/acceptance',
    authMiddlewareCreator(streamReadPermissionsPipelineFactory({ getStream })),
    async (req: Request, res: Response) => {
      const { projectId, id } = req.params
      const userId = req.context.userId!
      const projectDb = await getProjectDbClient({ projectId })
      const body = req.body || {}

      const fieldsToSave: any = {}
      if ('acceptanceAttachments' in body) {
        // 附件在草稿期或流程中，允许对应可写人员修改更新
        fieldsToSave.acceptanceAttachments = (body.acceptanceAttachments || []).map(
          (x: any) => (typeof x === 'string' ? x : x.blobId)
        )
      }

      const existing = await getMonthlyMeasurementDetailsFactory({ db: projectDb })(id)
      const roles = ['supervision', 'headquarters', 'investment', 'owner'] as const
      const changedRoles = new Set<(typeof roles)[number]>()

      for (const role of roles) {
        const opinionKey = `${role}Opinion`
        const auditorKey = `${role}Auditor`

        const nextOpinion =
          body[opinionKey] !== undefined ? String(body[opinionKey] || '') : undefined
        const prevOpinion = existing ? String((existing as any)[opinionKey] || '') : ''

        const nextAuditor =
          body[auditorKey] !== undefined ? String(body[auditorKey] || '') : undefined
        const prevAuditor = existing ? String((existing as any)[auditorKey] || '') : ''

        const isOpinionChanged =
          nextOpinion !== undefined && nextOpinion !== prevOpinion
        const isAuditorChanged =
          nextAuditor !== undefined && nextAuditor !== prevAuditor

        if (isOpinionChanged || isAuditorChanged) {
          changedRoles.add(role)
        }
      }

      if (changedRoles.size > 1) {
        throw new BadRequestError(
          '本次保存包含多角色验收意见变更，请分别在对应节点填写并保存'
        )
      }

      const requiredRole = Array.from(changedRoles)[0]
      if (requiredRole) {
        await checkWritePermission(
          projectDb,
          id,
          userId,
          requiredRole,
          isServerAdminRole(req) || hasServerAdminOverride(req)
        )
      }

      for (const role of roles) {
        const opinionKey = `${role}Opinion`
        const auditorKey = `${role}Auditor`
        const dateKey = `${role}Date`

        if (changedRoles.has(role)) {
          if (body[opinionKey] !== undefined)
            fieldsToSave[opinionKey] = body[opinionKey]
          if (body[auditorKey] !== undefined)
            fieldsToSave[auditorKey] = body[auditorKey]
          fieldsToSave[dateKey] = new Date()
        }
      }

      const updated = await upsertMonthlyMeasurementDetailsFactory({ db: projectDb })(
        id,
        fieldsToSave
      )

      let acceptanceAttachments: Array<{ blobId: string; name: string }> = []
      if (
        updated &&
        Array.isArray(updated.acceptanceAttachments) &&
        updated.acceptanceAttachments.length > 0
      ) {
        const blobIds = updated.acceptanceAttachments
        const blobs = await projectDb('blob_storage')
          .where('streamId', projectId)
          .whereIn('id', blobIds)
          .select('id', 'fileName')
        acceptanceAttachments = blobIds.map((bid: string) => {
          const b = blobs.find((x: any) => x.id === bid)
          return { blobId: bid, name: b ? b.fileName : bid }
        })
      }

      return res
        .status(200)
        .json(updated ? { ...updated, acceptanceAttachments } : null)
    }
  )

  // 8. GET/PATCH Tab 2 中间支付单
  app.get(
    '/api/v1/projects/:projectId/monthly-measurements/:id/payment-details',
    authMiddlewareCreator(streamReadPermissionsPipelineFactory({ getStream })),
    async (req: Request, res: Response) => {
      const { projectId, id } = req.params
      const projectDb = await getProjectDbClient({ projectId })
      const details = await getMonthlyPaymentDetailsFactory({ db: projectDb })(id)
      const approvedExtraPayDetails = await projectDb('monthly_payment_details')
        .join(
          'monthly_measurements',
          'monthly_payment_details.measurementId',
          'monthly_measurements.id'
        )
        .where('monthly_measurements.project_id', projectId)
        .andWhere('monthly_measurements.approveStatus', 'APPROVED')
        .andWhere('monthly_measurements.id', '!=', id)
        .select('monthly_payment_details.extraPayItems')

      const extraPayHistoryMap = new Map<string, number>()
      for (const record of approvedExtraPayDetails) {
        const items = Array.isArray(record.extraPayItems) ? record.extraPayItems : []
        for (const item of items) {
          const itemId = item?.prepaymentItemId ?? item?.id
          if (typeof itemId !== 'string' || !itemId.trim().length) continue
          const historyPay = getEffectiveExtraPayAmt(item)
          extraPayHistoryMap.set(
            itemId,
            preciseAdd(extraPayHistoryMap.get(itemId) || 0, historyPay)
          )
        }
      }

      let paymentAttachments: Array<{ blobId: string; name: string }> = []
      if (
        details &&
        Array.isArray(details.paymentAttachments) &&
        details.paymentAttachments.length > 0
      ) {
        const blobIds = details.paymentAttachments
        const blobs = await projectDb('blob_storage')
          .where('streamId', projectId)
          .whereIn('id', blobIds)
          .select('id', 'fileName')
        paymentAttachments = blobIds.map((bid: string) => {
          const b = blobs.find((x: any) => x.id === bid)
          return { blobId: bid, name: b ? b.fileName : bid }
        })
      }

      const calculatedAmts = await calculatePaymentRequestAmounts(projectDb, id)
      const calculatedInterimPayProgress = yuanToWan(calculatedAmts.leaderPayAmt)

      return res.status(200).json(
        details
          ? {
              ...details,
              interimPayProgress:
                details.interimPayProgress === null ||
                details.interimPayProgress === undefined
                  ? calculatedInterimPayProgress
                  : roundWan6(details.interimPayProgress),
              migrantWorkerSalary:
                details.migrantWorkerSalary === null ||
                details.migrantWorkerSalary === undefined
                  ? 0
                  : roundWan6(details.migrantWorkerSalary),
              calculatedInterimPayProgress,
              paymentAttachments,
              extraPayItems: Array.isArray(details.extraPayItems)
                ? details.extraPayItems.map((item: any) => {
                    const historyPay =
                      extraPayHistoryMap.get(item.prepaymentItemId) || 0
                    const currentPay = getEffectiveExtraPayAmt(item)
                    const cumulativeAmount = preciseAdd(historyPay, currentPay)
                    return {
                      ...item,
                      historyPay,
                      lastCumulativePay: historyPay,
                      cumulativeAmount
                    }
                  })
                : []
            }
          : {
              measurementId: id,
              paymentAttachments: [],
              extraPayItems: [],
              interimPayProgress: calculatedInterimPayProgress,
              calculatedInterimPayProgress,
              migrantWorkerSalary: 0,
              interimRemark: '',
              contractorSign: '',
              supervisionSign: '',
              preparerSign: '',
              interimSignDate: null
            }
      )
    }
  )

  app.patch(
    '/api/v1/projects/:projectId/monthly-measurements/:id/payment-details',
    authMiddlewareCreator(streamReadPermissionsPipelineFactory({ getStream })),
    async (req: Request, res: Response) => {
      const { projectId, id } = req.params
      const userId = req.context.userId!
      const projectDb = await getProjectDbClient({ projectId })
      const body = req.body || {}
      const existingDetails = await getMonthlyPaymentDetailsFactory({ db: projectDb })(
        id
      )

      const fieldsToSave: any = {}
      let extraPayUpdatedRole: PaymentRequestAmountRole | null = null
      if ('paymentAttachments' in body) {
        fieldsToSave.paymentAttachments = (body.paymentAttachments || []).map(
          (x: any) => (typeof x === 'string' ? x : x.blobId)
        )
      }
      if ('interimRemark' in body) fieldsToSave.interimRemark = body.interimRemark

      if ('extraPayItems' in body && Array.isArray(body.extraPayItems)) {
        const patches = body.extraPayItems as any[]
        const existing = existingDetails
        const existingItems = Array.isArray(existing?.extraPayItems)
          ? existing!.extraPayItems
          : []

        const existingMap = new Map<string, any>(
          existingItems.map((it: any) => [it.prepaymentItemId, it])
        )

        const keys = [
          { key: 'contractorPayAmt', role: 'contractor' as const },
          { key: 'investmentPayAmt', role: 'investment' as const },
          { key: 'contractPayAmt', role: 'contract' as const },
          { key: 'leaderPayAmt', role: 'leader' as const }
        ]
        const changedRoles = new Set<(typeof keys)[number]['role']>()
        for (const patch of patches) {
          const idKey = patch?.prepaymentItemId
          if (typeof idKey !== 'string' || !idKey.trim().length) continue
          if (!existingMap.has(idKey)) continue
          const prev = existingMap.get(idKey) || {}
          for (const { key, role } of keys) {
            if (!(key in patch)) continue
            const nextVal = Number(patch[key] || 0)
            const prevVal = Number(prev[key] || 0)
            if (nextVal !== prevVal) changedRoles.add(role)
          }
        }

        if (changedRoles.size > 1) {
          throw new BadRequestError(
            '本次保存包含多角色支付字段变更，请分别在对应节点填写并保存'
          )
        }
        const requiredRole = Array.from(changedRoles)[0]
        if (requiredRole) {
          await checkWritePermission(
            projectDb,
            id,
            userId,
            requiredRole,
            isServerAdminRole(req) || hasServerAdminOverride(req)
          )
          extraPayUpdatedRole = requiredRole
        }

        const updatedMap = new Map<string, any>(existingMap)
        for (const patch of patches) {
          const itemId = patch?.prepaymentItemId
          if (typeof itemId !== 'string' || !itemId.trim().length) continue
          if (!updatedMap.has(itemId)) continue
          const prev = updatedMap.get(itemId) || { prepaymentItemId: itemId }
          const next: any = {
            ...prev,
            prepaymentItemId: itemId,
            category: prev.category || '',
            name: prev.name || ''
          }
          for (const { key } of keys) {
            if (key in patch) next[key] = Number(patch[key] || 0)
          }

          // 填充顺序关系是：施工单位 =》投资监理 =〉合约管理部 =》分管领导
          // 实现前一级填写保存时，后级的数据与前级的数据一致。后级填写不改变前级。
          if (requiredRole === 'contractor') {
            next.investmentPayAmt = next.contractorPayAmt
            next.contractPayAmt = next.contractorPayAmt
            next.leaderPayAmt = next.contractorPayAmt
          } else if (requiredRole === 'investment') {
            next.contractPayAmt = next.investmentPayAmt
            next.leaderPayAmt = next.investmentPayAmt
          } else if (requiredRole === 'contract') {
            next.leaderPayAmt = next.contractPayAmt
          }

          updatedMap.set(itemId, next)
        }

        fieldsToSave.extraPayItems = Array.from(updatedMap.values())
      }

      // 承包人签字在未送审时由施工单位填写
      if ('contractorSign' in body) {
        await checkWritePermission(
          projectDb,
          id,
          userId,
          'contractor',
          hasServerAdminOverride(req)
        )
        fieldsToSave.contractorSign = body.contractorSign
      }

      // 监理审定在监理步骤填写
      if ('supervisionSign' in body) {
        await checkWritePermission(
          projectDb,
          id,
          userId,
          'supervision',
          hasServerAdminOverride(req)
        )
        fieldsToSave.supervisionSign = body.supervisionSign
      }

      // 两个金额字段在流程结束前均可填写，签字仍按投资监理节点控制
      const amountFields = ['interimPayProgress', 'migrantWorkerSalary']
      let hasAmountField = false
      for (const field of amountFields) {
        if (field in body) {
          hasAmountField = true
          fieldsToSave[field] = roundWan6(body[field])
        }
      }
      if (hasAmountField) {
        await checkWriteBeforeFlowEndPermission(
          projectDb,
          id,
          userId,
          hasServerAdminOverride(req)
        )
        fieldsToSave.interimSignDate = new Date()
      }

      if ('preparerSign' in body) {
        await checkWritePermission(
          projectDb,
          id,
          userId,
          'investment',
          hasServerAdminOverride(req)
        )
        fieldsToSave.preparerSign = body.preparerSign
        fieldsToSave.interimSignDate = new Date()
      }

      let updated = await upsertMonthlyPaymentDetailsFactory({ db: projectDb })(
        id,
        fieldsToSave
      )

      if (extraPayUpdatedRole) {
        const affectedRolesMap: Record<
          'contractor' | 'investment' | 'contract' | 'leader',
          PaymentRequestAmountRole[]
        > = {
          contractor: ['contractor', 'investment', 'contract', 'leader'],
          investment: ['investment', 'contract', 'leader'],
          contract: ['contract', 'leader'],
          leader: ['leader']
        }
        const affected =
          affectedRolesMap[extraPayUpdatedRole as keyof typeof affectedRolesMap] || []
        await clearStalePaymentRequestAmounts(projectDb, id, affected)

        const isManualInterimOverride =
          'interimPayProgress' in body &&
          roundWan6(body.interimPayProgress) !==
            roundWan6(existingDetails?.interimPayProgress ?? 0)
        if (!isManualInterimOverride) {
          const syncedInterimPayProgress = await syncInterimPayProgress(projectDb, id)
          if (updated) {
            updated = {
              ...updated,
              interimPayProgress: syncedInterimPayProgress
            }
          }
        }
      }

      const latestAmts = await calculatePaymentRequestAmounts(projectDb, id)
      const calculatedInterimPayProgress = yuanToWan(latestAmts.leaderPayAmt)

      let paymentAttachments: Array<{ blobId: string; name: string }> = []
      if (
        updated &&
        Array.isArray(updated.paymentAttachments) &&
        updated.paymentAttachments.length > 0
      ) {
        const blobIds = updated.paymentAttachments
        const blobs = await projectDb('blob_storage')
          .where('streamId', projectId)
          .whereIn('id', blobIds)
          .select('id', 'fileName')
        paymentAttachments = blobIds.map((bid: string) => {
          const b = blobs.find((x: any) => x.id === bid)
          return { blobId: bid, name: b ? b.fileName : bid }
        })
      }

      return res.status(200).json(
        updated
          ? {
              ...updated,
              interimPayProgress:
                updated.interimPayProgress === null ||
                updated.interimPayProgress === undefined
                  ? calculatedInterimPayProgress
                  : roundWan6(updated.interimPayProgress),
              migrantWorkerSalary:
                updated.migrantWorkerSalary === null ||
                updated.migrantWorkerSalary === undefined
                  ? 0
                  : roundWan6(updated.migrantWorkerSalary),
              calculatedInterimPayProgress,
              paymentAttachments,
              extraPayItems: Array.isArray(updated.extraPayItems)
                ? updated.extraPayItems
                : []
            }
          : null
      )
    }
  )

  // 9. GET/PATCH Tab 3 费用支付申请单
  app.get(
    '/api/v1/projects/:projectId/monthly-measurements/:id/payment-requests',
    authMiddlewareCreator(streamReadPermissionsPipelineFactory({ getStream })),
    async (req: Request, res: Response) => {
      const { projectId, id } = req.params
      const projectDb = await getProjectDbClient({ projectId })
      const details = await getMonthlyPaymentRequestsFactory({ db: projectDb })(id)

      // 自动计算合同金额与累计已付款
      const { contractAmount, lastCumulativePayment } =
        await calculateContractAndCumulativePayment(projectDb, projectId, id)

      let requestAttachments: Array<{ blobId: string; name: string }> = []
      if (
        details &&
        Array.isArray(details.requestAttachments) &&
        details.requestAttachments.length > 0
      ) {
        const blobIds = details.requestAttachments
        const blobs = await projectDb('blob_storage')
          .where('streamId', projectId)
          .whereIn('id', blobIds)
          .select('id', 'fileName')
        requestAttachments = blobIds.map((bid: string) => {
          const b = blobs.find((x: any) => x.id === bid)
          return { blobId: bid, name: b ? b.fileName : bid }
        })
      }

      const calculatedAmts = await calculatePaymentRequestAmounts(projectDb, id)

      const getFinalAmt = (detailsVal: any, defaultVal: number) => {
        if (detailsVal === null || detailsVal === undefined) {
          return defaultVal
        }
        return Number(detailsVal)
      }

      return res.status(200).json(
        details
          ? {
              ...details,
              requestAttachments,
              contractorPayAmt: getFinalAmt(
                details.contractorPayAmt,
                calculatedAmts.contractorPayAmt
              ),
              supervisionPayAmt: getFinalAmt(
                details.supervisionPayAmt,
                calculatedAmts.supervisionPayAmt
              ),
              headquartersPayAmt: getFinalAmt(
                details.headquartersPayAmt,
                calculatedAmts.headquartersPayAmt
              ),
              investmentPayAmt: getFinalAmt(
                details.investmentPayAmt,
                calculatedAmts.investmentPayAmt
              ),
              contractPayAmt: getFinalAmt(
                details.contractPayAmt,
                calculatedAmts.contractPayAmt
              ),
              leaderPayAmt: getFinalAmt(
                details.leaderPayAmt,
                calculatedAmts.leaderPayAmt
              ),
              contractAmount,
              lastCumulativePayment
            }
          : {
              measurementId: id,
              requestAttachments: [],
              lastCumulativePayment,
              contractAmount,
              ...calculatedAmts,
              reqContractorOpinion: '',
              reqContractorAuditor: '',
              reqSupervisionOpinion: '',
              reqSupervisionAuditor: '',
              reqHeadquartersOpinion: '',
              reqHeadquartersAuditor: '',
              reqInvestmentOpinion: '',
              reqInvestmentAuditor: '',
              reqContractOpinion: '',
              reqContractAuditor: '',
              reqLeaderOpinion: '',
              reqLeaderAuditor: ''
            }
      )
    }
  )

  app.patch(
    '/api/v1/projects/:projectId/monthly-measurements/:id/payment-requests',
    authMiddlewareCreator(streamReadPermissionsPipelineFactory({ getStream })),
    async (req: Request, res: Response) => {
      const { projectId, id } = req.params
      const userId = req.context.userId!
      const projectDb = await getProjectDbClient({ projectId })
      const body = req.body || {}

      const requestedAdminMode = Boolean(body.adminMode)
      const isServerAdmin = isServerAdminRole(req) || hasServerAdminOverride(req)
      if (requestedAdminMode && !isServerAdmin) {
        throw new ForbiddenError('仅系统管理员可在管理员模式下编辑支付申请')
      }

      const existing = await getMonthlyPaymentRequestsFactory({ db: projectDb })(id)

      const fieldsToSave: any = {}
      if ('requestAttachments' in body) {
        fieldsToSave.requestAttachments = (body.requestAttachments || []).map(
          (x: any) => (typeof x === 'string' ? x : x.blobId)
        )
      }

      let updated: any = existing
      if (requestedAdminMode && isServerAdmin) {
        const measurement = await getMonthlyMeasurementByIdFactory({ db: projectDb })(
          id
        )
        if (!measurement) {
          throw new BadRequestError('月度验工单不存在')
        }

        const calculatedAmts = await calculatePaymentRequestAmounts(projectDb, id)
        const roundMoney = (val: unknown) => {
          const num = Number(val || 0)
          return Number.isFinite(num) ? Math.round(num * 100) / 100 : 0
        }

        const adminRoleMeta = [
          {
            role: 'contractor',
            roleLabel: '施工单位',
            opinionLabel: '支付申请理由陈述'
          },
          {
            role: 'supervision',
            roleLabel: '施工监理',
            opinionLabel: '施工监理意见'
          },
          {
            role: 'headquarters',
            roleLabel: '现场指挥部',
            opinionLabel: '现场指挥部意见'
          },
          {
            role: 'investment',
            roleLabel: '投资监理',
            opinionLabel: '投资监理意见'
          },
          {
            role: 'contract',
            roleLabel: '合约管理部',
            opinionLabel: '合约管理部意见'
          },
          {
            role: 'leader',
            roleLabel: '分管领导',
            opinionLabel: '分管领导意见'
          }
        ] as const

        const editChanges: MonthlyPaymentRequestEditChange[] = []

        for (const meta of adminRoleMeta) {
          const capRole = meta.role.charAt(0).toUpperCase() + meta.role.slice(1)
          const payAmtKey = `${meta.role}PayAmt` as keyof typeof calculatedAmts
          const opinionKey = `req${capRole}Opinion`

          if (payAmtKey in body) {
            const beforeAmt = roundMoney(
              (existing as any)?.[payAmtKey] ?? calculatedAmts[payAmtKey]
            )
            const afterAmt = roundMoney(body[payAmtKey])
            if (beforeAmt !== afterAmt) {
              fieldsToSave[payAmtKey] = afterAmt
              editChanges.push({
                role: meta.role,
                roleLabel: meta.roleLabel,
                field: payAmtKey,
                fieldLabel: '申请付款金额',
                fieldType: 'amount',
                before: beforeAmt,
                after: afterAmt
              })
            }
          }

          if (opinionKey in body) {
            const beforeOpinion = String((existing as any)?.[opinionKey] ?? '')
            const afterOpinion = String(body[opinionKey] ?? '')
            if (beforeOpinion !== afterOpinion) {
              fieldsToSave[opinionKey] = afterOpinion
              editChanges.push({
                role: meta.role,
                roleLabel: meta.roleLabel,
                field: opinionKey,
                fieldLabel: meta.opinionLabel,
                fieldType: 'opinion',
                before: beforeOpinion,
                after: afterOpinion
              })
            }
          }
        }

        if (Object.keys(fieldsToSave).length > 0) {
          updated = await upsertMonthlyPaymentRequestsFactory({ db: projectDb })(
            id,
            fieldsToSave
          )
        }

        if (editChanges.length > 0) {
          const user = await db('users').where({ id: userId }).first('name', 'email')
          const operatorName = user?.name || user?.email || userId
          const editReason =
            typeof body.editReason === 'string' && body.editReason.trim()
              ? body.editReason.trim()
              : null

          await insertMonthlyPaymentRequestEditLogFactory({ db: projectDb })({
            measurementId: id,
            projectId,
            operatorId: userId,
            operatorName,
            editReason,
            changes: editChanges
          })
        }
      } else {
        const calculatedAmts = await calculatePaymentRequestAmounts(projectDb, id)
        const roundMoney = (val: unknown) => {
          const num = Number(val || 0)
          return Number.isFinite(num) ? Math.round(num * 100) / 100 : 0
        }

        const roles = [
          'contractor',
          'supervision',
          'headquarters',
          'investment',
          'contract',
          'leader'
        ] as const

        const changedRoles = new Set<
          | 'contractor'
          | 'supervision'
          | 'headquarters'
          | 'investment'
          | 'contract'
          | 'leader'
        >()
        const amtChangedRoles = new Set<
          | 'contractor'
          | 'supervision'
          | 'headquarters'
          | 'investment'
          | 'contract'
          | 'leader'
        >()
        for (const role of roles) {
          const opinionKey = `req${role.charAt(0).toUpperCase() + role.slice(1)}Opinion`
          const payAmtKey = `${role}PayAmt` as keyof typeof calculatedAmts

          let hasChange = false
          if (opinionKey in body) {
            const bodyVal = (body[opinionKey] || '').trim()
            const dbVal = ((existing as any)?.[opinionKey] || '').trim()
            if (bodyVal !== dbVal) {
              hasChange = true
            }
          }

          if (payAmtKey in body) {
            const existingRaw = (existing as any)?.[payAmtKey]
            const effectiveAmt =
              existingRaw === null || existingRaw === undefined
                ? roundMoney(calculatedAmts[payAmtKey])
                : roundMoney(existingRaw)
            const bodyAmt = roundMoney(body[payAmtKey])
            if (bodyAmt !== effectiveAmt) {
              hasChange = true
              amtChangedRoles.add(role)
            }
          }

          if (hasChange) {
            changedRoles.add(role)
          }
        }

        if (changedRoles.size > 0) {
          let hasPermission = false
          let firstError: any = null

          for (const role of changedRoles) {
            try {
              await checkWritePermission(projectDb, id, userId, role, isServerAdmin)
              hasPermission = true
            } catch (err) {
              if (!firstError) {
                firstError = err
              }
            }
          }

          if (!hasPermission) {
            throw firstError || new BadRequestError('没有权限修改数据')
          }

          for (const role of changedRoles) {
            const opinionKey = `req${
              role.charAt(0).toUpperCase() + role.slice(1)
            }Opinion`
            const dateKey = `req${role.charAt(0).toUpperCase() + role.slice(1)}Date`
            const payAmtKey = `${role}PayAmt` as keyof typeof calculatedAmts

            if (opinionKey in body) fieldsToSave[opinionKey] = body[opinionKey]
            fieldsToSave[dateKey] = new Date()

            if (amtChangedRoles.has(role) && payAmtKey in body) {
              const bodyAmt = roundMoney(body[payAmtKey])
              const calcAmt = roundMoney(calculatedAmts[payAmtKey])
              fieldsToSave[payAmtKey] = bodyAmt === calcAmt ? null : bodyAmt
            }
          }
        }

        updated = await upsertMonthlyPaymentRequestsFactory({ db: projectDb })(
          id,
          fieldsToSave
        )
      }

      let requestAttachments: Array<{ blobId: string; name: string }> = []
      if (
        updated &&
        Array.isArray(updated.requestAttachments) &&
        updated.requestAttachments.length > 0
      ) {
        const blobIds = updated.requestAttachments
        const blobs = await projectDb('blob_storage')
          .where('streamId', projectId)
          .whereIn('id', blobIds)
          .select('id', 'fileName')
        requestAttachments = blobIds.map((bid: string) => {
          const b = blobs.find((x: any) => x.id === bid)
          return { blobId: bid, name: b ? b.fileName : bid }
        })
      }

      const latestAmts = await calculatePaymentRequestAmounts(projectDb, id)
      const { contractAmount, lastCumulativePayment } =
        await calculateContractAndCumulativePayment(projectDb, projectId, id)
      const getFinalAmt = (detailsVal: any, defaultVal: number) => {
        if (detailsVal === null || detailsVal === undefined) {
          return defaultVal
        }
        return Number(detailsVal)
      }

      return res.status(200).json(
        updated
          ? {
              ...updated,
              requestAttachments,
              contractAmount,
              lastCumulativePayment,
              contractorPayAmt: getFinalAmt(
                updated.contractorPayAmt,
                latestAmts.contractorPayAmt
              ),
              supervisionPayAmt: getFinalAmt(
                updated.supervisionPayAmt,
                latestAmts.supervisionPayAmt
              ),
              headquartersPayAmt: getFinalAmt(
                updated.headquartersPayAmt,
                latestAmts.headquartersPayAmt
              ),
              investmentPayAmt: getFinalAmt(
                updated.investmentPayAmt,
                latestAmts.investmentPayAmt
              ),
              contractPayAmt: getFinalAmt(
                updated.contractPayAmt,
                latestAmts.contractPayAmt
              ),
              leaderPayAmt: getFinalAmt(updated.leaderPayAmt, latestAmts.leaderPayAmt)
            }
          : null
      )
    }
  )

  app.get(
    '/api/v1/projects/:projectId/monthly-measurements/:id/payment-requests/edit-logs',
    authMiddlewareCreator(streamReadPermissionsPipelineFactory({ getStream })),
    async (req: Request, res: Response) => {
      const { projectId, id } = req.params
      const projectDb = await getProjectDbClient({ projectId })
      const items = await getMonthlyPaymentRequestEditLogsFactory({ db: projectDb })(id)
      return res.status(200).json({ items })
    }
  )

  // 10. GET/PATCH 子清单树形明细填报
  app.get(
    '/api/v1/projects/:projectId/monthly-measurements/:id/detail-items',
    authMiddlewareCreator(streamReadPermissionsPipelineFactory({ getStream })),
    async (req: Request, res: Response) => {
      const { projectId, id } = req.params
      const projectDb = await getProjectDbClient({ projectId })

      const [measurement, items] = await Promise.all([
        getMonthlyMeasurementByIdFactory({ db: projectDb })(id),
        getMonthlyMeasurementItemsFactory({ db: projectDb })(id)
      ])
      if (!measurement) {
        return res.status(404).json({ error: '月度验工不存在' })
      }

      const allAcceptanceIds = Array.from(
        new Set(
          items.flatMap((item: any) => item.sourceAcceptanceIds || []).filter(Boolean)
        )
      )

      let acceptances: any[] = []
      if (allAcceptanceIds.length > 0) {
        acceptances = await projectDb('quality_acceptance_forms')
          .whereIn('id', allAcceptanceIds)
          .select(
            'id',
            'name',
            'code',
            'inspectionLotNumber',
            'acceptancePart',
            'reviewStatus',
            'actualFinishDate',
            'workVolume',
            'inspector'
          )
      }

      const userIds = Array.from(
        new Set(acceptances.map((a: any) => a.inspector).filter(Boolean))
      )
      let users: any[] = []
      if (userIds.length > 0) {
        users = await db('users').whereIn('id', userIds).select('id', 'name')
      }
      const userMap = new Map<string, string>(users.map((u: any) => [u.id, u.name]))

      const acceptancesWithInspectorName = acceptances.map((a: any) => ({
        ...a,
        inspectorName: userMap.get(a.inspector) || a.inspector || ''
      }))

      const acceptanceMap = new Map<string, any>()
      for (const a of acceptancesWithInspectorName) {
        acceptanceMap.set(a.id, a)
      }

      // 获取 boq_items 上配置的合价 amount 及复核量相关数据
      const boqItems = await projectDb('boq_items')
        .where('projectId', projectId)
        .select(
          'id',
          'amount',
          'reviewPrice',
          'reviewQuantity',
          'changeQuantity',
          'reviewAmount'
        )

      const toNum = (val: unknown): number | null => {
        if (val === null || val === undefined || val === '') return null
        const n = Number(val)
        return Number.isNaN(n) ? null : n
      }

      const boqInfoMap = new Map<
        string,
        {
          amount: number | null
          reviewPrice: number | null
          reviewQuantity: number | null
          changeQuantity: number | null
          totalQuantityWithChanges: number | null
          reviewAmount: number | null
        }
      >()
      for (const boq of boqItems) {
        const amount = toNum(boq.amount)
        const reviewPrice = toNum(boq.reviewPrice)
        const reviewQuantity = toNum(boq.reviewQuantity)
        const changeQuantity = toNum(boq.changeQuantity)
        const totalQuantityWithChanges =
          reviewQuantity !== null || changeQuantity !== null
            ? Number(((reviewQuantity ?? 0) + (changeQuantity ?? 0)).toFixed(6))
            : null
        let reviewAmount = toNum(boq.reviewAmount)
        if (
          reviewAmount === null &&
          reviewPrice !== null &&
          totalQuantityWithChanges !== null
        ) {
          reviewAmount = Number((reviewPrice * totalQuantityWithChanges).toFixed(2))
        }

        boqInfoMap.set(boq.id, {
          amount,
          reviewPrice,
          reviewQuantity,
          changeQuantity,
          totalQuantityWithChanges,
          reviewAmount
        })
      }

      const payload = items.map((item: any) => {
        const itemAcceptanceIds = Array.isArray(item.sourceAcceptanceIds)
          ? item.sourceAcceptanceIds
          : []
        const itemAcceptances = itemAcceptanceIds
          .map((id: string) => acceptanceMap.get(id))
          .filter(Boolean)

        const boqInfo = boqInfoMap.get(item.boqItemId)

        return {
          ...item,
          measuredQtyDefault: item.isSummaryRow ? 0 : Number(item.measuredQty || 0),
          sourceAcceptanceIds: itemAcceptanceIds,
          sourceAcceptances: item.isSummaryRow ? [] : itemAcceptances,
          lastCumulativeQty: item.lastCumulativeQty || 0,
          yearlyCumulativeQty: item.yearlyCumulativeQty || 0,
          boqAmount: boqInfo?.amount ?? null,
          reviewPrice: boqInfo?.reviewPrice ?? null,
          reviewQuantity: boqInfo?.reviewQuantity ?? null,
          changeQuantity: boqInfo?.changeQuantity ?? null,
          totalQuantityWithChanges: boqInfo?.totalQuantityWithChanges ?? null,
          reviewAmount: boqInfo?.reviewAmount ?? null
        }
      })

      return res.status(200).json(payload)
    }
  )

  app.patch(
    '/api/v1/projects/:projectId/monthly-measurements/:id/detail-items',
    authMiddlewareCreator(streamReadPermissionsPipelineFactory({ getStream })),
    async (req: Request, res: Response) => {
      const { projectId, id } = req.params
      const userId = req.context.userId!
      const projectDb = await getProjectDbClient({ projectId })
      const items = req.body.items || []

      if (!items.length) {
        return res.status(400).json({ error: '修改项列表为空' })
      }

      // 根据要修改的字段，进行权限和流程节点校验
      const boqItemIds = items.map((it: any) => it.boqItemId).filter(Boolean)
      const existingItems = await projectDb('monthly_measurement_items')
        .where('measurementId', id)
        .whereIn('boqItemId', boqItemIds)

      const existingMap = new Map<string, any>(
        existingItems.map((it: any) => [it.boqItemId, it])
      )

      // 备注统一裁剪并限制长度，避免超长写入
      const normalizeRemark = (value: unknown) => {
        const text = String(value ?? '').trim()
        return text ? text.slice(0, 255) : null
      }

      const fieldRoleMap = [
        { key: 'contractorQty', role: 'contractor' as const },
        { key: 'supervisionQty', role: 'supervision' as const },
        { key: 'headquartersQty', role: 'headquarters' as const },
        { key: 'investmentQty', role: 'investment' as const },
        { key: 'contractorPayAmt', role: 'contractor' as const },
        { key: 'investmentPayAmt', role: 'investment' as const },
        { key: 'contractPayAmt', role: 'contract' as const },
        { key: 'leaderPayAmt', role: 'leader' as const }
      ]

      const changedRoles = new Set<(typeof fieldRoleMap)[number]['role']>()
      const affectedPaymentRoles = new Set<PaymentRequestAmountRole>()

      for (const item of items) {
        const boqItemId = item.boqItemId
        if (!boqItemId) continue
        const prev = existingMap.get(boqItemId) || {}

        for (const { key, role } of fieldRoleMap) {
          if (key in item) {
            const nextVal = Number(item[key] || 0)
            const prevVal = Number(prev[key] || 0)
            if (nextVal !== prevVal) {
              changedRoles.add(role)
              affectedPaymentRoles.add(role)
              if (key === 'investmentQty') {
                affectedPaymentRoles.add('contract')
                affectedPaymentRoles.add('leader')
              }
            }
          }
        }
      }

      if (changedRoles.size > 0) {
        let hasPermission = false
        let firstError: any = null

        for (const role of changedRoles) {
          try {
            await checkWritePermission(
              projectDb,
              id,
              userId,
              role,
              isServerAdminRole(req) || hasServerAdminOverride(req)
            )
            hasPermission = true
            break
          } catch (err) {
            if (!firstError) {
              firstError = err
            }
          }
        }

        if (!hasPermission) {
          throw firstError || new BadRequestError('没有权限修改数据')
        }
      }

      // 备注与角色列无关：流程结束前，当前节点审批人（草稿期为创建人所在节点）均可填写
      const remarkChanged = items.some((item: any) => {
        if (!Object.prototype.hasOwnProperty.call(item, 'remark')) return false
        const prev = existingMap.get(item.boqItemId) || {}
        return normalizeRemark(item.remark) !== normalizeRemark(prev.remark)
      })

      if (remarkChanged) {
        await checkEditableBeforeFlowEnd(
          projectDb,
          id,
          userId,
          isServerAdminRole(req) || hasServerAdminOverride(req)
        )
      }

      const itemsToUpdate = items.map((item: any) => {
        if (!Object.prototype.hasOwnProperty.call(item, 'remark')) return item
        return { ...item, remark: normalizeRemark(item.remark) }
      })

      await updateMonthlyMeasurementItemsBatchFactory({ db: projectDb })(
        id,
        itemsToUpdate
      )

      if (affectedPaymentRoles.size > 0) {
        await clearStalePaymentRequestAmounts(
          projectDb,
          id,
          Array.from(affectedPaymentRoles)
        )
        if (affectedPaymentRoles.has('leader')) {
          await syncInterimPayProgress(projectDb, id)
        }
      }

      // 更新主表更新时间
      await projectDb('monthly_measurements')
        .where('id', id)
        .update({ updatedAt: new Date() })

      return res.status(200).json({ success: true })
    }
  )

  // 10.1 解除月度验工与质量验收的关联接口 (开始节点删除质量验收)
  app.delete(
    '/api/v1/projects/:projectId/monthly-measurements/:id/quality-acceptance/:acceptanceId',
    authMiddlewareCreator(streamReadPermissionsPipelineFactory({ getStream })),
    async (req: Request, res: Response) => {
      const { projectId, id, acceptanceId } = req.params
      const userId = req.context.userId!
      const projectDb = await getProjectDbClient({ projectId })

      // 1. 获取并校验月度验工是否存在
      const measurement = await getMonthlyMeasurementByIdFactory({ db: projectDb })(id)
      if (!measurement) {
        return res.status(404).json({ error: '月度验工不存在' })
      }
      assertRecordCreatorOrAdmin({
        creatorId: measurement.creator,
        userId,
        isAdmin: isServerAdminRole(req),
        message: '仅单据创建人或管理员可删除月度验工'
      })

      // 2. 校验流程节点：只有处于 START（草稿/开始）状态才可以删除
      const binding = await db('approval_flow_bindings')
        .where('subjectKey', `monthly_measurements:${id}`)
        .select('status')
        .first()
      const currentStatus = binding
        ? binding.status
        : measurement.approveStatus || 'START'
      if (currentStatus !== 'START') {
        throw new BadRequestError('仅在月度验工开始（草稿）节点支持删除关联的质量验收')
      }

      // 3. 校验当前用户是否有 contractor（草稿期修改）权限
      await checkWritePermission(
        projectDb,
        id,
        userId,
        'contractor',
        isServerAdminRole(req) || hasServerAdminOverride(req)
      )

      // 4. 获取要解除的质量验收表单并确认已被当前验工单占用
      const form = await projectDb('quality_acceptance_forms')
        .where('id', acceptanceId)
        .first()
      if (!form) {
        return res.status(404).json({ error: '质量验收不存在' })
      }
      if (form.occupiedMeasurementId !== id) {
        throw new BadRequestError('该质量验收未被此月度验工单关联')
      }

      const boqItemId = form.boqItemId
      if (!boqItemId) {
        throw new BadRequestError('该质量验收未关联 BOQ 清单项')
      }

      // 5. 查找月度验工对应的明细行记录
      const mmItem = await projectDb('monthly_measurement_items')
        .where({ measurementId: id, boqItemId })
        .first()
      if (!mmItem) {
        throw new BadRequestError('未找到对应的月度验工明细记录')
      }

      // 6. 从关联列表中剔除，重新计算辅助验工量
      const oldIds = Array.isArray(mmItem.sourceAcceptanceIds)
        ? mmItem.sourceAcceptanceIds
        : []
      const newIds = oldIds.filter((x: string) => x !== acceptanceId)

      let newMeasuredQty = 0
      if (newIds.length > 0) {
        const remainingForms = await projectDb('quality_acceptance_forms')
          .whereIn('id', newIds)
          .select('workVolume')
        newMeasuredQty = remainingForms.reduce(
          (acc: number, f: any) => acc + Number(f.workVolume || 0),
          0
        )
      }

      // 7. 在事务中执行解除关联并重新保存明细项数据
      await projectDb.transaction(async (trx) => {
        // 释放该质量验收单的占用，重置 occupiedMeasurementId 和 approveStatus
        await trx('quality_acceptance_forms').where('id', acceptanceId).update({
          occupiedMeasurementId: null,
          approveStatus: null,
          updatedAt: new Date()
        })

        // 更新明细项数据（重算 measuredQty 并且同步将各角色完成数重置为 measuredQty）
        await trx('monthly_measurement_items').where({ id: mmItem.id }).update({
          sourceAcceptanceIds: newIds,
          measuredQty: newMeasuredQty,
          contractorQty: newMeasuredQty,
          supervisionQty: newMeasuredQty,
          headquartersQty: newMeasuredQty,
          investmentQty: newMeasuredQty,
          updatedAt: new Date()
        })

        await clearStalePaymentRequestAmounts(trx, id, ALL_PAYMENT_REQUEST_ROLES)
        await syncInterimPayProgress(trx, id)

        // 更新主表更新时间以触发详情刷新
        await trx('monthly_measurements')
          .where('id', id)
          .update({ updatedAt: new Date() })
      })

      return res.status(200).json({ success: true })
    }
  )

  // 11. 分类工程金额聚合查询接口
  app.get(
    '/api/v1/projects/:projectId/monthly-measurements/:id/aggregated-items',
    authMiddlewareCreator(streamReadPermissionsPipelineFactory({ getStream })),
    async (req: Request, res: Response) => {
      const { projectId, id } = req.params
      const level = String(req.query.level || 'category')
        .trim()
        .toLowerCase()
      const projectDb = await getProjectDbClient({ projectId })

      const [measurement, currentItems] = await Promise.all([
        getMonthlyMeasurementByIdFactory({ db: projectDb })(id),
        getMonthlyMeasurementItemsFactory({ db: projectDb })(id)
      ])
      if (!measurement) {
        return res.status(404).json({ error: '月度验工不存在' })
      }

      // 获取当前年
      const currentYear = dayjs(Number(measurement.baseDate)).year()

      // 提前查询 boq_items 表以获取每个 item 的 amount 字段及复核量数据
      const boqItems = await projectDb('boq_items')
        .where('projectId', projectId)
        .select(
          'id',
          'type',
          'parentId',
          'amount',
          'price',
          'reviewPrice',
          'reviewQuantity',
          'changeQuantity',
          'reviewAmount'
        )
      const boqTypeMap = new Map<string, string>()
      const boqContractAmountMap = new Map<string, number>()
      const boqReviewPriceMap = new Map<string, number>()

      const toNum = (val: unknown): number | null => {
        if (val === null || val === undefined || val === '') return null
        const n = Number(val)
        return Number.isNaN(n) ? null : n
      }

      for (const boq of boqItems) {
        boqTypeMap.set(boq.id, boq.type)
        const rPrice = toNum(boq.reviewPrice) ?? toNum(boq.price) ?? 0
        boqReviewPriceMap.set(boq.id, rPrice)

        const boqAmt = toNum(boq.amount)
        if (boqAmt !== null) {
          boqContractAmountMap.set(boq.id, boqAmt)
        }
      }

      // 2. 自底向上金额聚合计算
      const itemMap = new Map<
        string,
        {
          record: any
          children: string[]
          contractAmount: number
          contractorAmount: number
          supervisionAmount: number
          headquartersAmount: number
          investmentAmount: number
          contractorPayAmt: number
          investmentPayAmt: number
          contractPayAmt: number
          leaderPayAmt: number
          historyCumulative: number
          historyYearly: number
          historyPay: number
          sourceAcceptanceIds: Set<string>
        }
      >()

      for (const item of currentItems) {
        itemMap.set(item.boqItemId, {
          record: item,
          children: [],
          contractAmount: 0,
          contractorAmount: 0,
          supervisionAmount: 0,
          headquartersAmount: 0,
          investmentAmount: 0,
          contractorPayAmt: 0,
          investmentPayAmt: 0,
          contractPayAmt: 0,
          leaderPayAmt: 0,
          historyCumulative: 0,
          historyYearly: 0,
          historyPay: 0,
          sourceAcceptanceIds: new Set<string>(
            Array.isArray(item.sourceAcceptanceIds) ? item.sourceAcceptanceIds : []
          )
        })
      }

      for (const item of currentItems) {
        if (item.boqParentId && itemMap.has(item.boqParentId)) {
          itemMap.get(item.boqParentId)!.children.push(item.boqItemId)
        }
      }

      const round2 = (num: number) => Math.round(num * 100) / 100

      const calculateAmounts = (boqItemId: string) => {
        const node = itemMap.get(boqItemId)
        if (!node) return

        if (!node.record.isSummaryRow) {
          const price = Number(node.record.price || 0)
          const reviewPrice =
            boqReviewPriceMap.get(node.record.boqItemId) ?? (price > 0 ? price : 0)

          // 合同价使用清单原始合同价或合同工程量*合同单价
          const boqAmt = boqContractAmountMap.get(node.record.boqItemId)
          if (boqAmt !== undefined && boqAmt !== null) {
            node.contractAmount = round2(boqAmt)
          } else {
            node.contractAmount = preciseMul(node.record.pendingTotalQty || 0, price)
          }

          node.contractorAmount = preciseMul(
            node.record.contractorQty || 0,
            reviewPrice
          )
          node.supervisionAmount = preciseMul(
            node.record.supervisionQty || 0,
            reviewPrice
          )
          node.headquartersAmount = preciseMul(
            node.record.headquartersQty || 0,
            reviewPrice
          )
          node.investmentAmount = preciseMul(
            node.record.investmentQty || 0,
            reviewPrice
          )
          node.contractorPayAmt = round2(Number(node.record.contractorPayAmt || 0))
          node.investmentPayAmt = round2(Number(node.record.investmentPayAmt || 0))
          node.contractPayAmt = round2(Number(node.record.contractPayAmt || 0))
          node.leaderPayAmt = round2(Number(node.record.leaderPayAmt || 0))

          node.historyCumulative = preciseMul(
            node.record.lastCumulativeQty || 0,
            reviewPrice
          )
          node.historyYearly = preciseMul(
            node.record.yearlyCumulativeQty || 0,
            reviewPrice
          )
          node.historyPay = round2(Number(node.record.lastCumulativePay || 0))
          return
        }

        for (const childId of node.children) {
          calculateAmounts(childId)
          const child = itemMap.get(childId)
          if (child) {
            node.contractAmount = preciseAdd(node.contractAmount, child.contractAmount)
            node.contractorAmount = preciseAdd(
              node.contractorAmount,
              child.contractorAmount
            )
            node.supervisionAmount = preciseAdd(
              node.supervisionAmount,
              child.supervisionAmount
            )
            node.headquartersAmount = preciseAdd(
              node.headquartersAmount,
              child.headquartersAmount
            )
            node.investmentAmount = preciseAdd(
              node.investmentAmount,
              child.investmentAmount
            )
            node.contractorPayAmt = preciseAdd(
              node.contractorPayAmt,
              child.contractorPayAmt
            )
            node.investmentPayAmt = preciseAdd(
              node.investmentPayAmt,
              child.investmentPayAmt
            )
            node.contractPayAmt = preciseAdd(node.contractPayAmt, child.contractPayAmt)
            node.leaderPayAmt = preciseAdd(node.leaderPayAmt, child.leaderPayAmt)
            node.historyCumulative = preciseAdd(
              node.historyCumulative,
              child.historyCumulative
            )
            node.historyYearly = preciseAdd(node.historyYearly, child.historyYearly)
            node.historyPay = preciseAdd(node.historyPay, child.historyPay)
            if (child.sourceAcceptanceIds) {
              for (const id of child.sourceAcceptanceIds) {
                node.sourceAcceptanceIds.add(id)
              }
            }
          }
        }
      }

      for (const item of currentItems) {
        if (!item.boqParentId || !itemMap.has(item.boqParentId)) {
          calculateAmounts(item.boqItemId)
        }
      }

      // 3. 根据不同页面需要，输出不同聚合层级
      const hasCategory = currentItems.some(
        (item) => boqTypeMap.get(item.boqItemId) === 'CATEGORY'
      )
      const aggregatedDisplayItems = currentItems.filter((item) => {
        if (level === 'section' && hasCategory) {
          const type = boqTypeMap.get(item.boqItemId)
          const parentType = item.boqParentId ? boqTypeMap.get(item.boqParentId) : null
          return type === 'SECTION' && parentType === 'CATEGORY'
        }
        if (hasCategory) {
          return boqTypeMap.get(item.boqItemId) === 'CATEGORY'
        }
        return !item.boqParentId
      })

      const result = aggregatedDisplayItems.map((item) => {
        const sums = itemMap.get(item.boqItemId)!
        const cumulativeAmount = preciseAdd(
          sums.historyCumulative,
          sums.investmentAmount
        )
        const yearlyAmount = preciseAdd(sums.historyYearly, sums.investmentAmount)
        const cumulativeRate =
          sums.contractAmount > 0
            ? Math.round((cumulativeAmount / sums.contractAmount) * 10000) / 100
            : 0

        const groupBoqItemId =
          level === 'section' && hasCategory ? item.boqParentId || null : null
        const groupRecord = groupBoqItemId ? itemMap.get(groupBoqItemId)?.record : null

        return {
          boqItemId: item.boqItemId,
          boqCode: item.boqCode,
          boqName: item.boqName,
          boqParentId: item.boqParentId,
          boqDepth: item.boqDepth,
          isSummaryRow: item.isSummaryRow,
          boqType: boqTypeMap.get(item.boqItemId) || null,
          groupBoqItemId,
          groupBoqCode: groupRecord?.boqCode || null,
          groupBoqName: groupRecord?.boqName || null,
          contractAmount: round2(sums.contractAmount),
          contractorAmount: round2(sums.contractorAmount),
          supervisionAmount: round2(sums.supervisionAmount),
          headquartersAmount: round2(sums.headquartersAmount),
          investmentAmount: round2(sums.investmentAmount),
          contractorPayAmt: round2(sums.contractorPayAmt),
          investmentPayAmt: round2(sums.investmentPayAmt),
          contractPayAmt: round2(sums.contractPayAmt),
          leaderPayAmt: round2(sums.leaderPayAmt),
          cumulativeAmount: round2(cumulativeAmount),
          yearlyAmount: round2(yearlyAmount),
          cumulativeRate,
          lastCumulativePay: round2(sums.historyPay),
          sourceAcceptanceIds: Array.from(sums.sourceAcceptanceIds),
          remark: item.remark
        }
      })

      return res.status(200).json(result)
    }
  )

  // 12. 送审接口，二次确认后触发，启动流程实例
  app.post(
    '/api/v1/projects/:projectId/monthly-measurements/:id/submit',
    authMiddlewareCreator(streamReadPermissionsPipelineFactory({ getStream })),
    async (req: Request, res: Response) => {
      const { projectId, id } = req.params
      const userId = req.context.userId
      if (!userId) {
        throw new UnauthorizedError('User not authenticated.')
      }

      const projectDb = await getProjectDbClient({ projectId })
      const existing = await getMonthlyMeasurementByIdFactory({ db: projectDb })(id)
      if (!existing) {
        return res.status(404).json({ error: '月度验工不存在' })
      }
      assertRecordCreatorOrAdmin({
        creatorId: existing.creator,
        userId,
        isAdmin: isServerAdminRole(req),
        message: '仅单据创建人或管理员可发起月度验工审核'
      })

      // 校验关联的审批绑定
      const binding = await db('approval_flow_bindings')
        .where('subjectKey', `monthly_measurements:${id}`)
        .select('id', 'status')
        .first()

      const currentStatus = binding ? binding.status : existing.approveStatus || 'START'
      if (currentStatus === 'IN_REVIEW' || currentStatus === 'APPROVED') {
        throw new BadRequestError('已送审，无需重复送审')
      }

      const measurementItems = await getMonthlyMeasurementItemsFactory({
        db: projectDb
      })(id)
      const linkedAcceptanceIds = Array.from(
        new Set(
          measurementItems
            .flatMap((it: any) =>
              Array.isArray(it.sourceAcceptanceIds) ? it.sourceAcceptanceIds : []
            )
            .filter(Boolean)
        )
      )
      if (linkedAcceptanceIds.length > 0) {
        const unapprovedForm = await projectDb('quality_acceptance_forms')
          .whereIn('id', linkedAcceptanceIds)
          .andWhere((qb) => {
            qb.whereNull('reviewStatus').orWhereNot('reviewStatus', 'APPROVED')
          })
          .select('id')
          .first()
        if (unapprovedForm) {
          throw new BadRequestError(
            '存在未审核通过的关联质量验收单，仅审核通过的质量验收单可参与月度验工'
          )
        }
      }

      if (currentStatus === 'RETURNED' && binding) {
        const resubmitApprovalBinding = resubmitApprovalBindingFactory({ db })
        const result = await resubmitApprovalBinding({
          bindingId: binding.id,
          formData: {
            formTable: 'monthly_measurements',
            formId: id,
            projectId
          },
          comment: (req.body.remark as string)?.trim() || '重新送审',
          actorUserId: userId
        })

        // 更新主表状态
        await projectDb('monthly_measurements').where('id', id).update({
          flowInstanceId: result.currentInstanceId,
          approveStatus: 'PENDING',
          updatedAt: new Date()
        })

        return res
          .status(200)
          .json({ success: true, instanceId: result.currentInstanceId })
      }

      const getActiveByCategory = getActiveApprovalFlowByCategoryFactory({ db })
      const activeDef = await getActiveByCategory({
        projectId,
        category: 'MONTHLY_INSPECTION'
      })
      if (!activeDef) {
        throw new BadRequestError(
          '未找到已启用的月度验工审批流程，请先到项目设置中启用'
        )
      }

      const requestedTemplateId =
        typeof req.body?.templateId === 'string' ? req.body.templateId.trim() : ''
      if (requestedTemplateId && requestedTemplateId !== activeDef.templateId) {
        throw new BadRequestError(
          '当前启用的月度验工审批流程版本已变更，请重新发起送审'
        )
      }

      const templateId = requestedTemplateId || activeDef.templateId

      const submitApprovalBinding = submitApprovalBindingFactory({ db })
      const result = await submitApprovalBinding({
        projectId,
        subjectType: 'FORM_RECORD',
        subjectId: id,
        subjectTable: 'monthly_measurements',
        definitionId: activeDef.id,
        formData: {
          formTable: 'monthly_measurements',
          formId: id,
          projectId
        },
        comment: (req.body.remark as string)?.trim() || '送审',
        actorUserId: userId
      })

      // 更新主表状态
      await projectDb('monthly_measurements').where('id', id).update({
        flowInstanceId: result.currentInstanceId,
        approveStatus: 'PENDING',
        updatedAt: new Date()
      })

      return res
        .status(200)
        .json({ success: true, instanceId: result.currentInstanceId })
    }
  )

  // 12.2 同步数据到预算系统接口
  app.post(
    '/api/v1/projects/:projectId/monthly-measurements/:id/sync-preview',
    authMiddlewareCreator(streamReadPermissionsPipelineFactory({ getStream })),
    async (req: Request, res: Response) => {
      const { projectId, id } = req.params
      const { type } = req.body || {}
      const projectDb = await getProjectDbClient({ projectId })

      const allowedTypes = ['settlement', 'paymentDetail', 'paymentPool']
      if (!allowedTypes.includes(type)) {
        return res.status(400).json({ error: '无效的同步类型参数' })
      }

      try {
        const preview = await getBudgetSyncPreview({
          type,
          projectId,
          measurementId: id,
          db,
          projectDb
        })

        return res.status(200).json({
          type,
          method: 'POST',
          url: preview.url,
          body: preview.requestBody
        })
      } catch (err: any) {
        return res.status(400).json({ error: err.message || '生成同步预览失败' })
      }
    }
  )

  // 12.3 同步数据到预算系统接口
  app.post(
    '/api/v1/projects/:projectId/monthly-measurements/:id/sync',
    authMiddlewareCreator(streamReadPermissionsPipelineFactory({ getStream })),
    async (req: Request, res: Response) => {
      const { projectId, id } = req.params
      const { type } = req.body || {}
      const projectDb = await getProjectDbClient({ projectId })

      const allowedTypes = ['settlement', 'paymentDetail', 'paymentPool']
      if (!allowedTypes.includes(type)) {
        return res.status(400).json({ error: '无效的同步类型参数' })
      }

      // 获取当前单据
      const measurement = await projectDb('monthly_measurements')
        .where('id', id)
        .first()
      if (!measurement) {
        return res.status(404).json({ error: '月度验工不存在' })
      }

      // 1. 设置 LOADING 状态
      const statusField =
        type === 'settlement'
          ? 'syncStatusSettlement'
          : type === 'paymentDetail'
          ? 'syncStatusPaymentDetail'
          : 'syncStatusPaymentPool'
      const errorField =
        type === 'settlement'
          ? 'syncErrorSettlement'
          : type === 'paymentDetail'
          ? 'syncErrorPaymentDetail'
          : 'syncErrorPaymentPool'

      await projectDb('monthly_measurements')
        .where('id', id)
        .update({
          [statusField]: 'LOADING',
          [errorField]: null,
          updatedAt: new Date()
        })

      try {
        let result
        if (type === 'settlement') {
          result = await syncSettlementInfoToBudget({
            projectId,
            measurementId: id,
            db,
            projectDb
          })
        } else if (type === 'paymentDetail') {
          result = await syncIntermediatePaymentInfoToBudget({
            projectId,
            measurementId: id,
            db,
            projectDb
          })
        } else {
          result = await syncPaymentPoolToBudget({
            projectId,
            measurementId: id,
            db,
            projectDb
          })
        }

        // 2. 同步成功，设置 SUCCESS 状态
        await projectDb('monthly_measurements')
          .where('id', id)
          .update({
            [statusField]: 'SUCCESS',
            updatedAt: new Date()
          })

        return res.status(200).json(result)
      } catch (err: any) {
        console.error(`Sync to budget system failed for ${type}:`, err)
        // 3. 同步失败，设置 ERROR 状态并记录错误日志
        await projectDb('monthly_measurements')
          .where('id', id)
          .update({
            [statusField]: 'ERROR',
            [errorField]: err.message || '同步失败',
            updatedAt: new Date()
          })
        return res.status(400).json({ error: err.message || '同步失败' })
      }
    }
  )

  // -------------------------------------------------------------
  // 安全文明措施费 (Safety Measures) REST APIs
  // -------------------------------------------------------------

  // 由月度验工自动生成的隐藏记录：对外完全隐藏，不可编辑/删除/送审。
  // 它只作为安全文明措施费"累计完成数"的数据来源。
  const assertSafetyMeasureNotAutoGenerated = async (
    projectDb: Knex,
    measureId: string
  ) => {
    const row = await projectDb('safety_measures')
      .where('id', measureId)
      .select('sourceMeasurementId')
      .first()
    if (row?.sourceMeasurementId) {
      throw new BadRequestError(
        '该安全文明措施费由月度验工自动生成，不支持编辑、删除或送审'
      )
    }
  }

  const checkSafetyWritePermission = async (
    projectDb: any,
    measureId: string,
    userId: string,
    requiredRole:
      | 'contractor'
      | 'supervision'
      | 'supervision_approver'
      | 'headquarters'
      | 'headquarters_approver'
      | 'engineering'
      | 'engineering_approver'
      | 'contract',
    isAdmin = false
  ) => {
    const measure = await projectDb('safety_measures').where('id', measureId).first()
    if (!measure) {
      throw new BadRequestError('安全文明措施费单据不存在')
    }

    const normalizedStatus = normalizeApprovalStatus(measure.approveStatus)
    const isDraft =
      !measure.approveStatus ||
      normalizedStatus === 'START' ||
      normalizedStatus === 'RETURNED'
    if (isDraft) {
      assertRecordCreatorOrAdmin({
        creatorId: measure.creator,
        userId,
        isAdmin,
        message: '仅单据创建人或管理员可编辑安全文明措施费'
      })
      if (requiredRole === 'contractor') {
        return true
      }
      throw new BadRequestError('草稿期仅允许施工单位填报数据')
    }

    if (measure.flowInstanceId) {
      const pendingStep = await db('approval_flow_instance_steps')
        .where('instanceId', measure.flowInstanceId)
        .andWhere('status', 'PENDING')
        .orderBy('stepIndex', 'asc')
        .first()

      if (!pendingStep) {
        throw new BadRequestError('当前无可编辑的审批流节点')
      }

      if (isStartStepRow(pendingStep)) {
        assertRecordCreatorOrAdmin({
          creatorId: measure.creator,
          userId,
          isAdmin,
          message: '仅单据创建人或管理员可在退回开始节点后编辑安全文明措施费'
        })
      } else if (
        !isAdmin &&
        pendingStep.approverIds &&
        pendingStep.approverIds.length > 0 &&
        !pendingStep.approverIds.includes(userId)
      ) {
        throw new BadRequestError('您不是当前步骤的审批负责人')
      }

      const stepName = (pendingStep.name || '').trim()
      const matchRole = (role: string) => {
        if (role === 'supervision') {
          return (
            stepName.includes('项目经理') ||
            stepName.includes('安全监理') ||
            (stepName.includes('监理') &&
              !stepName.includes('投资监理') &&
              !stepName.includes('总监理') &&
              !stepName.includes('专业工程师') &&
              (stepName.includes('经办') || !stepName.includes('审核')))
          )
        }
        if (role === 'supervision_approver') {
          return (
            stepName.includes('专业工程师') ||
            (stepName.includes('监理') &&
              !stepName.includes('投资监理') &&
              !stepName.includes('总监理') &&
              (stepName.includes('审核') || stepName.includes('负责人')))
          )
        }
        if (role === 'headquarters') {
          return (
            (stepName.includes('指挥部') || stepName.includes('现场指挥')) &&
            (stepName.includes('经办') || !stepName.includes('审核'))
          )
        }
        if (role === 'headquarters_approver') {
          return (
            (stepName.includes('指挥部') || stepName.includes('现场指挥')) &&
            (stepName.includes('审核') || stepName.includes('负责人'))
          )
        }
        if (role === 'engineering') {
          return (
            (stepName.includes('工管') || stepName.includes('工程管理')) &&
            (stepName.includes('经办') || !stepName.includes('审核'))
          )
        }
        if (role === 'engineering_approver') {
          return (
            (stepName.includes('工管') || stepName.includes('工程管理')) &&
            (stepName.includes('审核') || stepName.includes('负责人'))
          )
        }
        if (role === 'contract') {
          return (
            stepName.includes('总监') ||
            stepName.includes('总监理工程师') ||
            stepName.includes('合约') ||
            stepName.includes('计划合同') ||
            [
              '合约部',
              '计划合同部',
              '合约部审核',
              '计划合同部经办人',
              '合约管理部经办人',
              '合约管理部负责人'
            ].includes(stepName)
          )
        }
        if (role === 'contractor') {
          return (
            stepName.includes('施工单位') ||
            stepName.includes('发起') ||
            stepName.includes('开始') ||
            stepName.includes('送审')
          )
        }
        return false
      }

      if (requiredRole === 'contractor' && matchRole('contractor')) return true
      if (requiredRole === 'supervision' && matchRole('supervision')) return true
      if (requiredRole === 'supervision_approver' && matchRole('supervision_approver'))
        return true
      if (requiredRole === 'headquarters' && matchRole('headquarters')) return true
      if (
        requiredRole === 'headquarters_approver' &&
        matchRole('headquarters_approver')
      )
        return true
      if (requiredRole === 'engineering' && matchRole('engineering')) return true
      if (requiredRole === 'engineering_approver' && matchRole('engineering_approver'))
        return true
      if (requiredRole === 'contract' && matchRole('contract')) return true

      throw new BadRequestError(
        `当前审批步骤【${stepName}】不允许【${requiredRole}】角色修改数据`
      )
    }

    throw new BadRequestError('流程已结束，数据无法修改')
  }

  // 0. 获取项目下的清单树节段（至分部工程）
  app.get(
    '/api/v1/projects/:projectId/boq-sections',
    authMiddlewareCreator(streamReadPermissionsPipelineFactory({ getStream })),
    async (req: Request, res: Response) => {
      const { projectId } = req.params
      const projectDb = await getProjectDbClient({ projectId })
      const list = await projectDb('boq_items')
        .where('projectId', projectId)
        .whereIn('type', ['PROJECT', 'SUBPROJECT', 'CATEGORY', 'SECTION'])
        .orderBy('depth', 'asc')
        .orderBy('sortOrder', 'asc')
        .orderBy('createdAt', 'asc')
      return res.status(200).json(list)
    }
  )

  // 1. 获取安全文明措施费列表
  app.get(
    '/api/v1/projects/:projectId/safety-measures',
    authMiddlewareCreator(streamReadPermissionsPipelineFactory({ getStream })),
    async (req: Request, res: Response) => {
      const { projectId } = req.params
      const search = (req.query.search as string) || null
      const cursor = (req.query.cursor as string) || null
      const limit = req.query.limit ? parseInt(req.query.limit as string, 10) : 20

      const projectDb = await getProjectDbClient({ projectId })

      // 分页查询安全文明措施费主表
      // 排除 sourceMeasurementId 非空的记录：它们由月度验工自动生成，完全隐藏，
      // 仅参与累计金额统计（见下方 allMeasures，故意不加此过滤）
      const q = projectDb('safety_measures')
        .where('project_id', projectId)
        .whereNull('sourceMeasurementId')
        .orderBy('updatedAt', 'desc')
        .orderBy('id', 'desc')
        .limit(limit + 1)

      const approveStatus = req.query.approveStatus as string | undefined
      if (approveStatus) {
        q.andWhere('approveStatus', approveStatus)
      }

      const unoccupied = req.query.unoccupied === 'true'
      if (unoccupied) {
        q.andWhere('approveStatus', 'APPROVED')
        q.andWhere(function () {
          this.whereNotIn('id', function () {
            this.select('safetyMeasureId')
              .from('monthly_measurements')
              .whereNotNull('safetyMeasureId')
            const excludeMeasurementId = req.query.excludeMeasurementId as
              | string
              | undefined
            if (excludeMeasurementId) {
              this.andWhere('id', '!=', excludeMeasurementId)
            }
          })
        })
      }

      if (search) {
        q.andWhere((qb) => {
          qb.whereILike('code', `%${search}%`).orWhereILike('unit', `%${search}%`)
        })
      }

      if (cursor) {
        const [cursorDateRaw, cursorId] = cursor.split('|')
        if (cursorDateRaw && cursorId) {
          const cursorDate = new Date(cursorDateRaw)
          q.andWhere((w) => {
            w.where('updatedAt', '<', cursorDate).orWhere((w2) => {
              w2.where('updatedAt', '=', cursorDate).andWhere('id', '<', cursorId)
            })
          })
        }
      }

      const items = await q
      const hasMore = items.length > limit
      const trimmed = hasMore ? items.slice(0, limit) : items

      const allMeasures = await projectDb('safety_measures')
        .where('project_id', projectId)
        .select('id', 'baseDate', 'approveStatus', 'code', 'sourceMeasurementId')

      const measureTotalAmountMap = new Map<string, number>()
      for (const m of allMeasures) {
        measureTotalAmountMap.set(m.id, 0)
      }

      if (allMeasures.length > 0) {
        const allItems = await projectDb('safety_measure_items')
          .whereIn(
            'safetyMeasureId',
            allMeasures.map((m) => m.id)
          )
          .andWhere('isSummaryRow', false)
          .select(
            'safetyMeasureId',
            'contractDeptAmount',
            'engineeringAmount',
            'headquartersAmount',
            'supervisionAmount',
            'contractorAmount'
          )

        for (const it of allItems) {
          const amt =
            Number(it.contractDeptAmount) ||
            Number(it.engineeringAmount) ||
            Number(it.headquartersAmount) ||
            Number(it.supervisionAmount) ||
            Number(it.contractorAmount) ||
            0
          const currentSum = measureTotalAmountMap.get(it.safetyMeasureId) || 0
          measureTotalAmountMap.set(it.safetyMeasureId, preciseAdd(currentSum, amt))
        }
      }

      // 计算本单本期金额以及累计金额
      const itemsWithDetails = await Promise.all(
        trimmed.map(async (item) => {
          let creatorUser = null
          if (item.creator) {
            const u = await db('users')
              .where('id', item.creator)
              .select('id', 'name')
              .first()
            if (u) {
              creatorUser = { id: u.id, name: u.name }
            }
          }

          // 本期金额：直接从 Map 中读取
          const totalAmount = measureTotalAmountMap.get(item.id) || 0

          // 累计金额：统计所有满足条件的已审批通过单据金额之和
          // 由月度验工自动生成的记录（sourceMeasurementId 非空）只要已通过就计入，
          // 不看 baseDate —— 它的月份口径与手工单据不一致（月末 vs 月初），
          // 且线上服务器时区与业务时区也可能不同，靠 baseDate 排序会漏掉。
          let cumulativeAmount = 0
          for (const m of allMeasures) {
            const isAutoGenerated =
              m.sourceMeasurementId !== null && m.sourceMeasurementId !== undefined
            const isApproved =
              (m.approveStatus === 'APPROVED' || m.id === item.id) &&
              (isAutoGenerated ||
                Number(m.baseDate) < Number(item.baseDate) ||
                (Number(m.baseDate) === Number(item.baseDate) && m.code <= item.code))
            if (isApproved) {
              cumulativeAmount = preciseAdd(
                cumulativeAmount,
                measureTotalAmountMap.get(m.id) || 0
              )
            }
          }

          // 获取当前步骤负责人
          let currentStepApprovers: string[] = []
          let currentStepApproverIds: string[] = []
          let currentStepIndex: number | null = null
          let currentStepName = ''
          let actualApproveStatus = item.approveStatus || 'START'
          let actualFlowInstanceId = item.flowInstanceId

          // 检查工作流绑定
          const binding = await db('approval_flow_bindings')
            .where('subjectKey', `safety_measures:${item.id}`)
            .select('status', 'currentInstanceId')
            .first()

          if (binding) {
            actualApproveStatus = binding.status
            actualFlowInstanceId = binding.currentInstanceId
          }

          if (actualFlowInstanceId) {
            const pendingStep = await db('approval_flow_instance_steps')
              .where('instanceId', actualFlowInstanceId)
              .andWhere('status', 'PENDING')
              .orderBy('stepIndex', 'asc')
              .first()
            if (pendingStep) {
              currentStepIndex = Number(pendingStep.stepIndex ?? null)
              currentStepName = String(pendingStep.name || '')
            }
            if (pendingStep?.approverIds?.length) {
              currentStepApproverIds = pendingStep.approverIds
              const users = await db('users')
                .whereIn('id', pendingStep.approverIds)
                .select('name')
              currentStepApprovers = users.map((u) => u.name).filter(Boolean)
            }
          }

          return {
            ...item,
            approveStatus: actualApproveStatus,
            flowInstanceId: actualFlowInstanceId,
            creator: creatorUser,
            totalAmount,
            cumulativeAmount,
            currentStepIndex,
            currentStepName,
            currentStepApprovers,
            currentStepApproverIds
          }
        })
      )

      // 统计总数（与列表口径一致，排除由月度验工自动生成的隐藏记录）
      const countQ = projectDb('safety_measures')
        .where('project_id', projectId)
        .whereNull('sourceMeasurementId')
      if (search) {
        countQ.andWhere((qb) => {
          qb.whereILike('code', `%${search}%`).orWhereILike('unit', `%${search}%`)
        })
      }
      const [countRes] = await countQ.count()
      const totalCount = parseInt(String(countRes?.count || '0'))

      const last = trimmed[trimmed.length - 1]
      const nextCursor =
        hasMore && last ? `${new Date(last.updatedAt).toISOString()}|${last.id}` : null

      return res.status(200).json({
        items: itemsWithDetails,
        cursor: nextCursor,
        totalCount
      })
    }
  )

  // 2. 获取特定安全文明措施费主表信息
  app.get(
    '/api/v1/projects/:projectId/safety-measures/:id',
    authMiddlewareCreator(streamReadPermissionsPipelineFactory({ getStream })),
    async (req: Request, res: Response) => {
      const { projectId, id } = req.params
      const projectDb = await getProjectDbClient({ projectId })

      const measure = await projectDb('safety_measures')
        .where('id', id)
        .andWhere('project_id', projectId)
        .first()

      if (!measure) {
        return res.status(404).json({ error: '安全文明措施费单据不存在' })
      }

      // 由月度验工自动生成的隐藏记录对外不可见
      if (measure.sourceMeasurementId) {
        return res.status(404).json({ error: '安全文明措施费单据不存在' })
      }

      // 查询绑定
      const binding = await db('approval_flow_bindings')
        .where('subjectKey', `safety_measures:${id}`)
        .select('status', 'currentInstanceId')
        .first()

      let actualApproveStatus = measure.approveStatus || 'START'
      let actualFlowInstanceId = measure.flowInstanceId

      if (binding) {
        actualApproveStatus = binding.status
        actualFlowInstanceId = binding.currentInstanceId
      }

      let creatorUser = null
      if (measure.creator) {
        const u = await db('users')
          .where('id', measure.creator)
          .select('id', 'name')
          .first()
        if (u) {
          creatorUser = { id: u.id, name: u.name }
        }
      }

      let flowInitiatorUser = null
      let currentStepName = ''
      let currentStepApprovers: string[] = []

      if (actualFlowInstanceId) {
        const flowInstance = await db('approval_flow_instances')
          .where('id', actualFlowInstanceId)
          .select('createdBy')
          .first()
        if (flowInstance?.createdBy) {
          const u = await db('users')
            .where('id', flowInstance.createdBy)
            .select('id', 'name')
            .first()
          if (u) {
            flowInitiatorUser = { id: u.id, name: u.name }
          }
        }

        const pendingStep = await db('approval_flow_instance_steps')
          .where('instanceId', actualFlowInstanceId)
          .andWhere('status', 'PENDING')
          .orderBy('stepIndex', 'asc')
          .first()
        if (pendingStep) {
          currentStepName = pendingStep.name || ''
          if (pendingStep.approverIds?.length) {
            const users = await db('users')
              .whereIn('id', pendingStep.approverIds)
              .select('name')
            currentStepApprovers = users.map((u) => u.name).filter(Boolean)
          }
        }
      }

      return res.status(200).json({
        ...measure,
        approveStatus: actualApproveStatus,
        flowInstanceId: actualFlowInstanceId,
        creator: creatorUser,
        flowInitiator: flowInitiatorUser,
        currentStepName,
        currentStepApprovers
      })
    }
  )

  // 3. 获取明细项列表（支持自底向上小计、历史已审批累计、本年累计）
  app.get(
    '/api/v1/projects/:projectId/safety-measures/:id/items',
    authMiddlewareCreator(streamReadPermissionsPipelineFactory({ getStream })),
    async (req: Request, res: Response) => {
      const { projectId, id } = req.params
      const projectDb = await getProjectDbClient({ projectId })

      const measure = await projectDb('safety_measures').where('id', id).first()
      if (!measure) {
        return res.status(404).json({ error: '安全文明措施费单据不存在' })
      }
      // 由月度验工自动生成的隐藏记录对外不可见
      if (measure.sourceMeasurementId) {
        return res.status(404).json({ error: '安全文明措施费单据不存在' })
      }

      const items = await projectDb('safety_measure_items')
        .where('safetyMeasureId', id)
        .orderBy('sortIndex', 'asc')
        .orderBy('boqDepth', 'asc')
        .orderBy('boqCode', 'asc')
        .orderBy('id', 'asc')

      // 获取历史已审批通过的单据以计算本年和累计数据
      const measureYear = dayjs(Number(measure.baseDate)).format('YYYY')

      // 过滤出本期之前已审批通过的单据（除了本期自己），防止未来单据污染历史累计。
      // 例外：由月度验工自动生成的记录（sourceMeasurementId 非空）只要已通过就计入，
      // 不看 baseDate —— 它的月份口径与手工单据不一致（月末 vs 月初），
      // 且服务器时区与业务时区也可能不同，靠 baseDate 排序会漏掉。
      const approvedMeasures = await projectDb('safety_measures')
        .where('project_id', projectId)
        .andWhere('approveStatus', 'APPROVED')
        .andWhereNot('id', id)
        .andWhere(function () {
          this.where('baseDate', '<', measure.baseDate)
            .orWhere(function () {
              this.where('baseDate', '=', measure.baseDate).andWhere(
                'code',
                '<',
                measure.code
              )
            })
            .orWhereNotNull('sourceMeasurementId')
        })
        .select('id', 'baseDate')

      const approvedMeasureIds = approvedMeasures.map((m) => m.id)
      const yearlyApprovedIds = approvedMeasures
        .filter((m) => dayjs(Number(m.baseDate)).format('YYYY') === measureYear)
        .map((m) => m.id)

      // 各明细项的历史累计完成量
      const lastCumulativeMap = new Map<string, { qty: number; amt: number }>()
      if (approvedMeasureIds.length > 0) {
        const histories = await projectDb('safety_measure_items')
          .whereIn('safetyMeasureId', approvedMeasureIds)
          .andWhere('isSummaryRow', false)
          .select(
            'boqItemId',
            'price',
            'contractDeptQty',
            'engineeringQty',
            'headquartersQty',
            'supervisionQty',
            'contractorQty'
          )
        histories.forEach((h: any) => {
          const qty =
            Number(h.contractDeptQty) ||
            Number(h.engineeringQty) ||
            Number(h.headquartersQty) ||
            Number(h.supervisionQty) ||
            Number(h.contractorQty) ||
            0
          const price = Number(h.price || 0)
          const amt = preciseMul(qty, price)

          const existing = lastCumulativeMap.get(h.boqItemId) || { qty: 0, amt: 0 }
          lastCumulativeMap.set(h.boqItemId, {
            qty: preciseAdd(existing.qty, qty),
            amt: preciseAdd(existing.amt, amt)
          })
        })
      }

      // 各明细项的本年历史累计完成量
      const yearlyCumulativeMap = new Map<string, { qty: number; amt: number }>()
      if (yearlyApprovedIds.length > 0) {
        const histories = await projectDb('safety_measure_items')
          .whereIn('safetyMeasureId', yearlyApprovedIds)
          .andWhere('isSummaryRow', false)
          .select(
            'boqItemId',
            'price',
            'contractDeptQty',
            'engineeringQty',
            'headquartersQty',
            'supervisionQty',
            'contractorQty'
          )
        histories.forEach((h: any) => {
          const qty =
            Number(h.contractDeptQty) ||
            Number(h.engineeringQty) ||
            Number(h.headquartersQty) ||
            Number(h.supervisionQty) ||
            Number(h.contractorQty) ||
            0
          const price = Number(h.price || 0)
          const amt = preciseMul(qty, price)

          const existing = yearlyCumulativeMap.get(h.boqItemId) || { qty: 0, amt: 0 }
          yearlyCumulativeMap.set(h.boqItemId, {
            qty: preciseAdd(existing.qty, qty),
            amt: preciseAdd(existing.amt, amt)
          })
        })
      }

      // 遍历叶子节点计算本年和累计完成量
      const rowById = new Map<string, any>()
      const rowsByDepth = new Map<number, any[]>()

      const mappedItems = items.map((item) => {
        const contractorQty = Number(item.contractorQty || 0)
        const price = Number(item.price || 0)

        // 叶子项的累计和本年数
        let lastCumulativeQty = 0
        let lastCumulativeAmount = 0
        let cumulativeQty = 0
        let cumulativeAmount = 0
        let yearlyCumulativeQty = 0
        let yearlyCumulativeAmount = 0
        let yearlyQty = 0
        let yearlyAmount = 0
        let cumulativeRate = 0

        if (!item.isSummaryRow) {
          const history = lastCumulativeMap.get(item.boqItemId) || { qty: 0, amt: 0 }
          const yearlyHist = yearlyCumulativeMap.get(item.boqItemId) || {
            qty: 0,
            amt: 0
          }

          lastCumulativeQty = history.qty
          lastCumulativeAmount = history.amt

          const currentQty =
            Number(item.contractDeptQty) ||
            Number(item.engineeringQty) ||
            Number(item.headquartersQty) ||
            Number(item.supervisionQty) ||
            Number(item.contractorQty) ||
            0
          cumulativeQty = preciseAdd(lastCumulativeQty, currentQty)
          cumulativeAmount = preciseAdd(
            lastCumulativeAmount,
            preciseMul(currentQty, price)
          )

          yearlyCumulativeQty = yearlyHist.qty
          yearlyCumulativeAmount = yearlyHist.amt
          yearlyQty = preciseAdd(yearlyCumulativeQty, currentQty)
          yearlyAmount = preciseAdd(
            yearlyCumulativeAmount,
            preciseMul(currentQty, price)
          )

          const contractAmount = Number(item.contractAmount || 0)
          cumulativeRate =
            contractAmount > 0 ? (cumulativeAmount / contractAmount) * 100 : 0
        }

        const row = {
          ...item,
          lastCumulativeQty,
          lastCumulativeAmount,
          cumulativeQty,
          cumulativeAmount,
          yearlyCumulativeQty,
          yearlyCumulativeAmount,
          yearlyQty,
          yearlyAmount,
          cumulativeRate: parseFloat(cumulativeRate.toFixed(2))
        }

        rowById.set(row.boqItemId, row)
        const depth = Number(row.boqDepth || 0)
        const bucket = rowsByDepth.get(depth)
        if (bucket) bucket.push(row)
        else rowsByDepth.set(depth, [row])

        return row
      })

      // 自底向上重新计算非叶子节点（汇总行）的小计
      const depths = Array.from(rowsByDepth.keys()).sort((a, b) => b - a)
      depths.forEach((depth) => {
        const rows = rowsByDepth.get(depth)
        if (!rows) return
        rows.forEach((row) => {
          if (!row.boqParentId) return
          const parent = rowById.get(row.boqParentId)
          if (!parent || !parent.isSummaryRow) return

          // 重新初始化父节点各项数据为 0 (仅在第一次累加时)
          if (!parent._isInitialized) {
            parent._isInitialized = true
            parent.contractorQty = 0
            parent.contractorAmount = 0
            parent.supervisionQty = 0
            parent.supervisionAmount = 0
            parent.headquartersQty = 0
            parent.headquartersAmount = 0
            parent.engineeringQty = 0
            parent.engineeringAmount = 0
            parent.contractDeptQty = 0
            parent.contractDeptAmount = 0

            parent.lastCumulativeQty = 0
            parent.lastCumulativeAmount = 0
            parent.cumulativeQty = 0
            parent.cumulativeAmount = 0
            parent.yearlyCumulativeQty = 0
            parent.yearlyCumulativeAmount = 0
            parent.yearlyQty = 0
            parent.yearlyAmount = 0
            parent.contractQty = 0
            parent.contractAmount = 0
          }

          parent.contractorQty = preciseAdd(
            parent.contractorQty,
            row.contractorQty || 0
          )
          parent.contractorAmount = preciseAdd(
            parent.contractorAmount,
            row.contractorAmount || 0
          )
          parent.supervisionQty = preciseAdd(
            parent.supervisionQty,
            row.supervisionQty || 0
          )
          parent.supervisionAmount = preciseAdd(
            parent.supervisionAmount,
            row.supervisionAmount || 0
          )
          parent.headquartersQty = preciseAdd(
            parent.headquartersQty,
            row.headquartersQty || 0
          )
          parent.headquartersAmount = preciseAdd(
            parent.headquartersAmount,
            row.headquartersAmount || 0
          )
          parent.engineeringQty = preciseAdd(
            parent.engineeringQty,
            row.engineeringQty || 0
          )
          parent.engineeringAmount = preciseAdd(
            parent.engineeringAmount,
            row.engineeringAmount || 0
          )
          parent.contractDeptQty = preciseAdd(
            parent.contractDeptQty,
            row.contractDeptQty || 0
          )
          parent.contractDeptAmount = preciseAdd(
            parent.contractDeptAmount,
            row.contractDeptAmount || 0
          )

          parent.lastCumulativeQty = preciseAdd(
            parent.lastCumulativeQty,
            row.lastCumulativeQty || 0
          )
          parent.lastCumulativeAmount = preciseAdd(
            parent.lastCumulativeAmount,
            row.lastCumulativeAmount || 0
          )
          parent.cumulativeQty = preciseAdd(
            parent.cumulativeQty,
            row.cumulativeQty || 0
          )
          parent.cumulativeAmount = preciseAdd(
            parent.cumulativeAmount,
            row.cumulativeAmount || 0
          )
          parent.yearlyCumulativeQty = preciseAdd(
            parent.yearlyCumulativeQty,
            row.yearlyCumulativeQty || 0
          )
          parent.yearlyCumulativeAmount = preciseAdd(
            parent.yearlyCumulativeAmount,
            row.yearlyCumulativeAmount || 0
          )
          parent.yearlyQty = preciseAdd(parent.yearlyQty, row.yearlyQty || 0)
          parent.yearlyAmount = preciseAdd(parent.yearlyAmount, row.yearlyAmount || 0)
          parent.contractQty = preciseAdd(parent.contractQty, row.contractQty || 0)
          parent.contractAmount = preciseAdd(
            parent.contractAmount,
            row.contractAmount || 0
          )

          const cAmount = Number(parent.contractAmount || 0)
          parent.cumulativeRate =
            cAmount > 0
              ? parseFloat(((parent.cumulativeAmount / cAmount) * 100).toFixed(2))
              : 0
        })
      })

      // 清除临时标记 _isInitialized
      mappedItems.forEach((row) => {
        delete row._isInitialized
      })

      return res.status(200).json(mappedItems)
    }
  )

  // 4. 获取签署的意见和附件列表
  app.get(
    '/api/v1/projects/:projectId/safety-measures/:id/details',
    authMiddlewareCreator(streamReadPermissionsPipelineFactory({ getStream })),
    async (req: Request, res: Response) => {
      const { projectId, id } = req.params
      const projectDb = await getProjectDbClient({ projectId })

      // 由月度验工自动生成的隐藏记录对外不可见
      const autoGeneratedOwner = await projectDb('safety_measures')
        .where('id', id)
        .select('sourceMeasurementId')
        .first()
      if (autoGeneratedOwner?.sourceMeasurementId) {
        return res.status(404).json({ error: '安全文明措施费单据不存在' })
      }

      const details = await projectDb('safety_measure_details')
        .where('safetyMeasureId', id)
        .first()

      if (!details) {
        // 如果详情未初始化，自动初始化一个空详情
        const newDetails = {
          id: cryptoRandomString({ length: 10 }),
          safetyMeasureId: id,
          attachments: JSON.stringify([]),
          createdAt: new Date(),
          updatedAt: new Date()
        }
        await projectDb('safety_measure_details').insert(newDetails)
        return res.status(200).json({
          ...newDetails,
          attachments: []
        })
      }

      return res.status(200).json({
        ...details,
        attachments:
          typeof details.attachments === 'string'
            ? JSON.parse(details.attachments)
            : details.attachments || []
      })
    }
  )

  // 5. 新增安全文明措施费 (递归初始化清单明细)
  app.post(
    '/api/v1/projects/:projectId/safety-measures',
    authMiddlewareCreator(streamReadPermissionsPipelineFactory({ getStream })),
    async (req: Request, res: Response) => {
      const { projectId } = req.params
      const userId = req.context.userId!
      const body = req.body || {}

      const roundName = body.roundName?.trim()
      const baseDate = Number(body.baseDate)
      const startDate = body.startDate ? Number(body.startDate) : null
      const endDate = body.endDate ? Number(body.endDate) : null
      const unit = body.unit?.trim()
      const boqSectionIds = body.boqSectionIds || [] // 多选分部工程

      if (!baseDate || Number.isNaN(baseDate)) {
        return res.status(400).json({ error: '基准时间/年月无效' })
      }
      if (!roundName) {
        return res.status(400).json({ error: '期数不能为空' })
      }
      if (!boqSectionIds.length) {
        return res.status(400).json({ error: '分部工程至少需要选择一项' })
      }

      const projectDb = await getProjectDbClient({ projectId })

      // 同期若已由月度验工并入安全文明措施费，则不允许再手工新建（防重复计量）。
      // 注意这里判断的是"月度验工的并入配置"，而不是"是否已生成隐藏记录"：
      // 隐藏记录在月度验工被撤销后会保留为 CANCELED，若按它判断会永久阻断同期手工新建。
      const mergedMeasurement = await projectDb('monthly_measurements')
        .where('project_id', projectId)
        .andWhere('includeSafetyMeasure', true)
        .andWhere('baseDate', String(baseDate))
        .first()
      if (mergedMeasurement) {
        return res.status(400).json({
          error: `同期月度验工 ${mergedMeasurement.code} 已配置并入安全文明措施费，无需手工新建。如需改为单独发起，请先关闭该月度验工的并入开关。`
        })
      }

      // 获取项目的默认承包人作为默认施工单位
      let defaultUnit = '上海建工集团股份有限公司'
      const streamRecord = await db('streams')
        .where('id', projectId)
        .select('contractor')
        .first()
      if (streamRecord && streamRecord.contractor) {
        defaultUnit = streamRecord.contractor
      }

      // 自动生成编码 AQWM-YYYYMM-XXX
      const monthStr = dayjs(baseDate).format('YYYYMM')
      const prefix = `AQWM-${monthStr}-`
      const existingList = await projectDb('safety_measures')
        .where('project_id', projectId)
        .whereILike('code', `${prefix}%`)
        .select('code')

      let nextNum = 1
      if (existingList.length > 0) {
        const nums = existingList
          .map((item) => {
            const part = item.code.substring(prefix.length)
            return parseInt(part, 10)
          })
          .filter((n) => !Number.isNaN(n))
        if (nums.length > 0) {
          nextNum = Math.max(...nums) + 1
        }
      }
      const code = `${prefix}${String(nextNum).padStart(3, '0')}`

      // 内存检索选中分部工程节点及其所有后代节点
      const boqItems = await projectDb('boq_items')
        .where('projectId', projectId)
        .orderBy('depth', 'asc')
        .orderBy('sortOrder', 'asc')
        .orderBy('createdAt', 'asc')

      const selectedSections = new Set(boqSectionIds)
      const itemMap = new Map()
      boqItems.forEach((item) => itemMap.set(item.id, item))

      const boqItemIdsToInclude = new Set<string>()

      const isDescendant = (item: any) => {
        if (selectedSections.has(item.id)) return true
        let parentId = item.parentId
        while (parentId) {
          if (selectedSections.has(parentId)) return true
          const p = itemMap.get(parentId)
          parentId = p ? p.parentId : null
        }
        return false
      }

      const addAncestors = (itemId: string) => {
        let current = itemMap.get(itemId)
        while (current && current.parentId) {
          const parent = itemMap.get(current.parentId)
          if (parent) {
            boqItemIdsToInclude.add(parent.id)
            if (parent.type === 'CATEGORY') {
              break
            }
          }
          current = parent
        }
      }

      boqItems.forEach((item) => {
        if (isDescendant(item)) {
          boqItemIdsToInclude.add(item.id)
          addAncestors(item.id)
        }
      })

      const selectedBoqItems = boqItems.filter((item) =>
        boqItemIdsToInclude.has(item.id)
      )
      if (!selectedBoqItems.length) {
        return res.status(400).json({ error: '所选分部工程下未找到清单内容' })
      }

      const parentIds = new Set(
        selectedBoqItems.map((item) => item.parentId).filter(Boolean)
      )
      const measureId = cryptoRandomString({ length: 10 })

      const nextItems = selectedBoqItems.map((item, index) => {
        const isSummary = parentIds.has(item.id)
        const qty = isSummary ? 0 : Number(item.quantity || 0)
        const price = isSummary ? 0 : Number(item.price || 0)

        let amt = 0
        if (!isSummary) {
          if (item.amount !== null && item.amount !== undefined) {
            amt = Number(item.amount)
          } else {
            amt = preciseMul(qty, price)
          }
        }

        return {
          id: cryptoRandomString({ length: 10 }),
          safetyMeasureId: measureId,
          boqItemId: item.id,
          boqCode: item.code,
          boqName: item.name,
          boqParentId: item.parentId,
          boqDepth: item.depth,
          isSummaryRow: isSummary,
          sortIndex: index,
          uom: item.unit || null,
          price: isSummary ? null : price,
          contractQty: qty,
          contractAmount: amt,

          contractorQty: 0,
          contractorAmount: 0,
          supervisionQty: 0,
          supervisionAmount: 0,
          headquartersQty: 0,
          headquartersAmount: 0,
          engineeringQty: 0,
          engineeringAmount: 0,
          contractDeptQty: 0,
          contractDeptAmount: 0
        }
      })

      // 保存事务
      const created = await projectDb.transaction(async (trx) => {
        const payload = {
          id: measureId,
          project_id: projectId,
          unit: unit || defaultUnit,
          code,
          baseDate: String(baseDate),
          roundName,
          startDate: startDate ? String(startDate) : null,
          endDate: endDate ? String(endDate) : null,
          boqSectionIds: JSON.stringify(boqSectionIds),
          approveStatus: 'START',
          flowInstanceId: null,
          creator: userId
        }

        await trx('safety_measures').insert(payload)
        await trx('safety_measure_items').insert(nextItems)
        await trx('safety_measure_details').insert({
          id: cryptoRandomString({ length: 10 }),
          safetyMeasureId: measureId,
          attachments: JSON.stringify([]),
          createdAt: new Date(),
          updatedAt: new Date()
        })

        return payload
      })

      return res.status(201).json(created)
    }
  )

  // 6. 保存安全文明措施费（支持各方数量编辑和意见、附件保存）
  app.put(
    '/api/v1/projects/:projectId/safety-measures/:id',
    authMiddlewareCreator(streamReadPermissionsPipelineFactory({ getStream })),
    async (req: Request, res: Response) => {
      const { projectId, id } = req.params
      const userId = req.context.userId!
      const body = req.body || {}

      const projectDb = await getProjectDbClient({ projectId })

      const measure = await projectDb('safety_measures').where('id', id).first()
      if (!measure) {
        return res.status(404).json({ error: '安全文明措施费单据不存在' })
      }
      await assertSafetyMeasureNotAutoGenerated(projectDb, id)

      // 根据当前流转节点进行角色和修改权限的鉴权
      let currentRole:
        | 'contractor'
        | 'supervision'
        | 'supervision_approver'
        | 'headquarters'
        | 'headquarters_approver'
        | 'engineering'
        | 'engineering_approver'
        | 'contract' = 'contractor'
      const normalizedMeasureStatus = normalizeApprovalStatus(measure.approveStatus)
      const isDraft =
        !measure.approveStatus ||
        normalizedMeasureStatus === 'START' ||
        normalizedMeasureStatus === 'RETURNED'

      // 当前待办节点名称，用于合同/总监类角色的细分校验
      let pendingStepName = ''

      if (!isDraft && measure.flowInstanceId) {
        const pendingStep = await db('approval_flow_instance_steps')
          .where('instanceId', measure.flowInstanceId)
          .andWhere('status', 'PENDING')
          .orderBy('stepIndex', 'asc')
          .first()
        if (pendingStep) {
          const stepName = (pendingStep.name || '').trim()
          pendingStepName = stepName
          const matchRole = (role: string) => {
            if (role === 'supervision') {
              return (
                stepName.includes('项目经理') ||
                stepName.includes('安全监理') ||
                (stepName.includes('监理') &&
                  !stepName.includes('投资监理') &&
                  !stepName.includes('总监理') &&
                  !stepName.includes('专业工程师') &&
                  (stepName.includes('经办') || !stepName.includes('审核')))
              )
            }
            if (role === 'supervision_approver') {
              return (
                stepName.includes('专业工程师') ||
                (stepName.includes('监理') &&
                  !stepName.includes('投资监理') &&
                  !stepName.includes('总监理') &&
                  (stepName.includes('审核') || stepName.includes('负责人')))
              )
            }
            if (role === 'headquarters') {
              return (
                (stepName.includes('指挥部') || stepName.includes('现场指挥')) &&
                (stepName.includes('经办') || !stepName.includes('审核'))
              )
            }
            if (role === 'headquarters_approver') {
              return (
                (stepName.includes('指挥部') || stepName.includes('现场指挥')) &&
                (stepName.includes('审核') || stepName.includes('负责人'))
              )
            }
            if (role === 'engineering') {
              return (
                (stepName.includes('工管') || stepName.includes('工程管理')) &&
                (stepName.includes('经办') || !stepName.includes('审核'))
              )
            }
            if (role === 'engineering_approver') {
              return (
                (stepName.includes('工管') || stepName.includes('工程管理')) &&
                (stepName.includes('审核') || stepName.includes('负责人'))
              )
            }
            if (role === 'contract') {
              return (
                stepName.includes('总监') ||
                stepName.includes('总监理工程师') ||
                stepName.includes('合约') ||
                stepName.includes('计划合同') ||
                [
                  '合约部',
                  '计划合同部',
                  '合约部审核',
                  '计划合同部经办人',
                  '合约管理部经办人',
                  '合约管理部负责人'
                ].includes(stepName)
              )
            }
            if (role === 'contractor') {
              return (
                stepName.includes('施工单位') ||
                stepName.includes('发起') ||
                stepName.includes('开始') ||
                stepName.includes('送审')
              )
            }
            return false
          }

          if (matchRole('supervision')) currentRole = 'supervision'
          else if (matchRole('supervision_approver'))
            currentRole = 'supervision_approver'
          else if (matchRole('headquarters')) currentRole = 'headquarters'
          else if (matchRole('headquarters_approver'))
            currentRole = 'headquarters_approver'
          else if (matchRole('engineering')) currentRole = 'engineering'
          else if (matchRole('engineering_approver'))
            currentRole = 'engineering_approver'
          else if (matchRole('contract')) currentRole = 'contract'
          else if (matchRole('contractor')) currentRole = 'contractor'
        }
      }

      await checkSafetyWritePermission(
        projectDb,
        id,
        userId,
        currentRole,
        isServerAdminRole(req) || hasServerAdminOverride(req)
      )

      // 保存明细行数量与金额（只更新有权更新的角色列）
      const itemsPayload = body.items || []
      const detailPayload = body.details || {}

      // 总监理工程师（总监）节点：总监意见为必填，后端兜底防止绕过前端校验
      const isSupervisionChiefStep =
        pendingStepName.includes('总监') || pendingStepName.includes('总监理工程师')
      if (
        currentRole === 'contract' &&
        isSupervisionChiefStep &&
        !String(detailPayload.contractOpinion || '').trim()
      ) {
        return res.status(400).json({ error: '请填写【总监意见】后再保存或审批' })
      }

      await projectDb.transaction(async (trx) => {
        // 更新明细数量与金额
        for (const it of itemsPayload) {
          const updateFields: Record<string, any> = {}
          const price = Number(it.price || 0)

          // 备注与角色列无关：流程结束前，当前节点审批人（草稿期为创建人）均可填写
          if (Object.prototype.hasOwnProperty.call(it, 'remark')) {
            const remark = String(it.remark ?? '').trim()
            updateFields.remark = remark ? remark.slice(0, 255) : null
          }

          if (currentRole === 'contractor') {
            updateFields.contractorQty = Number(it.contractorQty || 0)
            updateFields.contractorAmount = preciseMul(
              updateFields.contractorQty,
              price
            )
            updateFields.supervisionQty = updateFields.contractorQty
            updateFields.supervisionAmount = updateFields.contractorAmount
            updateFields.headquartersQty = updateFields.contractorQty
            updateFields.headquartersAmount = updateFields.contractorAmount
            updateFields.engineeringQty = updateFields.contractorQty
            updateFields.engineeringAmount = updateFields.contractorAmount
          } else if (
            currentRole === 'supervision' ||
            currentRole === 'supervision_approver'
          ) {
            updateFields.supervisionQty = Number(it.supervisionQty || 0)
            updateFields.supervisionAmount = preciseMul(
              updateFields.supervisionQty,
              price
            )
            updateFields.headquartersQty = updateFields.supervisionQty
            updateFields.headquartersAmount = updateFields.supervisionAmount
            updateFields.engineeringQty = updateFields.supervisionQty
            updateFields.engineeringAmount = updateFields.supervisionAmount
          } else if (
            currentRole === 'headquarters' ||
            currentRole === 'headquarters_approver'
          ) {
            updateFields.headquartersQty = Number(it.headquartersQty || 0)
            updateFields.headquartersAmount = preciseMul(
              updateFields.headquartersQty,
              price
            )
            updateFields.engineeringQty = updateFields.headquartersQty
            updateFields.engineeringAmount = updateFields.headquartersAmount
          } else if (
            currentRole === 'engineering' ||
            currentRole === 'engineering_approver'
          ) {
            updateFields.engineeringQty = Number(it.engineeringQty || 0)
            updateFields.engineeringAmount = preciseMul(
              updateFields.engineeringQty,
              price
            )
          } else if (currentRole === 'contract') {
            updateFields.contractDeptQty = Number(it.contractDeptQty || 0)
            updateFields.contractDeptAmount = preciseMul(
              updateFields.contractDeptQty,
              price
            )
          }

          if (Object.keys(updateFields).length > 0) {
            await trx('safety_measure_items')
              .where({ safetyMeasureId: id, boqItemId: it.boqItemId })
              .update({
                ...updateFields,
                updatedAt: new Date()
              })
          }
        }

        // 更新意见表字段
        const updateDetail: Record<string, any> = {
          updatedAt: new Date()
        }

        if (detailPayload.attachments) {
          updateDetail.attachments = JSON.stringify(detailPayload.attachments)
        }

        const now = new Date()
        const userName = await db('users')
          .where('id', userId)
          .select('name')
          .first()
          .then((u) => u?.name || '未知')

        if (currentRole === 'supervision') {
          updateDetail.supervisionOpinion = detailPayload.supervisionOpinion || ''
          updateDetail.supervisionAuditor = userName
          updateDetail.supervisionDate = now
        } else if (currentRole === 'supervision_approver') {
          updateDetail.supervisionOpinion = detailPayload.supervisionOpinion || ''
          updateDetail.supervisionApproveAuditor = userName
          updateDetail.supervisionApproveDate = now
        } else if (currentRole === 'headquarters') {
          updateDetail.headquartersOpinion = detailPayload.headquartersOpinion || ''
          updateDetail.headquartersAuditor = userName
          updateDetail.headquartersDate = now
        } else if (currentRole === 'headquarters_approver') {
          updateDetail.headquartersOpinion = detailPayload.headquartersOpinion || ''
          updateDetail.headquartersApproveAuditor = userName
          updateDetail.headquartersApproveDate = now
        } else if (currentRole === 'engineering') {
          updateDetail.engineeringOpinion = detailPayload.engineeringOpinion || ''
          updateDetail.engineeringAuditor = userName
          updateDetail.engineeringDate = now
        } else if (currentRole === 'engineering_approver') {
          updateDetail.engineeringOpinion = detailPayload.engineeringOpinion || ''
          updateDetail.engineeringApproveAuditor = userName
          updateDetail.engineeringApproveDate = now
        } else if (currentRole === 'contract') {
          updateDetail.contractOpinion = detailPayload.contractOpinion || ''
          updateDetail.contractAuditor = userName
          updateDetail.contractDate = now
        }

        await trx('safety_measure_details')
          .where({ safetyMeasureId: id })
          .update(updateDetail)

        // 更新主表更新时间
        await trx('safety_measures').where({ id }).update({ updatedAt: new Date() })
      })

      return res.status(200).json({ success: true })
    }
  )

  // 7. 删除安全文明措施费
  app.delete(
    '/api/v1/projects/:projectId/safety-measures/:id',
    authMiddlewareCreator(streamReadPermissionsPipelineFactory({ getStream })),
    async (req: Request, res: Response) => {
      const { projectId, id } = req.params
      const isAdminOverride = hasServerAdminOverride(req)
      const userId = req.context.userId!
      const projectDb = await getProjectDbClient({ projectId })

      const measure = await projectDb('safety_measures').where('id', id).first()
      if (!measure) {
        return res.status(404).json({ error: '安全文明措施费单据不存在' })
      }
      assertRecordCreatorOrAdmin({
        creatorId: measure.creator,
        userId,
        isAdmin: isServerAdminRole(req),
        message: '仅单据创建人或管理员可删除安全文明措施费'
      })
      await assertSafetyMeasureNotAutoGenerated(projectDb, id)

      const binding = await db('approval_flow_bindings')
        .where('subjectKey', `safety_measures:${id}`)
        .select('status')
        .first()

      const currentStatus = binding ? binding.status : measure.approveStatus || 'START'
      if (
        (!isAdminOverride && !isRegularDeleteAllowedStatus(currentStatus)) ||
        (isAdminOverride && !isAdminDeleteAllowedStatus(currentStatus))
      ) {
        return res.status(400).json({
          error: isAdminOverride
            ? '已审核通过单据暂不支持管理员删除'
            : '送审后单据不可删除'
        })
      }

      const linkedMeasurement = await projectDb('monthly_measurements')
        .where('safetyMeasureId', id)
        .select('id', 'code')
        .first()
      if (linkedMeasurement) {
        return res.status(400).json({
          error: '该安全文明措施费已被月度验工关联，请先解除关联后再删除'
        })
      }

      const didCancelPendingFlow = await cancelPendingApprovalFlowBeforeDelete({
        instanceId: binding?.currentInstanceId || measure.flowInstanceId,
        userId
      })

      await projectDb.transaction(async (trx) => {
        await trx('safety_measure_items').where({ safetyMeasureId: id }).delete()
        await trx('safety_measure_details').where({ safetyMeasureId: id }).delete()
        await trx('safety_measures').where({ id }).delete()
      })

      if (binding) {
        await db('approval_flow_bindings')
          .where('subjectKey', `safety_measures:${id}`)
          .delete()
      }
      if (didCancelPendingFlow) {
        await publishApprovalFlowTodoCountUpdated()
      }

      return res.status(200).json({ success: true })
    }
  )

  // 8. 送审安全文明措施费 (发起工作流实例)
  app.post(
    '/api/v1/projects/:projectId/safety-measures/:id/submit',
    authMiddlewareCreator(streamReadPermissionsPipelineFactory({ getStream })),
    async (req: Request, res: Response) => {
      const { projectId, id } = req.params
      const userId = req.context.userId!

      const projectDb = await getProjectDbClient({ projectId })
      const measure = await projectDb('safety_measures').where('id', id).first()
      if (!measure) {
        return res.status(404).json({ error: '安全文明措施费单据不存在' })
      }
      assertRecordCreatorOrAdmin({
        creatorId: measure.creator,
        userId,
        isAdmin: isServerAdminRole(req),
        message: '仅单据创建人或管理员可发起安全文明措施费审核'
      })
      await assertSafetyMeasureNotAutoGenerated(projectDb, id)

      const binding = await db('approval_flow_bindings')
        .where('subjectKey', `safety_measures:${id}`)
        .select('id', 'status')
        .first()

      const currentStatus = binding ? binding.status : measure.approveStatus || 'START'
      if (currentStatus === 'IN_REVIEW' || currentStatus === 'APPROVED') {
        return res.status(400).json({ error: '已送审，请勿重复操作' })
      }

      if (currentStatus === 'RETURNED' && binding) {
        const resubmitApprovalBinding = resubmitApprovalBindingFactory({ db })
        const result = await resubmitApprovalBinding({
          bindingId: binding.id,
          formData: {
            formTable: 'safety_measures',
            formId: id,
            projectId
          },
          comment: (req.body.remark as string)?.trim() || '重新送审安全文明措施费',
          actorUserId: userId
        })

        // 更新主表 flowInstanceId 与状态
        await projectDb('safety_measures').where('id', id).update({
          flowInstanceId: result.currentInstanceId,
          approveStatus: 'PENDING',
          updatedAt: new Date()
        })

        return res
          .status(200)
          .json({ success: true, instanceId: result.currentInstanceId })
      }

      // 获取启用的安全文明措施费工作流配置
      const getActiveByCategory = getActiveApprovalFlowByCategoryFactory({ db })
      const activeDef = await getActiveByCategory({
        projectId,
        category: 'SAFETY_MEASURE'
      })

      if (!activeDef) {
        return res.status(400).json({
          error: '未找到启用的安全文明措施费审批流程，请先去流程设置中创建并启用。'
        })
      }

      // 发起工作流并绑定
      const submitApprovalBinding = submitApprovalBindingFactory({ db })
      const result = await submitApprovalBinding({
        projectId,
        subjectType: 'FORM_RECORD',
        subjectId: id,
        subjectTable: 'safety_measures',
        definitionId: activeDef.id,
        formData: {
          formTable: 'safety_measures',
          formId: id,
          projectId
        },
        comment: (req.body.remark as string)?.trim() || '送审安全文明措施费',
        actorUserId: userId
      })

      // 更新主表 flowInstanceId 与状态
      await projectDb('safety_measures').where('id', id).update({
        flowInstanceId: result.currentInstanceId,
        approveStatus: 'PENDING',
        updatedAt: new Date()
      })

      return res
        .status(200)
        .json({ success: true, instanceId: result.currentInstanceId })
    }
  )

  return app
}

const formatExportDate = (date: any) => {
  if (date === null || date === undefined || date === '') return ''
  const numeric = Number(date)
  if (!Number.isNaN(numeric) && numeric > 0) {
    return dayjs(numeric).format('YYYY-MM-DD')
  }
  const parsed = dayjs(String(date))
  return parsed.isValid() ? parsed.format('YYYY-MM-DD') : ''
}

const getStatusText = (status: string | null | undefined) => {
  switch (status) {
    case 'START':
      return '待查验'
    case 'PENDING':
      return '正在查验'
    case 'APPROVED':
      return '已查验'
    case 'REJECTED':
      return '已拒绝'
    case 'CANCELED':
      return '已取消'
    case null:
    case '':
      return '未查验'
    default:
      return status || '-'
  }
}

const getReviewStatusText = (status: string | null | undefined) => {
  switch (
    String(status || '')
      .trim()
      .toUpperCase()
  ) {
    case 'PENDING':
      return '审核中'
    case 'RETURNED':
      return '已回退'
    case 'APPROVED':
      return '已通过'
    case 'DRAFT':
    default:
      return '草稿'
  }
}

const getBimIdsString = (bim: any) => {
  if (!bim) return ''
  let bimArr = bim
  if (typeof bim === 'string') {
    try {
      bimArr = JSON.parse(bim)
    } catch {
      return ''
    }
  }
  if (!Array.isArray(bimArr)) return ''
  const ids = bimArr.flatMap((entry: any) => entry.bimIds || [])
  const validIds = ids.filter((id: any) => typeof id === 'string' && !!id.trim())
  return compressComponentCodeRanges(validIds)
}

const parseExcelDate = (raw: any): number | null => {
  if (typeof raw === 'number') {
    if (raw > 100000000000) return raw
    const excelDate = XLSXSSF.parse_date_code(raw)
    if (!excelDate) return null
    return new Date(
      excelDate.y,
      excelDate.m - 1,
      excelDate.d,
      excelDate.H,
      excelDate.M,
      excelDate.S
    ).getTime()
  }
  const parsed = dayjs(String(raw).trim())
  return parsed.isValid() ? parsed.valueOf() : null
}

const parseApproveStatus = (value: string): string | null | undefined => {
  const normalized = value.trim().toUpperCase()
  if (!normalized) return null
  if (
    normalized === '-' ||
    normalized === 'NULL' ||
    normalized === 'NONE' ||
    normalized === 'N/A' ||
    value.trim() === '未查验' ||
    value.trim() === '未验工'
  ) {
    return null
  }
  const statusMap: Record<string, string> = {
    PENDING: 'PENDING',
    APPROVED: 'APPROVED',
    REJECTED: 'REJECTED',
    CANCELED: 'CANCELED',
    正在查验: 'PENDING',
    已查验: 'APPROVED',
    已拒绝: 'REJECTED',
    已取消: 'CANCELED'
  }
  return statusMap[normalized] || statusMap[value.trim()]
}

const parseImportRows = (
  sheet: XLSX.WorkSheet,
  bimMap: Map<string, Array<{ modelId: string; applicationId: string }>>,
  boqItems: Array<{ id: string; code?: string | null; name?: string | null }>
) => {
  const matrix = XLSX.utils.sheet_to_json<Array<string | number | null>>(sheet, {
    header: 1,
    defval: ''
  })
  if (matrix.length < 2) {
    throw new Error('Excel 中没有可导入的数据')
  }

  const headerRow = matrix[0].map((cell: any) => String(cell ?? '').trim())
  const findHeaderIndex = (keys: string[]) => {
    return headerRow.findIndex((cell: string) => keys.includes(cell))
  }

  const idIndex = findHeaderIndex(['验收单ID', '主键ID', 'ID', 'id'])
  const nameIndex = findHeaderIndex(['验收单名称', '名称'])
  const codeIndex = findHeaderIndex(['编码', '验收编码'])
  const boqCodeIndex = findHeaderIndex(['清单项编码', '清单编码', 'BOQ编码', 'boqCode'])
  const boqIdIndex = findHeaderIndex([
    '清单项ID',
    '清单项Id',
    'BOQ清单项ID',
    'boqItemId'
  ])
  // 新模板的列名是“检验批编码”，历史模板/导出是“检验批编号”，两者都兼容
  const inspectionLotNumberIndex = findHeaderIndex(['检验批编号', '检验批编码'])
  const acceptancePartIndex = findHeaderIndex(['区域部位'])
  const acceptanceContentIndex = findHeaderIndex(['检验批内容', '验收内容'])
  const actualFinishDateIndex = findHeaderIndex(['验收日期'])
  const workVolumeIndex = findHeaderIndex(['工程量'])
  const unitIndex = findHeaderIndex(['单位'])
  const approveStatusIndex = findHeaderIndex(['月度验工', '验工状态', 'approveStatus'])
  const bimIdsIndex = findHeaderIndex(['关联构件ID', '关联构件', '构件ID', 'bimNodes'])

  const requiredHeaders: Array<{ name: string; index: number }> = [
    { name: '检验批编号（或检验批编码）', index: inspectionLotNumberIndex },
    { name: '区域部位', index: acceptancePartIndex },
    { name: '检验批内容（或验收内容）', index: acceptanceContentIndex }
  ]
  const missingHeaders = requiredHeaders
    .filter(({ index }) => index < 0)
    .map(({ name }) => name)

  if (missingHeaders.length > 0) {
    throw new Error(
      `模板缺少必要列：${missingHeaders.join(
        '、'
      )}。请使用系统“导出Excel”的模板，或补齐上述表头后重试`
    )
  }

  // 质量验收单必须挂到 BOQ 清单项，否则月度验工无法按清单项归集。
  // 新模板优先用“清单项编码/清单项ID”列；旧模板仍兼容“编码”列恰好是
  // 清单项编码的情况。
  const boqItemById = new Map(boqItems.map((item) => [item.id, item]))
  const boqItemByCode = new Map(
    boqItems
      .map((item) => [String(item.code ?? '').trim(), item] as const)
      .filter(([code]) => Boolean(code))
  )

  const importRows = []

  for (let index = 0; index < matrix.length - 1; index++) {
    const row = matrix[index + 1]
    const rowNumber = index + 2

    const readValue = (cellIndex: number) => {
      if (cellIndex < 0) return ''
      return String(row[cellIndex] ?? '').trim()
    }

    const readRawValue = (cellIndex: number) => {
      if (cellIndex < 0) return ''
      return row[cellIndex]
    }

    const id = readValue(idIndex)
    const name = readValue(nameIndex)
    const code = readValue(codeIndex)
    const boqItemIdValue = readValue(boqIdIndex)
    const boqItemCodeValue = readValue(boqCodeIndex)
    const inspectionLotNumber = readValue(inspectionLotNumberIndex)
    const acceptancePart = readValue(acceptancePartIndex)
    const acceptanceContent = readValue(acceptanceContentIndex)
    const actualFinishDateRaw = readRawValue(actualFinishDateIndex)
    const workVolumeRaw = readValue(workVolumeIndex)
    const unit = readValue(unitIndex)
    const bimIdsRaw = readValue(bimIdsIndex)

    if (
      !id &&
      !name &&
      !code &&
      !boqItemIdValue &&
      !boqItemCodeValue &&
      !inspectionLotNumber &&
      !acceptancePart &&
      !acceptanceContent &&
      !String(actualFinishDateRaw ?? '').trim() &&
      !workVolumeRaw &&
      !unit &&
      !bimIdsRaw
    ) {
      continue
    }

    const missingFields = [
      { name: '检验批编号', value: inspectionLotNumber },
      { name: '区域部位', value: acceptancePart },
      { name: '检验批内容', value: acceptanceContent }
    ]
      .filter(({ value }) => !value)
      .map(({ name }) => name)

    if (missingFields.length > 0) {
      throw new Error(
        `第 ${rowNumber} 行缺少必要字段：${missingFields.join(
          '、'
        )}，请检查该行对应单元格是否为空`
      )
    }

    let actualFinishDate: number | null = null
    if (String(actualFinishDateRaw ?? '').trim()) {
      actualFinishDate = parseExcelDate(actualFinishDateRaw)
      if (!actualFinishDate) {
        throw new Error(
          `第 ${rowNumber} 行验收日期格式不正确（当前值：${String(
            actualFinishDateRaw
          )}），请使用 2026-01-01 这类日期格式`
        )
      }
    }

    let workVolume: number | null = null
    if (workVolumeRaw) {
      const parsed = Number.parseFloat(workVolumeRaw)
      if (Number.isNaN(parsed)) {
        throw new Error(
          `第 ${rowNumber} 行工程量不是有效数字（当前值：${workVolumeRaw}），请填写纯数字`
        )
      }
      workVolume = parsed
    }

    // 根据唯一构件编码 (bimIds) 解析补全 BIM 对象属性 (modelId, applicationId)
    let BIM = null
    if (bimIdsRaw) {
      const rawBimIds = bimIdsRaw
        .split(/[,，;；、]/)
        .map((s: string) => s.trim())
        .filter(Boolean)
      const invalidRangePart = findInvalidComponentCodeRanges(rawBimIds)[0]
      if (invalidRangePart) {
        throw new Error(
          `第 ${rowNumber} 行关联构件ID中包含错误的连写方式：'${invalidRangePart}'，连写只能包含一个波浪号`
        )
      }
      const bimIds = rawBimIds.flatMap((part) => expandComponentCodeRange(part))
      if (bimIds.length > 0) {
        const bimEntryMap = new Map<
          string,
          { modelId: string; applicationIds: string[]; bimIds: string[] }
        >()
        for (const bimId of bimIds) {
          const matches = bimMap.get(bimId) || []
          if (matches.length > 0) {
            // 只取第一个匹配以防多版本倍增构件数量
            const match = matches[0]
            if (!bimEntryMap.has(match.modelId)) {
              bimEntryMap.set(match.modelId, {
                modelId: match.modelId,
                applicationIds: [],
                bimIds: []
              })
            }
            const entry = bimEntryMap.get(match.modelId)!
            entry.applicationIds.push(match.applicationId)
            entry.bimIds.push(bimId)
          } else {
            // 兜底逻辑：若无法匹配项目下任何模型构件，则视作 modelId = ''，保留输入
            const defaultModelId = ''
            if (!bimEntryMap.has(defaultModelId)) {
              bimEntryMap.set(defaultModelId, {
                modelId: defaultModelId,
                applicationIds: [],
                bimIds: []
              })
            }
            const entry = bimEntryMap.get(defaultModelId)!
            entry.applicationIds.push(bimId)
            entry.bimIds.push(bimId)
          }
        }
        BIM = Array.from(bimEntryMap.values())
      }
    }

    // 解析该行对应的 BOQ 清单项：清单项ID > 清单项编码 > 旧模板的“编码”
    let boqItem = boqItemIdValue ? boqItemById.get(boqItemIdValue) : undefined
    if (!boqItem && boqItemCodeValue) {
      boqItem = boqItemByCode.get(boqItemCodeValue)
    }
    if (!boqItem && code) {
      boqItem = boqItemByCode.get(code)
    }
    if (!boqItem && (boqItemIdValue || boqItemCodeValue)) {
      const enteredCode = boqItemCodeValue || boqItemIdValue
      throw new Error(
        `第 ${rowNumber} 行未匹配到清单项${
          enteredCode ? `（${enteredCode}）` : ''
        }：请在“清单项编码”列填写项目内已有的清单项编码，或填写“清单项ID”`
      )
    }

    importRows.push({
      id: id || null,
      rowNumber,
      flowId: null,
      boqItemId: boqItem ? boqItem.id : null,
      name: name || acceptancePart,
      code: code || null,
      inspectionLotNumber,
      acceptancePart,
      acceptanceContent,
      actualStartDate: actualFinishDate,
      actualFinishDate,
      inspector: null,
      attachments: [],
      workVolume,
      unit: unit || null,
      BIM,
      approveStatus: null
    })
  }

  return importRows
}

const getErrorMessage = (e: unknown): string => {
  if (e instanceof Error) return e.message
  return String(e)
}

// 在后端内存中构建 bimId 到 modelId / applicationId 的映射关系表 (等价于前端 WorldTree.ts 机制)
const buildBimNodesMap = async (projectDb: any, projectId: string) => {
  const bimIdMap = new Map<string, Array<{ modelId: string; applicationId: string }>>()
  try {
    // 1. 获取项目下所有的模型版本
    const commits = await projectDb('commits')
      .join('stream_commits', 'commits.id', 'stream_commits.commitId')
      .where('stream_commits.streamId', projectId)
      .select('commits.id as commitId', 'commits.referencedObject')

    if (!commits.length) return bimIdMap

    const commitIds = commits.map((c: any) => c.commitId)
    const branchCommits = await projectDb('branch_commits')
      .whereIn('commitId', commitIds)
      .select('branchId', 'commitId')
    const commitToBranchMap = new Map<string, string>()
    for (const bc of branchCommits) {
      commitToBranchMap.set(bc.commitId, bc.branchId)
    }

    const commitIdMap = new Map<string, string>() // referencedObject.id -> commitId
    for (const c of commits) {
      commitIdMap.set(c.referencedObject, c.commitId)
    }

    // 2. 获取对应的所有顶层三维根对象，提取闭包映射，用以做版本归属判定
    const rootObjectIds = commits.map((c: any) => c.referencedObject)
    const rootObjects = await projectDb('objects')
      .whereIn('id', rootObjectIds)
      .select('id', 'data')

    const objectToModelsMap = new Map<string, Set<string>>() // objectId -> Set of commitIds
    for (const rootObj of rootObjects) {
      const commitId = commitIdMap.get(rootObj.id)
      if (!commitId) continue

      const data =
        typeof rootObj.data === 'string' ? JSON.parse(rootObj.data) : rootObj.data
      const closure = data?.__closure || {}
      for (const childId of Object.keys(closure)) {
        if (!objectToModelsMap.has(childId)) {
          objectToModelsMap.set(childId, new Set())
        }
        objectToModelsMap.get(childId)!.add(commitId)
      }

      if (!objectToModelsMap.has(rootObj.id)) {
        objectToModelsMap.set(rootObj.id, new Set())
      }
      objectToModelsMap.get(rootObj.id)!.add(commitId)
    }

    // 3. 拉取项目下所有的构件数据并在内存中装配
    const objects = await projectDb('objects')
      .where('streamId', projectId)
      .select('id', 'data')

    const modelDefaultSpaceCode = new Map<string, string>() // commitId -> spaceCode
    for (const obj of objects) {
      const data = typeof obj.data === 'string' ? JSON.parse(obj.data) : obj.data
      if (isProjectInfoNode(data)) {
        const sc = getPropertyValue(data, ['空间代码', 'spacecode'])
        if (sc) {
          const belongsToCommits = objectToModelsMap.get(obj.id)
          if (belongsToCommits) {
            for (const cid of belongsToCommits) {
              modelDefaultSpaceCode.set(cid, sc)
            }
          }
        }
      }
    }

    for (const obj of objects) {
      const data = typeof obj.data === 'string' ? JSON.parse(obj.data) : obj.data
      if (isProjectInfoNode(data)) continue

      const serialNum = getPropertyValue(data, ['序号码', '序号', 'serialnumber']) || ''

      if (!serialNum) continue

      const belongsToCommits = objectToModelsMap.get(obj.id)
      if (!belongsToCommits) continue

      for (const cid of belongsToCommits) {
        const bimId = serialNum
        if (bimId.trim()) {
          if (!bimIdMap.has(bimId)) {
            bimIdMap.set(bimId, [])
          }
          bimIdMap.get(bimId)!.push({
            modelId: commitToBranchMap.get(cid) || cid,
            applicationId: obj.id
          })
        }
      }
    }
  } catch (err) {
    // 容错日志，但不影响主导入流程运行
    console.error('Failed to build bimNodesMap in backend:', err)
  }

  return bimIdMap
}

const isProjectInfoNode = (raw: any): boolean => {
  if (!raw) return false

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

const getPropertyValue = (raw: any, aliases: string[]): string | null => {
  if (!raw || typeof raw !== 'object') return null

  const clean = (val: string) =>
    val.toLowerCase().replace(/[\s_.:/\\()[\]{}（）-]/g, '')
  const normalizedAliases = aliases.map(clean)

  const entries: Array<{ key: string; path: string; value: any }> = []
  const visited = new Set()

  const flatten = (obj: any, currentPath = '') => {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj) || visited.has(obj))
      return
    visited.add(obj)

    const ignoredKeys = [
      '__closure',
      'displayMesh',
      'displayValue',
      'totalChildrenCount',
      '__importedUrl',
      '__parents',
      'bbox'
    ]

    for (const [key, rawValue] of Object.entries(obj)) {
      if (ignoredKeys.includes(key)) continue

      const newPath = currentPath ? `${currentPath}.${key}` : key

      if (
        rawValue &&
        typeof rawValue === 'object' &&
        !Array.isArray(rawValue) &&
        'name' in rawValue &&
        'value' in rawValue
      ) {
        const param = rawValue as { name?: any; value?: any }
        const parameterName =
          typeof param.name === 'string' && param.name.length ? param.name : key
        entries.push({
          key: parameterName,
          path: newPath,
          value: param.value
        })
        continue
      }

      if (rawValue && typeof rawValue === 'object' && !Array.isArray(rawValue)) {
        flatten(rawValue, newPath)
        continue
      }

      entries.push({
        key,
        path: newPath,
        value: rawValue
      })
    }
  }

  flatten(raw)

  const formatVal = (value: any): string | null => {
    if (value === null || value === undefined || value === '') return null
    if (Array.isArray(value)) return value.length ? value.join(', ') : null
    if (typeof value === 'object') return null
    return String(value)
  }

  const exactMatch = entries.find((entry) => {
    const keyNorm = clean(entry.key)
    const pathNorm = clean(entry.path)
    return normalizedAliases.some((alias) => keyNorm === alias || pathNorm === alias)
  })
  if (exactMatch) return formatVal(exactMatch.value)

  const fuzzyMatch = entries.find((entry) => {
    const keyNorm = clean(entry.key)
    const pathNorm = clean(entry.path)
    return normalizedAliases.some(
      (alias) => keyNorm.includes(alias) || pathNorm.includes(alias)
    )
  })
  if (fuzzyMatch) return formatVal(fuzzyMatch.value)

  return null
}
