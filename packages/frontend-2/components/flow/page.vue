<template>
  <div class="space-y-6">
    <div class="flex flex-wrap gap-2">
      <LazyLayoutTabsHorizontal
        :items="headerTags"
        :active-item="activeTagItem"
        @update:active-item="onTagChange"
      />
    </div>

    <div class="border border-outline-3 rounded-xl p-4">
      <TodoPage
        v-if="currentTag === 'pending'"
        ref="todoPageRef"
        @open-instance="openInstanceDrawer"
      />
      <InitiatedPage
        v-else-if="currentTag === 'initiated'"
        ref="initiatedPageRef"
        @open-instance="openInstanceDrawer"
      />
      <HandledPage
        v-else-if="currentTag === 'handled'"
        ref="handledPageRef"
        @open-instance="openInstanceDrawer"
      />
      <NotificationPage
        v-else-if="currentTag === 'notification'"
        ref="notificationPageRef"
        @unread-count-change="onUnreadCountChange"
      />
      <AllFlowsPage v-else ref="allPageRef" @open-instance="openInstanceDrawer" />
    </div>

    <LayoutDrawer
      v-model:open="drawerOpen"
      placement="right"
      :width="'95%'"
      body-classes="p-4"
    >
      <template #title>
        {{ selectedInstance?.definition?.name || '未命名流程' }}
        <span
          v-if="selectedInstance?.resourceType === 'MODEL'"
          class="text-sm text-primary"
        >
          | {{ selectedInstance.project?.name }} - {{ selectedInstance.model?.name }}
        </span>
      </template>
      <template #extra>
        <div class="flex items-center gap-3">
          <span class="text-body-xs text-foreground-2">
            #{{ selectedInstance?.id }}
          </span>
          <NuxtLink
            v-if="selectedInstance"
            :to="`/flow/detail/${selectedInstance.id}`"
            class="text-body-xs text-primary"
          >
            前往处理页
          </NuxtLink>
        </div>
      </template>

      <div v-if="selectedInstance" class="flex gap-4 h-full">
        <div class="flex-grow border border-outline-3 rounded-lg p-4 min-h-[520px]">
          <div class="text-body-xs text-foreground-2 size-full relative">
            <div
              v-if="selectedInstance.resourceType === 'MODEL'"
              class="size-full flex flex-col"
            >
              <div class="flex-grow relative">
                <CommonModelPropsViewer
                  :project-id="selectedInstance.projectId"
                  :model-ids="modelViewerResources"
                ></CommonModelPropsViewer>
              </div>
            </div>
            <FlowMonthMeasure
              v-else-if="selectedInstance.definition?.templateId === 'm_measure'"
              :instance="selectedInstance"
            />
          </div>
        </div>

        <div class="xl:col-span-1 flex flex-col">
          <div class="flex-grow border border-outline-3 rounded-lg">
            <div class="p-3">
              <LazyLayoutTabsHorizontal
                :items="layoutTabs"
                :active-item="activeDetailTabItem"
                @update:active-item="onDetailTabChange"
              />
            </div>

            <div class="p-3 space-y-3">
              <div v-if="detailTab === 'logs'" class="space-y-2">
                <div
                  v-if="!selectedInstance.actions.length"
                  class="text-body-sm text-foreground-2 border border-outline-3 rounded-lg p-3"
                >
                  暂无流程日志
                </div>
                <div
                  v-for="action in selectedInstance.actions"
                  :key="action.id"
                  class="border border-outline-3 rounded-lg p-3 text-body-xs text-foreground-2"
                >
                  {{ formatActionLabel(action.action) }} ·
                  {{ action.actor?.name || action.actorId }} ·
                  {{ formatDate(action.createdAt) }}
                  <span v-if="action.comment && action.action !== 'APPROVED'">
                    · {{ action.comment }}
                  </span>
                </div>
              </div>

              <div v-else class="space-y-3">
                <div class="flex flex-wrap gap-2 text-body-xs">
                  <span class="px-2 py-1 rounded-full bg-success/10 text-success">
                    已完成
                  </span>
                  <span class="px-2 py-1 rounded-full bg-primary/10 text-primary">
                    当前步骤
                  </span>
                  <span
                    class="px-2 py-1 rounded-full bg-foundation-2 text-foreground-2"
                  >
                    未开始
                  </span>
                  <span class="px-2 py-1 rounded-full bg-danger/10 text-danger">
                    已拒绝/已取消
                  </span>
                </div>
                <div
                  v-for="step in selectedInstance.steps"
                  :key="step.id"
                  class="border rounded-lg p-3"
                  :class="getStepCardClass(step.status)"
                >
                  <div class="flex items-center justify-between gap-3">
                    <div class="text-body-sm font-medium">
                      Step {{ step.stepIndex }} · {{ step.name }}
                    </div>
                    <span
                      class="text-body-xs px-2 py-0.5 rounded-full"
                      :class="getStepTagClass(step.status)"
                    >
                      {{ formatStepStatusLabel(step.status) }}
                    </span>
                  </div>
                  <div class="text-body-xs text-foreground-2 mt-1">
                    审核：{{ step.approvedByIds.length }}/{{ step.requiredApprovals }}
                  </div>
                  <div class="text-body-xs text-foreground-2 mt-1">
                    审核人：{{
                      step.approvers?.length
                        ? step.approvers.map((e) => e?.name).join('、')
                        : '任意审批人'
                    }}
                  </div>
                  <div class="text-body-xs text-foreground-2 mt-1">
                    开始：{{ formatDate(step.startedAt) }} · 截止：{{
                      formatDate(step.dueAt)
                    }}
                    · 完成：{{ formatDate(step.completedAt) }}
                  </div>
                </div>
              </div>
            </div>
          </div>
          <div v-if="isTodoUser" class="pt-1">
            <FormTextArea
              v-model="reviewComment"
              name="review-comment"
              label="审核意见"
              placeholder="请输入审核意见（选填）"
              :rows="4"
              bordered
            />
          </div>
        </div>
      </div>

      <template #footer>
        <FlowOpButtons
          :instance="selectedInstance"
          :user-id="userId"
          :loading="mutating"
          @action="openReviewDialogFromOp"
        />
      </template>
    </LayoutDrawer>
  </div>
