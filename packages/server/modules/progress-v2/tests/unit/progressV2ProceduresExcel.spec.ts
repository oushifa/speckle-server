import { expect } from 'chai'
import * as XLSXNamespace from 'xlsx'
import { normalizeActualProcedures } from '@/modules/progress-v2/repositories/progressV2ActualRecords'
import {
  buildProgressV2ActualRecordsExportBuffer,
  parseImportRows,
  parseNullableExcelDateTime
} from '@/modules/progress-v2/services/progressV2ExcelImport'

const XLSX = ((XLSXNamespace as unknown as { default?: typeof XLSXNamespace })
  .default || XLSXNamespace) as typeof XLSXNamespace

describe('progressV2Procedures & Excel @progress-v2-unit', () => {
  it('normalizes procedures and strips T/seconds', () => {
    const normalized = normalizeActualProcedures([
      {
        id: 'p1',
        procedureName: '  钢筋绑扎 ',
        actualStartDate: '2026-09-02T08:30:00',
        actualEndDate: '2026-09-03 17:45',
        remark: '  完成  '
      },
      { procedureName: '', actualStartDate: '', actualEndDate: '', remark: '' }
    ])
    expect(normalized).to.deep.equal([
      {
        id: 'p1',
        procedureName: '钢筋绑扎',
        actualStartDate: '2026-09-02 08:30',
        actualEndDate: '2026-09-03 17:45',
        remark: '完成'
      }
    ])
  })

  it('parses datetime with minutes from excel serials and strings', () => {
    expect(
      parseNullableExcelDateTime('2026-11-20 09:30', 2, '工序实际开始时间')
    ).to.equal('2026-11-20 09:30')
    expect(
      parseNullableExcelDateTime('2026-11-20T14:05:30', 2, '工序实际结束时间')
    ).to.equal('2026-11-20 14:05')
    expect(parseNullableExcelDateTime('2026/11/20', 2, '工序实际开始时间')).to.equal(
      '2026-11-20 00:00'
    )
    expect(parseNullableExcelDateTime(46346.375, 2, '工序实际开始时间')).to.equal(
      '2026-11-20 09:00'
    )
    expect(parseNullableExcelDateTime('', 2, '工序实际开始时间')).to.equal(null)
  })

  it('exports multiple procedures as expanded rows and aggregates them back on import', async () => {
    const buffer = await buildProgressV2ActualRecordsExportBuffer([
      {
        id: 'rec-1',
        taskName: '1#楼柱施工',
        componentCode: 'KZ-1',
        componentType: '柱',
        reportDate: '2026-12-16',
        planStartDate: '2026-12-01',
        planEndDate: '2026-12-10',
        actualStartDate: '2026-12-02',
        actualEndDate: '2026-12-12',
        procedures: [
          {
            id: 'proc-1',
            procedureName: '钢筋绑扎',
            actualStartDate: '2026-12-02 08:30',
            actualEndDate: '2026-12-03 18:00',
            remark: '检验合格'
          },
          {
            id: 'proc-2',
            procedureName: '混凝土浇筑',
            actualStartDate: '2026-12-04 09:00',
            actualEndDate: '2026-12-04 16:30',
            remark: null
          }
        ],
        reporter: '张三',
        remark: '正常'
      },
      {
        id: 'rec-2',
        taskName: '2#楼梁施工',
        componentCode: 'KL-1',
        componentType: '梁',
        reportDate: '2026-12-16',
        procedures: [],
        reporter: '李四',
        remark: ''
      }
    ])

    const wb = XLSX.read(buffer, { type: 'buffer', cellDates: false })
    const matrix = XLSX.utils.sheet_to_json<Array<string>>(
      wb.Sheets[wb.SheetNames[0]],
      {
        header: 1,
        defval: ''
      }
    )
    expect(matrix).to.have.lengthOf(4) // 1 header + 2 rows for rec-1 + 1 row for rec-2
    expect(matrix[0]).to.include.members([
      '构件类型',
      '工序名称',
      '工序实际开始时间',
      '工序实际结束时间',
      '工序备注'
    ])

    const parsed = parseImportRows(wb)
    expect(parsed.parseErrors).to.deep.equal([])
    expect(parsed.rows).to.have.lengthOf(2)
    expect(parsed.rows[0].componentType).to.equal('柱')
    expect(parsed.rows[0].procedures).to.have.lengthOf(2)
    expect(parsed.rows[0].procedures[0].procedureName).to.equal('钢筋绑扎')
    expect(parsed.rows[0].procedures[0].actualStartDate).to.equal('2026-12-02 08:30')
    expect(parsed.rows[0].procedures[1].procedureName).to.equal('混凝土浇筑')
    expect(parsed.rows[1].procedures).to.deep.equal([])
  })

  it('supports continuation blank rows and backward-compatible legacy templates', () => {
    const aoa = [
      [
        '任务名称',
        '序号码',
        '构件类型',
        '填报日期',
        '工序名称',
        '工序实际开始时间',
        '工序实际结束时间',
        '工序备注'
      ],
      [
        '基础施工',
        'JC-1',
        '基础',
        '2026-12-16',
        '测量放线',
        '2026-12-10 08:00',
        '2026-12-10 10:00',
        '完成'
      ],
      ['', '', '', '', '钢筋绑扎', '2026-12-11 08:00', '2026-12-12 17:00', ''],
      ['主体施工', 'ZT-1', '柱', '2026-12-16', '', '2026-12-12 08:00', '', '缺少工序名']
    ]
    const ws = XLSX.utils.aoa_to_sheet(aoa)
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, '进度填报')

    const parsed = parseImportRows(wb)
    expect(parsed.rows).to.have.lengthOf(1)
    expect(parsed.rows[0].procedures).to.have.lengthOf(2)
    expect(parsed.parseErrors).to.have.lengthOf(1)
    expect(parsed.parseErrors[0].error).to.include('缺少工序名称')

    // 老模板（无构件类型、无工序列）
    const legacyWs = XLSX.utils.aoa_to_sheet([
      ['数据ID', '任务名称', '填报日期'],
      ['rec-old', '旧任务', '2026-12-16']
    ])
    const legacyWb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(legacyWb, legacyWs, '进度填报')
    const legacyParsed = parseImportRows(legacyWb)
    expect(legacyParsed.parseErrors).to.deep.equal([])
    expect(legacyParsed.rows[0].hasComponentTypeColumn).to.equal(false)
    expect(legacyParsed.rows[0].hasProcedureColumns).to.equal(false)
  })
})
