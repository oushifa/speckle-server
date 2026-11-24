<template>
  <div class="space-y-4">
    <!-- 顶部工具栏 -->
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="flex items-center gap-2">
        <h2 class="text-lg font-bold text-foreground">
          {{ meta.tabLabel }}
        </h2>
        <span class="text-xs text-foreground-2">
          共 {{ records.length }} 条
          <template v-if="draftCount > 0">（预填报 {{ draftCount }} 条）</template>
        </span>
      </div>

      <div class="flex items-center gap-2.5">
        <!-- 搜索框 -->
        <div class="relative w-64">
          <input
            v-model="searchQuery"
            type="text"
            aria-label="搜索"
            :placeholder="`搜索单号 / 原因 / 申请人`"
            class="w-full pl-8 pr-3 py-1.5 text-xs bg-foundation border border-outline-3 rounded-lg focus:outline-none focus:border-primary text-foreground transition-all"
            @keydown.enter="loadRecords"
          />
          <span
            class="absolute inset-y-0 left-0 flex items-center pl-2.5 pointer-events-none text-foreground-2"
          >
            <MagnifyingGlassIcon class="w-3.5 h-3.5" />
          </span>
        </div>

        <!-- 刷新按钮 -->
        <FormButton color="outline" size="sm" :disabled="loading" @click="loadRecords">
          <ArrowPathIcon
            class="w-3.5 h-3.5 mr-1"
            :class="{ 'animate-spin': loading }"
          />
          刷新
        </FormButton>

        <!-- 新增按钮 -->
        <FormButton
          v-if="hasFunctionalPerm(`${permPrefix}:create`)"
          color="primary"
          size="sm"
          @click="handleCreate"
        >
          <PlusIcon class="w-3.5 h-3.5 mr-1" />
          {{ meta.createLabel }}
        </FormButton>
      </div>
    </div>

    <!-- 列表表格 -->
    <div
      class="border border-outline-3 rounded-lg overflow-hidden bg-foundation shadow-sm"
    >
      <div class="overflow-x-auto">
        <div class="min-w-[1500px]">
          <!-- 表头 -->
          <div
            class="grid grid-cols-[140px_80px_1fr_90px_130px_140px_200px_140px_90px_170px] gap-2 px-3 py-2.5 bg-foundation-2 text-[12px] font-semibold text-foreground-2 border-b border-outline-3 select-none"
          >
            <div>{{ meta.short }}号</div>
            <div class="text-center">明细条数</div>
            <div>{{ meta.reasonLabel }}</div>
            <div>申请人</div>
            <div class="text-center">申请日期</div>
            <div class="text-center">审核状态</div>
            <div class="text-center">审核链 / 当前待审</div>
            <div class="text-center">生效时间</div>
            <div class="text-center">附件</div>
            <div class="text-center">操作</div>
          </div>

          <!-- 加载中 -->
          <div
            v-if="loading"
            class="py-16 text-center text-xs text-foreground-2 flex items-center justify-center gap-2"
          >
            <ArrowPathIcon class="w-4 h-4 animate-spin text-primary" />
            <span>加载{{ meta.short }}列表中...</span>
          </div>

          <!-- 空数据 -->
          <div
            v-else-if="records.length === 0"
            class="py-16 text-center text-xs text-foreground-2"
          >
            暂无{{ meta.short }}数据，点击右上角「{{ meta.createLabel }}」开始创建
          </div>

          <!-- 数据行 -->
          <div v-else class="divide-y divide-outline-3/60">
            <div
              v-for="record in records"
              :key="record.id"
              class="grid grid-cols-[140px_80px_1fr_90px_130px_140px_200px_140px_90px_170px] gap-2 px-3 py-2.5 text-[12px] items-center hover:bg-highlight-1/30 transition-colors"
              :class="isDraft(record) ? 'bg-warning-lighter/5' : 'bg-foundation'"
            >
              <!-- 1. 单号 -->
              <div
                class="font-mono text-primary font-medium truncate"
                :title="record.code"
              >
                <NuxtLink
                  :to="`/projects/${projectId}/work-valuation/boq-review/${record.id}?kind=${kind}&mode=view`"
                  class="hover:underline"
                >
                  {{ record.code }}
                </NuxtLink>
              </div>

              <!-- 2. 明细条数 -->
              <div class="text-center font-mono tabular-nums text-foreground">
                {{ record.itemCount ?? record.rows?.length ?? 0 }}
                <span class="text-foreground-3 text-[11px] ml-0.5">项</span>
              </div>

              <!-- 3. 原因 -->
              <div class="truncate text-foreground" :title="record.reason">
                {{ record.reason || '（未填写）' }}
              </div>

              <!-- 4. 申请人 -->
              <div class="truncate text-foreground">
                {{ record.applicant || '—' }}
              </div>

              <!-- 5. 申请日期 -->
              <div class="text-center text-foreground-2 font-mono text-[11px]">
                {{ record.applyDate || '—' }}
              </div>

              <!-- 6. 审核状态 -->
              <div class="text-center">
                <span
                  class="inline-block px-2 py-0.5 rounded text-[11px] font-medium border"
                  :class="badgeClass(record)"
                >
                  {{ formatStatusText(record) }}
                </span>
              </div>

              <!-- 7. 审核链 / 当前待办 -->
              <div
                class="text-center truncate"
                :title="buildApprovalHoverTitle(record)"
              >
                <div
                  v-if="record.approvalChain && record.approvalChain.length"
                  class="inline-flex items-center gap-1 text-[11px]"
                >
                  <template v-for="(step, sIdx) in record.approvalChain" :key="step.id">
                    <span v-if="sIdx > 0" class="text-outline-3">›</span>
                    <span
                      :class="[
                        step.status === 'APPROVED'
                          ? 'text-success font-medium'
                          : step.status === 'PENDING'
                          ? 'text-primary font-bold bg-primary/10 px-1 py-0.2 rounded'
                          : 'text-foreground-3'
                      ]"
                    >
                      {{ step.name }}
                    </span>
                  </template>
                </div>
                <span v-else class="text-foreground-3 text-[11px]">
                  {{ isDraft(record) ? '尚未送审' : '—' }}
                </span>
              </div>

              <!-- 8. 生效时间 -->
              <div class="text-center text-foreground-2 font-mono text-[11px]">
                {{ record.effectiveAt ? formatDate(record.effectiveAt) : '—' }}
              </div>

              <!-- 9. 附件 -->
              <div class="text-center">
                <button
                  v-if="record.attachments && record.attachments.length"
                  type="button"
                  class="inline-flex items-center gap-1 text-primary cursor-pointer hover:underline text-[11px]"
                  :title="record.attachments.map((a) => a.name).join('\n')"
                  @click="openAttachmentsDialog(record)"
                >
                  <PaperClipIcon class="w-3.5 h-3.5" />
                  {{ record.attachments.length }}
                </button>
                <span v-else class="text-foreground-3">—</span>
              </div>

              <!-- 10. 操作 -->
              <div class="flex items-center justify-center gap-1.5">
                <button
                  class="p-1 rounded transition-colors text-primary hover:text-primary-focus"
                  title="查看详情"
                  @click="viewDetail(record.id)"
                >
                  <EyeIcon class="w-4 h-4" />
                </button>
                <button
                  v-if="canCurrentUserApprove(record)"
                  class="p-1 rounded transition-colors text-primary hover:text-primary-focus"
                  title="审核"
                  @click="approveRecord(record.id)"
                >
                  <ClipboardDocumentCheckIcon class="w-4 h-4" />
                </button>
                <button
                  v-if="canSubmitRecord(record)"
                  class="p-1 rounded transition-colors text-success hover:text-success-darker"
                  :title="isReturned(record) ? '重新发起审核' : '发起审核'"
                  @click="confirmSubmit(record)"
                >
                  <PaperAirplaneIcon class="w-4 h-4" />
                </button>
                <button
                  v-if="canEditRecord(record)"
                  class="p-1 rounded transition-colors text-warning hover:text-warning-darker"
                  title="编辑"
                  @click="editDetail(record.id)"
                >
                  <PencilSquareIcon class="w-4 h-4" />
                </button>
                <button
                  v-if="canDeleteRecord(record)"
                  class="p-1 rounded transition-colors text-danger hover:text-danger-darker"
                  title="删除"
                  @click="confirmDelete(record)"
                >
                  <TrashIcon class="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 删除二次确认弹窗：严格使用 CommonConfirmDialog -->
    <CommonConfirmDialog
      v-model:open="deleteConfirmOpen"
      title="确定删除清单审核单据吗？"
      confirm-text="确认删除"
      :loading="deleting"
      @confirm="executeDelete"
    >
      <div class="text-sm text-foreground-2 py-2">
        确定要删除单据「
        <span class="font-bold text-foreground">{{ targetRecord?.code }}</span>
        」吗？
        <div class="text-xs text-foreground-3 mt-1">
          提示：该操作不可撤销，删除预填报单据不会影响项目现有的正式清单工程量。
        </div>
      </div>
    </CommonConfirmDialog>

    <!-- 发起审核二次确认弹窗：严格使用 CommonConfirmDialog -->
    <CommonConfirmDialog
      v-model:open="submitConfirmOpen"
      :title="
        submitTargetRecord && isReturned(submitTargetRecord)
          ? '确认重新发起审核吗？'
          : '确认发起审核吗？'
      "
      confirm-text="确认送审"
      :loading="submitting"
      @confirm="executeSubmit"
    >
      <div v-if="submitTargetRecord" class="text-sm text-foreground-2 py-2 space-y-1.5">
        <div>
          单号：
          <span class="font-mono font-bold text-foreground">
            {{ submitTargetRecord.code }}
          </span>
        </div>
        <div>
          明细条数：
          <span class="font-mono font-semibold text-foreground">
            {{ submitTargetRecord.itemCount ?? submitTargetRecord.rows?.length ?? 0 }}
          </span>
          项
        </div>
        <div>
          {{ kind === 'change' ? '本次签证金额合计：' : '复核总价合计：' }}
          <span class="font-mono font-semibold text-primary">
            ¥
            {{
              formatMoney(
                kind === 'change'
                  ? submitTargetRecord.changeTotalAmount ??
                      submitTargetRecord.totalAmount ??
                      0
                  : submitTargetRecord.reviewTotalAmount ??
                      submitTargetRecord.totalAmount ??
                      0
              )
            }}
          </span>
        </div>
        <div class="text-xs text-foreground-3 pt-1">
          提交后将进入审批流程，当前状态将流转至审核节点。
        </div>
      </div>
    </CommonConfirmDialog>

    <!-- 附件列表弹窗 -->
    <LayoutDialog
      v-model:open="attachmentsDialogOpen"
      max-width="md"
      :prevent-close-on-click-outside="previewDialogOpen"
    >
      <template #header>单据「{{ attachmentTargetRecord?.code }}」附件列表</template>
      <div class="space-y-4">
        <div class="flex justify-between items-center">
          <span class="text-sm font-semibold">
            附件列表 ({{ attachmentTargetRecord?.attachments?.length || 0 }} 个)
          </span>
          <FormButton
            v-if="
              attachmentTargetRecord?.attachments?.length &&
              hasFunctionalPerm(`${permPrefix}:download`)
            "
            size="sm"
            color="outline"
            :loading="downloadingAll"
            :disabled="downloadingAll"
            @click="handleDownloadAll"
          >
            {{ downloadingAll ? '下载中...' : '下载全部' }}
          </FormButton>
        </div>

        <div
          v-if="attachmentTargetRecord?.attachments?.length"
          class="space-y-2 max-h-[300px] overflow-y-auto pr-1"
        >
          <div
            v-for="(att, aIdx) in attachmentTargetRecord.attachments"
            :key="att.id || att.blobId || aIdx"
            class="flex justify-between items-center p-2 rounded bg-foundation-2 border border-outline-3 text-xs"
          >
            <div class="flex items-center gap-1.5 min-w-0 pr-3">
              <PaperClipIcon class="h-4 w-4 text-foreground-2 flex-shrink-0" />
              <button
                v-if="att.blobId"
                type="button"
                class="truncate font-medium text-primary hover:text-primary-focus hover:underline text-left"
                :title="att.name || att.blobId"
                @click="openAttachmentPreview(att)"
              >
                {{ att.name || att.blobId }}
              </button>
              <span
                v-else
                class="truncate font-medium text-foreground"
                :title="att.name"
              >
                {{ att.name }}
              </span>
            </div>
            <div class="flex gap-2 flex-shrink-0">
              <button
                v-if="att.blobId"
                type="button"
                class="text-primary hover:underline font-medium"
                @click="openAttachmentPreview(att)"
              >
                预览
              </button>
              <button
                v-if="
                  (att.blobId || att.url) && hasFunctionalPerm(`${permPrefix}:download`)
                "
                type="button"
                class="text-primary hover:underline font-medium"
                @click="handleDownloadAttachment(att)"
              >
                下载
              </button>
            </div>
          </div>
        </div>
        <div
          v-else
          class="text-center text-xs text-foreground-2 py-6 border border-dashed rounded-lg border-outline-3"
        >
          暂无附件
        </div>
      </div>
    </LayoutDialog>

    <!-- 附件预览弹窗 -->
    <AttachmentPreviewDialog
      v-model:open="previewDialogOpen"
      :project-id="projectId"
      :attachment="selectedPreviewAttachment"
      :can-download="hasFunctionalPerm(`${permPrefix}:download`)"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted } from 'vue'
