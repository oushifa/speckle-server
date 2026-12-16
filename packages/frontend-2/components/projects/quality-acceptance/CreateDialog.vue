<template>
  <LayoutDialog
    v-model:open="open"
    max-width="lg"
    :buttons="dialogButtons"
    :prevent-close-on-click-outside="confirmOpen || isBusy"
  >
    <template #header>{{ dialogTitle }}</template>
    <div class="space-y-4">
      <!-- 状态横幅 -->
      <div
        v-if="statusBanner"
        class="rounded-lg border p-3 text-xs leading-relaxed"
        :class="statusBanner.classes"
      >
        <div class="font-semibold">{{ statusBanner.title }}</div>
        <div v-if="statusBanner.description" class="mt-0.5 opacity-90">
          {{ statusBanner.description }}
        </div>
      </div>
      <div
        v-else-if="props.businessFieldsLocked"
        class="text-xs text-warning-darker bg-warning-lighter/40 border border-warning/30 rounded p-2"
      >
        当前单据处于查验中或已查验状态，表单主体字段锁定只读，支持维护并保存附件/过程文件。
      </div>
      <div v-else class="text-body-sm text-foreground-2">填写验批信息</div>

      <!-- 3 节点流程进度条 -->
      <div
        v-if="showFlowSection"
        class="rounded-lg border border-outline-3 bg-foundation-2/50 p-3 space-y-2.5"
      >
        <div class="text-xs font-semibold text-foreground">审批流程进度</div>
        <div class="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3">
          <template v-for="(node, idx) in flowProgressNodes" :key="node.id">
            <div
              v-if="idx > 0"
              class="hidden sm:flex items-center justify-center text-foreground-3 shrink-0"
            >
              <ArrowRight class="h-4 w-4" />
            </div>
            <div
              class="flex-1 rounded-lg border px-3 py-2 text-xs transition-colors"
              :class="node.cardClasses"
            >
              <div class="flex items-center justify-between gap-2">
                <span class="font-semibold text-foreground">{{ node.title }}</span>
                <span
                  class="rounded-full px-1.5 py-0.5 text-[10px] font-medium shrink-0"
                  :class="node.badgeClasses"
                >
                  {{ node.statusLabel }}
                </span>
              </div>
              <div
                v-if="node.subtitle"
                class="mt-1 text-[11px] text-foreground-2 truncate"
                :title="node.subtitle"
              >
                {{ node.subtitle }}
              </div>
            </div>
          </template>
        </div>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div class="md:col-span-2">
          <div class="text-body-sm font-medium mb-2">
            清单项名称
            <span class="text-danger">*</span>
          </div>
          <BoqTreeSelect
            v-model="selectedChecklistId"
            :project-id="projectId || ''"
            :multiple="false"
            leaf="item"
            :disabled="isBusy || isFormFieldsDisabled"
            @selected="onChecklistSelected"
          />
        </div>
        <FormTextInput
          v-model="form.code"
          name="quality-acceptance-code"
          label="清单项编码"
          show-label
          show-required
          :disabled="true"
          placeholder="选择清单项后自动填充"
        />
        <FormTextInput
          v-model="form.inspectionLotNumber"
          name="quality-acceptance-inspection-lot-number"
          label="检验批号"
          show-label
          show-required
          placeholder="请输入检验批号"
          :disabled="isFormFieldsDisabled"
        />
        <FormTextInput
          v-model="form.acceptancePart"
          name="quality-acceptance-part"
          label="区域部位"
          show-label
          show-required
          placeholder="请输入验收部位，如：1层主体结构"
          bordered
          :disabled="isFormFieldsDisabled"
        />
        <FormTextArea
          v-model="form.acceptanceContent"
          name="quality-acceptance-content"
          label="验收内容"
          show-label
          show-required
          placeholder="请输入验收内容"
          bordered
          :disabled="isFormFieldsDisabled"
        />
        <FormTextInput
          v-model="actualFinishDateInput"
          name="quality-acceptance-actual-finish-date"
          label="验收时间"
          type="date"
          show-label
          show-required
          :disabled="isFormFieldsDisabled"
        />
        <FormTextInput
          v-model="workVolumeInput"
          name="quality-acceptance-work-volume"
          label="工程量"
          type="number"
          step="any"
          show-label
          show-required
          placeholder="请输入工程量"
          :disabled="isFormFieldsDisabled"
        />
        <FormTextInput
          v-model="form.unit"
          name="quality-acceptance-unit"
          label="计量单位"
          show-label
          show-required
          :disabled="true"
          placeholder="选择清单项后自动填充"
        />
        <div class="md:col-span-2 space-y-2">
          <div class="text-body-sm font-medium">构件序号码</div>
          <CommonModelObjectMultiModelSelectDrawer
            v-model:model_ids="bimModelIds"
            v-model:selections="bimSelections"
            :project-id="props.projectId"
            :disabled="isBusy || isFormFieldsDisabled"
            placeholder="点击选择构件"
          />
          <!-- 已选构件序号码标签 -->
          <div v-if="bimSerialCodes.length" class="flex flex-wrap gap-1.5">
            <span
              v-for="code in bimSerialCodes"
              :key="code"
              class="inline-flex items-center gap-1 rounded border border-primary/30 bg-primary/10 px-2 py-0.5 font-mono text-body-xs text-primary"
            >
              {{ code }}
              <button
                v-if="!isFormFieldsDisabled"
                type="button"
                class="hover:opacity-75"
                :title="`移除 ${code}`"
                @click="removeSerialCode(code)"
              >
                <X class="h-3 w-3" />
              </button>
            </span>
          </div>
          <div
            v-else-if="bimSelectionCount > 0"
            class="text-body-3xs text-foreground-2"
          >
            已关联 {{ bimSelectionCount }} 个构件，但未解析到序号码
          </div>
          <div v-else-if="isFormFieldsDisabled" class="text-body-xs text-foreground-2">
            未关联构件
          </div>
        </div>
        <ProjectsQualityAcceptanceAttachmentUploadField
          ref="attachmentFieldRef"
          v-model:existing="existingAttachments"
          v-model:new-blob-ids="attachmentNewBlobIds"
          label="附件"
          :project-id="projectId"
          :disabled="isBusy"
          :readonly="isFormFieldsDisabled"
          class="md:col-span-2"
        />
        <ProjectsQualityAcceptanceAttachmentUploadField
          ref="processAttachmentFieldRef"
          v-model:existing="existingProcessAttachments"
          v-model:new-blob-ids="processNewBlobIds"
          label="过程文件"
          :project-id="projectId"
          :disabled="isBusy"
          :readonly="isFormFieldsDisabled"
          class="md:col-span-2"
        />
      </div>

      <!-- 审批记录时间线 -->
      <div
        v-if="showFlowSection && detailActions.length"
        class="rounded-lg border border-outline-3 bg-foundation-2/40 p-3 space-y-2"
      >
        <div class="text-xs font-semibold text-foreground">审批记录</div>
        <div class="space-y-2 max-h-48 overflow-y-auto pr-1">
          <div
            v-for="act in detailActions"
            :key="act.id"
            class="border-l-2 border-primary/40 pl-2.5 py-1 text-xs space-y-0.5"
          >
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-1.5 flex-wrap">
                <span class="font-semibold text-foreground">
                  {{ act.actorName || act.actor?.name || act.actorId || '-' }}
                </span>
                <span class="text-primary font-medium">
                  {{ formatActionLabel(act.action) }}
                </span>
                <span v-if="act.stepName" class="text-foreground-3">
                  （{{ act.stepName }}）
                </span>
              </div>
              <span class="text-[11px] text-foreground-3 font-mono shrink-0">
                {{ formatActionDate(act.createdAt) }}
              </span>
            </div>
            <div
              v-if="act.comment"
              class="text-foreground-2 bg-foundation rounded border border-outline-3/60 px-2 py-1"
            >
              {{ act.comment }}
            </div>
          </div>
        </div>
      </div>

      <!-- 审核意见输入框 -->
      <div v-if="canShowApproveSection" class="pt-1">
        <FormTextArea
          v-model="reviewComment"
          name="quality-acceptance-review-comment"
          label="审核意见"
          show-label
          placeholder="同意时选填；回退时必填审核意见"
          :rows="3"
          bordered
          :disabled="isBusy"
        />
      </div>

      <div v-if="errorMessage" class="text-body-sm text-danger">{{ errorMessage }}</div>
    </div>

    <CommonConfirmDialog
      v-model:open="confirmOpen"
      :title="confirmTitle"
      :text="confirmText"
      :confirm-text="confirmButtonText"
      :loading="isBusy"
      @confirm="executePendingConfirm"
    />
  </LayoutDialog>
