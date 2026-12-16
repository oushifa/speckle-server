/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-return */
import { compressComponentCodeRanges } from '@/modules/shared/utils/componentCodeRange'
import {
  parseProgressV2ComponentCodes,
  extractActualRecordComponentIdentifiers
} from '@/modules/progress-v2/services/progressV2ComponentCodes'
import {
  createProgressV2ActualRecordFactory,
  getProgressV2ActualRecordByIdFactory,
  normalizeActualProcedures,
  updateProgressV2ActualRecordFactory,
  type ProgressV2ActualProcedure
} from '@/modules/progress-v2/repositories/progressV2ActualRecords'
import cryptoRandomString from 'crypto-random-string'
import type { Knex } from 'knex'
import * as XLSXNamespace from 'xlsx'
import type { WorkBook } from 'xlsx'

const XLSX = ((XLSXNamespace as unknown as { default?: typeof XLSXNamespace })
  .default || XLSXNamespace) as typeof XLSXNamespace

// ---------------------------------------------------------------------------
// 通用工具
// ---------------------------------------------------------------------------

const normalizeCell = (value: unknown) => {
  if (value === null || value === undefined) return ''
  return String(value).trim()
}

const normalizeNullableCell = (value: unknown) => {
  const normalized = normalizeCell(value)
  return normalized || null
}

const formatDateParts = (year: number, month: number, day: number) =>
  `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(
    day
  ).padStart(2, '0')}`

const MIN_DATE_YEAR = 1970
const MAX_DATE_YEAR = 2100

export const cleanErrorMessage = (err: unknown): string => {
  if (!err) return '未知错误'
  let raw = err instanceof Error ? err.message : String(err)
  raw = raw.trim()

  // 1. 过滤掉 Knex / pg 拼接在前面的原始 SQL（格式通常为: "SQL - 具体错误"）
  if (raw.includes(' - ')) {
    const parts = raw.split(' - ')
    if (/^(insert\s+into|update|select|delete)\b/i.test(parts[0])) {
      raw = parts.slice(1).join(' - ').trim()
    }
  }

  // 2. 过滤 SQL 语句关键词与 values 片段，防止向前端暴露原生 SQL
  raw = raw.replace(
    /(insert\s+into|update|delete|select)\s+["`\w]+.*?(values|set|from)/gis,
    ''
  )
  raw = raw.replace(/\bvalues\s*\(.*?\)/gis, '')
  raw = raw.trim()

  // 3. 常见数据库与系统错误转为友好业务提示
  if (/value too long for type character varying\((\d+)\)/i.test(raw)) {
    const match = raw.match(/value too long for type character varying\((\d+)\)/i)
    const len = match ? match[1] : ''
    return len ? `字段内容长度超出限制（最大 ${len} 个字符）` : '字段内容长度超出限制'
  }

  if (/value too long for type/i.test(raw)) {
    return '字段内容长度超出限制'
  }

  if (/violates not-null constraint/i.test(raw)) {
    const colMatch = raw.match(/column "([^"]+)" of relation/i)
    return colMatch ? `缺少必填字段内容（${colMatch[1]}）` : '缺少必填字段内容'
  }

  if (/violates unique constraint/i.test(raw)) {
    return '数据已存在重复记录，禁止重复录入'
  }

  if (/violates foreign key constraint/i.test(raw)) {
    return '关联的项目或记录不存在'
  }

  if (/invalid input syntax for type (date|timestamp)/i.test(raw)) {
    return '日期时间格式不正确或超出范围'
  }

  if (/datetime field overflow/i.test(raw)) {
    return '日期数值超出有效范围'
  }

  if (/current transaction is aborted/i.test(raw)) {
    return '事务处理异常，请重试'
  }

  // 去除可能重复的“第 X 行”前缀，外层会统一按行号格式化
  raw = raw.replace(/^第\s*\d+\s*行[:：\s]*/, '')

  return raw || '数据处理失败'
}

const validateAndFormatDate = (
  year: number,
  month: number,
  day: number,
  rowNumber: number,
  fieldName: string
): string => {
  if (year < MIN_DATE_YEAR || year > MAX_DATE_YEAR) {
    throw new Error(
      `第 ${rowNumber} 行${fieldName}年份 ${year} 超出有效范围（${MIN_DATE_YEAR}~${MAX_DATE_YEAR}）`
    )
  }
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    throw new Error(`第 ${rowNumber} 行${fieldName}月日数值不正确`)
  }

  // 校验日历真实性（如润年2月、小月天数）
  const testDate = new Date(year, month - 1, day)
  if (
    testDate.getFullYear() !== year ||
    testDate.getMonth() !== month - 1 ||
    testDate.getDate() !== day
  ) {
    throw new Error(`第 ${rowNumber} 行${fieldName}日期不是合法的日历日期`)
  }

  return formatDateParts(year, month, day)
}

