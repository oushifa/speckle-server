import {
  classifyDiscipline,
  classifyShapeKind,
  detectDeclaredSystemClass,
  getIfcCategoryDisplay,
  isAuxiliaryElement,
  isCoreDimensionTarget,
  isFireProtectionElement,
  isMepNetworkElement
} from '@/modules/model-validation/services/discipline'
import {
  evaluateGeometryList,
  extractBboxFromSpeckleBox,
  extractPoint3D,
  getBboxCenter,
  getBboxVolume,
  isValidBbox,
  resolveRef,
  unitToMetersFactor,
  type InstanceDefInfo,
  type RawSpeckleObject
} from '@/modules/model-validation/services/geometry'
import type {
  ConnectorInfo,
  DeclaredSystemInfo,
  ExtractedModelData,
  LevelMeta,
  NormalizedElement,
  Point3D
} from '@/modules/model-validation/services/types'

const asString = (val: unknown): string => {
  if (typeof val === 'string') return val
  if (typeof val === 'number' && Number.isFinite(val)) return String(val)
  return ''
}

const isRecord = (val: unknown): val is Record<string, unknown> =>
  !!val && typeof val === 'object' && !Array.isArray(val)

type FlattenedParam = {
  key: string
  name: string
  internalName: string
  value: unknown
}

const collectFlattenedParams = (
  obj: RawSpeckleObject,
  objById: Map<string, RawSpeckleObject>
): FlattenedParam[] => {
  const out: FlattenedParam[] = []
  const props =
    resolveRef(obj.properties, objById) ||
    (isRecord(obj.properties) ? obj.properties : null)

  // Revit v3: properties.Parameters -> { 'Instance Parameters' | 'Type Parameters' | 'System Type Parameters' -> { group -> { key -> { name, value, internalDefinitionName } } } }
  const v3Params = props ? resolveRef(props.Parameters, objById) : null
  if (v3Params && isRecord(v3Params)) {
    for (const bucketVal of Object.values(v3Params)) {
      const bucket = resolveRef(bucketVal, objById)
      if (!bucket || !isRecord(bucket)) continue
      for (const [k1, v1] of Object.entries(bucket)) {
        const resolved1 = resolveRef(v1, objById)
        if (resolved1 && isRecord(resolved1) && 'value' in resolved1) {
          out.push({
            key: k1,
            name: asString(resolved1.name) || k1,
            internalName: asString(resolved1.internalDefinitionName),
            value: resolved1.value
          })
        } else if (resolved1 && isRecord(resolved1)) {
          for (const [k2, v2] of Object.entries(resolved1)) {
            const resolved2 = resolveRef(v2, objById)
            if (resolved2 && isRecord(resolved2) && 'value' in resolved2) {
              out.push({
                key: k2,
                name: asString(resolved2.name) || k2,
                internalName: asString(resolved2.internalDefinitionName),
                value: resolved2.value
              })
            } else {
              out.push({ key: k2, name: k2, internalName: '', value: v2 })
            }
          }
        }
      }
    }
  }

  // Revit v2: top-level parameters dict
  const v2Params = resolveRef(obj.parameters, objById)
  if (v2Params && isRecord(v2Params)) {
    for (const [k, v] of Object.entries(v2Params)) {
      const resolved = resolveRef(v, objById)
      if (resolved && isRecord(resolved) && 'value' in resolved) {
        out.push({
          key: k,
          name: asString(resolved.name) || k,
          internalName: asString(
            resolved.applicationInternalName || resolved.internalDefinitionName || k
          ),
          value: resolved.value
        })
      } else {
        out.push({ key: k, name: k, internalName: '', value: v })
      }
    }
  }

  // IFC: properties['Property Sets'], properties['Element Type Property Sets'], properties['Quantities']
  if (props && isRecord(props)) {
    for (const containerKey of [
      'Property Sets',
      'Element Type Property Sets',
      'Quantities'
    ]) {
      const container = resolveRef(props[containerKey], objById)
      if (!container || !isRecord(container)) continue
      for (const psetVal of Object.values(container)) {
        const pset = resolveRef(psetVal, objById)
        if (!pset || !isRecord(pset)) continue
        for (const [pk, pv] of Object.entries(pset)) {
          if (pk === 'id') continue
          if (isRecord(pv) && 'value' in pv) {
            out.push({
              key: pk,
              name: asString(pv.name) || pk,
              internalName: '',
              value: pv.value
            })
          } else {
            out.push({ key: pk, name: pk, internalName: '', value: pv })
          }
        }
      }
    }
  }

  return out
}