</template>

<script setup lang="ts">
import { graphql } from '~~/lib/common/generated/gql'
import { useApolloClient } from '@vue/apollo-composable'
import { ToastNotificationType, useGlobalToast } from '~~/lib/common/composables/toast'
import { useActiveUser } from '~~/lib/auth/composables/activeUser'
import { useAuthCookie } from '~~/lib/auth/composables/auth'
import FlowOpButtons from './FlowOpButtons.vue'
import TodoPage from './TodoPage.vue'
import InitiatedPage from './InitiatedPage.vue'
import HandledPage from './HandledPage.vue'
import NotificationPage from './NotificationPage.vue'
import AllFlowsPage from './AllFlowsPage.vue'
import type { FlowListItem } from './flowInstances'

const approveFlowMutation = graphql(`
  mutation FlowApprove($input: ApproveApprovalFlowInput!) {
    approvalMutations {
      approve(input: $input) {
        id
        status
      }
    }
  }
`)

const rejectFlowMutation = graphql(`
  mutation FlowReject($input: RejectApprovalFlowInput!) {
    approvalMutations {
      reject(input: $input) {
        id
        status
      }
    }
  }
`)

const cancelFlowMutation = graphql(`
  mutation FlowCancel($input: CancelApprovalFlowInput!) {
    approvalMutations {
      cancel(input: $input) {
        id
        status
      }
    }
  }
`)

type FlowReviewAction = 'approve' | 'reject' | 'cancel'
type FlowDetailTab = 'logs' | 'diagram'
type FlowHeaderTag = 'pending' | 'initiated' | 'handled' | 'notification' | 'all'
type FlowOpActionKey = 'approve' | 'rollback' | 'reject' | 'cancel'
type FlowHeaderTabItem = { id: FlowHeaderTag; title: string; count?: number }
type FlowDetailTabItem = { id: FlowDetailTab; title: string }
type RefreshablePage = { refresh: () => Promise<void> }

const apollo = useApolloClient().client
const { triggerNotification } = useGlobalToast()
const { userId, isAdmin } = useActiveUser()
const apiOrigin = useApiOrigin()
const authCookie = useAuthCookie()
const route = useRoute()
const router = useRouter()