export const parseNullableExcelDate = (
  raw: unknown,
  rowNumber: number,
  fieldName = '日期'
): string | null => {
  if (raw === null || raw === undefined) return null

  // 1. 如果已是 Date 对象
  if (raw instanceof Date) {
    if (Number.isNaN(raw.getTime())) {
      throw new Error(`第 ${rowNumber} 行${fieldName}不是有效日期`)
    }
    return validateAndFormatDate(
      raw.getFullYear(),
      raw.getMonth() + 1,
      raw.getDate(),
      rowNumber,
      fieldName
    )
  }

  // 2. 如果是数字（Excel 标准日期序列号，如 46346）
  if (typeof raw === 'number') {
    if (Number.isNaN(raw)) {
      throw new Error(`第 ${rowNumber} 行${fieldName}不是有效数字`)
    }
    const excelDate = XLSX.SSF.parse_date_code(raw)
    if (!excelDate || !excelDate.y) {
      throw new Error(`第 ${rowNumber} 行${fieldName}格式不正确`)
    }
    return validateAndFormatDate(
      excelDate.y,
      excelDate.m,
      excelDate.d,
      rowNumber,
      fieldName
    )
  }

  // 3. 转为字符串清洗后解析
  const str = String(raw).trim()
  if (!str) return null

  // 3.1 纯数字字符串（4~6位数字，如 "46346" 或带时间小数 "46346.5"）
  if (/^\d{4,6}(\.\d+)?$/.test(str)) {
    const num = Number(str)
    const excelDate = XLSX.SSF.parse_date_code(num)
    if (excelDate && excelDate.y) {
      return validateAndFormatDate(
        excelDate.y,
        excelDate.m,
        excelDate.d,
        rowNumber,
        fieldName
      )
    }
  }

  // 3.2 8位纯数字（如 "20261120"）
  const m8 = str.match(/^(\d{4})(\d{2})(\d{2})$/)
  if (m8) {
    return validateAndFormatDate(
      Number(m8[1]),
      Number(m8[2]),
      Number(m8[3]),
      rowNumber,
      fieldName
    )
  }

  // 3.3 中文年月日格式（如 "2026年11月20日"）
  const mCn = str.match(/^(\d{4})年(\d{1,2})月(\d{1,2})日?/)
  if (mCn) {
    return validateAndFormatDate(
      Number(mCn[1]),
      Number(mCn[2]),
      Number(mCn[3]),
      rowNumber,
      fieldName
    )
  }

  // 3.4 常见分隔符格式：YYYY-MM-DD, YYYY/MM/DD, YYYY.MM.DD（支持后跟时间）
  const mSep = str.match(/^(\d{4})[./-](\d{1,2})[./-](\d{1,2})/)
  if (mSep) {
    return validateAndFormatDate(
      Number(mSep[1]),
      Number(mSep[2]),
      Number(mSep[3]),
      rowNumber,
      fieldName
    )
  }

  // 3.5 回退尝试标准 JS Date 解析（如 ISO 字符串）
  const parsed = new Date(str)
  if (!Number.isNaN(parsed.getTime())) {
    return validateAndFormatDate(
      parsed.getFullYear(),
      parsed.getMonth() + 1,
      parsed.getDate(),
      rowNumber,
      fieldName
    )
  }

  throw new Error(`第 ${rowNumber} 行${fieldName}格式不正确: ${str}`)
}

const validateAndFormatDateTime = (
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  rowNumber: number,
  fieldName: string
): string => {
  const datePart = validateAndFormatDate(year, month, day, rowNumber, fieldName)
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    throw new Error(`第 ${rowNumber} 行${fieldName}时间格式不正确`)
  }
  return `${datePart} ${String(hour).padStart(2, '0')}:${String(minute).padStart(
    2,
    '0'
  )}`
}

