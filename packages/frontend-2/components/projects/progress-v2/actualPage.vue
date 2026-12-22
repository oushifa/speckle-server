<template>
  <div class="flex flex-col gap-4 text-foreground">
    <!-- Header with Title and Tabs -->
    <div
      class="flex flex-wrap items-center justify-between gap-3 border-b border-outline-2 pb-3"
    >
      <div class="flex items-center gap-6">
        <h1 class="text-heading-lg">进度管理</h1>
        <div class="flex items-center border-b border-outline-2">
          <button
            type="button"
            :class="[
              'px-4 py-2 text-body-sm font-medium transition-colors border-b-2',
              activeTab === 'actual'
                ? 'border-primary text-primary font-semibold'
                : 'border-transparent text-foreground-2 hover:text-foreground'
            ]"
            @click="activeTab = 'actual'"
          >
            进度管理
          </button>
          <button
            type="button"
            :class="[
              'px-4 py-2 text-body-sm font-medium transition-colors border-b-2',
              activeTab === 'milestone'
                ? 'border-primary text-primary font-semibold'
                : 'border-transparent text-foreground-2 hover:text-foreground'
            ]"
            @click="activeTab = 'milestone'"
          >
            里程碑管理
          </button>
        </div>
      </div>

      <!-- Actions -->
      <div class="flex flex-wrap items-center gap-3">
        <FormTextInput
          v-if="activeTab === 'actual'"
          v-model="actualSearchQuery"
          name="actual-search"
          placeholder="搜索任务名称/填报人..."
          :custom-icon="Search"
          color="foundation"
          class="w-64"
        />
        <FormTextInput
          v-else
          v-model="milestoneSearchQuery"
          name="milestone-search"
          placeholder="搜索里程碑/责任人..."
          :custom-icon="Search"
          color="foundation"
          class="w-64"
        />

        <FormButton
          v-if="
            activeTab === 'actual' &&
            (hasFunctionalPerm('actual-progress:export') ||
              hasFunctionalPerm('actual-progress:view'))
          "
          size="sm"
          color="outline"
          :icon-left="Download"
          :disabled="isLoadingActual || !actualRecords.length"
          @click="handleExportActualExcel"
        >
          导出 Excel
        </FormButton>
        <FormButton
          v-if="
            activeTab === 'actual' &&
            (hasFunctionalPerm('actual-progress:import') ||
              hasFunctionalPerm('actual-progress:create'))
          "
          size="sm"
          color="outline"
          :icon-left="Upload"
          :disabled="isImportingActualExcel"
          @click="triggerActualExcelImport"
        >
          {{ isImportingActualExcel ? '导入中...' : '导入 Excel' }}
        </FormButton>
        <input
          ref="actualImportInputRef"
          type="file"
          class="hidden"
          accept=".xlsx,.xls"
          aria-label="导入进度填报Excel文件"
          @change="handleActualExcelImportChange"
        />

        <FormButton
          v-if="activeTab === 'actual' && hasFunctionalPerm('actual-progress:create')"
          size="sm"
          color="primary"
          :icon-left="Plus"
          @click="openCreateActualDialog"
        >
          新增填报
        </FormButton>
        <FormButton
          v-else-if="
            activeTab === 'milestone' &&
            hasFunctionalPerm('milestone-management:create')
          "
          size="sm"
          color="primary"
          :icon-left="Plus"
          @click="openCreateMilestoneDialog"
        >
          新增里程碑
        </FormButton>
      </div>
    </div>

    <!-- ── Tab 1: 进度管理（实际填报记录） ── -->
    <div
      v-if="activeTab === 'actual'"
      class="bg-foundation rounded-lg shadow-sm border border-outline-2 overflow-hidden flex flex-col"
    >
      <div
        v-if="isLoadingActual"
        class="px-4 py-10 text-center text-body-sm text-foreground-2"
      >
        正在加载施工进度记录...
      </div>
      <div
        v-else-if="!actualRecords.length"
        class="px-4 py-10 text-center text-body-sm text-foreground-2"
      >
        暂无进度填报记录，请点击右上角新增。
      </div>
      <div
        v-else
        class="max-h-[calc(100dvh_-_18rem)] min-h-[12rem] overflow-auto overscroll-x-contain"
      >
        <table class="w-full text-left text-body-sm border-collapse">
          <thead class="sticky top-0 z-10 bg-foundation">
            <tr
              class="border-b border-outline-2 bg-foundation-page/50 text-foreground-2 font-medium"
            >
              <th class="py-3 px-4">施工任务名称</th>
              <th class="py-3 px-4">序号码</th>
              <th class="py-3 px-4 text-center">计划起止时间</th>
              <th class="py-3 px-4 text-center">实际起止时间</th>
              <th class="py-3 px-4 text-center">关联状态</th>
              <th class="py-3 px-4">备注说明</th>
              <th class="py-3 px-4">填报人</th>
              <th class="py-3 px-4">填报日期</th>
              <th class="py-3 px-4 text-right">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="rec in paginatedActualRecords"
              :key="rec.id"
              class="border-b border-outline-2 hover:bg-primary-muted/20 transition-colors"
            >
              <td class="py-3 px-4 font-medium text-foreground">
                {{ rec.taskName }}
              </td>
              <td class="py-3 px-4 text-foreground-2 text-body-xs font-mono">
                {{ rec.componentCode || getRecordComponentCodesText(rec) || '-' }}
              </td>
              <td class="py-3 px-4 text-foreground-2 text-body-xs text-center">
                {{ formatYmd(rec.planStartDate) }} ~ {{ formatYmd(rec.planEndDate) }}
              </td>
              <td class="py-3 px-4 text-foreground-2 text-body-xs text-center">
                {{ formatYmd(rec.actualStartDate) }} ~
                {{ formatYmd(rec.actualEndDate) }}
              </td>
              <td class="py-3 px-4 text-center">
                <button
                  v-if="getRecordBimCount(rec) > 0"
                  type="button"
                  class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded text-body-xs font-medium bg-success-lighter text-success-darker border border-success-lighter hover:bg-success/20 transition-colors cursor-pointer"
                  title="点击查看关联构件"
                  @click="openRowBimView(rec)"
                >
                  <Check class="w-3 h-3" />
                  <span>已关联 ({{ getRecordBimCount(rec) }}件)</span>
                </button>
                <span
                  v-else
                  class="inline-flex items-center px-2 py-0.5 rounded text-body-xs bg-foundation-page text-foreground-2 border border-outline-2"
                >
                  未关联
                </span>
              </td>
              <td class="py-3 px-4 text-foreground-2 text-body-xs max-w-xs truncate">
                {{ rec.remark || '-' }}
              </td>
              <td class="py-3 px-4 text-foreground-2">
                {{ rec.reporter || '-' }}
              </td>
              <td class="py-3 px-4 font-semibold text-primary">
                {{ rec.reportDate }}
              </td>
              <td class="py-3 px-4 text-right">
                <div class="flex items-center justify-end gap-1">
                  <button
                    type="button"
                    class="p-1.5 rounded text-foreground-2 hover:text-primary hover:bg-primary/10 transition-colors"
                    title="查看详情"
                    @click="openViewActualDialog(rec)"
                  >
                    <Eye class="h-4 w-4" />
                  </button>
                  <button
                    v-if="hasFunctionalPerm('actual-progress:edit')"
                    type="button"
                    class="p-1.5 rounded text-foreground-2 hover:text-primary hover:bg-primary/10 transition-colors"
                    title="编辑"
                    @click="openEditActualDialog(rec)"
                  >
                    <Pencil class="h-4 w-4" />
                  </button>
                  <button
                    v-if="hasFunctionalPerm('actual-progress:delete')"
                    type="button"
                    class="p-1.5 rounded text-foreground-2 hover:text-danger hover:bg-danger/10 transition-colors"
                    title="删除"
                    @click="promptDeleteActual(rec)"
                  >
                    <Trash2 class="h-4 w-4" />
                  </button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <CommonPagination
        v-if="!isLoadingActual && actualRecords.length > 0"
        v-model:page="actualCurrentPage"
        v-model:page-size="actualPageSize"
        :total="actualRecords.length"
      />
    </div>

    <!-- ── Tab 2: 里程碑管理 ── -->
    <div
      v-else-if="activeTab === 'milestone'"
      class="bg-foundation rounded-lg shadow-sm border border-outline-2 overflow-hidden flex flex-col"
    >
      <div
        v-if="isLoadingMilestones"
        class="px-4 py-10 text-center text-body-sm text-foreground-2"
      >
        正在加载里程碑...
      </div>
      <div
        v-else-if="!milestones.length"
        class="px-4 py-10 text-center text-body-sm text-foreground-2"
      >
        暂无里程碑数据，请点击右上角新增。
      </div>
      <div
        v-else
        class="max-h-[calc(100dvh_-_18rem)] min-h-[12rem] overflow-auto overscroll-x-contain"
      >
        <table class="w-full text-left text-body-sm border-collapse">
          <thead class="sticky top-0 z-10 bg-foundation">
            <tr
              class="border-b border-outline-2 bg-foundation-page/50 text-foreground-2 font-medium"
            >
              <th class="py-3 px-4">里程碑名称</th>
              <th class="py-3 px-4">计划开始时间</th>
              <th class="py-3 px-4">计划完成时间</th>
              <th class="py-3 px-4">实际开始时间</th>
              <th class="py-3 px-4">实际完成时间</th>
              <th class="py-3 px-4">当前状态</th>
              <th class="py-3 px-4">备注说明</th>
              <th class="py-3 px-4 text-center">标签</th>
              <th class="py-3 px-4 text-right">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="item in paginatedMilestones"
              :key="item.id"
              class="border-b border-outline-2 hover:bg-primary-muted/20 transition-colors"
            >
              <td class="py-3 px-4 font-semibold text-foreground">
                {{ item.taskName }}
              </td>
              <td class="py-3 px-4 text-foreground-2 text-body-xs">
                {{ formatYmd(item.plannedStart) }}
              </td>
              <td class="py-3 px-4 text-foreground-2 text-body-xs">
                {{ formatYmd(item.plannedEnd) }}
              </td>
              <td class="py-3 px-4 text-foreground-2 text-body-xs">
                {{ formatYmd(item.actualStart) }}
              </td>
              <td class="py-3 px-4 text-foreground-2 text-body-xs">
                {{ formatYmd(item.actualEnd) }}
              </td>
              <td class="py-3 px-4">
                <span
                  :class="[
                    'px-2 py-0.5 rounded text-body-xs font-medium',
                    item.status === '按期完成' || item.status === '已完成'
                      ? 'bg-success-lighter text-success-darker'
                      : item.status === '进行中'
                      ? 'bg-primary-muted text-primary'
                      : item.status === '已逾期'
                      ? 'bg-danger-lighter text-danger-darker'
                      : 'bg-foundation-page text-foreground-2 border border-outline-2'
                  ]"
                >
                  {{ item.status }}
                </span>
              </td>
              <td class="py-3 px-4 text-foreground-2 text-body-xs max-w-xs truncate">
                {{ item.remark || '-' }}
              </td>
              <td class="py-3 px-4 text-foreground-2">
                <div class="flex items-center justify-center gap-3">
                  <!-- 关键工序 -->
                  <button
                    type="button"
                    :title="
                      item.tags?.includes('key') ? '取消关键工序' : '标记为关键工序'
                    "
                    class="flex items-center gap-1 px-2 py-1 rounded transition-colors text-xs border"
                    :class="
                      item.tags?.includes('key')
                        ? 'bg-danger/10 text-danger border-danger/40'
                        : 'bg-foundation-page text-foreground-3 border-outline-2 hover:text-foreground-2'
                    "
                    @click="toggleMilestoneTag(item, 'key')"
                  >
                    <Star
                      class="w-3.5 h-3.5"
                      :class="item.tags?.includes('key') ? 'fill-current' : ''"
                    />
                    <span class="whitespace-nowrap">关键工序</span>
                  </button>
                  <!-- 里程碑 -->
                  <button
                    type="button"
                    :title="
                      item.tags?.includes('milestone') ? '取消里程碑' : '标记为里程碑'
                    "
                    class="flex items-center gap-1 px-2 py-1 rounded transition-colors text-xs border"
                    :class="
                      item.tags?.includes('milestone')
                        ? 'bg-primary/10 text-primary border-primary/40'
                        : 'bg-foundation-page text-foreground-3 border-outline-2 hover:text-foreground-2'
                    "
                    @click="toggleMilestoneTag(item, 'milestone')"
                  >
                    <Flag
                      class="w-3.5 h-3.5"
                      :class="item.tags?.includes('milestone') ? 'fill-current' : ''"
                    />
                    <span class="whitespace-nowrap">里程碑</span>
                  </button>
                </div>
              </td>
              <td class="py-3 px-4 text-right">
                <div class="flex items-center justify-end gap-1">
                  <button
                    v-if="hasFunctionalPerm('milestone-management:edit')"
                    type="button"
                    class="p-1.5 rounded text-foreground-2 hover:text-primary hover:bg-primary/10 transition-colors"
                    title="编辑"
                    @click="openEditMilestoneDialog(item)"
                  >
                    <Pencil class="h-4 w-4" />
                  </button>
                  <button
                    v-if="hasFunctionalPerm('milestone-management:delete')"
                    type="button"
                    class="p-1.5 rounded text-foreground-2 hover:text-danger hover:bg-danger/10 transition-colors"
                    title="删除"
                    @click="promptDeleteMilestone(item)"
                  >
                    <Trash2 class="h-4 w-4" />
                  </button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <CommonPagination
        v-if="!isLoadingMilestones && milestones.length > 0"
        v-model:page="milestoneCurrentPage"
        v-model:page-size="milestonePageSize"
        :total="milestones.length"
      />
    </div>

    <!-- ── 弹窗 1: 新增/编辑进度情况 ── -->
    <LayoutDialog
      v-model:open="actualDialogOpen"
      :title="editingActualRecord ? '编辑进度情况' : '新增进度情况'"
      max-width="xl"
    >
      <form class="space-y-4 py-1" @submit.prevent="handleSaveActual">
        <!-- 任务名称 -->
        <div class="space-y-1.5">
          <div class="block text-body-xs font-medium text-foreground-2">
            任务名称
            <span class="text-danger">*</span>
          </div>
          <FormTextInput
            v-model="actualForm.taskName"
            name="actual-taskName"
            placeholder="请输入任务名称"
            color="foundation"
            required
          />
        </div>

        <!-- 序号码 + 从BIM模型中选择构件 -->
        <div class="space-y-1.5">
          <div class="block text-body-xs font-medium text-foreground-2">序号码</div>
          <FormTextInput
            v-model="actualForm.componentCode"
            name="actual-componentCode"
            placeholder="请输入序号码（需要时可手动填写）"
            color="foundation"
          />

          <!-- 从BIM模型中选择构件 -->
          <CommonModelObjectMultiModelSelectDrawer
            v-if="actualDialogOpen"
            v-model:selections="actualFormSelections"
            :project-id="projectId"
            @update:selections="onActualFormSelectionsChange"
          >
            <template #trigger="{ open }">
              <button
                type="button"
                class="flex items-center justify-center gap-2 w-full h-9 px-3 rounded-md border border-dashed border-outline-2 text-body-xs text-foreground-2 hover:bg-primary-muted/20 transition-colors"
                @click="open"
              >
                <Box class="w-4 h-4 shrink-0 text-primary" />
                <span>
                  {{
                    actualFormSelectedCount > 0
                      ? `已选 ${actualFormSelectedCount} 个模型构件`
                      : '从BIM模型中选择构件'
                  }}
                </span>
              </button>
            </template>
          </CommonModelObjectMultiModelSelectDrawer>

          <!-- 已选 BIM 序号码标签 -->
          <div v-if="actualFormPickedCodes.length > 0" class="flex flex-wrap gap-1.5">
            <span
              v-for="code in actualFormPickedCodes"
              :key="code"
              class="inline-flex items-center gap-1 px-2 py-0.5 rounded text-body-xs bg-primary/10 text-primary border border-primary/30 font-mono"
            >
              {{ code }}
              <button
                type="button"
                class="hover:opacity-75"
                :title="'移除 ' + code"
                @click="removePickedComponent(code)"
              >
                <X class="w-3 h-3" />
              </button>
            </span>
          </div>
        </div>

        <!-- 计划开始时间 + 计划结束时间 -->
        <div class="grid grid-cols-2 gap-3">
          <div class="space-y-1.5">
            <div class="block text-body-xs font-medium text-foreground-2">
              计划开始时间
            </div>
            <FormTextInput
              v-model="actualForm.planStartDate"
              name="actual-planStart"
              type="date"
              color="foundation"
            />
          </div>
          <div class="space-y-1.5">
            <div class="block text-body-xs font-medium text-foreground-2">
              计划结束时间
            </div>
            <FormTextInput
              v-model="actualForm.planEndDate"
              name="actual-planEnd"
              type="date"
              color="foundation"
            />
          </div>
        </div>

        <!-- 实际开始时间 + 实际结束时间 -->
        <div class="grid grid-cols-2 gap-3">
          <div class="space-y-1.5">
            <div class="block text-body-xs font-medium text-foreground-2">
              实际开始时间
            </div>
            <FormTextInput
              v-model="actualForm.actualStartDate"
              name="actual-actualStart"
              type="date"
              color="foundation"
            />
          </div>
          <div class="space-y-1.5">
            <div class="block text-body-xs font-medium text-foreground-2">
              实际结束时间
            </div>
            <FormTextInput
              v-model="actualForm.actualEndDate"
              name="actual-actualEnd"
              type="date"
              color="foundation"
            />
          </div>
        </div>

        <!-- 构件类型 -->
        <div class="space-y-1.5">
          <label
            for="actual-component-type"
            class="block text-body-xs font-medium text-foreground-2"
          >
            构件类型
          </label>
          <select
            id="actual-component-type"
            :value="actualForm.componentType"
            aria-label="构件类型"
            class="h-9 w-full rounded-md border border-outline-3 bg-foundation px-3 text-body-sm text-foreground focus:border-primary focus:outline-none"
            @change="onComponentTypeChange(($event.target as HTMLSelectElement).value)"
          >
            <option value="">请选择构件类型</option>
            <option
              v-for="typeOption in componentTypeOptions"
              :key="typeOption"
              :value="typeOption"
            >
              {{ typeOption }}
            </option>
          </select>
        </div>

        <!-- 工序 -->
        <div class="space-y-2">
          <div class="flex items-center justify-between gap-3">
            <div class="text-body-xs font-medium text-foreground-2">工序</div>
            <FormButton
              size="sm"
              color="outline"
              type="button"
              :icon-left="Plus"
              @click="addProcedureRow"
            >
              添加工序
            </FormButton>
          </div>

          <div
            v-if="actualFormProcedures.length > 0"
            class="rounded-lg border border-outline-3 overflow-x-auto"
          >
            <table class="w-full text-left border-collapse min-w-[640px]">
              <thead>
                <tr
                  class="border-b border-outline-3 bg-foundation-page/70 text-foreground-2 text-body-xs font-medium"
                >
                  <th class="py-2 px-2.5 w-40">工序名称</th>
                  <th class="py-2 px-2.5 w-44">实际开始时间</th>
                  <th class="py-2 px-2.5 w-44">实际结束时间</th>
                  <th class="py-2 px-2.5">备注</th>
                  <th class="py-2 px-2.5 text-center w-14">操作</th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="(proc, idx) in actualFormProcedures"
                  :key="proc.id"
                  class="border-b last:border-b-0 border-outline-2 bg-foundation"
                >
                  <td class="py-2 px-2.5">
                    <div
                      v-if="
                        actualForm.componentType &&
                        getProcedureOptionsForRow(proc.procedureName).length === 0
                      "
                      class="h-8 px-2 flex items-center rounded border border-outline-3 text-body-xs text-foreground-2 bg-foundation-page/50"
                    >
                      该类型未配置工序
                    </div>
                    <FormSelectBase
                      v-else
                      :model-value="getProcedureSelectValue(proc.procedureName)"
                      :items="getProcedureSelectItems(proc.procedureName)"
                      :name="`actual-proc-${proc.id}`"
                      label="工序名称"
                      :show-label="false"
                      :disabled="!actualForm.componentType"
                      :placeholder="
                        actualForm.componentType ? '请选择工序' : '请先选择构件类型'
                      "
                      by="value"
                      size="base"
                      mount-menu-on-body
                      fit-content
                      class="w-full"
                      @update:model-value="onProcedureNameChange(proc, $event)"
                    >
                      <template #nothing-selected>
                        <span class="block truncate text-body-xs">
                          {{
                            actualForm.componentType ? '请选择工序' : '请先选择构件类型'
                          }}
                        </span>
                      </template>
                      <template #something-selected="{ value }">
                        <span class="block truncate text-body-xs text-foreground">
                          {{ getProcedureSelectedLabel(value) }}
                        </span>
                      </template>
                      <template #option="{ item }">
                        <span class="block truncate text-body-xs">
                          {{ (item as ProcedureSelectOption)?.label }}
                        </span>
                      </template>
                    </FormSelectBase>
                  </td>
                  <td class="py-2 px-2.5">
                    <input
                      v-model="proc.actualStartDate"
                      type="datetime-local"
                      :aria-label="`第 ${idx + 1} 行实际开始时间`"
                      class="h-8 w-full rounded border border-outline-3 bg-foundation px-2 text-body-xs text-foreground focus:border-primary focus:outline-none"
                    />
                  </td>
                  <td class="py-2 px-2.5">
                    <input
                      v-model="proc.actualEndDate"
                      type="datetime-local"
                      :aria-label="`第 ${idx + 1} 行实际结束时间`"
                      class="h-8 w-full rounded border border-outline-3 bg-foundation px-2 text-body-xs text-foreground focus:border-primary focus:outline-none"
                    />
                  </td>
                  <td class="py-2 px-2.5">
                    <input
                      v-model="proc.remark"
                      type="text"
                      placeholder="请输入备注"
                      :aria-label="`第 ${idx + 1} 行工序备注`"
                      class="h-8 w-full rounded border border-outline-3 bg-foundation px-2 text-body-xs text-foreground placeholder:text-foreground-2/60 focus:border-primary focus:outline-none"
                    />
                  </td>
                  <td class="py-2 px-2.5 text-center">
                    <button
                      type="button"
                      class="p-1.5 rounded text-danger hover:bg-danger/10 transition-colors"
                      :aria-label="`删除工序 ${idx + 1}`"
                      title="删除工序"
                      @click="removeProcedureRow(proc.id)"
                    >
                      <Trash2 class="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <!-- 备注 -->
        <div class="space-y-1.5">
          <div class="block text-body-xs font-medium text-foreground-2">备注</div>
          <FormTextInput
            v-model="actualForm.remark"
            name="actual-remark"
            placeholder="可选"
            color="foundation"
          />
        </div>

        <!-- 上传人 + 上传时间 -->
        <div class="grid grid-cols-2 gap-3">
          <div class="space-y-1.5">
            <div class="block text-body-xs font-medium text-foreground-2">上传人</div>
            <FormTextInput
              v-model="actualForm.reporter"
              name="actual-reporter"
              placeholder="请输入上传人"
              color="foundation"
            />
          </div>
          <div class="space-y-1.5">
            <div class="block text-body-xs font-medium text-foreground-2">上传时间</div>
            <FormTextInput
              v-model="actualForm.reportDate"
              name="actual-reportDate"
              type="date"
              color="foundation"
            />
          </div>
        </div>

        <div class="flex justify-end gap-2 pt-2 border-t border-outline-2">
          <FormButton color="outline" type="button" @click="actualDialogOpen = false">
            取消
          </FormButton>
          <FormButton
            color="primary"
            type="submit"
            :disabled="isSavingActual || !actualForm.taskName"
          >
            {{ isSavingActual ? '保存中...' : '保存' }}
          </FormButton>
        </div>
      </form>
    </LayoutDialog>

    <!-- ── 弹窗 3: 查看进度情况详情 ── -->
    <LayoutDialog
      v-model:open="viewActualDialogOpen"
      title="进度情况详情"
      max-width="lg"
    >
      <div v-if="viewingActualRecord" class="space-y-4 py-2 text-body-sm">
        <!-- 任务名称 -->
        <div class="space-y-1">
          <div class="text-body-xs font-medium text-foreground-2">施工任务名称</div>
          <div
            class="font-medium text-foreground bg-foundation-page px-3 py-2 rounded-md border border-outline-3"
          >
            {{ viewingActualRecord.taskName || '-' }}
          </div>
        </div>

        <!-- 序号码 -->
        <div class="space-y-1">
          <div class="text-body-xs font-medium text-foreground-2">序号码</div>
          <div
            class="font-mono text-foreground-2 bg-foundation-page px-3 py-2 rounded-md border border-outline-3 break-all"
          >
            {{
              viewingActualRecord.componentCode ||
              getRecordComponentCodesText(viewingActualRecord) ||
              '-'
            }}
          </div>
        </div>

        <!-- 计划起止时间 -->
        <div class="grid grid-cols-2 gap-3">
          <div class="space-y-1">
            <div class="text-body-xs font-medium text-foreground-2">计划开始时间</div>
            <div
              class="text-foreground bg-foundation-page px-3 py-2 rounded-md border border-outline-3 text-body-xs"
            >
              {{ formatYmd(viewingActualRecord.planStartDate) }}
            </div>
          </div>
          <div class="space-y-1">
            <div class="text-body-xs font-medium text-foreground-2">计划结束时间</div>
            <div
              class="text-foreground bg-foundation-page px-3 py-2 rounded-md border border-outline-3 text-body-xs"
            >
              {{ formatYmd(viewingActualRecord.planEndDate) }}
            </div>
          </div>
        </div>

        <!-- 实际起止时间 -->
        <div class="grid grid-cols-2 gap-3">
          <div class="space-y-1">
            <div class="text-body-xs font-medium text-foreground-2">实际开始时间</div>
            <div
              class="text-foreground bg-foundation-page px-3 py-2 rounded-md border border-outline-3 text-body-xs"
            >
              {{ formatYmd(viewingActualRecord.actualStartDate) }}
            </div>
          </div>
          <div class="space-y-1">
            <div class="text-body-xs font-medium text-foreground-2">实际结束时间</div>
            <div
              class="text-foreground bg-foundation-page px-3 py-2 rounded-md border border-outline-3 text-body-xs"
            >
              {{ formatYmd(viewingActualRecord.actualEndDate) }}
            </div>
          </div>
        </div>

        <!-- 构件类型 -->
        <div class="space-y-1">
          <div class="text-body-xs font-medium text-foreground-2">构件类型</div>
          <div
            class="text-foreground bg-foundation-page px-3 py-2 rounded-md border border-outline-3 text-body-xs"
          >
            {{ viewingActualRecord.componentType || '-' }}
          </div>
        </div>

        <!-- 工序 -->
        <div class="space-y-1.5">
          <div class="text-body-xs font-medium text-foreground-2">工序</div>
          <div
            v-if="viewingActualRecord.procedures?.length"
            class="rounded-lg border border-outline-3 overflow-x-auto"
          >
            <table class="w-full text-left border-collapse text-body-xs">
              <thead>
                <tr
                  class="border-b border-outline-3 bg-foundation-page text-foreground-2 font-medium"
                >
                  <th class="py-2 px-3">工序名称</th>
                  <th class="py-2 px-3 text-center">实际开始时间</th>
                  <th class="py-2 px-3 text-center">实际结束时间</th>
                  <th class="py-2 px-3">备注</th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="(proc, idx) in viewingActualRecord.procedures"
                  :key="proc.id || idx"
                  class="border-b last:border-b-0 border-outline-2 bg-foundation text-foreground"
                >
                  <td class="py-2 px-3">{{ proc.procedureName || '-' }}</td>
                  <td class="py-2 px-3 text-center tabular-nums">
                    {{ formatProcedureDateTime(proc.actualStartDate) }}
                  </td>
                  <td class="py-2 px-3 text-center tabular-nums">
                    {{ formatProcedureDateTime(proc.actualEndDate) }}
                  </td>
                  <td class="py-2 px-3">{{ proc.remark || '-' }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div
            v-else
            class="text-foreground-2 bg-foundation-page px-3 py-2 rounded-md border border-outline-3 text-body-xs"
          >
            暂无工序
          </div>
        </div>

        <!-- BIM关联状态 -->
        <div class="space-y-1">
          <div class="text-body-xs font-medium text-foreground-2">BIM模型关联</div>
          <div
            class="flex items-center justify-between bg-foundation-page px-3 py-2 rounded-md border border-outline-3"
          >
            <div class="flex items-center gap-2">
              <span
                v-if="getRecordBimCount(viewingActualRecord) > 0"
                class="inline-flex items-center gap-1 px-2 py-0.5 rounded text-body-xs font-medium bg-success-lighter text-success-darker border border-success-lighter"
              >
                <Check class="w-3 h-3" />
                已关联 {{ getRecordBimCount(viewingActualRecord) }} 个模型构件
              </span>
              <span v-else class="text-foreground-2 text-body-xs">未关联模型构件</span>
            </div>
            <button
              v-if="getRecordBimCount(viewingActualRecord) > 0"
              type="button"
              class="inline-flex items-center gap-1 text-primary text-body-xs hover:underline cursor-pointer"
              @click="openRowBimView(viewingActualRecord)"
            >
              <Box class="w-3.5 h-3.5" />
              <span>查看关联构件</span>
            </button>
          </div>
        </div>

        <!-- 填报人 & 填报时间 -->
        <div class="grid grid-cols-2 gap-3">
          <div class="space-y-1">
            <div class="text-body-xs font-medium text-foreground-2">填报人</div>
            <div
              class="text-foreground bg-foundation-page px-3 py-2 rounded-md border border-outline-3 text-body-xs"
            >
              {{ viewingActualRecord.reporter || '-' }}
            </div>
          </div>
          <div class="space-y-1">
            <div class="text-body-xs font-medium text-foreground-2">填报日期</div>
            <div
              class="text-foreground bg-foundation-page px-3 py-2 rounded-md border border-outline-3 text-body-xs"
            >
              {{ viewingActualRecord.reportDate || '-' }}
            </div>
          </div>
        </div>

        <!-- 备注 -->
        <div class="space-y-1">
          <div class="text-body-xs font-medium text-foreground-2">备注说明</div>
          <div
            class="text-foreground-2 bg-foundation-page px-3 py-2 rounded-md border border-outline-3 min-h-[48px] whitespace-pre-wrap text-body-xs"
          >
            {{ viewingActualRecord.remark || '无' }}
          </div>
        </div>

        <div class="flex justify-end gap-2 pt-2 border-t border-outline-2">
          <FormButton color="outline" @click="viewActualDialogOpen = false">
            关闭
          </FormButton>
          <FormButton
            @click="
              () => {
                const rec = viewingActualRecord
                viewActualDialogOpen = false
                if (rec) openEditActualDialog(rec)
              }
            "
          >
            编辑
          </FormButton>
        </div>
      </div>
    </LayoutDialog>

    <!-- ── 弹窗 2: 新增/编辑里程碑 ── -->
    <LayoutDialog
      v-model:open="milestoneDialogOpen"
      :title="editingMilestone ? '编辑里程碑' : '新增里程碑'"
      max-width="md"
    >
      <form class="space-y-4 py-1" @submit.prevent="handleSaveMilestone">
        <!-- 任务名称 -->
        <div class="space-y-1.5">
          <div class="block text-body-xs font-medium text-foreground-2">
            任务名称
            <span class="text-danger">*</span>
          </div>
          <FormTextInput
            v-model="milestoneForm.taskName"
            name="ms-taskName"
            placeholder="请输入任务名称"
            color="foundation"
            required
          />
        </div>

        <!-- 计划开始时间 + 计划结束时间 -->
        <div class="grid grid-cols-2 gap-3">
          <div class="space-y-1.5">
            <div class="block text-body-xs font-medium text-foreground-2">
              计划开始时间
            </div>
            <FormTextInput
              v-model="milestoneForm.plannedStart"
              name="ms-planStart"
              type="date"
              color="foundation"
            />
          </div>
          <div class="space-y-1.5">
            <div class="block text-body-xs font-medium text-foreground-2">
              计划结束时间
            </div>
            <FormTextInput
              v-model="milestoneForm.plannedEnd"
              name="ms-planEnd"
              type="date"
              color="foundation"
            />
          </div>
        </div>

        <!-- 实际开始时间 + 实际结束时间 -->
        <div class="grid grid-cols-2 gap-3">
          <div class="space-y-1.5">
            <div class="block text-body-xs font-medium text-foreground-2">
              实际开始时间
            </div>
            <FormTextInput
              v-model="milestoneForm.actualStart"
              name="ms-actStart"
              type="date"
              color="foundation"
            />
          </div>
          <div class="space-y-1.5">
            <div class="block text-body-xs font-medium text-foreground-2">
              实际结束时间
            </div>
            <FormTextInput
              v-model="milestoneForm.actualEnd"
              name="ms-actEnd"
              type="date"
              color="foundation"
            />
          </div>
        </div>

        <!-- 当前状态（下拉单选） -->
        <div class="space-y-1.5">
          <div class="block text-body-xs font-medium text-foreground-2">当前状态</div>
          <FormSelectBase
            v-model="milestoneStatusSelection"
            :items="milestoneStatusOptions"
            name="ms-status"
            label="当前状态"
            :show-label="false"
            placeholder="请选择当前状态"
            by="value"
            class="w-full"
          >
            <template #something-selected="{ value }">
              <span class="truncate text-foreground">
                {{ (value as any)?.label || '请选择当前状态' }}
              </span>
            </template>
            <template #option="{ item }">
              <span class="truncate">{{ (item as any)?.label }}</span>
            </template>
          </FormSelectBase>
        </div>

        <!-- 备注 -->
        <div class="space-y-1.5">
          <div class="block text-body-xs font-medium text-foreground-2">备注</div>
          <FormTextInput
            v-model="milestoneForm.remark"
            name="ms-remark"
            placeholder="可选"
            color="foundation"
          />
        </div>

        <!-- 标签：关键工序 / 里程碑 -->
        <div class="space-y-1.5">
          <div class="block text-body-xs font-medium text-foreground-2">标签</div>
          <div class="flex items-center gap-3">
            <button
              type="button"
              :class="[
                'flex items-center gap-2 px-3 py-2 rounded-lg transition-colors text-sm border',
                milestoneForm.isKey
                  ? 'bg-danger/10 text-danger border-danger/50'
                  : 'bg-foundation-page text-foreground-3 border-outline-2 hover:text-foreground-2'
              ]"
              @click="milestoneForm.isKey = !milestoneForm.isKey"
            >
              <Star :class="['w-4 h-4', milestoneForm.isKey ? 'fill-current' : '']" />
              <span class="whitespace-nowrap">关键工序</span>
            </button>
            <button
              type="button"
              :class="[
                'flex items-center gap-2 px-3 py-2 rounded-lg transition-colors text-sm border',
                milestoneForm.isMilestone
                  ? 'bg-primary/10 text-primary border-primary/50'
                  : 'bg-foundation-page text-foreground-3 border-outline-2 hover:text-foreground-2'
              ]"
              @click="milestoneForm.isMilestone = !milestoneForm.isMilestone"
            >
              <Flag
                :class="['w-4 h-4', milestoneForm.isMilestone ? 'fill-current' : '']"
              />
              <span class="whitespace-nowrap">里程碑</span>
            </button>
          </div>
        </div>

        <div class="flex justify-end gap-2 pt-2 border-t border-outline-2">
          <FormButton
            color="outline"
            type="button"
            @click="milestoneDialogOpen = false"
          >
            取消
          </FormButton>
          <FormButton
            color="primary"
            type="submit"
            :disabled="isSavingMilestone || !milestoneForm.taskName"
          >
            {{ isSavingMilestone ? '保存中...' : '保存' }}
          </FormButton>
        </div>
      </form>
    </LayoutDialog>

    <!-- ── 列表行 BIM 关联查看抽屉（只读，按需挂载） ── -->
    <LayoutDrawer
      v-if="activeRowForBimView"
      v-model:open="rowBimViewDrawerOpen"
      placement="right"
      width="95%"
      body-classes="p-4"
      @update:open="onRowBimViewOpenChange"
    >
      <template #title>
        关联构件查看
        <span v-if="activeRowForBimView" class="text-body-sm text-foreground-2">
          | {{ activeRowForBimView.taskName }}
        </span>
      </template>
      <div class="flex flex-col gap-3 h-[88vh]">
        <!-- 关联构件序号码清单 -->
        <div class="shrink-0 rounded-lg border border-outline-2 bg-foundation-page p-3">
          <div class="text-body-sm font-medium text-foreground">
            已关联 {{ rowBimViewCount }} 个构件（{{ rowBimViewModelCount }} 个模型）
          </div>
          <div v-if="rowBimViewCodes.length" class="mt-2 flex flex-wrap gap-1.5">
            <span
              v-for="code in rowBimViewCodes"
              :key="code"
              class="inline-flex items-center px-2 py-0.5 rounded text-body-xs bg-primary/10 text-primary border border-primary/30 font-mono"
            >
              {{ code }}
            </span>
          </div>
          <div v-else class="mt-2 text-body-xs text-foreground-2">未解析到序号码</div>
          <div
            v-if="rowBimViewMissingCodeCount > 0"
            class="mt-2 text-body-3xs text-foreground-2"
          >
            另有
            {{ rowBimViewMissingCodeCount }}
            个构件未解析到序号码，可在右侧属性面板查看详情
          </div>
        </div>
        <!-- 只读 Viewer：高亮已关联构件 -->
        <div class="relative grow min-h-0">
          <CommonModelPropsViewer
            v-if="rowBimViewModelIds.length"
            :project-id="projectId"
            :model-ids="rowBimViewModelIds"
            :filter-application-ids="rowBimViewApplicationIds"
          />
          <div v-else class="flex h-full items-center justify-center text-foreground-2">
            未找到关联模型
          </div>
        </div>
      </div>
    </LayoutDrawer>

    <!-- ── 二次确认删除弹窗 (CommonConfirmDialog) ── -->
    <CommonConfirmDialog
      v-model:open="showDeleteConfirm"
      :title="deleteConfirmTitle"
      :text="deleteConfirmText"
      confirm-button-text="确认删除"
      cancel-button-text="取消"
      confirm-button-color="danger"
      @confirm="executeDelete"
    />

    <!-- ── 构件重复录入拦截弹窗 (CommonConfirmDialog) ── -->
    <CommonConfirmDialog
      v-model:open="showDuplicateAlert"
      title="构件重复录入拦截"
      :text="duplicateAlertText"
      confirm-text="我知道了"
      @confirm="showDuplicateAlert = false"
    />
  </div>
