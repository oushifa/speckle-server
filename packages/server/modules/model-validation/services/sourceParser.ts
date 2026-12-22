import { Readable } from 'node:stream'
import { GetObjectCommand } from '@aws-sdk/client-s3'
import { getObjectKey } from '@/modules/blobstorage/helpers/blobs'
import { getProjectObjectStorage } from '@/modules/multiregion/utils/blobStorageSelector'
import {
  classifyDiscipline,
  getIfcEntityDiscipline,
  isAuxiliaryElement,
  isAuxiliaryIfcType
} from '@/modules/model-validation/services/discipline'
import type {
  DisciplineKey,
  SourceDisciplineCounts
} from '@/modules/model-validation/services/types'
import type { CategoryCounts } from '@/modules/rvt-conversion/services/categoryCounts'

export type ParsedSourceCountsResult = {
  sourceCounts: SourceDisciplineCounts
  categoryCounts: Record<string, number>
  excludedAuxiliaryCount: number
  totalPhysicalCount: number
}

const createEmptyDisciplineCounts = (): Required<SourceDisciplineCounts> => ({
  architecture: 0,
  structure: 0,
  water: 0,
  hvac: 0,
  electrical: 0,
  generic: 0
})

/**
 * Aggregates raw Revit `categoryCounts` (`OST_*` -> positive int) into the 6 discipline
 * buckets used by Table 1.3 reconciliation.
 * Auxiliary categories (`OST_Rooms`, `OST_Areas`, `OST_MEPSpaces`, etc.) are excluded so
 * source counts match physical 3D elements counted by `extractor.ts`.
 * Raw `categoryCounts` itself is preserved unchanged for display/audit.
 */
export const aggregateRvtCategoryCountsToSourceCounts = (
  categoryCounts: CategoryCounts
): ParsedSourceCountsResult => {
  const sourceCounts = createEmptyDisciplineCounts()
  let excludedAuxiliaryCount = 0
  let totalPhysicalCount = 0

  for (const [key, count] of Object.entries(categoryCounts)) {
    if (
      typeof count !== 'number' ||
      !Number.isFinite(count) ||
      !Number.isInteger(count) ||
      count <= 0
    ) {
      continue
    }

    if (isAuxiliaryElement({ builtInCategory: key })) {
      excludedAuxiliaryCount += count
      continue
    }

    const discipline: DisciplineKey = classifyDiscipline({ builtInCategory: key })
    sourceCounts[discipline] += count
    totalPhysicalCount += count
  }

  return {
    sourceCounts,
    categoryCounts: { ...categoryCounts },
    excludedAuxiliaryCount,
    totalPhysicalCount
  }
}

const STEP_ENTITY_PREFIX_RE = /^\s*#\d+\s*=\s*([A-Z][A-Z0-9_]*)\s*\(/i

/**
 * Canonical casing lookup for known IFC entity names is nice to have for readability;
 * we preserve uppercase-prefixed `Ifc*` only when matched or simply keep uppercase if unknown.
 */
const formatIfcTypeKey = (upperType: string): string => {
  // Keep standard uppercase? Actually STEP files always store e.g. IFCWALL.
  // Use consistent `IfcWall`-style? Returning canonical `upperType` or `Ifc...`:
  return upperType
}

/**
 * Streams an ISO 10303-21 STEP (.ifc) file and counts physical BIM product entities
 * directly from the `DATA;` section without loading the entire file into memory.
 */
export const parseIfcStreamToSourceCounts = async (
  stream: AsyncIterable<Buffer | Uint8Array | string>
): Promise<ParsedSourceCountsResult> => {
  const sourceCounts = createEmptyDisciplineCounts()
  const categoryCounts: Record<string, number> = {}
  let excludedAuxiliaryCount = 0
  let totalPhysicalCount = 0

  let inDataSection = false
  let inBlockComment = false
  let inString = false
  let pending = ''

  const processStatement = (rawStmt: string) => {
    const trimmed = rawStmt.trim()
    if (!trimmed) return

    const upper = trimmed.toUpperCase()
    if (!inDataSection) {
      if (upper === 'DATA') {
        inDataSection = true
      }
      return
    }

    if (upper === 'ENDSEC') {
      inDataSection = false
      return
    }

    const match = STEP_ENTITY_PREFIX_RE.exec(trimmed)
    if (!match) return

    const rawEntityType = match[1].toUpperCase()
    if (isAuxiliaryIfcType(rawEntityType)) {
      excludedAuxiliaryCount++
      return
    }

    const discipline = getIfcEntityDiscipline(rawEntityType)
    if (!discipline) return

    sourceCounts[discipline]++
    totalPhysicalCount++
    const key = formatIfcTypeKey(rawEntityType)
    categoryCounts[key] = (categoryCounts[key] || 0) + 1
  }

  for await (const rawChunk of stream) {
    const chunk =
      typeof rawChunk === 'string'
        ? rawChunk
        : Buffer.from(rawChunk).toString('utf8')

    for (let i = 0; i < chunk.length; i++) {
      const ch = chunk[i]
      const next = i + 1 < chunk.length ? chunk[i + 1] : ''

      if (inBlockComment) {
        if (ch === '*' && next === '/') {
          inBlockComment = false
          i++
        }
        continue
      }

      if (inString) {
        pending += ch
        if (ch === "'") {
          if (next === "'") {
            pending += next
            i++
          } else {
            inString = false
          }
        }
        continue
      }

      if (ch === '/' && next === '*') {
        inBlockComment = true
        i++
        continue
      }

      if (ch === "'") {
        inString = true
        pending += ch
        continue
      }

      if (ch === ';') {
        processStatement(pending)
        pending = ''
        continue
      }

      // Keep buffer bounded if a malformed line has no semicolon
      if (pending.length < 4096) {
        pending += ch
      }
    }
  }

  if (pending.trim()) {
    processStatement(pending)
  }

  return {
    sourceCounts,
    categoryCounts,
    excludedAuxiliaryCount,
    totalPhysicalCount
  }
}

export const parseIfcTextToSourceCounts = async (
  text: string
): Promise<ParsedSourceCountsResult> =>
  await parseIfcStreamToSourceCounts(Readable.from([text]))

export const loadIfcSourceCountsFromStorage = async (params: {
  projectId: string
  fileUploadId: string
}): Promise<ParsedSourceCountsResult> => {
  const { private: storage } = await getProjectObjectStorage({
    projectId: params.projectId
  })
  const objectKey = getObjectKey(params.projectId, params.fileUploadId)
  const res = await storage.client.send(
    new GetObjectCommand({
      Bucket: storage.bucket,
      Key: objectKey
    })
  )

  if (!res.Body) {
    throw new Error(`Empty IFC blob body for key "${objectKey}"`)
  }

  if (Buffer.isBuffer(res.Body) || res.Body instanceof Uint8Array) {
    return await parseIfcStreamToSourceCounts(Readable.from([res.Body]))
  }

  return await parseIfcStreamToSourceCounts(
    res.Body as AsyncIterable<Buffer | Uint8Array | string>
  )
}
