import type { BoundingBox3D, Point3D } from '@/modules/model-validation/services/types'

export type RawSpeckleObject = Record<string, unknown>

export const unitToMetersFactor = (units: string | null | undefined): number => {
  const u = (units || 'm').trim().toLowerCase()
  switch (u) {
    case 'mm':
    case 'millimeter':
    case 'millimeters':
    case 'millimetre':
    case 'millimetres':
      return 0.001
    case 'cm':
    case 'centimeter':
    case 'centimeters':
    case 'centimetre':
    case 'centimetres':
      return 0.01
    case 'm':
    case 'meter':
    case 'meters':
    case 'metre':
    case 'metres':
      return 1
    case 'km':
    case 'kilometer':
    case 'kilometers':
      return 1000
    case 'in':
    case 'inch':
    case 'inches':
      return 0.0254
    case 'ft':
    case 'foot':
    case 'feet':
      return 0.3048
    case 'yd':
    case 'yard':
    case 'yards':
      return 0.9144
    default:
      return 1
  }
}

export const createEmptyBbox = (): BoundingBox3D => ({
  minX: Infinity,
  minY: Infinity,
  minZ: Infinity,
  maxX: -Infinity,
  maxY: -Infinity,
  maxZ: -Infinity
})

export const isValidBbox = (bbox: BoundingBox3D | null): bbox is BoundingBox3D =>
  !!bbox &&
  Number.isFinite(bbox.minX) &&
  Number.isFinite(bbox.minY) &&
  Number.isFinite(bbox.minZ) &&
  Number.isFinite(bbox.maxX) &&
  Number.isFinite(bbox.maxY) &&
  Number.isFinite(bbox.maxZ) &&
  bbox.maxX >= bbox.minX &&
  bbox.maxY >= bbox.minY &&
  bbox.maxZ >= bbox.minZ

export const expandBboxPoint = (
  bbox: BoundingBox3D,
  x: number,
  y: number,
  z: number
) => {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return
  if (x < bbox.minX) bbox.minX = x
  if (y < bbox.minY) bbox.minY = y
  if (z < bbox.minZ) bbox.minZ = z
  if (x > bbox.maxX) bbox.maxX = x
  if (y > bbox.maxY) bbox.maxY = y
  if (z > bbox.maxZ) bbox.maxZ = z
}

export const mergeBbox = (target: BoundingBox3D, source: BoundingBox3D | null) => {
  if (!isValidBbox(source)) return
  expandBboxPoint(target, source.minX, source.minY, source.minZ)
  expandBboxPoint(target, source.maxX, source.maxY, source.maxZ)
}

export const getBboxCenter = (bbox: BoundingBox3D): Point3D => ({
  x: (bbox.minX + bbox.maxX) / 2,
  y: (bbox.minY + bbox.maxY) / 2,
  z: (bbox.minZ + bbox.maxZ) / 2
})

export const getBboxVolume = (bbox: BoundingBox3D | null): number => {
  if (!isValidBbox(bbox)) return 0
  const dx = Math.max(0, bbox.maxX - bbox.minX)
  const dy = Math.max(0, bbox.maxY - bbox.minY)
  const dz = Math.max(0, bbox.maxZ - bbox.minZ)
  return dx * dy * dz
}

export const distance3D = (a: Point3D, b: Point3D): number => {
  const dx = a.x - b.x
  const dy = a.y - b.y
  const dz = a.z - b.z
  return Math.sqrt(dx * dx + dy * dy + dz * dz)
}

export const distanceToBboxOutside = (p: Point3D, bbox: BoundingBox3D): number => {
  const dx = p.x < bbox.minX ? bbox.minX - p.x : p.x > bbox.maxX ? p.x - bbox.maxX : 0
  const dy = p.y < bbox.minY ? bbox.minY - p.y : p.y > bbox.maxY ? p.y - bbox.maxY : 0
  const dz = p.z < bbox.minZ ? bbox.minZ - p.z : p.z > bbox.maxZ ? p.z - bbox.maxZ : 0
  return Math.sqrt(dx * dx + dy * dy + dz * dz)
}

