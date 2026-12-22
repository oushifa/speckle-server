import {
  isDuctElementForConflict,
  isWaterElementForConflict
} from '@/modules/model-validation/services/discipline'
import {
  distance3D,
  distanceToBboxOutside,
  SpatialHashGrid
} from '@/modules/model-validation/services/geometry'
import {
  DECLARED_DISCIPLINE_LABELS,
  DISCIPLINE_KEYS,
  DISCIPLINE_LABELS,
  type BoundingBox3D,
  type DataConsistencyIssueRow,
  type DataSummaryRow,
  type DeclaredDiscipline,
  type DisciplineKey,
  type DisciplineSummaryRow,
  type ExtractedModelData,
  type NormalizedElement,
  type OverviewRow,
  type Point3D,
  type ReconciliationRow,
  type SpatialRelationIssueRow,
  type SpatialSummaryRow,
  type StoreyMatrixRow,
  type ValidationMetadataInput,
  type ValidationResult,
  type ValidationSummary
} from '@/modules/model-validation/services/types'

const INVALID_PLACEHOLDERS = new Set([
  '',
  '-',
  '—',
  '--',
  '无',
  '无名',
  '未命名',
  '未指定',
  '未知',
  'none',
  'null',
  'nil',
  'n/a',
  'na',
  'default',
  'undefined',
  'unnamed',
  'unknown'
])

const isPlaceholderValue = (val: string | null | undefined): boolean => {
  const s = (val || '').trim().toLowerCase()
  return INVALID_PLACEHOLDERS.has(s)
}

