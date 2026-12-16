<!-- eslint-disable -->
<template>
  <div>
    <div class="flex flex-col gap-4 h-full">
      <div
        class="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4"
      >
        <h1 class="text-heading-lg text-foreground mt-3">质量验收</h1>
        <div class="flex flex-col sm:flex-row gap-2 w-full sm:w-auto">
          <div class="flex gap-2 w-full sm:w-auto">
            <FormTextInput
              v-model="searchQuery"
              name="quality-acceptance-search"
              placeholder="搜索验收单"
              :show-label="false"
              class="w-full sm:w-64"
            />
            <FormButton :icon-left="MagnifyingGlassIcon" color="outline" hide-text />
          </div>
          <FormSelectBase
            v-model="selectedReviewStatusOption"
            label="审核状态"
            :show-label="false"
            name="quality-acceptance-review-status"
            placeholder="全部审核状态"
            by="value"
            :items="reviewStatusOptions"
            :allow-unset="false"
            class="min-w-[126px]"
            size="base"
          >
            <template #something-selected="{ value }">
              {{ Array.isArray(value) ? value[0]?.label : value?.label }}
            </template>
            <template #option="{ item }">
              {{ item.label }}
            </template>
          </FormSelectBase>
          <FormSelectBase
            v-model="selectedExportApproveStatus"
            label="导出状态"
            :show-label="false"
            name="quality-acceptance-export-status"
            placeholder="全部状态"
            by="value"
            :items="approveStatusOptions"
            :allow-unset="false"
            class="min-w-[112px]"
            size="base"
          >
            <template #something-selected="{ value }">
              {{ Array.isArray(value) ? value[0]?.label : value?.label }}
            </template>
            <template #option="{ item }">
              {{ item.label }}
            </template>
          </FormSelectBase>
          <FormButton
            v-if="hasFunctionalPerm('quality-check:export')"
            color="outline"
            :icon-left="ArrowDownTrayIcon"
            class="font-normal"
            :disabled="exportingExcel"
            @click="handleExportExcel"
          >
            {{ exportingExcel ? '导出中...' : '导出Excel' }}
          </FormButton>
          <input
            id="quality-acceptance-import-input"
            ref="qualityAcceptanceImportInputRef"
            type="file"
            accept=".xlsx,.xls"
            class="hidden"
            aria-label="导入质量验收Excel文件"
            @change="handleImportFileChange"
          />
          <FormButton
            v-if="hasFunctionalPerm('quality-check:import')"
            color="outline"
            :icon-left="ArrowUpTrayIcon"
            class="font-normal"
            :disabled="importingExcel"
            @click="triggerImportExcel"
          >
            {{ importingExcel ? '导入中...' : '导入Excel' }}
          </FormButton>
          <FormButton
            v-if="hasFunctionalPerm('quality-check:create')"
            color="primary"
            :icon-left="PlusIcon"
            class="font-normal"
            @click="onAdd"
          >
            新增
          </FormButton>
        </div>
      </div>
      <div
        class="bg-foundation rounded-lg border border-outline-3 flex flex-col flex-grow overflow-hidden"
      >
        <LayoutTable
          :columns="columns"
          :items="paginatedItems"
          empty-message="暂无验收单"
          class="quality-acceptance-table flex-grow min-h-[12rem] max-h-[calc(100dvh_-_18rem)]"
        >
          <template #name="{ item }">
            <span class="text-primary font-medium">{{ item.name || '-' }}</span>
          </template>
          <template #code="{ item }">
            <span class="text-primary font-medium">{{ item.code || '-' }}</span>
          </template>
          <template #actualFinishDate="{ item }">
            <span class="font-medium">
              {{ formatDate(item.actualFinishDate) || '-' }}
            </span>
          </template>
          <template #header-actualFinishDate>
            <button
              type="button"
              class="flex items-center gap-1 transition-colors hover:text-foreground"
              :title="actualFinishDateSortTitle"
              @click="toggleActualFinishDateSort"
            >
              <span>验收日期</span>
              <component
                :is="actualFinishDateSortIcon"
                class="size-3 shrink-0"
                :class="
                  isActualFinishDateSortActive ? 'text-primary' : 'text-foreground-3'
                "
              />
            </button>
          </template>
          <template #inspectionLotNumber="{ item }">
            <span class="text-sm text-foreground">
              {{ item.inspectionLotNumber || '-' }}
            </span>
          </template>
          <template #acceptancePart="{ item }">
            <div class="flex items-center gap-1.5 flex-wrap">
              <NuxtLink
                :to="`/projects/${projectId}/quality-acceptance/${item.id}`"
                class="text-sm text-primary font-medium hover:underline cursor-pointer text-left"
                title="点击进入审核详情页"
              >
                {{ item.acceptancePart || '-' }}
              </NuxtLink>
              <span
                v-if="!item.boqItemId"
                class="inline-flex items-center rounded border border-warning/40 bg-warning-lighter/50 px-1.5 py-0.5 text-xs text-warning-darker"
                title="未关联清单项，请点击编辑进行关联"
              >
                未关联清单
              </span>
            </div>
          </template>
          <template #acceptanceContent="{ item }">
            <span class="text-sm text-foreground">
              {{ item.acceptanceContent || '-' }}
            </span>
          </template>
          <template #serialCodes="{ item }">
            <div v-if="item.serialCodes.length" class="flex flex-wrap gap-1">
              <span
                v-for="code in item.serialCodes"
                :key="code"
                class="inline-flex items-center rounded border border-primary/30 bg-primary/10 px-1.5 py-0.5 font-mono text-[11px] text-primary"
              >
                {{ code }}
              </span>
            </div>
            <span v-else class="text-foreground">-</span>
          </template>
          <template #workVolume="{ item }">
            <span class="text-sm text-foreground">
              {{ formatWorkVolume(item.workVolume) }}
            </span>
          </template>
          <template #reviewStatus="{ item }">
            <div class="flex flex-col items-start gap-0.5">
              <span
                class="inline-flex items-center rounded px-2 py-0.5 text-xs font-medium border"
                :class="getReviewStatusClass(item)"
                :title="getReviewStatusTitle(item)"
              >
                {{ getReviewStatusText(item) }}
              </span>
              <span
                v-if="item.reviewStatus === 'PENDING' && item.currentStepName"
                class="text-[11px] text-foreground-2 truncate max-w-full"
                :title="item.currentStepName"
              >
                {{ item.currentStepName }}
              </span>
            </div>
          </template>
          <template #currentHandlers="{ item }">
            <span
              class="text-sm text-foreground truncate block"
              :title="item.currentHandlerNames?.join('、') || undefined"
            >
              {{ item.currentHandlerNames?.join('、') || '-' }}
            </span>
          </template>
          <template #approveStatus="{ item }">
            <span
              class="rounded px-2 py-1 text-sm text-foreground"
              :class="getStatusColor(item)"
            >
              {{ getStatusText(item) }}
            </span>
          </template>
          <template #attachments="{ item }">
            <div
              v-if="item.attachments.length"
              class="flex flex-col items-start gap-y-1"
            >
              <button
                v-for="attachment in item.attachments"
                :key="attachment.id"
                class="text-primary hover:text-primary-muted text-left truncate max-w-full"
                @click="() => onAttachmentNameClick(item, attachment.id)"
              >
                {{ attachment.fileName }}
              </button>
            </div>
            <span v-else class="text-foreground">-</span>
          </template>
          <template #processAttachments="{ item }">
            <div
              v-if="item.processAttachments.length"
              class="flex flex-col items-start gap-y-1"
            >
              <button
                v-for="attachment in item.processAttachments"
                :key="attachment.id"
                class="text-primary hover:text-primary-muted text-left truncate max-w-full"
                @click="() => onProcessAttachmentNameClick(item, attachment.id)"
              >
                {{ attachment.fileName }}
              </button>
            </div>
            <span v-else class="text-foreground">-</span>
          </template>
          <template #inspector="{ item }">
            <span class="text-sm text-foreground">{{ item.inspectorName }}</span>
          </template>
          <template #unit="{ item }">
            <span class="text-sm text-foreground">{{ item.unit || '-' }}</span>
          </template>
          <template #associationStatus="{ item }">
            <button
              v-if="canViewAssociation(item)"
              type="button"
              class="cursor-pointer text-sm"
              @click="onAssociationStatusClick(item)"
            >
              <CommonBadge
                :color-classes="getAssociationStatusColor(item.associationStatus)"
                class="text-sm font-medium"
                rounded
              >
                {{ item.associationStatus }}
              </CommonBadge>
            </button>
            <CommonBadge
              v-else
              :color-classes="getAssociationStatusColor(item.associationStatus)"
              class="text-sm font-medium"
              rounded
            >
              {{ item.associationStatus }}
            </CommonBadge>
          </template>
          <template #actions="{ item }">
            <div class="flex items-center justify-end gap-1.5 text-sm">
              <button
                class="rounded p-1 text-foreground-2 transition-colors hover:text-primary"
                title="查看详情"
                @click="onViewItem(item)"
              >
                <EyeIcon class="h-4 w-4" />
              </button>
              <button
                v-if="item.canApprove"
                class="rounded p-1 text-primary transition-colors hover:text-primary-focus"
                title="审核"
                @click="onApproveItem(item)"
              >
                <ClipboardDocumentCheckIcon class="h-4 w-4" />
              </button>
              <button
                v-if="item.canSubmit"
                class="rounded p-1 text-success transition-colors hover:text-success-darker"
                :title="item.reviewStatus === 'RETURNED' ? '重新提交审核' : '提交审核'"
                @click="onSubmitItem(item)"
              >
                <PaperAirplaneIcon class="h-4 w-4" />
              </button>
              <button
                v-if="
                  hasFunctionalPerm('quality-check:edit') && item.canManageAttachments
                "
                class="rounded p-1 text-foreground-2 transition-colors hover:text-primary"
                title="附件管理（附件 / 过程文件）"
                @click="onManageAttachments(item)"
              >
                <PaperClipIcon class="h-4 w-4" />
              </button>
              <button
                v-if="hasFunctionalPerm('quality-check:edit') && item.canEdit"
                class="rounded p-1 text-primary transition-colors hover:text-primary-focus"
                :title="
                  !item.boqItemId
                    ? '未关联清单，点击编辑关联'
                    : item.reviewStatus === 'APPROVED'
                    ? '编辑（管理员模式）'
                    : '编辑'
                "
                @click="onEditItem(item)"
              >
                <PencilSquareIcon class="h-4 w-4" />
              </button>
              <button
                v-if="hasFunctionalPerm('quality-check:delete') && item.canDelete"
                class="rounded p-1 text-danger transition-colors hover:text-danger-darker"
                title="删除"
                @click="onDeleteItem(item)"
              >
                <TrashIcon class="h-4 w-4" />
              </button>
            </div>
          </template>
        </LayoutTable>
        <div
          class="flex flex-col sm:flex-row justify-between items-center gap-4 border-t border-outline-3 p-4 text-[13px] leading-5 text-foreground-2"
        >
          <div class="flex items-center gap-2">
            <span>每页显示</span>
            <label for="quality-acceptance-page-size" class="sr-only">
              每页显示条数
            </label>
            <select
              id="quality-acceptance-page-size"
              v-model="pageSize"
              class="rounded border border-outline-3 bg-foundation px-2 py-1 text-[13px] leading-5 focus:border-primary focus:outline-none"
            >
              <option :value="10">10</option>
              <option :value="20">20</option>
              <option :value="50">50</option>
            </select>
            <span>条</span>
            <span class="ml-2">
              共 {{ totalCount }} 条，第 {{ startItemIndex }}-{{ endItemIndex }}
              条
            </span>
          </div>
          <div class="flex items-center gap-1">
            <button
              class="rounded px-2 py-1 text-[13px] leading-5 hover:bg-highlight-1 disabled:cursor-not-allowed disabled:opacity-50"
              :disabled="currentPage === 1"
              @click="goPrevPage"
            >
              &lt; 上一页
            </button>
            <span class="px-2">第 {{ currentPage }} / {{ totalPages || 1 }} 页</span>
            <button
              class="rounded px-2 py-1 text-[13px] leading-5 hover:bg-highlight-1 disabled:cursor-not-allowed disabled:opacity-50"
              :disabled="!nextCursor"
              @click="goNextPage"
            >
              下一页 &gt;
            </button>
          </div>
        </div>
      </div>
    </div>
    <ProjectsQualityAcceptanceCreateDialog
      v-model:open="createDialogOpen"
      :project-id="projectId"
      :mode="dialogMode"
      :detail="detailData"
      :loading="createFormLoading || updateFormLoading || updateFormAttachmentsLoading"
      :action-loading="
        submittingFormLoading || approvingFormLoading || returningFormLoading
      "
      :initial-data="editingInitialData"
      :initial-attachments="editingItem?.attachments || []"
      :initial-process-attachments="editingItem?.processAttachments || []"
      :readonly="isDialogReadonly"
      :business-fields-locked="isBusinessFieldsLocked"
      @submit="handleSaveDraft"
      @save-draft="handleSaveDraft"
      @save-and-submit="handleSaveAndSubmit"
      @approve="handleApproveFromDialog"
      @return="handleReturnFromDialog"
    />
    <CommonConfirmDialog
      v-model:open="submitConfirmOpen"
      :title="
        submitTargetItem?.reviewStatus === 'RETURNED'
          ? '确认重新提交审核吗？'
          : '确认提交审核吗？'
      "
      confirm-text="确认提交"
      :loading="submittingFormLoading"
      :close-on-confirm="false"
      @confirm="executeSubmitItem"
    >
      <div v-if="submitTargetItem" class="text-sm text-foreground-2 py-2 space-y-1.5">
        <div>
          检验批编号：
          <span class="font-medium text-foreground">
            {{ submitTargetItem.inspectionLotNumber || '-' }}
          </span>
        </div>
        <div>
          区域部位：
          <span class="font-medium text-foreground">
            {{ submitTargetItem.acceptancePart || '-' }}
          </span>
        </div>
        <div class="text-xs text-foreground-3 pt-1">
          提交后将进入审批流程，审批期间表单内容将锁定为只读。
        </div>
      </div>
    </CommonConfirmDialog>
    <CommonConfirmDialog
      v-model:open="deleteConfirmOpen"
      title="确认删除质量验收单吗？"
      confirm-text="确认删除"
      :loading="deleteFormLoading"
      :close-on-confirm="false"
      @confirm="executeDeleteItem"
    >
      <div v-if="deleteTargetItem" class="text-sm text-foreground-2 py-2 space-y-1.5">
        <div>
          检验批编号：
          <span class="font-medium text-foreground">
            {{ deleteTargetItem.inspectionLotNumber || '-' }}
          </span>
        </div>
        <div>
          区域部位：
          <span class="font-medium text-foreground">
            {{ deleteTargetItem.acceptancePart || '-' }}
          </span>
        </div>
        <div class="text-xs text-foreground-3 pt-1">
          删除后将无法恢复，确认要删除该质量验收单吗？
        </div>
      </div>
    </CommonConfirmDialog>
    <ProjectsQualityAcceptanceAttachmentsEditDialog
      v-model:open="manageAttachmentsOpen"
      :project-id="projectId"
      :form-name="manageAttachmentsItem?.name || manageAttachmentsItem?.code || ''"
      :initial-attachments="manageAttachmentsItem?.attachments || []"
      :initial-process-attachments="manageAttachmentsItem?.processAttachments || []"
      :loading="updateFormAttachmentsLoading"
      @submit="saveAttachments"
    />
    <LayoutDialog
      v-model:open="attachmentsDialogOpen"
      max-width="xl"
      fullscreen="all"
      :buttons="attachmentDialogButtons"
    >
      <template #header>
        {{
          selectedPreviewAttachment ? selectedPreviewAttachment.fileName : '附件预览'
        }}
      </template>
      <template v-if="attachmentsDialogLoading">
        <div class="py-6 text-center text-body-sm text-foreground-2">
          附件信息加载中...
        </div>
      </template>
      <template v-else-if="attachmentsDialogError">
        <div class="py-6 text-center text-body-sm text-danger">
          {{ attachmentsDialogError.message || '加载附件失败' }}
        </div>
      </template>
      <template v-else-if="previewAttachmentList.length">
        <div class="flex flex-col gap-y-3 h-full">
          <div class="flex flex-col gap-y-1 pt-1">
            <button
              v-for="attachment in previewAttachmentList"
              :key="attachment.id"
              class="text-foreground hover:text-foreground-2 flex items-center gap-x-1"
              @click="() => onSelectPreviewAttachment(attachment)"
            >
              <Paperclip class="size-3" />
              <span class="truncate relative text-body-3xs">
                {{ attachment.fileName }}
              </span>
              <span class="text-body-3xs text-foreground-2">
                {{ formatAttachmentFileSize(attachment.fileSize) }}
              </span>
            </button>
          </div>
          <div
            class="w-full flex-1 h-full flex flex-col justify-center text-foreground text-body-xs px-6 pb-6 pt-2"
          >
            <CommonFilePreview
              v-if="selectedPreviewAttachment"
              :blob-id="selectedPreviewAttachment.id"
              :project-id="projectId"
              :file-name="selectedPreviewAttachment.fileName"
              :file-type="selectedPreviewAttachment.fileType"
              :file-size="selectedPreviewAttachment.fileSize"
              class="w-full flex-1 h-full"
            />
          </div>
        </div>
      </template>
      <template v-else>
        <div class="py-6 text-center text-body-sm text-foreground-2">暂无附件</div>
      </template>
    </LayoutDialog>

    <LayoutDrawer
      v-model:open="associatedModelDrawerOpen"
      placement="right"
      width="95%"
      body-classes="p-4"
    >
      <template #title>
        关联模型查看
        <span v-if="selectedAssociationItem" class="text-sm text-foreground-2">
          | {{ selectedAssociationItem.name || selectedAssociationItem.code || '-' }}
        </span>
      </template>
      <div class="h-[85vh] relative">
        <CommonModelPropsViewer
          v-if="selectedAssociationModelIds.length"
          :project-id="projectId"
          :model-ids="selectedAssociationModelIds"
          :filter-bims="selectedAssociationBimIds"
          :filter-application-ids="selectedAssociationApplicationIds"
        />
        <div v-else class="h-full flex items-center justify-center text-foreground-2">
          未找到关联模型
        </div>
      </div>
    </LayoutDrawer>
  </div>
