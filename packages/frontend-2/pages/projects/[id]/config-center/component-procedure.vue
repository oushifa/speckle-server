<template>
  <div>
    <Portal to="current-page">
      <NuxtLink :to="`/projects/${projectId}/config-center/component-procedure`">
        配置中心
      </NuxtLink>
      <span>/ 构件-工序配置</span>
    </Portal>

    <div class="flex flex-col gap-4 h-full mt-6">
      <!-- 页头与导入/模板操作 -->
      <div
        class="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3"
      >
        <div>
          <h1 class="text-heading-lg text-foreground">构件-工序配置</h1>
          <p class="text-body-xs text-foreground-2 mt-0.5">
            共 {{ totalAll }} 条配置 · {{ componentTypes.length }} 个构件类型
          </p>
        </div>

        <div class="flex items-center gap-2">
          <FormButton
            color="outline"
            :icon-left="ArrowDownTrayIcon"
            :disabled="isDownloadingTemplate"
            @click="handleDownloadTemplate"
          >
            {{ isDownloadingTemplate ? '下载中...' : '下载模板' }}
          </FormButton>
          <FormButton
            color="outline"
            :icon-left="ArrowUpTrayIcon"
            :disabled="isImporting"
            @click="triggerExcelImport"
          >
            {{ isImporting ? '导入中...' : '导入 Excel' }}
          </FormButton>
          <input
            ref="excelInputRef"
            type="file"
            class="hidden"
            accept=".xlsx,.xls"
            aria-label="导入构件-工序Excel文件"
            @change="handleExcelFileChange"
          />
        </div>
      </div>

      <!-- 顶部新增卡片 -->
      <div class="bg-foundation rounded-lg border border-outline-3 p-4">
        <div class="text-sm font-semibold text-foreground mb-3">新增配置</div>
        <div class="flex flex-wrap items-end gap-3">
          <label class="block">
            <span class="block text-xs text-foreground-2 mb-1">
              构件类型
              <span class="text-danger">*</span>
            </span>
            <input
              v-model="draftType"
              type="text"
              placeholder="如 柱 / 梁 / 桩基"
              class="h-9 w-48 rounded border border-outline-3 bg-foundation px-3 text-sm text-foreground placeholder:text-foreground-2/60 focus:border-primary focus:outline-none"
              @keydown.enter.prevent="handleAdd"
            />
          </label>

          <label class="block">
            <span class="block text-xs text-foreground-2 mb-1">
              工序名称
              <span class="text-danger">*</span>
            </span>
            <input
              v-model="draftProcedure"
              type="text"
              placeholder="如 钢筋绑扎"
              class="h-9 w-56 rounded border border-outline-3 bg-foundation px-3 text-sm text-foreground placeholder:text-foreground-2/60 focus:border-primary focus:outline-none"
              @keydown.enter.prevent="handleAdd"
            />
          </label>

          <FormButton
            color="primary"
            :icon-left="PlusIcon"
            :disabled="isCreating"
            @click="handleAdd"
          >
            {{ isCreating ? '添加中...' : '添加' }}
          </FormButton>
        </div>
      </div>

      <!-- Excel 导入结果摘要 -->
      <div
        v-if="importSummary"
        class="bg-foundation rounded-lg border border-outline-3 p-4 text-sm"
      >
        <div class="flex items-start justify-between gap-3">
          <div>
            <div class="font-medium text-foreground">
              Excel 导入完成：共解析 {{ importSummary.totalCount }} 行，新增
              <span class="text-success-darker font-semibold">
                {{ importSummary.createdCount }}
              </span>
              条，跳过重复
              <span class="text-warning-darker font-semibold">
                {{ importSummary.skippedCount }}
              </span>
              条，失败
              <span class="text-danger font-semibold">
                {{ importSummary.failedCount }}
              </span>
              条
            </div>
            <div
              v-if="importSummary.skippedRows.length || importSummary.failedRows.length"
              class="mt-2 max-h-36 overflow-auto space-y-1 text-xs text-foreground-2 bg-foundation-page/60 rounded border border-outline-2 p-2.5"
            >
              <div
                v-for="(msg, idx) in importSummary.failedRows"
                :key="'f-' + idx"
                class="text-danger"
              >
                {{ msg }}
              </div>
              <div
                v-for="(msg, idx) in importSummary.skippedRows"
                :key="'s-' + idx"
                class="text-foreground-2"
              >
                {{ msg }}
              </div>
            </div>
          </div>
          <button
            type="button"
            class="p-1 rounded text-foreground-2 hover:text-foreground hover:bg-highlight-1"
            title="关闭提示"
            @click="importSummary = null"
          >
            <XMarkIcon class="w-4 h-4" />
          </button>
        </div>
      </div>

      <!-- 配置列表卡片 -->
      <div
        class="bg-foundation rounded-lg border border-outline-3 flex flex-col flex-grow overflow-hidden"
      >
        <div class="p-4 flex items-center gap-3 flex-wrap border-b border-outline-3">
          <div class="flex items-center gap-2">
            <h2 class="text-sm font-semibold text-foreground">配置列表</h2>
            <span class="text-xs text-foreground-2">
              显示 {{ totalCount }} / {{ totalAll }} 条
            </span>
          </div>

          <div class="ml-auto flex flex-wrap items-center gap-2">
            <!-- 可输入搜索的构件类型筛选下拉 -->
            <div ref="typeFilterBoxRef" class="relative">
              <MagnifyingGlassIcon
                class="w-4 h-4 text-foreground-2 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
              />
              <input
                :value="typeFilterOpen ? typeFilterQuery : selectedType"
                type="text"
                aria-label="搜索构件类型"
                placeholder="搜索构件类型"
                title="输入关键字搜索构件类型；不选则显示全部"
                class="h-8 w-48 rounded border border-outline-3 bg-foundation pl-8 pr-7 text-sm text-foreground placeholder:text-foreground-2/60 focus:border-primary focus:outline-none"
                @focus="openTypeFilter"
                @input="onTypeFilterInput"
                @keydown="onTypeFilterKeydown"
              />
              <button
                v-if="selectedType && !typeFilterOpen"
                type="button"
                title="清除筛选"
                class="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 rounded text-foreground-2 hover:text-foreground hover:bg-highlight-1"
                @click="selectComponentTypeFilter('')"
              >
                <XMarkIcon class="w-3.5 h-3.5" />
              </button>
              <div
                v-if="typeFilterOpen"
                class="absolute right-0 z-30 mt-1 w-56 max-h-64 overflow-auto bg-foundation border border-outline-3 rounded-md shadow-lg"
              >
                <button
                  type="button"
                  class="w-full text-left px-3 py-1.5 text-sm text-foreground-2 hover:bg-highlight-1"
                  @click="selectComponentTypeFilter('')"
                >
                  全部构件类型
                </button>
                <div
                  v-if="matchedTypeOptions.length === 0"
                  class="px-3 py-2 text-xs text-foreground-2"
                >
                  没有匹配的构件类型
                </div>
                <button
                  v-for="type in matchedTypeOptions"
                  v-else
                  :key="type"
                  type="button"
                  :class="[
                    'w-full text-left px-3 py-1.5 text-sm hover:bg-primary/10',
                    type === selectedType
                      ? 'text-primary font-medium'
                      : 'text-foreground'
                  ]"
                  @click="selectComponentTypeFilter(type)"
                >
                  {{ type }}
                </button>
              </div>
            </div>

            <!-- 关键字搜索 -->
            <div class="relative">
              <MagnifyingGlassIcon
                class="w-4 h-4 text-foreground-2 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
              />
              <input
                v-model="searchInput"
                type="text"
                aria-label="搜索构件类型或工序名称"
                placeholder="搜索构件类型 / 工序"
                class="h-8 w-52 rounded border border-outline-3 bg-foundation pl-8 pr-3 text-sm text-foreground placeholder:text-foreground-2/60 focus:border-primary focus:outline-none"
                @keydown.enter.prevent="handleSearch"
              />
            </div>

            <FormButton size="sm" color="primary" @click="handleSearch">
              搜索
            </FormButton>
            <FormButton size="sm" color="outline" @click="handleReset">重置</FormButton>
          </div>
        </div>

        <div v-if="loading" class="py-12 text-center text-sm text-foreground-2">
          正在加载构件-工序配置...
        </div>

        <div
          v-else-if="items.length === 0"
          class="py-14 text-center text-sm text-foreground-2"
        >
          暂无匹配的构件-工序配置，请新增、导入 Excel 或调整筛选条件
        </div>

        <div v-else class="overflow-x-auto flex-grow">
          <table class="w-full text-left border-collapse">
            <thead>
              <tr
                class="border-b border-outline-3 bg-foundation-page/60 text-foreground-2 text-sm font-medium"
              >
                <th class="py-2.5 px-4 w-16">序号</th>
                <th class="py-2.5 px-4 w-56">构件类型</th>
                <th class="py-2.5 px-4">工序名称</th>
                <th class="py-2.5 px-4 w-32">添加人</th>
                <th class="py-2.5 px-4 w-44">添加时间</th>
                <th class="py-2.5 px-4 text-center w-32">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="(item, index) in items"
                :key="item.id"
                :class="[
                  'border-b border-outline-2 transition-colors',
                  editingRowId === item.id
                    ? 'bg-primary/5'
                    : 'hover:bg-foundation-page/40'
                ]"
              >
                <td class="py-2.5 px-4 text-sm text-foreground-2 tabular-nums">
                  {{ (currentPage - 1) * pageSize + index + 1 }}
                </td>

                <!-- 构件类型（支持直接在当前列原地编辑） -->
                <td class="py-2 px-4 text-sm text-foreground">
                  <input
                    v-if="editingRowId === item.id"
                    ref="inlineTypeInputRef"
                    v-model="inlineType"
                    type="text"
                    aria-label="构件类型"
                    placeholder="请输入构件类型"
                    class="h-8 w-full rounded border border-primary bg-foundation px-2.5 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                    @keydown.enter.prevent="saveInlineEdit(item)"
                    @keydown.escape.prevent="cancelInlineEdit"
                  />
                  <button
                    v-else
                    type="button"
                    class="block w-full text-left cursor-text py-0.5"
                    title="点击或双击编辑"
                    @dblclick="startInlineEdit(item)"
                  >
                    {{ item.componentType }}
                  </button>
                </td>

                <!-- 工序名称（支持直接在当前列原地编辑） -->
                <td class="py-2 px-4 text-sm text-foreground">
                  <input
                    v-if="editingRowId === item.id"
                    v-model="inlineProcedure"
                    type="text"
                    aria-label="工序名称"
                    placeholder="请输入工序名称"
                    class="h-8 w-full rounded border border-primary bg-foundation px-2.5 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                    @keydown.enter.prevent="saveInlineEdit(item)"
                    @keydown.escape.prevent="cancelInlineEdit"
                  />
                  <button
                    v-else
                    type="button"
                    class="block w-full text-left cursor-text py-0.5"
                    title="点击或双击编辑"
                    @dblclick="startInlineEdit(item)"
                  >
                    {{ item.procedureName }}
                  </button>
                </td>

                <td class="py-2.5 px-4 text-sm text-foreground-2">
                  {{ item.createdBy || '-' }}
                </td>
                <td class="py-2.5 px-4 text-sm text-foreground-2 tabular-nums">
                  {{ formatDateTime(item.createdAt) }}
                </td>

                <td class="py-2 px-4">
                  <div
                    v-if="editingRowId === item.id"
                    class="flex items-center justify-center gap-1"
                  >
                    <button
                      type="button"
                      title="保存"
                      :disabled="isSavingEdit"
                      class="p-1.5 rounded text-success-darker hover:bg-success/10 transition-colors disabled:opacity-50"
                      @click="saveInlineEdit(item)"
                    >
                      <CheckIcon class="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      title="取消"
                      :disabled="isSavingEdit"
                      class="p-1.5 rounded text-foreground-2 hover:bg-highlight-1 transition-colors disabled:opacity-50"
                      @click="cancelInlineEdit"
                    >
                      <XMarkIcon class="w-4 h-4" />
                    </button>
                  </div>
                  <div v-else class="flex items-center justify-center gap-1">
                    <button
                      type="button"
                      title="编辑"
                      class="p-1.5 rounded text-primary hover:bg-primary/10 transition-colors"
                      @click="startInlineEdit(item)"
                    >
                      <PencilSquareIcon class="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      title="删除"
                      class="p-1.5 rounded text-danger hover:bg-danger/10 transition-colors"
                      @click="promptDelete(item)"
                    >
                      <TrashIcon class="w-4 h-4" />
                    </button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <CommonPagination
          v-if="totalCount > 0"
          :page="currentPage"
          :page-size="pageSize"
          :total="totalCount"
          @update:page="onPageChange"
          @update:page-size="onPageSizeChange"
        />
      </div>
    </div>

    <CommonConfirmDialog
      v-model:open="deleteDialogOpen"
      title="确认删除"
      :text="deleteDialogText"
      confirm-text="删除"
      :loading="isDeleting"
      @confirm="executeDelete"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { Portal } from 'portal-vue'
