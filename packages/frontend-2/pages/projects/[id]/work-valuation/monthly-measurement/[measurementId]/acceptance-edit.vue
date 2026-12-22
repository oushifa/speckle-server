<!-- eslint-disable -->
<template>
  <div
    class="flex flex-col h-full relative bg-foundation w-full max-w-full overflow-hidden p-1"
  >
    <div class="flex flex-col h-full rounded-lg bg-foundation min-h-0">
      <div class="flex-shrink-0 flex items-center mb-4">
        <button
          class="flex items-center gap-1.5 text-sm font-medium text-primary hover:underline focus:outline-none"
          @click="closeTreeEdit"
        >
          <ChevronLeftIcon class="h-4 w-4" />
          返回汇总（当前{{ isReadOnly ? '查看' : '录入' }}：{{ activeParentBoqName }}）
        </button>
      </div>

      <!-- 本期并入安全文明措施费的提示 -->
      <div
        v-if="safetyMeasureItemCount > 0"
        class="flex-shrink-0 mb-3 rounded border border-warning bg-warning-lighter px-3 py-2 text-[11px] leading-5 text-warning-darker"
      >
        本期已并入安全文明措施费，共
        <span class="font-semibold">{{ safetyMeasureItemCount }}</span>
        项清单（下表中标记为「安措费」）。月度验工审批通过后，这些清单项的
        <span class="font-semibold">投资监理</span>
        量会计入安全文明措施费的累计完成数。
      </div>

      <!-- 25列三层表头树形清单表格 -->
      <div class="flex-grow min-h-0 overflow-auto rounded border border-outline-3">
        <table
          class="monthly-detail-table w-full text-xs text-left min-w-[3000px] border-separate border-spacing-0"
        >
          <thead
            class="bg-foundation-2 sticky top-0 font-semibold text-foreground-2 border-b border-outline-3 text-center z-20"
          >
            <!-- 行 1 -->
            <tr class="border-b border-outline-3 text-[11px] bg-foundation-2">
              <th
                rowspan="3"
                class="px-2 py-2 border-r border-outline-3 w-[112px] min-w-[112px] max-w-[112px] sticky left-0 z-30 bg-foundation-2 align-middle whitespace-nowrap"
              >
                清单编号
              </th>
              <th
                rowspan="3"
                class="px-2 py-2 border-r border-outline-3 w-[256px] min-w-[256px] max-w-[256px] sticky left-[112px] z-30 bg-foundation-2 align-middle text-left pl-3 whitespace-nowrap"
              >
                项目名称
              </th>
              <th
                rowspan="3"
                class="px-2 py-2 border-r border-outline-3 w-[56px] min-w-[56px] max-w-[56px] sticky left-[368px] z-30 bg-foundation-2 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.12)] align-middle whitespace-nowrap"
              >
                单位
              </th>
              <th
                rowspan="3"
                class="px-2 py-2 border-r border-outline-3 w-[112px] min-w-[112px] align-middle text-right pr-3 whitespace-nowrap"
              >
                上期累计完成量
              </th>
              <th
                colspan="3"
                class="px-2 py-1.5 border-r border-outline-3 align-middle whitespace-nowrap"
              >
                合同量
              </th>
              <th
                colspan="3"
                class="px-2 py-1.5 border-r border-outline-3 align-middle whitespace-nowrap"
              >
                复核量
              </th>
              <th
                colspan="9"
                class="px-2 py-1.5 border-r border-outline-3 align-middle whitespace-nowrap"
              >
                本月完成数
              </th>
              <th
                colspan="2"
                class="px-2 py-1.5 border-r border-outline-3 align-middle whitespace-nowrap"
              >
                本年完成工程量
              </th>
              <th
                colspan="3"
                class="px-2 py-1.5 border-r border-outline-3 align-middle whitespace-nowrap"
              >
                累计完成数
              </th>
              <th
                rowspan="3"
                class="px-2 py-2 w-[150px] min-w-[150px] align-middle text-center whitespace-nowrap"
              >
                备注
              </th>
            </tr>
            <!-- 行 2 -->
            <tr class="border-b border-outline-3 text-[11px] bg-foundation-3">
              <!-- 合同量 -->
              <th
                rowspan="2"
                class="px-2 py-1 border-r border-outline-3 text-right pr-3 w-[96px] min-w-[96px] whitespace-nowrap"
              >
                单价
              </th>
              <th
                rowspan="2"
                class="px-2 py-1 border-r border-outline-3 text-right pr-3 w-[108px] min-w-[108px] whitespace-nowrap"
              >
                数量
              </th>
              <th
                rowspan="2"
                class="px-2 py-1 border-r border-outline-3 text-right pr-3 w-[120px] min-w-[120px] whitespace-nowrap"
              >
                合同价
              </th>
              <!-- 复核量 -->
              <th
                rowspan="2"
                class="px-2 py-1 border-r border-outline-3 text-right pr-3 w-[96px] min-w-[96px] whitespace-nowrap"
              >
                单价
              </th>
              <th
                rowspan="2"
                class="px-2 py-1 border-r border-outline-3 text-right pr-3 w-[108px] min-w-[108px] whitespace-nowrap"
              >
                数量
              </th>
              <th
                rowspan="2"
                class="px-2 py-1 border-r border-outline-3 text-right pr-3 w-[120px] min-w-[120px] whitespace-nowrap"
              >
                合价
              </th>
              <!-- 本月完成数 -->
              <th
                class="px-2 py-1 border-r border-outline-3 text-right pr-3 w-[96px] min-w-[96px] whitespace-nowrap"
              >
                辅助验工量
              </th>
              <th
                colspan="2"
                class="px-2 py-1 border-r border-outline-3 whitespace-nowrap"
              >
                施工单位
              </th>
              <th
                colspan="2"
                class="px-2 py-1 border-r border-outline-3 whitespace-nowrap"
              >
                施工监理
              </th>
              <th
                colspan="2"
                class="px-2 py-1 border-r border-outline-3 whitespace-nowrap"
              >
                现场指挥部
              </th>
              <th
                colspan="2"
                class="px-2 py-1 border-r border-outline-3 whitespace-nowrap"
              >
                投资监理
              </th>
              <!-- 本年完成工程量 -->
              <th
                rowspan="2"
                class="px-2 py-1 border-r border-outline-3 text-right pr-3 w-[108px] min-w-[108px] whitespace-nowrap"
              >
                数量
              </th>
              <th
                rowspan="2"
                class="px-2 py-1 border-r border-outline-3 text-right pr-3 w-[120px] min-w-[120px] whitespace-nowrap"
              >
                金额（元）
              </th>
              <!-- 累计完成数 -->
              <th
                rowspan="2"
                class="px-2 py-1 border-r border-outline-3 text-right pr-3 w-[108px] min-w-[108px] whitespace-nowrap"
              >
                数量
              </th>
              <th
                rowspan="2"
                class="px-2 py-1 border-r border-outline-3 text-right pr-3 text-success-darker w-[120px] min-w-[120px] whitespace-nowrap"
              >
                金额（元）
              </th>
              <th
                rowspan="2"
                class="px-2 py-1 border-r border-outline-3 text-right pr-3 w-[84px] min-w-[84px] whitespace-nowrap"
              >
                完成率%
              </th>
            </tr>
            <!-- 行 3 -->
            <tr class="border-b border-outline-3 text-[10px] bg-foundation-3">
              <!-- 本月完成数下级 -->
              <th
                class="px-2 py-0.5 border-r border-outline-3 text-right pr-3 w-[96px] min-w-[96px] whitespace-nowrap"
              >
                数量
              </th>
              <th
                class="px-2 py-0.5 border-r border-outline-3 text-right pr-3 w-[136px] min-w-[136px] whitespace-nowrap"
              >
                数量
              </th>
              <th
                class="px-2 py-0.5 border-r border-outline-3 text-right pr-3 w-[120px] min-w-[120px] whitespace-nowrap"
              >
                金额 (元)
              </th>
              <th
                class="px-2 py-0.5 border-r border-outline-3 text-right pr-3 w-[136px] min-w-[136px] whitespace-nowrap"
              >
                数量
              </th>
              <th
                class="px-2 py-0.5 border-r border-outline-3 text-right pr-3 w-[120px] min-w-[120px] whitespace-nowrap"
              >
                金额 (元)
              </th>
              <th
                class="px-2 py-0.5 border-r border-outline-3 text-right pr-3 w-[136px] min-w-[136px] whitespace-nowrap"
              >
                数量
              </th>
              <th
                class="px-2 py-0.5 border-r border-outline-3 text-right pr-3 w-[120px] min-w-[120px] whitespace-nowrap"
              >
                金额 (元)
              </th>
              <th
                class="px-2 py-0.5 border-r border-outline-3 text-right pr-3 text-primary w-[136px] min-w-[136px] whitespace-nowrap"
              >
                数量
              </th>
              <th
                class="px-2 py-0.5 border-r border-outline-3 text-right pr-3 text-primary w-[120px] min-w-[120px] whitespace-nowrap"
              >
                金额 (元)
              </th>
            </tr>
          </thead>
          <tbody>
            <template v-for="row in visibleTreeRows" :key="row.boqItemId">
              <tr
                class="group border-b border-outline-3 hover:bg-highlight-1/20 transition-colors text-[11px]"
                :class="
                  isOverCompleted(row)
                    ? row.isSummaryRow
                      ? 'bg-rose-500/10 dark:bg-rose-950/25 print:!bg-transparent font-medium'
                      : 'bg-rose-500/10 dark:bg-rose-950/25 print:!bg-transparent font-normal'
                    : row.isSummaryRow
                    ? 'bg-highlight-1/5 font-medium'
                    : row.sourceAcceptanceIds && row.sourceAcceptanceIds.length > 0
                    ? 'bg-primary-lighter/10 dark:bg-primary-darker/5'
                    : 'bg-foundation'
                "
              >
                <!-- 1. 清单编号 -->
                <td
                  class="px-2 py-2 truncate font-mono border-r border-outline-3 w-[112px] min-w-[112px] max-w-[112px] sticky left-0 z-10 group-hover:bg-foundation-2 transition-colors"
                  :class="getStickyCellBgClass(row)"
                >
                  {{ row.boqCode }}
                </td>

                <!-- 2. 项目名称 (含折叠/展开和缩进) -->
                <td
                  class="px-2 py-2 border-r border-outline-3 w-[256px] min-w-[256px] max-w-[256px] sticky left-[112px] z-10 group-hover:bg-foundation-2 transition-colors"
                  :class="getStickyCellBgClass(row)"
                >
                  <div
                    class="flex items-center"
                    :style="{ paddingLeft: `${Math.max(0, row.boqDepth - 1) * 12}px` }"
                  >
                    <button
                      v-if="hasChildren(row)"
                      class="mr-1 hover:bg-highlight-1/30 rounded p-0.5 transition-colors focus:outline-none flex-shrink-0"
                      @click.stop="toggleExpand(row)"
                    >
                      <svg
                        v-if="row.isExpanded"
                        class="h-3 w-3 text-foreground-2"
                        fill="none"
                        viewBox="0 0 24 24"
                        stroke="currentColor"
                        stroke-width="3"
                      >
                        <path
                          stroke-linecap="round"
                          stroke-linejoin="round"
                          d="M19 9l-7 7-7-7"
                        />
                      </svg>
                      <svg
                        v-else
                        class="h-3 w-3 text-foreground-2"
                        fill="none"
                        viewBox="0 0 24 24"
                        stroke="currentColor"
                        stroke-width="3"
                      >
                        <path
                          stroke-linecap="round"
                          stroke-linejoin="round"
                          d="M9 5l7 7-7 7"
                        />
                      </svg>
                    </button>
                    <span v-else class="w-4 inline-block flex-shrink-0"></span>

                    <!-- 折叠展开关联质量验收的按钮 -->
                    <button
                      v-if="!row.isSummaryRow && row.sourceAcceptanceIds?.length > 0"
                      class="mr-1.5 hover:bg-highlight-1/30 rounded p-0.5 transition-colors focus:outline-none flex-shrink-0"
                      title="查看关联的质量验收"
                      @click.stop="toggleExpandAcceptance(row.boqItemId)"
                    >
                      <svg
                        v-if="expandedAcceptanceIds.has(row.boqItemId)"
                        class="h-3 w-3 text-primary"
                        fill="none"
                        viewBox="0 0 24 24"
                        stroke="currentColor"
                        stroke-width="3.5"
                      >
                        <path
                          stroke-linecap="round"
                          stroke-linejoin="round"
                          d="M19 9l-7 7-7-7"
                        />
                      </svg>
                      <svg
                        v-else
                        class="h-3 w-3 text-primary"
                        fill="none"
                        viewBox="0 0 24 24"
                        stroke="currentColor"
                        stroke-width="3.5"
                      >
                        <path
                          stroke-linecap="round"
                          stroke-linejoin="round"
                          d="M9 5l7 7-7 7"
                        />
                      </svg>
                    </button>

                    <span class="truncate" :title="row.boqName">{{ row.boqName }}</span>

                    <!-- 安全文明措施费标识（只读）：本期并入时由分部工程推导 -->
                    <span
                      v-if="!row.isSummaryRow && row.isSafetyMeasure"
                      class="ml-1.5 px-1 py-0.2 rounded bg-warning-lighter text-warning-darker text-[9px] scale-90 origin-left"
                      title="该清单项属于安全文明措施费，审批通过后计入其累计完成数"
                    >
                      安措费
                    </span>

                    <!-- 关联质量验收的 Badge -->
                    <span
                      v-if="!row.isSummaryRow && row.sourceAcceptanceIds?.length > 0"
                      class="ml-1.5 px-1 py-0.2 rounded bg-primary-lighter text-primary-darker text-[9px] scale-90 origin-left"
                    >
                      验收:{{ row.sourceAcceptanceIds.length }}
                    </span>
                  </div>
                </td>

                <!-- 3. 单位 -->
                <td
                  class="px-2 py-2 text-center border-r border-outline-3 w-[56px] min-w-[56px] max-w-[56px] sticky left-[368px] z-10 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.12)] group-hover:bg-foundation-2 transition-colors"
                  :class="getStickyCellBgClass(row)"
                >
                  {{ row.uom || '-' }}
                </td>

                <!-- 4. 上期累计完成量 -->
                <td
                  class="px-2 py-2 text-right border-r border-outline-3 font-mono pr-3 whitespace-nowrap tabular-nums"
                >
                  {{ formatQty(row.lastCumulativeQty) }}
                </td>

                <!-- 5. 合同量 -->
                <!-- 单价 -->
                <td
                  class="px-2 py-2 text-right border-r border-outline-3 font-mono pr-3 whitespace-nowrap tabular-nums"
                >
                  <template v-if="!row.isSummaryRow">
                    {{ formatMoney(row.price) }}
                  </template>
                  <span v-else>-</span>
                </td>
                <!-- 数量 -->
                <td
                  class="px-2 py-2 text-right border-r border-outline-3 font-mono pr-3 whitespace-nowrap tabular-nums"
                >
                  {{ formatQty(row.pendingTotalQty) }}
                </td>
                <!-- 合同价 -->
                <td
                  class="px-2 py-2 text-right border-r border-outline-3 font-mono pr-3 whitespace-nowrap tabular-nums"
                >
                  {{ formatMoney(row.contractAmount) }}
                </td>

                <!-- 6. 复核量 -->
                <!-- 单价 -->
                <td
                  class="px-2 py-2 text-right border-r border-outline-3 font-mono pr-3 whitespace-nowrap tabular-nums"
                >
                  <template v-if="!row.isSummaryRow">
                    {{ formatMoney(row.reviewPrice) }}
                  </template>
                  <span v-else>-</span>
                </td>
                <!-- 数量 -->
                <td
                  class="px-2 py-2 text-right border-r border-outline-3 font-mono pr-3 whitespace-nowrap tabular-nums"
                >
                  {{ formatQty(row.totalQuantityWithChanges) }}
                </td>
                <!-- 合价 -->
                <td
                  class="px-2 py-2 text-right border-r border-outline-3 font-mono pr-3 whitespace-nowrap tabular-nums"
                >
                  {{ formatMoney(row.reviewAmount) }}
                </td>

                <!-- 7. 本月完成数 -->
                <!-- 辅助验工量数量 -->
                <td
                  class="px-2 py-2 text-right border-r border-outline-3 font-mono pr-3 whitespace-nowrap tabular-nums"
                >
                  {{ formatQty(row.measuredQtyDefault) }}
                </td>

                <!-- 施工单位数量 -->
                <td
                  class="px-1.5 py-1 border-r border-outline-3 w-[136px] min-w-[136px]"
                >
                  <input
                    v-if="!row.isSummaryRow"
                    v-model.number="row.contractorQty"
                    type="number"
                    step="any"
                    :disabled="!permissions.contractor"
                    :title="
                      row.contractorQty !== null && row.contractorQty !== undefined
                        ? String(row.contractorQty)
                        : ''
                    "
                    class="w-full min-w-[120px] text-right bg-foundation border border-outline-3 rounded px-1.5 py-1 leading-4 focus:outline-none focus:border-primary disabled:opacity-60 font-mono text-[11px] tabular-nums [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-outer-spin-button]:m-0 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-inner-spin-button]:m-0"
                    @input="handleQtyInput(row, 'contractor')"
                  />
                  <span
                    v-else
                    class="font-mono pr-1.5 inline-block w-full text-right whitespace-nowrap tabular-nums"
                  >
                    {{ formatQty(row.contractorQty) }}
                  </span>
                </td>
                <!-- 施工单位金额 -->
                <td
                  class="px-2 py-2 text-right border-r border-outline-3 font-mono pr-3 whitespace-nowrap tabular-nums"
                >
                  {{ formatMoney(row.contractorAmount) }}
                </td>

                <!-- 施工监理数量 -->
                <td
                  class="px-1.5 py-1 border-r border-outline-3 w-[136px] min-w-[136px]"
                >
                  <input
                    v-if="!row.isSummaryRow"
                    v-model.number="row.supervisionQty"
                    type="number"
                    step="any"
                    :disabled="!permissions.supervision"
                    :title="
                      row.supervisionQty !== null && row.supervisionQty !== undefined
                        ? String(row.supervisionQty)
                        : ''
                    "
                    class="w-full min-w-[120px] text-right bg-foundation border border-outline-3 rounded px-1.5 py-1 leading-4 focus:outline-none focus:border-primary disabled:opacity-60 font-mono text-[11px] tabular-nums [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-outer-spin-button]:m-0 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-inner-spin-button]:m-0"
                    @input="handleQtyInput(row, 'supervision')"
                  />
                  <span
                    v-else
                    class="font-mono pr-1.5 inline-block w-full text-right whitespace-nowrap tabular-nums"
                  >
                    {{ formatQty(row.supervisionQty) }}
                  </span>
                </td>
                <!-- 施工监理金额 -->
                <td
                  class="px-2 py-2 text-right border-r border-outline-3 font-mono pr-3 whitespace-nowrap tabular-nums"
                >
                  {{ formatMoney(row.supervisionAmount) }}
                </td>

                <!-- 现场指挥部数量 -->
                <td
                  class="px-1.5 py-1 border-r border-outline-3 w-[136px] min-w-[136px]"
                >
                  <input
                    v-if="!row.isSummaryRow"
                    v-model.number="row.headquartersQty"
                    type="number"
                    step="any"
                    :disabled="!permissions.headquarters"
                    :title="
                      row.headquartersQty !== null && row.headquartersQty !== undefined
                        ? String(row.headquartersQty)
                        : ''
                    "
                    class="w-full min-w-[120px] text-right bg-foundation border border-outline-3 rounded px-1.5 py-1 leading-4 focus:outline-none focus:border-primary disabled:opacity-60 font-mono text-[11px] tabular-nums [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-outer-spin-button]:m-0 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-inner-spin-button]:m-0"
                    @input="handleQtyInput(row, 'headquarters')"
                  />
                  <span
                    v-else
                    class="font-mono pr-1.5 inline-block w-full text-right whitespace-nowrap tabular-nums"
                  >
                    {{ formatQty(row.headquartersQty) }}
                  </span>
                </td>
                <!-- 现场指挥部金额 -->
                <td
                  class="px-2 py-2 text-right border-r border-outline-3 font-mono pr-3 whitespace-nowrap tabular-nums"
                >
                  {{ formatMoney(row.headquartersAmount) }}
                </td>

                <!-- 投资监理数量 -->
                <td
                  class="px-1.5 py-1 border-r border-outline-3 w-[136px] min-w-[136px] text-primary"
                >
                  <input
                    v-if="!row.isSummaryRow"
                    v-model.number="row.investmentQty"
                    type="number"
                    step="any"
                    :disabled="!permissions.investment"
                    :title="
                      row.investmentQty !== null && row.investmentQty !== undefined
                        ? String(row.investmentQty)
                        : ''
                    "
                    class="w-full min-w-[120px] text-right bg-foundation border border-outline-3 rounded px-1.5 py-1 leading-4 focus:outline-none focus:border-primary disabled:opacity-60 font-mono text-[11px] tabular-nums [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-outer-spin-button]:m-0 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-inner-spin-button]:m-0"
                    @input="handleQtyInput(row, 'investment')"
                  />
                  <span
                    v-else
                    class="font-mono pr-1.5 inline-block w-full text-right text-primary font-semibold whitespace-nowrap tabular-nums"
                  >
                    {{ formatQty(row.investmentQty) }}
                  </span>
                </td>
                <!-- 投资监理金额 -->
                <td
                  class="px-2 py-2 text-right border-r border-outline-3 font-mono text-primary font-semibold pr-3 whitespace-nowrap tabular-nums"
                >
                  {{ formatMoney(row.investmentAmount) }}
                </td>

                <!-- 8. 本年完成工程量 -->
                <!-- 数量 (本年累计 = 本年历史累计 + 本期投资监理量) -->
                <td
                  class="px-2 py-2 text-right border-r border-outline-3 font-mono pr-3 whitespace-nowrap tabular-nums"
                >
                  {{ formatQty(getYearlyCompletedQty(row)) }}
                </td>
                <!-- 工作量 -->
                <td
                  class="px-2 py-2 text-right border-r border-outline-3 font-mono pr-3 whitespace-nowrap tabular-nums"
                >
                  {{ formatMoney(row.yearlyAmount) }}
                </td>

                <!-- 9. 累计完成数 -->
                <!-- 数量 -->
                <td
                  class="px-2 py-2 text-right border-r border-outline-3 font-mono pr-3 whitespace-nowrap tabular-nums"
                >
                  {{ formatQty(getCumulativeCompletedQty(row)) }}
                </td>
                <!-- 累计完成工作量 -->
                <td
                  class="px-2 py-2 text-right border-r border-outline-3 font-mono text-success-darker pr-3 whitespace-nowrap tabular-nums"
                >
                  {{ formatMoney(row.cumulativeAmount) }}
                </td>
                <!-- 合同累计完成比例% -->
                <td
                  class="px-2 py-2 text-right border-r border-outline-3 font-mono pr-3 whitespace-nowrap tabular-nums"
                >
                  {{ getCumulativeRate(row) }}%
                </td>

                <!-- 10. 备注：流程结束前，当前节点审批人均可填写 -->
                <td class="px-2 py-1 border-r border-outline-3 w-[150px] min-w-[150px]">
                  <input
                    v-if="!row.isSummaryRow"
                    v-model="row.remark"
                    type="text"
                    maxlength="100"
                    placeholder="请输入备注"
                    aria-label="备注"
                    :disabled="!canEditRemark"
                    class="w-full min-w-[130px] bg-foundation border border-outline-3 rounded px-1.5 py-1 leading-4 focus:outline-none focus:border-primary disabled:opacity-60 text-[11px]"
                  />
                  <span v-else class="text-center text-foreground-2">-</span>
                </td>
              </tr>

              <!-- 展开展示的关联质量验收列表子行 -->
              <tr
                v-if="
                  !row.isSummaryRow &&
                  row.sourceAcceptanceIds?.length > 0 &&
                  expandedAcceptanceIds.has(row.boqItemId)
                "
                :key="`acceptance-details-${row.boqItemId}`"
                class="bg-info-lighter/5 border-b border-outline-3 text-[11px]"
              >
                <td colspan="25" class="px-8 py-3 bg-foundation-2">
                  <div
                    class="sticky left-8 rounded-md border border-outline-3 bg-foundation overflow-hidden max-w-5xl shadow-sm text-left"
                  >
                    <div
                      class="px-3 py-2 bg-foundation-2 font-medium text-foreground-2 border-b border-outline-3 flex items-center justify-between"
                    >
                      <span>关联的质量验收单列表</span>
                      <span class="text-xs text-foreground-3">
                        共 {{ row.sourceAcceptances?.length || 0 }} 个验收单
                      </span>
                    </div>
                    <table class="w-full text-left border-collapse">
                      <thead>
                        <tr
                          class="bg-foundation-3 text-foreground-2 border-b border-outline-3 font-semibold text-[10px]"
                        >
                          <th class="px-3 py-1.5 w-60">检验批编号-区域部位</th>
                          <th class="px-3 py-1.5">验收内容</th>
                          <th class="px-3 py-1.5 w-24 text-right pr-4">工程量</th>
                          <th class="px-3 py-1.5 w-24">查验人</th>
                          <th class="px-3 py-1.5 w-32">检查日期</th>
                          <th class="px-3 py-1.5 w-20 text-center">操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr
                          v-for="form in row.sourceAcceptances"
                          :key="form.id"
                          class="border-b border-outline-3 hover:bg-highlight-1/10 transition-colors last:border-0"
                        >
                          <td class="px-3 py-1.5 font-mono text-[10px]">
                            {{ formatAcceptanceLotAndPart(form) }}
                          </td>
                          <td class="px-3 py-1.5 text-[10px]">
                            {{ form.acceptanceContent || '-' }}
                          </td>
                          <td class="px-3 py-1.5 text-right font-mono pr-4 text-[10px]">
                            {{ formatQty(form.workVolume) }}
                          </td>
                          <td class="px-3 py-1.5 text-[10px]">
                            {{ form.inspectorName || '-' }}
                          </td>
                          <td class="px-3 py-1.5 text-[10px]">
                            {{ formatTimestamp(form.actualFinishDate) }}
                          </td>
                          <td class="px-3 py-1.5 text-center">
                            <button
                              v-if="!isReadOnly && isCurrentApprover"
                              class="text-danger hover:text-danger-darker font-medium transition-colors cursor-pointer text-[10px] bg-transparent border-0 px-1 py-0.5 rounded hover:bg-danger-lighter"
                              title="解除关联"
                              @click.stop="confirmRemoveAcceptance(row, form)"
                            >
                              删除
                            </button>
                            <span v-else class="text-foreground-3">-</span>
                          </td>
                        </tr>
                        <tr v-if="!row.sourceAcceptances?.length">
                          <td
                            colspan="6"
                            class="px-3 py-4 text-center text-foreground-3"
                          >
                            暂无关联的质量验收单数据
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>

      <!-- 右下角取消和保存操作区 -->
      <div
        v-if="!isReadOnly"
        class="flex-shrink-0 flex justify-end items-center gap-2 mt-4"
      >
        <FormButton color="outline" @click="closeTreeEdit">取消</FormButton>
        <FormButton
          v-if="isCurrentApprover"
          color="primary"
          :loading="treeSaving"
          @click="saveTreeItems"
        >
          保存数据
        </FormButton>
      </div>
    </div>

    <!-- 解除质量验收关联确认弹窗 -->
    <CommonConfirmDialog
      v-model:open="removeAcceptanceConfirmOpen"
      title="确认解除质量验收关联"
      :text="`确定要解除该质量验收单 '${formatAcceptanceDisplayLabel(
        acceptanceToRemove?.form
      )}' 与当前清单项的关联吗？解除后将重新计算该清单项的辅助验工量。`"
      confirm-text="确认解除"
      @confirm="submitRemoveAcceptance"
    />
  </div>
