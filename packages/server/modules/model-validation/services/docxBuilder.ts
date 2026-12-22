import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DISCIPLINE_KEYS,
  type ValidationSummary
} from '@/modules/model-validation/services/types'
import {
  readZipEntries,
  writeZipEntries,
  type ZipEntry
} from '@/modules/model-validation/services/zipUtil'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const DEFAULT_TEMPLATE_PATH = path.resolve(
  __dirname,
  '../assets/模型导入基础校验报告_模板.docx'
)

const escapeXml = (text: string): string =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')

/**
 * Replace the text inside a single <w:tc>...</w:tc> cell while preserving its
 * <w:tcPr>, <w:pPr>, and first <w:rPr> formatting.
 */
const replaceCellText = (
  cellXml: string,
  newText: string,
  options?: { faultHighlight?: boolean; statusColor?: 'pass' | 'error' | 'warn' | 'info' }
): string => {
  let updated = cellXml

  // Apply optional fault cell shading (soft amber fill FEF3C7)
  if (options?.faultHighlight) {
    if (/<w:shd\b[^>]*\/>/.test(updated)) {
      updated = updated.replace(
        /<w:shd\b[^>]*\/>/,
        '<w:shd w:val="clear" w:color="auto" w:fill="FEF3C7"/>'
      )
    } else if (/<\/w:tcPr>/.test(updated)) {
      updated = updated.replace(
        '</w:tcPr>',
        '<w:shd w:val="clear" w:color="auto" w:fill="FEF3C7"/></w:tcPr>'
      )
    }
  }

  // Extract first paragraph's <w:pPr> and first run's <w:rPr>
  const pPrMatch = updated.match(/<w:pPr>[\s\S]*?<\/w:pPr>/)
  const rPrMatch = updated.match(/<w:rPr>[\s\S]*?<\/w:rPr>/)
  const pPr = pPrMatch ? pPrMatch[0] : ''
  let rPr = rPrMatch ? rPrMatch[0] : ''

  const colorHex = options?.faultHighlight
    ? '92400E'
    : options?.statusColor === 'info'
    ? '175CD3'
    : options?.statusColor === 'error'
    ? 'B54708'
    : options?.statusColor === 'warn'
    ? 'B54708'
    : options?.statusColor === 'pass'
    ? '067647'
    : null

  if (colorHex) {
    if (rPr) {
      if (/<w:color\b[^>]*\/>/.test(rPr)) {
        rPr = rPr.replace(/<w:color\b[^>]*\/>/, `<w:color w:val="${colorHex}"/>`)
      } else {
        rPr = rPr.replace('</w:rPr>', `<w:color w:val="${colorHex}"/></w:rPr>`)
      }
      if (options?.faultHighlight && !/<w:b\b/.test(rPr)) {
        rPr = rPr.replace('</w:rPr>', '<w:b/></w:rPr>')
      }
    } else {
      rPr = `<w:rPr>${
        options?.faultHighlight ? '<w:b/>' : ''
      }<w:color w:val="${colorHex}"/></w:rPr>`
    }
  }

  const tcPrMatch = updated.match(/<w:tcPr>[\s\S]*?<\/w:tcPr>/)
  const tcPr = tcPrMatch ? tcPrMatch[0] : ''

  const escaped = escapeXml(newText)
  const newParagraph = `<w:p>${pPr}<w:r>${rPr}<w:t xml:space="preserve">${escaped}</w:t></w:r></w:p>`
  return `<w:tc>${tcPr}${newParagraph}</w:tc>`
}

const getRowCells = (
  rowXml: string
): Array<{ match: string; start: number; end: number }> => {
  const regex = /<w:tc\b[\s\S]*?<\/w:tc>/g
  const cells: Array<{ match: string; start: number; end: number }> = []
  let m: RegExpExecArray | null
  while ((m = regex.exec(rowXml)) !== null) {
    cells.push({ match: m[0], start: m.index, end: m.index + m[0].length })
  }
  return cells
}

const updateRowCells = (
  rowXml: string,
  updates: Record<
    number,
    | string
    | {
        text: string
        faultHighlight?: boolean
        statusColor?: 'pass' | 'error' | 'warn' | 'info'
      }
  >
): string => {
  const cells = getRowCells(rowXml)
  let out = ''
  let cursor = 0
  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i]
    out += rowXml.slice(cursor, cell.start)
    const spec = updates[i]
    if (spec !== undefined) {
      if (typeof spec === 'string') {
        out += replaceCellText(cell.match, spec)
      } else {
        out += replaceCellText(cell.match, spec.text, {
          faultHighlight: spec.faultHighlight,
          statusColor: spec.statusColor
        })
      }
    } else {
      out += cell.match
    }
    cursor = cell.end
  }
  out += rowXml.slice(cursor)
  return out
}