export const parseNullableExcelDateTime = (
  raw: unknown,
  rowNumber: number,
  fieldName = '时间'
): string | null => {
  if (raw === null || raw === undefined) return null

  if (raw instanceof Date) {
    if (Number.isNaN(raw.getTime())) {
      throw new Error(`第 ${rowNumber} 行${fieldName}不是有效时间`)
    }
    return validateAndFormatDateTime(
      raw.getFullYear(),
      raw.getMonth() + 1,
      raw.getDate(),
      raw.getHours(),
      raw.getMinutes(),
      rowNumber,
      fieldName
    )
  }

  if (typeof raw === 'number') {
    if (Number.isNaN(raw)) {
      throw new Error(`第 ${rowNumber} 行${fieldName}不是有效数字`)
    }
    const excelDate = XLSX.SSF.parse_date_code(raw)
    if (!excelDate || !excelDate.y) {
      throw new Error(`第 ${rowNumber} 行${fieldName}格式不正确`)
    }
    return validateAndFormatDateTime(
      excelDate.y,
      excelDate.m,
      excelDate.d,
      excelDate.H ?? 0,
      excelDate.M ?? 0,
      rowNumber,
      fieldName
    )
  }

  const str = String(raw).trim()
  if (!str) return null

  // 纯数字 / 小数序列号（如 "46346.375"）
  if (/^\d{4,6}(\.\d+)?$/.test(str)) {
    const excelDate = XLSX.SSF.parse_date_code(Number(str))
    if (excelDate && excelDate.y) {
      return validateAndFormatDateTime(
        excelDate.y,
        excelDate.m,
        excelDate.d,
        excelDate.H ?? 0,
        excelDate.M ?? 0,
        rowNumber,
        fieldName
      )
    }
  }

  // 分隔符带时间：YYYY-MM-DD HH:mm(:ss) 或 YYYY-MM-DDTHH:mm(:ss)
  const mSepDt = str.match(
    /^(\d{4})[./-](\d{1,2})[./-](\d{1,2})(?:[T\s]+(\d{1,2}):(\d{1,2})(?::\d{1,2})?)?$/
  )
  if (mSepDt) {
    return validateAndFormatDateTime(
      Number(mSepDt[1]),
      Number(mSepDt[2]),
      Number(mSepDt[3]),
      mSepDt[4] ? Number(mSepDt[4]) : 0,
      mSepDt[5] ? Number(mSepDt[5]) : 0,
      rowNumber,
      fieldName
    )
  }

  // 中文日期时间（如 "2026年11月20日 09:30"）
  const mCnDt = str.match(
    /^(\d{4})年(\d{1,2})月(\d{1,2})日?(?:\s+(\d{1,2}):(\d{1,2})(?::\d{1,2})?)?$/
  )
  if (mCnDt) {
    return validateAndFormatDateTime(
      Number(mCnDt[1]),
      Number(mCnDt[2]),
      Number(mCnDt[3]),
      mCnDt[4] ? Number(mCnDt[4]) : 0,
      mCnDt[5] ? Number(mCnDt[5]) : 0,
      rowNumber,
      fieldName
    )
  }

  // 回退标准 Date 解析或纯日期解析
  const parsed = new Date(str)
  if (!Number.isNaN(parsed.getTime())) {
    return validateAndFormatDateTime(
      parsed.getFullYear(),
      parsed.getMonth() + 1,
      parsed.getDate(),
      parsed.getHours(),
      parsed.getMinutes(),
      rowNumber,
      fieldName
    )
  }

  const dateOnly = parseNullableExcelDate(raw, rowNumber, fieldName)
  if (dateOnly) return `${dateOnly} 00:00`

  throw new Error(`第 ${rowNumber} 行${fieldName}格式不正确: ${str}`)
}

export const parseExcelDate = (
  raw: unknown,
  rowNumber: number,
  fieldName = '日期'
): string => {
  const result = parseNullableExcelDate(raw, rowNumber, fieldName)
  if (!result) {
    throw new Error(`第 ${rowNumber} 行缺少${fieldName}`)
  }
  return result
}

const findHeaderIndex = (headerRow: string[], keys: string[]) =>
  headerRow.findIndex((cell) => keys.includes(cell))

// ---------------------------------------------------------------------------
// BIM 构造编码 → {modelId, applicationIds} 反查映射
// 参考前端 Viewer 规则：优先直接读取构件编码，否则拼接
// 分类对象代码 + 空间代码 + 分部分项代码 + 序号码
// ---------------------------------------------------------------------------

const getPropertyValue = (raw: any, aliases: string[]): string | null => {
  if (!raw || typeof raw !== 'object') return null

  const clean = (val: string) =>
    val.toLowerCase().replace(/[\s_.:/\\()[\]{}（）-]/g, '')
  const normalizedAliases = aliases.map(clean)

  const entries: Array<{ key: string; path: string; value: any }> = []
  const visited = new Set()

  const flatten = (obj: any, currentPath = '') => {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj) || visited.has(obj))
      return
    visited.add(obj)

    const ignoredKeys = [
      '__closure',
      'displayMesh',
      'displayValue',
      'totalChildrenCount',
      '__importedUrl',
      '__parents',
      'bbox'
    ]

    for (const [key, rawValue] of Object.entries(obj)) {
      if (ignoredKeys.includes(key)) continue

      const newPath = currentPath ? `${currentPath}.${key}` : key

      if (
        rawValue &&
        typeof rawValue === 'object' &&
        !Array.isArray(rawValue) &&
        'name' in rawValue &&
        'value' in rawValue
      ) {
        const param = rawValue as { name?: any; value?: any }
        const parameterName =
          typeof param.name === 'string' && param.name.length ? param.name : key
        entries.push({
          key: parameterName,
          path: newPath,
          value: param.value
        })
        continue
      }

      if (rawValue && typeof rawValue === 'object' && !Array.isArray(rawValue)) {
        flatten(rawValue, newPath)
        continue
      }

      entries.push({
        key,
        path: newPath,
        value: rawValue
      })
    }
  }

  flatten(raw)

  const formatVal = (value: any): string | null => {
    if (value === null || value === undefined || value === '') return null
    if (Array.isArray(value)) return value.length ? value.join(', ') : null
    if (typeof value === 'object') return null
    return String(value)
  }

  const exactMatch = entries.find((entry) => {
    const keyNorm = clean(entry.key)
    const pathNorm = clean(entry.path)
    return normalizedAliases.some((alias) => keyNorm === alias || pathNorm === alias)
  })
  if (exactMatch) return formatVal(exactMatch.value)

  const fuzzyMatch = entries.find((entry) => {
    const keyNorm = clean(entry.key)
    const pathNorm = clean(entry.path)
    return normalizedAliases.some(
      (alias) => keyNorm.includes(alias) || pathNorm.includes(alias)
    )
  })
  if (fuzzyMatch) return formatVal(fuzzyMatch.value)

  return null
}