const mutating = ref(false)
const currentTag = ref<FlowHeaderTag>('pending')
const selectedInstance = ref<FlowListItem | null>(null)
const detailTab = ref<FlowDetailTab>('logs')
const reviewComment = ref('')
const unreadNotificationCount = ref(0)
const todoPageRef = ref<RefreshablePage | null>(null)
const initiatedPageRef = ref<RefreshablePage | null>(null)
const handledPageRef = ref<RefreshablePage | null>(null)
const notificationPageRef = ref<RefreshablePage | null>(null)
const allPageRef = ref<RefreshablePage | null>(null)

const formatDate = (date?: string | null) => {
  if (!date) return '-'
  return new Date(date).toLocaleString()
}

const formatStepStatusLabel = (status?: string | null) => {
  const statusMap: Record<string, string> = {
    WAITING: '未开始',
    PENDING: '当前步骤',
    APPROVED: '已完成',
    REJECTED: '已驳回',
    CANCELED: '已取消'
  }
  if (!status) return '-'
  return statusMap[status] || status
}

const formatActionLabel = (action?: string | null) => {
  const actionMap: Record<string, string> = {
    STARTED: '发起流程',
    STEP_APPROVED: '通过',
    APPROVED: '流程结束',
    REJECTED: '驳回',
    CANCELED: '取消',
    TIMEOUT_REJECTED: '超时驳回',
    RETURNED_TO_START: '退回发起人',
    RETURNED_TO_STEP: '退回指定步骤',
    REACTIVATED: '重新激活',
    RESET_TO_UNSUBMITTED: '重置未送审',
    TRANSFERRED_ASSIGNEE: '转交待办'
  }
  if (!action) return '-'
  return actionMap[action] || action
}

const getStepCardClass = (status?: string | null) => {
  if (status === 'APPROVED') return 'border-success bg-success/5'
  if (status === 'PENDING') return 'border-primary bg-primary/5'
  if (status === 'REJECTED' || status === 'CANCELED') return 'border-danger bg-danger/5'
  return 'border-outline-3 bg-foundation'
}

const getStepTagClass = (status?: string | null) => {
  if (status === 'APPROVED') return 'bg-success/10 text-success'
  if (status === 'PENDING') return 'bg-primary/10 text-primary'
  if (status === 'REJECTED' || status === 'CANCELED') return 'bg-danger/10 text-danger'
  return 'bg-foundation-2 text-foreground-2'
}

const notify = (title: string, description: string, type: ToastNotificationType) => {
  triggerNotification({
    title,
    description,
    type
  })
}

const modelViewerResources = computed(() => {
  const instance = selectedInstance.value
  if (!instance) return []
  if (
    instance.model?.id &&
    instance.resourceId &&
    instance.resourceId !== instance.model.id
  ) {
    return [`${instance.model.id}@${instance.resourceId}`]
  }
  return instance.resourceId ? [instance.resourceId] : []
})

const headerTags = computed(() => {
  const tabs: FlowHeaderTabItem[] = [
    { id: 'pending', title: '待办' },
    { id: 'initiated', title: '我发起的' },
    { id: 'handled', title: '我处理的' },
    {
      id: 'notification',
      title: '通知',
      count:
        unreadNotificationCount.value > 0 ? unreadNotificationCount.value : undefined
    }
  ]
  if (isAdmin.value) tabs.push({ id: 'all', title: '全部流程' })
  return tabs
})

const activeTagItem = computed(
  () =>
    headerTags.value.find((tag) => tag.id === currentTag.value) || headerTags.value[0]
)

const layoutTabs = [
  { id: 'logs' as FlowDetailTab, title: '流程日志' },
  { id: 'diagram' as FlowDetailTab, title: '流程图' }
] as FlowDetailTabItem[]

const activeDetailTabItem = computed(
  () => layoutTabs.find((tab) => tab.id === detailTab.value) || layoutTabs[0]
)

const isTodoUser = computed(() => {
  const step =
    selectedInstance.value?.steps.find((step) => step.status === 'PENDING') || null
  const uid = userId.value || ''
  if (!step || !uid) return false
  if (!step.approverIds.length) return true
  return step.approverIds.includes(uid)
})

const onTagChange = (item: { id: string }) => {
  currentTag.value = item.id as FlowHeaderTag
}

const getRouteFlowTag = (value: unknown) => {
  if (
    value === 'pending' ||
    value === 'initiated' ||
    value === 'handled' ||
    value === 'notification' ||
    value === 'all'
  ) {
    return value as FlowHeaderTag
  }
  return null
}