const findParamString = (
  params: FlattenedParam[],
  internalNames: Set<string>,
  displayNames: Set<string>
): string => {
  for (const p of params) {
    if (p.internalName && internalNames.has(p.internalName.toUpperCase())) {
      const s = asString(p.value)
      if (s.trim()) return s
    }
  }
  for (const p of params) {
    const k = p.key.trim().toLowerCase()
    const n = p.name.trim().toLowerCase()
    if (displayNames.has(k) || displayNames.has(n)) {
      const s = asString(p.value)
      if (s.trim()) return s
    }
  }
  return ''
}

const SYSTEM_NAME_INTERNAL = new Set([
  'RBS_SYSTEM_NAME_PARAM',
  'RBS_PIPING_SYSTEM_TYPE_PARAM',
  'RBS_DUCT_SYSTEM_TYPE_PARAM'
])
const SYSTEM_NAME_DISPLAY = new Set([
  '系统名称',
  'system name',
  'mep system',
  'system',
  '所属系统',
  '系统'
])

const SYSTEM_CLASS_INTERNAL = new Set([
  'RBS_SYSTEM_CLASSIFICATION_PARAM',
  'RBS_PIPING_SYSTEM_TYPE_PARAM',
  'RBS_DUCT_SYSTEM_TYPE_PARAM'
])
const SYSTEM_CLASS_DISPLAY = new Set([
  '系统分类',
  '系统类型',
  'system classification',
  'system type'
])

const DIMENSION_INTERNAL = new Set([
  'RBS_CALCULATED_SIZE',
  'RBS_PIPE_DIAMETER_PARAM',
  'RBS_CURVE_DIAMETER_PARAM',
  'RBS_CURVE_WIDTH_PARAM',
  'RBS_CURVE_HEIGHT_PARAM',
  'RBS_CABLETRAY_WIDTH_PARAM',
  'RBS_CABLETRAY_HEIGHT_PARAM',
  'RBS_CONDUIT_DIAMETER_PARAM',
  'RBS_PIPE_OUTER_DIAMETER',
  'RBS_PIPE_INNER_DIAM_PARAM'
])
const DIMENSION_DISPLAY = new Set([
  '尺寸',
  'size',
  '管径',
  '直径',
  '公称直径',
  'diameter',
  'nominaldiameter',
  'nominal diameter',
  'outerdiameter',
  '宽度',
  'width',
  '高度',
  'height',
  '截面尺寸',
  'crosssectionarea'
])

const LEVEL_INTERNAL = new Set([
  'SCHEDULE_LEVEL_PARAM',
  'FAMILY_LEVEL_PARAM',
  'RBS_START_LEVEL_PARAM',
  'WALL_BASE_CONSTRAINT',
  'LEVEL_PARAM',
  'INSTANCE_REFERENCE_LEVEL_PARAM'
])
const LEVEL_DISPLAY = new Set([
  '标高',
  '参照标高',
  '楼层',
  '所属楼层',
  'level',
  'reference level',
  'building storey'
])

const extractConnectors = (
  obj: RawSpeckleObject,
  props: Record<string, unknown> | null,
  objById: Map<string, RawSpeckleObject>,
  units: string
): ConnectorInfo[] => {
  const candidates = [
    obj.connectors,
    obj.mepConnectors,
    props?.connectors,
    props?.MEPConnectors,
    props?.mepConnectors
  ]
  const out: ConnectorInfo[] = []
  for (const raw of candidates) {
    if (!Array.isArray(raw)) continue
    for (const item of raw) {
      const c = resolveRef(item, objById)
      if (!c || !isRecord(c)) continue
      const connected =
        c.isConnected === true ||
        c.connected === true ||
        (typeof c.connectedTo === 'string' && c.connectedTo.length > 0) ||
        (Array.isArray(c.connectedIds) && c.connectedIds.length > 0)
      const origin =
        extractPoint3D(c.origin, objById, units) ||
        extractPoint3D(c.location, objById, units) ||
        extractPoint3D(c.point, objById, units)
      out.push({
        connected,
        origin,
        domain: asString(c.domain) || null
      })
    }
  }
  return out
}