</template>

<script setup lang="ts">
/* eslint-disable */
import {
  ArrowDownTrayIcon,
  ArrowUpTrayIcon,
  BarsArrowDownIcon,
  BarsArrowUpIcon,
  ChevronUpDownIcon,
  ClipboardDocumentCheckIcon,
  EyeIcon,
  MagnifyingGlassIcon,
  PaperAirplaneIcon,
  PaperClipIcon,
  PencilSquareIcon,
  PlusIcon,
  TrashIcon
} from '@heroicons/vue/24/outline'
import { useDebounceFn } from '@vueuse/core'
import { ensureError } from '@speckle/shared'
import type { Nullable } from '@speckle/shared'
import type { LayoutDialogButton } from '@speckle/ui-components'
import { Download, Paperclip } from 'lucide-vue-next'
import type {
  QualityAcceptanceAttachment,
  QualityAcceptanceCreateInput,
  QualityAcceptanceForm,
  QualityAcceptanceFormDetail,
  QualityAcceptanceReviewStatus
} from './types'
import { getBimSerialCodes } from './types'
import { ToastNotificationType, useGlobalToast } from '~/lib/common/composables/toast'
import { useCustomPermissions } from '~~/lib/auth/composables/customPermissions'
import { prettyFileSize } from '~/lib/core/helpers/file'
import { useFileDownload } from '~/lib/core/composables/fileUpload'
import dayjs from 'dayjs'