</template>

<script setup lang="ts">
/* eslint-disable */
import { computed, ref, shallowRef, watch } from 'vue'
import dayjs from 'dayjs'
import { preciseAdd, preciseMul } from '~~/lib/common/helpers/preciseMath'
import { ChevronLeftIcon } from '@heroicons/vue/24/outline'
import { FormButton } from '@speckle/ui-components'
import { ToastNotificationType, useGlobalToast } from '~~/lib/common/composables/toast'
import { useActiveUser } from '~~/lib/auth/composables/activeUser'
import type {
  ApprovalFlowInstance,
  ApprovalFlowInstanceStep
} from '~~/lib/common/generated/gql/graphql'

type MonthlyMeasurementNode = {
  id: string
  code: string
  baseDate: string
  startDate?: string | number | null
  endDate?: string | number | null
  safetyMeasureId?: string | null
  approveStatus?: string | null
  flowInstanceId?: string | null
  currentStepName?: string | null
  currentStepApprovers?: string[] | null
  unit?: string | null
  roundName?: string | null
  creator?: {
    id: string
    name: string
  } | null
}

const props = defineProps<{
  item: MonthlyMeasurementNode | null
  projectId: string
  flowInstance?: ApprovalFlowInstance | null
}>()

const apiOrigin = useApiOrigin()
const { userId, isAdmin } = useActiveUser()
const { triggerNotification } = useGlobalToast()
const route = useRoute()

