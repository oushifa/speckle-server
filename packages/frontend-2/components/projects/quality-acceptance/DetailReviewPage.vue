<template>
  <div
    class="h-full flex flex-col overflow-hidden bg-foundation border border-outline-3 rounded-lg shadow-sm"
  >
    <!-- 面包屑导航 -->
    <Portal to="current-page">
      <div class="flex items-center space-x-1.5 text-xs text-foreground-2">
        <NuxtLink
          :to="`/projects/${projectId}/quality-acceptance`"
          class="hover:text-primary transition-colors"
        >
          质量验收
        </NuxtLink>
        <span>/</span>
        <span class="text-foreground truncate max-w-[240px]">
          {{ detail?.acceptancePart || detail?.inspectionLotNumber || formId }}
        </span>
      </div>
    </Portal>

    <!-- 顶部页头 -->
    <div
      class="px-5 py-3 border-b border-outline-3 bg-foundation flex flex-wrap items-center justify-between gap-3 shrink-0 sticky top-0 z-20"
    >
      <div class="flex items-center gap-2.5 flex-wrap min-w-0">
        <button
          type="button"
          class="inline-flex items-center gap-1 text-xs text-foreground-2 hover:text-primary transition-colors shrink-0"
          @click="handleBack"
        >
          <ArrowLeftIcon class="w-4 h-4" />
          返回列表
        </button>
        <span class="text-outline-3">|</span>
        <h1 class="text-base font-bold text-foreground flex items-center gap-2 min-w-0">
          <span class="truncate max-w-[320px]">
            {{ detail?.acceptancePart || detail?.name || '质量验收审核单' }}
          </span>
          <span
            v-if="detail?.inspectionLotNumber"
            class="font-mono text-primary font-semibold text-sm shrink-0"
          >
            {{ detail.inspectionLotNumber }}
          </span>
        </h1>
        <!-- 审核状态徽标 -->
        <span
          v-if="detail"
          class="px-2 py-0.5 rounded text-[11px] font-medium border shrink-0"
          :class="reviewStatusBadge.classes"
        >
          {{ reviewStatusBadge.label }}
        </span>
        <!-- 月度验工状态徽标 -->
        <span
          v-if="detail?.occupiedMeasurementId"
          class="px-2 py-0.5 rounded text-[11px] font-medium border shrink-0"
          :class="measurementStatusBadge.classes"
        >
          月度验工：{{ measurementStatusBadge.label }}
        </span>
        <!-- 只读提示徽标 -->
        <span
          v-if="detail && !canEditAny && !canApprove"
          class="px-2 py-0.5 rounded text-[11px] font-medium bg-foundation-2 text-foreground-3 border border-outline-3 shrink-0"
        >
          只读查看
        </span>
      </div>

      <!-- 右侧操作按钮 -->
      <div class="flex items-center gap-2 shrink-0">
        <FormButton
          v-if="detail"
          color="outline"
          size="sm"
          @click="isSidebarOpen = !isSidebarOpen"
        >
          <Bars3Icon class="w-4 h-4 mr-1" />
          {{ isSidebarOpen ? '收起审批面板' : '展开审批面板' }}
        </FormButton>
      </div>
    </div>

    <!-- 加载中状态 -->
    <div
      v-if="loading && !detail"
      class="flex-1 flex flex-col items-center justify-center gap-3 text-foreground-2"
    >
      <CommonLoadingIcon class="w-8 h-8 text-primary animate-spin" />
      <span class="text-xs">正在加载质量验收单详情...</span>
    </div>

    <!-- 错误 / 未找到状态 -->
    <div
      v-else-if="errorMessage && !detail"
      class="flex-1 flex flex-col items-center justify-center gap-3 p-6 text-center"
    >
      <div class="text-sm font-medium text-danger">
        {{ notFound ? '未找到该质量验收单' : '加载质量验收单失败' }}
      </div>
      <div class="text-xs text-foreground-2 max-w-md">{{ errorMessage }}</div>
      <div class="flex items-center gap-2 mt-1">
        <FormButton color="outline" size="sm" @click="handleBack">返回列表</FormButton>
        <FormButton v-if="!notFound" color="primary" size="sm" @click="loadDetail">
          重新加载
        </FormButton>
      </div>
    </div>

    <!-- 未找到兜底 -->
    <div
      v-else-if="!detail"
      class="flex-1 flex flex-col items-center justify-center gap-3 p-6 text-center"
    >
      <div class="text-sm font-medium text-foreground">未找到该质量验收单</div>
      <FormButton color="outline" size="sm" @click="handleBack">返回列表</FormButton>
    </div>

    <!-- 主体内容（左侧主表单 + 右侧可折叠审批面板） -->
    <div v-else class="flex-1 min-h-0 flex overflow-hidden relative">
      <!-- 左侧主内容区（独立垂直滚动） -->
      <div class="flex-1 min-w-0 overflow-y-auto p-4 md:p-5 space-y-4">
        <!-- 状态横幅 -->
        <div
          v-if="statusBanner"
          class="rounded-lg border p-3.5 text-xs leading-relaxed"
          :class="statusBanner.classes"
        >
          <div class="font-semibold">{{ statusBanner.title }}</div>
          <div v-if="statusBanner.description" class="mt-0.5 opacity-90">
            {{ statusBanner.description }}
          </div>
        </div>

        <!-- 验收单基本信息与表单内容卡片 -->
        <div
          class="bg-foundation border border-outline-3 rounded-lg shadow-sm p-4 md:p-5 space-y-4"
        >
          <div
            class="flex items-center justify-between border-b border-outline-3/60 pb-2.5"
          >
            <div class="flex items-center gap-2">
              <h2 class="text-sm font-bold text-foreground">验收单详情</h2>
              <span
                v-if="detail.name"
                class="text-xs text-foreground-2 truncate max-w-[360px]"
              >
                ({{ detail.name }})
              </span>
            </div>
            <div class="flex items-center gap-3 text-xs text-foreground-3">
              <span v-if="creatorDisplayName">创建人：{{ creatorDisplayName }}</span>
              <span v-if="detail.updatedAt">
                更新于：{{ formatTimestamp(detail.updatedAt) }}
              </span>
            </div>
          </div>

          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div class="md:col-span-2">
              <div class="text-body-sm font-medium mb-2">
                清单项名称
                <span class="text-danger">*</span>
              </div>
              <BoqTreeSelect
                v-model="selectedChecklistId"
                :project-id="projectId"
                :multiple="false"
                leaf="item"
                :disabled="isBusy || !isFormEditable"
                @selected="onChecklistSelected"
              />
            </div>

            <FormTextInput
              v-model="form.code"
              name="quality-acceptance-detail-code"
              label="清单项编码"
              show-label
              show-required
              :disabled="true"
              placeholder="选择清单项后自动填充"
            />

            <FormTextInput
              v-model="form.inspectionLotNumber"
              name="quality-acceptance-detail-inspection-lot-number"
              label="检验批号"
              show-label
              show-required
              placeholder="请输入检验批号"
              :disabled="isBusy || !isFormEditable"
            />

            <FormTextInput
              v-model="form.acceptancePart"
              name="quality-acceptance-detail-part"
              label="区域部位"
              show-label
              show-required
              placeholder="请输入验收部位，如：1层主体结构"
              bordered
              :disabled="isBusy || !isFormEditable"
            />

            <FormTextInput
              v-model="actualFinishDateInput"
              name="quality-acceptance-detail-actual-finish-date"
              label="验收时间"
              type="date"
              show-label
              show-required
              :disabled="isBusy || !isFormEditable"
            />

            <FormTextInput
              v-model="workVolumeInput"
              name="quality-acceptance-detail-work-volume"
              label="工程量"
              type="number"
              step="any"
              show-label
              show-required
              placeholder="请输入工程量"
              :disabled="isBusy || !isFormEditable"
            />

            <FormTextInput
              v-model="form.unit"
              name="quality-acceptance-detail-unit"
              label="计量单位"
              show-label
              show-required
              :disabled="true"
              placeholder="选择清单项后自动填充"
            />

            <div class="md:col-span-2">
              <FormTextArea
                v-model="form.acceptanceContent"
                name="quality-acceptance-detail-content"
                label="验收内容"
                show-label
                show-required
                placeholder="请输入验收内容"
                :rows="3"
                bordered
                :disabled="isBusy || !isFormEditable"
              />
            </div>

            <!-- 关联构件 -->
            <div class="md:col-span-2 space-y-2">
              <div class="flex items-center justify-between gap-2">
                <div class="text-body-sm font-medium">构件序号码</div>
                <FormButton
                  v-if="canViewAssociatedModel"
                  color="outline"
                  size="sm"
                  @click="openAssociatedModelDrawer"
                >
                  <CubeIcon class="w-4 h-4 mr-1" />
                  查看关联模型
                </FormButton>
              </div>

              <CommonModelObjectMultiModelSelectDrawer
                v-if="isFormEditable"
                v-model:model_ids="bimModelIds"
                v-model:selections="bimSelections"
                :project-id="projectId"
                :disabled="isBusy"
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
                    v-if="isFormEditable"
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
                class="text-body-xs text-foreground-2"
              >
                已关联 {{ bimSelectionCount }} 个构件，但未解析到序号码
              </div>
              <div v-else-if="!isFormEditable" class="text-body-xs text-foreground-3">
                未关联构件
              </div>
            </div>

            <!-- 附件与过程文件：可编辑态 -->
            <template v-if="isFormEditable">
              <ProjectsQualityAcceptanceAttachmentUploadField
                ref="attachmentFieldRef"
                v-model:existing="existingAttachments"
                v-model:new-blob-ids="attachmentNewBlobIds"
                label="附件"
                :project-id="projectId"
                :disabled="isBusy"
                class="md:col-span-2"
              />
              <ProjectsQualityAcceptanceAttachmentUploadField
                ref="processAttachmentFieldRef"
                v-model:existing="existingProcessAttachments"
                v-model:new-blob-ids="processNewBlobIds"
                label="过程文件"
                :project-id="projectId"
                :disabled="isBusy"
                class="md:col-span-2"
              />
            </template>

            <!-- 附件与过程文件：只读态 -->
            <template v-else>
              <div class="md:col-span-2 space-y-2">
                <div class="text-body-sm font-medium">附件</div>
                <div v-if="existingAttachments.length" class="grid grid-cols-1 gap-2">
                  <div
                    v-for="attachment in existingAttachments"
                    :key="attachment.id"
                    class="flex items-center justify-between p-2 rounded bg-foundation-2 border border-outline-3 text-body-xs"
                  >
                    <div class="flex items-center gap-1.5 truncate mr-2">
                      <Paperclip class="h-4 w-4 text-foreground-3 shrink-0" />
                      <button
                        type="button"
                        class="truncate font-medium text-primary hover:text-primary-focus hover:underline text-left"
                        :title="attachment.fileName"
                        @click="openAttachmentPreview(attachment)"
                      >
                        {{ attachment.fileName }}
                      </button>
                      <span class="text-foreground-3 shrink-0 text-[11px]">
                        ({{ formatAttachmentFileSize(attachment.fileSize) }})
                      </span>
                    </div>
                    <div class="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        class="text-xs text-primary hover:underline px-1"
                        @click="openAttachmentPreview(attachment)"
                      >
                        预览
                      </button>
                      <button
                        v-if="hasFunctionalPerm('quality-check:download')"
                        type="button"
                        class="rounded p-1 text-foreground-2 transition-colors hover:text-primary"
                        title="下载附件"
                        @click="handleDownloadAttachment(attachment)"
                      >
                        <ArrowDownTrayIcon class="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </div>
                <div v-else class="text-body-xs text-foreground-3">暂无附件</div>
              </div>

              <div class="md:col-span-2 space-y-2">
                <div class="text-body-sm font-medium">过程文件</div>
                <div
                  v-if="existingProcessAttachments.length"
                  class="grid grid-cols-1 gap-2"
                >
                  <div
                    v-for="attachment in existingProcessAttachments"
                    :key="attachment.id"
                    class="flex items-center justify-between p-2 rounded bg-foundation-2 border border-outline-3 text-body-xs"
                  >
                    <div class="flex items-center gap-1.5 truncate mr-2">
                      <Paperclip class="h-4 w-4 text-foreground-3 shrink-0" />
                      <button
                        type="button"
                        class="truncate font-medium text-primary hover:text-primary-focus hover:underline text-left"
                        :title="attachment.fileName"
                        @click="openAttachmentPreview(attachment)"
                      >
                        {{ attachment.fileName }}
                      </button>
                      <span class="text-foreground-3 shrink-0 text-[11px]">
                        ({{ formatAttachmentFileSize(attachment.fileSize) }})
                      </span>
                    </div>
                    <div class="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        class="text-xs text-primary hover:underline px-1"
                        @click="openAttachmentPreview(attachment)"
                      >
                        预览
                      </button>
                      <button
                        v-if="hasFunctionalPerm('quality-check:download')"
                        type="button"
                        class="rounded p-1 text-foreground-2 transition-colors hover:text-primary"
                        title="下载过程文件"
                        @click="handleDownloadAttachment(attachment)"
                      >
                        <ArrowDownTrayIcon class="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </div>
                <div v-else class="text-body-xs text-foreground-3">暂无过程文件</div>
              </div>
            </template>
          </div>

          <div v-if="formErrorMessage" class="text-body-sm text-danger pt-1">
            {{ formErrorMessage }}
          </div>
        </div>
      </div>

      <!-- 右侧审批面板（可折叠，w-[360px]） -->
      <aside
        v-if="isSidebarOpen"
        class="w-[360px] shrink-0 border-l border-outline-3 bg-foundation flex flex-col overflow-hidden"
      >
        <!-- 审批面板标题栏 -->
        <div
          class="px-4 py-3 border-b border-outline-3 flex items-center justify-between shrink-0 bg-foundation-2"
        >
          <div class="flex items-center gap-2">
            <QueueListIcon class="h-4 w-4 text-primary" />
            <h3 class="text-sm font-bold text-foreground">审批流程</h3>
          </div>
          <button
            type="button"
            class="text-foreground-2 hover:text-foreground p-1 rounded"
            title="收起审批面板"
            @click="isSidebarOpen = false"
          >
            <ChevronRightIcon class="w-4 h-4" />
          </button>
        </div>

        <!-- 审批面板可滚动区域 -->
        <div class="flex-1 min-h-0 overflow-y-auto p-4 space-y-5">
          <!-- 1. 业务操作卡片 -->
          <div
            class="p-3.5 border border-outline-3 rounded-lg bg-foundation space-y-3 shadow-sm"
          >
            <h4
              class="text-xs font-bold text-foreground flex items-center justify-between"
            >
              <span>业务操作</span>
              <span
                v-if="canEditAny || canApprove"
                class="text-[11px] text-success font-normal"
              >
                ● 您拥有当前操作权限
              </span>
              <span v-else class="text-[11px] text-foreground-3 font-normal">
                只读查看
              </span>
            </h4>

            <!-- 场景 A：施工监理审核中（可审批） -->
            <div v-if="canApprove" class="space-y-3">
              <FormTextArea
                v-model="reviewComment"
                name="quality-acceptance-sidebar-review-comment"
                label="审核意见"
                show-label
                placeholder="同意时选填；回退时必填审核意见"
                :rows="3"
                bordered
                :disabled="isBusy"
              />
              <div v-if="reviewActionError" class="text-xs text-danger">
                {{ reviewActionError }}
              </div>
              <div class="grid grid-cols-2 gap-2">
                <FormButton
                  color="primary"
                  size="sm"
                  class="w-full justify-center"
                  :loading="approvingLoading"
                  :disabled="isBusy"
                  @click="handleApproveClick"
                >
                  同意
                </FormButton>
                <FormButton
                  color="danger"
                  size="sm"
                  class="w-full justify-center"
                  :loading="returningLoading"
                  :disabled="isBusy"
                  @click="handleReturnClick"
                >
                  回退
                </FormButton>
              </div>
            </div>

            <!-- 场景 B：草稿 / 已回退单据 -->
            <div
              v-else-if="
                (detail.reviewStatus === 'DRAFT' ||
                  detail.reviewStatus === 'RETURNED') &&
                (isFormEditable || canSubmit || canDelete)
              "
              class="space-y-2"
            >
              <div class="flex flex-wrap gap-2">
                <FormButton
                  v-if="isFormEditable"
                  color="outline"
                  size="sm"
                  class="flex-1 justify-center"
                  :loading="savingLoading"
                  :disabled="isBusy"
                  @click="handleSaveDraft"
                >
                  保存草稿
                </FormButton>
                <FormButton
                  v-if="canSubmit"
                  color="primary"
                  size="sm"
                  class="flex-1 justify-center"
                  :loading="submittingLoading"
                  :disabled="isBusy"
                  @click="handleSubmitClick"
                >
                  {{ detail.reviewStatus === 'RETURNED' ? '重新提交' : '提交审核' }}
                </FormButton>
              </div>
              <FormButton
                v-if="canDelete"
                color="danger"
                size="sm"
                class="w-full justify-center"
                :loading="deletingLoading"
                :disabled="isBusy"
                @click="handleDeleteClick"
              >
                删除
              </FormButton>
            </div>

            <!-- 场景 C：已办结且为管理员编辑 -->
            <div v-else-if="isAdminApprovedEditable" class="space-y-2">
              <FormButton
                color="primary"
                size="sm"
                class="w-full justify-center"
                :loading="savingLoading"
                :disabled="isBusy"
                @click="handleAdminSaveClick"
              >
                保存修改
              </FormButton>
            </div>

            <!-- 场景 D：无可用操作，只读提示 -->
            <div v-else class="text-xs text-foreground-3 text-center py-2">
              <span v-if="detail.reviewStatus === 'APPROVED'">
                单据已通过审核并办结（只读查看）
              </span>
              <span v-else-if="detail.reviewStatus === 'PENDING'">
                当前节点由指定人员审核中（只读查看）
              </span>
              <span v-else-if="detail.reviewStatus === 'RETURNED'">
                单据已回退，仅创建人或管理员可修改并重新提交
              </span>
              <span v-else>当前状态下仅支持只读查看</span>
            </div>
          </div>

          <!-- 2. 3 节点流程进度卡片 -->
          <div class="space-y-2.5">
            <h4 class="text-xs font-bold text-foreground flex items-center gap-1.5">
              <QueueListIcon class="h-4 w-4 text-foreground-2" />
              <span>审批流程进度</span>
            </h4>
            <div class="space-y-2">
              <template v-for="(node, idx) in flowProgressNodes" :key="node.id">
                <div v-if="idx > 0" class="flex justify-center text-foreground-3">
                  <ArrowDownIcon class="h-3.5 w-3.5" />
                </div>
                <div
                  class="rounded-lg border px-3 py-2.5 text-xs transition-colors"
                  :class="node.cardClasses"
                >
                  <div class="flex items-center justify-between gap-2">
                    <span class="font-semibold text-foreground">
                      {{ node.title }}
                    </span>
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

          <!-- 3. 审批流转日志时间线 -->
          <div class="space-y-2">
            <h4 class="text-xs font-bold text-foreground">审批流转日志</h4>
            <div
              class="space-y-2 border border-outline-3 rounded-lg p-2.5 bg-foundation-2/40 max-h-64 overflow-y-auto"
            >
              <div
                v-if="!detailActions.length"
                class="text-xs text-foreground-3 text-center py-3"
              >
                暂无审批流转记录
              </div>
              <div
                v-for="act in detailActions"
                :key="act.id"
                class="text-xs border-l-2 border-primary/40 pl-2.5 py-1 space-y-0.5"
              >
                <div class="flex items-center justify-between gap-2">
                  <span class="font-bold text-foreground truncate">
                    {{ act.actorName || act.actor?.name || act.actorId || '-' }}
                  </span>
                  <span class="text-[10px] text-foreground-3 font-mono shrink-0">
                    {{ formatActionDate(act.createdAt) }}
                  </span>
                </div>
                <div class="flex items-center gap-1 flex-wrap">
                  <span class="text-primary font-medium text-[11px]">
                    {{ formatActionLabel(act.action) }}
                  </span>
                  <span v-if="act.stepName" class="text-[11px] text-foreground-3">
                    （{{ act.stepName }}）
                  </span>
                </div>
                <div
                  v-if="act.comment"
                  class="text-foreground-2 text-[11px] bg-foundation p-1.5 rounded border border-outline-3/60"
                >
                  “{{ act.comment }}”
                </div>
              </div>
            </div>
          </div>
        </div>
      </aside>
    </div>

    <!-- 悬浮展开审批面板按钮 -->
    <button
      v-if="detail && !isSidebarOpen"
      type="button"
      class="fixed right-0 top-1/2 -translate-y-1/2 z-40 rounded-l-lg bg-primary hover:bg-primary-focus text-white shadow-md px-2 py-3.5 flex flex-col items-center gap-1.5 transition-all select-none cursor-pointer"
      title="展开审批面板"
      @click="isSidebarOpen = true"
    >
      <QueueListIcon class="h-5 w-5" />
      <span
        class="text-[10px] font-bold tracking-widest"
        style="writing-mode: vertical-rl"
      >
        审批流程
      </span>
    </button>

    <!-- 统一二次确认弹窗 -->
    <CommonConfirmDialog
      v-model:open="confirmOpen"
      :title="confirmTitle"
      :text="confirmText"
      :confirm-text="confirmButtonText"
      :loading="isBusy"
      :close-on-confirm="false"
      @confirm="executePendingConfirm"
    />

    <!-- 只读附件预览弹窗 -->
    <LayoutDialog
      v-model:open="previewDialogOpen"
      max-width="xl"
      fullscreen="all"
      :buttons="previewDialogButtons"
    >
      <template #header>
        {{
          selectedPreviewAttachment ? selectedPreviewAttachment.fileName : '附件预览'
        }}
      </template>
      <div
        v-if="selectedPreviewAttachment"
        class="flex flex-col gap-y-3 h-[70vh] md:h-[75vh]"
      >
        <div
          class="w-full flex-1 h-full flex flex-col justify-center text-foreground text-body-xs px-6 pb-6 pt-2"
        >
          <CommonFilePreview
            :blob-id="selectedPreviewAttachment.id"
            :project-id="projectId"
            :file-name="selectedPreviewAttachment.fileName"
            :file-type="selectedPreviewAttachment.fileType"
            :file-size="selectedPreviewAttachment.fileSize"
            class="w-full flex-1 h-full"
          />
        </div>
      </div>
    </LayoutDialog>

    <!-- 关联模型抽屉 -->
    <LayoutDrawer
      v-model:open="associatedModelDrawerOpen"
      placement="right"
      width="95%"
      body-classes="p-4"
    >
      <template #title>
        关联模型查看
        <span v-if="detail" class="text-sm text-foreground-2">
          | {{ detail.acceptancePart || detail.name || detail.code || '-' }}
        </span>
      </template>
      <div class="h-[85vh] relative">
        <CommonModelPropsViewer
          v-if="associatedModelIds.length"
          :project-id="projectId"
          :model-ids="associatedModelIds"
          :filter-bims="associatedBimIds"
          :filter-application-ids="associatedApplicationIds"
        />
        <div v-else class="h-full flex items-center justify-center text-foreground-2">
          未找到关联模型
        </div>
      </div>
    </LayoutDrawer>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { Portal } from 'portal-vue'