const parseRevitExportedIfcName = (
  rawName: string,
  objectType: string,
  typeName: string
): { family: string; type: string } => {
  // Revit IFC exports often name elements "Family:Type:123456" or ObjectType "Family:Type"
  const src = objectType || typeName || rawName
  if (src.includes(':')) {
    const parts = src.split(':')
    if (parts.length >= 2) {
      return {
        family: parts[0],
        type: parts[1]
      }
    }
  }
  return {
    family: typeName || objectType || rawName,
    type: objectType || typeName || rawName
  }
}

const isPhysicalObjectCandidate = (obj: RawSpeckleObject): boolean => {
  const st = asString(obj.speckle_type)
  if (!st) return false
  if (
    st.includes('DataChunk') ||
    st.includes('Geometry.') ||
    st.includes('InstanceProxy') ||
    st.includes('InstanceDefinitionProxy') ||
    st.includes('RenderMaterial') ||
    st.includes('Collection') ||
    st.includes('Level') ||
    st.includes('Proxy') ||
    st === 'Base' ||
    st === 'reference'
  ) {
    return false
  }
  if (st.includes('DataObject') || st.includes('RevitObject')) return true
  if (st.includes('BuiltElements')) return true
  if (typeof obj.ifcType === 'string') return true
  // Fallback: custom element with category or displayValue + elementId/applicationId
  if (obj.category && (obj.displayValue || obj.properties || obj.elementId)) return true
  return false
}