const activeParentBoqItemId = ref<string | null>(null)
const activeParentBoqName = ref<string>('全部章节')
const treeRows = ref<any[]>([])
const originalRows = ref<any[]>([])
const treeSaving = ref(false)
const rowById = shallowRef<Map<string, any>>(new Map())
const rowsByDepth = shallowRef<Map<number, any[]>>(new Map())
const hasChildrenSet = shallowRef<Set<string>>(new Set())

// 本期并入安全文明措施费的叶子清单项数量（0 表示本期未并入）
const safetyMeasureItemCount = computed(
  () => treeRows.value.filter((row) => !row.isSummaryRow && row.isSafetyMeasure).length
)

const buildTreeIndex = (rows: any[]) => {
  const byId = new Map<string, any>()
  const depthMap = new Map<number, any[]>()
  const children = new Set<string>()

  rows.forEach((row) => {
    byId.set(row.boqItemId, row)
    const depth = Number(row.boqDepth || 0)
    const bucket = depthMap.get(depth)
    if (bucket) bucket.push(row)
    else depthMap.set(depth, [row])
  })

  rows.forEach((row) => {
    if (row.boqParentId) children.add(row.boqParentId)
  })

  rowById.value = byId
  rowsByDepth.value = depthMap
  hasChildrenSet.value = children
}