const isProjectInfoNode = (raw: any): boolean => {
  if (!raw) return false

  const ifcType = raw.ifcType
  if (
    typeof ifcType === 'string' &&
    (ifcType === 'IfcSite' || ifcType === 'IfcBuilding' || ifcType === 'IfcProject')
  ) {
    return true
  }

  const category = raw.category
  if (
    typeof category === 'string' &&
    (category === '项目信息' ||
      category.toLowerCase() === 'project information' ||
      category.toLowerCase() === 'project info')
  ) {
    return true
  }

  const name = raw.name
  if (
    typeof name === 'string' &&
    (name === '项目信息' ||
      name.toLowerCase() === 'project information' ||
      name.toLowerCase() === 'project info')
  ) {
    return true
  }

  const type = raw.type || raw.speckle_type
  if (
    typeof type === 'string' &&
    (type.includes('ProjectInformation') ||
      type.includes('ProjectInfo') ||
      type.includes('项目信息'))
  ) {
    return true
  }

  return false
}

type BimNode = { modelId: string; applicationId: string }

const buildComponentCodeToBimNodesMap = async (
  projectDb: any,
  projectId: string
): Promise<Map<string, BimNode[]>> => {
  const codeMap = new Map<string, BimNode[]>()
  try {
    // 1. 项目下的所有模型版本 (commits)
    const commits = await projectDb('commits')
      .join('stream_commits', 'commits.id', 'stream_commits.commitId')
      .where('stream_commits.streamId', projectId)
      .select('commits.id as commitId', 'commits.referencedObject')

    if (!commits.length) return codeMap

    const commitIds = commits.map((c: any) => c.commitId)
    const branchCommits = await projectDb('branch_commits')
      .whereIn('commitId', commitIds)
      .select('branchId', 'commitId')
    const commitToBranchMap = new Map<string, string>()
    for (const bc of branchCommits) {
      commitToBranchMap.set(bc.commitId, bc.branchId)
    }

    const commitIdMap = new Map<string, string>() // referencedObject -> commitId
    for (const c of commits) {
      commitIdMap.set(c.referencedObject, c.commitId)
    }

    // 2. 根部对象的 __closure 建立 objectId -> commitIds 归属（决定 modelId）
    const rootObjectIds = commits.map((c: any) => c.referencedObject)
    const rootObjects = await projectDb('objects')
      .whereIn('id', rootObjectIds)
      .select('id', 'data')

    const objectToModelsMap = new Map<string, Set<string>>()
    for (const rootObj of rootObjects) {
      const commitId = commitIdMap.get(rootObj.id)
      if (!commitId) continue

      const data =
        typeof rootObj.data === 'string' ? JSON.parse(rootObj.data) : rootObj.data
      const closure = data?.__closure || {}
      for (const childId of Object.keys(closure)) {
        if (!objectToModelsMap.has(childId)) {
          objectToModelsMap.set(childId, new Set())
        }
        objectToModelsMap.get(childId)!.add(commitId)
      }

      if (!objectToModelsMap.has(rootObj.id)) {
        objectToModelsMap.set(rootObj.id, new Set())
      }
      objectToModelsMap.get(rootObj.id)!.add(commitId)
    }

    // 3. 拉取项目所有构件对象
    const objects = await projectDb('objects')
      .where('streamId', projectId)
      .select('id', 'data')

    // 每个模型缺省空间代码（模型信息节点）
    const defaultSpaceCode = new Map<string, string>()
    for (const obj of objects) {
      const data = typeof obj.data === 'string' ? JSON.parse(obj.data) : obj.data
      if (!isProjectInfoNode(data)) continue
      const sc = getPropertyValue(data, ['空间代码', 'spacecode'])
      if (sc) {
        const belongsToCommits = objectToModelsMap.get(obj.id)
        if (belongsToCommits) {
          for (const cid of belongsToCommits) {
            defaultSpaceCode.set(cid, sc)
          }
        }
      }
    }

    // 4. 计算每个构件的构造编码并建立反查映射
    for (const obj of objects) {
      const data = typeof obj.data === 'string' ? JSON.parse(obj.data) : obj.data
      if (isProjectInfoNode(data)) continue

      const directCode = getPropertyValue(data, [
        '构件编码',
        'componentcode',
        'bimcode'
      ])
      const classCode =
        getPropertyValue(data, ['分类对象代码', 'classificationobjectcode']) || ''
      const sectionCode =
        getPropertyValue(data, ['分部分项代码', 'sectionitemcode']) || ''
      const serialNum = getPropertyValue(data, ['序号码', '序号', 'serialnumber']) || ''
      const spaceCode = getPropertyValue(data, ['空间代码', 'spacecode']) || ''

      const belongsToCommits = objectToModelsMap.get(obj.id)
      if (!belongsToCommits || !belongsToCommits.size) continue

      const applicationId =
        data.applicationId ||
        data.properties?.Attributes?.GlobalId ||
        data.GlobalId ||
        obj.id

      for (const cid of belongsToCommits) {
        const effectiveSpaceCode = spaceCode || defaultSpaceCode.get(cid) || ''
        const fullCode =
          directCode ||
          (classCode && (serialNum || sectionCode)
            ? `${classCode}${effectiveSpaceCode}${sectionCode}${serialNum}`
            : '')

        // BIM 关联以「序号码」为准（与前端 Viewer bimId 规则一致），
        // 同时保留完整构件编码作为兼容键，兼容历史数据与手动填写的构件编码。
        const keys = new Set<string>()
        if (serialNum.trim()) keys.add(serialNum.trim())
        if (fullCode) keys.add(fullCode)
        if (!keys.size) continue

        for (const key of keys) {
          if (!codeMap.has(key)) codeMap.set(key, [])
          codeMap.get(key)!.push({
            modelId: commitToBranchMap.get(cid) || cid,
            applicationId
          })
        }
      }
    }
  } catch (err) {
    // 容错日志，不影响导入主流程
    console.error('Failed to build component code BIM map in backend:', err)
  }

  return codeMap
}