import dayjs from 'dayjs'
import { Paperclip, X } from 'lucide-vue-next'
import {
  ArrowDownIcon,
  ArrowDownTrayIcon,
  ArrowLeftIcon,
  Bars3Icon,
  ChevronRightIcon,
  CubeIcon,
  QueueListIcon
} from '@heroicons/vue/24/outline'
import { ensureError, type Nullable } from '@speckle/shared'
import type { LayoutDialogButton } from '@speckle/ui-components'
import { CommonModelObjectMultiModelSelectDrawer } from '#components'
import BoqTreeSelect from '~/components/common/checklist/BoqTreeSelect.vue'
import { useAuthCookie } from '~~/lib/auth/composables/auth'
import { useCustomPermissions } from '~~/lib/auth/composables/customPermissions'
import { ToastNotificationType, useGlobalToast } from '~/lib/common/composables/toast'
import { useFileDownload } from '~/lib/core/composables/fileUpload'
import { prettyFileSize } from '~/lib/core/helpers/file'
import type {
  BimElementEntry,
  BimSelectionGroup,
  QualityAcceptanceAttachment,
  QualityAcceptanceCreateInput,
  QualityAcceptanceFlowAction,
  QualityAcceptanceFlowStep,
  QualityAcceptanceFormDetail,
  QualityAcceptanceHandler,
  QualityAcceptanceReviewStatus
} from './types'
import { getAlignedBimSerialCodes } from './types'