</template>

<script setup lang="ts">
import { ArrowRight, X } from 'lucide-vue-next'
import dayjs from 'dayjs'
import type { Nullable } from '@speckle/shared'
import type { LayoutDialogButton } from '@speckle/ui-components'
import type {
  BimSelectionGroup,
  QualityAcceptanceAttachment,
  QualityAcceptanceCreateInput,
  QualityAcceptanceFlowStep,
  QualityAcceptanceFormDetail
} from './types'
import { getAlignedBimSerialCodes } from './types'
import BoqTreeSelect from '~/components/common/checklist/BoqTreeSelect.vue'
import { CommonModelObjectMultiModelSelectDrawer } from '#components'

type DialogMode = 'create' | 'edit' | 'view' | 'approve'

const props = withDefaults(
  defineProps<{
    projectId?: string | null
    loading?: boolean
    actionLoading?: boolean
    mode?: DialogMode
    detail?: QualityAcceptanceFormDetail | null
    initialData?: QualityAcceptanceCreateInput | null
    initialAttachments?: QualityAcceptanceAttachment[]
    initialProcessAttachments?: QualityAcceptanceAttachment[]
    readonly?: boolean
    businessFieldsLocked?: boolean
  }>(),
  {
    projectId: null,
    loading: false,
    actionLoading: false,
    mode: 'create',
    detail: null,
    initialData: null,
    initialAttachments: () => [],
    initialProcessAttachments: () => [],
    readonly: false,
    businessFieldsLocked: false
  }
)