// ---------------------------------------------------------------------------
// 导入行解析
// ---------------------------------------------------------------------------

type ImportActualRecordRow = {
  rowNumber: number
  id: string | null
  taskName: string
  reportDate: string
  planStartDate: string | null
  planEndDate: string | null
  actualStartDate: string | null
  actualEndDate: string | null
  progressPercent: number | null
  componentCode: string | null
  componentType: string | null
  hasComponentTypeColumn: boolean
  hasProcedureColumns: boolean
  procedures: ProgressV2ActualProcedure[]
  reporter: string | null
  remark: string | null
}

export type ParseImportRowsResult = {
  rows: ImportActualRecordRow[]
  parseErrors: Array<{ rowNumber: number; error: string }>
}

export const parseImportRows = (workbook: WorkBook): ParseImportRowsResult => {
  const firstSheetName = workbook.SheetNames[0]
  if (!firstSheetName) throw new Error('Excel 中未找到工作表')

  const sheet = workbook.Sheets[firstSheetName]
  const matrix = XLSX.utils.sheet_to_json<Array<string | number | null>>(sheet, {
    header: 1,
    defval: ''
  })

  if (matrix.length < 2) throw new Error('Excel 中没有可导入的数据')

  const headerRow = matrix[0].map((cell: string | number | null) => normalizeCell(cell))
  const idIndex = findHeaderIndex(headerRow, ['数据id', '数据ID', 'id', 'ID'])
  const taskNameIndex = findHeaderIndex(headerRow, ['任务名称', '施工任务名称', '任务'])
  const componentCodeIndex = findHeaderIndex(headerRow, [
    '序号码',
    '序号',
    '构件编码',
    '构件编号'
  ])
  const componentTypeIndex = findHeaderIndex(headerRow, ['构件类型'])
  const reportDateIndex = findHeaderIndex(headerRow, ['填报日期', '日期'])
  const planStartIndex = findHeaderIndex(headerRow, ['计划开始时间', '计划开始日期'])
  const planEndIndex = findHeaderIndex(headerRow, ['计划结束时间', '计划结束日期'])
  const actualStartIndex = findHeaderIndex(headerRow, ['实际开始时间', '实际开始日期'])
  const actualEndIndex = findHeaderIndex(headerRow, ['实际结束时间', '实际结束日期'])
  const progressPercentIndex = findHeaderIndex(headerRow, [
    '进度百分比',
    '完成百分比',
    '进度'
  ])
  const procNameIndex = findHeaderIndex(headerRow, ['工序名称', '工序'])
  const procStartIndex = findHeaderIndex(headerRow, [
    '工序实际开始时间',
    '工序开始时间'
  ])
  const procEndIndex = findHeaderIndex(headerRow, [
    '工序实际结束时间',
    '工序实际完成时间',
    '工序结束时间',
    '工序完成时间'
  ])
  const procRemarkIndex = findHeaderIndex(headerRow, ['工序备注'])
  const reporterIndex = findHeaderIndex(headerRow, ['填报人', '上传人', '记录人'])
  const remarkIndex = findHeaderIndex(headerRow, ['备注', '备注说明'])

  if (taskNameIndex < 0) throw new Error('模板缺少必要列：任务名称')
  if (reportDateIndex < 0) throw new Error('模板缺少必要列：填报日期')

  const hasComponentTypeColumn = componentTypeIndex >= 0
  const hasProcedureColumns =
    procNameIndex >= 0 ||
    procStartIndex >= 0 ||
    procEndIndex >= 0 ||
    procRemarkIndex >= 0

  const rows: ImportActualRecordRow[] = []
  const parseErrors: Array<{ rowNumber: number; error: string }> = []
  const byIdIndex = new Map<string, number>()
  const byNaturalKeyIndex = new Map<string, number>()

  matrix.slice(1).forEach((row: Array<string | number | null>, index: number) => {
    const rowNumber = index + 2
    const readCell = (cellIndex: number) => {
      if (cellIndex < 0) return ''
      return row[cellIndex] ?? ''
    }

    const rowValues = row.map((cell: string | number | null) => normalizeCell(cell))
    if (!rowValues.some(Boolean)) return

    try {
      const idRaw = normalizeCell(readCell(idIndex))
      const rawTaskName = normalizeCell(readCell(taskNameIndex))
      const rawReportDateCell = readCell(reportDateIndex)
      const rawReportDateStr = normalizeCell(rawReportDateCell)
      const rawComponentCode = normalizeNullableCell(readCell(componentCodeIndex))
      const rawComponentType = normalizeNullableCell(readCell(componentTypeIndex))

      const procName = normalizeCell(readCell(procNameIndex))
      const procStartDate = parseNullableExcelDateTime(
        readCell(procStartIndex),
        rowNumber,
        '工序实际开始时间'
      )
      const procEndDate = parseNullableExcelDateTime(
        readCell(procEndIndex),
        rowNumber,
        '工序实际结束时间'
      )
      const procRemark = normalizeNullableCell(readCell(procRemarkIndex))

      const hasProcContent = Boolean(
        procName || procStartDate || procEndDate || procRemark
      )
      if (hasProcContent && !procName) {
        throw new Error(`第 ${rowNumber} 行填写了工序明细但缺少工序名称`)
      }

      const procItem: ProgressV2ActualProcedure | null = hasProcContent
        ? {
            id: cryptoRandomString({ length: 10 }),
            procedureName: procName,
            actualStartDate: procStartDate,
            actualEndDate: procEndDate,
            remark: procRemark
          }
        : null

      // 场景 A：续行（主字段均留空，仅填了工序列）自动挂载到上一条记录
      if (
        !idRaw &&
        !rawTaskName &&
        !rawReportDateStr &&
        !rawComponentCode &&
        hasProcContent
      ) {
        const prevRow = rows[rows.length - 1]
        if (!prevRow) {
          throw new Error(`第 ${rowNumber} 行缺少任务名称与填报日期`)
        }
        if (procItem) prevRow.procedures.push(procItem)
        if (!prevRow.componentType && rawComponentType) {
          prevRow.componentType = rawComponentType
        }
        return
      }

      const reportDate = parseExcelDate(rawReportDateCell, rowNumber, '填报日期')
      const planStartDate = parseNullableExcelDate(
        readCell(planStartIndex),
        rowNumber,
        '计划开始时间'
      )
      const planEndDate = parseNullableExcelDate(
        readCell(planEndIndex),
        rowNumber,
        '计划结束时间'
      )
      const actualStartDate = parseNullableExcelDate(
        readCell(actualStartIndex),
        rowNumber,
        '实际开始时间'
      )
      const actualEndDate = parseNullableExcelDate(
        readCell(actualEndIndex),
        rowNumber,
        '实际结束时间'
      )

      const progressRaw = normalizeCell(readCell(progressPercentIndex))
      let progressPercent: number | null = null
      if (progressRaw) {
        const parsed = Number.parseFloat(progressRaw)
        if (Number.isNaN(parsed)) {
          throw new Error(`第 ${rowNumber} 行进度百分比不是有效数字`)
        }
        progressPercent = Math.min(Math.max(Math.round(parsed), 0), 100)
      }

      const taskName = rawTaskName || `进度导入-${reportDate}`

      // 场景 B：相同非空数据 ID 合并为同一条记录的多道工序
      if (idRaw && byIdIndex.has(idRaw)) {
        const existingRow = rows[byIdIndex.get(idRaw)!]
        if (procItem) existingRow.procedures.push(procItem)
        if (!existingRow.componentType && rawComponentType) {
          existingRow.componentType = rawComponentType
        }
        return
      }

      // 场景 C：无数据 ID 时，同 任务名称 + 序号码 + 填报日期 且带工序内容时合并
      const naturalKey = `${taskName}\u0000${rawComponentCode || ''}\u0000${reportDate}`
      if (!idRaw && hasProcContent && byNaturalKeyIndex.has(naturalKey)) {
        const existingRow = rows[byNaturalKeyIndex.get(naturalKey)!]
        if (procItem) existingRow.procedures.push(procItem)
        if (!existingRow.componentType && rawComponentType) {
          existingRow.componentType = rawComponentType
        }
        return
      }

      const nextIndex = rows.length
      rows.push({
        rowNumber,
        id: idRaw || null,
        taskName,
        reportDate,
        planStartDate,
        planEndDate,
        actualStartDate,
        actualEndDate,
        progressPercent,
        componentCode: rawComponentCode,
        componentType: rawComponentType,
        hasComponentTypeColumn,
        hasProcedureColumns,
        procedures: procItem ? [procItem] : [],
        reporter: normalizeNullableCell(readCell(reporterIndex)),
        remark: normalizeNullableCell(readCell(remarkIndex))
      })

      if (idRaw) {
        byIdIndex.set(idRaw, nextIndex)
      } else {
        byNaturalKeyIndex.set(naturalKey, nextIndex)
      }
    } catch (err) {
      parseErrors.push({
        rowNumber,
        error: cleanErrorMessage(err)
      })
    }
  })

  if (!rows.length && !parseErrors.length) {
    throw new Error('Excel 中没有可导入的数据')
  }

  return { rows, parseErrors }
}