/**
 * Multiply two row-major 4x4 matrices (A * B).
 */
export const multiplyMat4 = (a: number[], b: number[]): number[] => {
  const out = new Array<number>(16).fill(0)
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 4; col++) {
      out[row * 4 + col] =
        a[row * 4 + 0] * b[0 * 4 + col] +
        a[row * 4 + 1] * b[1 * 4 + col] +
        a[row * 4 + 2] * b[2 * 4 + col] +
        a[row * 4 + 3] * b[3 * 4 + col]
    }
  }
  return out
}

export const IDENTITY_MAT4: number[] = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

export const transformPointMat4 = (
  x: number,
  y: number,
  z: number,
  m: number[]
): Point3D => ({
  x: m[0] * x + m[1] * y + m[2] * z + m[3],
  y: m[4] * x + m[5] * y + m[6] * z + m[7],
  z: m[8] * x + m[9] * y + m[10] * z + m[11]
})

export const resolveRef = (
  val: unknown,
  objById: Map<string, RawSpeckleObject>
): RawSpeckleObject | null => {
  if (!val || typeof val !== 'object') return null
  const rec = val as RawSpeckleObject
  if (rec.speckle_type === 'reference' && typeof rec.referencedId === 'string') {
    return objById.get(rec.referencedId) || null
  }
  return rec
}

export const extractNumericArray = (
  val: unknown,
  objById: Map<string, RawSpeckleObject>
): number[] => {
  if (!Array.isArray(val) || val.length === 0) return []
  const first = val[0]
  if (typeof first === 'number') {
    return val as number[]
  }
  const result: number[] = []
  for (const item of val) {
    if (typeof item === 'number') {
      result.push(item)
      continue
    }
    const chunk = resolveRef(item, objById)
    if (chunk && Array.isArray(chunk.data)) {
      const data = chunk.data as unknown[]
      for (let i = 0; i < data.length; i++) {
        const n = data[i]
        if (typeof n === 'number') result.push(n)
      }
    }
  }
  return result
}

export const countMeshFaces = (faces: number[]): number => {
  if (!faces.length) return 0
  let count = 0
  let i = 0
  while (i < faces.length) {
    const n = faces[i]
    // Speckle mesh face encoding: 0 -> triangle (3 verts), 1 -> quad (4 verts), >=3 -> n-gon
    let vertCount = 3
    if (n === 0) vertCount = 3
    else if (n === 1) vertCount = 4
    else if (n >= 3) vertCount = n
    else {
      i++
      continue
    }
    count++
    i += 1 + vertCount
  }
  return count
}

export const extractPoint3D = (
  val: unknown,
  objById: Map<string, RawSpeckleObject>,
  defaultUnits: string
): Point3D | null => {
  const obj = resolveRef(val, objById)
  if (!obj) return null
  const x = obj.x
  const y = obj.y
  const z = obj.z
  if (typeof x !== 'number' || typeof y !== 'number' || typeof z !== 'number') {
    return null
  }
  const factor = unitToMetersFactor(
    typeof obj.units === 'string' ? obj.units : defaultUnits
  )
  return {
    x: x * factor,
    y: y * factor,
    z: z * factor
  }
}

