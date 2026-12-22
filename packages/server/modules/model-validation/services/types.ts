export type DisciplineKey =
  | 'architecture'
  | 'structure'
  | 'water'
  | 'hvac'
  | 'electrical'
  | 'generic'

export type DeclaredDiscipline = 'auto' | 'integrated' | DisciplineKey

export const DISCIPLINE_KEYS: readonly DisciplineKey[] = [
  'architecture',
  'structure',
  'water',
  'hvac',
  'electrical',
  'generic'
] as const

export const DISCIPLINE_LABELS: Record<DisciplineKey, string> = {
  architecture: '建筑',
  structure: '结构',
  water: '水系统',
  hvac: '暖通',
  electrical: '电气',
  generic: '未归类'
}

export const DECLARED_DISCIPLINE_LABELS: Record<DeclaredDiscipline, string> = {
  auto: '自动识别',
  integrated: '综合合模',
  architecture: '建筑',
  structure: '结构',
  water: '水系统',
  hvac: '暖通',
  electrical: '电气',
  generic: '未归类 / 常规模型'
}

export type SourceDisciplineCounts = Partial<Record<DisciplineKey, number>>

export type SourceCountsOrigin =
  | 'rvt_worker'
  | 'worker_reported'
  | 'ifc_local_parse'
  | 'manual'

export type Point3D = {
  x: number
  y: number
  z: number
}

export type BoundingBox3D = {
  minX: number
  minY: number
  minZ: number
  maxX: number
  maxY: number
  maxZ: number
}

export type ConnectorInfo = {
  connected: boolean
  origin?: Point3D | null
  domain?: string | null
}

export type ElementShapeKind = 'linear_mep' | 'point_mep' | 'arch_struct'

export type NormalizedElement = {
  speckleId: string
  sourceFormat: 'revit' | 'ifc' | 'other'
  elementId: string
  uniqueId: string
  name: string
  category: string
  builtInCategory: string
  ifcType: string
  family: string
  type: string
  level: string
  discipline: DisciplineKey
  isFireProtection: boolean
  isMepNetwork: boolean
  isDimensionTarget: boolean
  shapeKind: ElementShapeKind
  systemName: string
  systemClassification: string
  materials: string[]
  hasCoreDimension: boolean
  sizeKey: string
  bbox: BoundingBox3D | null
  center: Point3D | null
  basePoint: Point3D | null
  lineStart: Point3D | null
  lineEnd: Point3D | null
  lengthMeters: number | null
  meshFaceCount: number
  bboxVolume: number
  hasGeometry: boolean
  connectors: ConnectorInfo[]
}

export type DeclaredSystemInfo = {
  speckleId: string
  elementId: string
  uniqueId: string
  name: string
  category: string
  systemClass: 'water' | 'hvac' | 'electrical' | 'other'
}

export type LevelMeta = {
  name: string
  elevationMeters: number | null
}

export type ExtractedModelData = {
  sourceFormat: 'revit' | 'ifc' | 'mixed' | 'other'
  rootUnits: string
  elements: NormalizedElement[]
  declaredSystems: DeclaredSystemInfo[]
  levels: LevelMeta[]
  excludedAuxiliaryCount: number
  hasConnectorData: boolean
}

export type IssueSeverity = '必检报错' | '提示项' | '选配报错' | '选配提示'

export type DataConsistencyIssueRow = {
  index: number
  subCheck: string
  severity: IssueSeverity
  issueType: string
  discipline: string
  system: string
  level: string
  category: string
  familyType: string
  elementId: string
  uniqueId: string
  fieldName: string
  currentValue: string
  description: string
  locationPath: string
}

export type SpatialRelationIssueRow = {
  index: number
  subCheck: string
  severity: IssueSeverity
  issueType: string
  discipline: string
  system: string
  level: string
  category: string
  familyType: string
  elementIdGroup: string
  uniqueId: string
  x: string
  y: string
  z: string
  quantifiedValue: string
  description: string
  locationPath: string
}