type AcceptanceRow = QualityAcceptanceForm & {
  associationStatus: '已关联' | '未关联'
  inspectorName: string
  serialCodes: string[]
}

const route = useRoute()
const router = useRouter()
const { hasFunctionalPerm } = useCustomPermissions()
const { apiOrigin } = useRuntimeConfig().public
const projectId = computed(() => {
  const id = route.params.id
  return typeof id === 'string' ? id : ''
})
const searchQuery = ref('')
const debouncedSearchQuery = ref('')
const { getBlobUrl, download } = useFileDownload()
const { triggerNotification } = useGlobalToast()
const qualityAcceptanceImportInputRef = ref<HTMLInputElement | null>(null)
const exportingExcel = ref(false)
const importingExcel = ref(false)
const exportApproveStatus = ref('')
const selectedReviewStatus = ref('')
const NULL_APPROVE_STATUS_FILTER = '__NULL__'

const updateDebouncedSearch = useDebounceFn((query: string) => {
  debouncedSearchQuery.value = query.trim()
}, 300)

watch(
  searchQuery,
  (newQuery) => {
    updateDebouncedSearch(newQuery)
  },
  { immediate: true }
)

const columns = [
  { id: 'acceptancePart', header: '区域部位', classes: 'col-span-1' },
  { id: 'inspectionLotNumber', header: '检验批编号', classes: 'col-span-1' },
  { id: 'acceptanceContent', header: '检验批内容', classes: 'col-span-2' },
  // 构件序号码列已按需求隐藏，如需恢复放开下面一行即可
  // { id: 'serialCodes', header: '构件序号码', classes: 'col-span-1' },
  { id: 'actualFinishDate', header: '验收日期', classes: 'col-span-1 font-medium' },
  { id: 'workVolume', header: '工程量', classes: 'col-span-1' },
  { id: 'unit', header: '单位', classes: 'col-span-1' },
  { id: 'attachments', header: '附件', classes: 'col-span-1' },
  { id: 'processAttachments', header: '过程文件', classes: 'col-span-1' },
  { id: 'associationStatus', header: '关联状态', classes: 'col-span-1 text-sm' },
  { id: 'reviewStatus', header: '审核状态', classes: 'col-span-1 text-sm' },
  { id: 'currentHandlers', header: '当前处理人', classes: 'col-span-1 text-sm' },
  { id: 'approveStatus', header: '月度验工', classes: 'col-span-1 text-sm' },
  { id: 'actions', header: '操作', classes: 'col-span-2 text-right text-sm' }
]

const reviewStatusOptions = [
  { value: '', label: '全部审核状态' },
  { value: 'DRAFT', label: '草稿' },
  { value: 'PENDING', label: '审核中' },
  { value: 'RETURNED', label: '已回退' },
  { value: 'APPROVED', label: '已办结' }
]

const selectedReviewStatusOption = computed({
  get: () =>
    reviewStatusOptions.find((option) => option.value === selectedReviewStatus.value) ||
    reviewStatusOptions[0],
  set: (option: { value: string; label: string } | undefined) => {
    selectedReviewStatus.value = option?.value || ''
  }
})

const approveStatusOptions = [
  { value: '', label: '全部状态' },
  { value: NULL_APPROVE_STATUS_FILTER, label: '未查验' },
  { value: 'PENDING', label: '正在查验' },
  { value: 'APPROVED', label: '已查验' },
  { value: 'REJECTED', label: '已拒绝' },
  { value: 'CANCELED', label: '已取消' }
]

const selectedExportApproveStatus = computed({
  get: () =>
    approveStatusOptions.find((option) => option.value === exportApproveStatus.value) ||
    approveStatusOptions[0],
  set: (option: { value: string; label: string } | undefined) => {
    exportApproveStatus.value = option?.value || ''
  }
})