export const extractBboxFromSpeckleBox = (
  val: unknown,
  objById: Map<string, RawSpeckleObject>,
  defaultUnits: string
): BoundingBox3D | null => {
  const box = resolveRef(val, objById)
  if (!box) return null
  const units = typeof box.units === 'string' ? box.units : defaultUnits
  const factor = unitToMetersFactor(units)

  // Speckle Box has xSize/ySize/zSize intervals + basePlane, or min/max points
  const minPt = extractPoint3D(box.min, objById, units)
  const maxPt = extractPoint3D(box.max, objById, units)
  if (minPt && maxPt) {
    return {
      minX: Math.min(minPt.x, maxPt.x),
      minY: Math.min(minPt.y, maxPt.y),
      minZ: Math.min(minPt.z, maxPt.z),
      maxX: Math.max(minPt.x, maxPt.x),
      maxY: Math.max(minPt.y, maxPt.y),
      maxZ: Math.max(minPt.z, maxPt.z)
    }
  }

  const xSize = resolveRef(box.xSize, objById)
  const ySize = resolveRef(box.ySize, objById)
  const zSize = resolveRef(box.zSize, objById)
  if (
    xSize &&
    ySize &&
    zSize &&
    typeof xSize.start === 'number' &&
    typeof xSize.end === 'number' &&
    typeof ySize.start === 'number' &&
    typeof ySize.end === 'number' &&
    typeof zSize.start === 'number' &&
    typeof zSize.end === 'number'
  ) {
    const basePlane = resolveRef(box.basePlane, objById)
    const origin = basePlane ? extractPoint3D(basePlane.origin, objById, units) : null
    const ox = origin ? origin.x : 0
    const oy = origin ? origin.y : 0
    const oz = origin ? origin.z : 0
    return {
      minX: ox + Math.min(xSize.start, xSize.end) * factor,
      maxX: ox + Math.max(xSize.start, xSize.end) * factor,
      minY: oy + Math.min(ySize.start, ySize.end) * factor,
      maxY: oy + Math.max(ySize.start, ySize.end) * factor,
      minZ: oz + Math.min(zSize.start, zSize.end) * factor,
      maxZ: oz + Math.max(zSize.start, zSize.end) * factor
    }
  }
  return null
}

export type GeometryEvalResult = {
  bbox: BoundingBox3D | null
  meshFaceCount: number
  hasGeometry: boolean
  lineStart: Point3D | null
  lineEnd: Point3D | null
  lineLength: number | null
  meshAppIds: string[]
}

export type InstanceDefInfo = {
  objects: string[]
}