const isAdminOperationMode = computed(() => route.query.adminMode === '1')

// 流程回退到开始节点后，「开始」步骤重新变为待办，仅创建人或管理员
// 应恢复编辑权限。此时即便 URL 未带 mode=edit（如从详情页/查看看板直接进入），
// 也不应再被当作只读，否则发起人无法重新填报。
const isEditableAsStartApprover = computed(() => {
  const flow = props.flowInstance
  if (!flow || flow.status !== 'PENDING') return false
  const pendingStep = flow.steps?.find(
    (s: ApprovalFlowInstanceStep) => s.status === 'PENDING'
  )
  if (!pendingStep) return false
  const isStartStep =
    Number(pendingStep.stepIndex) === 0 || (pendingStep.name || '').trim() === '开始'
  if (!isStartStep) return false
  if (isAdmin.value) return true
  const currentUserId = userId.value
  if (!currentUserId) return false
  return props.item?.creator?.id === currentUserId
})

// 服务器管理员拥有与当前待办人相同的编辑权限，不受 URL mode 参数限制
const isReadOnly = computed(
  () =>
    !isAdmin.value &&
    ((route.query.mode !== 'edit' && !isEditableAsStartApprover.value) ||
      isAdminOperationMode.value)
)

const permissions = computed(() => {
  const result = {
    contractor: false,
    supervision: false,
    headquarters: false,
    investment: false,
    contract: false,
    leader: false,
    owner: false
  }

  if (isReadOnly.value) return result

  const statusUpper = String(props.item?.approveStatus || 'START').toUpperCase()
  const isDraft =
    !props.item?.approveStatus || statusUpper === 'START' || statusUpper === 'RETURNED'
  const currentUserId = userId.value

  if (!currentUserId) return result

  if (isDraft) {
    const creatorId = props.item?.creator?.id
    if (creatorId === currentUserId || isAdmin.value) {
      result.contractor = true
    }
    return result
  }

  if (props.flowInstance && props.flowInstance.status === 'PENDING') {
    const pendingStep = props.flowInstance.steps?.find(
      (s: ApprovalFlowInstanceStep) => s.status === 'PENDING'
    )
    if (pendingStep) {
      const stepName = (pendingStep.name || '').trim()
      const approverIds = pendingStep.approverIds || []
      const isStep = (names: string[]) => names.includes(stepName)
      const isStartStep = Number(pendingStep.stepIndex) === 0 || isStep(['开始'])

      if (isStartStep) {
        const creatorId = props.item?.creator?.id
        if (creatorId === currentUserId || isAdmin.value) {
          result.contractor = true
        }
      } else if (approverIds.includes(currentUserId) || isAdmin.value) {
        // 管理员视为当前待办人，按当前步骤获得相同角色权限
        if (isStep(['施工单位'])) result.contractor = true
        if (isStep(['施工监理经办人', '施工监理总监', '施工监理', '监理', '专业监理']))
          result.supervision = true
        if (isStep(['现场指挥部经办人', '现场指挥', '现场指挥部', '指挥部']))
          result.headquarters = true
        if (isStep(['投资监理经办人', '投资监理总监', '投资监理']))
          result.investment = true
        if (
          isStep([
            '合约管理部经办人',
            '合约管理部负责人',
            '计划合同部',
            '合约部',
            '合约管理部'
          ])
        )
          result.contract = true
        if (isStep(['分管领导'])) result.leader = true
        if (
          isStep(['合约管理部负责人', '分管领导', '计划合同部', '合约部', '合约管理部'])
        )
          result.owner = true
      }
    }
  }

  return result
})