const currentPage = ref(1)
const pageSize = ref(20)
type AcceptanceSortField = 'updatedAt' | 'actualFinishDate'
// 默认按验收日期倒序，最新的验收单排在最前
const sortBy = ref<AcceptanceSortField>('actualFinishDate')
const sortOrder = ref<'asc' | 'desc'>('desc')
const isActualFinishDateSortActive = computed(() => sortBy.value === 'actualFinishDate')
const actualFinishDateSortIcon = computed(() => {
  if (!isActualFinishDateSortActive.value) return ChevronUpDownIcon
  return sortOrder.value === 'asc' ? BarsArrowUpIcon : BarsArrowDownIcon
})
const actualFinishDateSortTitle = computed(() => {
  if (!isActualFinishDateSortActive.value) {
    return '当前按更新时间排序，点击按验收日期降序排列'
  }
  return sortOrder.value === 'asc'
    ? '验收日期：升序，点击切换为按更新时间排序'
    : '验收日期：降序，点击切换为升序'
})
const toggleActualFinishDateSort = () => {
  if (!isActualFinishDateSortActive.value) {
    sortBy.value = 'actualFinishDate'
    sortOrder.value = 'desc'
    return
  }
  if (sortOrder.value === 'desc') {
    sortOrder.value = 'asc'
    return
  }
  sortBy.value = 'updatedAt'
  sortOrder.value = 'desc'
}
const createDialogOpen = ref(false)
const editingItem = ref<AcceptanceRow | null>(null)
const detailData = ref<QualityAcceptanceFormDetail | null>(null)
const dialogMode = ref<'create' | 'edit' | 'view' | 'approve'>('create')
// 附件管理弹窗（单独增删附件/过程文件）
const manageAttachmentsOpen = ref(false)
const manageAttachmentsItem = ref<AcceptanceRow | null>(null)
// 二次确认弹窗状态
const submitConfirmOpen = ref(false)
const submitTargetItem = ref<AcceptanceRow | null>(null)
const deleteConfirmOpen = ref(false)
const deleteTargetItem = ref<AcceptanceRow | null>(null)

const attachmentsDialogOpen = ref(false)
const attachmentsDialogLoading = ref(false)
const attachmentsDialogError = ref<Nullable<Error>>(null)
const previewAttachmentList = ref<QualityAcceptanceAttachment[]>([])
const selectedPreviewAttachment = ref<Nullable<QualityAcceptanceAttachment>>(null)
const selectedPreviewAttachmentObjectUrl = ref<Nullable<string>>(null)
const previewAttachmentError = ref<Nullable<Error>>(null)
const associatedModelDrawerOpen = ref(false)
const selectedAssociationItem = ref<AcceptanceRow | null>(null)
const pageCursors = ref<Record<number, string | null>>({ 1: null })
const currentCursor = computed(() => pageCursors.value[currentPage.value] || null)
const formsResult = ref<any>(null)
const formsLoading = ref(false)
let loadFormsRequestId = 0

// REST 写操作加载状态
const createFormLoading = ref(false)
const updateFormLoading = ref(false)
const updateFormAttachmentsLoading = ref(false)
const deleteFormLoading = ref(false)
const submittingFormLoading = ref(false)
const approvingFormLoading = ref(false)
const returningFormLoading = ref(false)
const detailLoading = ref(false)

const loadFormsData = async () => {
  if (!projectId.value) return
  const requestId = ++loadFormsRequestId
  formsLoading.value = true
  try {
    const data = await $fetch<any>(
      `${apiOrigin}/api/v1/projects/${projectId.value}/quality-acceptance/forms`,
      {
        params: {
          search: debouncedSearchQuery.value || undefined,
          cursor: currentCursor.value || undefined,
          limit: pageSize.value,
          sortBy: sortBy.value,
          sortOrder: sortOrder.value,
          approveStatus: exportApproveStatus.value || undefined,
          reviewStatus: selectedReviewStatus.value || undefined
        }
      }
    )
    if (requestId !== loadFormsRequestId) return
    formsResult.value = data
  } catch (err) {
    if (requestId !== loadFormsRequestId) return
    console.error('Failed to load quality acceptance forms via REST:', err)
  } finally {
    if (requestId === loadFormsRequestId) {
      formsLoading.value = false
    }
  }
}

const formsRefetch = loadFormsData

watch(
  [
    projectId,
    debouncedSearchQuery,
    currentCursor,
    pageSize,
    sortBy,
    sortOrder,
    exportApproveStatus,
    selectedReviewStatus
  ],
  () => {
    void loadFormsData()
  },
  { immediate: true }
)

/** REST 列表/详情已把 blob id 展开成 BlobMetadata，这里统一转成前端附件结构 */
const mapAttachmentBlobs = (
  blobs: any[] | null | undefined
): QualityAcceptanceAttachment[] =>
  (blobs || []).flatMap((attachment) =>
    attachment
      ? [
          {
            id: attachment.id,
            fileName: attachment.fileName,
            fileType: attachment.fileType,
            fileSize: attachment.fileSize || null
          }
        ]
      : []
  )

const toTimestamp = (val: unknown): number => {
  if (typeof val === 'number' && !Number.isNaN(val)) return val
  if (!val) return 0
  const parsed = new Date(String(val)).getTime()
  return Number.isNaN(parsed) ? 0 : parsed
}

const normalizeReviewStatus = (status: unknown): QualityAcceptanceReviewStatus => {
  const upper = String(status || '')
    .trim()
    .toUpperCase()
  if (
    upper === 'DRAFT' ||
    upper === 'PENDING' ||
    upper === 'RETURNED' ||
    upper === 'APPROVED'
  ) {
    return upper
  }
  return 'DRAFT'
}

const normalizeFormItem = (item: any): QualityAcceptanceForm => {
  const bimRaw = (
    item as unknown as {
      BIM?: Array<{
        modelId?: string | null
        bimIds?: Array<string | null> | null
        applicationIds?: string[] | null
      }> | null
    }
  ).BIM
  const currentHandlers = Array.isArray(item.currentHandlers)
    ? item.currentHandlers
        .filter((h: any) => h && (h.id || h.name))
        .map((h: any) => ({
          id: String(h.id || ''),
          name: String(h.name || h.id || '')
        }))
    : []
  const currentHandlerNames = Array.isArray(item.currentHandlerNames)
    ? item.currentHandlerNames.filter(
        (n: unknown): n is string => typeof n === 'string' && Boolean(n)
      )
    : currentHandlers.map((h: { name: string }) => h.name).filter(Boolean)

  return {
    id: item.id,
    name: item.name || '',
    boqItemId: item.boqItemId || '',
    code: item.code || '',
    inspectionLotNumber: item.inspectionLotNumber || '',
    acceptancePart: item.acceptancePart || '',
    acceptanceContent: item.acceptanceContent || '',
    actualStartDate: Number(item.actualStartDate || 0),
    actualFinishDate: Number(item.actualFinishDate || 0),
    inspector:
      item.inspector?.id ||
      item.inspectorId ||
      (typeof item.inspector === 'string' ? item.inspector : ''),
    attachments: mapAttachmentBlobs(item.attachments),
    processAttachments: mapAttachmentBlobs(item.processAttachments),
    creator:
      item.creator?.name ||
      item.creator?.id ||
      item.creatorId ||
      (typeof item.creator === 'string' ? item.creator : ''),
    creatorId: item.creatorId || item.creator?.id || null,
    workVolume: Number(item.workVolume || 0),
    unit: item.unit || '',
    BIM: bimRaw
      ? bimRaw.map((entry) => ({
          modelId: entry.modelId || '',
          bimIds: entry.bimIds || [],
          applicationIds: entry.applicationIds || []
        }))
      : item.BIMelement
      ? [
          {
            modelId: '',
            bimIds: item.BIMelement,
            applicationIds: []
          }
        ]
      : null,
    timeZone: item.timeZone || '',
    approveStatus: item.approveStatus || null,
    occupiedMeasurementId: item.occupiedMeasurementId || null,
    reviewStatus: normalizeReviewStatus(item.reviewStatus),
    flowInstanceId: item.flowInstanceId || null,
    bindingId: item.bindingId || null,
    currentStepName: item.currentStepName || null,
    currentHandlers,
    currentHandlerNames,
    lastReturnComment: item.lastReturnComment || null,
    canEdit: Boolean(item.canEdit),
    canManageAttachments: Boolean(item.canManageAttachments),
    canSubmit: Boolean(item.canSubmit),
    canApprove: Boolean(item.canApprove),
    canDelete: Boolean(item.canDelete),
    isAdmin: Boolean(item.isAdmin),
    createdAt: toTimestamp(item.createdAt),
    updatedAt: toTimestamp(item.updatedAt)
  }
}