export const evaluateGeometryList = (params: {
  items: unknown
  objById: Map<string, RawSpeckleObject>
  objByAppId: Map<string, RawSpeckleObject>
  instanceDefs: Map<string, InstanceDefInfo>
  defaultUnits: string
  parentTransform?: number[]
  depth?: number
}): GeometryEvalResult => {
  const {
    items,
    objById,
    objByAppId,
    instanceDefs,
    defaultUnits,
    parentTransform = IDENTITY_MAT4,
    depth = 0
  } = params

  const bbox = createEmptyBbox()
  let meshFaceCount = 0
  let hasGeometry = false
  let lineStart: Point3D | null = null
  let lineEnd: Point3D | null = null
  let lineLength: number | null = null
  const meshAppIds: string[] = []

  if (depth > 8 || !items) {
    return {
      bbox: null,
      meshFaceCount: 0,
      hasGeometry: false,
      lineStart: null,
      lineEnd: null,
      lineLength: null,
      meshAppIds
    }
  }

  const list = Array.isArray(items) ? items : [items]
  const isIdentity = parentTransform === IDENTITY_MAT4

  for (const rawItem of list) {
    const obj = resolveRef(rawItem, objById)
    if (!obj) continue

    const st = typeof obj.speckle_type === 'string' ? obj.speckle_type : ''
    const objUnits = typeof obj.units === 'string' ? obj.units : defaultUnits
    const scale = unitToMetersFactor(objUnits)

    if (typeof obj.applicationId === 'string' && obj.applicationId) {
      meshAppIds.push(obj.applicationId)
    }

    if (st.includes('InstanceProxy')) {
      const defId = typeof obj.definitionId === 'string' ? obj.definitionId : ''
      const transform =
        Array.isArray(obj.transform) && obj.transform.length === 16
          ? (obj.transform as number[])
          : IDENTITY_MAT4

      // InstanceProxy translation is in objUnits; convert matrix translation into meters
      const matMeters = [...transform]
      matMeters[3] *= scale
      matMeters[7] *= scale
      matMeters[11] *= scale

      const combined = isIdentity ? matMeters : multiplyMat4(parentTransform, matMeters)
      const def = instanceDefs.get(defId)
      if (def && def.objects.length > 0) {
        const defObjs: RawSpeckleObject[] = []
        for (const childAppId of def.objects) {
          const resolved = objByAppId.get(childAppId) || objById.get(childAppId)
          if (resolved) defObjs.push(resolved)
        }
        const sub = evaluateGeometryList({
          items: defObjs,
          objById,
          objByAppId,
          instanceDefs,
          defaultUnits: objUnits,
          parentTransform: combined,
          depth: depth + 1
        })
        if (sub.hasGeometry) hasGeometry = true
        meshFaceCount += sub.meshFaceCount
        mergeBbox(bbox, sub.bbox)
        for (const id of sub.meshAppIds) meshAppIds.push(id)
      }
      continue
    }

    if (
      st.includes('Geometry.Mesh') ||
      (Array.isArray(obj.vertices) && Array.isArray(obj.faces))
    ) {
      const verts = extractNumericArray(obj.vertices, objById)
      const faces = extractNumericArray(obj.faces, objById)
      const fCount = countMeshFaces(faces)
      meshFaceCount += fCount
      if (verts.length >= 3 && fCount > 0) {
        hasGeometry = true
      }
      for (let i = 0; i + 2 < verts.length; i += 3) {
        const vx = verts[i] * scale
        const vy = verts[i + 1] * scale
        const vz = verts[i + 2] * scale
        if (isIdentity) {
          expandBboxPoint(bbox, vx, vy, vz)
        } else {
          const p = transformPointMat4(vx, vy, vz, parentTransform)
          expandBboxPoint(bbox, p.x, p.y, p.z)
        }
      }
      continue
    }

    if (st.includes('Geometry.Line') || (obj.start && obj.end)) {
      const s = extractPoint3D(obj.start, objById, objUnits)
      const e = extractPoint3D(obj.end, objById, objUnits)
      if (s && e) {
        const ps = isIdentity ? s : transformPointMat4(s.x, s.y, s.z, parentTransform)
        const pe = isIdentity ? e : transformPointMat4(e.x, e.y, e.z, parentTransform)
        expandBboxPoint(bbox, ps.x, ps.y, ps.z)
        expandBboxPoint(bbox, pe.x, pe.y, pe.z)
        const len = distance3D(ps, pe)
        if (!lineStart) {
          lineStart = ps
          lineEnd = pe
          lineLength = len
        } else {
          lineLength = (lineLength || 0) + len
        }
        if (len > 1e-6) hasGeometry = true
      }
      continue
    }

    if (st.includes('Geometry.Polyline') && Array.isArray(obj.value)) {
      const coords = extractNumericArray(obj.value, objById)
      let prev: Point3D | null = null
      let polyLen = 0
      for (let i = 0; i + 2 < coords.length; i += 3) {
        const rawPt = {
          x: coords[i] * scale,
          y: coords[i + 1] * scale,
          z: coords[i + 2] * scale
        }
        const pt = isIdentity
          ? rawPt
          : transformPointMat4(rawPt.x, rawPt.y, rawPt.z, parentTransform)
        expandBboxPoint(bbox, pt.x, pt.y, pt.z)
        if (!lineStart) lineStart = pt
        lineEnd = pt
        if (prev) polyLen += distance3D(prev, pt)
        prev = pt
      }
      if (coords.length >= 6) {
        lineLength = (lineLength || 0) + polyLen
        if (polyLen > 1e-6) hasGeometry = true
      }
      continue
    }

    if (st.includes('Geometry.Arc') && obj.startPoint && obj.endPoint) {
      const s = extractPoint3D(obj.startPoint, objById, objUnits)
      const m = extractPoint3D(obj.midPoint, objById, objUnits)
      const e = extractPoint3D(obj.endPoint, objById, objUnits)
      for (const pt of [s, m, e]) {
        if (!pt) continue
        const t = isIdentity
          ? pt
          : transformPointMat4(pt.x, pt.y, pt.z, parentTransform)
        expandBboxPoint(bbox, t.x, t.y, t.z)
      }
      if (s && e) {
        const ps = isIdentity ? s : transformPointMat4(s.x, s.y, s.z, parentTransform)
        const pe = isIdentity ? e : transformPointMat4(e.x, e.y, e.z, parentTransform)
        const arcLen =
          typeof obj.length === 'number' ? obj.length * scale : distance3D(ps, pe)
        if (!lineStart) {
          lineStart = ps
          lineEnd = pe
        }
        lineLength = (lineLength || 0) + arcLen
        if (arcLen > 1e-6) hasGeometry = true
      }
      continue
    }

    if (st.includes('Geometry.Point')) {
      const p = extractPoint3D(obj, objById, objUnits)
      if (p) {
        const t = isIdentity ? p : transformPointMat4(p.x, p.y, p.z, parentTransform)
        expandBboxPoint(bbox, t.x, t.y, t.z)
      }
      continue
    }

    // Recurse into nested displayValue if present
    if (obj.displayValue) {
      const sub = evaluateGeometryList({
        items: obj.displayValue,
        objById,
        objByAppId,
        instanceDefs,
        defaultUnits: objUnits,
        parentTransform,
        depth: depth + 1
      })
      if (sub.hasGeometry) hasGeometry = true
      meshFaceCount += sub.meshFaceCount
      mergeBbox(bbox, sub.bbox)
      for (const id of sub.meshAppIds) meshAppIds.push(id)
    }
  }

  return {
    bbox: isValidBbox(bbox) ? bbox : null,
    meshFaceCount,
    hasGeometry,
    lineStart,
    lineEnd,
    lineLength,
    meshAppIds
  }
}