import dayjs from 'dayjs'
import {
  ArrowDownTrayIcon,
  ArrowUpTrayIcon,
  CheckIcon,
  MagnifyingGlassIcon,
  PencilSquareIcon,
  PlusIcon,
  TrashIcon,
  XMarkIcon
} from '@heroicons/vue/24/outline'
import { FormButton } from '@speckle/ui-components'
import { ToastNotificationType, useGlobalToast } from '~/lib/common/composables/toast'
import {
  createComponentProcedure,
  deleteComponentProcedure,
  downloadComponentProcedureTemplate,
  importComponentProceduresExcel,
  listComponentProcedures,
  updateComponentProcedure,
  type ComponentProcedureImportResult,
  type ComponentProcedureItem
} from '~/lib/projects/api/component-procedure'

definePageMeta({
  middleware: ['admin']
})

const route = useRoute()
const { apiOrigin } = useRuntimeConfig().public
const { triggerNotification } = useGlobalToast()

const projectId = computed(() => route.params.id as string)

// 列表与筛选状态
const items = ref<ComponentProcedureItem[]>([])
const componentTypes = ref<string[]>([])
const totalCount = ref(0)
const totalAll = ref(0)
const currentPage = ref(1)
const pageSize = ref(20)
const loading = ref(false)

const selectedType = ref('')
const searchInput = ref('')
const appliedSearch = ref('')