const isCurrentApprover = computed(() => {
  if (isReadOnly.value || isAdminOperationMode.value) return false
  const statusUpper = String(props.item?.approveStatus || 'START').toUpperCase()
  const isDraft =
    !props.item?.approveStatus || statusUpper === 'START' || statusUpper === 'RETURNED'
  const currentUserId = userId.value
  if (!currentUserId) return false

  // 服务器管理员拥有与当前待办人相同的编辑权限
  if (isAdmin.value) return isDraft || props.flowInstance?.status === 'PENDING'

  if (isDraft) {
    const creatorId = props.item?.creator?.id
    return creatorId === currentUserId
  }

  if (props.flowInstance && props.flowInstance.status === 'PENDING') {
    const pendingStep = props.flowInstance.steps?.find((s) => s.status === 'PENDING')
    if (pendingStep) {
      const isStartStep =
        Number(pendingStep.stepIndex) === 0 ||
        (pendingStep.name || '').trim() === '开始'
      if (isStartStep) {
        return props.item?.creator?.id === currentUserId
      }
      const approverIds = pendingStep.approverIds || []
      return approverIds.includes(currentUserId)
    }
  }

  return false
})

/**
 * 备注列可编辑条件：流程结束前，当前节点审批人均可填写（与角色列无关）。
 * 草稿期由创建人填写，后端 checkEditableBeforeFlowEnd 同口径校验。
 */