const emit = defineEmits<{
  (e: 'submit', payload: QualityAcceptanceCreateInput): void
  (e: 'save-draft', payload: QualityAcceptanceCreateInput): void
  (e: 'save-and-submit', payload: QualityAcceptanceCreateInput): void
  (e: 'approve', payload: { comment: string }): void
  (e: 'return', payload: { comment: string }): void
}>()

const open = defineModel<boolean>('open', { required: true })

const effectiveMode = computed<DialogMode>(() => {
  if (props.mode) return props.mode
  return props.readonly ? 'view' : 'create'
})

const isReadonlyMode = computed(
  () =>
    effectiveMode.value === 'view' ||
    effectiveMode.value === 'approve' ||
    props.readonly
)

const isFormFieldsDisabled = computed(
  () => isReadonlyMode.value || props.businessFieldsLocked
)

const isBusy = computed(() => Boolean(props.loading || props.actionLoading))

const isAdminApprovedEdit = computed(
  () => effectiveMode.value === 'edit' && props.detail?.reviewStatus === 'APPROVED'
)

const canShowApproveSection = computed(
  () =>
    Boolean(props.detail?.canApprove) &&
    (effectiveMode.value === 'approve' || effectiveMode.value === 'view')
)

const showFlowSection = computed(
  () => effectiveMode.value !== 'create' && Boolean(props.detail)
)

const dialogTitle = computed(() => {
  if (effectiveMode.value === 'approve') return '质量验收单审核'
  if (effectiveMode.value === 'view' || props.readonly) return '工程量申报与验收详情'
  if (isAdminApprovedEdit.value) return '编辑工程量申报与验收（管理员模式）'
  if (props.businessFieldsLocked) return '编辑工程量申报与验收（附件维护）'
  if (effectiveMode.value === 'edit' || props.initialData) {
    return '编辑工程量申报与验收'
  }
  return '工程量申报与验收'
})

const statusBanner = computed(() => {
  const detail = props.detail
  if (!detail || effectiveMode.value === 'create') return null

  const reviewStatus = detail.reviewStatus || 'DRAFT'
  if (reviewStatus === 'RETURNED') {
    return {
      title: '单据已被退回，请修改后重新提交审核',
      description: detail.lastReturnComment
        ? `退回原因：${detail.lastReturnComment}`
        : '请根据审批意见调整验收内容后再次送审',
      classes: 'bg-orange-50 border-orange-200 text-orange-800'
    }
  }
  if (reviewStatus === 'PENDING') {
    const stepName = detail.currentStepName || '施工监理审核'
    return {
      title: `当前处于【${stepName}】节点，表单只读`,
      description: detail.currentHandlerNames?.length
        ? `当前处理人：${detail.currentHandlerNames.join('、')}`
        : undefined,
      classes: 'bg-blue-50 border-blue-200 text-blue-800'
    }
  }
  if (reviewStatus === 'APPROVED') {
    if (effectiveMode.value === 'edit') {
      return {
        title: '流程已办结（管理员编辑模式）',
        description: '当前单据已通过审批，仅管理员可直接修改并保存变更。',
        classes: 'bg-amber-50 border-amber-200 text-amber-800'
      }
    }
    return {
      title: '流程已办结，表单只读',
      description: undefined,
      classes: 'bg-emerald-50 border-emerald-200 text-emerald-800'
    }
  }
  return {
    title: isReadonlyMode.value ? '当前为草稿状态（只读查看）' : '当前为草稿状态',
    description: isReadonlyMode.value
      ? '单据尚未提交审核'
      : '可先保存草稿，或填写完成后直接提交审核',
    classes: 'bg-slate-50 border-slate-200 text-slate-700'
  }
})