// 可输入搜索的构件类型下拉筛选
const typeFilterOpen = ref(false)
const typeFilterQuery = ref('')
const typeFilterBoxRef = ref<HTMLElement | null>(null)

const matchedTypeOptions = computed(() => {
  const kw = typeFilterQuery.value.trim()
  if (!kw) return componentTypes.value
  return componentTypes.value.filter((t) => t.includes(kw))
})

const openTypeFilter = () => {
  typeFilterOpen.value = true
  typeFilterQuery.value = ''
}

const onTypeFilterInput = (e: Event) => {
  typeFilterOpen.value = true
  typeFilterQuery.value = (e.target as HTMLInputElement).value
}

const selectComponentTypeFilter = (type: string) => {
  selectedType.value = type
  typeFilterOpen.value = false
  typeFilterQuery.value = ''
  currentPage.value = 1
  void fetchItems()
}

const onTypeFilterKeydown = (e: KeyboardEvent) => {
  if (e.key === 'Escape') {
    typeFilterOpen.value = false
    typeFilterQuery.value = ''
  } else if (e.key === 'Enter' && typeFilterOpen.value) {
    e.preventDefault()
    if (matchedTypeOptions.value.length > 0) {
      selectComponentTypeFilter(matchedTypeOptions.value[0])
    }
  }
}

