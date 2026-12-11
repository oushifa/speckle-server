import type {
  DataConsistencyIssueRow,
  SpatialRelationIssueRow
} from '@/modules/model-validation/services/types'

const UTF8_BOM = '\uFEFF'

const DATA_CONSISTENCY_HEADERS = [
  '序号',
  '校验子项',
  '判定级别',
  '问题类型',
  '专业领域',
  '系统',
  '楼层',
  '类别',
  '族/类型',
  'ElementId',
  'UniqueId',
  '关联字段/对象名',
  '当前值',
  '问题描述',
  '定位路径'
] as const

const SPATIAL_RELATION_HEADERS = [
  '序号',
  '校验子项',
  '判定级别',
  '问题类型',
  '专业领域',
  '系统',
  '楼层',
  '类别',
  '族/类型',
  'ElementId/ID组',
  'UniqueId',
  '坐标X',
  '坐标Y',
  '坐标Z',
  '异常量化值',
  '问题描述',
  '定位路径'
] as const

const escapeCsvCell = (value: string | number | null | undefined): string => {
  const s = value === null || value === undefined ? '' : String(value)
  if (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return `"${s.replace(/"/g, '""')}"`
  }
  return s
}

export const buildDataConsistencyCsv = (rows: DataConsistencyIssueRow[]): Buffer => {
  const lines: string[] = [DATA_CONSISTENCY_HEADERS.join(',')]
  for (const row of rows) {
    lines.push(
      [
        row.index,
        row.subCheck,
        row.severity,
        row.issueType,
        row.discipline,
        row.system,
        row.level,
        row.category,
        row.familyType,
        row.elementId,
        row.uniqueId,
        row.fieldName,
        row.currentValue,
        row.description,
        row.locationPath
      ]
        .map(escapeCsvCell)
        .join(',')
    )
  }
  return Buffer.from(UTF8_BOM + lines.join('\r\n') + '\r\n', 'utf8')
}

export const buildSpatialRelationCsv = (rows: SpatialRelationIssueRow[]): Buffer => {
  const lines: string[] = [SPATIAL_RELATION_HEADERS.join(',')]
  for (const row of rows) {
    lines.push(
      [
        row.index,
        row.subCheck,
        row.severity,
        row.issueType,
        row.discipline,
        row.system,
        row.level,
        row.category,
        row.familyType,
        row.elementIdGroup,
        row.uniqueId,
        row.x,
        row.y,
        row.z,
        row.quantifiedValue,
        row.description,
        row.locationPath
      ]
        .map(escapeCsvCell)
        .join(',')
    )
  }
  return Buffer.from(UTF8_BOM + lines.join('\r\n') + '\r\n', 'utf8')
}