const getStepApproversText = (step: QualityAcceptanceFlowStep): string => {
  const names =
    step.approverNames?.filter(Boolean) ||
    step.approverUsers?.map((u) => u.name).filter(Boolean) ||
    step.approvers?.map((u) => u.name).filter(Boolean) ||
    step.handlers?.map((u) => u.name).filter(Boolean) ||
    []
  const fallbackNames =
    step.status === 'PENDING' && props.detail?.currentHandlerNames?.length
      ? props.detail.currentHandlerNames
      : []
  const resolved = names.length ? names : fallbackNames
  return resolved.length ? resolved.join('、') : '待分配'
}

const getStepNodeClasses = (status: string) => {
  if (status === 'APPROVED') {
    return {
      statusLabel: '已完成',
      cardClasses: 'border-emerald-200 bg-emerald-50/60',
      badgeClasses: 'bg-emerald-100 text-emerald-700'
    }
  }
  if (status === 'PENDING') {
    return {
      statusLabel: '审核中',
      cardClasses: 'border-blue-300 bg-blue-50/70',
      badgeClasses: 'bg-blue-100 text-blue-700'
    }
  }
  if (status === 'RETURNED' || status === 'REJECTED') {
    return {
      statusLabel: '已回退',
      cardClasses: 'border-orange-200 bg-orange-50/70',
      badgeClasses: 'bg-orange-100 text-orange-700'
    }
  }
  return {
    statusLabel: '待处理',
    cardClasses: 'border-outline-3 bg-foundation',
    badgeClasses: 'bg-slate-100 text-slate-600'
  }
}

const flowProgressNodes = computed(() => {
  const detail = props.detail
  const reviewStatus = detail?.reviewStatus || 'DRAFT'

  const startStatus =
    reviewStatus === 'PENDING' || reviewStatus === 'APPROVED'
      ? 'APPROVED'
      : reviewStatus === 'RETURNED'
      ? 'RETURNED'
      : 'PENDING'
  const startStyle = getStepNodeClasses(startStatus)
  const startNode = {
    id: 'start-node',
    title: '开始节点',
    subtitle:
      reviewStatus === 'DRAFT'
        ? '草稿待提交'
        : reviewStatus === 'RETURNED'
        ? '退回发起人修改'
        : '已提交送审',
    statusLabel:
      reviewStatus === 'DRAFT'
        ? '进行中'
        : reviewStatus === 'RETURNED'
        ? '已回退'
        : '已完成',
    cardClasses: startStyle.cardClasses,
    badgeClasses: startStyle.badgeClasses
  }

  const rawSteps = (detail?.steps || []).filter(
    (step) => !(step.stepIndex === 0 && step.name === '开始')
  )

  const middleNodes = rawSteps.length
    ? rawSteps.map((step) => {
        const style = getStepNodeClasses(step.status)
        return {
          id: step.id || `step-${step.stepIndex}`,
          title: step.name || '施工监理审核',
          subtitle: `审批人：${getStepApproversText(step)}`,
          statusLabel: style.statusLabel,
          cardClasses: style.cardClasses,
          badgeClasses: style.badgeClasses
        }
      })
    : [
        (() => {
          const fallbackStatus =
            reviewStatus === 'APPROVED'
              ? 'APPROVED'
              : reviewStatus === 'PENDING'
              ? 'PENDING'
              : 'WAITING'
          const style = getStepNodeClasses(fallbackStatus)
          return {
            id: 'supervision-review',
            title: detail?.currentStepName || '施工监理审核',
            subtitle: detail?.currentHandlerNames?.length
              ? `审批人：${detail.currentHandlerNames.join('、')}`
              : '审批人：提交后分配',
            statusLabel: style.statusLabel,
            cardClasses: style.cardClasses,
            badgeClasses: style.badgeClasses
          }
        })()
      ]

  const endStyle = getStepNodeClasses(
    reviewStatus === 'APPROVED' ? 'APPROVED' : 'WAITING'
  )
  const endNode = {
    id: 'end-node',
    title: '流程结束',
    subtitle: reviewStatus === 'APPROVED' ? '已生效办结' : '等待审批办结',
    statusLabel: reviewStatus === 'APPROVED' ? '已办结' : '未结束',
    cardClasses: endStyle.cardClasses,
    badgeClasses: endStyle.badgeClasses
  }

  return [startNode, ...middleNodes, endNode]
})