import {
  MagnifyingGlassIcon,
  ArrowPathIcon,
  PlusIcon,
  PaperClipIcon,
  PencilSquareIcon,
  TrashIcon,
  EyeIcon,
  ClipboardDocumentCheckIcon,
  PaperAirplaneIcon
} from '@heroicons/vue/24/outline'
import { FormButton, LayoutDialog } from '@speckle/ui-components'
import dayjs from 'dayjs'
import {
  KIND_META,
  formatApproveStatusBadge,
  formatMoney,
  type BoqReviewAttachment,
  type BoqReviewRecord,
  type ReviewKind
} from './boqReviewTypes'
import AttachmentPreviewDialog, {
  type AttachmentPreviewItem
} from '~/components/projects/work-valuation/AttachmentPreviewDialog.vue'
import { useAuthCookie } from '~~/lib/auth/composables/auth'
import { useApiOrigin } from '~~/composables/env'
import { useActiveUser } from '~~/lib/auth/composables/activeUser'
import { ToastNotificationType, useGlobalToast } from '~~/lib/common/composables/toast'
import { useCustomPermissions } from '~~/lib/auth/composables/customPermissions'
import { useFileDownload } from '~~/lib/core/composables/fileUpload'

const props = defineProps<{
  projectId: string
  kind: ReviewKind
}>()