const props = defineProps<{
  projectId: string
  formId: string
}>()

interface RawBlobMetadata {
  id: string
  fileName?: string
  fileType?: string
  fileSize?: number | null
}

interface RawUserRef {
  id?: string
  name?: string
}

interface RawBimEntry {
  modelId?: string | null
  bimIds?: Array<string | null> | null
  applicationIds?: string[] | null
}

interface RawQualityAcceptanceRecord {
  id?: string
  name?: string
  boqItemId?: string
  code?: string
  inspectionLotNumber?: string
  acceptancePart?: string
  acceptanceContent?: string
  actualStartDate?: number | string
  actualFinishDate?: number | string
  inspector?: RawUserRef | string | null
  inspectorId?: string | null
  attachments?: Array<RawBlobMetadata | null> | null
  processAttachments?: Array<RawBlobMetadata | null> | null
  creator?: RawUserRef | string | null
  creatorId?: string | null
  workVolume?: number | string
  unit?: string
  BIM?: RawBimEntry[] | null
  BIMelement?: Array<string | null> | null
  timeZone?: string
  approveStatus?: string | null
  occupiedMeasurementId?: string | null
  reviewStatus?: string | null
  flowInstanceId?: string | null
  bindingId?: string | null
  currentStepName?: string | null
  currentHandlers?: Array<{ id?: string; name?: string } | null> | null
  currentHandlerNames?: unknown[] | null
  lastReturnComment?: string | null
  canEdit?: boolean
  canManageAttachments?: boolean
  canSubmit?: boolean
  canApprove?: boolean
  canDelete?: boolean
  isAdmin?: boolean
  createdAt?: number | string
  updatedAt?: number | string
  steps?: QualityAcceptanceFlowStep[]
  actions?: QualityAcceptanceFlowAction[]
}