const normalizeFormDetailPayload = (raw: any): QualityAcceptanceFormDetail => {
  const base =
    raw?.form && !raw?.id
      ? raw.form
      : raw?.record && !raw?.id
      ? raw.record
      : raw?.item && !raw?.id
      ? raw.item
      : raw || {}
  const form = normalizeFormItem(base)
  return {
    ...form,
    steps: Array.isArray(raw?.steps)
      ? raw.steps
      : Array.isArray(base?.steps)
      ? base.steps
      : [],
    actions: Array.isArray(raw?.actions)
      ? raw.actions
      : Array.isArray(base?.actions)
      ? base.actions
      : []
  }
}

const acceptanceForms = computed<QualityAcceptanceForm[]>(() =>
  (formsResult.value?.items || [])
    .filter((item: any): item is any => !!item)
    .map((item: any) => normalizeFormItem(item))
)
const totalCount = computed(() => formsResult.value?.totalCount || 0)
const nextCursor = computed(() => formsResult.value?.cursor || null)
const inspectorNameMap = computed(() => {
  const map = new Map<string, string>()
  for (const item of formsResult.value?.items || []) {
    if (!item) continue
    map.set(item.id, item.inspector?.name || '-')
  }
  return map
})

const hasValidBimAssociation = (BIM: QualityAcceptanceForm['BIM']): boolean => {
  if (!BIM || !BIM.length) return false
  return BIM.some((entry) => {
    const modelId = (entry.modelId || '').trim()
    const bimIds = entry.bimIds || []
    const applicationIds = entry.applicationIds || []
    return !!modelId && (bimIds.length > 0 || applicationIds.length > 0)
  })
}

const canViewAssociation = (item: AcceptanceRow): boolean =>
  hasValidBimAssociation(item.BIM)

const toAcceptanceRow = (
  item: QualityAcceptanceForm,
  inspectorName?: string
): AcceptanceRow => ({
  ...item,
  associationStatus: hasValidBimAssociation(item.BIM) ? '已关联' : '未关联',
  inspectorName: inspectorName || inspectorNameMap.value.get(item.id) || '-',
  serialCodes: getBimSerialCodes(item.BIM)
})

const tableItems = computed<AcceptanceRow[]>(() =>
  acceptanceForms.value.map((item) => toAcceptanceRow(item))
)
const notify = (title: string, type: ToastNotificationType, description?: string) => {
  triggerNotification({
    title,
    type,
    description
  })
}
const editingInitialData = computed<QualityAcceptanceCreateInput | null>(() => {
  const item = editingItem.value
  if (!item) return null
  return {
    flowId: '',
    name: item.name,
    boqItemId: item.boqItemId,
    code: item.code,
    inspectionLotNumber: item.inspectionLotNumber,
    acceptancePart: item.acceptancePart,
    acceptanceContent: item.acceptanceContent,
    actualStartDate: item.actualStartDate,
    actualFinishDate: item.actualFinishDate,
    inspector: item.inspector,
    attachments: item.attachments.map((attachment) => attachment.id),
    processAttachments: item.processAttachments.map((attachment) => attachment.id),
    creator: item.creator,
    workVolume: item.workVolume,
    unit: item.unit,
    BIM: item.BIM,
    timeZone: item.timeZone,
    approveStatus: item.approveStatus
  }
})
const paginatedItems = computed(() => tableItems.value)
const totalPages = computed(() =>
  Math.ceil(totalCount.value / Number(pageSize.value || 1))
)

const startItemIndex = computed(() =>
  totalCount.value === 0 ? 0 : (currentPage.value - 1) * Number(pageSize.value) + 1
)
const endItemIndex = computed(() =>
  Math.min(currentPage.value * Number(pageSize.value), totalCount.value)
)

watch(
  [
    projectId,
    debouncedSearchQuery,
    pageSize,
    sortBy,
    sortOrder,
    exportApproveStatus,
    selectedReviewStatus
  ],
  () => {
    currentPage.value = 1
    pageCursors.value = { 1: null }
  }
)

const goPrevPage = () => {
  if (currentPage.value <= 1) return
  currentPage.value -= 1
}

const goNextPage = () => {
  const cursor = nextCursor.value
  if (!cursor) return
  const nextPage = currentPage.value + 1
  pageCursors.value[nextPage] = cursor
  currentPage.value = nextPage
}

const isImageAttachment = (attachment: QualityAcceptanceAttachment) => {
  switch (attachment.fileType.toLowerCase()) {
    case 'jpg':
    case 'jpeg':
    case 'png':
    case 'gif':
    case 'webp':
      return true
    default:
      return false
  }
}

const formatAttachmentFileSize = (size: number | null) =>
  size ? prettyFileSize(size) : '未知大小'

const clearSelectedPreviewAttachmentObjectUrl = () => {
  if (!selectedPreviewAttachmentObjectUrl.value) return
  URL.revokeObjectURL(selectedPreviewAttachmentObjectUrl.value)
  selectedPreviewAttachmentObjectUrl.value = null
}

const loadSelectedAttachmentPreviewUrl = async () => {
  clearSelectedPreviewAttachmentObjectUrl()
  previewAttachmentError.value = null
  if (
    !selectedPreviewAttachment.value ||
    !isImageAttachment(selectedPreviewAttachment.value)
  ) {
    return
  }

  try {
    selectedPreviewAttachmentObjectUrl.value = await getBlobUrl({
      blobId: selectedPreviewAttachment.value.id,
      projectId: projectId.value
    })
  } catch (err) {
    previewAttachmentError.value = ensureError(err)
  }
}

const onSelectPreviewAttachment = async (attachment: QualityAcceptanceAttachment) => {
  selectedPreviewAttachment.value = attachment
  await loadSelectedAttachmentPreviewUrl()
}

const onAttachmentDownloadClick = async () => {
  if (!selectedPreviewAttachment.value) return
  await download({
    blobId: selectedPreviewAttachment.value.id,
    fileName: selectedPreviewAttachment.value.fileName,
    projectId: projectId.value
  })
}

const openAttachmentsDialog = async (
  attachments: QualityAcceptanceAttachment[],
  selectedBlobId?: string
) => {
  attachmentsDialogOpen.value = true
  attachmentsDialogLoading.value = true
  attachmentsDialogError.value = null
  previewAttachmentError.value = null
  previewAttachmentList.value = []
  selectedPreviewAttachment.value = null
  clearSelectedPreviewAttachmentObjectUrl()

  try {
    if (!attachments.length) return

    previewAttachmentList.value = attachments

    selectedPreviewAttachment.value =
      previewAttachmentList.value.find(
        (attachment) => attachment.id === selectedBlobId
      ) || previewAttachmentList.value[0]
    await loadSelectedAttachmentPreviewUrl()
  } catch (err) {
    attachmentsDialogError.value = ensureError(err)
  } finally {
    attachmentsDialogLoading.value = false
  }
}

const onAttachmentNameClick = (item: AcceptanceRow, blobId: string) => {
  openAttachmentsDialog(item.attachments, blobId).catch((err) => {
    attachmentsDialogError.value = ensureError(err)
  })
}

const onProcessAttachmentNameClick = (item: AcceptanceRow, blobId: string) => {
  openAttachmentsDialog(item.processAttachments, blobId).catch((err) => {
    attachmentsDialogError.value = ensureError(err)
  })
}

const attachmentDialogButtons = computed((): LayoutDialogButton[] | undefined => {
  if (!selectedPreviewAttachment.value || !hasFunctionalPerm('quality-check:download'))
    return undefined
  return [
    {
      text: selectedPreviewAttachment.value.fileSize
        ? prettyFileSize(selectedPreviewAttachment.value.fileSize)
        : '下载',
      props: {
        iconLeft: Download,
        color: 'outline'
      },
      onClick: () => {
        onAttachmentDownloadClick().catch((err) => {
          previewAttachmentError.value = ensureError(err)
        })
      }
    }
  ]
})

