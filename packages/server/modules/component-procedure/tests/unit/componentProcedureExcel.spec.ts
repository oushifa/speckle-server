import { expect } from 'chai'
import * as XLSXNamespace from 'xlsx'
import {
  buildComponentProcedureTemplateBuffer,
  normalizeComponentProcedureInput,
  parseComponentProceduresFromBuffer,
  validateComponentProcedureInput
} from '@/modules/component-procedure/services/componentProcedureExcel'

const XLSX = ((XLSXNamespace as unknown as { default?: typeof XLSXNamespace })
  .default || XLSXNamespace) as typeof XLSXNamespace

describe('Component Procedure Excel & Validation @component-procedure-unit', () => {
  it('normalizes whitespace and validates required fields', () => {
    const normalized = normalizeComponentProcedureInput({
      componentType: '  框架   柱  ',
      procedureName: '  钢筋\t绑扎 '
    })
    expect(normalized).to.deep.equal({
      componentType: '框架 柱',
      procedureName: '钢筋 绑扎'
    })

    expect(
      validateComponentProcedureInput({ componentType: '', procedureName: '绑扎' })
    ).to.equal('构件类型不能为空')
    expect(
      validateComponentProcedureInput({ componentType: '柱', procedureName: '   ' })
    ).to.equal('工序名称不能为空')
    expect(validateComponentProcedureInput(normalized)).to.equal(null)
  })

  it('generates template buffer that parses cleanly', () => {
    const buf = buildComponentProcedureTemplateBuffer()
    const parsed = parseComponentProceduresFromBuffer(buf)
    expect(parsed.totalCount).to.equal(2)
    expect(parsed.failedRows).to.deep.equal([])
    expect(parsed.skippedRows).to.deep.equal([])
    expect(parsed.validRows).to.deep.equal([
      { rowNumber: 2, componentType: '柱', procedureName: '钢筋绑扎' },
      { rowNumber: 3, componentType: '梁', procedureName: '混凝土浇筑' }
    ])
  })

  it('handles header asterisks, blank rows, missing fields, and in-file duplicates', () => {
    const aoa = [
      ['构件类型*', '工序名称 *'],
      ['  柱 ', ' 模板   安装 '],
      ['', ''],
      ['柱', ''],
      ['', '养护'],
      ['柱', '模板 安装'],
      ['桩基', '混凝土浇筑']
    ]
    const ws = XLSX.utils.aoa_to_sheet(aoa)
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Sheet1')
    const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'buffer' }) as Buffer

    const parsed = parseComponentProceduresFromBuffer(buf)
    expect(parsed.totalCount).to.equal(5)
    expect(parsed.validRows).to.deep.equal([
      { rowNumber: 2, componentType: '柱', procedureName: '模板 安装' },
      { rowNumber: 7, componentType: '桩基', procedureName: '混凝土浇筑' }
    ])
    expect(parsed.failedRows).to.deep.equal([
      '第 4 行：工序名称不能为空',
      '第 5 行：构件类型不能为空'
    ])
    expect(parsed.skippedRows).to.deep.equal([
      '第 6 行：「柱 / 模板 安装」在导入文件中重复，已跳过'
    ])
  })

  it('throws clear error when required header columns are missing or buffer is empty', () => {
    expect(() => parseComponentProceduresFromBuffer(Buffer.alloc(0))).to.throw(
      '上传的 Excel 文件为空'
    )

    const ws = XLSX.utils.aoa_to_sheet([
      ['名称', '描述'],
      ['柱', '钢筋绑扎']
    ])
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Sheet1')
    const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'buffer' }) as Buffer

    expect(() => parseComponentProceduresFromBuffer(buf)).to.throw('未识别到表头')
  })
})