const canEditRemark = computed(() => isCurrentApprover.value)

// 寻找子树 ID
const getSubtreeItemIds = (rootId: string, allItems: any[]): Set<string> => {
  const childMap = new Map<string, string[]>()
  allItems.forEach((item) => {
    if (item.boqParentId) {
      if (!childMap.has(item.boqParentId)) childMap.set(item.boqParentId, [])
      childMap.get(item.boqParentId)!.push(item.boqItemId)
    }
  })
  const subtreeIds = new Set<string>()
  const traverse = (id: string) => {
    subtreeIds.add(id)
    const children = childMap.get(id) || []
    children.forEach((cId) => traverse(cId))
  }
  traverse(rootId)
  return subtreeIds
}

// 供 template 渲染的可见行（折叠隐藏逻辑）
const visibleTreeRows = computed(() => {
  const collapsedSet = new Set<string>()
  treeRows.value.forEach((row) => {
    if (row.isExpanded === false) {
      collapsedSet.add(row.boqItemId)
    }
  })

  return treeRows.value.filter((row) => {
    let pId = row.boqParentId
    while (pId && pId !== activeParentBoqItemId.value) {
      if (collapsedSet.has(pId)) {
        return false
      }
      const parentRow = rowById.value.get(pId)
      pId = parentRow ? parentRow.boqParentId : null
    }
    if (activeParentBoqItemId.value && row.boqItemId !== activeParentBoqItemId.value) {
      if (collapsedSet.has(activeParentBoqItemId.value)) {
        return false
      }
    }
    return true
  })
})

const hasChildren = (row: any) => {
  return hasChildrenSet.value.has(row.boqItemId)
}

const toggleExpand = (row: any) => {
  row.isExpanded = !row.isExpanded
}

const toSafeNumber = (value: any) => {
  const num = Number(value)
  return Number.isFinite(num) ? num : 0
}

// 后端 numeric 列经 pg 驱动返回的是字符串（如 "120.5000"），
// 直接相加会变成字符串拼接（"120.500030.2500"），必须先转成数字再相加
const getYearlyCompletedQty = (row: any) => {
  if (!row) return 0
  return toSafeNumber(row.yearlyCumulativeQty) + toSafeNumber(row.investmentQty)
}

const getCumulativeCompletedQty = (row: any) => {
  if (!row) return 0
  return toSafeNumber(row.lastCumulativeQty) + toSafeNumber(row.investmentQty)
}

const getCumulativeRate = (row: any) => {
  const denominator = toSafeNumber(row.reviewAmount || row.contractAmount)
  if (denominator <= 0) return '0.00'
  const cumulativeAmount = toSafeNumber(row.cumulativeAmount)
  return ((cumulativeAmount / denominator) * 100).toFixed(2)
}

const isOverCompleted = (row: any) => {
  if (!row) return false
  const rate = Number(getCumulativeRate(row))
  return !isNaN(rate) && rate > 100
}

const getStickyCellBgClass = (row: any) => {
  if (isOverCompleted(row)) {
    return 'bg-[#fef2f2] dark:bg-[#3a1620]'
  }
  if (row.isSummaryRow) {
    return 'bg-foundation-2'
  }
  if (row.sourceAcceptanceIds && row.sourceAcceptanceIds.length > 0) {
    return 'bg-[#eff6ff] dark:bg-[#172536]'
  }
  return 'bg-foundation'
}

let recalcRaf: number | null = null
const scheduleRecalculate = () => {
  if (recalcRaf) return
  recalcRaf = requestAnimationFrame(() => {
    recalcRaf = null
    recalculateTreeRows()
  })
}

const handleQtyInput = (
  row: any,
  type: 'contractor' | 'supervision' | 'headquarters' | 'investment'
) => {
  const val = row[`${type}Qty`]

  if (type === 'contractor') {
    row.supervisionQty = val
    row.headquartersQty = val
    row.investmentQty = val
  } else if (type === 'supervision') {
    row.headquartersQty = val
    row.investmentQty = val
  } else if (type === 'headquarters') {
    row.investmentQty = val
  }

  scheduleRecalculate()
}