const handleDocumentMousedown = (event: MouseEvent) => {
  if (
    typeFilterOpen.value &&
    typeFilterBoxRef.value &&
    !typeFilterBoxRef.value.contains(event.target as Node)
  ) {
    typeFilterOpen.value = false
  }
}

// 顶部新增
const draftType = ref('')
const draftProcedure = ref('')
const isCreating = ref(false)

// 行内编辑
const editingRowId = ref<string | null>(null)
const inlineType = ref('')
const inlineProcedure = ref('')
const isSavingEdit = ref(false)
const inlineTypeInputRef = ref<HTMLInputElement[] | HTMLInputElement | null>(null)

// Excel 导入与模板下载
const excelInputRef = ref<HTMLInputElement | null>(null)
const isDownloadingTemplate = ref(false)
const isImporting = ref(false)
const importSummary = ref<ComponentProcedureImportResult | null>(null)

// 删除确认
const deleteDialogOpen = ref(false)
const itemToDelete = ref<ComponentProcedureItem | null>(null)
const isDeleting = ref(false)
const deleteDialogText = computed(() => {
  if (!itemToDelete.value) return ''
  return `确定删除「${itemToDelete.value.componentType} / ${itemToDelete.value.procedureName}」这条配置吗？`
})

const normalizeInput = (value: string) => value.trim().replace(/\s+/g, ' ')

