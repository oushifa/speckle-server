import crypto from 'crypto'
import type { Knex } from 'knex'
import * as XLSXNamespace from 'xlsx'
import {
  insertComponentProceduresBatchFactory,
  listExistingKeysForProjectFactory,
  type ComponentProcedureRecord
} from '@/modules/component-procedure/repositories/componentProcedures'

const XLSX = ((XLSXNamespace as unknown as { default?: typeof XLSXNamespace })
  .default || XLSXNamespace) as typeof XLSXNamespace

export interface ComponentProcedureInput {
  componentType: string
  procedureName: string
}

export interface ParsedComponentProcedureRow {
  rowNumber: number
  componentType: string
  procedureName: string
}

export interface ParseComponentProceduresResult {
  totalCount: number
  validRows: ParsedComponentProcedureRow[]
  skippedRows: string[]
  failedRows: string[]
}

export interface ImportComponentProceduresResult {
  totalCount: number
  createdCount: number
  skippedCount: number
  failedCount: number
  skippedRows: string[]
  failedRows: string[]
}

const MAX_FIELD_LENGTH = 255

export function normalizeText(value: unknown): string {
  return String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ')
}

export function normalizeComponentProcedureInput(input: {
  componentType?: unknown
  procedureName?: unknown
}): ComponentProcedureInput {
  return {
    componentType: normalizeText(input?.componentType),
    procedureName: normalizeText(input?.procedureName)
  }
}

export function validateComponentProcedureInput(
  input: ComponentProcedureInput
): string | null {
  const { componentType, procedureName } = normalizeComponentProcedureInput(input)
  if (!componentType) return '构件类型不能为空'
  if (componentType.length > MAX_FIELD_LENGTH) {
    return `构件类型长度不能超过 ${MAX_FIELD_LENGTH} 个字符`
  }
  if (!procedureName) return '工序名称不能为空'
  if (procedureName.length > MAX_FIELD_LENGTH) {
    return `工序名称长度不能超过 ${MAX_FIELD_LENGTH} 个字符`
  }
  return null
}

export function buildComponentProcedureKey(
  componentType: string,
  procedureName: string
): string {
  return `${componentType}\u0000${procedureName}`
}

export function buildComponentProcedureTemplateBuffer(): Buffer {
  const rows: string[][] = [
    ['构件类型', '工序名称'],
    ['柱', '钢筋绑扎'],
    ['梁', '混凝土浇筑']
  ]
  const worksheet = XLSX.utils.aoa_to_sheet(rows)
  worksheet['!cols'] = [{ wch: 24 }, { wch: 30 }]

  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, worksheet, '构件-工序配置')
  return XLSX.write(workbook, { bookType: 'xlsx', type: 'buffer' }) as Buffer
}

function normalizeHeaderName(value: unknown): string {
  return normalizeText(value).replace(/[*＊\s]+/g, '')
}