const meta = computed(() => KIND_META[props.kind])
const apiOrigin = useApiOrigin()
const authToken = useAuthCookie()
const { activeUser } = useActiveUser()
const { triggerNotification } = useGlobalToast()
const { hasFunctionalPerm } = useCustomPermissions()
const { download: downloadBlobWithAuth, downloadAll } = useFileDownload()
const permPrefix = computed(() =>
  props.kind === 'change' ? 'visa-change' : 'boq-review'
)

const records = ref<BoqReviewRecord[]>([])
const loading = ref(false)
const searchQuery = ref('')

const deleteConfirmOpen = ref(false)
const targetRecord = ref<BoqReviewRecord | null>(null)
const deleting = ref(false)

const submitConfirmOpen = ref(false)
const submitTargetRecord = ref<BoqReviewRecord | null>(null)
const submitting = ref(false)

const attachmentsDialogOpen = ref(false)
const attachmentTargetRecord = ref<BoqReviewRecord | null>(null)
const previewDialogOpen = ref(false)
const selectedPreviewAttachment = ref<AttachmentPreviewItem | null>(null)
const downloadingAll = ref(false)

const draftCount = computed(() => {
  return records.value.filter((r) => isDraft(r)).length
})

const isDraft = (record: BoqReviewRecord) => {
  const s = String(record.approveStatus || '').toUpperCase()
  return s === 'START' || s === 'DRAFT'
}