interface RawDetailResponse extends RawQualityAcceptanceRecord {
  record?: RawQualityAcceptanceRecord
  form?: RawQualityAcceptanceRecord
  item?: RawQualityAcceptanceRecord
}

const { apiOrigin } = useRuntimeConfig().public
const authToken = useAuthCookie()
const { hasFunctionalPerm } = useCustomPermissions()
const { triggerNotification } = useGlobalToast()
const { download } = useFileDownload()

const detail = ref<QualityAcceptanceFormDetail | null>(null)
const creatorDisplayName = ref('')
const loading = ref(false)
const errorMessage = ref('')
const notFound = ref(false)
const isSidebarOpen = ref(true)

const savingLoading = ref(false)
const submittingLoading = ref(false)
const approvingLoading = ref(false)
const returningLoading = ref(false)
const deletingLoading = ref(false)

const isBusy = computed(
  () =>
    loading.value ||
    savingLoading.value ||
    submittingLoading.value ||
    approvingLoading.value ||
    returningLoading.value ||
    deletingLoading.value
)

const reviewComment = ref('')
const reviewActionError = ref('')
const formErrorMessage = ref('')

// 二次确认弹窗状态
const confirmOpen = ref(false)
const confirmTitle = ref('')
const confirmText = ref('')
const confirmButtonText = ref('确认')
const pendingConfirmAction = ref<(() => Promise<void>) | null>(null)