// 自底向上重新计算汇总
const recalculateTreeRows = () => {
  if (!treeRows.value.length) return

  treeRows.value.forEach((row) => {
    if (row.isSummaryRow) {
      row.contractorQty = 0
      row.supervisionQty = 0
      row.headquartersQty = 0
      row.investmentQty = 0
      row.measuredQtyDefault = 0
      row.lastCumulativeQty = 0
      row.yearlyCumulativeQty = 0
      row.pendingTotalQty = 0
      row.totalQuantityWithChanges = null
      row.reviewAmount = null
      row.reviewPrice = null

      // 汇总行金额初始化
      row.contractAmount = 0
      row.contractorAmount = 0
      row.supervisionAmount = 0
      row.headquartersAmount = 0
      row.investmentAmount = 0
      row.yearlyAmount = 0
      row.cumulativeAmount = 0
    } else {
      // 明细行金额初始化
      const price = toSafeNumber(row.price)
      const pendingTotalQty = toSafeNumber(row.pendingTotalQty)
      const contractorQty = toSafeNumber(row.contractorQty)
      const supervisionQty = toSafeNumber(row.supervisionQty)
      const headquartersQty = toSafeNumber(row.headquartersQty)
      const investmentQty = toSafeNumber(row.investmentQty)
      const yearlyCumulativeQty = toSafeNumber(row.yearlyCumulativeQty)
      const lastCumulativeQty = toSafeNumber(row.lastCumulativeQty)
      const boqAmount = toSafeNumber(row.boqAmount)

      // 复核量相关
      const rawReviewPrice =
        row.reviewPrice !== null &&
        row.reviewPrice !== undefined &&
        row.reviewPrice !== '' &&
        !isNaN(Number(row.reviewPrice))
          ? Number(row.reviewPrice)
          : null
      const finalPrice = rawReviewPrice ?? (price > 0 ? price : 0)

      const totalQuantityWithChanges =
        row.totalQuantityWithChanges !== null &&
        row.totalQuantityWithChanges !== undefined &&
        row.totalQuantityWithChanges !== ''
          ? Number(row.totalQuantityWithChanges)
          : null
      let reviewAmount =
        row.reviewAmount !== null &&
        row.reviewAmount !== undefined &&
        row.reviewAmount !== ''
          ? Number(row.reviewAmount)
          : null
      if (
        reviewAmount === null &&
        finalPrice > 0 &&
        totalQuantityWithChanges !== null
      ) {
        reviewAmount = Number((finalPrice * totalQuantityWithChanges).toFixed(2))
      }
      if (reviewAmount === null) {
        reviewAmount =
          row.boqAmount !== undefined && row.boqAmount !== null
            ? boqAmount
            : pendingTotalQty * finalPrice
      }

      row.reviewPrice = rawReviewPrice
      row.totalQuantityWithChanges = totalQuantityWithChanges
      row.reviewAmount = reviewAmount

      const hasBoqAmount =
        row.boqAmount !== undefined &&
        row.boqAmount !== null &&
        row.boqAmount !== '' &&
        !isNaN(Number(row.boqAmount))
      row.contractAmount = hasBoqAmount
        ? preciseAdd(boqAmount, 0)
        : preciseMul(pendingTotalQty, price)
      row.contractorAmount = preciseMul(contractorQty, finalPrice)
      row.supervisionAmount = preciseMul(supervisionQty, finalPrice)
      row.headquartersAmount = preciseMul(headquartersQty, finalPrice)
      row.investmentAmount = preciseMul(investmentQty, finalPrice)
      row.yearlyAmount = preciseAdd(
        preciseMul(yearlyCumulativeQty, finalPrice),
        row.investmentAmount
      )
      row.cumulativeAmount = preciseAdd(
        preciseMul(lastCumulativeQty, finalPrice),
        row.investmentAmount
      )
    }
  })

  const depths = Array.from(rowsByDepth.value.keys()).sort((a, b) => b - a)
  depths.forEach((depth) => {
    const rows = rowsByDepth.value.get(depth)
    if (!rows) return
    rows.forEach((row) => {
      if (!row.boqParentId) return
      const parent = rowById.value.get(row.boqParentId)
      if (!parent || !parent.isSummaryRow) return
      parent.contractorQty = preciseAdd(
        parent.contractorQty || 0,
        row.contractorQty || 0
      )
      parent.supervisionQty = preciseAdd(
        parent.supervisionQty || 0,
        row.supervisionQty || 0
      )
      parent.headquartersQty = preciseAdd(
        parent.headquartersQty || 0,
        row.headquartersQty || 0
      )
      parent.investmentQty = preciseAdd(
        parent.investmentQty || 0,
        row.investmentQty || 0
      )
      parent.measuredQtyDefault = preciseAdd(
        parent.measuredQtyDefault || 0,
        row.measuredQtyDefault || 0
      )
      parent.lastCumulativeQty = preciseAdd(
        parent.lastCumulativeQty || 0,
        row.lastCumulativeQty || 0
      )
      parent.yearlyCumulativeQty = preciseAdd(
        parent.yearlyCumulativeQty || 0,
        row.yearlyCumulativeQty || 0
      )
      parent.pendingTotalQty = preciseAdd(
        parent.pendingTotalQty || 0,
        row.pendingTotalQty || 0
      )

      if (
        row.totalQuantityWithChanges !== null &&
        row.totalQuantityWithChanges !== undefined
      ) {
        parent.totalQuantityWithChanges = preciseAdd(
          parent.totalQuantityWithChanges || 0,
          row.totalQuantityWithChanges
        )
      }
      if (row.reviewAmount !== null && row.reviewAmount !== undefined) {
        parent.reviewAmount = preciseAdd(parent.reviewAmount || 0, row.reviewAmount)
      }

      // 累加金额
      parent.contractAmount = preciseAdd(
        parent.contractAmount || 0,
        row.contractAmount || 0
      )
      parent.contractorAmount = preciseAdd(
        parent.contractorAmount || 0,
        row.contractorAmount || 0
      )
      parent.supervisionAmount = preciseAdd(
        parent.supervisionAmount || 0,
        row.supervisionAmount || 0
      )
      parent.headquartersAmount = preciseAdd(
        parent.headquartersAmount || 0,
        row.headquartersAmount || 0
      )
      parent.investmentAmount = preciseAdd(
        parent.investmentAmount || 0,
        row.investmentAmount || 0
      )
      parent.yearlyAmount = preciseAdd(parent.yearlyAmount || 0, row.yearlyAmount || 0)
      parent.cumulativeAmount = preciseAdd(
        parent.cumulativeAmount || 0,
        row.cumulativeAmount || 0
      )
    })
  })
}