const isReturned = (record: BoqReviewRecord) => {
  return String(record.approveStatus || '').toUpperCase() === 'RETURNED'
}

const isEditableOrSubmittable = (record: BoqReviewRecord) => {
  return isDraft(record) || isReturned(record)
}

const isPending = (record: BoqReviewRecord) => {
  const s = String(record.approveStatus || '').toUpperCase()
  return s === 'PENDING' || s === 'IN_REVIEW'
}

const canEditRecord = (record: BoqReviewRecord) => {
  return (
    isEditableOrSubmittable(record) &&
    record.canEditDraft !== false &&
    hasFunctionalPerm(`${permPrefix.value}:edit`)
  )
}

const canSubmitRecord = (record: BoqReviewRecord) => {
  return (
    isEditableOrSubmittable(record) &&
    record.canEditDraft !== false &&
    (hasFunctionalPerm(`${permPrefix.value}:publish`) ||
      hasFunctionalPerm(`${permPrefix.value}:edit`))
  )
}

const canDeleteRecord = (record: BoqReviewRecord) => {
  return (
    isEditableOrSubmittable(record) &&
    record.canEditDraft !== false &&
    hasFunctionalPerm(`${permPrefix.value}:delete`)
  )
}

const formatStatusText = (record: BoqReviewRecord) => {
  const badge = formatApproveStatusBadge(record.approveStatus, record.currentStepName)
  return badge.label
}

