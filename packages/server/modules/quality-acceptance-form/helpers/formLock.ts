/**
 * 质量验收单的"锁定"判定。
 *
 * 业务规则：查验中（PENDING）、已查验（APPROVED）的单据已经进入查验流程，
 * 禁止编辑（含附件上传）；被月度验工占用（occupiedMeasurementId 非空）的单据同样禁止编辑。
 * 前端列表按钮、GraphQL 更新接口、Excel/第三方导入共用这里的判定，避免口径不一致。
 */
export const LOCKED_QUALITY_ACCEPTANCE_APPROVE_STATUSES = [
  'PENDING',
  'APPROVED'
] as const

export const normalizeQualityAcceptanceApproveStatus = (
  status?: string | number | null
): string =>
  status === null || status === undefined ? '' : String(status).trim().toUpperCase()

export const isQualityAcceptanceFormStatusLocked = (params: {
  approveStatus?: string | number | null
}): boolean =>
  (LOCKED_QUALITY_ACCEPTANCE_APPROVE_STATUSES as readonly string[]).includes(
    normalizeQualityAcceptanceApproveStatus(params.approveStatus)
  )

export const isQualityAcceptanceFormLocked = (params: {
  approveStatus?: string | number | null
  occupiedMeasurementId?: string | null
}): boolean =>
  !!params.occupiedMeasurementId || isQualityAcceptanceFormStatusLocked(params)

export const QUALITY_ACCEPTANCE_LOCKED_BY_STATUS_MESSAGE =
  '该质量验收单处于查验中或已查验状态，不可编辑'
export const QUALITY_ACCEPTANCE_OCCUPIED_MESSAGE =
  '该质量验收单已被月度验工关联，不可修改'

export const QUALITY_ACCEPTANCE_REVIEW_STATUSES = [
  'DRAFT',
  'PENDING',
  'RETURNED',
  'APPROVED'
] as const

export type QualityAcceptanceReviewStatus =
  (typeof QUALITY_ACCEPTANCE_REVIEW_STATUSES)[number]

/**
 * 归一化质量验收单的审批流程状态；空值或未知值默认视作草稿（DRAFT）。
 */
export const normalizeQualityAcceptanceReviewStatus = (
  status?: string | null
): QualityAcceptanceReviewStatus => {
  const normalized =
    status === null || status === undefined ? '' : String(status).trim().toUpperCase()
  if (!normalized) return 'DRAFT'
  if ((QUALITY_ACCEPTANCE_REVIEW_STATUSES as readonly string[]).includes(normalized)) {
    return normalized as QualityAcceptanceReviewStatus
  }
  return 'DRAFT'
}

/**
 * 若存在审批流绑定，则以绑定状态推导质量验收审批状态；否则回退到表单自身 reviewStatus。
 */
export const resolveQualityAcceptanceReviewStatus = (params: {
  bindingStatus?: string | null
  reviewStatus?: string | null
}): QualityAcceptanceReviewStatus => {
  const bindingStatus =
    params.bindingStatus === null || params.bindingStatus === undefined
      ? ''
      : String(params.bindingStatus).trim().toUpperCase()

  if (bindingStatus) {
    if (bindingStatus === 'IN_REVIEW') return 'PENDING'
    if (bindingStatus === 'RETURNED') return 'RETURNED'
    if (bindingStatus === 'APPROVED') return 'APPROVED'
    if (bindingStatus === 'DRAFT' || bindingStatus === 'CANCELED') return 'DRAFT'
  }

  return normalizeQualityAcceptanceReviewStatus(params.reviewStatus)
}

const isCreatorOrSubmitter = (params: {
  creatorId?: string | null
  lastSubmittedBy?: string | null
  userId?: string | null
  includeSubmitter?: boolean
}): boolean => {
  if (!params.userId) return false
  if (params.creatorId === params.userId) return true
  if (params.includeSubmitter && params.lastSubmittedBy === params.userId) return true
  return false
}

export const canEditQualityAcceptanceForm = (params: {
  reviewStatus?: string | null
  creatorId?: string | null
  lastSubmittedBy?: string | null
  occupiedMeasurementId?: string | null
  userId?: string | null
  isAdmin?: boolean
}): boolean => {
  const status = normalizeQualityAcceptanceReviewStatus(params.reviewStatus)
  if (status === 'PENDING') return false
  if (status === 'APPROVED') return Boolean(params.isAdmin)
  if (params.occupiedMeasurementId) return false

  if (status === 'RETURNED') {
    return (
      Boolean(params.isAdmin) ||
      isCreatorOrSubmitter({
        creatorId: params.creatorId,
        lastSubmittedBy: params.lastSubmittedBy,
        userId: params.userId,
        includeSubmitter: true
      })
    )
  }

  return (
    Boolean(params.isAdmin) ||
    !params.creatorId ||
    isCreatorOrSubmitter({
      creatorId: params.creatorId,
      userId: params.userId
    })
  )
}

export const canSubmitQualityAcceptanceForm = (params: {
  reviewStatus?: string | null
  creatorId?: string | null
  lastSubmittedBy?: string | null
  userId?: string | null
  isAdmin?: boolean
}): boolean => {
  const status = normalizeQualityAcceptanceReviewStatus(params.reviewStatus)
  if (status === 'DRAFT') {
    return (
      Boolean(params.isAdmin) ||
      !params.creatorId ||
      isCreatorOrSubmitter({
        creatorId: params.creatorId,
        userId: params.userId
      })
    )
  }
  if (status === 'RETURNED') {
    return (
      Boolean(params.isAdmin) ||
      isCreatorOrSubmitter({
        creatorId: params.creatorId,
        lastSubmittedBy: params.lastSubmittedBy,
        userId: params.userId,
        includeSubmitter: true
      })
    )
  }
  return false
}

export const canDeleteQualityAcceptanceForm = (params: {
  reviewStatus?: string | null
  creatorId?: string | null
  lastSubmittedBy?: string | null
  occupiedMeasurementId?: string | null
  approveStatus?: string | number | null
  userId?: string | null
  isAdmin?: boolean
}): boolean => {
  if (
    params.occupiedMeasurementId ||
    isQualityAcceptanceFormStatusLocked({ approveStatus: params.approveStatus })
  ) {
    return false
  }

  const status = normalizeQualityAcceptanceReviewStatus(params.reviewStatus)
  if (status === 'DRAFT') {
    return (
      Boolean(params.isAdmin) ||
      !params.creatorId ||
      isCreatorOrSubmitter({
        creatorId: params.creatorId,
        userId: params.userId
      })
    )
  }
  if (status === 'RETURNED') {
    return (
      Boolean(params.isAdmin) ||
      isCreatorOrSubmitter({
        creatorId: params.creatorId,
        lastSubmittedBy: params.lastSubmittedBy,
        userId: params.userId,
        includeSubmitter: true
      })
    )
  }
  if (status === 'PENDING') {
    return Boolean(params.isAdmin)
  }
  return false
}