export const extractModelData = (params: {
  rootObject: RawSpeckleObject
  allObjects: Iterable<RawSpeckleObject>
}): ExtractedModelData => {
  const { rootObject, allObjects } = params
  const objById = new Map<string, RawSpeckleObject>()
  const objByAppId = new Map<string, RawSpeckleObject>()

  const registerObj = (obj: RawSpeckleObject) => {
    const id = asString(obj.id)
    if (id) objById.set(id, obj)
    const appId = asString(obj.applicationId)
    if (appId) objByAppId.set(appId, obj)
  }

  registerObj(rootObject)
  for (const obj of allObjects) {
    if (obj && typeof obj === 'object') {
      registerObj(obj)
    }
  }

  const rootUnits = asString(rootObject.units) || 'm'

  // 1. Index instanceDefinitionProxies
  const instanceDefs = new Map<string, InstanceDefInfo>()
  const indexDefProxies = (list: unknown) => {
    if (!Array.isArray(list)) return
    for (const raw of list) {
      const def = resolveRef(raw, objById)
      if (!def || !isRecord(def)) continue
      const defAppId = asString(def.applicationId || def.id)
      const objects = Array.isArray(def.objects)
        ? def.objects.filter((x): x is string => typeof x === 'string')
        : []
      if (defAppId) {
        instanceDefs.set(defAppId, { objects })
      }
    }
  }
  indexDefProxies(rootObject.instanceDefinitionProxies)

  // 2. Index renderMaterialProxies (mapping referenced object appId -> material name)
  const materialNamesByAppId = new Map<string, Set<string>>()
  const indexMaterialProxies = (list: unknown) => {
    if (!Array.isArray(list)) return
    for (const raw of list) {
      const proxy = resolveRef(raw, objById)
      if (!proxy || !isRecord(proxy)) continue
      const matVal = resolveRef(proxy.value, objById)
      const matName = matVal ? asString(matVal.name) : ''
      const targets = Array.isArray(proxy.objects) ? proxy.objects : []
      for (const targetId of targets) {
        if (typeof targetId !== 'string' || !targetId) continue
        let set = materialNamesByAppId.get(targetId)
        if (!set) {
          set = new Set<string>()
          materialNamesByAppId.set(targetId, set)
        }
        set.add(matName)
      }
    }
  }
  indexMaterialProxies(rootObject.renderMaterialProxies)

  // 3. Index levelProxies
  const levelMap = new Map<string, LevelMeta>()
  const addLevelMeta = (name: string, elevationMeters: number | null) => {
    const trimmed = name.trim()
    if (!trimmed) return
    const existing = levelMap.get(trimmed)
    if (!existing || (existing.elevationMeters === null && elevationMeters !== null)) {
      levelMap.set(trimmed, { name: trimmed, elevationMeters })
    }
  }

  if (Array.isArray(rootObject.levelProxies)) {
    for (const raw of rootObject.levelProxies) {
      const proxy = resolveRef(raw, objById)
      if (!proxy || !isRecord(proxy)) continue
      const val = resolveRef(proxy.value, objById)
      if (!val || !isRecord(val)) continue
      const name = asString(val.name)
      const elevRaw = val.elevation
      const units = asString(val.units) || rootUnits
      const elevMeters =
        typeof elevRaw === 'number' && Number.isFinite(elevRaw)
          ? elevRaw * unitToMetersFactor(units)
          : null
      addLevelMeta(name, elevMeters)
    }
  }

  // 4. Traverse object tree from root
  const elements: NormalizedElement[] = []
  const declaredSystems: DeclaredSystemInfo[] = []
  let excludedAuxiliaryCount = 0
  let hasConnectorData = false
  let revitCount = 0
  let ifcCount = 0

  const visited = new Set<string>()

  const traverse = (rawNode: unknown, currentStorey: string, depth: number): void => {
    if (depth > 40 || !rawNode) return
    const node = resolveRef(rawNode, objById)
    if (!node || !isRecord(node)) return

    const id = asString(node.id)
    if (id) {
      if (visited.has(id)) return
      visited.add(id)
    }

    const st = asString(node.speckle_type)
    const ifcType = asString(node.ifcType)

    // Skip hidden geometry definition containers created by ifc-import-service
    if (st.includes('IfcInstanceGeometry')) {
      return
    }

    // Track IfcBuildingStorey context while descending
    let nextStorey = currentStorey
    if (ifcType.toLowerCase() === 'ifcbuildingstorey') {
      const storeyName = asString(node.name)
      if (storeyName) {
        nextStorey = storeyName
        const props = resolveRef(node.properties, objById)
        const attrs = props && isRecord(props.Attributes) ? props.Attributes : null
        const elev =
          attrs && typeof attrs.Elevation === 'number'
            ? attrs.Elevation * unitToMetersFactor(asString(node.units) || rootUnits)
            : null
        addLevelMeta(storeyName, elev)
      }
    }

    // Also harvest nested proxies if present on sub-collections
    if (node !== rootObject) {
      if (Array.isArray(node.instanceDefinitionProxies)) {
        indexDefProxies(node.instanceDefinitionProxies)
      }
      if (Array.isArray(node.renderMaterialProxies)) {
        indexMaterialProxies(node.renderMaterialProxies)
      }
    }

    const props = resolveRef(node.properties, objById)
    const builtInCategory = props
      ? asString(props.builtInCategory)
      : asString(node.builtInCategory)
    const rawCategory = asString(node.category)

    // Check if this node is a declared MEP system object (not a 3D physical element)
    const declaredSysClass = detectDeclaredSystemClass({
      category: rawCategory,
      builtInCategory,
      ifcType,
      speckleType: st
    })
    if (declaredSysClass) {
      declaredSystems.push({
        speckleId: id,
        elementId:
          (props ? asString(props.elementId) : '') || asString(node.elementId) || id,
        uniqueId: asString(node.applicationId),
        name: asString(node.name) || asString(node.type),
        category: rawCategory || ifcType || 'MEP System',
        systemClass: declaredSysClass
      })
      return
    }

    if (isPhysicalObjectCandidate(node)) {
      const nodeName = asString(node.name)
      if (
        isAuxiliaryElement({
          category: rawCategory,
          builtInCategory,
          ifcType,
          speckleType: st,
          name: nodeName
        })
      ) {
        excludedAuxiliaryCount++
      } else {
        const isIfc = !!ifcType && !st.includes('RevitObject')
        const isRevit =
          st.includes('RevitObject') || st.includes('Revit') || !!builtInCategory
        if (isIfc) ifcCount++
        else if (isRevit) revitCount++

        const nodeUnits = asString(node.units) || rootUnits
        const flatParams = collectFlattenedParams(node, objById)

        // Identifiers
        const attrs =
          props && isRecord(props.Attributes)
            ? (props.Attributes as Record<string, unknown>)
            : null
        const elemTypeAttrs =
          props && isRecord(props['Element Type Attributes'])
            ? (props['Element Type Attributes'] as Record<string, unknown>)
            : null

        let elementId = ''
        let uniqueId = asString(node.applicationId)
        if (isIfc) {
          const tag = attrs ? asString(attrs.Tag) : ''
          const stepId = attrs ? asString(attrs.id) : ''
          const globalId = attrs ? asString(attrs.GlobalId) : ''
          uniqueId = uniqueId || globalId
          elementId = tag || stepId || uniqueId
        } else {
          elementId =
            (props ? asString(props.elementId) : '') || asString(node.elementId)
          uniqueId = uniqueId || (props ? asString(props.uniqueId) : '')
        }

        // Category / Family / Type
        const category = isIfc
          ? rawCategory || getIfcCategoryDisplay(ifcType)
          : rawCategory

        let family = asString(node.family)
        let type = asString(node.type)
        if (isIfc && (!family || !type)) {
          const objType = attrs ? asString(attrs.ObjectType) : ''
          const typeAttrName = elemTypeAttrs ? asString(elemTypeAttrs.Name) : ''
          const parsed = parseRevitExportedIfcName(nodeName, objType, typeAttrName)
          if (!family) family = parsed.family
          if (!type) type = parsed.type
        }

        // Level
        let level = ''
        if (typeof node.level === 'string') {
          level = node.level
        } else if (isRecord(node.level)) {
          level = asString(node.level.name)
        }
        if (!level && props && typeof props['Building Storey'] === 'string') {
          level = props['Building Storey']
        }
        if (!level && currentStorey) {
          level = currentStorey
        }
        if (!level) {
          level = findParamString(flatParams, LEVEL_INTERNAL, LEVEL_DISPLAY)
        }
        if (level.trim()) {
          addLevelMeta(level, null)
        }

        // Discipline & flags
        const discipline = classifyDiscipline({
          category,
          builtInCategory,
          ifcType,
          name: nodeName,
          family
        })

        // System name (element-side reverse aggregation per template requirement!)
        const systemName =
          asString(node.systemName) ||
          findParamString(flatParams, SYSTEM_NAME_INTERNAL, SYSTEM_NAME_DISPLAY)
        const systemClassification =
          asString(node.systemType) ||
          findParamString(flatParams, SYSTEM_CLASS_INTERNAL, SYSTEM_CLASS_DISPLAY)

        // Geometry evaluation
        const geom = evaluateGeometryList({
          items: node.displayValue || node['@displayValue'],
          objById,
          objByAppId,
          instanceDefs,
          defaultUnits: nodeUnits
        })

        // Location / basePoint / baseLine
        let basePoint: Point3D | null = null
        let lineStart: Point3D | null = geom.lineStart
        let lineEnd: Point3D | null = geom.lineEnd
        let lengthMeters: number | null = geom.lineLength

        const loc = resolveRef(
          node.location || node.baseLine || node.basePoint,
          objById
        )
        if (loc) {
          const locUnits = asString(loc.units) || nodeUnits
          if (loc.start && loc.end) {
            const s = extractPoint3D(loc.start, objById, locUnits)
            const e = extractPoint3D(loc.end, objById, locUnits)
            if (s && e) {
              lineStart = s
              lineEnd = e
              const dx = e.x - s.x
              const dy = e.y - s.y
              const dz = e.z - s.z
              lengthMeters = Math.sqrt(dx * dx + dy * dy + dz * dz)
            }
          } else {
            const pt = extractPoint3D(loc, objById, locUnits)
            if (pt) basePoint = pt
          }
        }

        let bbox = geom.bbox
        if (!bbox && node.bbox) {
          bbox = extractBboxFromSpeckleBox(node.bbox, objById, nodeUnits)
        }
        if (!bbox && lineStart && lineEnd) {
          bbox = {
            minX: Math.min(lineStart.x, lineEnd.x),
            minY: Math.min(lineStart.y, lineEnd.y),
            minZ: Math.min(lineStart.z, lineEnd.z),
            maxX: Math.max(lineStart.x, lineEnd.x),
            maxY: Math.max(lineStart.y, lineEnd.y),
            maxZ: Math.max(lineStart.z, lineEnd.z)
          }
        }

        const center: Point3D | null = isValidBbox(bbox)
          ? getBboxCenter(bbox)
          : basePoint
          ? basePoint
          : lineStart && lineEnd
          ? {
              x: (lineStart.x + lineEnd.x) / 2,
              y: (lineStart.y + lineEnd.y) / 2,
              z: (lineStart.z + lineEnd.z) / 2
            }
          : null

        const bboxVolume = getBboxVolume(bbox)
        const hasGeometry =
          geom.hasGeometry ||
          (lengthMeters !== null && lengthMeters > 1e-6) ||
          bboxVolume > 1e-12

        // Actual referenced materials (ONLY from this element, never unused doc materials)
        const matSet = new Set<string>()
        if (props && isRecord(props['Material Quantities'])) {
          for (const [mk, mv] of Object.entries(props['Material Quantities'])) {
            const rec = isRecord(mv) ? mv : null
            const mName =
              rec && typeof rec.materialName === 'string' ? rec.materialName : mk
            matSet.add(mName)
          }
        }
        if (uniqueId && materialNamesByAppId.has(uniqueId)) {
          for (const m of materialNamesByAppId.get(uniqueId)!) matSet.add(m)
        }
        for (const mAppId of geom.meshAppIds) {
          const proxyMats = materialNamesByAppId.get(mAppId)
          if (proxyMats) {
            for (const m of proxyMats) matSet.add(m)
          }
        }
        const directMat = resolveRef(node.renderMaterial, objById)
        if (directMat && typeof directMat.name === 'string') {
          matSet.add(directMat.name)
        }
        const materials = Array.from(matSet)

        // Core dimensions (diameter/width/height/size)
        const dimVal = findParamString(
          flatParams,
          DIMENSION_INTERNAL,
          DIMENSION_DISPLAY
        )
        const hasCoreDimension = dimVal.trim().length > 0

        // Connectors (optional)
        const connectors = extractConnectors(node, props, objById, nodeUnits)
        if (connectors.length > 0) hasConnectorData = true

        const isMepNetwork = isMepNetworkElement({
          category,
          builtInCategory,
          ifcType
        })
        const isDimensionTarget = isCoreDimensionTarget({
          category,
          builtInCategory,
          ifcType
        })
        const isFireProtection = isFireProtectionElement({
          category,
          builtInCategory,
          ifcType,
          family,
          type,
          systemName
        })
        const shapeKind = classifyShapeKind({
          discipline,
          category,
          builtInCategory,
          ifcType,
          hasLineLocation: !!(lineStart && lineEnd)
        })

        elements.push({
          speckleId: id,
          sourceFormat: isIfc ? 'ifc' : isRevit ? 'revit' : 'other',
          elementId,
          uniqueId,
          name: nodeName,
          category,
          builtInCategory,
          ifcType,
          family,
          type,
          level,
          discipline,
          isFireProtection,
          isMepNetwork,
          isDimensionTarget,
          shapeKind,
          systemName,
          systemClassification,
          materials,
          hasCoreDimension,
          sizeKey: dimVal.trim().toLowerCase(),
          bbox,
          center,
          basePoint,
          lineStart,
          lineEnd,
          lengthMeters,
          meshFaceCount: geom.meshFaceCount,
          bboxVolume,
          hasGeometry,
          connectors
        })
      }
    }

    // Descend into children arrays (elements, @elements, nested collections)
    for (const childKey of ['elements', '@elements']) {
      const children = node[childKey]
      if (Array.isArray(children)) {
        for (const child of children) {
          traverse(child, nextStorey, depth + 1)
        }
      }
    }
  }

  traverse(rootObject, '', 0)

  const sourceFormat: ExtractedModelData['sourceFormat'] =
    revitCount > 0 && ifcCount > 0
      ? 'mixed'
      : ifcCount > 0
      ? 'ifc'
      : revitCount > 0
      ? 'revit'
      : 'other'

  return {
    sourceFormat,
    rootUnits,
    elements,
    declaredSystems,
    levels: Array.from(levelMap.values()),
    excludedAuxiliaryCount,
    hasConnectorData
  }
}