const badgeClass = (record: BoqReviewRecord) => {
  const badge = formatApproveStatusBadge(record.approveStatus, record.currentStepName)
  switch (badge.tone) {
    case 'warning':
      return 'bg-warning-lighter/20 text-warning-darker border-warning/30'
    case 'primary':
      return 'bg-primary-muted/20 text-primary border-primary/30'
    case 'success':
      return 'bg-success-lighter/20 text-success-darker border-success/30'
    case 'danger':
      return 'bg-danger-lighter/20 text-danger-darker border-danger/30'
    default:
      return 'bg-foundation-2 text-foreground-2 border-outline-3'
  }
}

const buildApprovalHoverTitle = (record: BoqReviewRecord) => {
  if (!record.approvalChain || !record.approvalChain.length) {
    return isDraft(record) ? '尚未提交送审' : '—'
  }
  const lines = record.approvalChain.map((step) => {
    const approvers = step.approverNames?.length
      ? ` [审批人: ${step.approverNames.join('、')}]`
      : ''
    const approved = step.approvedByNames?.length
      ? ` (已通过: ${step.approvedByNames.join('、')})`
      : ''
    return `Step ${step.stepIndex} ${step.name}: ${step.status}${approvers}${approved}`
  })
  return lines.join('\n')
}

const canCurrentUserApprove = (record: BoqReviewRecord) => {
  if (!isPending(record)) return false
  if (typeof record.canApprove === 'boolean') return record.canApprove
  if (activeUser.value?.role === 'server:admin') return true

  const currentUserName = activeUser.value?.name
  const currentUserId = activeUser.value?.id
  const currentUserEmail = activeUser.value?.email
  if (!currentUserName && !currentUserId && !currentUserEmail) return false

  const pendingStep = record.approvalChain?.find((s) => s.status === 'PENDING')
  const approvers = [
    ...(record.currentStepApproverIds || []),
    ...(pendingStep?.approverIds || []),
    ...(record.currentStepApprovers || [])
  ].map((s) => String(s).trim())
  const normUserId = currentUserId ? String(currentUserId).trim() : ''
  const normEmail = currentUserEmail
    ? String(currentUserEmail).trim().toLowerCase()
    : ''
  const normName = currentUserName ? String(currentUserName).trim().toLowerCase() : ''

  return approvers.some((id) => {
    if (!id) return false
    const trimmed = id.toLowerCase()
    return (
      (normUserId && id === normUserId) ||
      (normEmail && trimmed === normEmail) ||
      (normName && trimmed === normName)
    )
  })
}