const detailActions = computed(() => props.detail?.actions || [])

const formatActionLabel = (action?: string | null) => {
  const actionMap: Record<string, string> = {
    STARTED: '提交审核',
    REACTIVATED: '重新提交',
    STEP_APPROVED: '审核通过',
    APPROVED: '流程办结',
    RETURNED_TO_START: '退回修改',
    RETURNED_TO_STEP: '退回上一步',
    RETURNED: '已回退',
    REJECTED: '驳回',
    CANCELED: '已取消',
    RESET_TO_UNSUBMITTED: '重置草稿'
  }
  if (!action) return '-'
  return actionMap[action] || action
}

const formatActionDate = (value?: string | null) => {
  if (!value) return '-'
  const parsed = dayjs(value)
  return parsed.isValid() ? parsed.format('YYYY-MM-DD HH:mm') : value
}

const createDefaultForm = (): QualityAcceptanceCreateInput => ({
  flowId: '',
  name: '',
  boqItemId: '',
  code: '',
  inspectionLotNumber: '',
  acceptancePart: '',
  acceptanceContent: '',
  actualStartDate: 0,
  actualFinishDate: 0,
  inspector: '',
  attachments: [],
  processAttachments: [],
  creator: '',
  workVolume: 0,
  unit: '',
  BIM: null,
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai',
  approveStatus: null
})

const form = ref<QualityAcceptanceCreateInput>(createDefaultForm())
const selectedChecklistId = ref<string | null>(null)
const actualStartDateInput = ref('')
const actualFinishDateInput = ref('')
const workVolumeInput = ref('')
const bimModelIds = ref<string[]>([])
const bimSelections = ref<BimSelectionGroup[]>([])
// 已保存的序号码快照（key: modelId::applicationId）。抽屉重新解析失败时回退使用，
// 避免编辑保存时把存量序号码清空。
const persistedSerialCodeByComponent = ref<Record<string, string>>({})
const errorMessage = ref('')
const reviewComment = ref('')

// 二次确认弹窗状态（统一使用 CommonConfirmDialog）
const confirmOpen = ref(false)
const confirmTitle = ref('')
const confirmText = ref('')
const confirmButtonText = ref('确认')
const pendingConfirmAction = ref<(() => void) | null>(null)

const openConfirmDialog = (params: {
  title: string
  text: string
  confirmText: string
  onConfirm: () => void
}) => {
  confirmTitle.value = params.title
  confirmText.value = params.text
  confirmButtonText.value = params.confirmText
  pendingConfirmAction.value = params.onConfirm
  confirmOpen.value = true
}

const executePendingConfirm = () => {
  const fn = pendingConfirmAction.value
  pendingConfirmAction.value = null
  fn?.()
}

// 与 applicationIds 按位对齐的序号码；抽屉回传 componentCodesAligned，
// 从已保存数据回填时由 bimIds 推导，二者缺失时按位回退到紧凑编码数组，
// 最后回退到已保存的序号码快照（抽屉解析不到时不丢数据）。
const componentKey = (modelId: string, applicationId: string) =>
  `${modelId}::${applicationId}`

const getGroupAlignedSerialCodes = (group: BimSelectionGroup): (string | null)[] =>
  group.applicationIds.map((applicationId, index) => {
    const code =
      group.componentCodesAligned?.[index] ?? group.componentCodes?.[index] ?? null
    return (
      code ||
      persistedSerialCodeByComponent.value[
        componentKey(group.modelId || '', applicationId)
      ] ||
      null
    )
  })

const bimSelectionCount = computed(() =>
  bimSelections.value.reduce(
    (count, group) => count + (group.applicationIds?.length || 0),
    0
  )
)