</template>

<script setup lang="ts">
import {
  Plus,
  Search,
  Box,
  Eye,
  Pencil,
  Trash2,
  Star,
  Flag,
  Check,
  X,
  Download,
  Upload
} from 'lucide-vue-next'
import { ToastNotificationType, useGlobalToast } from '~/lib/common/composables/toast'
import { CommonConfirmDialog } from '#components'
import { useCustomPermissions } from '~/lib/auth/composables/customPermissions'
import {
  listProgressV2ActualRecords,
  createProgressV2ActualRecord,
  updateProgressV2ActualRecord,
  deleteProgressV2ActualRecord,
  listProgressV2Milestones,
  createProgressV2Milestone,
  updateProgressV2Milestone,
  deleteProgressV2Milestone,
  getProgressV2ActualRecordsExportUrl,
  importProgressV2ActualRecordsFromExcel,
  type ProgressV2ActualProcedure,
  type ProgressV2ActualRecord,
  type ProgressV2Milestone
} from '~/lib/projects/api/progress-v2'
import { getComponentProcedureOptions } from '~/lib/projects/api/component-procedure'

const route = useRoute()
const projectId = computed(() => {
  const id = route.params.id
  return typeof id === 'string' ? id : ''
})

const apiOrigin = useApiOrigin()
const { triggerNotification } = useGlobalToast()
const { hasFunctionalPerm } = useCustomPermissions()

