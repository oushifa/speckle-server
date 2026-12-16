/* eslint-disable @typescript-eslint/no-explicit-any */
import type { TokenResourceIdentifierType } from '@/modules/core/domain/tokens/types'
import type { BaseMetaRecord } from '@/modules/core/helpers/meta'
import type { Nullable } from '@/modules/shared/helpers/typeHelper'
import type { ServerRoles } from '@speckle/shared'

export type UserRecord = {
  id: string
  suuid: string
  createdAt: Date
  name: string
  bio: Nullable<string>
  company: Nullable<string>
  email: string
  verified: boolean
  avatar: Nullable<string>
  profiles: Nullable<string>
  /**
   * Marked as optional, cause most queries delete it
   */
  passwordDigest?: Nullable<string>
  ip: Nullable<string>
  phone?: Nullable<string>
}

/**
 * Reduced record with fields that are OK to show publicly
 */
export type LimitedUserRecord = Pick<
  UserRecord,
  'id' | 'name' | 'bio' | 'company' | 'verified' | 'avatar' | 'createdAt'
>

export type UserWithRole<User extends LimitedUserRecord = UserRecord> = User & {
  role: ServerRoles
}

export type UsersMetaRecord<V = any> = {
  userId: string
} & BaseMetaRecord<V>

export type ServerAclRecord = {
  userId: string
  role: string
}

export const ProjectRecordVisibility = <const>{
  Public: 'public',
  Private: 'private',
  Workspace: 'workspace'
}

export type ProjectRecordVisibility =
  (typeof ProjectRecordVisibility)[keyof typeof ProjectRecordVisibility]

export const StreamType = <const>{
  Project: 'project',
  Library: 'library'
}

export type StreamType = (typeof StreamType)[keyof typeof StreamType]

export type StreamRecord = {
  id: string
  name: string
  type?: StreamType
  address: Nullable<string>
  progress: Nullable<number>
  startDate: Nullable<bigint>
  endDate: Nullable<bigint>
  timeZone: Nullable<string>
  responsible: Nullable<string>
  status: Nullable<string>
  projectNumber?: Nullable<string>
  contractCode?: Nullable<string>
  contractName?: Nullable<string>
  employer?: Nullable<string>
  contractor?: Nullable<string>
  constructionUnit?: Nullable<string>
  supervisionUnit?: Nullable<string>
  projectGuid?: Nullable<string>
  bidSection?: Nullable<string>
  contractPrice?: Nullable<number>
  businessUnit?: Nullable<string>
  businessUnitName?: Nullable<string>
  companyId?: Nullable<string>
  companyName?: Nullable<string>
  projectPackageItemguid?: Nullable<string>
  description: Nullable<string>
  clonedFrom: Nullable<string>
  createdAt: Date
  updatedAt: Date
  allowPublicComments: boolean
  workspaceId: Nullable<string>
  regionKey: Nullable<string>
  visibility: ProjectRecordVisibility
  usage?: Nullable<string>
}

export type StreamAclRecord = {
  userId: string
  resourceId: string
  role: string
}

export type StreamFavoriteRecord = {
  streamId: string
  userId: string
  createdAt: Date
  cursor: string
}

export type ServerConfigRecord = {
  id: number
  name: string
  company: string
  description: string
  adminContact: string
  termsOfService: string
  canonicalUrl: string
  completed: boolean
  inviteOnly: boolean
  guestModeEnabled: boolean
}

export type ServerInfo = ServerConfigRecord & {
  /**
   * Dynamically resolved from env vars
   */
  version: string
  migration?: { movedFrom?: string; movedTo?: string }
  configuration: {
    objectSizeLimitBytes: number
    objectMultipartUploadSizeLimitBytes: number
    isEmailEnabled: boolean
    emailVerificationTimeoutMinutes: number
  }
}

export type CommitRecord = {
  id: string
  referencedObject: string
  author: Nullable<string>
  message: Nullable<string>
  createdAt: Date
  sourceApplication: Nullable<string>
  totalChildrenCount: Nullable<number>
  parents: Nullable<string[]>
}

export type BranchCommitRecord = {
  branchId: string
  commitId: string
}

export type StreamCommitRecord = {
  streamId: string
  commitId: string
}

export type BranchRecord = {
  id: string
  streamId: string
  authorId: string | null
  name: string
  description: Nullable<string>
  approveStatus?: Nullable<string>
  /**
   * 图纸库（drawings）专用：标识该 branch 归属的业务项目 id。普通模型 branch 为空。
   */
  projectId?: Nullable<string>
  createdAt: Date
  updatedAt: Date
}