const formatDate = (val: string | null | undefined) => {
  if (!val) return '—'
  return dayjs(val).format('YYYY-MM-DD HH:mm')
}

const getErrorDescription = (err: unknown, fallback: string) => {
  const detail = err as { data?: { error?: string }; message?: string } | null
  return detail?.data?.error || detail?.message || fallback
}

const loadRecords = async () => {
  loading.value = true
  try {
    const query = new URLSearchParams()
    query.set('kind', props.kind)
    if (searchQuery.value.trim()) {
      query.set('search', searchQuery.value.trim())
    }

    const res = await $fetch<{
      items?: BoqReviewRecord[]
      records?: BoqReviewRecord[]
    }>(
      `${apiOrigin}/api/v1/projects/${props.projectId}/boq/reviews?${query.toString()}`,
      {
        headers: authToken.value ? { Authorization: `Bearer ${authToken.value}` } : {}
      }
    )
    records.value = res.items || res.records || []
  } catch (err) {
    triggerNotification({
      title: '加载失败',
      description: getErrorDescription(err, '获取审核单据列表失败'),
      type: ToastNotificationType.Danger
    })
  } finally {
    loading.value = false
  }
}

const handleCreate = () => {
  navigateTo(
    `/projects/${props.projectId}/work-valuation/boq-review/new?kind=${props.kind}`
  )
}

const viewDetail = (recordId: string) => {
  navigateTo(
    `/projects/${props.projectId}/work-valuation/boq-review/${recordId}?kind=${props.kind}&mode=view`
  )
}

const editDetail = (recordId: string) => {
  navigateTo(
    `/projects/${props.projectId}/work-valuation/boq-review/${recordId}?kind=${props.kind}&mode=edit`
  )
}

const approveRecord = (recordId: string) => {
  navigateTo(
    `/projects/${props.projectId}/work-valuation/boq-review/${recordId}?kind=${props.kind}&mode=edit`
  )
}

const confirmSubmit = (record: BoqReviewRecord) => {
  submitTargetRecord.value = record
  submitConfirmOpen.value = true
}

const executeSubmit = async () => {
  if (!submitTargetRecord.value) return
  const target = submitTargetRecord.value
  submitting.value = true
  try {
    await $fetch(
      `${apiOrigin}/api/v1/projects/${props.projectId}/boq/reviews/${target.id}/submit`,
      {
        method: 'POST',
        headers: authToken.value ? { Authorization: `Bearer ${authToken.value}` } : {},
        body: {
          comment: isReturned(target) ? '施工单位重新送审' : '施工单位提交送审'
        }
      }
    )
    triggerNotification({
      title: '发起审核成功',
      description: `单据「${target.code}」已进入审批流程`,
      type: ToastNotificationType.Success
    })
    submitConfirmOpen.value = false
    submitTargetRecord.value = null
    await loadRecords()
  } catch (err) {
    triggerNotification({
      title: '发起审核失败',
      description: getErrorDescription(err, '发起审核失败'),
      type: ToastNotificationType.Danger
    })
  } finally {
    submitting.value = false
  }
}

const confirmDelete = (record: BoqReviewRecord) => {
  targetRecord.value = record
  deleteConfirmOpen.value = true
}