const activeTab = ref<'actual' | 'milestone'>('actual')

// ── 通用工具函数 ──
const formatYmd = (value?: string | null) => {
  if (!value) return '-'
  return value.slice(0, 10)
}

type ModelObjectGroup = {
  modelId: string
  applicationIds?: string[]
  componentCodes?: string[]
}

const getRecordBimCount = (rec: ProgressV2ActualRecord) => {
  if (!rec.BIM) return 0
  try {
    const raw = rec.BIM
    const list = (
      Array.isArray(raw) ? raw : typeof raw === 'string' ? JSON.parse(raw) : []
    ) as ModelObjectGroup[]
    if (!Array.isArray(list)) return 0
    return list.reduce(
      (total: number, g: ModelObjectGroup) => total + (g.applicationIds?.length || 0),
      0
    )
  } catch {
    return 0
  }
}

const getRecordSelections = (
  rec: ProgressV2ActualRecord
): Array<{ modelId: string; applicationIds: string[]; componentCodes?: string[] }> => {
  if (!rec.BIM) return []
  try {
    const raw = rec.BIM
    const list = (
      Array.isArray(raw) ? raw : typeof raw === 'string' ? JSON.parse(raw) : []
    ) as Array<{ modelId: string; applicationIds: string[]; componentCodes?: string[] }>
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

// 汇总记录关联的构件的序号码（用于列表「序号码」列在无手填编码时回退展示）
const getRecordComponentCodesText = (rec: ProgressV2ActualRecord) => {
  const groups = getRecordSelections(rec)
  return groups
    .flatMap((g) => g.componentCodes || [])
    .filter((c) => c && c.trim())
    .join(', ')
}

// ── 列表行级 BIM 关联查看（只读） ──
const activeRowForBimView = ref<ProgressV2ActualRecord | null>(null)
const rowBimViewDrawerOpen = ref(false)

const openRowBimView = (rec: ProgressV2ActualRecord) => {
  activeRowForBimView.value = rec
  rowBimViewDrawerOpen.value = true
}

const onRowBimViewOpenChange = (isOpen: boolean) => {
  if (!isOpen) activeRowForBimView.value = null
}

const rowBimViewGroups = computed<ModelObjectGroup[]>(() =>
  activeRowForBimView.value ? getRecordSelections(activeRowForBimView.value) : []
)

const rowBimViewModelIds = computed<string[]>(() =>
  Array.from(new Set(rowBimViewGroups.value.map((g) => g.modelId).filter(Boolean)))
)

const rowBimViewApplicationIds = computed<string[]>(() =>
  rowBimViewGroups.value.flatMap((g) => g.applicationIds || [])
)

const rowBimViewCodes = computed<string[]>(() => {
  const seen = new Set<string>()
  const result: string[] = []
  rowBimViewGroups.value.forEach((g) => {
    ;(g.componentCodes || []).forEach((code) => {
      const normalized = code.trim()
      if (normalized && !seen.has(normalized)) {
        seen.add(normalized)
        result.push(normalized)
      }
    })
  })
  return result
})

const rowBimViewCount = computed(() =>
  rowBimViewGroups.value.reduce(
    (total, g) => total + (g.applicationIds?.length || 0),
    0
  )
)

const rowBimViewModelCount = computed(() => rowBimViewModelIds.value.length)

// 已选构件中有多少未解析到序号码（按条数估算）
const rowBimViewMissingCodeCount = computed(() => {
  const codeEntries = rowBimViewGroups.value.reduce(
    (total, g) => total + (g.componentCodes?.length || 0),
    0
  )
  return Math.max(0, rowBimViewCount.value - codeEntries)
})

// ── 进度管理（实际填报） ──
const isLoadingActual = ref(false)
const actualRecords = ref<ProgressV2ActualRecord[]>([])
const actualSearchQuery = ref('')
const actualDialogOpen = ref(false)
const editingActualRecord = ref<ProgressV2ActualRecord | null>(null)
const isSavingActual = ref(false)

const actualImportInputRef = ref<HTMLInputElement | null>(null)
const isImportingActualExcel = ref(false)

// ── 进度管理分页 ──
const actualCurrentPage = ref(1)
const actualPageSize = ref(20)
const actualTotalPages = computed(() =>
  Math.max(1, Math.ceil(actualRecords.value.length / Number(actualPageSize.value || 1)))
)
const paginatedActualRecords = computed(() => {
  const start = (actualCurrentPage.value - 1) * actualPageSize.value
  return actualRecords.value.slice(start, start + actualPageSize.value)
})
watch(actualPageSize, () => {
  actualCurrentPage.value = 1
})
watch(actualTotalPages, (pages) => {
  if (actualCurrentPage.value > pages) actualCurrentPage.value = pages
})

const triggerActualExcelImport = () => {
  actualImportInputRef.value?.click()
}

const handleActualExcelImportChange = async (event: Event) => {
  const target = event.target as HTMLInputElement
  const file = target.files?.[0]
  target.value = ''
  if (!file) return

  isImportingActualExcel.value = true
  try {
    const result = await importProgressV2ActualRecordsFromExcel({
      projectId: projectId.value,
      file,
      apiOrigin
    })
    const parts = [`共 ${result.totalCount} 行`]
    if (result.createdCount > 0) parts.push(`新增 ${result.createdCount} 条`)
    if (result.updatedCount > 0) parts.push(`更新 ${result.updatedCount} 条`)
    triggerNotification({
      type: ToastNotificationType.Success,
      title: '导入成功',
      description: `${parts.join('、')}。`
    })
    if (result.failedRows?.length) {
      triggerNotification({
        type: ToastNotificationType.Warning,
        title: `部分行导入失败（${result.failedRows.length} 行）`,
        description: result.failedRows.slice(0, 3).join('；')
      })
    }
    await loadActualRecords()
  } catch (err: unknown) {
    triggerNotification({
      type: ToastNotificationType.Danger,
      title: '导入失败',
      description: err instanceof Error ? err.message : String(err)
    })
  } finally {
    isImportingActualExcel.value = false
  }
}

const handleExportActualExcel = () => {
  if (!projectId.value) return
  window.open(
    getProgressV2ActualRecordsExportUrl({
      projectId: projectId.value,
      apiOrigin
    }),
    '_blank'
  )
}

const actualForm = reactive({
  taskName: '',
  componentCode: '',
  componentType: '',
  planStartDate: '',
  planEndDate: '',
  actualStartDate: new Date().toISOString().slice(0, 10),
  actualEndDate: new Date().toISOString().slice(0, 10),
  reporter: '',
  reportDate: new Date().toISOString().slice(0, 10),
  remark: ''
})

type ActualFormProcedureRow = {
  id: string
  procedureName: string
  actualStartDate: string
  actualEndDate: string
  remark: string
}

const configuredComponentTypes = ref<string[]>([])
const configuredProceduresByType = ref<Record<string, string[]>>({})
const actualFormProcedures = ref<ActualFormProcedureRow[]>([])

const loadComponentProcedureOptions = async () => {
  if (!projectId.value) return
  try {
    const opts = await getComponentProcedureOptions({
      projectId: projectId.value,
      apiOrigin
    })
    configuredComponentTypes.value = opts.componentTypes || []
    configuredProceduresByType.value = opts.proceduresByType || {}
  } catch {
    // 静默兜底，避免配置接口异常阻断进度管理主流程
  }
}

const componentTypeOptions = computed(() => {
  const current = (actualForm.componentType || '').trim()
  if (current && !configuredComponentTypes.value.includes(current)) {
    return [...configuredComponentTypes.value, current]
  }
  return configuredComponentTypes.value
})

const getProcedureOptionsForRow = (currentName: string): string[] => {
  const type = (actualForm.componentType || '').trim()
  if (!type) return []
  const configured = configuredProceduresByType.value[type] || []
  const trimmedCurrent = (currentName || '').trim()
  if (trimmedCurrent && !configured.includes(trimmedCurrent)) {
    return [...configured, trimmedCurrent]
  }
  return configured
}

type ProcedureSelectOption = {
  value: string
  label: string
}

const getProcedureSelectItems = (currentName: string): ProcedureSelectOption[] =>
  getProcedureOptionsForRow(currentName).map((opt) => ({
    value: opt,
    label: opt
  }))

const getProcedureSelectValue = (
  currentName: string
): ProcedureSelectOption | undefined => {
  const trimmed = (currentName || '').trim()
  if (!trimmed) return undefined
  return (
    getProcedureSelectItems(currentName).find((item) => item.value === trimmed) ?? {
      value: trimmed,
      label: trimmed
    }
  )
}

const extractProcedureOptionValue = (val: unknown): string => {
  if (Array.isArray(val)) {
    return extractProcedureOptionValue(val[0])
  }
  if (typeof val === 'string') return val
  if (
    val &&
    typeof val === 'object' &&
    'value' in val &&
    typeof (val as { value?: unknown }).value === 'string'
  ) {
    return (val as { value: string }).value
  }
  return ''
}

const getProcedureSelectedLabel = (val: unknown): string => {
  if (Array.isArray(val)) {
    return getProcedureSelectedLabel(val[0])
  }
  if (typeof val === 'string') return val
  if (
    val &&
    typeof val === 'object' &&
    'label' in val &&
    typeof (val as { label?: unknown }).label === 'string'
  ) {
    return (val as { label: string }).label
  }
  return ''
}

const onProcedureNameChange = (row: ActualFormProcedureRow, nextVal: unknown) => {
  row.procedureName = extractProcedureOptionValue(nextVal)
}

const onComponentTypeChange = (nextType: string) => {
  actualForm.componentType = nextType
  const allowed = new Set(configuredProceduresByType.value[nextType.trim()] || [])
  actualFormProcedures.value = actualFormProcedures.value.map((row) => ({
    ...row,
    procedureName: allowed.has(row.procedureName) ? row.procedureName : ''
  }))
}

const addProcedureRow = () => {
  actualFormProcedures.value.push({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    procedureName: '',
    actualStartDate: '',
    actualEndDate: '',
    remark: ''
  })
}

const removeProcedureRow = (id: string) => {
  actualFormProcedures.value = actualFormProcedures.value.filter((p) => p.id !== id)
}

const toDateTimeLocalValue = (value?: string | null): string => {
  if (!value) return ''
  const trimmed = value.trim()
  const match = trimmed.match(/^(\d{4}-\d{2}-\d{2})[T\s]+(\d{2}:\d{2})/)
  if (match) return `${match[1]}T${match[2]}`
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return `${trimmed}T00:00`
  return ''
}

const fromDateTimeLocalValue = (value?: string | null): string | null => {
  if (!value) return null
  const trimmed = value.trim()
  if (!trimmed) return null
  return trimmed.replace('T', ' ').slice(0, 16)
}

const formatProcedureDateTime = (value?: string | null): string => {
  if (!value) return '-'
  return value.trim().replace('T', ' ').slice(0, 16) || '-'
}

const actualFormSelections = ref<
  Array<{ modelId: string; applicationIds: string[]; componentCodes?: string[] }>
>([])

const actualFormSelectedCount = computed(() => {
  return actualFormSelections.value.reduce(
    (acc, g) => acc + (g.applicationIds?.length || 0),
    0
  )
})

const actualFormPickedCodes = computed(() => {
  return actualFormSelections.value.flatMap((g) => g.componentCodes || [])
})

const onActualFormSelectionsChange = (
  newSelections: Array<{
    modelId: string
    applicationIds: string[]
    componentCodes?: string[]
  }>
) => {
  // 仅记录 BIM 选择，不再自动回填「序号码」输入框（手动填写与 BIM 选择相互独立）
  actualFormSelections.value = newSelections || []
}

const removePickedComponent = (code: string) => {
  actualFormSelections.value = actualFormSelections.value
    .map((g) => {
      const appIds = g.applicationIds || []
      const codes = g.componentCodes || []
      const idx = codes.indexOf(code)
      if (idx !== -1) {
        return {
          ...g,
          applicationIds: appIds.filter((_, i) => i !== idx),
          componentCodes: codes.filter((_, i) => i !== idx)
        }
      }
      return g
    })
    .filter((g) => (g.applicationIds || []).length > 0)
}

const loadActualRecords = async () => {
  if (!projectId.value) return
  isLoadingActual.value = true
  try {
    actualRecords.value = await listProgressV2ActualRecords({
      projectId: projectId.value,
      apiOrigin,
      search: actualSearchQuery.value
    })
  } catch (err: unknown) {
    triggerNotification({
      type: ToastNotificationType.Danger,
      title: '加载实际进度失败',
      description: (err as Error)?.message || '加载失败'
    })
  } finally {
    isLoadingActual.value = false
  }
}

let actualSearchTimer: ReturnType<typeof setTimeout> | null = null
const debounceLoadActual = () => {
  if (actualSearchTimer) clearTimeout(actualSearchTimer)
  actualSearchTimer = setTimeout(loadActualRecords, 300)
}

const viewActualDialogOpen = ref(false)
const viewingActualRecord = ref<ProgressV2ActualRecord | null>(null)

const openViewActualDialog = (rec: ProgressV2ActualRecord) => {
  viewingActualRecord.value = rec
  viewActualDialogOpen.value = true
}

const openCreateActualDialog = () => {
  void loadComponentProcedureOptions()
  editingActualRecord.value = null
  actualForm.taskName = ''
  actualForm.componentCode = ''
  actualForm.componentType = ''
  actualForm.planStartDate = ''
  actualForm.planEndDate = ''
  actualForm.actualStartDate = new Date().toISOString().slice(0, 10)
  actualForm.actualEndDate = new Date().toISOString().slice(0, 10)
  actualForm.reporter = ''
  actualForm.reportDate = new Date().toISOString().slice(0, 10)
  actualForm.remark = ''
  actualFormProcedures.value = []
  actualFormSelections.value = []
  actualDialogOpen.value = true
}

const openEditActualDialog = (rec: ProgressV2ActualRecord) => {
  void loadComponentProcedureOptions()
  editingActualRecord.value = rec
  actualForm.taskName = rec.taskName
  actualForm.componentCode = rec.componentCode || ''
  actualForm.componentType = rec.componentType || ''
  actualForm.planStartDate = rec.planStartDate ? rec.planStartDate.slice(0, 10) : ''
  actualForm.planEndDate = rec.planEndDate ? rec.planEndDate.slice(0, 10) : ''
  actualForm.actualStartDate = rec.actualStartDate
    ? rec.actualStartDate.slice(0, 10)
    : ''
  actualForm.actualEndDate = rec.actualEndDate ? rec.actualEndDate.slice(0, 10) : ''
  actualForm.reporter = rec.reporter || ''
  actualForm.reportDate = rec.reportDate ? rec.reportDate.slice(0, 10) : ''
  actualForm.remark = rec.remark || ''
  actualFormProcedures.value = Array.isArray(rec.procedures)
    ? rec.procedures.map((p, idx) => ({
        id: p.id || `proc-${idx}`,
        procedureName: p.procedureName || '',
        actualStartDate: toDateTimeLocalValue(p.actualStartDate),
        actualEndDate: toDateTimeLocalValue(p.actualEndDate),
        remark: p.remark || ''
      }))
    : []
  actualFormSelections.value = getRecordSelections(rec)
  actualDialogOpen.value = true
}

const showDuplicateAlert = ref(false)
const duplicateAlertText = ref('')

const expandRawComponentCodes = (rawValue?: string | null): string[] => {
  if (!rawValue) return []
  const normalized = rawValue.replace(/\s*([~～])\s*/g, '$1')
  const parts = normalized
    .split(/[,，;；、\n\r\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)

  const result: string[] = []
  for (const part of parts) {
    if (/[~～]/.test(part)) {
      const subParts = part.split(/[~～]/).map((p) => p.trim())
      if (subParts.length === 2) {
        const [start, end] = subParts
        const startMatch = start.match(/^(.*?)(\d+)$/)
        const endMatch = end.match(/^(.*?)(\d+)$/)
        if (
          startMatch &&
          endMatch &&
          (endMatch[1] === '' || startMatch[1] === endMatch[1])
        ) {
          const prefix = startMatch[1]
          const startNum = parseInt(startMatch[2], 10)
          const endNum = parseInt(endMatch[2], 10)
          if (startNum <= endNum && endNum - startNum <= 2000) {
            const width = startMatch[2].length
            for (let i = startNum; i <= endNum; i++) {
              result.push(prefix + String(i).padStart(width, '0'))
            }
            continue
          }
        }
      }
    }
    result.push(part)
  }
  return Array.from(new Set(result))
}

const findDuplicateWithExistingRecords = (): string[] => {
  const manualCodes = expandRawComponentCodes(actualForm.componentCode)
  const bimCodes = actualFormSelections.value.flatMap((g) => g.componentCodes || [])
  const targetCodes = Array.from(new Set([...manualCodes, ...bimCodes].filter(Boolean)))
  const targetAppIds = Array.from(
    new Set(
      actualFormSelections.value.flatMap((g) => g.applicationIds || []).filter(Boolean)
    )
  )

  if (!targetCodes.length && !targetAppIds.length) return []

  const currentId = editingActualRecord.value?.id || null
  const occupiedCodes = new Map<string, string>()
  const occupiedAppIds = new Map<string, string>()

  for (const rec of actualRecords.value) {
    if (currentId && rec.id === currentId) continue
    const recManualCodes = expandRawComponentCodes(rec.componentCode)
    const recGroups = getRecordSelections(rec)
    const recBimCodes = recGroups.flatMap((g) => g.componentCodes || [])
    const recCodes = [...recManualCodes, ...recBimCodes]
    for (const c of recCodes) {
      if (c && c.trim()) occupiedCodes.set(c.trim(), rec.id)
    }
    for (const g of recGroups) {
      for (const appId of g.applicationIds || []) {
        if (appId) occupiedAppIds.set(String(appId), rec.id)
      }
    }
  }

  const duplicates = new Set<string>()
  for (const c of targetCodes) {
    if (occupiedCodes.has(c)) {
      duplicates.add(c)
    }
  }
  for (const appId of targetAppIds) {
    if (occupiedAppIds.has(appId)) {
      duplicates.add(appId)
    }
  }

  return Array.from(duplicates)
}

const handleSaveActual = async () => {
  if (!projectId.value) return

  // 1. 构件重复录入校验拦截
  const duplicateList = findDuplicateWithExistingRecords()
  if (duplicateList.length > 0) {
    duplicateAlertText.value = `检测到以下构件在当前工程中已存在关联：\n[${duplicateList
      .slice(0, 8)
      .join('、')}${
      duplicateList.length > 8 ? '等' : ''
    }]。\n包含重复构件的数据不予关联和入库保存，请修改后重试。`
    showDuplicateAlert.value = true
    triggerNotification({
      type: ToastNotificationType.Danger,
      title: '构件重复录入拦截',
      description: `构件 [${duplicateList.slice(0, 5).join('、')}${
        duplicateList.length > 5 ? '等' : ''
      }] 已存在关联，禁止重复录入！`
    })
    return
  }

  // 2. 校验工序：过滤全空行；填了时间或备注但未选工序名称则拦截提示
  const nonEmptyProcedures = actualFormProcedures.value.filter(
    (p) =>
      p.procedureName.trim() ||
      p.actualStartDate.trim() ||
      p.actualEndDate.trim() ||
      p.remark.trim()
  )
  if (nonEmptyProcedures.some((p) => !p.procedureName.trim())) {
    triggerNotification({
      type: ToastNotificationType.Warning,
      title: '校验提示',
      description: '已添加的工序必须选择工序名称'
    })
    return
  }

  const proceduresPayload: ProgressV2ActualProcedure[] = nonEmptyProcedures.map(
    (p) => ({
      id: p.id,
      procedureName: p.procedureName.trim(),
      actualStartDate: fromDateTimeLocalValue(p.actualStartDate),
      actualEndDate: fromDateTimeLocalValue(p.actualEndDate),
      remark: p.remark.trim() || null
    })
  )

  isSavingActual.value = true
  try {
    const saveData = {
      taskName: actualForm.taskName,
      componentCode: actualForm.componentCode || null,
      componentType: actualForm.componentType.trim() || null,
      procedures: proceduresPayload,
      planStartDate: actualForm.planStartDate || null,
      planEndDate: actualForm.planEndDate || null,
      actualStartDate: actualForm.actualStartDate || null,
      actualEndDate: actualForm.actualEndDate || null,
      reporter: actualForm.reporter || null,
      reportDate: actualForm.reportDate,
      remark: actualForm.remark || null,
      BIM: actualFormSelections.value
    }

    if (editingActualRecord.value) {
      await updateProgressV2ActualRecord({
        projectId: projectId.value,
        recordId: editingActualRecord.value.id,
        apiOrigin,
        data: saveData
      })
      triggerNotification({
        type: ToastNotificationType.Success,
        title: '更新成功',
        description: '进度情况已更新'
      })
    } else {
      await createProgressV2ActualRecord({
        projectId: projectId.value,
        apiOrigin,
        data: saveData
      })
      triggerNotification({
        type: ToastNotificationType.Success,
        title: '创建成功',
        description: '已新增进度情况'
      })
    }
    actualDialogOpen.value = false
    await loadActualRecords()
  } catch (err: unknown) {
    const errorMsg = (err as Error)?.message || '保存失败'
    triggerNotification({
      type: ToastNotificationType.Danger,
      title: '保存失败',
      description: errorMsg
    })
    if (errorMsg.includes('重复')) {
      duplicateAlertText.value = errorMsg
      showDuplicateAlert.value = true
    }
  } finally {
    isSavingActual.value = false
  }
}

// ── 里程碑管理 ──
const isLoadingMilestones = ref(false)
const milestones = ref<ProgressV2Milestone[]>([])
const milestoneSearchQuery = ref('')
const milestoneDialogOpen = ref(false)
const editingMilestone = ref<ProgressV2Milestone | null>(null)
const isSavingMilestone = ref(false)

// ── 里程碑分页 ──
const milestoneCurrentPage = ref(1)
const milestonePageSize = ref(20)
const milestoneTotalPages = computed(() =>
  Math.max(1, Math.ceil(milestones.value.length / Number(milestonePageSize.value || 1)))
)
const paginatedMilestones = computed(() => {
  const start = (milestoneCurrentPage.value - 1) * milestonePageSize.value
  return milestones.value.slice(start, start + milestonePageSize.value)
})
watch(milestonePageSize, () => {
  milestoneCurrentPage.value = 1
})
watch(milestoneTotalPages, (pages) => {
  if (milestoneCurrentPage.value > pages) milestoneCurrentPage.value = pages
})

const MILESTONE_STATUS_OPTIONS = [
  { value: '未开始', label: '未开始' },
  { value: '进行中', label: '进行中' },
  { value: '已完成', label: '已完成' }
] as const

type MilestoneStatus = (typeof MILESTONE_STATUS_OPTIONS)[number]['value']

const milestoneStatusOptions = [...MILESTONE_STATUS_OPTIONS]
const DEFAULT_MILESTONE_STATUS: MilestoneStatus = '未开始'

// 兼容历史数据：按期完成/已完成 -> 已完成，其余非未开始状态归入进行中
const normalizeMilestoneStatus = (status?: string | null): MilestoneStatus => {
  if (!status) return DEFAULT_MILESTONE_STATUS
  if (status.includes('完成')) return '已完成'
  if (status === '未开始') return '未开始'
  return '进行中'
}

const milestoneForm = reactive({
  taskName: '',
  plannedStart: '',
  plannedEnd: '',
  actualStart: '',
  actualEnd: '',
  status: DEFAULT_MILESTONE_STATUS as MilestoneStatus,
  remark: '',
  isKey: false,
  isMilestone: false
})

const milestoneStatusSelection = computed({
  get: () => milestoneStatusOptions.find((o) => o.value === milestoneForm.status),
  set: (val: { value?: string } | null) => {
    if (val?.value) milestoneForm.status = val.value as MilestoneStatus
  }
})

const loadMilestones = async () => {
  if (!projectId.value) return
  isLoadingMilestones.value = true
  try {
    milestones.value = await listProgressV2Milestones({
      projectId: projectId.value,
      apiOrigin,
      search: milestoneSearchQuery.value
    })
  } catch (err: unknown) {
    triggerNotification({
      type: ToastNotificationType.Danger,
      title: '加载里程碑失败',
      description: (err as Error)?.message || '加载失败'
    })
  } finally {
    isLoadingMilestones.value = false
  }
}

let milestoneSearchTimer: ReturnType<typeof setTimeout> | null = null
const debounceLoadMilestones = () => {
  if (milestoneSearchTimer) clearTimeout(milestoneSearchTimer)
  milestoneSearchTimer = setTimeout(loadMilestones, 300)
}

const toggleMilestoneTag = async (
  item: ProgressV2Milestone,
  tag: 'key' | 'milestone'
) => {
  if (!projectId.value) return
  const currentTags: string[] = Array.isArray(item.tags)
    ? [...item.tags]
    : typeof item.tags === 'string'
    ? JSON.parse(item.tags || '[]')
    : []
  const hasTag = currentTags.includes(tag)
  const newTags = hasTag ? currentTags.filter((t) => t !== tag) : [...currentTags, tag]
  item.tags = newTags
  try {
    await updateProgressV2Milestone({
      projectId: projectId.value,
      milestoneId: item.id,
      apiOrigin,
      data: { tags: newTags }
    })
  } catch (err: unknown) {
    item.tags = currentTags
    triggerNotification({
      type: ToastNotificationType.Danger,
      title: '更新标签失败',
      description: err instanceof Error ? err.message : String(err)
    })
  }
}

const openCreateMilestoneDialog = () => {
  editingMilestone.value = null
  milestoneForm.taskName = ''
  milestoneForm.plannedStart = ''
  milestoneForm.plannedEnd = ''
  milestoneForm.actualStart = ''
  milestoneForm.actualEnd = ''
  milestoneForm.status = DEFAULT_MILESTONE_STATUS
  milestoneForm.remark = ''
  milestoneForm.isKey = false
  milestoneForm.isMilestone = true
  milestoneDialogOpen.value = true
}

const openEditMilestoneDialog = (m: ProgressV2Milestone) => {
  editingMilestone.value = m
  milestoneForm.taskName = m.taskName
  milestoneForm.plannedStart = m.plannedStart ? m.plannedStart.slice(0, 10) : ''
  milestoneForm.plannedEnd = m.plannedEnd ? m.plannedEnd.slice(0, 10) : ''
  milestoneForm.actualStart = m.actualStart ? m.actualStart.slice(0, 10) : ''
  milestoneForm.actualEnd = m.actualEnd ? m.actualEnd.slice(0, 10) : ''
  milestoneForm.status = normalizeMilestoneStatus(m.status)
  milestoneForm.remark = m.remark || ''
  const tagList = Array.isArray(m.tags)
    ? m.tags
    : typeof m.tags === 'string'
    ? JSON.parse(m.tags || '[]')
    : []
  milestoneForm.isKey = tagList.includes('key')
  milestoneForm.isMilestone = tagList.includes('milestone')
  milestoneDialogOpen.value = true
}

const handleSaveMilestone = async () => {
  if (!projectId.value) return
  isSavingMilestone.value = true
  try {
    const tags: string[] = []
    if (milestoneForm.isKey) tags.push('key')
    if (milestoneForm.isMilestone) tags.push('milestone')

    const saveData = {
      taskName: milestoneForm.taskName,
      plannedStart: milestoneForm.plannedStart || null,
      plannedEnd: milestoneForm.plannedEnd || null,
      actualStart: milestoneForm.actualStart || null,
      actualEnd: milestoneForm.actualEnd || null,
      status: milestoneForm.status,
      milestoneType: 'phase',
      responsible: null,
      remark: milestoneForm.remark || null,
      tags
    }

    if (editingMilestone.value) {
      await updateProgressV2Milestone({
        projectId: projectId.value,
        milestoneId: editingMilestone.value.id,
        apiOrigin,
        data: saveData
      })
      triggerNotification({
        type: ToastNotificationType.Success,
        title: '更新成功',
        description: '里程碑信息已更新'
      })
    } else {
      await createProgressV2Milestone({
        projectId: projectId.value,
        apiOrigin,
        data: saveData
      })
      triggerNotification({
        type: ToastNotificationType.Success,
        title: '创建成功',
        description: '已新建里程碑'
      })
    }
    milestoneDialogOpen.value = false
    await loadMilestones()
  } catch (err: unknown) {
    triggerNotification({
      type: ToastNotificationType.Danger,
      title: '保存失败',
      description: (err as Error)?.message || '保存失败'
    })
  } finally {
    isSavingMilestone.value = false
  }
}

// ── 删除二次确认 ──
const showDeleteConfirm = ref(false)
const deleteConfirmTitle = ref('确认删除')
const deleteConfirmText = ref('确定要删除该项吗？此操作不可逆。')
let pendingDeleteAction: (() => Promise<void>) | null = null

const promptDeleteActual = (rec: ProgressV2ActualRecord) => {
  deleteConfirmTitle.value = '删除进度情况'
  deleteConfirmText.value = `确定要删除「${rec.taskName}」的进度记录吗？`
  pendingDeleteAction = async () => {
    await deleteProgressV2ActualRecord({
      projectId: projectId.value,
      recordId: rec.id,
      apiOrigin
    })
    triggerNotification({
      type: ToastNotificationType.Success,
      title: '删除成功',
      description: '进度记录已删除'
    })
    await loadActualRecords()
  }
  showDeleteConfirm.value = true
}

const promptDeleteMilestone = (m: ProgressV2Milestone) => {
  deleteConfirmTitle.value = '删除里程碑'
  deleteConfirmText.value = `确定要删除「${m.taskName}」里程碑吗？`
  pendingDeleteAction = async () => {
    await deleteProgressV2Milestone({
      projectId: projectId.value,
      milestoneId: m.id,
      apiOrigin
    })
    triggerNotification({
      type: ToastNotificationType.Success,
      title: '删除成功',
      description: '里程碑已删除'
    })
    await loadMilestones()
  }
  showDeleteConfirm.value = true
}

const executeDelete = async () => {
  if (!pendingDeleteAction) return
  try {
    await pendingDeleteAction()
  } catch (err: unknown) {
    triggerNotification({
      type: ToastNotificationType.Danger,
      title: '删除失败',
      description: (err as Error)?.message || '删除失败'
    })
  } finally {
    pendingDeleteAction = null
    showDeleteConfirm.value = false
  }
}

watch(
  () => activeTab.value,
  (tab) => {
    if (tab === 'actual') loadActualRecords()
    else if (tab === 'milestone') loadMilestones()
  }
)

watch(
  () => actualSearchQuery.value,
  () => {
    actualCurrentPage.value = 1
    debounceLoadActual()
  }
)

watch(
  () => milestoneSearchQuery.value,
  () => {
    milestoneCurrentPage.value = 1
    debounceLoadMilestones()
  }
)

onMounted(() => {
  loadActualRecords()
  void loadComponentProcedureOptions()
})
</script>