// 审核状态展示 helpers
const getReviewStatusText = (item: AcceptanceRow) => {
  switch (item.reviewStatus) {
    case 'DRAFT':
      return '草稿'
    case 'PENDING':
      return '审核中'
    case 'RETURNED':
      return '已回退'
    case 'APPROVED':
      return '已办结'
    default:
      return '草稿'
  }
}

const getReviewStatusClass = (item: AcceptanceRow) => {
  switch (item.reviewStatus) {
    case 'DRAFT':
      return 'bg-slate-100 text-slate-600 border-slate-200'
    case 'PENDING':
      return 'bg-blue-50 text-blue-700 border-blue-200'
    case 'RETURNED':
      return 'bg-orange-50 text-orange-700 border-orange-200'
    case 'APPROVED':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200'
    default:
      return 'bg-slate-100 text-slate-600 border-slate-200'
  }
}

const getReviewStatusTitle = (item: AcceptanceRow) => {
  if (item.reviewStatus === 'RETURNED' && item.lastReturnComment) {
    return `退回原因：${item.lastReturnComment}`
  }
  if (item.reviewStatus === 'PENDING' && item.currentStepName) {
    return `当前节点：${item.currentStepName}`
  }
  return getReviewStatusText(item)
}

const selectedAssociationModelIds = computed(() => {
  const BIM = selectedAssociationItem.value?.BIM || []
  return BIM.map((entry) => entry.modelId).filter(Boolean)
})

const selectedAssociationBimIds = computed(() => {
  const BIM = selectedAssociationItem.value?.BIM || []
  return BIM.flatMap((entry) => entry.bimIds || []).filter((id): id is string => !!id)
})
const selectedAssociationApplicationIds = computed(() => {
  const BIM = selectedAssociationItem.value?.BIM || []
  return BIM.flatMap((entry) => entry.applicationIds || [])
})

const onAssociationStatusClick = (item: AcceptanceRow) => {
  if (!canViewAssociation(item)) return
  selectedAssociationItem.value = {
    ...item,
    BIM: item.BIM
      ? item.BIM.map((entry) => ({
          modelId: entry.modelId,
          bimIds: [...entry.bimIds],
          applicationIds: [...entry.applicationIds]
        }))
      : null
  }
  associatedModelDrawerOpen.value = true
}

const getRestErrorMessage = (error: unknown) => {
  const fetchError = error as
    | (Error & {
        data?: {
          error?: string
          message?: string
          errors?: Array<{ message?: string }>
        }
        statusMessage?: string
      })
    | null

  const serverMessage =
    fetchError?.data?.error ||
    fetchError?.data?.message ||
    fetchError?.data?.errors?.[0]?.message ||
    fetchError?.statusMessage

  if (typeof serverMessage === 'string' && serverMessage.trim().length) {
    return serverMessage.trim()
  }

  return error instanceof Error ? error.message : String(error)
}

let fetchDetailRequestSeq = 0

const fetchFormDetail = async (
  formId: string
): Promise<QualityAcceptanceFormDetail> => {
  const res = await $fetch<any>(
    `${apiOrigin}/api/v1/projects/${
      projectId.value
    }/quality-acceptance/forms/${encodeURIComponent(formId)}`
  )
  return normalizeFormDetailPayload(res)
}

const openDialogWithDetail = async (
  formId: string,
  targetMode?: 'view' | 'edit' | 'approve'
) => {
  if (!projectId.value || !formId) return
  const seq = ++fetchDetailRequestSeq
  detailLoading.value = true
  try {
    const detail = await fetchFormDetail(formId)
    if (seq !== fetchDetailRequestSeq) return

    const resolvedMode =
      targetMode ||
      (detail.canApprove
        ? 'approve'
        : detail.canEdit && detail.reviewStatus !== 'APPROVED'
        ? 'edit'
        : 'view')

    detailData.value = detail
    editingItem.value = toAcceptanceRow(detail)
    dialogMode.value = resolvedMode
    createDialogOpen.value = true
  } catch (error) {
    if (seq !== fetchDetailRequestSeq) return
    notify(
      '获取验收单详情失败',
      ToastNotificationType.Danger,
      getRestErrorMessage(error)
    )
  } finally {
    if (seq === fetchDetailRequestSeq) {
      detailLoading.value = false
    }
  }
}

const routeFormId = computed(() => {
  const raw = route.query.formId
  if (Array.isArray(raw)) return (raw[0] || '').trim()
  return typeof raw === 'string' ? raw.trim() : ''
})

watch(
  [projectId, routeFormId],
  ([pid, formId]) => {
    if (!pid || !formId) return
    void router.replace(`/projects/${pid}/quality-acceptance/${formId}`)
  },
  { immediate: true }
)

watch(createDialogOpen, (isOpen, wasOpen) => {
  if (isOpen || !wasOpen) return
  detailData.value = null
  editingItem.value = null
  if (route.query.formId || route.query.instanceId) {
    const nextQuery = { ...route.query }
    delete nextQuery.formId
    delete nextQuery.instanceId
    void router.replace({ query: nextQuery })
  }
})

const onEditItem = (item: AcceptanceRow) => {
  if (!hasFunctionalPerm('quality-check:edit') || !item.canEdit) return
  void openDialogWithDetail(item.id, 'edit')
}

const onViewItem = (item: AcceptanceRow) => {
  if (!projectId.value) return
  void navigateTo(`/projects/${projectId.value}/quality-acceptance/${item.id}`)
}

const onApproveItem = (item: AcceptanceRow) => {
  if (!item.canApprove || !projectId.value) return
  void navigateTo(`/projects/${projectId.value}/quality-acceptance/${item.id}`)
}

const onSubmitItem = (item: AcceptanceRow) => {
  if (!item.canSubmit) return
  submitTargetItem.value = item
  submitConfirmOpen.value = true
}

const executeSubmitItem = async () => {
  const target = submitTargetItem.value
  if (!projectId.value || !target || submittingFormLoading.value) return
  submittingFormLoading.value = true
  try {
    await $fetch(
      `${apiOrigin}/api/v1/projects/${
        projectId.value
      }/quality-acceptance/forms/${encodeURIComponent(target.id)}/submit`,
      {
        method: 'POST',
        body: {}
      }
    )
    submitConfirmOpen.value = false
    submitTargetItem.value = null
    notify('提交审核成功', ToastNotificationType.Success)
    await formsRefetch()
  } catch (error) {
    notify('提交审核失败', ToastNotificationType.Danger, getRestErrorMessage(error))
  } finally {
    submittingFormLoading.value = false
  }
}

const onDeleteItem = (item: AcceptanceRow) => {
  if (!hasFunctionalPerm('quality-check:delete') || !item.canDelete) return
  deleteTargetItem.value = item
  deleteConfirmOpen.value = true
}

const executeDeleteItem = async () => {
  const target = deleteTargetItem.value
  if (!projectId.value || !target || deleteFormLoading.value) return
  deleteFormLoading.value = true
  try {
    await $fetch(
      `${apiOrigin}/api/v1/projects/${
        projectId.value
      }/quality-acceptance/forms/${encodeURIComponent(target.id)}`,
      {
        method: 'DELETE'
      }
    )
    deleteConfirmOpen.value = false
    deleteTargetItem.value = null
    notify('删除成功', ToastNotificationType.Success)
    await formsRefetch()
  } catch (error) {
    notify('删除失败', ToastNotificationType.Danger, getRestErrorMessage(error))
  } finally {
    deleteFormLoading.value = false
  }
}

const onManageAttachments = (item: AcceptanceRow) => {
  if (!hasFunctionalPerm('quality-check:edit') || !item.canManageAttachments) return
  manageAttachmentsItem.value = item
  manageAttachmentsOpen.value = true
}