const bimSerialCodes = computed(() => {
  const seen = new Set<string>()
  const codes: string[] = []
  for (const group of bimSelections.value) {
    for (const code of getGroupAlignedSerialCodes(group)) {
      if (!code || seen.has(code)) continue
      seen.add(code)
      codes.push(code)
    }
  }
  return codes
})

const removeSerialCode = (code: string) => {
  bimSelections.value = bimSelections.value
    .map((group) => {
      const aligned = getGroupAlignedSerialCodes(group)
      const index = aligned.indexOf(code)
      if (index === -1) return group
      const alignedNext = aligned.filter((_, i) => i !== index)
      return {
        ...group,
        applicationIds: group.applicationIds.filter((_, i) => i !== index),
        componentCodes: alignedNext.filter((item): item is string => !!item),
        componentCodesAligned: alignedNext
      }
    })
    .filter((group) => group.applicationIds.length > 0)
}

const onChecklistSelected = (
  items: Array<{ id: string; code: string; name: string; unit: string }>
) => {
  const first = items[0]
  if (!first) return
  form.value.boqItemId = first.id
  form.value.name = first.name
  form.value.code = first.code
  form.value.unit = first.unit || ''
}

// 附件 / 过程文件：已保存列表由本组件持有，上传队列交给 AttachmentUploadField
const existingAttachments = ref<QualityAcceptanceAttachment[]>([])
const existingProcessAttachments = ref<QualityAcceptanceAttachment[]>([])
// 本次新上传成功的 blob id（提交时与已保存列表合并）
const attachmentNewBlobIds = ref<string[]>([])
const processNewBlobIds = ref<string[]>([])
type AttachmentFieldRef = {
  hasPendingUploads: () => boolean
  markUploadsInUse: () => void
  resetUploads: () => void
}
const attachmentFieldRef = ref(null as Nullable<AttachmentFieldRef>)
const processAttachmentFieldRef = ref(null as Nullable<AttachmentFieldRef>)

const formatDateInput = (value: number) => {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toISOString().slice(0, 10)
}

const validate = () => {
  if (props.businessFieldsLocked) return ''
  if (!form.value.name.trim()) return '请先选择清单项名称'
  if (!form.value.boqItemId.trim()) return '清单项不能为空'
  if (!form.value.code.trim()) return '清单项编码不能为空'
  if (!form.value.inspectionLotNumber.trim()) return '检验批号不能为空'
  if (!form.value.acceptancePart.trim()) return '验收部位不能为空'
  if (!actualFinishDateInput.value) return '实际结束时间不能为空'
  if (workVolumeInput.value === '') return '工程量不能为空'
  if (!form.value.unit.trim()) return '计量单位不能为空'
  return ''
}

const resetForm = () => {
  form.value = createDefaultForm()
  selectedChecklistId.value = null
  actualStartDateInput.value = ''
  actualFinishDateInput.value = ''
  workVolumeInput.value = ''
  bimModelIds.value = []
  bimSelections.value = []
  persistedSerialCodeByComponent.value = {}
  attachmentFieldRef.value?.resetUploads()
  processAttachmentFieldRef.value?.resetUploads()
  existingAttachments.value = []
  existingProcessAttachments.value = []
  attachmentNewBlobIds.value = []
  processNewBlobIds.value = []
  errorMessage.value = ''
  reviewComment.value = ''
  confirmOpen.value = false
  pendingConfirmAction.value = null
}

const fillFormFromInitialData = (data: QualityAcceptanceCreateInput) => {
  form.value = {
    ...createDefaultForm(),
    ...data,
    attachments: data.attachments || []
  }
  selectedChecklistId.value = data.boqItemId || null
  actualStartDateInput.value = formatDateInput(data.actualStartDate)
  actualFinishDateInput.value = formatDateInput(data.actualFinishDate)
  workVolumeInput.value =
    data.workVolume !== undefined && data.workVolume !== null
      ? String(data.workVolume)
      : ''
  const serialCodeMap: Record<string, string> = {}
  bimSelections.value = (data.BIM || [])
    .map((entry) => {
      const modelId = entry.modelId || ''
      const aligned = getAlignedBimSerialCodes(entry)
      const applicationIds = [...(entry.applicationIds || [])]
      applicationIds.forEach((applicationId, index) => {
        const code = aligned[index]
        if (code) serialCodeMap[componentKey(modelId, applicationId)] = code
      })
      return {
        modelId,
        applicationIds,
        componentCodes: aligned.filter((code): code is string => !!code),
        componentCodesAligned: aligned
      }
    })
    .filter((group) => group.applicationIds.length > 0)
  persistedSerialCodeByComponent.value = serialCodeMap
  bimModelIds.value = Array.from(
    new Set(bimSelections.value.map((group) => group.modelId).filter(Boolean))
  )
  attachmentFieldRef.value?.resetUploads()
  processAttachmentFieldRef.value?.resetUploads()
  existingAttachments.value = props.initialAttachments
    ? [...props.initialAttachments]
    : []
  existingProcessAttachments.value = props.initialProcessAttachments
    ? [...props.initialProcessAttachments]
    : []
  attachmentNewBlobIds.value = []
  processNewBlobIds.value = []
  errorMessage.value = ''
  reviewComment.value = ''
  confirmOpen.value = false
  pendingConfirmAction.value = null
}