const executeDelete = async () => {
  if (!targetRecord.value) return
  if (!hasFunctionalPerm(`${permPrefix.value}:delete`)) {
    triggerNotification({
      title: '操作受限',
      description: '您没有删除该单据的权限',
      type: ToastNotificationType.Warning
    })
    deleteConfirmOpen.value = false
    return
  }
  deleting.value = true
  try {
    await $fetch(
      `${apiOrigin}/api/v1/projects/${props.projectId}/boq/reviews/${targetRecord.value.id}`,
      {
        method: 'DELETE',
        headers: authToken.value ? { Authorization: `Bearer ${authToken.value}` } : {}
      }
    )
    triggerNotification({
      title: '删除成功',
      description: `单据「${targetRecord.value.code}」已成功删除`,
      type: ToastNotificationType.Success
    })
    deleteConfirmOpen.value = false
    targetRecord.value = null
    await loadRecords()
  } catch (err) {
    triggerNotification({
      title: '删除失败',
      description: getErrorDescription(err, '删除单据失败'),
      type: ToastNotificationType.Danger
    })
  } finally {
    deleting.value = false
  }
}

const openAttachmentsDialog = (record: BoqReviewRecord) => {
  attachmentTargetRecord.value = record
  attachmentsDialogOpen.value = true
}

const openAttachmentPreview = (att: BoqReviewAttachment) => {
  if (!att.blobId) return
  selectedPreviewAttachment.value = {
    blobId: att.blobId,
    name: att.name
  }
  previewDialogOpen.value = true
}

const handleDownloadAttachment = async (att: BoqReviewAttachment) => {
  try {
    if (att.blobId) {
      await downloadBlobWithAuth({
        blobId: att.blobId,
        fileName: att.name || att.blobId,
        projectId: props.projectId
      })
    } else {
      const result = await downloadAll({
        attachments: [att],
        projectId: props.projectId
      })
      if (result.failed.length > 0) {
        throw new Error(result.failed[0].error || '下载过程中出现错误')
      }
    }
  } catch (err) {
    triggerNotification({
      title: '文件下载失败',
      description: getErrorDescription(err, '下载过程中出现错误，请稍后重试'),
      type: ToastNotificationType.Danger
    })
  }
}

const handleDownloadAll = async () => {
  const list = attachmentTargetRecord.value?.attachments || []
  if (!list.length || downloadingAll.value) return
  downloadingAll.value = true
  try {
    const { total, successCount, failed } = await downloadAll({
      attachments: list,
      projectId: props.projectId
    })
    if (total === 0) {
      triggerNotification({
        title: '无可下载附件',
        description: '当前单据没有可下载的有效附件',
        type: ToastNotificationType.Warning
      })
      return
    }
    if (failed.length === 0) {
      triggerNotification({
        title: '下载完成',
        description: `已触发下载全部 ${successCount} 个附件`,
        type: ToastNotificationType.Success
      })
    } else if (successCount > 0) {
      triggerNotification({
        title: '部分附件下载失败',
        description: `成功 ${successCount} 个，失败 ${failed.length} 个（${failed
          .map((f) => f.name)
          .join('、')}）`,
        type: ToastNotificationType.Warning
      })
    } else {
      triggerNotification({
        title: '全部附件下载失败',
        description: failed[0]?.error || '下载过程中出现错误，请稍后重试',
        type: ToastNotificationType.Danger
      })
    }
  } catch (err) {
    triggerNotification({
      title: '下载全部失败',
      description: getErrorDescription(err, '批量下载附件失败'),
      type: ToastNotificationType.Danger
    })
  } finally {
    downloadingAll.value = false
  }
}

watch(
  () => props.kind,
  () => {
    searchQuery.value = ''
    attachmentsDialogOpen.value = false
    attachmentTargetRecord.value = null
    previewDialogOpen.value = false
    selectedPreviewAttachment.value = null
    loadRecords()
  }
)

onMounted(() => {
  loadRecords()
})
</script>