export function parseComponentProceduresFromBuffer(
  buffer: Buffer
): ParseComponentProceduresResult {
  if (!buffer || buffer.length === 0) {
    throw new Error('上传的 Excel 文件为空')
  }

  let workbook: XLSXNamespace.WorkBook
  try {
    workbook = XLSX.read(buffer, { type: 'buffer' })
  } catch {
    throw new Error('无法解析 Excel 文件，请确认文件格式为 .xlsx 或 .xls')
  }

  const sheetNames = workbook.SheetNames || []
  let targetMatrix: Array<Array<unknown>> | null = null

  for (const name of sheetNames) {
    const sheet = workbook.Sheets[name]
    if (!sheet) continue
    const matrix = XLSX.utils.sheet_to_json<Array<unknown>>(sheet, {
      header: 1,
      defval: ''
    })
    if (matrix.some((row) => row.some((cell) => normalizeText(cell) !== ''))) {
      targetMatrix = matrix
      break
    }
  }

  if (!targetMatrix) {
    throw new Error('Excel 文件中没有可导入的数据')
  }

  let headerRowIndex = -1
  let componentTypeCol = -1
  let procedureNameCol = -1

  const maxHeaderScanRows = Math.min(targetMatrix.length, 5)
  for (let i = 0; i < maxHeaderScanRows; i++) {
    const row = targetMatrix[i] || []
    let foundType = -1
    let foundProcedure = -1
    for (let col = 0; col < row.length; col++) {
      const h = normalizeHeaderName(row[col])
      if (h === '构件类型' && foundType === -1) foundType = col
      if (h === '工序名称' && foundProcedure === -1) foundProcedure = col
    }
    if (foundType !== -1 && foundProcedure !== -1) {
      headerRowIndex = i
      componentTypeCol = foundType
      procedureNameCol = foundProcedure
      break
    }
  }

  if (headerRowIndex === -1) {
    throw new Error(
      '未识别到表头，请确保包含「构件类型」和「工序名称」两列（可先下载导入模板）'
    )
  }

  let totalCount = 0
  const validRows: ParsedComponentProcedureRow[] = []
  const skippedRows: string[] = []
  const failedRows: string[] = []
  const seenInFile = new Set<string>()

  for (let i = headerRowIndex + 1; i < targetMatrix.length; i++) {
    const row = targetMatrix[i] || []
    const rowNumber = i + 1
    const rawType = row[componentTypeCol]
    const rawName = row[procedureNameCol]
    const normalized = normalizeComponentProcedureInput({
      componentType: rawType,
      procedureName: rawName
    })

    // 整行均为空则忽略
    if (!normalized.componentType && !normalized.procedureName) {
      continue
    }

    totalCount++
    const validationError = validateComponentProcedureInput(normalized)
    if (validationError) {
      failedRows.push(`第 ${rowNumber} 行：${validationError}`)
      continue
    }

    const key = buildComponentProcedureKey(
      normalized.componentType,
      normalized.procedureName
    )
    if (seenInFile.has(key)) {
      skippedRows.push(
        `第 ${rowNumber} 行：「${normalized.componentType} / ${normalized.procedureName}」在导入文件中重复，已跳过`
      )
      continue
    }
    seenInFile.add(key)

    validRows.push({
      rowNumber,
      componentType: normalized.componentType,
      procedureName: normalized.procedureName
    })
  }

  return {
    totalCount,
    validRows,
    skippedRows,
    failedRows
  }
}

export async function importComponentProceduresFromBuffer(params: {
  db: Knex
  projectId: string
  buffer: Buffer
  createdByUserId: string | null
  createdBy: string
}): Promise<ImportComponentProceduresResult> {
  const parsed = parseComponentProceduresFromBuffer(params.buffer)
  const existingKeys = await listExistingKeysForProjectFactory({ db: params.db })({
    projectId: params.projectId
  })

  const skippedRows = [...parsed.skippedRows]
  const toInsertRows: ParsedComponentProcedureRow[] = []

  for (const row of parsed.validRows) {
    const key = buildComponentProcedureKey(row.componentType, row.procedureName)
    if (existingKeys.has(key)) {
      skippedRows.push(
        `第 ${row.rowNumber} 行：「${row.componentType} / ${row.procedureName}」已存在，已跳过`
      )
      continue
    }
    existingKeys.add(key)
    toInsertRows.push(row)
  }

  const baseTimeMs = Date.now()
  const recordsToInsert: ComponentProcedureRecord[] = toInsertRows.map((row, idx) => {
    const ts = new Date(baseTimeMs + idx)
    return {
      id: crypto.randomBytes(8).toString('hex'),
      projectId: params.projectId,
      componentType: row.componentType,
      procedureName: row.procedureName,
      createdByUserId: params.createdByUserId,
      createdBy: params.createdBy,
      createdAt: ts,
      updatedAt: ts
    }
  })

  if (recordsToInsert.length > 0) {
    await insertComponentProceduresBatchFactory({ db: params.db })(recordsToInsert)
  }

  return {
    totalCount: parsed.totalCount,
    createdCount: recordsToInsert.length,
    skippedCount: skippedRows.length,
    failedCount: parsed.failedRows.length,
    skippedRows,
    failedRows: parsed.failedRows
  }
}