const getTableRows = (
  tableXml: string
): Array<{ match: string; start: number; end: number }> => {
  const regex = /<w:tr\b[\s\S]*?<\/w:tr>/g
  const rows: Array<{ match: string; start: number; end: number }> = []
  let m: RegExpExecArray | null
  while ((m = regex.exec(tableXml)) !== null) {
    rows.push({ match: m[0], start: m.index, end: m.index + m[0].length })
  }
  return rows
}

const updateTableRows = (
  tableXml: string,
  rowUpdater: (rows: string[]) => string[]
): string => {
  const rows = getTableRows(tableXml)
  if (rows.length === 0) return tableXml
  const prefix = tableXml.slice(0, rows[0].start)
  const suffix = tableXml.slice(rows[rows.length - 1].end)
  const updatedRows = rowUpdater(rows.map((r) => r.match))
  return prefix + updatedRows.join('') + suffix
}

const statusToColor = (
  status: string
): 'pass' | 'error' | 'warn' | 'info' | undefined => {
  if (status === '通过') return 'pass'
  if (status.includes('混入')) return 'info'
  if (
    status.includes('有差异') ||
    status.includes('有问题') ||
    status.includes('有提示') ||
    status.includes('待核查') ||
    status.includes('未提供')
  ) {
    return 'warn'
  }
  return undefined
}