watch(isAdmin, (admin) => {
  if (!admin && currentTag.value === 'all') {
    currentTag.value = 'pending'
  }
})

watch(
  () => route.query.tab,
  (value) => {
    const routeTag = getRouteFlowTag(value)
    if (!routeTag) {
      if (currentTag.value !== 'pending') currentTag.value = 'pending'
      return
    }
    if (routeTag === 'all' && !isAdmin.value) {
      if (currentTag.value !== 'pending') currentTag.value = 'pending'
      return
    }
    if (currentTag.value !== routeTag) {
      currentTag.value = routeTag
    }
  },
  { immediate: true }
)

watch(currentTag, (tag) => {
  const routeTag = getRouteFlowTag(route.query.tab)
  const nextTag = tag === 'pending' ? null : tag
  if (routeTag === nextTag) return
  const nextQuery = { ...route.query }
  if (nextTag) {
    nextQuery.tab = nextTag
  } else {
    delete nextQuery.tab
  }
  void router.replace({ query: nextQuery })
})

const onDetailTabChange = (item: { id: string }) => {
  detailTab.value = item.id as FlowDetailTab
}

const onUnreadCountChange = (count: number) => {
  unreadNotificationCount.value = count
}

const loadUnreadNotificationCount = async () => {
  try {
    const res = await $fetch<{ unreadCount?: number; count?: number }>(
      `${apiOrigin}/api/v1/notifications/unread-count`,
      {
        headers: authCookie.value
          ? { Authorization: `Bearer ${authCookie.value}` }
          : undefined
      }
    )
    unreadNotificationCount.value = res.unreadCount ?? res.count ?? 0
  } catch {
    // ignore
  }
}

const refreshCurrentTagPage = async () => {
  if (currentTag.value === 'pending') {
    await todoPageRef.value?.refresh()
    return
  }
  if (currentTag.value === 'initiated') {
    await initiatedPageRef.value?.refresh()
    return
  }
  if (currentTag.value === 'handled') {
    await handledPageRef.value?.refresh()
    return
  }
  if (currentTag.value === 'notification') {
    await notificationPageRef.value?.refresh()
    return
  }
  if (currentTag.value === 'all') {
    await allPageRef.value?.refresh()
    return
  }
  await handledPageRef.value?.refresh()
}

const drawerOpen = computed({
  get: () => !!selectedInstance.value,
  set: (value: boolean) => {
    if (!value) closeDrawer()
  }
})

const getMonthlyMeasurementId = (instance: FlowListItem) => {
  if (instance.resourceType === 'MODEL') return null

  const formTable =
    typeof instance.formData?.formTable === 'string'
      ? instance.formData.formTable
      : null
  const formId =
    typeof instance.formData?.formId === 'string' ? instance.formData.formId : null
  if (formTable === 'monthly_measurements' && formId) return formId

  const resourceId =
    typeof instance.resourceId === 'string' ? instance.resourceId : null
  if (resourceId?.startsWith('monthly_measurements:')) {
    return resourceId.split(':')[1] || null
  }

  return null
}

const getSafetyMeasureId = (instance: FlowListItem) => {
  if (instance.resourceType === 'MODEL') return null

  const formTable =
    typeof instance.formData?.formTable === 'string'
      ? instance.formData.formTable
      : null
  const formId =
    typeof instance.formData?.formId === 'string' ? instance.formData.formId : null
  if (formTable === 'safety_measures' && formId) return formId

  const resourceId =
    typeof instance.resourceId === 'string' ? instance.resourceId : null
  if (resourceId?.startsWith('safety_measures:')) {
    return resourceId.split(':')[1] || null
  }

  return null
}

const getQualityAcceptanceFormId = (instance: FlowListItem) => {
  if (instance.resourceType === 'MODEL') return null

  const formTable =
    typeof instance.formData?.formTable === 'string'
      ? instance.formData.formTable.trim().toLowerCase()
      : null
  const formId =
    typeof instance.formData?.formId === 'string'
      ? instance.formData.formId.trim()
      : typeof instance.formData?.formId === 'number'
      ? String(instance.formData.formId)
      : null
  if (
    (formTable === 'quality_acceptance_forms' ||
      formTable === 'quality_acceptance_form') &&
    formId
  ) {
    return formId
  }

  const resourceId =
    typeof instance.resourceId === 'string' ? instance.resourceId.trim() : null
  if (
    resourceId?.startsWith('quality_acceptance_forms:') ||
    resourceId?.startsWith('quality_acceptance_form:')
  ) {
    return resourceId.slice(resourceId.indexOf(':') + 1).trim() || null
  }

  return null
}