const formatDateTime = (value: string) => {
  if (!value) return '-'
  const d = dayjs(value)
  return d.isValid() ? d.format('YYYY-MM-DD HH:mm') : value
}

const fetchItems = async () => {
  loading.value = true
  try {
    const res = await listComponentProcedures({
      projectId: projectId.value,
      apiOrigin,
      componentType: selectedType.value,
      search: appliedSearch.value,
      page: currentPage.value,
      limit: pageSize.value
    })
    items.value = res.data || []
    totalCount.value = res.meta?.total ?? 0
    totalAll.value = res.meta?.totalAll ?? 0
    componentTypes.value = res.meta?.componentTypes ?? []
  } catch (err) {
    triggerNotification({
      type: ToastNotificationType.Danger,
      title: '加载失败',
      description: err instanceof Error ? err.message : '网络请求错误'
    })
  } finally {
    loading.value = false
  }
}

const handleSearch = () => {
  appliedSearch.value = searchInput.value
  currentPage.value = 1
  void fetchItems()
}

const handleReset = () => {
  selectedType.value = ''
  searchInput.value = ''
  appliedSearch.value = ''
  currentPage.value = 1
  void fetchItems()
}

const onPageChange = (page: number) => {
  cancelInlineEdit()
  currentPage.value = page
  void fetchItems()
}

const onPageSizeChange = (size: number) => {
  cancelInlineEdit()
  pageSize.value = size
  currentPage.value = 1
  void fetchItems()
}

const handleAdd = async () => {
  const componentType = normalizeInput(draftType.value)
  const procedureName = normalizeInput(draftProcedure.value)

  if (!componentType) {
    triggerNotification({
      type: ToastNotificationType.Warning,
      title: '校验提示',
      description: '构件类型不能为空'
    })
    return
  }
  if (!procedureName) {
    triggerNotification({
      type: ToastNotificationType.Warning,
      title: '校验提示',
      description: '工序名称不能为空'
    })
    return
  }

  isCreating.value = true
  try {
    await createComponentProcedure({
      projectId: projectId.value,
      apiOrigin,
      componentType,
      procedureName
    })
    draftType.value = ''
    draftProcedure.value = ''
    currentPage.value = 1
    triggerNotification({
      type: ToastNotificationType.Success,
      title: '添加成功',
      description: `已添加：${componentType} / ${procedureName}`
    })
    await fetchItems()
  } catch (err) {
    triggerNotification({
      type: ToastNotificationType.Danger,
      title: '添加失败',
      description: err instanceof Error ? err.message : '保存失败'
    })
  } finally {
    isCreating.value = false
  }
}

const startInlineEdit = async (item: ComponentProcedureItem) => {
  editingRowId.value = item.id
  inlineType.value = item.componentType
  inlineProcedure.value = item.procedureName
  await nextTick()
  const el = Array.isArray(inlineTypeInputRef.value)
    ? inlineTypeInputRef.value[0]
    : inlineTypeInputRef.value
  el?.focus()
}

const cancelInlineEdit = () => {
  editingRowId.value = null
  inlineType.value = ''
  inlineProcedure.value = ''
}