const fillDocumentXml = (docXml: string, summary: ValidationSummary): string => {
  let xml = docXml

  // 1. Fill cover placeholders
  const nowMatch = summary.metadata.validationTimeDisplay.match(
    /^(\d{4})-(\d{2})-(\d{2})/
  )
  const dateDisplay = nowMatch
    ? `${nowMatch[1]} 年 ${nowMatch[2]} 月 ${nowMatch[3]} 日`
    : (() => {
        const d = new Date()
        const pad = (n: number) => String(n).padStart(2, '0')
        return `${d.getFullYear()} 年 ${pad(d.getMonth() + 1)} 月 ${pad(
          d.getDate()
        )} 日`
      })()

  xml = xml.replace(
    '报告编号 ________________ · 标准报告模板',
    escapeXml(`报告编号 ${summary.metadata.reportNo} · 正式校验报告`)
  )
  xml = xml.replace(
    '________________________________________________',
    escapeXml(summary.metadata.modelName)
  )
  xml = xml.replace('____ 年 __ 月 __ 日', escapeXml(dateDisplay))

  // 2. Locate all top-level tables (template has 10 non-nested tables: 0..9)
  const tableRegex = /<w:tbl\b[\s\S]*?<\/w:tbl>/g
  const tables: Array<{ match: string; start: number; end: number }> = []
  let m: RegExpExecArray | null
  while ((m = tableRegex.exec(xml)) !== null) {
    tables.push({ match: m[0], start: m.index, end: m.index + m[0].length })
  }

  if (tables.length < 9) {
    throw new Error(
      `Unexpected template table count: expected >= 9, got ${tables.length}`
    )
  }

  const transformedTables = tables.map((t) => t.match)

  // Table 1: 1.1 模型与校验环境信息
  transformedTables[1] = updateTableRows(transformedTables[1], (rows) => {
    const out = [...rows]
    if (out[1]) {
      out[1] = updateRowCells(out[1], {
        1: summary.metadata.modelName,
        3: summary.metadata.fileFormatDisplay
      })
    }
    if (out[2]) {
      out[2] = updateRowCells(out[2], {
        1: summary.metadata.uploadTimeDisplay,
        3: summary.metadata.validationTimeDisplay
      })
    }
    if (out[3]) {
      out[3] = updateRowCells(out[3], {
        1: summary.metadata.conversionTaskIdDisplay,
        3: summary.metadata.durationDisplay
      })
    }
    if (out[4]) {
      out[4] = updateRowCells(out[4], {
        1: summary.metadata.declaredDisciplineDisplay,
        3: `${summary.metadata.totalElements}（已过滤非实体辅助图元 ${summary.metadata.excludedAuxiliaryCount} 个）`
      })
    }
    if (out[5]) {
      out[5] = updateRowCells(out[5], {
        1: summary.metadata.domainSystemLevelDisplay,
        3: summary.metadata.connectorModeDisplay
      })
    }
    if (out[6]) {
      out[6] = updateRowCells(out[6], {
        1: summary.metadata.platformInfoDisplay,
        3: summary.metadata.ruleTypeDisplay
      })
    }
    return out
  })

  // Table 2: 1.2 校验项通过总览表
  transformedTables[2] = updateTableRows(transformedTables[2], (rows) => {
    const out = [...rows]
    summary.overview.rows.forEach((ov, idx) => {
      const rowIdx = idx + 1
      if (!out[rowIdx]) return
      out[rowIdx] = updateRowCells(out[rowIdx], {
        0: String(idx + 1),
        4: ov.checkedCount,
        5: ov.issueCount,
        6: { text: ov.status, statusColor: statusToColor(ov.status) }
      })
    })
    if (out[9]) {
      out[9] = updateRowCells(out[9], {
        4: summary.overview.totalCheckedDisplay,
        5: String(summary.overview.totalIssues),
        6: {
          text: summary.overview.summaryStatusDisplay,
          statusColor: summary.overview.pendingCount === 0 ? 'pass' : 'warn'
        }
      })
    }
    return out
  })

  // Table 3: 1.3 导入前（源文件解析）与转换后（平台入库）数量对账
  transformedTables[3] = updateTableRows(transformedTables[3], (rows) => {
    const out = [...rows]
    summary.reconciliation.rows.forEach((r, idx) => {
      const rowIdx = idx + 1
      if (!out[rowIdx]) return
      out[rowIdx] = updateRowCells(out[rowIdx], {
        2: r.sourceCount !== null ? String(r.sourceCount) : '未提供',
        3: String(r.platformCount),
        4: r.diff !== null ? String(r.diff) : '—',
        5: r.diffRate,
        6: { text: r.result, statusColor: statusToColor(r.result) }
      })
    })
    if (out[7]) {
      out[7] = updateRowCells(out[7], {
        2:
          summary.reconciliation.totalSourceCount !== null
            ? String(summary.reconciliation.totalSourceCount)
            : '未提供',
        3: String(summary.reconciliation.totalPlatformCount),
        4:
          summary.reconciliation.totalDiff !== null
            ? String(summary.reconciliation.totalDiff)
            : '—',
        5: summary.reconciliation.totalDiffRate,
        6: {
          text: summary.reconciliation.totalResult,
          statusColor: statusToColor(summary.reconciliation.totalResult)
        }
      })
    }
    return out
  })

  // Table 4: 2.1 属性、系统与技术命名综合汇总
  const table4Keys = [
    '2.1.id',
    '2.1.level',
    '2.1.categoryFamilyType',
    '2.1.material',
    '2.1.dimension',
    '2.2.missingSystem',
    '2.2.emptySystem',
    '2.2.classConflict',
    '2.4.empty',
    '2.4.illegal',
    '2.4.tooLong',
    '2.4.warning'
  ]
  transformedTables[4] = updateTableRows(transformedTables[4], (rows) => {
    const out = [...rows]
    table4Keys.forEach((key, idx) => {
      const rowIdx = idx + 1
      const dataRow = summary.dataSummary.rows[key]
      if (!out[rowIdx] || !dataRow) return
      out[rowIdx] = updateRowCells(out[rowIdx], {
        4: String(dataRow.checkedCount),
        5: String(dataRow.issueCount),
        6: dataRow.issueRate
      })
    })
    return out
  })

  // Table 5: 2.2 专业归类分布与一致性汇总
  transformedTables[5] = updateTableRows(transformedTables[5], (rows) => {
    const out = [...rows]
    summary.disciplineDistribution.rows.forEach((r, idx) => {
      const rowIdx = idx + 1
      if (!out[rowIdx]) return
      out[rowIdx] = updateRowCells(out[rowIdx], {
        2: String(r.count),
        3: r.ratio,
        4: { text: r.relation, statusColor: statusToColor(r.relation) },
        5: r.remark
      })
    })
    if (out[7]) {
      out[7] = updateRowCells(out[7], {
        2: String(summary.disciplineDistribution.totalCount)
      })
    }
    return out
  })

  // Table 6: 3.1 专业与系统空间分布矩阵 (dynamic storey rows cloned from clean R4)
  transformedTables[6] = updateTableRows(transformedTables[6], (rows) => {
    const headerRow = rows[0]
    const cleanTemplateRow = rows[4] || rows[1]
    const unassignedTemplateRow = rows[5] || cleanTemplateRow
    const totalTemplateRow = rows[6] || cleanTemplateRow

    const dynamicRows: string[] = []
    for (const storey of summary.storeyMatrix.rows) {
      const faultSet = new Set(storey.faultDisciplines)
      const updates: Record<
        number,
        | string
        | {
            text: string
            faultHighlight?: boolean
            statusColor?: 'pass' | 'error' | 'warn' | 'info'
          }
      > = {
        0: storey.level
      }
      DISCIPLINE_KEYS.forEach((dk, idx) => {
        const colIdx = idx + 1
        if (faultSet.has(dk)) {
          updates[colIdx] = { text: '0（断层）', faultHighlight: true }
        } else {
          updates[colIdx] = String(storey.counts[dk])
        }
      })
      updates[7] = String(storey.total)
      updates[8] =
        storey.faultDisciplines.length > 0
          ? { text: storey.status, statusColor: 'warn' }
          : { text: storey.status, statusColor: 'pass' }
      dynamicRows.push(updateRowCells(cleanTemplateRow, updates))
    }

    if (dynamicRows.length === 0) {
      dynamicRows.push(
        updateRowCells(cleanTemplateRow, {
          0: '（无具名楼层）',
          1: '0',
          2: '0',
          3: '0',
          4: '0',
          5: '0',
          6: '0',
          7: '0',
          8: '—'
        })
      )
    }

    const u = summary.storeyMatrix.unassignedRow
    const unassignedRowXml = updateRowCells(unassignedTemplateRow, {
      0: '未归属楼层',
      1: String(u.counts.architecture),
      2: String(u.counts.structure),
      3: String(u.counts.water),
      4: String(u.counts.hvac),
      5: String(u.counts.electrical),
      6: String(u.counts.generic),
      7: String(u.total),
      8: {
        text: u.status,
        statusColor: u.total > 0 ? 'warn' : 'pass'
      }
    })

    const t = summary.storeyMatrix.totals
    const totalRowXml = updateRowCells(totalTemplateRow, {
      0: '合计',
      1: String(t.architecture),
      2: String(t.structure),
      3: String(t.water),
      4: String(t.hvac),
      5: String(t.electrical),
      6: String(t.generic),
      7: String(summary.storeyMatrix.grandTotal),
      8: '—'
    })

    return [headerRow, ...dynamicRows, unassignedRowXml, totalRowXml]
  })

  // Table 7: 3.2 重复构件与空间几何异常汇总
  const table7Keys = [
    '3.1.linear',
    '3.1.point',
    '3.1.archStruct',
    '3.3.degenerate',
    '3.3.outlier',
    '3.3.topoIsolated',
    '3.3.topoTouching'
  ]
  transformedTables[7] = updateTableRows(transformedTables[7], (rows) => {
    const out = [...rows]
    table7Keys.forEach((key, idx) => {
      const rowIdx = idx + 1
      const sRow = summary.spatialSummary.rows[key]
      if (!out[rowIdx] || !sRow) return
      out[rowIdx] = updateRowCells(out[rowIdx], {
        4: sRow.groupOrIssueCount,
        5: sRow.affectedElementCount
      })
    })
    if (out[8]) {
      out[8] = updateRowCells(out[8], {
        4: String(summary.spatialSummary.totalGroupsOrIssues),
        5: String(summary.spatialSummary.totalAffectedElements)
      })
    }
    return out
  })

  // Table 8: 4.1 随附全量明细文件清单
  transformedTables[8] = updateTableRows(transformedTables[8], (rows) => {
    const out = [...rows]
    if (out[1]) {
      out[1] = updateRowCells(out[1], {
        2: `${summary.attachments.dataIssueCount} 条`
      })
    }
    if (out[2]) {
      out[2] = updateRowCells(out[2], {
        2: `${summary.attachments.spatialIssueCount} 条`
      })
    }
    return out
  })

  // Reassemble document.xml with updated tables
  let finalXml = ''
  let cursor = 0
  for (let i = 0; i < tables.length; i++) {
    finalXml += xml.slice(cursor, tables[i].start)
    finalXml += transformedTables[i]
    cursor = tables[i].end
  }
  finalXml += xml.slice(cursor)

  return finalXml
}

export const buildValidationReportDocx = (
  summary: ValidationSummary,
  templatePath: string = DEFAULT_TEMPLATE_PATH
): Buffer => {
  const templateBuffer = fs.readFileSync(templatePath)
  const entries = readZipEntries(templateBuffer)
  const docEntry = entries.get('word/document.xml')
  if (!docEntry) {
    throw new Error('Invalid .docx template: word/document.xml not found')
  }

  const originalXml = docEntry.data.toString('utf8')
  const updatedXml = fillDocumentXml(originalXml, summary)

  const outputEntries: ZipEntry[] = []
  for (const [name, entry] of entries.entries()) {
    if (name === 'word/document.xml') {
      outputEntries.push({
        name,
        data: Buffer.from(updatedXml, 'utf8'),
        compressionMethod: 8
      })
    } else {
      outputEntries.push(entry)
    }
  }

  return writeZipEntries(outputEntries)
}