export type OverviewRow = {
  seq: string
  module: string
  checkName: string
  attribute: string
  checkedCount: string
  issueCount: string
  status: string
  detailRef: string
  passed: boolean
}

export type ReconciliationRow = {
  discipline: DisciplineKey
  sourceCount: number | null
  platformCount: number
  diff: number | null
  diffRate: string
  result: string
}

export type DataSummaryRow = {
  key: string
  checkedCount: number
  issueCount: number
  issueRate: string
}

export type DisciplineSummaryRow = {
  discipline: DisciplineKey
  count: number
  ratio: string
  relation: string
  remark: string
}

export type StoreyMatrixRow = {
  level: string
  counts: Record<DisciplineKey, number>
  faultDisciplines: DisciplineKey[]
  total: number
  status: string
  isUnassigned?: boolean
}

export type SpatialSummaryRow = {
  key: string
  groupOrIssueCount: string
  affectedElementCount: string
}

export type ValidationMetadataInput = {
  reportNo: string
  modelName: string
  fileFormat?: string | null
  fileSizeBytes?: number | null
  uploadTime?: Date | null
  validationTime?: Date | null
  conversionTaskId?: string | null
  declaredDiscipline?: DeclaredDiscipline
  platformInfo?: string | null
  sourceCounts?: SourceDisciplineCounts | null
  sourceCategoryCounts?: Record<string, number> | null
  sourceCountsOrigin?: SourceCountsOrigin | null
  excludedSourceAuxiliaryCount?: number | null
  enableTopologyCheck?: boolean
  duplicateToleranceMeters?: number
  outlierDistanceMeters?: number
  topologyGapMeters?: number
}

export type ValidationSummary = {
  metadata: {
    reportNo: string
    modelName: string
    fileFormatDisplay: string
    uploadTimeDisplay: string
    validationTimeDisplay: string
    conversionTaskIdDisplay: string
    durationDisplay: string
    durationMs: number
    declaredDiscipline: DeclaredDiscipline
    declaredDisciplineDisplay: string
    resolvedPrimaryDiscipline: DisciplineKey | null
    totalElements: number
    excludedAuxiliaryCount: number
    activeDomainCount: number
    activeSystemCount: number
    activeLevelCount: number
    domainSystemLevelDisplay: string
    connectorModeDisplay: string
    platformInfoDisplay: string
    ruleTypeDisplay: string
    sourceFormat: ExtractedModelData['sourceFormat']
  }
  overview: {
    rows: OverviewRow[]
    totalCheckedDisplay: string
    totalIssues: number
    passedCount: number
    pendingCount: number
    summaryStatusDisplay: string
  }
  reconciliation: {
    hasSourceCounts: boolean
    sourceCountsOrigin?: SourceCountsOrigin | null
    sourceCategoryCounts?: Record<string, number> | null
    excludedSourceAuxiliaryCount?: number | null
    rows: ReconciliationRow[]
    totalSourceCount: number | null
    totalPlatformCount: number
    totalDiff: number | null
    totalDiffRate: string
    totalResult: string
  }
  dataSummary: {
    rows: Record<string, DataSummaryRow>
  }
  disciplineDistribution: {
    rows: DisciplineSummaryRow[]
    totalCount: number
    fireProtectionCount: number
  }
  storeyMatrix: {
    rows: StoreyMatrixRow[]
    unassignedRow: StoreyMatrixRow
    totals: Record<DisciplineKey, number>
    grandTotal: number
    faultCount: number
  }
  spatialSummary: {
    rows: Record<string, SpatialSummaryRow>
    totalGroupsOrIssues: number
    totalAffectedElements: number
    topologyEnabled: boolean
  }
  attachments: {
    dataIssueCount: number
    spatialIssueCount: number
  }
}

export type ValidationResult = {
  summary: ValidationSummary
  dataIssues: DataConsistencyIssueRow[]
  spatialIssues: SpatialRelationIssueRow[]
}