export class SpatialHashGrid<T> {
  private readonly cellSize: number
  private readonly buckets = new Map<string, Array<{ point: Point3D; item: T }>>()

  constructor(cellSize: number) {
    this.cellSize = Math.max(cellSize, 1e-4)
  }

  private keyOf(ix: number, iy: number, iz: number): string {
    return `${ix},${iy},${iz}`
  }

  private coordsOf(p: Point3D): [number, number, number] {
    return [
      Math.floor(p.x / this.cellSize),
      Math.floor(p.y / this.cellSize),
      Math.floor(p.z / this.cellSize)
    ]
  }

  insert(point: Point3D, item: T): void {
    const [ix, iy, iz] = this.coordsOf(point)
    const key = this.keyOf(ix, iy, iz)
    let bucket = this.buckets.get(key)
    if (!bucket) {
      bucket = []
      this.buckets.set(key, bucket)
    }
    bucket.push({ point, item })
  }

  queryRadius(
    point: Point3D,
    radius: number
  ): Array<{ point: Point3D; item: T; dist: number }> {
    const [ix, iy, iz] = this.coordsOf(point)
    const span = Math.max(1, Math.ceil(radius / this.cellSize))
    const hits: Array<{ point: Point3D; item: T; dist: number }> = []
    for (let dx = -span; dx <= span; dx++) {
      for (let dy = -span; dy <= span; dy++) {
        for (let dz = -span; dz <= span; dz++) {
          const bucket = this.buckets.get(this.keyOf(ix + dx, iy + dy, iz + dz))
          if (!bucket) continue
          for (const entry of bucket) {
            const d = distance3D(point, entry.point)
            if (d <= radius) {
              hits.push({ point: entry.point, item: entry.item, dist: d })
            }
          }
        }
      }
    }
    return hits
  }
}