const openConfirmDialog = (params: {
  title: string
  text: string
  confirmText: string
  onConfirm: () => Promise<void>
}) => {
  confirmTitle.value = params.title
  confirmText.value = params.text
  confirmButtonText.value = params.confirmText
  pendingConfirmAction.value = params.onConfirm
  confirmOpen.value = true
}

const executePendingConfirm = async () => {
  const fn = pendingConfirmAction.value
  if (!fn) {
    confirmOpen.value = false
    return
  }
  await fn()
}

const notify = (title: string, type: ToastNotificationType, description?: string) => {
  triggerNotification({
    title,
    type,
    description
  })
}

const buildAuthHeaders = (): Record<string, string> | undefined =>
  authToken.value ? { Authorization: `Bearer ${authToken.value}` } : undefined

const getRestErrorMessage = (error: unknown) => {
  const fetchError = error as
    | (Error & {
        statusCode?: number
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

const mapAttachmentBlobs = (
  blobs: Array<RawBlobMetadata | null> | null | undefined
): QualityAcceptanceAttachment[] =>
  (blobs || []).flatMap((attachment) =>
    attachment && attachment.id
      ? [
          {
            id: attachment.id,
            fileName: attachment.fileName || attachment.id,
            fileType: attachment.fileType || '',
            fileSize: attachment.fileSize ?? null
          }
        ]
      : []
  )

const normalizeDetailResponse = (
  raw: RawDetailResponse
): QualityAcceptanceFormDetail => {
  const base: RawQualityAcceptanceRecord =
    raw.record && !raw.id
      ? raw.record
      : raw.form && !raw.id
      ? raw.form
      : raw.item && !raw.id
      ? raw.item
      : raw

  const currentHandlers: QualityAcceptanceHandler[] = Array.isArray(
    base.currentHandlers
  )
    ? base.currentHandlers
        .filter((h): h is { id?: string; name?: string } =>
          Boolean(h && (h.id || h.name))
        )
        .map((h) => ({
          id: String(h.id || ''),
          name: String(h.name || h.id || '')
        }))
    : []

  const currentHandlerNames: string[] = Array.isArray(base.currentHandlerNames)
    ? base.currentHandlerNames.filter(
        (n): n is string => typeof n === 'string' && Boolean(n)
      )
    : currentHandlers.map((h) => h.name).filter(Boolean)

  const inspectorVal =
    typeof base.inspector === 'string'
      ? base.inspector
      : base.inspector?.id || base.inspectorId || ''

  const creatorVal =
    typeof base.creator === 'string'
      ? base.creator
      : base.creator?.name || base.creator?.id || base.creatorId || ''

  const creatorIdVal =
    base.creatorId ||
    (typeof base.creator === 'object' ? base.creator?.id || null : null)

  creatorDisplayName.value =
    (typeof base.creator === 'object' ? base.creator?.name : '') || creatorVal || ''

  const normalizedBim: BimElementEntry[] | null = base.BIM
    ? base.BIM.map((entry) => ({
        modelId: entry.modelId || '',
        bimIds: entry.bimIds || [],
        applicationIds: entry.applicationIds || []
      }))
    : base.BIMelement
    ? [
        {
          modelId: '',
          bimIds: base.BIMelement,
          applicationIds: []
        }
      ]
    : null

  return {
    id: base.id || props.formId,
    name: base.name || '',
    boqItemId: base.boqItemId || '',
    code: base.code || '',
    inspectionLotNumber: base.inspectionLotNumber || '',
    acceptancePart: base.acceptancePart || '',
    acceptanceContent: base.acceptanceContent || '',
    actualStartDate: Number(base.actualStartDate || 0),
    actualFinishDate: Number(base.actualFinishDate || 0),
    inspector: inspectorVal,
    attachments: mapAttachmentBlobs(base.attachments),
    processAttachments: mapAttachmentBlobs(base.processAttachments),
    creator: creatorVal,
    creatorId: creatorIdVal,
    workVolume: Number(base.workVolume || 0),
    unit: base.unit || '',
    BIM: normalizedBim,
    timeZone: base.timeZone || '',
    approveStatus: base.approveStatus || null,
    occupiedMeasurementId: base.occupiedMeasurementId || null,
    reviewStatus: normalizeReviewStatus(base.reviewStatus),
    flowInstanceId: base.flowInstanceId || null,
    bindingId: base.bindingId || null,
    currentStepName: base.currentStepName || null,
    currentHandlers,
    currentHandlerNames,
    lastReturnComment: base.lastReturnComment || null,
    canEdit: Boolean(base.canEdit),
    canManageAttachments: Boolean(base.canManageAttachments),
    canSubmit: Boolean(base.canSubmit),
    canApprove: Boolean(base.canApprove),
    canDelete: Boolean(base.canDelete),
    isAdmin: Boolean(base.isAdmin),
    createdAt: toTimestamp(base.createdAt),
    updatedAt: toTimestamp(base.updatedAt),
    steps: Array.isArray(raw.steps)
      ? raw.steps
      : Array.isArray(base.steps)
      ? base.steps
      : [],
    actions: Array.isArray(raw.actions)
      ? raw.actions
      : Array.isArray(base.actions)
      ? base.actions
      : []
  }
}

// ── 权限判断（严格对齐后端权限逻辑） ──
const isNormalDraftOrReturnedEditable = computed(() => {
  const d = detail.value
  if (!d || !d.canEdit) return false
  if (d.reviewStatus !== 'DRAFT' && d.reviewStatus !== 'RETURNED') return false
  return hasFunctionalPerm('quality-check:edit') || Boolean(d.isAdmin)
})

const isAdminApprovedEditable = computed(() => {
  const d = detail.value
  if (!d || !d.canEdit) return false
  return d.reviewStatus === 'APPROVED'
})

const isFormEditable = computed(
  () => isNormalDraftOrReturnedEditable.value || isAdminApprovedEditable.value
)

const canApprove = computed(() => Boolean(detail.value?.canApprove))
const canSubmit = computed(() => Boolean(detail.value?.canSubmit))
const canDelete = computed(
  () => Boolean(detail.value?.canDelete) && hasFunctionalPerm('quality-check:delete')
)

const canEditAny = computed(
  () => isFormEditable.value || canSubmit.value || canDelete.value
)

// ── 表单数据状态（对齐 CreateDialog.vue） ──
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
const actualFinishDateInput = ref('')
const workVolumeInput = ref('')
const bimModelIds = ref<string[]>([])
const bimSelections = ref<BimSelectionGroup[]>([])
const persistedSerialCodeByComponent = ref<Record<string, string>>({})

const existingAttachments = ref<QualityAcceptanceAttachment[]>([])
const existingProcessAttachments = ref<QualityAcceptanceAttachment[]>([])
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
        componentCodes: alignedNext.filter((item): item is string => Boolean(item)),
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

const syncFormFromDetail = (data: QualityAcceptanceFormDetail) => {
  form.value = {
    ...createDefaultForm(),
    name: data.name,
    boqItemId: data.boqItemId,
    code: data.code,
    inspectionLotNumber: data.inspectionLotNumber,
    acceptancePart: data.acceptancePart,
    acceptanceContent: data.acceptanceContent,
    actualStartDate: data.actualStartDate,
    actualFinishDate: data.actualFinishDate,
    inspector: data.inspector,
    attachments: data.attachments.map((a) => a.id),
    processAttachments: data.processAttachments.map((a) => a.id),
    creator: data.creator,
    workVolume: data.workVolume,
    unit: data.unit,
    BIM: data.BIM,
    timeZone:
      data.timeZone ||
      Intl.DateTimeFormat().resolvedOptions().timeZone ||
      'Asia/Shanghai',
    approveStatus: data.approveStatus
  }
  selectedChecklistId.value = data.boqItemId || null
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
        componentCodes: aligned.filter((code): code is string => Boolean(code)),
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
  existingAttachments.value = [...data.attachments]
  existingProcessAttachments.value = [...data.processAttachments]
  attachmentNewBlobIds.value = []
  processNewBlobIds.value = []
  formErrorMessage.value = ''
  reviewActionError.value = ''
}

// ── 加载详情 ──
let loadRequestSeq = 0

const loadDetail = async () => {
  if (!props.projectId || !props.formId) return
  const seq = ++loadRequestSeq
  loading.value = true
  errorMessage.value = ''
  notFound.value = false
  try {
    const res = await $fetch<RawDetailResponse>(
      `${apiOrigin}/api/v1/projects/${
        props.projectId
      }/quality-acceptance/forms/${encodeURIComponent(props.formId)}`,
      {
        headers: buildAuthHeaders()
      }
    )
    if (seq !== loadRequestSeq) return
    const normalized = normalizeDetailResponse(res)
    detail.value = normalized
    syncFormFromDetail(normalized)
  } catch (err) {
    if (seq !== loadRequestSeq) return
    const statusCode = (err as { statusCode?: number; status?: number } | null)
      ?.statusCode
    const httpStatus = (err as { status?: number } | null)?.status
    if (statusCode === 404 || httpStatus === 404) {
      notFound.value = true
    }
    errorMessage.value = getRestErrorMessage(err)
  } finally {
    if (seq === loadRequestSeq) {
      loading.value = false
    }
  }
}

watch(
  () => [props.projectId, props.formId],
  () => {
    void loadDetail()
  },
  { immediate: true }
)

// ── 状态展示 computed ──
const reviewStatusBadge = computed(() => {
  switch (detail.value?.reviewStatus) {
    case 'DRAFT':
      return {
        label: '草稿',
        classes: 'bg-slate-100 text-slate-600 border-slate-200'
      }
    case 'PENDING':
      return {
        label: detail.value.currentStepName
          ? `审核中 · ${detail.value.currentStepName}`
          : '审核中',
        classes: 'bg-blue-50 text-blue-700 border-blue-200'
      }
    case 'RETURNED':
      return {
        label: '已回退',
        classes: 'bg-orange-50 text-orange-700 border-orange-200'
      }
    case 'APPROVED':
      return {
        label: '已办结',
        classes: 'bg-emerald-50 text-emerald-700 border-emerald-200'
      }
    default:
      return {
        label: '草稿',
        classes: 'bg-slate-100 text-slate-600 border-slate-200'
      }
  }
})

const measurementStatusBadge = computed(() => {
  const status = detail.value?.approveStatus
  switch (status) {
    case 'START':
    case 'PENDING':
    case 'IN_REVIEW':
      return {
        label: '查验中',
        classes: 'bg-yellow-500 text-white border-yellow-500'
      }
    case 'APPROVED':
      return {
        label: '已查验',
        classes: 'bg-green-500 text-white border-green-500'
      }
    case 'REJECTED':
    case 'CANCELED':
    case null:
    case undefined:
    case '':
      return {
        label: '未查验',
        classes: 'bg-warning-lighter text-warning-darker border-warning/30'
      }
    default:
      return {
        label: '-',
        classes: 'bg-foundation-2 text-foreground-2 border-outline-3'
      }
  }
})

const statusBanner = computed(() => {
  const d = detail.value
  if (!d) return null
  const reviewStatus = d.reviewStatus || 'DRAFT'
  if (reviewStatus === 'RETURNED') {
    return {
      title: '单据已被退回，请修改后重新提交审核',
      description: d.lastReturnComment
        ? `退回原因：${d.lastReturnComment}`
        : '请根据审批意见调整验收内容后再次送审',
      classes: 'bg-orange-50 border-orange-200 text-orange-800'
    }
  }
  if (reviewStatus === 'PENDING') {
    const stepName = d.currentStepName || '施工监理审核'
    return {
      title: `当前处于【${stepName}】节点，表单只读`,
      description: d.currentHandlerNames?.length
        ? `当前处理人：${d.currentHandlerNames.join('、')}`
        : undefined,
      classes: 'bg-blue-50 border-blue-200 text-blue-800'
    }
  }
  if (reviewStatus === 'APPROVED') {
    if (isAdminApprovedEditable.value) {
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
    title: isFormEditable.value ? '当前为草稿状态' : '当前为草稿状态（只读查看）',
    description: isFormEditable.value
      ? '可先保存草稿，或填写完成后提交审核'
      : '单据尚未提交审核',
    classes: 'bg-slate-50 border-slate-200 text-slate-700'
  }
})

// ── 3 节点流程进度与日志 ──
const getStepApproversText = (step: QualityAcceptanceFlowStep): string => {
  const names =
    step.approverNames?.filter(Boolean) ||
    step.approverUsers?.map((u) => u.name).filter(Boolean) ||
    step.approvers?.map((u) => u.name).filter(Boolean) ||
    step.handlers?.map((u) => u.name).filter(Boolean) ||
    []
  const fallbackNames =
    step.status === 'PENDING' && detail.value?.currentHandlerNames?.length
      ? detail.value.currentHandlerNames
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
  const d = detail.value
  const reviewStatus = d?.reviewStatus || 'DRAFT'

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

  const rawSteps = (d?.steps || []).filter(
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
            title: d?.currentStepName || '施工监理审核',
            subtitle: d?.currentHandlerNames?.length
              ? `审批人：${d.currentHandlerNames.join('、')}`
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

const detailActions = computed(() => detail.value?.actions || [])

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

const formatTimestamp = (value?: number | null) => {
  if (!value) return '-'
  const parsed = dayjs(value)
  return parsed.isValid() ? parsed.format('YYYY-MM-DD HH:mm') : '-'
}

// ── 表单校验与提交载荷构造（与 CreateDialog.vue 保持一致） ──
const validateForm = () => {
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

const buildValidatedPayload = (): QualityAcceptanceCreateInput | null => {
  formErrorMessage.value = ''
  const error = validateForm()
  if (error) {
    formErrorMessage.value = error
    notify('表单校验未通过', ToastNotificationType.Warning, error)
    return null
  }
  const workVolume = Number(workVolumeInput.value)
  if (Number.isNaN(workVolume)) {
    formErrorMessage.value = '工程量格式不正确'
    notify('表单校验未通过', ToastNotificationType.Warning, formErrorMessage.value)
    return null
  }
  const actualFinishDate = new Date(actualFinishDateInput.value).getTime()
  if (!actualFinishDate) {
    formErrorMessage.value = '结束时间格式不正确'
    notify('表单校验未通过', ToastNotificationType.Warning, formErrorMessage.value)
    return null
  }
  const hasPendingUploads =
    attachmentFieldRef.value?.hasPendingUploads() ||
    processAttachmentFieldRef.value?.hasPendingUploads()
  if (hasPendingUploads) {
    formErrorMessage.value = '附件上传中，请稍后再提交'
    notify('提示', ToastNotificationType.Warning, formErrorMessage.value)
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

const markAttachmentsInUse = () => {
  attachmentFieldRef.value?.markUploadsInUse()
  processAttachmentFieldRef.value?.markUploadsInUse()
}

// ── 业务操作：保存草稿 / 提交 / 管理员保存 / 审批 / 回退 / 删除 ──
const handleSaveDraft = async () => {
  if (!isFormEditable.value || isBusy.value) return
  const payload = buildValidatedPayload()
  if (!payload) return

  savingLoading.value = true
  try {
    markAttachmentsInUse()
    await $fetch(
      `${apiOrigin}/api/v1/projects/${
        props.projectId
      }/quality-acceptance/forms/${encodeURIComponent(props.formId)}`,
      {
        method: 'PUT',
        headers: buildAuthHeaders(),
        body: buildFormRestBody(payload)
      }
    )
    notify('保存成功', ToastNotificationType.Success)
    await loadDetail()
  } catch (error) {
    notify('保存失败', ToastNotificationType.Danger, getRestErrorMessage(error))
  } finally {
    savingLoading.value = false
  }
}

const handleAdminSaveClick = () => {
  if (!isAdminApprovedEditable.value || isBusy.value) return
  const payload = buildValidatedPayload()
  if (!payload) return

  openConfirmDialog({
    title: '确认保存修改吗？',
    text: '当前质量验收单已审批办结，管理员修改后将直接更新单据数据，确认保存吗？',
    confirmText: '确认保存',
    onConfirm: async () => {
      savingLoading.value = true
      try {
        markAttachmentsInUse()
        await $fetch(
          `${apiOrigin}/api/v1/projects/${
            props.projectId
          }/quality-acceptance/forms/${encodeURIComponent(props.formId)}`,
          {
            method: 'PUT',
            headers: buildAuthHeaders(),
            body: buildFormRestBody(payload)
          }
        )
        confirmOpen.value = false
        notify('保存修改成功', ToastNotificationType.Success)
        await loadDetail()
      } catch (error) {
        notify('保存修改失败', ToastNotificationType.Danger, getRestErrorMessage(error))
      } finally {
        savingLoading.value = false
      }
    }
  })
}

const handleSubmitClick = () => {
  if (!canSubmit.value || isBusy.value) return
  let validatedPayload: QualityAcceptanceCreateInput | null = null
  if (isFormEditable.value) {
    validatedPayload = buildValidatedPayload()
    if (!validatedPayload) return
  }

  const isResubmit = detail.value?.reviewStatus === 'RETURNED'
  openConfirmDialog({
    title: isResubmit ? '确认重新提交审核吗？' : '确认提交审核吗？',
    text: '提交后将进入审批流程，审批期间表单主体字段将锁定为只读，确认提交吗？',
    confirmText: isResubmit ? '确认重新提交' : '确认提交',
    onConfirm: async () => {
      submittingLoading.value = true
      try {
        if (isFormEditable.value && validatedPayload) {
          markAttachmentsInUse()
          await $fetch(
            `${apiOrigin}/api/v1/projects/${
              props.projectId
            }/quality-acceptance/forms/${encodeURIComponent(props.formId)}`,
            {
              method: 'PUT',
              headers: buildAuthHeaders(),
              body: buildFormRestBody(validatedPayload)
            }
          )
        }
        await $fetch(
          `${apiOrigin}/api/v1/projects/${
            props.projectId
          }/quality-acceptance/forms/${encodeURIComponent(props.formId)}/submit`,
          {
            method: 'POST',
            headers: buildAuthHeaders(),
            body: {}
          }
        )
        confirmOpen.value = false
        notify(
          isResubmit ? '重新提交审核成功' : '提交审核成功',
          ToastNotificationType.Success
        )
        await loadDetail()
      } catch (error) {
        notify('提交审核失败', ToastNotificationType.Danger, getRestErrorMessage(error))
      } finally {
        submittingLoading.value = false
      }
    }
  })
}

const handleApproveClick = () => {
  if (!canApprove.value || isBusy.value) return
  reviewActionError.value = ''
  const comment = reviewComment.value.trim()

  openConfirmDialog({
    title: '确认同意该质量验收单吗？',
    text: comment
      ? `确认审批通过吗？审核意见：“${comment}”`
      : '确认审批通过该质量验收单吗？',
    confirmText: '确认同意',
    onConfirm: async () => {
      approvingLoading.value = true
      try {
        await $fetch(
          `${apiOrigin}/api/v1/projects/${
            props.projectId
          }/quality-acceptance/forms/${encodeURIComponent(props.formId)}/approve`,
          {
            method: 'POST',
            headers: buildAuthHeaders(),
            body: {
              comment: comment || undefined
            }
          }
        )
        confirmOpen.value = false
        reviewComment.value = ''
        notify('审批通过成功', ToastNotificationType.Success)
        await loadDetail()
      } catch (error) {
        notify('审批通过失败', ToastNotificationType.Danger, getRestErrorMessage(error))
      } finally {
        approvingLoading.value = false
      }
    }
  })
}

const handleReturnClick = () => {
  if (!canApprove.value || isBusy.value) return
  reviewActionError.value = ''
  const comment = reviewComment.value.trim()
  if (!comment) {
    reviewActionError.value = '回退时必须填写审核意见'
    return
  }

  openConfirmDialog({
    title: '确认回退该质量验收单吗？',
    text: `回退后单据将退回给创建人修改并重新提交。审核意见：“${comment}”`,
    confirmText: '确认回退',
    onConfirm: async () => {
      returningLoading.value = true
      try {
        await $fetch(
          `${apiOrigin}/api/v1/projects/${
            props.projectId
          }/quality-acceptance/forms/${encodeURIComponent(props.formId)}/return`,
          {
            method: 'POST',
            headers: buildAuthHeaders(),
            body: {
              comment
            }
          }
        )
        confirmOpen.value = false
        reviewComment.value = ''
        notify('已回退修改', ToastNotificationType.Success)
        await loadDetail()
      } catch (error) {
        notify('回退失败', ToastNotificationType.Danger, getRestErrorMessage(error))
      } finally {
        returningLoading.value = false
      }
    }
  })
}

const handleDeleteClick = () => {
  if (!canDelete.value || isBusy.value) return
  const lot = detail.value?.inspectionLotNumber || '-'
  const part = detail.value?.acceptancePart || '-'

  openConfirmDialog({
    title: '确认删除质量验收单吗？',
    text: `检验批编号：${lot}，区域部位：${part}。删除后将无法恢复，确认删除吗？`,
    confirmText: '确认删除',
    onConfirm: async () => {
      deletingLoading.value = true
      try {
        await $fetch(
          `${apiOrigin}/api/v1/projects/${
            props.projectId
          }/quality-acceptance/forms/${encodeURIComponent(props.formId)}`,
          {
            method: 'DELETE',
            headers: buildAuthHeaders()
          }
        )
        confirmOpen.value = false
        notify('删除成功', ToastNotificationType.Success)
        await navigateTo(`/projects/${props.projectId}/quality-acceptance`)
      } catch (error) {
        notify('删除失败', ToastNotificationType.Danger, getRestErrorMessage(error))
      } finally {
        deletingLoading.value = false
      }
    }
  })
}

// ── 关联模型查看 ──
const associatedModelDrawerOpen = ref(false)

const effectiveBimEntries = computed<BimElementEntry[]>(() => {
  if (bimSelections.value.length) {
    return bimSelections.value.map((group) => ({
      modelId: group.modelId || '',
      applicationIds: [...group.applicationIds],
      bimIds: getGroupAlignedSerialCodes(group)
    }))
  }
  if (!isFormEditable.value && detail.value?.BIM?.length) {
    return detail.value.BIM
  }
  return []
})

const canViewAssociatedModel = computed(() =>
  effectiveBimEntries.value.some((entry) => {
    const modelId = (entry.modelId || '').trim()
    const bimIds = entry.bimIds || []
    const applicationIds = entry.applicationIds || []
    return Boolean(modelId) && (bimIds.length > 0 || applicationIds.length > 0)
  })
)

const associatedModelIds = computed(() =>
  Array.from(
    new Set(effectiveBimEntries.value.map((entry) => entry.modelId).filter(Boolean))
  )
)

const associatedBimIds = computed(() =>
  effectiveBimEntries.value
    .flatMap((entry) => entry.bimIds || [])
    .filter((id): id is string => Boolean(id))
)

const associatedApplicationIds = computed(() =>
  effectiveBimEntries.value.flatMap((entry) => entry.applicationIds || [])
)

const openAssociatedModelDrawer = () => {
  if (!canViewAssociatedModel.value) return
  associatedModelDrawerOpen.value = true
}

// ── 只读附件预览与下载 ──
const previewDialogOpen = ref(false)
const selectedPreviewAttachment = ref<Nullable<QualityAcceptanceAttachment>>(null)

const formatAttachmentFileSize = (size: number | null) =>
  size ? prettyFileSize(size) : '未知大小'

const openAttachmentPreview = (attachment: QualityAcceptanceAttachment) => {
  selectedPreviewAttachment.value = attachment
  previewDialogOpen.value = true
}

const handleDownloadAttachment = async (attachment: QualityAcceptanceAttachment) => {
  try {
    await download({
      blobId: attachment.id,
      fileName: attachment.fileName,
      projectId: props.projectId
    })
  } catch (err) {
    notify(
      '文件下载失败',
      ToastNotificationType.Danger,
      ensureError(err, '未知错误').message
    )
  }
}

const previewDialogButtons = computed((): LayoutDialogButton[] => {
  const buttons: LayoutDialogButton[] = []
  if (selectedPreviewAttachment.value && hasFunctionalPerm('quality-check:download')) {
    const att = selectedPreviewAttachment.value
    buttons.push({
      text: att.fileSize ? `下载 (${prettyFileSize(att.fileSize)})` : '下载',
      props: {
        iconLeft: ArrowDownTrayIcon,
        color: 'outline'
      },
      onClick: () => {
        void handleDownloadAttachment(att)
      }
    })
  }
  buttons.push({
    text: '关闭',
    props: { color: 'outline' },
    onClick: () => {
      previewDialogOpen.value = false
    }
  })
  return buttons
})

const handleBack = () => {
  void navigateTo(`/projects/${props.projectId}/quality-acceptance`)
}
</script>