const buildValidatedPayload = (): QualityAcceptanceCreateInput | null => {
  errorMessage.value = ''
  const error = validate()
  if (error) {
    errorMessage.value = error
    return null
  }
  const workVolume = Number(workVolumeInput.value)
  if (Number.isNaN(workVolume)) {
    errorMessage.value = '工程量格式不正确'
    return null
  }
  const actualFinishDate = new Date(actualFinishDateInput.value).getTime()
  if (!actualFinishDate) {
    errorMessage.value = '结束时间格式不正确'
    return null
  }
  const hasPendingUploads =
    attachmentFieldRef.value?.hasPendingUploads() ||
    processAttachmentFieldRef.value?.hasPendingUploads()
  if (hasPendingUploads) {
    errorMessage.value = '附件上传中，请稍后再提交'
    return null
  }
  return {
    ...form.value,
    name: form.value.name.trim(),
    boqItemId: form.value.boqItemId.trim(),
    code: form.value.code.trim(),
    flowId: form.value.flowId?.trim() || undefined,
    inspectionLotNumber: form.value.inspectionLotNumber.trim(),
    acceptancePart: form.value.acceptancePart.trim(),
    acceptanceContent: form.value.acceptanceContent.trim(),
    inspector: form.value.inspector.trim(),
    workVolume,
    actualFinishDate,
    attachments: Array.from(
      new Set([
        ...existingAttachments.value.map((a) => a.id),
        ...attachmentNewBlobIds.value
      ])
    ),
    processAttachments: Array.from(
      new Set([
        ...existingProcessAttachments.value.map((a) => a.id),
        ...processNewBlobIds.value
      ])
    ),
    BIM: bimSelections.value.length
      ? bimSelections.value.map((group) => ({
          modelId: group.modelId || '',
          applicationIds: [...group.applicationIds],
          bimIds: getGroupAlignedSerialCodes(group)
        }))
      : null,
    timeZone: form.value.timeZone.trim()
  }
}

const markAttachmentsInUse = () => {
  // 附件已随表单提交，标记为已使用，防止 useAttachments 在组件卸载/重置时
  // 把这些 blob 当作未提交的垃圾附件删除（否则切换页面后已保存的关联文件会丢失）
  attachmentFieldRef.value?.markUploadsInUse()
  processAttachmentFieldRef.value?.markUploadsInUse()
}

const handleSaveDraftClick = () => {
  const payload = buildValidatedPayload()
  if (!payload) return
  markAttachmentsInUse()
  emit('save-draft', { ...payload, submit: false })
}

const handleSaveAndSubmitClick = () => {
  const payload = buildValidatedPayload()
  if (!payload) return
  const isResubmit = props.detail?.reviewStatus === 'RETURNED'
  openConfirmDialog({
    title: isResubmit ? '确认重新提交审核吗？' : '确认提交审核吗？',
    text: '提交后将进入审批流程，审批期间表单主体字段将锁定为只读，确认提交吗？',
    confirmText: isResubmit ? '确认重新提交' : '确认提交',
    onConfirm: () => {
      markAttachmentsInUse()
      emit('save-and-submit', { ...payload, submit: true })
    }
  })
}

const handleAdminSaveEditClick = () => {
  const payload = buildValidatedPayload()
  if (!payload) return
  openConfirmDialog({
    title: '确认保存修改吗？',
    text: '当前质量验收单已审批办结，管理员修改后将直接更新单据数据，确认保存吗？',
    confirmText: '确认保存',
    onConfirm: () => {
      markAttachmentsInUse()
      emit('save-draft', payload)
    }
  })
}