// ---------------------------------------------------------------------------
// 导入主入口
// ---------------------------------------------------------------------------

export type ProgressV2ActualRecordImportResult = {
  totalCount: number
  createdCount: number
  updatedCount: number
  failedRows: Array<{ rowNumber: number; error: string }>
}

const resolveBimFromCodes = (
  codes: string[],
  bimMap: Map<string, BimNode[]>
): Array<{ modelId: string; applicationIds: string[]; componentCodes: string[] }> => {
  const byModel = new Map<
    string,
    { modelId: string; applicationIds: string[]; codes: string[] }
  >()
  for (const code of codes) {
    const nodes = bimMap.get(code) || []
    if (!nodes.length) continue
    for (const node of nodes) {
      if (!byModel.has(node.modelId)) {
        byModel.set(node.modelId, {
          modelId: node.modelId,
          applicationIds: [],
          codes: []
        })
      }
      const entry = byModel.get(node.modelId)!
      entry.applicationIds.push(node.applicationId)
      entry.codes.push(code)
    }
  }
  return Array.from(byModel.values()).map((e) => ({
    modelId: e.modelId,
    applicationIds: Array.from(new Set(e.applicationIds)),
    componentCodes: Array.from(new Set(e.codes))
  }))
}

export const importProgressV2ActualRecordsFromBuffer = async (params: {
  db: Knex
  projectId: string
  buffer: Buffer
  actorId: string
}): Promise<ProgressV2ActualRecordImportResult> => {
  const workbook = XLSX.read(params.buffer, { type: 'buffer', cellDates: false })
  const { rows, parseErrors } = parseImportRows(workbook)

  const result: ProgressV2ActualRecordImportResult = {
    totalCount: rows.length + parseErrors.length,
    createdCount: 0,
    updatedCount: 0,
    failedRows: [...parseErrors]
  }

  if (!rows.length) {
    return result
  }

  const bimMap = await buildComponentCodeToBimNodesMap(params.db, params.projectId)

  await params.db.transaction(async (trx) => {
    // 查询当前工程中所有已有实际进度记录，收集已占用的构件编码与 BIM ID
    const existingDbRecords = await trx('project_progress_v2_actual_records')
      .where('projectId', params.projectId)
      .select('id', 'componentCode', 'BIM')

    const occupiedCodes = new Map<string, string>() // code -> recordId
    const occupiedAppIds = new Map<string, string>() // appId -> recordId

    for (const rec of existingDbRecords) {
      const { codes, applicationIds } = extractActualRecordComponentIdentifiers(
        rec.componentCode,
        rec.BIM
      )
      for (const c of codes) occupiedCodes.set(c, rec.id)
      for (const appId of applicationIds) occupiedAppIds.set(appId, rec.id)
    }

    for (const row of rows) {
      try {
        const { codes, value: componentCodeValue } = parseProgressV2ComponentCodes(
          row.componentCode,
          row.rowNumber
        )
        const BIM = codes.length ? resolveBimFromCodes(codes, bimMap) : null
        const rowIdent = extractActualRecordComponentIdentifiers(row.componentCode, BIM)

        let savedRecordId = ''
        let isUpdate = false

        // 单行入库采用 Savepoint (subTrx)，单行失败不会污染整个外层事务
        await trx.transaction(async (subTrx) => {
          const createRecord = createProgressV2ActualRecordFactory({ db: subTrx })
          const updateRecord = updateProgressV2ActualRecordFactory({ db: subTrx })
          const getRecord = getProgressV2ActualRecordByIdFactory({ db: subTrx })

          // 已有 id 则尝试更新，否则新增
          const existing =
            row.id && (await getRecord({ id: row.id, projectId: params.projectId }))
          const targetRecordId = existing ? existing.id : null

          // 构件重复校验拦截
          const duplicateList: string[] = []
          for (const c of rowIdent.codes) {
            const ownerId = occupiedCodes.get(c)
            if (ownerId && ownerId !== targetRecordId) {
              duplicateList.push(c)
            }
          }
          for (const appId of rowIdent.applicationIds) {
            const ownerId = occupiedAppIds.get(appId)
            if (ownerId && ownerId !== targetRecordId) {
              duplicateList.push(appId)
            }
          }

          if (duplicateList.length > 0) {
            const uniqueDups = Array.from(new Set(duplicateList))
            throw new Error(
              `包含已关联构件 [${uniqueDups.slice(0, 5).join(', ')}${
                uniqueDups.length > 5 ? '等' : ''
              }]，与工程已有进度重复，不予导入`
            )
          }

          const planStartDate = row.planStartDate ? new Date(row.planStartDate) : null
          const planEndDate = row.planEndDate ? new Date(row.planEndDate) : null
          const actualStartDate = row.actualStartDate
            ? new Date(row.actualStartDate)
            : null
          const actualEndDate = row.actualEndDate ? new Date(row.actualEndDate) : null

          if (existing) {
            await updateRecord({
              id: existing.id,
              projectId: params.projectId,
              taskName: row.taskName,
              reportDate: row.reportDate,
              planStartDate,
              planEndDate,
              actualStartDate,
              actualEndDate,
              progressPercent: row.progressPercent ?? undefined,
              componentCode: componentCodeValue,
              componentType: row.hasComponentTypeColumn ? row.componentType : undefined,
              procedures: row.hasProcedureColumns ? row.procedures : undefined,
              reporter: row.reporter,
              remark: row.remark,
              BIM,
              updater: params.actorId
            })
            savedRecordId = existing.id
            isUpdate = true
          } else {
            const created = await createRecord({
              projectId: params.projectId,
              taskName: row.taskName,
              reportDate: row.reportDate,
              planStartDate,
              planEndDate,
              actualStartDate,
              actualEndDate,
              progressPercent: row.progressPercent ?? 0,
              componentCode: componentCodeValue,
              componentType: row.componentType,
              procedures: row.procedures,
              reporter: row.reporter,
              remark: row.remark,
              BIM,
              creator: params.actorId,
              updater: params.actorId
            })
            savedRecordId = created.id
            isUpdate = false
          }
        })

        // 仅在子事务成功保存并释放 Savepoint 后，才累加成功计数并记录构件占用
        if (isUpdate) {
          result.updatedCount += 1
        } else {
          result.createdCount += 1
        }
        for (const c of rowIdent.codes) occupiedCodes.set(c, savedRecordId)
        for (const appId of rowIdent.applicationIds)
          occupiedAppIds.set(appId, savedRecordId)
      } catch (err) {
        result.failedRows.push({
          rowNumber: row.rowNumber,
          error: cleanErrorMessage(err)
        })
      }
    }
  })

  return result
}