export type QualityAcceptanceFormRecord = {
  id: string
  name?: Nullable<string>
  boqItemId?: Nullable<string>
  code?: Nullable<string>
  inspectionLotNumber?: Nullable<string>
  acceptancePart?: Nullable<string>
  acceptanceContent?: Nullable<string>
  actualStartDate?: Nullable<string>
  actualFinishDate?: Nullable<string>
  inspector?: Nullable<string>
  attachments?: Nullable<string[]>
  processAttachments?: Nullable<string[]>
  creator?: Nullable<string>
  project_id?: Nullable<string>
  workVolume?: Nullable<number>
  unit?: Nullable<string>
  BIMelement?: Nullable<string[]>
  BIM?: Nullable<
    Array<{
      modelId: string
      applicationIds: string[]
      bimIds: (string | null)[]
    }>
  >
  timeZone?: Nullable<string>
  approveStatus?: Nullable<string>
  reviewStatus?: Nullable<string>
  flowInstanceId?: Nullable<string>
  occupiedMeasurementId?: Nullable<string>
  createdAt: Date
  updatedAt: Date
}

export type MonthlyMeasurementRecord = {
  id: string
  project_id: string
  unit?: Nullable<string>
  code: string
  baseDate: string
  approveStatus?: Nullable<string>
  flowInstanceId?: Nullable<string>
  creator?: Nullable<string>
  roundName?: Nullable<string>
  startDate?: Nullable<string>
  endDate?: Nullable<string>
  contractCode?: Nullable<string>
  paymentPhase?: Nullable<string>
  detailedDescription?: Nullable<string>
  safetyMeasureId?: Nullable<string>
  /** 本期月度验工是否并入安全文明措施费（0 期特例用） */
  includeSafetyMeasure?: boolean
  /** 并入时选中的分部工程 id（jsonb） */
  safetySectionIds?: Nullable<string[]>
  createdAt: Date
  updatedAt: Date
}

export type MonthlyMeasurementDetailRecord = {
  id: string
  measurementId: string
  acceptanceAttachments?: Nullable<string[]>
  supervisionOpinion?: Nullable<string>
  supervisionAuditor?: Nullable<string>
  supervisionDate?: Nullable<Date>
  headquartersOpinion?: Nullable<string>
  headquartersAuditor?: Nullable<string>
  headquartersDate?: Nullable<Date>
  investmentOpinion?: Nullable<string>
  investmentAuditor?: Nullable<string>
  investmentDate?: Nullable<Date>
  ownerOpinion?: Nullable<string>
  ownerAuditor?: Nullable<string>
  ownerDate?: Nullable<Date>
  createdAt: Date
  updatedAt: Date
}

export type MonthlyPaymentDetailRecord = {
  id: string
  measurementId: string
  paymentAttachments?: Nullable<string[]>
  extraPayItems?: Nullable<
    Array<{
      prepaymentItemId: string
      category: string
      name: string
      contractorPayAmt?: Nullable<number>
      investmentPayAmt?: Nullable<number>
      contractPayAmt?: Nullable<number>
      leaderPayAmt?: Nullable<number>
    }>
  >
  interimPayProgress?: Nullable<number>
  migrantWorkerSalary?: Nullable<number>
  interimRemark?: Nullable<string>
  contractorSign?: Nullable<string>
  supervisionSign?: Nullable<string>
  preparerSign?: Nullable<string>
  interimSignDate?: Nullable<Date>
  createdAt: Date
  updatedAt: Date
}

export type MonthlyPaymentRequestRecord = {
  id: string
  measurementId: string
  requestAttachments?: Nullable<string[]>
  lastCumulativePayment?: Nullable<number>
  contractAmount?: Nullable<number>
  contractorPayAmt?: Nullable<number>
  supervisionPayAmt?: Nullable<number>
  headquartersPayAmt?: Nullable<number>
  investmentPayAmt?: Nullable<number>
  contractPayAmt?: Nullable<number>
  leaderPayAmt?: Nullable<number>
  reqContractorOpinion?: Nullable<string>
  reqContractorAuditor?: Nullable<string>
  reqContractorDate?: Nullable<Date>
  reqSupervisionOpinion?: Nullable<string>
  reqSupervisionAuditor?: Nullable<string>
  reqSupervisionDate?: Nullable<Date>
  reqHeadquartersOpinion?: Nullable<string>
  reqHeadquartersAuditor?: Nullable<string>
  reqHeadquartersDate?: Nullable<Date>
  reqInvestmentOpinion?: Nullable<string>
  reqInvestmentAuditor?: Nullable<string>
  reqInvestmentDate?: Nullable<Date>
  reqContractOpinion?: Nullable<string>
  reqContractAuditor?: Nullable<string>
  reqContractDate?: Nullable<Date>
  reqLeaderOpinion?: Nullable<string>
  reqLeaderAuditor?: Nullable<string>
  reqLeaderDate?: Nullable<Date>
  createdAt: Date
  updatedAt: Date
}