// 加载数据
const loadTreeData = async () => {
  if (!props.item?.id || !props.projectId) return
  try {
    const list = await $fetch<any[]>(
      `${apiOrigin}/api/v1/projects/${props.projectId}/monthly-measurements/${props.item.id}/detail-items`
    )

    const boqItemId = (route.query.boqItemId as string) || null
    const boqName = (route.query.boqName as string) || '全部章节'

    activeParentBoqItemId.value = boqItemId
    activeParentBoqName.value = boqName

    list.forEach((row) => {
      row.isExpanded = true
    })

    originalRows.value = JSON.parse(JSON.stringify(list))

    if (boqItemId) {
      const subtreeSet = getSubtreeItemIds(boqItemId, list)
      treeRows.value = list.filter((row) => subtreeSet.has(row.boqItemId))
    } else {
      treeRows.value = list
    }

    buildTreeIndex(treeRows.value)
    recalculateTreeRows()
  } catch {
    triggerNotification({
      title: '加载失败',
      description: '明细清单获取失败',
      type: ToastNotificationType.Danger
    })
  }
}

const closeTreeEdit = () => {
  navigateTo({
    path: `/projects/${props.projectId}/work-valuation/monthly-measurement/${props.item?.id}/acceptance`,
    query: {
      mode: route.query.mode || ''
    }
  })
}

const saveTreeItems = async () => {
  if (!props.item?.id || !props.projectId || !treeRows.value.length) return
  treeSaving.value = true
  try {
    const changedRows = treeRows.value
      .filter((row) => !row.isSummaryRow)
      .filter((row) => {
        const orig = originalRows.value.find((o) => o.boqItemId === row.boqItemId)
        if (!orig) return true
        return (
          Number(row.contractorQty || 0) !== Number(orig.contractorQty || 0) ||
          Number(row.supervisionQty || 0) !== Number(orig.supervisionQty || 0) ||
          Number(row.headquartersQty || 0) !== Number(orig.headquartersQty || 0) ||
          Number(row.investmentQty || 0) !== Number(orig.investmentQty || 0) ||
          String(row.remark ?? '').trim() !== String(orig.remark ?? '').trim()
        )
      })

    if (changedRows.length === 0) {
      triggerNotification({
        title: '提示',
        description: '未检测到任何修改',
        type: ToastNotificationType.Info
      })
      closeTreeEdit()
      return
    }

    const itemsPayload = changedRows.map((row) => ({
      boqItemId: row.boqItemId,
      contractorQty: Number(row.contractorQty || 0),
      supervisionQty: Number(row.supervisionQty || 0),
      headquartersQty: Number(row.headquartersQty || 0),
      investmentQty: Number(row.investmentQty || 0),
      remark: String(row.remark ?? '').trim()
    }))

    await $fetch(
      `${apiOrigin}/api/v1/projects/${props.projectId}/monthly-measurements/${props.item.id}/detail-items`,
      {
        method: 'PATCH',
        body: { items: itemsPayload }
      }
    )
    triggerNotification({
      title: '保存成功',
      description: '明细清单数据保存成功！',
      type: ToastNotificationType.Success
    })
    closeTreeEdit()
  } catch (err: any) {
    triggerNotification({
      title: '保存失败',
      description: err.data?.error || '明细保存失败',
      type: ToastNotificationType.Danger
    })
  } finally {
    treeSaving.value = false
  }
}

watch(
  () => [
    props.item?.id,
    props.item?.baseDate,
    props.item?.startDate,
    props.item?.endDate,
    props.item?.safetyMeasureId
  ],
  () => {
    if (props.item?.id) {
      void loadTreeData()
    }
  },
  { immediate: true }
)

const expandedAcceptanceIds = ref<Set<string>>(new Set())
const toggleExpandAcceptance = (boqItemId: string) => {
  if (expandedAcceptanceIds.value.has(boqItemId)) {
    expandedAcceptanceIds.value.delete(boqItemId)
  } else {
    expandedAcceptanceIds.value.add(boqItemId)
  }
}

const formatTimestamp = (val: any) => {
  if (!val) return '-'
  const num = Number(val)
  if (isNaN(num)) return val
  return dayjs(num).format('YYYY-MM-DD')
}

const formatAcceptanceLotAndPart = (
  form:
    | {
        inspectionLotNumber?: string | null
        acceptancePart?: string | null
      }
    | null
    | undefined
) => {
  const lot = String(form?.inspectionLotNumber || '').trim()
  const part = String(form?.acceptancePart || '').trim()
  if (lot && part) return `${lot}-${part}`
  return lot || part || '-'
}

const formatAcceptanceDisplayLabel = (
  form:
    | {
        inspectionLotNumber?: string | null
        acceptancePart?: string | null
        code?: string | null
        name?: string | null
      }
    | null
    | undefined
) => {
  const lotAndPart = formatAcceptanceLotAndPart(form)
  if (lotAndPart !== '-') return lotAndPart
  return String(form?.code || form?.name || '').trim()
}

const removeAcceptanceConfirmOpen = ref(false)
const acceptanceToRemove = ref<{ row: any; form: any } | null>(null)

const confirmRemoveAcceptance = (row: any, form: any) => {
  acceptanceToRemove.value = { row, form }
  removeAcceptanceConfirmOpen.value = true
}

const submitRemoveAcceptance = async () => {
  if (!acceptanceToRemove.value || !props.projectId || !props.item?.id) return
  const { form } = acceptanceToRemove.value
  try {
    await $fetch(
      `${apiOrigin}/api/v1/projects/${props.projectId}/monthly-measurements/${props.item.id}/quality-acceptance/${form.id}`,
      { method: 'DELETE' }
    )
    triggerNotification({
      title: '解除关联成功',
      description: `质量验收单 '${formatAcceptanceDisplayLabel(
        form
      )}' 已成功解除关联！`,
      type: ToastNotificationType.Success
    })
    await loadTreeData()
  } catch (err: any) {
    triggerNotification({
      title: '解除关联失败',
      description: err.data?.error || '解除关联操作失败',
      type: ToastNotificationType.Danger
    })
  } finally {
    removeAcceptanceConfirmOpen.value = false
    acceptanceToRemove.value = null
  }
}

const moneyFormatter = new Intl.NumberFormat('zh-CN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
})

const formatMoney = (value: number | null | undefined) => {
  if (value === null || value === undefined) return '-'
  if (!Number.isFinite(Number(value))) return '-'
  return moneyFormatter.format(value)
}

const formatQty = (value: any) => {
  if (value === null || value === undefined || value === '') return '-'
  const num = Number(value)
  if (isNaN(num)) return '-'
  if (Number.isInteger(num)) return `${num}`
  return num.toFixed(2)
}
</script>

<style scoped>
.monthly-detail-table > thead > tr > th,
.monthly-detail-table > tbody > tr > td {
  @apply border-b border-outline-3;
}

/* 微调日期输入框 */
:deep(input[type='date']) {
  font-size: 11px;
  padding: 3px 6px;
}

@media print {
  tr {
    background-color: transparent !important;
  }
}
</style>