const handleApproveClick = () => {
  errorMessage.value = ''
  const comment = reviewComment.value.trim()
  openConfirmDialog({
    title: '确认同意该质量验收单吗？',
    text: comment
      ? `确认审批通过吗？审核意见：“${comment}”`
      : '确认审批通过该质量验收单吗？',
    confirmText: '确认同意',
    onConfirm: () => {
      emit('approve', { comment })
    }
  })
}

const handleReturnClick = () => {
  errorMessage.value = ''
  const comment = reviewComment.value.trim()
  if (!comment) {
    errorMessage.value = '回退时必须填写审核意见'
    return
  }
  openConfirmDialog({
    title: '确认回退该质量验收单吗？',
    text: `回退后单据将退回给创建人修改并重新提交。审核意见：“${comment}”`,
    confirmText: '确认回退',
    onConfirm: () => {
      emit('return', { comment })
    }
  })
}

const dialogButtons = computed((): LayoutDialogButton[] => {
  // 1. 管理员编辑已办结单据
  if (isAdminApprovedEdit.value) {
    return [
      {
        id: 'qa-dialog-cancel',
        text: '取消',
        props: { color: 'outline' },
        disabled: isBusy.value,
        onClick: () => {
          open.value = false
        }
      },
      {
        id: 'qa-dialog-save-admin',
        text: '保存修改',
        props: {
          color: 'primary',
          loading: isBusy.value
        },
        disabled: isBusy.value,
        onClick: handleAdminSaveEditClick
      }
    ]
  }

  // 2. 新建 / 编辑草稿或已回退单据
  if (
    effectiveMode.value === 'create' ||
    (effectiveMode.value === 'edit' && !props.readonly && !props.businessFieldsLocked)
  ) {
    const isResubmit = props.detail?.reviewStatus === 'RETURNED'
    return [
      {
        id: 'qa-dialog-cancel',
        text: '取消',
        props: { color: 'outline' },
        disabled: isBusy.value,
        onClick: () => {
          open.value = false
        }
      },
      {
        id: 'qa-dialog-save-draft',
        text: '保存草稿',
        props: {
          color: 'outline',
          loading: Boolean(props.loading)
        },
        disabled: isBusy.value,
        onClick: handleSaveDraftClick
      },
      {
        id: 'qa-dialog-submit',
        text: isResubmit ? '重新提交' : '提交审核',
        props: {
          color: 'primary',
          loading: Boolean(props.actionLoading)
        },
        disabled: isBusy.value,
        onClick: handleSaveAndSubmitClick
      }
    ]
  }

  // 3. 遗留仅附件维护编辑模式（如 businessFieldsLocked）
  if (effectiveMode.value === 'edit' && !props.readonly) {
    return [
      {
        id: 'qa-dialog-cancel',
        text: '取消',
        props: { color: 'outline' },
        disabled: isBusy.value,
        onClick: () => {
          open.value = false
        }
      },
      {
        id: 'qa-dialog-save-locked',
        text: '保存',
        props: {
          color: 'primary',
          loading: isBusy.value
        },
        disabled: isBusy.value,
        onClick: handleSaveDraftClick
      }
    ]
  }

  // 4. 审批人查看 / 审核模式
  if (canShowApproveSection.value) {
    return [
      {
        id: 'qa-dialog-close',
        text: '关闭',
        props: { color: 'outline' },
        disabled: isBusy.value,
        onClick: () => {
          open.value = false
        }
      },
      {
        id: 'qa-dialog-return',
        text: '回退',
        props: {
          color: 'danger',
          loading: Boolean(props.actionLoading)
        },
        disabled: isBusy.value,
        onClick: handleReturnClick
      },
      {
        id: 'qa-dialog-approve',
        text: '同意',
        props: {
          color: 'primary',
          loading: Boolean(props.actionLoading)
        },
        disabled: isBusy.value,
        onClick: handleApproveClick
      }
    ]
  }

  // 5. 普通只读查看模式
  return [
    {
      id: 'qa-dialog-close',
      text: '关闭',
      props: { color: 'outline' },
      onClick: () => {
        open.value = false
      }
    }
  ]
})

watch(
  [() => open.value, () => props.detail?.id],
  ([isOpen, _detailId], [wasOpen, prevDetailId]) => {
    if (isOpen && (!wasOpen || _detailId !== prevDetailId)) {
      if (props.initialData) fillFormFromInitialData(props.initialData)
      else resetForm()
    }
  }
)
</script>
