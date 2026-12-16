export const ApprovalFlowCategory = {
  MODEL_REVIEW: { id: 'MODEL_REVIEW', name: '模型审核', resourceType: 'MODEL' },
  QUALITY_ACCEPTANCE: {
    id: 'QUALITY_ACCEPTANCE',
    name: '质量验收',
    resourceType: 'FORMS'
  },
  MONTHLY_INSPECTION: {
    id: 'MONTHLY_INSPECTION',
    name: '月度验工',
    resourceType: 'FORMS'
  },
  SAFETY_MEASURE: {
    id: 'SAFETY_MEASURE',
    name: '安全文明措施费',
    resourceType: 'FORMS'
  },
  BOQ_REVIEW: { id: 'BOQ_REVIEW', name: '清单审核', resourceType: 'FORMS' }
} as const

export type ApprovalFlowCategoryId = keyof typeof ApprovalFlowCategory

const CATEGORY_SEARCH_VALUES: Record<ApprovalFlowCategoryId, string[]> = {
  MODEL_REVIEW: ['MODEL_REVIEW', '模型审核', '模型', '模型管理'],
  QUALITY_ACCEPTANCE: ['QUALITY_ACCEPTANCE', '质量验收', '质量验收审核'],
  SAFETY_MEASURE: ['SAFETY_MEASURE', '安全文明措施费', '安全文明措施'],
  BOQ_REVIEW: ['BOQ_REVIEW', '清单审核', '清单变更', '复核工程量', '签证变更'],
  MONTHLY_INSPECTION: ['MONTHLY_INSPECTION', '月度验工', '表单', '验工计价']
}

export const getCategorySearchValues = (
  categoryId: ApprovalFlowCategoryId
): string[] => {
  return [...(CATEGORY_SEARCH_VALUES[categoryId] || [categoryId])]
}

export const normalizeCategory = (
  category: string | null | undefined
): ApprovalFlowCategoryId => {
  const c = category?.trim()
  if (!c) return 'MONTHLY_INSPECTION'
  if (c === 'MODEL_REVIEW' || c === '模型审核' || c === '模型' || c === '模型管理') {
    return 'MODEL_REVIEW'
  }
  if (c === 'SAFETY_MEASURE' || c === '安全文明措施费' || c === '安全文明措施') {
    return 'SAFETY_MEASURE'
  }
  if (
    c === 'BOQ_REVIEW' ||
    c === '清单审核' ||
    c === '清单变更' ||
    c === '复核工程量' ||
    c === '签证变更'
  ) {
    return 'BOQ_REVIEW'
  }
  if (c === 'QUALITY_ACCEPTANCE' || c === '质量验收' || c === '质量验收审核') {
    return 'QUALITY_ACCEPTANCE'
  }
  if (
    c === 'MONTHLY_INSPECTION' ||
    c === '月度验工' ||
    c === '表单' ||
    c === '验工计价'
  ) {
    return 'MONTHLY_INSPECTION'
  }
  return 'MONTHLY_INSPECTION'
}