const saveAttachments = async (payload: {
  attachments: string[]
  processAttachments: string[]
}) => {
  const item = manageAttachmentsItem.value
  if (!projectId.value || !item || updateFormAttachmentsLoading.value) return

  updateFormAttachmentsLoading.value = true
  try {
    await $fetch(
      `${apiOrigin}/api/v1/projects/${
        projectId.value
      }/quality-acceptance/forms/${encodeURIComponent(item.id)}/attachments`,
      {
        method: 'PUT',
        body: {
          attachments: payload.attachments,
          processAttachments: payload.processAttachments
        }
      }
    )
    notify('附件保存成功', ToastNotificationType.Success)
    manageAttachmentsOpen.value = false
    manageAttachmentsItem.value = null
    await formsRefetch()
  } catch (error) {
    notify('附件保存失败', ToastNotificationType.Danger, getRestErrorMessage(error))
  } finally {
    updateFormAttachmentsLoading.value = false
  }
}

const isDialogReadonly = computed(
  () => dialogMode.value === 'view' || dialogMode.value === 'approve'
)
const isBusinessFieldsLocked = computed(
  () => dialogMode.value === 'view' || dialogMode.value === 'approve'
)

const onAdd = () => {
  dialogMode.value = 'create'
  editingItem.value = null
  detailData.value = null
  createDialogOpen.value = true
}

const triggerImportExcel = () => {
  if (importingExcel.value) return
  qualityAcceptanceImportInputRef.value?.click()
}

const handleExportExcel = async () => {
  if (!projectId.value || exportingExcel.value) return
  exportingExcel.value = true
  try {
    const fileContent = await $fetch<Blob>(
      `${apiOrigin}/api/v1/projects/${projectId.value}/quality-acceptance/forms/export-excel`,
      {
        query: {
          approveStatus: exportApproveStatus.value || undefined,
          reviewStatus: selectedReviewStatus.value || undefined,
          search: debouncedSearchQuery.value || undefined
        },
        responseType: 'blob'
      }
    )

    const url = URL.createObjectURL(fileContent)
    const link = document.createElement('a')
    const statusLabel =
      approveStatusOptions.find((option) => option.value === exportApproveStatus.value)
        ?.label || '全部状态'
    link.href = url
    link.download = `质量验收-${statusLabel}.xlsx`
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
    notify('质量验收导出成功', ToastNotificationType.Success)
  } catch (error) {
    const message = getRestErrorMessage(error)
    notify('质量验收导出失败', ToastNotificationType.Danger, message)
  } finally {
    exportingExcel.value = false
  }
}

const IMPORT_ERROR_HINTS: Array<{ keyword: string; hint: string }> = [
  {
    keyword: '模板缺少必要列',
    hint: '表头需包含：验收单名称、编码、检验批编号（或检验批编码）、区域部位、检验批内容。'
  },
  {
    keyword: '缺少必要字段',
    hint: '请按提示补齐该行缺少的字段（检验批编号、区域部位、检验批内容为必填）。'
  },
  {
    keyword: '未匹配到清单项',
    hint: '请确认“编码”或“清单项编码”是当前项目里已有的末级清单项编码。'
  },
  {
    keyword: '验收日期格式不正确',
    hint: '请把验收日期改成 2026-01-01 这类日期格式。'
  },
  {
    keyword: '工程量不是有效数字',
    hint: '工程量请填写纯数字，不要带单位或千分位逗号。'
  },
  {
    keyword: '连写只能包含一个波浪号',
    hint: '关联构件ID 的区间写法只能有一个“~”，例如 CB1-13~16。'
  },
  {
    keyword: '处于查验中或已查验状态',
    hint: '已进入查验流程的单据不能通过导入修改，请先在质量验收列表中处理该单据。'
  },
  {
    keyword: '已被月度验工关联',
    hint: '已被月度验工占用的单据不能通过导入修改，请先在月度验工中解除关联。'
  },
  {
    keyword: 'parse_date_code',
    hint: '文件里的验收日期是 Excel 数字日期，当前服务端无法解析。请把验收日期列改为文本格式（如 2026-01-01）后重试；或联系管理员升级服务端。'
  },
  {
    keyword: '没有可导入的数据',
    hint: '当前工作表只有表头，请先填写数据行（示例行请删除）。'
  },
  {
    keyword: 'Unauthorized',
    hint: '登录状态已失效，请刷新页面重新登录后再导入。'
  },
  {
    keyword: 'Forbidden',
    hint: '当前账号没有该项目的导入权限，请联系管理员。'
  },
  {
    keyword: 'Payload Too Large',
    hint: '文件超过服务器大小限制，请拆分后再导入。'
  },
  {
    keyword: 'Failed to fetch',
    hint: '无法连接服务器，请检查网络或稍后重试。'
  }
]

const formatImportErrorMessage = (error: unknown) => {
  const message = getRestErrorMessage(error)
  const hint = IMPORT_ERROR_HINTS.find(({ keyword }) => message.includes(keyword))?.hint
  return hint ? `${message}\n${hint}` : message
}

const handleImportFileChange = async (event: Event) => {
  if (!projectId.value || importingExcel.value) return
  const input = event.target as HTMLInputElement | null
  const file = input?.files?.[0]
  if (!file) return

  importingExcel.value = true
  try {
    const formData = new FormData()
    formData.append('file', file)

    const response = await $fetch<{
      success: boolean
      createdCount: number
      failedCount: number
      failedRows: string[]
    }>(
      `${apiOrigin}/api/v1/projects/${projectId.value}/quality-acceptance/forms/import-excel`,
      {
        method: 'POST',
        body: formData
      }
    )

    if (!response?.success) {
      throw new Error('导入失败，服务器没有返回成功状态')
    }

    await formsRefetch()

    if (response.success && response.failedCount === 0) {
      notify(
        '质量验收导入成功',
        ToastNotificationType.Success,
        `成功导入 ${response.createdCount} 条`
      )
      return
    }

    const failedRows = response.failedRows || []
    const shownFailedRows = failedRows.slice(0, 5)
    const remainingFailedCount = failedRows.length - shownFailedRows.length
    const failedDetails = shownFailedRows.length
      ? `\n${shownFailedRows.join('\n')}${
          remainingFailedCount > 0
            ? `\n…另有 ${remainingFailedCount} 条失败，请修正后重新导入`
            : ''
        }`
      : ''

    notify(
      '质量验收部分导入失败',
      ToastNotificationType.Danger,
      `成功 ${response.createdCount} 条，失败 ${response.failedCount} 条。${failedDetails}`
    )
  } catch (error) {
    const message = formatImportErrorMessage(error)
    notify('质量验收导入失败', ToastNotificationType.Danger, message)
  } finally {
    importingExcel.value = false
    if (input) input.value = ''
  }
}

const getStatusColor = (item: AcceptanceRow) => {
  if (!item.occupiedMeasurementId) {
    return 'bg-outline-3 text-foreground-3'
  }
  const status = item.approveStatus
  switch (status) {
    case 'START':
    case 'PENDING':
    case 'IN_REVIEW':
      return 'bg-yellow-500 text-white'
    case 'APPROVED':
      return 'bg-green-500 text-white'
    case 'REJECTED':
      return 'bg-warning-lighter text-warning-darker'
    case 'CANCELED':
      return 'bg-warning-lighter text-warning-darker'
    case null:
    case undefined:
    case '':
      return 'bg-warning-lighter text-warning-darker'
    default:
      return 'bg-gray-500 text-white'
  }
}

const getStatusText = (item: AcceptanceRow) => {
  if (!item.occupiedMeasurementId) {
    return '-'
  }
  const status = item.approveStatus
  switch (status) {
    case 'START':
    case 'PENDING':
    case 'IN_REVIEW':
      return '查验中'
    case 'APPROVED':
      return '已查验'
    case 'REJECTED':
      return '未查验'
    case 'CANCELED':
      return '未查验'
    case null:
    case undefined:
    case '':
      return '未查验'
    default:
      return '-'
  }
}