export type MonthlyPaymentRequestEditChange = {
  role:
    | 'contractor'
    | 'supervision'
    | 'headquarters'
    | 'investment'
    | 'contract'
    | 'leader'
  roleLabel: string
  field: string
  fieldLabel: string
  fieldType: 'amount' | 'opinion'
  before: number | string | null
  after: number | string | null
}

export type MonthlyPaymentRequestEditLogRecord = {
  id: string
  measurementId: string
  projectId: string
  operatorId: string
  operatorName: string
  editReason?: Nullable<string>
  changes: MonthlyPaymentRequestEditChange[]
  createdAt: Date
}

export type MonthlyMeasurementItemRecord = {
  id: string
  measurementId: string
  boqItemId: string
  boqCode?: Nullable<string>
  boqName?: Nullable<string>
  boqParentId?: Nullable<string>
  boqDepth: number
  isSummaryRow: boolean
  sortIndex: number
  uom?: Nullable<string>
  pendingTotalQty?: Nullable<number>
  approvedCumulativeQty?: Nullable<number>
  measuredQty?: Nullable<number>
  price?: Nullable<number>
  remark?: Nullable<string>
  sourceAcceptanceIds?: Nullable<string[]>
  contractorQty?: Nullable<number>
  supervisionQty?: Nullable<number>
  headquartersQty?: Nullable<number>
  investmentQty?: Nullable<number>
  contractorPayAmt?: Nullable<number>
  investmentPayAmt?: Nullable<number>
  contractPayAmt?: Nullable<number>
  leaderPayAmt?: Nullable<number>
  lastCumulativeQty?: Nullable<number>
  yearlyCumulativeQty?: Nullable<number>
  lastCumulativePay?: Nullable<number>
  /** 该清单项是否属于安全文明措施费（由分部工程推导） */
  isSafetyMeasure?: boolean
  createdAt: Date
  updatedAt: Date
}

export type SafetyMeasureRecord = {
  id: string
  project_id: string
  unit?: Nullable<string>
  code: string
  baseDate: string
  roundName: string
  startDate?: Nullable<string>
  endDate?: Nullable<string>
  boqSectionIds?: Nullable<string[]>
  approveStatus?: Nullable<string>
  flowInstanceId?: Nullable<string>
  creator?: Nullable<string>
  /** 由哪张月度验工自动生成；为 null 表示手工单据 */
  sourceMeasurementId?: Nullable<string>
  createdAt: Date
  updatedAt: Date
}

export type SafetyMeasureDetailRecord = {
  id: string
  safetyMeasureId: string
  attachments?: Nullable<Array<{ blobId: string; name: string }>>
  supervisionOpinion?: Nullable<string>
  supervisionAuditor?: Nullable<string>
  supervisionDate?: Nullable<Date>
  headquartersOpinion?: Nullable<string>
  headquartersAuditor?: Nullable<string>
  headquartersDate?: Nullable<Date>
  engineeringOpinion?: Nullable<string>
  engineeringAuditor?: Nullable<string>
  engineeringDate?: Nullable<Date>
  contractOpinion?: Nullable<string>
  contractAuditor?: Nullable<string>
  contractDate?: Nullable<Date>
  createdAt: Date
  updatedAt: Date
}

export type SafetyMeasureItemRecord = {
  id: string
  safetyMeasureId: string
  boqItemId: string
  boqCode?: Nullable<string>
  boqName?: Nullable<string>
  boqParentId?: Nullable<string>
  boqDepth: number
  isSummaryRow: boolean
  sortIndex: number
  uom?: Nullable<string>
  price?: Nullable<number>
  contractQty?: Nullable<number>
  contractAmount?: Nullable<number>
  contractorQty?: Nullable<number>
  contractorAmount?: Nullable<number>
  supervisionQty?: Nullable<number>
  supervisionAmount?: Nullable<number>
  headquartersQty?: Nullable<number>
  headquartersAmount?: Nullable<number>
  engineeringQty?: Nullable<number>
  engineeringAmount?: Nullable<number>
  contractDeptQty?: Nullable<number>
  contractDeptAmount?: Nullable<number>
  /** 明细行备注：流程结束前由当前节点审批人填写 */
  remark?: Nullable<string>
  createdAt: Date
  updatedAt: Date
}

export type ProjectCostSummaryRecord = {
  projectId: string
  totalContractAmount: number
  completedAmount: number
  currentMonthCompletedAmount: number
  lastRecalculatedAt: Date
  createdAt: Date
  updatedAt: Date
}

export type ModelFolderRecord = {
  id: string
  streamId: string
  parentFolderId: Nullable<string>
  name: string
  createdAt: Date
  updatedAt: Date
}

export type ModelFolderModelRecord = {
  folderId: string
  modelId: string
  streamId: string
  createdAt: Date
}