// Hard illegal characters per template: \ : * ? " < > |, newlines, control chars, garbled U+FFFD
const ILLEGAL_NAME_REGEX = /[\\:*?"<>|\r\n\x00-\x1f\x7f\uFFFD]/

const formatPercent = (numerator: number, denominator: number): string => {
  if (denominator <= 0) return '0.00%'
  return `${((numerator / denominator) * 100).toFixed(2)}%`
}

const formatCoord = (n: number | null | undefined): string =>
  typeof n === 'number' && Number.isFinite(n) ? n.toFixed(3) : '—'

const formatFileSize = (bytes: number | null | undefined): string => {
  if (!bytes || bytes <= 0) return '—'
  if (bytes >= 1024 * 1024 * 1024)
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${bytes} B`
}

const formatDateTime = (d: Date | null | undefined): string => {
  if (!d || Number.isNaN(d.getTime())) return '—'
  const pad = (v: number) => String(v).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

const formatDuration = (ms: number): string => {
  if (ms < 1000) return `${Math.max(1, Math.round(ms))} ms`
  return `${(ms / 1000).toFixed(2)} s`
}

const buildLocationPath = (el: {
  discipline: DisciplineKey
  systemName?: string
  level?: string
  category?: string
  family?: string
  type?: string
  elementId?: string
}): string => {
  const disc = DISCIPLINE_LABELS[el.discipline]
  const sys = el.systemName?.trim() || '未归属'
  const lvl = el.level?.trim() || '—'
  const cat = el.category?.trim() || '未分类'
  const famType =
    el.family && el.type && el.family !== el.type
      ? `${el.family} / ${el.type}`
      : el.type || el.family || '—'
  const id = el.elementId?.trim() || '—'
  return `${disc} / ${sys} / ${lvl} / ${cat} / ${famType} / ${id}`
}

const formatFamilyType = (el: { family?: string; type?: string }): string => {
  const f = (el.family || '').trim()
  const t = (el.type || '').trim()
  if (f && t && f !== t) return `${f} / ${t}`
  return t || f || '—'
}

/**
 * Natural BIM floor sorting when elevation is not present.
 */
const parseFloorSortRank = (name: string): number => {
  const s = name.trim().toUpperCase()
  if (/^(B|BF|BASEMENT|地下|负)[-\s]?(\d+)/.test(s)) {
    const m = s.match(/(\d+)/)
    return m ? -parseInt(m[1], 10) : -1
  }
  if (/^-\s*(\d+)\s*F?/.test(s)) {
    const m = s.match(/(\d+)/)
    return m ? -parseInt(m[1], 10) : -1
  }
  if (s === 'G/F' || s === 'GF' || s === 'GROUND' || s === '首层' || s === '底层') {
    return 0
  }
  if (/^(RF|ROOF|屋面|屋顶|顶层|机房层)/.test(s)) {
    return 10000
  }
  if (/^(M|MEZZ|夹层)/.test(s)) {
    return 0.5
  }
  const fMatch = s.match(/(\d+)\s*\/?\s*F|F\s*(\d+)|L\s*(\d+)|(\d+)\s*层/)
  if (fMatch) {
    const num = fMatch[1] || fMatch[2] || fMatch[3] || fMatch[4]
    if (num) return parseInt(num, 10)
  }
  return 5000
}

const computeRobustMainBodyBbox = (
  elements: NormalizedElement[]
): BoundingBox3D | null => {
  const centers: Point3D[] = []
  for (const el of elements) {
    if (el.center) centers.push(el.center)
  }
  if (centers.length === 0) return null

  const xs = centers.map((c) => c.x).sort((a, b) => a - b)
  const ys = centers.map((c) => c.y).sort((a, b) => a - b)
  const zs = centers.map((c) => c.z).sort((a, b) => a - b)

  const percentile = (arr: number[], p: number) => {
    const idx = Math.min(arr.length - 1, Math.max(0, Math.floor((arr.length - 1) * p)))
    return arr[idx]
  }

  // Use IQR fences (with a generous 3xIQR + 100m floor) to exclude extreme outliers
  // without shrinking normal large buildings or breaking HK1980 big coordinates.
  const q1x = percentile(xs, 0.25)
  const q3x = percentile(xs, 0.75)
  const q1y = percentile(ys, 0.25)
  const q3y = percentile(ys, 0.75)
  const q1z = percentile(zs, 0.25)
  const q3z = percentile(zs, 0.75)

  const padX = Math.max((q3x - q1x) * 3, 150)
  const padY = Math.max((q3y - q1y) * 3, 150)
  const padZ = Math.max((q3z - q1z) * 3, 100)

  const fence: BoundingBox3D = {
    minX: q1x - padX,
    maxX: q3x + padX,
    minY: q1y - padY,
    maxY: q3y + padY,
    minZ: q1z - padZ,
    maxZ: q3z + padZ
  }

  const mainBbox: BoundingBox3D = {
    minX: Infinity,
    minY: Infinity,
    minZ: Infinity,
    maxX: -Infinity,
    maxY: -Infinity,
    maxZ: -Infinity
  }

  let included = 0
  for (const el of elements) {
    const c = el.center
    if (!c) continue
    if (
      c.x >= fence.minX &&
      c.x <= fence.maxX &&
      c.y >= fence.minY &&
      c.y <= fence.maxY &&
      c.z >= fence.minZ &&
      c.z <= fence.maxZ
    ) {
      included++
      if (el.bbox) {
        if (el.bbox.minX < mainBbox.minX) mainBbox.minX = el.bbox.minX
        if (el.bbox.minY < mainBbox.minY) mainBbox.minY = el.bbox.minY
        if (el.bbox.minZ < mainBbox.minZ) mainBbox.minZ = el.bbox.minZ
        if (el.bbox.maxX > mainBbox.maxX) mainBbox.maxX = el.bbox.maxX
        if (el.bbox.maxY > mainBbox.maxY) mainBbox.maxY = el.bbox.maxY
        if (el.bbox.maxZ > mainBbox.maxZ) mainBbox.maxZ = el.bbox.maxZ
      } else {
        if (c.x < mainBbox.minX) mainBbox.minX = c.x
        if (c.y < mainBbox.minY) mainBbox.minY = c.y
        if (c.z < mainBbox.minZ) mainBbox.minZ = c.z
        if (c.x > mainBbox.maxX) mainBbox.maxX = c.x
        if (c.y > mainBbox.maxY) mainBbox.maxY = c.y
        if (c.z > mainBbox.maxZ) mainBbox.maxZ = c.z
      }
    }
  }

  if (included === 0) {
    return {
      minX: xs[0],
      maxX: xs[xs.length - 1],
      minY: ys[0],
      maxY: ys[ys.length - 1],
      minZ: zs[0],
      maxZ: zs[zs.length - 1]
    }
  }

  return mainBbox
}

class UnionFind {
  private readonly parent: number[]
  constructor(size: number) {
    this.parent = Array.from({ length: size }, (_, i) => i)
  }
  find(i: number): number {
    let r = i
    while (this.parent[r] !== r) r = this.parent[r]
    let cur = i
    while (this.parent[cur] !== r) {
      const next = this.parent[cur]
      this.parent[cur] = r
      cur = next
    }
    return r
  }
  union(a: number, b: number): void {
    const ra = this.find(a)
    const rb = this.find(b)
    if (ra !== rb) this.parent[rb] = ra
  }
}

export const runModelValidation = (
  extracted: ExtractedModelData,
  metadata: ValidationMetadataInput
): ValidationResult => {
  const tStart = Date.now()
  const { elements, declaredSystems, levels } = extracted
  const totalElements = elements.length
  const dupTol = metadata.duplicateToleranceMeters ?? 0.005 // 5mm
  const outlierThreshold = metadata.outlierDistanceMeters ?? 500 // 500m
  const topoGap = metadata.topologyGapMeters ?? 0.01 // 10mm
  const declaredDiscipline: DeclaredDiscipline = metadata.declaredDiscipline || 'auto'

  const dataIssues: DataConsistencyIssueRow[] = []
  const spatialIssues: SpatialRelationIssueRow[] = []

  const pushDataIssue = (issue: Omit<DataConsistencyIssueRow, 'index'>) => {
    dataIssues.push({ index: dataIssues.length + 1, ...issue })
  }
  const pushSpatialIssue = (issue: Omit<SpatialRelationIssueRow, 'index'>) => {
    spatialIssues.push({ index: spatialIssues.length + 1, ...issue })
  }

  // =========================================================================
  // Count per discipline (used by 1.3 and 2.3)
  // =========================================================================
  const disciplineCounts: Record<DisciplineKey, number> = {
    architecture: 0,
    structure: 0,
    water: 0,
    hvac: 0,
    electrical: 0,
    generic: 0
  }
  let fireProtectionCount = 0
  for (const el of elements) {
    disciplineCounts[el.discipline]++
    if (el.discipline === 'water' && el.isFireProtection) {
      fireProtectionCount++
    }
  }

  // =========================================================================
  // Check 0 — 1.3 Reconciliation
  // =========================================================================
  const sourceCounts = metadata.sourceCounts || null
  const hasSourceCounts =
    !!sourceCounts &&
    DISCIPLINE_KEYS.some(
      (k) => typeof sourceCounts[k] === 'number' && Number.isFinite(sourceCounts[k])
    )

  const reconciliationRows: ReconciliationRow[] = []
  let totalSourceCount: number | null = hasSourceCounts ? 0 : null
  let totalAbsDiff = 0
  for (const k of DISCIPLINE_KEYS) {
    const plat = disciplineCounts[k]
    const src = hasSourceCounts ? Number(sourceCounts?.[k] ?? 0) : null
    if (src !== null && totalSourceCount !== null) {
      totalSourceCount += src
      const diff = plat - src
      totalAbsDiff += Math.abs(diff)
      reconciliationRows.push({
        discipline: k,
        sourceCount: src,
        platformCount: plat,
        diff,
        diffRate:
          src === 0
            ? diff === 0
              ? '0.00%'
              : '—'
            : `${((diff / src) * 100).toFixed(2)}%`,
        result: diff === 0 ? '通过' : '有差异'
      })
    } else {
      reconciliationRows.push({
        discipline: k,
        sourceCount: null,
        platformCount: plat,
        diff: null,
        diffRate: '—',
        result: '仅平台统计'
      })
    }
  }

  const totalDiff = totalSourceCount !== null ? totalElements - totalSourceCount : null
  const totalDiffRate =
    totalSourceCount !== null && totalDiff !== null
      ? totalSourceCount === 0
        ? totalDiff === 0
          ? '0.00%'
          : '—'
        : `${((totalDiff / totalSourceCount) * 100).toFixed(2)}%`
      : '—'
  const reconPassed = !hasSourceCounts || totalAbsDiff === 0
  const totalReconResult = !hasSourceCounts
    ? '仅平台统计（未提供源端）'
    : totalAbsDiff === 0
    ? '通过'
    : '有差异'

  // =========================================================================
  // Check 1 — 2.1 Basic Attributes
  // =========================================================================
  const elementIdFreq = new Map<string, number>()
  const uniqueIdFreq = new Map<string, number>()
  for (const el of elements) {
    if (el.elementId.trim()) {
      elementIdFreq.set(
        el.elementId.trim(),
        (elementIdFreq.get(el.elementId.trim()) || 0) + 1
      )
    }
    if (el.uniqueId.trim()) {
      uniqueIdFreq.set(
        el.uniqueId.trim(),
        (uniqueIdFreq.get(el.uniqueId.trim()) || 0) + 1
      )
    }
  }

  let idErrorCount = 0
  let levelErrorCount = 0
  let catFamTypeErrorCount = 0
  let materialEmptyCount = 0
  let dimCheckedCount = 0
  let dimEmptyCount = 0

  for (const el of elements) {
    const discLabel = DISCIPLINE_LABELS[el.discipline]
    const sysDisp = el.systemName.trim() || '—'
    const lvlDisp = el.level.trim() || '—'
    const catDisp = el.category.trim() || '—'
    const famType = formatFamilyType(el)
    const locPath = buildLocationPath(el)

    // 2.1.1 Unique ID (ElementId / GUID)
    const eid = el.elementId.trim()
    const uid = el.uniqueId.trim()
    if (!eid && !uid) {
      idErrorCount++
      pushDataIssue({
        subCheck: '2.1 基础属性',
        severity: '必检报错',
        issueType: '唯一标识为空',
        discipline: discLabel,
        system: sysDisp,
        level: lvlDisp,
        category: catDisp,
        familyType: famType,
        elementId: eid || '—',
        uniqueId: uid || '—',
        fieldName: 'ElementId / UniqueId',
        currentValue: '',
        description: '实体构件缺少唯一标识（ElementId 与 UniqueId 均为空）',
        locationPath: locPath
      })
    } else if (
      (eid && (elementIdFreq.get(eid) || 0) > 1) ||
      (uid && (uniqueIdFreq.get(uid) || 0) > 1)
    ) {
      idErrorCount++
      const dupField =
        eid && (elementIdFreq.get(eid) || 0) > 1 ? 'ElementId' : 'UniqueId'
      const dupVal = dupField === 'ElementId' ? eid : uid
      pushDataIssue({
        subCheck: '2.1 基础属性',
        severity: '必检报错',
        issueType: '唯一标识模型内重复',
        discipline: discLabel,
        system: sysDisp,
        level: lvlDisp,
        category: catDisp,
        familyType: famType,
        elementId: eid || '—',
        uniqueId: uid || '—',
        fieldName: dupField,
        currentValue: dupVal,
        description: `单模型内存在重复的 ${dupField}（${dupVal}）`,
        locationPath: locPath
      })
    }

    // 2.1.2 Level
    if (isPlaceholderValue(el.level)) {
      levelErrorCount++
      pushDataIssue({
        subCheck: '2.1 基础属性',
        severity: '必检报错',
        issueType: el.level.trim() ? '楼层属性为无效占位符' : '楼层属性为空',
        discipline: discLabel,
        system: sysDisp,
        level: lvlDisp,
        category: catDisp,
        familyType: famType,
        elementId: eid || '—',
        uniqueId: uid || '—',
        fieldName: '所属楼层',
        currentValue: el.level,
        description: el.level.trim()
          ? `实体构件所属楼层为无效占位符「${el.level}」`
          : '实体构件未绑定所属标高/楼层',
        locationPath: locPath
      })
    }

    // 2.1.3 Category / Family / Type (anti-false-positive: "Standard" is valid!)
    const missingParts: string[] = []
    if (isPlaceholderValue(el.category)) missingParts.push('类别')
    if (isPlaceholderValue(el.family)) missingParts.push('族名')
    if (isPlaceholderValue(el.type)) missingParts.push('类型名')
    if (missingParts.length > 0) {
      catFamTypeErrorCount++
      pushDataIssue({
        subCheck: '2.1 基础属性',
        severity: '必检报错',
        issueType: '类别/族/类型属性缺失或占位符',
        discipline: discLabel,
        system: sysDisp,
        level: lvlDisp,
        category: catDisp,
        familyType: famType,
        elementId: eid || '—',
        uniqueId: uid || '—',
        fieldName: missingParts.join('/'),
        currentValue: `${el.category} | ${el.family} | ${el.type}`,
        description: `实体构件${missingParts.join('、')}为空或为无效占位符`,
        locationPath: locPath
      })
    }

    // 2.1.4 Material (info-only, NEVER counted as error)
    const hasNonEmptyMaterial = el.materials.some((m) => m.trim().length > 0)
    if (!hasNonEmptyMaterial) materialEmptyCount++

    // 2.1.5 Core Dimension (info-only on linear MEP targets, NEVER counted as error)
    if (el.isDimensionTarget) {
      dimCheckedCount++
      if (!el.hasCoreDimension) dimEmptyCount++
    }
  }

  // =========================================================================
  // Check 2 — 2.2 System Consistency (element-side reverse aggregation!)
  // =========================================================================
  const systemMemberCount = new Map<string, number>()
  let mepNetworkCheckedCount = 0
  let missingSystemCount = 0
  let systemConflictCount = 0

  for (const el of elements) {
    const sysName = el.systemName.trim()
    if (sysName) {
      systemMemberCount.set(sysName, (systemMemberCount.get(sysName) || 0) + 1)
    }

    if (el.isMepNetwork) {
      mepNetworkCheckedCount++
      const discLabel = DISCIPLINE_LABELS[el.discipline]
      const lvlDisp = el.level.trim() || '—'
      const catDisp = el.category.trim() || '—'
      const famType = formatFamilyType(el)
      const locPath = buildLocationPath(el)

      if (!sysName || isPlaceholderValue(sysName)) {
        missingSystemCount++
        pushDataIssue({
          subCheck: '2.2 系统一致',
          severity: '必检报错',
          issueType: '机电管网构件无系统归属',
          discipline: discLabel,
          system: '—',
          level: lvlDisp,
          category: catDisp,
          familyType: famType,
          elementId: el.elementId || '—',
          uniqueId: el.uniqueId || '—',
          fieldName: '系统名称',
          currentValue: el.systemName,
          description: `${catDisp}构件未归属任何机电系统`,
          locationPath: locPath
        })
      } else {
        // Hard conflict check: pipe in duct/air system or duct in water/piping system
        const sysToken = `${sysName} ${el.systemClassification}`.toLowerCase()
        const isDuctSys =
          sysToken.includes('送风') ||
          sysToken.includes('回风') ||
          sysToken.includes('排风') ||
          sysToken.includes('新风') ||
          sysToken.includes('排烟') ||
          sysToken.includes('风管') ||
          sysToken.includes('supply air') ||
          sysToken.includes('return air') ||
          sysToken.includes('exhaust air') ||
          sysToken.includes('duct system')
        const isWaterSys =
          sysToken.includes('给水') ||
          sysToken.includes('排水') ||
          sysToken.includes('消防') ||
          sysToken.includes('喷淋') ||
          sysToken.includes('冷冻水') ||
          sysToken.includes('冷却水') ||
          sysToken.includes('空调水') ||
          sysToken.includes('domestic cold water') ||
          sysToken.includes('domestic hot water') ||
          sysToken.includes('hydronic') ||
          sysToken.includes('sanitary') ||
          sysToken.includes('fire protection') ||
          sysToken.includes('piping system')

        if (isWaterElementForConflict(el) && isDuctSys && !isWaterSys) {
          systemConflictCount++
          pushDataIssue({
            subCheck: '2.2 系统一致',
            severity: '必检报错',
            issueType: '构件与系统大类硬冲突',
            discipline: discLabel,
            system: sysName,
            level: lvlDisp,
            category: catDisp,
            familyType: famType,
            elementId: el.elementId || '—',
            uniqueId: el.uniqueId || '—',
            fieldName: '系统名称/系统分类',
            currentValue: `${sysName}${
              el.systemClassification ? ` (${el.systemClassification})` : ''
            }`,
            description: `水系统/管道类构件（${catDisp}）错误归属至风管类系统「${sysName}」`,
            locationPath: locPath
          })
        } else if (isDuctElementForConflict(el) && isWaterSys && !isDuctSys) {
          systemConflictCount++
          pushDataIssue({
            subCheck: '2.2 系统一致',
            severity: '必检报错',
            issueType: '构件与系统大类硬冲突',
            discipline: discLabel,
            system: sysName,
            level: lvlDisp,
            category: catDisp,
            familyType: famType,
            elementId: el.elementId || '—',
            uniqueId: el.uniqueId || '—',
            fieldName: '系统名称/系统分类',
            currentValue: `${sysName}${
              el.systemClassification ? ` (${el.systemClassification})` : ''
            }`,
            description: `暖通/风管类构件（${catDisp}）错误归属至水系统「${sysName}」`,
            locationPath: locPath
          })
        }
      }
    }
  }

  // Empty systems: declared system elements with 0 element-side aggregated members
  let emptySystemCount = 0
  for (const sys of declaredSystems) {
    const sysName = sys.name.trim()
    const memberCount = sysName ? systemMemberCount.get(sysName) || 0 : 0
    if (memberCount === 0) {
      emptySystemCount++
      const disc: DisciplineKey =
        sys.systemClass === 'water'
          ? 'water'
          : sys.systemClass === 'hvac'
          ? 'hvac'
          : sys.systemClass === 'electrical'
          ? 'electrical'
          : 'generic'
      pushDataIssue({
        subCheck: '2.2 系统一致',
        severity: '必检报错',
        issueType: '空系统（0 成员系统）',
        discipline: DISCIPLINE_LABELS[disc],
        system: sysName || '—',
        level: '—',
        category: sys.category,
        familyType: sysName || '—',
        elementId: sys.elementId || '—',
        uniqueId: sys.uniqueId || '—',
        fieldName: '系统成员数(构件侧归集)',
        currentValue: '0',
        description: `系统图元「${
          sysName || sys.elementId
        }」存在，但从构件侧反向归集成员数为 0`,
        locationPath: `${DISCIPLINE_LABELS[disc]} / ${sysName || '未命名'} / — / ${
          sys.category
        } / — / ${sys.elementId || '—'}`
      })
    }
  }

  // =========================================================================
  // Check 3 — 2.3 Discipline Consistency
  // =========================================================================
  const fiveDomains: DisciplineKey[] = [
    'architecture',
    'structure',
    'water',
    'hvac',
    'electrical'
  ]
  let resolvedPrimaryDiscipline: DisciplineKey | null = null
  if (declaredDiscipline !== 'auto' && declaredDiscipline !== 'integrated') {
    resolvedPrimaryDiscipline = declaredDiscipline
  } else if (declaredDiscipline === 'auto') {
    const classifiedTotal = fiveDomains.reduce((sum, d) => sum + disciplineCounts[d], 0)
    if (classifiedTotal > 0) {
      let topDomain: DisciplineKey = 'architecture'
      let topCount = 0
      for (const d of fiveDomains) {
        if (disciplineCounts[d] > topCount) {
          topCount = disciplineCounts[d]
          topDomain = d
        }
      }
      if (topCount / classifiedTotal >= 0.7) {
        resolvedPrimaryDiscipline = topDomain
      }
    }
  }

  let disciplineErrorCount = 0
  let disciplineWarningCount = 0

  for (const el of elements) {
    const discLabel = DISCIPLINE_LABELS[el.discipline]
    const sysDisp = el.systemName.trim() || '—'
    const lvlDisp = el.level.trim() || '—'
    const catDisp = el.category.trim() || '—'
    const famType = formatFamilyType(el)
    const locPath = buildLocationPath(el)

    if (el.discipline === 'generic') {
      disciplineWarningCount++
      pushDataIssue({
        subCheck: '2.3 专业一致',
        severity: '提示项',
        issueType: '未归类/常规模型',
        discipline: discLabel,
        system: sysDisp,
        level: lvlDisp,
        category: catDisp,
        familyType: famType,
        elementId: el.elementId || '—',
        uniqueId: el.uniqueId || '—',
        fieldName: '原生类别',
        currentValue: catDisp,
        description: `构件归类为「未归类/常规模型」（${catDisp}），无法按专业显隐管理`,
        locationPath: locPath
      })
    } else if (
      resolvedPrimaryDiscipline &&
      resolvedPrimaryDiscipline !== 'generic' &&
      el.discipline !== resolvedPrimaryDiscipline
    ) {
      disciplineErrorCount++
      pushDataIssue({
        subCheck: '2.3 专业一致',
        severity: '必检报错',
        issueType: '跨专业混入',
        discipline: discLabel,
        system: sysDisp,
        level: lvlDisp,
        category: catDisp,
        familyType: famType,
        elementId: el.elementId || '—',
        uniqueId: el.uniqueId || '—',
        fieldName: '识别主专业',
        currentValue: DISCIPLINE_LABELS[resolvedPrimaryDiscipline],
        description: `主专业为${DISCIPLINE_LABELS[resolvedPrimaryDiscipline]}，检出${discLabel}专业构件（${catDisp}）混入`,
        locationPath: locPath
      })
    }
  }

  const disciplineRows: DisciplineSummaryRow[] = DISCIPLINE_KEYS.map((d) => {
    const count = disciplineCounts[d]
    let relation = '—'
    let remark = ''
    if (d === 'generic') {
      relation = count > 0 ? '待核查' : '无'
      remark =
        count > 0
          ? `共 ${count} 个常规/未归类构件，无法按专业显隐管理，明细见附件 1`
          : '无未归类构件'
    } else if (declaredDiscipline === 'integrated' || !resolvedPrimaryDiscipline) {
      relation = count > 0 ? '综合合模' : '未检出'
      remark = count > 0 ? '综合合模不做跨专业混入报错' : '本模型无该专业构件'
    } else if (d === resolvedPrimaryDiscipline) {
      relation = '匹配'
      remark = '与主专业一致'
    } else {
      relation = count > 0 ? '混入' : '未检出'
      remark = count > 0 ? `跨专业混入 ${count} 个，明细见附件 1` : '无混入'
    }

    if (d === 'water') {
      remark =
        count > 0
          ? `${remark ? `${remark}；` : ''}其中原生消防/喷头 ${fireProtectionCount} 个`
          : '无水系统构件'
    }

    return {
      discipline: d,
      count,
      ratio: formatPercent(count, totalElements),
      relation,
      remark
    }
  })

  // =========================================================================
  // Check 4 — 2.4 Technical Naming Baseline (ONLY actually referenced objects!)
  // =========================================================================
  // Deduplicate checked naming targets per (fieldKind, rawValue) -> representative element & ref count
  type NameEntry = {
    fieldLabel: string
    kind: 'family' | 'type' | 'system' | 'material'
    rawValue: string
    sample: NormalizedElement
  }
  const referencedNames = new Map<string, NameEntry>()
  const addReferencedName = (
    kind: NameEntry['kind'],
    fieldLabel: string,
    rawValue: string,
    el: NormalizedElement
  ) => {
    const key = `${kind}\u0000${rawValue}`
    if (!referencedNames.has(key)) {
      referencedNames.set(key, { kind, fieldLabel, rawValue, sample: el })
    }
  }

  for (const el of elements) {
    // Family & Type always checked as referenced objects on physical elements
    addReferencedName('family', '族名称', el.family, el)
    addReferencedName('type', '类型名称', el.type, el)
    // System & Material only checked when actually assigned/referenced on this element
    if (el.systemName !== '') {
      addReferencedName('system', '系统名称', el.systemName, el)
    }
    for (const m of el.materials) {
      addReferencedName('material', '材质名称(实际引用)', m, el)
    }
  }

  const namingCheckedCount = referencedNames.size
  let namingEmptyCount = 0
  let namingIllegalCount = 0
  let namingTooLongCount = 0
  let namingWarningCount = 0

  // Track case-insensitive system name collisions
  const systemLowerMap = new Map<string, Set<string>>()

  for (const entry of referencedNames.values()) {
    const { kind, fieldLabel, rawValue, sample } = entry
    const discLabel = DISCIPLINE_LABELS[sample.discipline]
    const sysDisp = sample.systemName.trim() || '—'
    const lvlDisp = sample.level.trim() || '—'
    const catDisp = sample.category.trim() || '—'
    const famType = formatFamilyType(sample)
    const locPath = buildLocationPath(sample)

    if (kind === 'system' && rawValue.trim()) {
      const lower = rawValue.trim().toLowerCase()
      let set = systemLowerMap.get(lower)
      if (!set) {
        set = new Set<string>()
        systemLowerMap.set(lower, set)
      }
      set.add(rawValue.trim())
    }

    if (rawValue.trim() === '') {
      namingEmptyCount++
      pushDataIssue({
        subCheck: '2.4 命名底线',
        severity: '必检报错',
        issueType: '名称为空',
        discipline: discLabel,
        system: sysDisp,
        level: lvlDisp,
        category: catDisp,
        familyType: famType,
        elementId: sample.elementId || '—',
        uniqueId: sample.uniqueId || '—',
        fieldName: fieldLabel,
        currentValue: rawValue,
        description: `实际引用的${fieldLabel}为空字符串`,
        locationPath: locPath
      })
      continue
    }

    const illegalMatch = rawValue.match(ILLEGAL_NAME_REGEX)
    const hasEdgeSpace = rawValue !== rawValue.trim()
    if (illegalMatch || hasEdgeSpace) {
      namingIllegalCount++
      const reason = illegalMatch
        ? `含硬性非法字符「${illegalMatch[0]
            .replace(/\r/g, '\\r')
            .replace(/\n/g, '\\n')}」`
        : '存在首尾空格'
      pushDataIssue({
        subCheck: '2.4 命名底线',
        severity: '必检报错',
        issueType: '含硬性非法字符',
        discipline: discLabel,
        system: sysDisp,
        level: lvlDisp,
        category: catDisp,
        familyType: famType,
        elementId: sample.elementId || '—',
        uniqueId: sample.uniqueId || '—',
        fieldName: fieldLabel,
        currentValue: rawValue,
        description: `实际引用${fieldLabel}${reason}`,
        locationPath: locPath
      })
    }

    if (rawValue.length > 128) {
      namingTooLongCount++
      pushDataIssue({
        subCheck: '2.4 命名底线',
        severity: '必检报错',
        issueType: '名称超长（> 128 字符）',
        discipline: discLabel,
        system: sysDisp,
        level: lvlDisp,
        category: catDisp,
        familyType: famType,
        elementId: sample.elementId || '—',
        uniqueId: sample.uniqueId || '—',
        fieldName: fieldLabel,
        currentValue: `${rawValue.slice(0, 60)}...（共${rawValue.length}字符）`,
        description: `实际引用${fieldLabel}长度 ${rawValue.length} 超过 128 字符上限`,
        locationPath: locPath
      })
    }

    // Warning: slash '/' in referenced material or system name
    if ((kind === 'material' || kind === 'system') && rawValue.includes('/')) {
      namingWarningCount++
      pushDataIssue({
        subCheck: '2.4 命名底线',
        severity: '提示项',
        issueType: '名称含路径斜杠「/」',
        discipline: discLabel,
        system: sysDisp,
        level: lvlDisp,
        category: catDisp,
        familyType: famType,
        elementId: sample.elementId || '—',
        uniqueId: sample.uniqueId || '—',
        fieldName: fieldLabel,
        currentValue: rawValue,
        description: `实际引用${fieldLabel}包含路径斜杠「/」，可能影响层级路径切分`,
        locationPath: locPath
      })
    }
  }

  // Case-insensitive near-duplicate system names
  for (const variants of systemLowerMap.values()) {
    if (variants.size > 1) {
      namingWarningCount++
      const list = Array.from(variants)
      const sampleEntry = referencedNames.get(`system\u0000${list[0]}`)
      const sample = sampleEntry?.sample
      pushDataIssue({
        subCheck: '2.4 命名底线',
        severity: '提示项',
        issueType: '系统名大小写近似重名',
        discipline: sample ? DISCIPLINE_LABELS[sample.discipline] : '未归类',
        system: list.join(' / '),
        level: sample?.level || '—',
        category: sample?.category || '—',
        familyType: sample ? formatFamilyType(sample) : '—',
        elementId: sample?.elementId || '—',
        uniqueId: sample?.uniqueId || '—',
        fieldName: '系统名称',
        currentValue: list.join(' | '),
        description: `存在仅大小写不同的系统名称：${list.join('、')}`,
        locationPath: sample ? buildLocationPath(sample) : '—'
      })
    }
  }

  // =========================================================================
  // Check 5 — 3.1 Duplicate Elements (tolerance <= 5mm)
  // =========================================================================
  let linearDupGroups = 0
  let linearDupElements = 0
  let pointDupGroups = 0
  let pointDupElements = 0
  let archDupGroups = 0
  let archDupElements = 0

  const clusterDuplicates = (
    indices: number[],
    getKeyPoint: (el: NormalizedElement) => Point3D | null,
    isPairDuplicate: (a: NormalizedElement, b: NormalizedElement) => number | null
  ): Array<{ members: number[]; maxDeviationMm: number }> => {
    if (indices.length < 2) return []
    const grid = new SpatialHashGrid<number>(Math.max(dupTol * 2, 0.01))
    const uf = new UnionFind(indices.length)
    const pairMaxDev = new Map<string, number>()

    for (let localIdx = 0; localIdx < indices.length; localIdx++) {
      const el = elements[indices[localIdx]]
      const pt = getKeyPoint(el)
      if (!pt) continue
      const candidates = grid.queryRadius(pt, dupTol)
      for (const hit of candidates) {
        const otherLocal = hit.item
        const dev = isPairDuplicate(el, elements[indices[otherLocal]])
        if (dev !== null) {
          uf.union(localIdx, otherLocal)
          const k =
            localIdx < otherLocal
              ? `${localIdx}:${otherLocal}`
              : `${otherLocal}:${localIdx}`
          pairMaxDev.set(k, dev)
        }
      }
      grid.insert(pt, localIdx)
    }

    const groupsMap = new Map<number, number[]>()
    for (let localIdx = 0; localIdx < indices.length; localIdx++) {
      const root = uf.find(localIdx)
      let g = groupsMap.get(root)
      if (!g) {
        g = []
        groupsMap.set(root, g)
      }
      g.push(localIdx)
    }

    const out: Array<{ members: number[]; maxDeviationMm: number }> = []
    for (const group of groupsMap.values()) {
      if (group.length < 2) continue
      let maxDev = 0
      for (let i = 0; i < group.length; i++) {
        for (let j = i + 1; j < group.length; j++) {
          const a = group[i]
          const b = group[j]
          const k = a < b ? `${a}:${b}` : `${b}:${a}`
          const d = pairMaxDev.get(k)
          if (d !== undefined && d > maxDev) maxDev = d
        }
      }
      out.push({
        members: group.map((li) => indices[li]),
        maxDeviationMm: maxDev * 1000
      })
    }
    return out
  }

  const linearIndices: number[] = []
  const pointIndices: number[] = []
  const archIndices: number[] = []
  for (let i = 0; i < elements.length; i++) {
    const el = elements[i]
    if (!el.hasGeometry) continue
    if (el.shapeKind === 'linear_mep') linearIndices.push(i)
    else if (el.shapeKind === 'point_mep') pointIndices.push(i)
    else archIndices.push(i)
  }

  // 3.1.1 Linear MEP duplicates
  const linGroups = clusterDuplicates(
    linearIndices,
    (el) => el.center,
    (a, b) => {
      if (a.category !== b.category || a.type !== b.type) return null
      if (a.sizeKey && b.sizeKey && a.sizeKey !== b.sizeKey) return null
      if (a.lineStart && a.lineEnd && b.lineStart && b.lineEnd) {
        const dDirect = Math.max(
          distance3D(a.lineStart, b.lineStart),
          distance3D(a.lineEnd, b.lineEnd)
        )
        const dFlip = Math.max(
          distance3D(a.lineStart, b.lineEnd),
          distance3D(a.lineEnd, b.lineStart)
        )
        const best = Math.min(dDirect, dFlip)
        return best <= dupTol ? best : null
      }
      if (a.bbox && b.bbox) {
        const dMin = Math.sqrt(
          (a.bbox.minX - b.bbox.minX) ** 2 +
            (a.bbox.minY - b.bbox.minY) ** 2 +
            (a.bbox.minZ - b.bbox.minZ) ** 2
        )
        const dMax = Math.sqrt(
          (a.bbox.maxX - b.bbox.maxX) ** 2 +
            (a.bbox.maxY - b.bbox.maxY) ** 2 +
            (a.bbox.maxZ - b.bbox.maxZ) ** 2
        )
        const best = Math.max(dMin, dMax)
        return best <= dupTol ? best : null
      }
      return null
    }
  )

  for (const grp of linGroups) {
    linearDupGroups++
    linearDupElements += grp.members.length
    const first = elements[grp.members[0]]
    const idGroup = grp.members
      .map((i) => elements[i].elementId || elements[i].speckleId)
      .join(';')
    const sysSet = Array.from(
      new Set(grp.members.map((i) => elements[i].systemName.trim()).filter(Boolean))
    )
    pushSpatialIssue({
      subCheck: '3.1 重复构件',
      severity: '必检报错',
      issueType: '线性构件起终点重合',
      discipline: DISCIPLINE_LABELS[first.discipline],
      system: sysSet.join('/') || '—',
      level: first.level.trim() || '—',
      category: first.category.trim() || '—',
      familyType: formatFamilyType(first),
      elementIdGroup: idGroup,
      uniqueId: first.uniqueId || '—',
      x: formatCoord(first.center?.x),
      y: formatCoord(first.center?.y),
      z: formatCoord(first.center?.z),
      quantifiedValue: `端点偏差 ${grp.maxDeviationMm.toFixed(1)}mm(${
        grp.members.length
      }个重合)`,
      description: `同类型线性构件起终点原地重合（共 ${grp.members.length} 个）`,
      locationPath: buildLocationPath(first)
    })
  }

  // 3.1.2 Point MEP duplicates
  const ptGroups = clusterDuplicates(
    pointIndices,
    (el) => el.center || el.basePoint,
    (a, b) => {
      if (a.category !== b.category || a.family !== b.family || a.type !== b.type) {
        return null
      }
      const ca = a.center || a.basePoint
      const cb = b.center || b.basePoint
      if (!ca || !cb) return null
      const dCenter = distance3D(ca, cb)
      if (dCenter > dupTol) return null
      if (a.basePoint && b.basePoint) {
        const dBase = distance3D(a.basePoint, b.basePoint)
        if (dBase > dupTol) return null
        return Math.max(dCenter, dBase)
      }
      return dCenter
    }
  )

  for (const grp of ptGroups) {
    pointDupGroups++
    pointDupElements += grp.members.length
    const first = elements[grp.members[0]]
    const idGroup = grp.members
      .map((i) => elements[i].elementId || elements[i].speckleId)
      .join(';')
    const sysSet = Array.from(
      new Set(grp.members.map((i) => elements[i].systemName.trim()).filter(Boolean))
    )
    pushSpatialIssue({
      subCheck: '3.1 重复构件',
      severity: '必检报错',
      issueType: '点状构件基点与中心重合',
      discipline: DISCIPLINE_LABELS[first.discipline],
      system: sysSet.join('/') || '—',
      level: first.level.trim() || '—',
      category: first.category.trim() || '—',
      familyType: formatFamilyType(first),
      elementIdGroup: idGroup,
      uniqueId: first.uniqueId || '—',
      x: formatCoord(first.center?.x ?? first.basePoint?.x),
      y: formatCoord(first.center?.y ?? first.basePoint?.y),
      z: formatCoord(first.center?.z ?? first.basePoint?.z),
      quantifiedValue: `中心偏差 ${grp.maxDeviationMm.toFixed(1)}mm(${
        grp.members.length
      }个重合)`,
      description: `同族同类型机电构件原地重合（共 ${grp.members.length} 个）`,
      locationPath: buildLocationPath(first)
    })
  }

  // 3.1.3 Architecture / Structure solid duplicates
  const archGroups = clusterDuplicates(
    archIndices,
    (el) => el.center,
    (a, b) => {
      if (a.category !== b.category || a.family !== b.family || a.type !== b.type) {
        return null
      }
      if (!a.bbox || !b.bbox) return null
      const dMin = Math.sqrt(
        (a.bbox.minX - b.bbox.minX) ** 2 +
          (a.bbox.minY - b.bbox.minY) ** 2 +
          (a.bbox.minZ - b.bbox.minZ) ** 2
      )
      const dMax = Math.sqrt(
        (a.bbox.maxX - b.bbox.maxX) ** 2 +
          (a.bbox.maxY - b.bbox.maxY) ** 2 +
          (a.bbox.maxZ - b.bbox.maxZ) ** 2
      )
      const best = Math.max(dMin, dMax)
      return best <= dupTol ? best : null
    }
  )

  for (const grp of archGroups) {
    archDupGroups++
    archDupElements += grp.members.length
    const first = elements[grp.members[0]]
    const idGroup = grp.members
      .map((i) => elements[i].elementId || elements[i].speckleId)
      .join(';')
    pushSpatialIssue({
      subCheck: '3.1 重复构件',
      severity: '必检报错',
      issueType: '建筑/结构实体包围盒重合',
      discipline: DISCIPLINE_LABELS[first.discipline],
      system: '—',
      level: first.level.trim() || '—',
      category: first.category.trim() || '—',
      familyType: formatFamilyType(first),
      elementIdGroup: idGroup,
      uniqueId: first.uniqueId || '—',
      x: formatCoord(first.center?.x),
      y: formatCoord(first.center?.y),
      z: formatCoord(first.center?.z),
      quantifiedValue: `角点偏差 ${grp.maxDeviationMm.toFixed(1)}mm(${
        grp.members.length
      }个重合)`,
      description: `同族同类型建筑/结构构件包围盒完全重合（共 ${grp.members.length} 个）`,
      locationPath: buildLocationPath(first)
    })
  }

  // =========================================================================
  // Check 6 — 3.2 Spatial Distribution Matrix (Storey Faults)
  // =========================================================================
  const elevByLevel = new Map<string, number>()
  for (const lm of levels) {
    if (lm.elevationMeters !== null) {
      elevByLevel.set(lm.name, lm.elevationMeters)
    }
  }

  const storeyCountsMap = new Map<string, Record<DisciplineKey, number>>()
  const unassignedCounts: Record<DisciplineKey, number> = {
    architecture: 0,
    structure: 0,
    water: 0,
    hvac: 0,
    electrical: 0,
    generic: 0
  }

  for (const el of elements) {
    if (isPlaceholderValue(el.level)) {
      unassignedCounts[el.discipline]++
      continue
    }
    const lvl = el.level.trim()
    let row = storeyCountsMap.get(lvl)
    if (!row) {
      row = {
        architecture: 0,
        structure: 0,
        water: 0,
        hvac: 0,
        electrical: 0,
        generic: 0
      }
      storeyCountsMap.set(lvl, row)
    }
    row[el.discipline]++
  }

  const orderedLevelNames = Array.from(storeyCountsMap.keys()).sort((a, b) => {
    const ea = elevByLevel.get(a)
    const eb = elevByLevel.get(b)
    if (ea !== undefined && eb !== undefined && ea !== eb) return ea - eb
    const ra = parseFloorSortRank(a)
    const rb = parseFloorSortRank(b)
    if (ra !== rb) return ra - rb
    return a.localeCompare(b, 'zh-CN')
  })

  const storeyMatrixRows: StoreyMatrixRow[] = orderedLevelNames.map((lvl) => {
    const counts = storeyCountsMap.get(lvl)!
    const total = DISCIPLINE_KEYS.reduce((acc, d) => acc + counts[d], 0)
    return {
      level: lvl,
      counts,
      faultDisciplines: [],
      total,
      status: '正常'
    }
  })

  let storeyFaultCount = 0
  for (let i = 1; i < storeyMatrixRows.length - 1; i++) {
    const prev = storeyMatrixRows[i - 1]
    const curr = storeyMatrixRows[i]
    const next = storeyMatrixRows[i + 1]
    for (const d of fiveDomains) {
      if (prev.counts[d] > 0 && curr.counts[d] === 0 && next.counts[d] > 0) {
        curr.faultDisciplines.push(d)
        storeyFaultCount++
        pushSpatialIssue({
          subCheck: '3.2 空间分布',
          severity: '提示项',
          issueType: '楼层专业断层',
          discipline: DISCIPLINE_LABELS[d],
          system: '—',
          level: curr.level,
          category: `${DISCIPLINE_LABELS[d]}专业汇总`,
          familyType: '—',
          elementIdGroup: '—',
          uniqueId: '—',
          x: '—',
          y: '—',
          z: elevByLevel.has(curr.level)
            ? formatCoord(elevByLevel.get(curr.level))
            : '—',
          quantifiedValue: `${prev.level}:${prev.counts[d]} / ${curr.level}:0 / ${next.level}:${next.counts[d]}`,
          description: `${DISCIPLINE_LABELS[d]}专业在相邻楼层（${prev.level}、${next.level}）均有构件，但在 ${curr.level} 层数量为 0`,
          locationPath: `${DISCIPLINE_LABELS[d]} / — / ${curr.level} / 楼层分布 / — / —`
        })
      }
    }
    if (curr.faultDisciplines.length > 0) {
      curr.status = curr.faultDisciplines
        .map((d) => `${DISCIPLINE_LABELS[d]}本层为 0`)
        .join('；')
    }
  }

  const unassignedTotal = DISCIPLINE_KEYS.reduce(
    (acc, d) => acc + unassignedCounts[d],
    0
  )
  const unassignedRow: StoreyMatrixRow = {
    level: '未归属楼层',
    counts: unassignedCounts,
    faultDisciplines: [],
    total: unassignedTotal,
    status:
      unassignedTotal > 0 ? `未归属 ${unassignedTotal} 个（需核查）` : '正常（0）',
    isUnassigned: true
  }

  // =========================================================================
  // Check 7 — 3.3 Spatial Geometry Exceptions & Optional Topology Check
  // =========================================================================
  let degenerateCount = 0
  let outlierCount = 0

  const mainBodyBbox = computeRobustMainBodyBbox(elements)

  for (const el of elements) {
    const discLabel = DISCIPLINE_LABELS[el.discipline]
    const sysDisp = el.systemName.trim() || '—'
    const lvlDisp = el.level.trim() || '—'
    const catDisp = el.category.trim() || '—'
    const famType = formatFamilyType(el)
    const locPath = buildLocationPath(el)

    // 3.3.1 Empty / zero-volume / zero-length geometry
    const isZeroLengthLinear =
      el.lineStart !== null &&
      el.lineEnd !== null &&
      el.lengthMeters !== null &&
      el.lengthMeters <= 1e-6

    const isEmptyGeom = !el.hasGeometry && !isZeroLengthLinear
    const isZeroVolumeSolid =
      el.hasGeometry &&
      el.meshFaceCount > 0 &&
      el.bbox !== null &&
      el.bboxVolume <= 1e-12 &&
      el.shapeKind !== 'linear_mep'

    if (isZeroLengthLinear || isEmptyGeom || isZeroVolumeSolid) {
      degenerateCount++
      const issueDesc = isZeroLengthLinear
        ? '线型构件起终点重合（长度为 0）'
        : isEmptyGeom
        ? '实体构件无有效三维几何（网格面数为 0）'
        : '实体构件三维包围盒体积为 0（退化几何）'
      const quant = isZeroLengthLinear
        ? `长度=${(el.lengthMeters || 0).toFixed(3)}m`
        : isEmptyGeom
        ? `网格面数=${el.meshFaceCount}`
        : `体积=${el.bboxVolume.toExponential(2)}m³`

      pushSpatialIssue({
        subCheck: '3.3 空间几何异常',
        severity: '必检报错',
        issueType: '零长度/退化几何',
        discipline: discLabel,
        system: sysDisp,
        level: lvlDisp,
        category: catDisp,
        familyType: famType,
        elementIdGroup: el.elementId || el.speckleId,
        uniqueId: el.uniqueId || '—',
        x: formatCoord(el.center?.x ?? el.lineStart?.x),
        y: formatCoord(el.center?.y ?? el.lineStart?.y),
        z: formatCoord(el.center?.z ?? el.lineStart?.z),
        quantifiedValue: quant,
        description: issueDesc,
        locationPath: locPath
      })
    }

    // 3.3.2 Spatial outliers (> 500m from main-body bounding box, HK1980 safe!)
    if (mainBodyBbox && el.center) {
      const dist = distanceToBboxOutside(el.center, mainBodyBbox)
      if (dist > outlierThreshold) {
        outlierCount++
        pushSpatialIssue({
          subCheck: '3.3 空间几何异常',
          severity: '必检报错',
          issueType: '空间离群飞点',
          discipline: discLabel,
          system: sysDisp,
          level: lvlDisp,
          category: catDisp,
          familyType: famType,
          elementIdGroup: el.elementId || el.speckleId,
          uniqueId: el.uniqueId || '—',
          x: formatCoord(el.center.x),
          y: formatCoord(el.center.y),
          z: formatCoord(el.center.z),
          quantifiedValue: `偏离主体 ${dist.toFixed(1)}m`,
          description: `构件中心偏离模型主体包围盒 ${dist.toFixed(
            1
          )}m（超过 ${outlierThreshold}m 阈值）`,
          locationPath: locPath
        })
      }
    }
  }

  // 3.3.3 Optional Topology Disconnection (logical 0-connection + 10mm spatial neighborhood)
  const topologyEnabled =
    extracted.hasConnectorData || metadata.enableTopologyCheck === true
  let topoIsolatedCount = 0
  let topoTouchingWarningCount = 0

  if (topologyEnabled) {
    // Build spatial hash of all MEP network element endpoints/connector origins
    const endpointGrid = new SpatialHashGrid<{
      elementIdx: number
      discipline: DisciplineKey
    }>(Math.max(topoGap * 2, 0.02))
    const getElementPorts = (el: NormalizedElement): Point3D[] => {
      const pts: Point3D[] = []
      for (const c of el.connectors) {
        if (c.origin) pts.push(c.origin)
      }
      if (pts.length === 0) {
        if (el.lineStart) pts.push(el.lineStart)
        if (el.lineEnd) pts.push(el.lineEnd)
        if (pts.length === 0 && el.basePoint) pts.push(el.basePoint)
        if (pts.length === 0 && el.center) pts.push(el.center)
      }
      return pts
    }

    for (let i = 0; i < elements.length; i++) {
      const el = elements[i]
      if (!el.isMepNetwork || !el.hasGeometry) continue
      for (const pt of getElementPorts(el)) {
        endpointGrid.insert(pt, { elementIdx: i, discipline: el.discipline })
      }
    }

    for (let i = 0; i < elements.length; i++) {
      const el = elements[i]
      if (!el.isMepNetwork || !el.hasGeometry) continue

      const hasExplicitConnectors = el.connectors.length > 0
      const connectedCount = el.connectors.filter((c) => c.connected).length
      if (hasExplicitConnectors && connectedCount > 0) continue

      const ports = getElementPorts(el)
      if (ports.length === 0) continue

      let minNeighborDist = Infinity
      for (const pt of ports) {
        const hits = endpointGrid.queryRadius(pt, topoGap)
        for (const hit of hits) {
          if (hit.item.elementIdx === i) continue
          if (hit.item.discipline !== el.discipline) continue
          if (hit.dist < minNeighborDist) minNeighborDist = hit.dist
        }
      }

      const discLabel = DISCIPLINE_LABELS[el.discipline]
      const sysDisp = el.systemName.trim() || '—'
      const lvlDisp = el.level.trim() || '—'
      const catDisp = el.category.trim() || '—'
      const famType = formatFamilyType(el)
      const locPath = buildLocationPath(el)
      const portLabel = hasExplicitConnectors
        ? `端口0/${el.connectors.length}`
        : `端点${ports.length}个`

      if (!Number.isFinite(minNeighborDist)) {
        topoIsolatedCount++
        pushSpatialIssue({
          subCheck: '3.3 拓扑断链(选配)',
          severity: '选配报错',
          issueType: '空间真孤立/悬空构件',
          discipline: discLabel,
          system: sysDisp,
          level: lvlDisp,
          category: catDisp,
          familyType: famType,
          elementIdGroup: el.elementId || el.speckleId,
          uniqueId: el.uniqueId || '—',
          x: formatCoord(el.center?.x ?? ports[0].x),
          y: formatCoord(el.center?.y ?? ports[0].y),
          z: formatCoord(el.center?.z ?? ports[0].z),
          quantifiedValue: `${portLabel};邻域无管网`,
          description: `逻辑未连接且 ${(topoGap * 1000).toFixed(
            0
          )}mm 内无相邻同类管段（真正孤立）`,
          locationPath: locPath
        })
      } else if (hasExplicitConnectors) {
        // Logical 0-connection but spatially touching within 10mm (e.g. floor-split risers) -> warning only
        topoTouchingWarningCount++
        pushSpatialIssue({
          subCheck: '3.3 拓扑断链(选配)',
          severity: '选配提示',
          issueType: '空间已贴合但逻辑未连',
          discipline: discLabel,
          system: sysDisp,
          level: lvlDisp,
          category: catDisp,
          familyType: famType,
          elementIdGroup: el.elementId || el.speckleId,
          uniqueId: el.uniqueId || '—',
          x: formatCoord(el.center?.x ?? ports[0].x),
          y: formatCoord(el.center?.y ?? ports[0].y),
          z: formatCoord(el.center?.z ?? ports[0].z),
          quantifiedValue: `${portLabel};贴合${(minNeighborDist * 1000).toFixed(1)}mm`,
          description:
            '逻辑未连接但空间端点已贴合（如按楼层拆分的连续立管，视觉展示可忽略）',
          locationPath: locPath
        })
      }
    }
  }

  // =========================================================================
  // Assemble Summary Tables (Tables 1.1, 1.2, 1.3, 2.1, 2.2, 3.1, 3.2, 4.1)
  // =========================================================================
  const durationMs = Math.max(1, Date.now() - tStart)
  const activeDomainCount = fiveDomains.filter((d) => disciplineCounts[d] > 0).length
  const activeSystemCount = systemMemberCount.size
  const activeLevelCount = orderedLevelNames.length

  const check1Errors = idErrorCount + levelErrorCount + catFamTypeErrorCount
  const check2Errors = missingSystemCount + emptySystemCount + systemConflictCount
  const check3Total = disciplineErrorCount + disciplineWarningCount
  const check4Errors = namingEmptyCount + namingIllegalCount + namingTooLongCount
  const check5Groups = linearDupGroups + pointDupGroups + archDupGroups
  const check5Affected = linearDupElements + pointDupElements + archDupElements
  const check7Errors =
    degenerateCount + outlierCount + (topologyEnabled ? topoIsolatedCount : 0)

  const overviewRows: OverviewRow[] = [
    {
      seq: '1',
      module: '转换兜底',
      checkName: '1.3 导入前后构件数量对账',
      attribute: '必做',
      checkedCount: String(totalElements),
      issueCount: totalDiff !== null ? String(totalDiff) : '—',
      status: !hasSourceCounts ? '未提供源端' : totalAbsDiff === 0 ? '通过' : '有差异',
      detailRef: '见表 1-3',
      passed: reconPassed
    },
    {
      seq: '2',
      module: '数据一致性',
      checkName: '2.1 基础属性完整性（3 项必检）',
      attribute: '必做',
      checkedCount: String(totalElements),
      issueCount: String(check1Errors),
      status: check1Errors === 0 ? '通过' : '有问题',
      detailRef: '附件 1',
      passed: check1Errors === 0
    },
    {
      seq: '3',
      module: '数据一致性',
      checkName: '2.2 系统一致性（无系统/空系统/大类冲突）',
      attribute: '必做',
      checkedCount: String(mepNetworkCheckedCount + declaredSystems.length),
      issueCount: String(check2Errors),
      status: check2Errors === 0 ? '通过' : '有问题',
      detailRef: '附件 1',
      passed: check2Errors === 0
    },
    {
      seq: '4',
      module: '数据一致性',
      checkName: '2.3 专业归类一致性（原生领域映射）',
      attribute: '必做',
      checkedCount: String(totalElements),
      issueCount: String(check3Total),
      status:
        disciplineErrorCount > 0
          ? '有问题'
          : disciplineWarningCount > 0
          ? '有提示'
          : '通过',
      detailRef: '附件 1',
      passed: disciplineErrorCount === 0 && disciplineWarningCount === 0
    },
    {
      seq: '5',
      module: '数据一致性',
      checkName: '2.4 技术命名底线（仅校实际引用对象）',
      attribute: '必做',
      checkedCount: String(namingCheckedCount),
      issueCount: String(check4Errors + namingWarningCount),
      status: check4Errors > 0 ? '有问题' : namingWarningCount > 0 ? '有提示' : '通过',
      detailRef: '附件 1',
      passed: check4Errors === 0
    },
    {
      seq: '6',
      module: '空间关系',
      checkName: '3.1 重复构件（容差 ≤ 5mm）',
      attribute: '必做',
      checkedCount: String(totalElements),
      issueCount: `${check5Groups} 组(${check5Affected} 件)`,
      status: check5Groups === 0 ? '通过' : '有问题',
      detailRef: '附件 2',
      passed: check5Groups === 0
    },
    {
      seq: '7',
      module: '空间关系',
      checkName: '3.2 专业与系统空间分布（楼层断层）',
      attribute: '必做',
      checkedCount: `${activeLevelCount} 层`,
      issueCount: String(storeyFaultCount),
      status: storeyFaultCount === 0 ? '通过' : '有提示',
      detailRef: '附件 2',
      passed: storeyFaultCount === 0
    },
    {
      seq: '8',
      module: '空间关系',
      checkName: '3.3 空间几何异常（+双重判定断链选配）',
      attribute: '几何必做',
      checkedCount: String(totalElements),
      issueCount: String(
        check7Errors + (topologyEnabled ? topoTouchingWarningCount : 0)
      ),
      status:
        check7Errors > 0
          ? '有问题'
          : topologyEnabled && topoTouchingWarningCount > 0
          ? '有提示'
          : '通过',
      detailRef: '附件 2',
      passed: check7Errors === 0
    }
  ]

  const passedCount = overviewRows.filter((r) => r.passed).length
  const pendingCount = overviewRows.length - passedCount
  const totalOverviewIssues = dataIssues.length + spatialIssues.length

  const makeDataRow = (
    key: string,
    checked: number,
    issues: number
  ): DataSummaryRow => ({
    key,
    checkedCount: checked,
    issueCount: issues,
    issueRate: formatPercent(issues, checked)
  })

  const dataSummaryRows: Record<string, DataSummaryRow> = {
    '2.1.id': makeDataRow('2.1.id', totalElements, idErrorCount),
    '2.1.level': makeDataRow('2.1.level', totalElements, levelErrorCount),
    '2.1.categoryFamilyType': makeDataRow(
      '2.1.categoryFamilyType',
      totalElements,
      catFamTypeErrorCount
    ),
    '2.1.material': makeDataRow('2.1.material', totalElements, materialEmptyCount),
    '2.1.dimension': makeDataRow('2.1.dimension', dimCheckedCount, dimEmptyCount),
    '2.2.missingSystem': makeDataRow(
      '2.2.missingSystem',
      mepNetworkCheckedCount,
      missingSystemCount
    ),
    '2.2.emptySystem': makeDataRow(
      '2.2.emptySystem',
      declaredSystems.length,
      emptySystemCount
    ),
    '2.2.classConflict': makeDataRow(
      '2.2.classConflict',
      mepNetworkCheckedCount,
      systemConflictCount
    ),
    '2.4.empty': makeDataRow('2.4.empty', namingCheckedCount, namingEmptyCount),
    '2.4.illegal': makeDataRow('2.4.illegal', namingCheckedCount, namingIllegalCount),
    '2.4.tooLong': makeDataRow('2.4.tooLong', namingCheckedCount, namingTooLongCount),
    '2.4.warning': makeDataRow('2.4.warning', namingCheckedCount, namingWarningCount)
  }

  const spatialSummaryRows: Record<string, SpatialSummaryRow> = {
    '3.1.linear': {
      key: '3.1.linear',
      groupOrIssueCount: `${linearDupGroups} 组`,
      affectedElementCount: String(linearDupElements)
    },
    '3.1.point': {
      key: '3.1.point',
      groupOrIssueCount: `${pointDupGroups} 组`,
      affectedElementCount: String(pointDupElements)
    },
    '3.1.archStruct': {
      key: '3.1.archStruct',
      groupOrIssueCount: `${archDupGroups} 组`,
      affectedElementCount: String(archDupElements)
    },
    '3.3.degenerate': {
      key: '3.3.degenerate',
      groupOrIssueCount: String(degenerateCount),
      affectedElementCount: String(degenerateCount)
    },
    '3.3.outlier': {
      key: '3.3.outlier',
      groupOrIssueCount: String(outlierCount),
      affectedElementCount: String(outlierCount)
    },
    '3.3.topoIsolated': {
      key: '3.3.topoIsolated',
      groupOrIssueCount: topologyEnabled ? String(topoIsolatedCount) : '未启用',
      affectedElementCount: topologyEnabled ? String(topoIsolatedCount) : '—'
    },
    '3.3.topoTouching': {
      key: '3.3.topoTouching',
      groupOrIssueCount: topologyEnabled ? String(topoTouchingWarningCount) : '未启用',
      affectedElementCount: topologyEnabled ? String(topoTouchingWarningCount) : '—'
    }
  }

  const totalSpatialGroupsOrIssues =
    check5Groups +
    degenerateCount +
    outlierCount +
    (topologyEnabled ? topoIsolatedCount + topoTouchingWarningCount : 0)
  const totalSpatialAffected =
    check5Affected +
    degenerateCount +
    outlierCount +
    (topologyEnabled ? topoIsolatedCount + topoTouchingWarningCount : 0)

  const fileFormatDisplay = [
    metadata.fileFormat ||
      (extracted.sourceFormat === 'ifc'
        ? '.ifc'
        : extracted.sourceFormat === 'revit'
        ? '.rvt'
        : 'SRJ BIM'),
    metadata.fileSizeBytes ? formatFileSize(metadata.fileSizeBytes) : null
  ]
    .filter(Boolean)
    .join(' / ')

  const declaredDisciplineDisplay =
    declaredDiscipline === 'auto'
      ? resolvedPrimaryDiscipline
        ? `自动识别（主专业：${DISCIPLINE_LABELS[resolvedPrimaryDiscipline]}）`
        : '自动识别（综合合模）'
      : DECLARED_DISCIPLINE_LABELS[declaredDiscipline]

  const connectorModeDisplay = extracted.hasConnectorData
    ? 'Connector + 10mm 空间复核'
    : topologyEnabled
    ? '10mm 端点空间邻域复核（无逻辑 Connector）'
    : '未启用（源数据未含 Connector 字段）'

  const summary: ValidationSummary = {
    metadata: {
      reportNo: metadata.reportNo,
      modelName: metadata.modelName,
      fileFormatDisplay,
      uploadTimeDisplay: formatDateTime(metadata.uploadTime),
      validationTimeDisplay: formatDateTime(metadata.validationTime || new Date()),
      conversionTaskIdDisplay: metadata.conversionTaskId || '—',
      durationDisplay: formatDuration(durationMs),
      durationMs,
      declaredDiscipline,
      declaredDisciplineDisplay,
      resolvedPrimaryDiscipline,
      totalElements,
      excludedAuxiliaryCount: extracted.excludedAuxiliaryCount,
      activeDomainCount,
      activeSystemCount,
      activeLevelCount,
      domainSystemLevelDisplay: `${activeDomainCount} 领域 / ${activeSystemCount} 系统 / ${activeLevelCount} 层`,
      connectorModeDisplay,
      platformInfoDisplay:
        metadata.platformInfo ||
        `SRJ BIM (${extracted.sourceFormat.toUpperCase()} / units=${
          extracted.rootUnits
        })`,
      ruleTypeDisplay: '基础通用校验',
      sourceFormat: extracted.sourceFormat
    },
    overview: {
      rows: overviewRows,
      totalCheckedDisplay: String(totalElements),
      totalIssues: totalOverviewIssues,
      passedCount,
      pendingCount,
      summaryStatusDisplay: `${passedCount} 通过 / ${pendingCount} 待处理`
    },
    reconciliation: {
      hasSourceCounts,
      ...(metadata.sourceCountsOrigin !== undefined
        ? { sourceCountsOrigin: metadata.sourceCountsOrigin }
        : {}),
      ...(metadata.sourceCategoryCounts !== undefined
        ? { sourceCategoryCounts: metadata.sourceCategoryCounts }
        : {}),
      ...(metadata.excludedSourceAuxiliaryCount !== undefined
        ? { excludedSourceAuxiliaryCount: metadata.excludedSourceAuxiliaryCount }
        : {}),
      rows: reconciliationRows,
      totalSourceCount,
      totalPlatformCount: totalElements,
      totalDiff,
      totalDiffRate,
      totalResult: totalReconResult
    },
    dataSummary: {
      rows: dataSummaryRows
    },
    disciplineDistribution: {
      rows: disciplineRows,
      totalCount: totalElements,
      fireProtectionCount
    },
    storeyMatrix: {
      rows: storeyMatrixRows,
      unassignedRow,
      totals: disciplineCounts,
      grandTotal: totalElements,
      faultCount: storeyFaultCount
    },
    spatialSummary: {
      rows: spatialSummaryRows,
      totalGroupsOrIssues: totalSpatialGroupsOrIssues,
      totalAffectedElements: totalSpatialAffected,
      topologyEnabled
    },
    attachments: {
      dataIssueCount: dataIssues.length,
      spatialIssueCount: spatialIssues.length
    }
  }

  return {
    summary,
    dataIssues,
    spatialIssues
  }
}