const saveInlineEdit = async (item: ComponentProcedureItem) => {
  if (isSavingEdit.value) return
  const componentType = normalizeInput(inlineType.value)
  const procedureName = normalizeInput(inlineProcedure.value)

  if (!componentType) {
    triggerNotification({
      type: ToastNotificationType.Warning,
      title: '校验提示',
      description: '构件类型不能为空'
    })
    return
  }
  if (!procedureName) {
    triggerNotification({
      type: ToastNotificationType.Warning,
      title: '校验提示',
      description: '工序名称不能为空'
    })
    return
  }

  // 未改动时直接退出行内编辑态
  if (componentType === item.componentType && procedureName === item.procedureName) {
    cancelInlineEdit()
    return
  }

  isSavingEdit.value = true
  try {
    await updateComponentProcedure({
      projectId: projectId.value,
      apiOrigin,
      id: item.id,
      componentType,
      procedureName
    })
    cancelInlineEdit()
    triggerNotification({
      type: ToastNotificationType.Success,
      title: '保存成功',
      description: `已更新：${componentType} / ${procedureName}`
    })
    await fetchItems()
  } catch (err) {
    triggerNotification({
      type: ToastNotificationType.Danger,
      title: '保存失败',
      description: err instanceof Error ? err.message : '更新失败'
    })
  } finally {
    isSavingEdit.value = false
  }
}

const promptDelete = (item: ComponentProcedureItem) => {
  itemToDelete.value = item
  deleteDialogOpen.value = true
}

const executeDelete = async () => {
  if (!itemToDelete.value) return
  const target = itemToDelete.value
  isDeleting.value = true
  try {
    await deleteComponentProcedure({
      projectId: projectId.value,
      apiOrigin,
      id: target.id
    })
    if (editingRowId.value === target.id) {
      cancelInlineEdit()
    }
    triggerNotification({
      type: ToastNotificationType.Success,
      title: '删除成功',
      description: `已删除：${target.componentType} / ${target.procedureName}`
    })
    if (items.value.length === 1 && currentPage.value > 1) {
      currentPage.value--
    }
    await fetchItems()
  } catch (err) {
    triggerNotification({
      type: ToastNotificationType.Danger,
      title: '删除失败',
      description: err instanceof Error ? err.message : '请重试'
    })
  } finally {
    isDeleting.value = false
    itemToDelete.value = null
  }
}

const handleDownloadTemplate = async () => {
  isDownloadingTemplate.value = true
  try {
    await downloadComponentProcedureTemplate({
      projectId: projectId.value,
      apiOrigin
    })
  } catch (err) {
    triggerNotification({
      type: ToastNotificationType.Danger,
      title: '下载模板失败',
      description: err instanceof Error ? err.message : '请重试'
    })
  } finally {
    isDownloadingTemplate.value = false
  }
}

const triggerExcelImport = () => {
  excelInputRef.value?.click()
}

const handleExcelFileChange = async (event: Event) => {
  const target = event.target as HTMLInputElement
  const file = target.files?.[0]
  target.value = ''
  if (!file) return

  isImporting.value = true
  try {
    const result = await importComponentProceduresExcel({
      projectId: projectId.value,
      apiOrigin,
      file
    })
    importSummary.value = result
    currentPage.value = 1

    const hasWarnings = result.failedCount > 0 || result.skippedCount > 0
    triggerNotification({
      type:
        result.createdCount > 0 && !hasWarnings
          ? ToastNotificationType.Success
          : result.failedCount > 0 && result.createdCount === 0
          ? ToastNotificationType.Danger
          : ToastNotificationType.Info,
      title: 'Excel 导入完成',
      description: `共 ${result.totalCount} 行：新增 ${result.createdCount} 条，跳过重复 ${result.skippedCount} 条，失败 ${result.failedCount} 条`
    })
    await fetchItems()
  } catch (err) {
    triggerNotification({
      type: ToastNotificationType.Danger,
      title: '导入失败',
      description: err instanceof Error ? err.message : '请检查文件格式'
    })
  } finally {
    isImporting.value = false
  }
}

onMounted(() => {
  document.addEventListener('mousedown', handleDocumentMousedown)
  void fetchItems()
})

onBeforeUnmount(() => {
  document.removeEventListener('mousedown', handleDocumentMousedown)
})
</script>