export type ApprovalFlowDefinitionRecord = {
  id: string
  templateId: string
  projectId: Nullable<string>
  name: string
  resourceType: string
  isActive: boolean
  version: number
  previousVersionId: Nullable<string>
  triggerConfig: Nullable<Record<string, unknown>>
  effectConfig: Nullable<Record<string, unknown>>
  formSchema: Nullable<
    Array<{
      key: string
      name: string
      type: string
      required?: boolean
      placeholder?: string | null
      options?: Array<{
        label: string
        value: string
      }>
    }>
  >
  createdBy: string
  createdAt: Date
  updatedAt: Date
}

export type ApprovalFlowBindingRecord = {
  id: string
  projectId: string
  subjectType: string
  subjectId: string
  subjectTable: Nullable<string>
  subjectKey: string
  definitionId: string
  templateId: string
  currentInstanceId: Nullable<string>
  currentRoundNo: number
  status: string
  lastSubmittedAt: Nullable<Date>
  lastSubmittedBy: Nullable<string>
  lastReturnedAt: Nullable<Date>
  lastReturnedBy: Nullable<string>
  finishedAt: Nullable<Date>
  metadata: Nullable<Record<string, unknown>>
  createdAt: Date
  updatedAt: Date
  creator: string
  updater: string
}

export type ApprovalFlowInstanceRecord = {
  id: string
  bindingId: Nullable<string>
  roundNo: number
  definitionId: Nullable<string>
  templateId: string
  definitionVersion: Nullable<number>
  projectId: Nullable<string>
  resourceType: string
  resourceId: Nullable<string>
  formData: Nullable<Record<string, unknown>>
  subjectSnapshot: Nullable<Record<string, unknown>>
  flowSnapshot: Nullable<Record<string, unknown>>
  status: string
  currentStep: number
  createdBy: string
  createdAt: Date
  updatedAt: Date
}

export type ApprovalFlowActionRecord = {
  id: string
  instanceId: string
  stepId: Nullable<string>
  action: string
  fromStatus: Nullable<string>
  toStatus: Nullable<string>
  comment: Nullable<string>
  metadata: Nullable<Record<string, unknown>>
  actorId: string
  createdAt: Date
}

export type ApprovalFlowDefinitionStepRecord = {
  id: string
  definitionId: string
  name: string
  stepIndex: number
  approverIds: string[]
  requiredApprovals: number
  timeoutHours: Nullable<number>
  createdAt: Date
}

export type ApprovalFlowInstanceStepRecord = {
  id: string
  instanceId: string
  definitionStepId: Nullable<string>
  name: string
  stepIndex: number
  status: string
  approverIds: string[]
  requiredApprovals: number
  approvedByIds: string[]
  stepSnapshot: Nullable<Record<string, unknown>>
  startedAt: Nullable<Date>
  dueAt: Nullable<Date>
  completedAt: Nullable<Date>
  createdAt: Date
}

export type ApprovalFlowInstanceStepFormSnapshotRecord = {
  id: string
  instanceId: string
  stepId: string
  stepIndex: number
  snapshotType: string
  sourceType: string
  sourceId: Nullable<string>
  triggeredBy: string
  actionId: Nullable<string>
  formSnapshot: Record<string, unknown>
  createdAt: Date
}

export type ObjectRecord = {
  id: string
  speckleType: string
  totalChildrenCount: Nullable<number>
  totalChildrenCountByDepth: Nullable<Record<string, unknown>>
  createdAt: Date
  data: Nullable<Record<string, unknown>>
  streamId: string
}

export type InvalidTokenResult = {
  valid: false
  /**
   * The ID of the token used for validation.
   * This is the first 10 characters of the token string.
   */
  tokenId: string
}

export type ValidTokenResult = {
  valid: true
  scopes: string[]
  userId: string
  /**
   * The ID of the token used for validation.
   * This is the first 10 characters of the token string.
   */
  tokenId: string
  role: ServerRoles
  /**
   * Set, if the token is an app token
   */
  appId: Nullable<string>
  /**
   * Set, if the token has resource access limits (e.g. only access to specific projects)
   */
  resourceAccessRules: Nullable<TokenResourceAccessRecord[]>
}

export type TokenValidationResult = InvalidTokenResult | ValidTokenResult

export type TokenScopesRecord = {
  tokenId: string
  scopeName: string
}

export type ServerAppRecord = {
  id: string
  secret: Nullable<string>
  name: string
  description: Nullable<string>
  termsAndConditionsLink: Nullable<string>
  logo: Nullable<string>
  public: boolean
  trustByDefault: boolean
  authorId: string
  createdAt: Date
  redirectUrl: string
}

export type TokenResourceAccessRecord = {
  tokenId: string
  resourceId: string
  resourceType: TokenResourceIdentifierType
}