// ---------------------------------------------------------------------------
// 导出
// ---------------------------------------------------------------------------

// 从记录的 BIM JSON 中提取关联构件的序号码（BIM 关联以序号码为标识）
const serializeBimCodes = (bim: unknown): string => {
  if (!bim) return ''
  let groups: Array<{ componentCodes?: string[] }> = []
  try {
    groups = Array.isArray(bim)
      ? (bim as Array<{ componentCodes?: string[] }>)
      : typeof bim === 'string'
      ? (JSON.parse(bim) as Array<{ componentCodes?: string[] }>)
      : []
  } catch {
    groups = []
  }
  const codes = groups
    .flatMap((g) => g.componentCodes || [])
    .map((c) => (c || '').trim())
    .filter(Boolean)
  // 连续序号码压缩回 `CB1-10~CB1-20` 写法，导出再导入时保持与台账一致的紧凑形式
  return compressComponentCodeRanges(Array.from(new Set(codes)))
}

export const buildProgressV2ActualRecordsExportBuffer = async (
  records: Array<Record<string, unknown>>
): Promise<Buffer> => {
  const headers = [
    '数据ID',
    '任务名称',
    '序号码',
    '构件类型',
    '填报日期',
    '计划开始时间',
    '计划结束时间',
    '实际开始时间',
    '实际结束时间',
    '工序名称',
    '工序实际开始时间',
    '工序实际结束时间',
    '工序备注',
    '填报人',
    '备注'
  ]

  const formatDate = (value: unknown) => {
    if (!value) return ''
    const d = value instanceof Date ? value : new Date(value as string)
    if (Number.isNaN(d.getTime())) return ''
    return formatDateParts(d.getFullYear(), d.getMonth() + 1, d.getDate())
  }

  const rows: string[][] = []
  for (const r of records) {
    const basePrefix = [
      (r.id as string) || '',
      (r.taskName as string) || '',
      serializeBimCodes(r.BIM) || (r.componentCode as string) || '',
      (r.componentType as string) || '',
      (r.reportDate as string) || '',
      formatDate(r.planStartDate),
      formatDate(r.planEndDate),
      formatDate(r.actualStartDate),
      formatDate(r.actualEndDate)
    ]
    const baseSuffix = [(r.reporter as string) || '', (r.remark as string) || '']
    const procedures = normalizeActualProcedures(r.procedures)

    if (!procedures.length) {
      rows.push([...basePrefix, '', '', '', '', ...baseSuffix])
    } else {
      for (const proc of procedures) {
        rows.push([
          ...basePrefix,
          proc.procedureName || '',
          proc.actualStartDate || '',
          proc.actualEndDate || '',
          proc.remark || '',
          ...baseSuffix
        ])
      }
    }
  }

  const worksheet = XLSX.utils.aoa_to_sheet([headers, ...rows])
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, worksheet, '进度填报')

  return XLSX.write(workbook, { bookType: 'xlsx', type: 'buffer' }) as Buffer
}