const buildFormRestBody = (payload: QualityAcceptanceCreateInput) => ({
  flowId: payload.flowId || null,
  name: payload.name,
  boqItemId: payload.boqItemId,
  code: payload.code,
  inspectionLotNumber: payload.inspectionLotNumber,
  acceptancePart: payload.acceptancePart,
  acceptanceContent: payload.acceptanceContent,
  actualStartDate: payload.actualStartDate,
  actualFinishDate: payload.actualFinishDate,
  inspector: payload.inspector,
  attachments: payload.attachments,
  processAttachments: payload.processAttachments,
  workVolume: payload.workVolume,
  unit: payload.unit,
  BIM: payload.BIM,
  timeZone: payload.timeZone,
  approveStatus: payload.approveStatus
})

const handleSaveDraft = async (payload: QualityAcceptanceCreateInput) => {
  if (
    !projectId.value ||
    createFormLoading.value ||
    updateFormLoading.value ||
    updateFormAttachmentsLoading.value
  )
    return

  if (editingItem.value) {
    if (isBusinessFieldsLocked.value) {
      updateFormAttachmentsLoading.value = true
      try {
        await $fetch(
          `${apiOrigin}/api/v1/projects/${
            projectId.value
          }/quality-acceptance/forms/${encodeURIComponent(
            editingItem.value.id
          )}/attachments`,
          {
            method: 'PUT',
            body: {
              attachments: payload.attachments,
              processAttachments: payload.processAttachments
            }
          }
        )
        notify('附件保存成功', ToastNotificationType.Success)
        createDialogOpen.value = false
        await formsRefetch()
      } catch (error) {
        notify('附件保存失败', ToastNotificationType.Danger, getRestErrorMessage(error))
      } finally {
        updateFormAttachmentsLoading.value = false
      }
      return
    }

    updateFormLoading.value = true
    try {
      await $fetch(
        `${apiOrigin}/api/v1/projects/${
          projectId.value
        }/quality-acceptance/forms/${encodeURIComponent(editingItem.value.id)}`,
        {
          method: 'PUT',
          body: buildFormRestBody(payload)
        }
      )
      notify('保存成功', ToastNotificationType.Success)
      createDialogOpen.value = false
      await formsRefetch()
    } catch (error) {
      notify('保存失败', ToastNotificationType.Danger, getRestErrorMessage(error))
    } finally {
      updateFormLoading.value = false
    }
    return
  }

  createFormLoading.value = true
  try {
    await $fetch(
      `${apiOrigin}/api/v1/projects/${projectId.value}/quality-acceptance/forms`,
      {
        method: 'POST',
        body: {
          ...buildFormRestBody(payload),
          submit: false
        }
      }
    )
    notify('草稿保存成功', ToastNotificationType.Success)
    createDialogOpen.value = false
    await formsRefetch()
    if (currentPage.value !== 1) {
      currentPage.value = 1
    }
  } catch (error) {
    notify('保存失败', ToastNotificationType.Danger, getRestErrorMessage(error))
  } finally {
    createFormLoading.value = false
  }
}

const handleSaveAndSubmit = async (payload: QualityAcceptanceCreateInput) => {
  if (
    !projectId.value ||
    submittingFormLoading.value ||
    createFormLoading.value ||
    updateFormLoading.value
  )
    return

  submittingFormLoading.value = true
  try {
    if (editingItem.value) {
      await $fetch(
        `${apiOrigin}/api/v1/projects/${
          projectId.value
        }/quality-acceptance/forms/${encodeURIComponent(editingItem.value.id)}`,
        {
          method: 'PUT',
          body: buildFormRestBody(payload)
        }
      )
      await $fetch(
        `${apiOrigin}/api/v1/projects/${
          projectId.value
        }/quality-acceptance/forms/${encodeURIComponent(editingItem.value.id)}/submit`,
        {
          method: 'POST',
          body: {
            comment: payload.comment || undefined
          }
        }
      )
    } else {
      const createdRes = await $fetch<any>(
        `${apiOrigin}/api/v1/projects/${projectId.value}/quality-acceptance/forms`,
        {
          method: 'POST',
          body: {
            ...buildFormRestBody(payload),
            submit: true,
            comment: payload.comment || undefined
          }
        }
      )
      const created = normalizeFormDetailPayload(createdRes)
      if (
        created.id &&
        created.reviewStatus !== 'PENDING' &&
        created.reviewStatus !== 'APPROVED'
      ) {
        try {
          await $fetch(
            `${apiOrigin}/api/v1/projects/${
              projectId.value
            }/quality-acceptance/forms/${encodeURIComponent(created.id)}/submit`,
            {
              method: 'POST',
              body: {
                comment: payload.comment || undefined
              }
            }
          )
        } catch (submitErr) {
          // 表单已创建为草稿但送审失败，切到编辑态并刷新列表，避免重试时重复创建
          detailData.value = created
          editingItem.value = toAcceptanceRow(created)
          dialogMode.value = 'edit'
          void formsRefetch()
          throw submitErr
        }
      }
    }

    notify('提交审核成功', ToastNotificationType.Success)
    createDialogOpen.value = false
    await formsRefetch()
    if (currentPage.value !== 1) {
      currentPage.value = 1
    }
  } catch (error) {
    notify('提交审核失败', ToastNotificationType.Danger, getRestErrorMessage(error))
  } finally {
    submittingFormLoading.value = false
  }
}

const handleApproveFromDialog = async (payload: { comment: string }) => {
  const target = detailData.value || editingItem.value
  if (!projectId.value || !target || approvingFormLoading.value) return

  approvingFormLoading.value = true
  try {
    await $fetch(
      `${apiOrigin}/api/v1/projects/${
        projectId.value
      }/quality-acceptance/forms/${encodeURIComponent(target.id)}/approve`,
      {
        method: 'POST',
        body: {
          comment: payload.comment || undefined
        }
      }
    )
    notify('审批通过成功', ToastNotificationType.Success)
    createDialogOpen.value = false
    await formsRefetch()
  } catch (error) {
    notify('审批通过失败', ToastNotificationType.Danger, getRestErrorMessage(error))
  } finally {
    approvingFormLoading.value = false
  }
}

const handleReturnFromDialog = async (payload: { comment: string }) => {
  const target = detailData.value || editingItem.value
  if (!projectId.value || !target || returningFormLoading.value) return

  returningFormLoading.value = true
  try {
    await $fetch(
      `${apiOrigin}/api/v1/projects/${
        projectId.value
      }/quality-acceptance/forms/${encodeURIComponent(target.id)}/return`,
      {
        method: 'POST',
        body: {
          comment: payload.comment
        }
      }
    )
    notify('已回退修改', ToastNotificationType.Success)
    createDialogOpen.value = false
    await formsRefetch()
  } catch (error) {
    notify('回退失败', ToastNotificationType.Danger, getRestErrorMessage(error))
  } finally {
    returningFormLoading.value = false
  }
}

const formatWorkVolume = (value: number) => {
  if (Number.isInteger(value)) return `${value}`
  return value.toFixed(2)
}

const getAssociationStatusColor = (status: string) => {
  if (status === '已关联') return 'bg-success-lighter text-success'
  if (status === '未关联') return 'bg-foundation-3 text-foreground-2'
  return 'bg-foundation text-foreground-2'
}

const formatDate = (date: number) => {
  return dayjs(date).format('YYYY-MM-DD')
}

watch(attachmentsDialogOpen, (isOpen) => {
  if (isOpen) return
  attachmentsDialogLoading.value = false
  attachmentsDialogError.value = null
  previewAttachmentError.value = null
  previewAttachmentList.value = []
  selectedPreviewAttachment.value = null
  clearSelectedPreviewAttachmentObjectUrl()
})

watch(associatedModelDrawerOpen, (isOpen) => {
  if (isOpen) return
  selectedAssociationItem.value = null
})
</script>

<style scoped>
.quality-acceptance-table :deep(.grid-cols-12) {
  grid-template-columns: repeat(15, minmax(0, 1fr));
  min-width: 1380px;
}

/* stylelint-disable-next-line selector-class-pattern */
.quality-acceptance-table :deep(.min-w-\[750px\]) {
  min-width: 1380px;
}
</style>