const openInstanceDrawer = (instance: FlowListItem) => {
  const monthlyMeasurementId = getMonthlyMeasurementId(instance)
  if (monthlyMeasurementId) {
    if (!instance.projectId) {
      notify('流程打开失败', '未找到月度验工详情数据', ToastNotificationType.Warning)
      return
    }
    void navigateTo(
      `/projects/${instance.projectId}/work-valuation/monthly-measurement/${monthlyMeasurementId}/acceptance?mode=edit`
    )
    return
  }

  const safetyMeasureId = getSafetyMeasureId(instance)
  if (safetyMeasureId) {
    if (!instance.projectId) {
      notify(
        '流程打开失败',
        '未找到安全文明措施详情数据',
        ToastNotificationType.Warning
      )
      return
    }
    void navigateTo(
      `/projects/${instance.projectId}/work-valuation/safety-measure/${safetyMeasureId}?mode=edit`
    )
    return
  }

  const qualityAcceptanceFormId = getQualityAcceptanceFormId(instance)
  if (qualityAcceptanceFormId) {
    if (!instance.projectId) {
      notify('流程打开失败', '未找到质量验收详情数据', ToastNotificationType.Warning)
      return
    }
    void navigateTo(
      `/projects/${instance.projectId}/quality-acceptance/${qualityAcceptanceFormId}`
    )
    return
  }

  if (!instance.projectId && instance.resourceType === 'MODEL') {
    notify('流程审核失败', '旧流程已弃置，请重新发起', ToastNotificationType.Warning)
    return
  }
  selectedInstance.value = instance
  detailTab.value = 'logs'
  reviewComment.value = ''
}

const closeDrawer = () => {
  selectedInstance.value = null
  reviewComment.value = ''
}

const openReviewDialogFromOp = (payload: {
  action: FlowReviewAction
  operation: FlowOpActionKey
  rollbackToStep: number | null
}) => {
  if (!selectedInstance.value) return
  void submitReviewAction({
    action: payload.action,
    instanceId: selectedInstance.value.id,
    comment: reviewComment.value.trim() || null,
    rollbackToStep:
      payload.action === 'reject' && payload.operation === 'rollback'
        ? payload.rollbackToStep
        : null
  })
}

const submitReviewAction = async (payload: {
  action: FlowReviewAction
  instanceId: string
  comment: string | null
  rollbackToStep: number | null
}) => {
  mutating.value = true
  try {
    if (payload.action === 'approve') {
      await apollo.mutate({
        mutation: approveFlowMutation,
        variables: {
          input: {
            instanceId: payload.instanceId,
            comment: payload.comment
          }
        }
      })
      notify('操作成功', '审批已通过', ToastNotificationType.Success)
      // 清除 Apollo 缓存，使模型列表的 latestApprovedVersion 数据重新获取
      try {
        await apollo.resetStore()
      } catch {
        // resetStore 可能因活跃订阅抛出，忽略即可
      }
    } else if (payload.action === 'reject') {
      await apollo.mutate({
        mutation: rejectFlowMutation,
        variables: {
          input: {
            instanceId: payload.instanceId,
            comment: payload.comment || '',
            rollbackToStep: payload.rollbackToStep
          }
        }
      })
      notify('操作成功', '审批已驳回', ToastNotificationType.Success)
    } else {
      await apollo.mutate({
        mutation: cancelFlowMutation,
        variables: {
          input: {
            instanceId: payload.instanceId,
            comment: payload.comment
          }
        }
      })
      notify('操作成功', '审批已取消', ToastNotificationType.Success)
    }
    closeDrawer()
    try {
      await refreshCurrentTagPage()
    } catch {
      notify('刷新失败', '操作已成功，请手动刷新列表', ToastNotificationType.Warning)
    }
  } catch (e) {
    notify('操作失败', (e as Error).message, ToastNotificationType.Danger)
  } finally {
    mutating.value = false
  }
}

onMounted(() => {
  void loadUnreadNotificationCount()
})
</script>

<style scoped>
:deep([data-tab-id='notification'] .rounded-full) {
  background-color: #ef4444 !important;
  color: #ffffff !important;
  font-weight: 600;
}
</style>
