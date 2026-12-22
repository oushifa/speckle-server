import { expect } from 'chai'
import {
  parseRvtConversionAckMessage,
  parseRvtConversionProgressMessage,
  parseRvtConversionResultMessage
} from '../../services/progressMessages'

describe('RVT conversion progress websocket payload', () => {
  it('accepts an ack payload with task correlation fields', () => {
    const payload = parseRvtConversionAckMessage({
      type: 'rvt_conversion_ack',
      taskId: 'job-123',
      externalTaskId: 'worker-task-456'
    })

    expect(payload).to.deep.equal({
      type: 'rvt_conversion_ack',
      taskId: 'job-123',
      externalTaskId: 'worker-task-456'
    })
  })

  it('accepts a full progress payload that is easy to render in UI', () => {
    const payload = parseRvtConversionProgressMessage(
      JSON.stringify({
        type: 'rvt_conversion_progress',
        taskId: 'job-123',
        externalTaskId: 'worker-task-456',
        phase: 'converting_model',
        progress: 37,
        message: '正在转换模型',
        current: 370,
        total: 1000
      })
    )

    expect(payload).to.deep.equal({
      type: 'rvt_conversion_progress',
      taskId: 'job-123',
      externalTaskId: 'worker-task-456',
      phase: 'converting_model',
      progress: 37,
      message: '正在转换模型',
      current: 370,
      total: 1000
    })
  })

  it('accepts a minimal progress payload when only overall percent is available', () => {
    const payload = parseRvtConversionProgressMessage({
      type: 'rvt_conversion_progress',
      taskId: 'job-123',
      phase: 'uploading_version',
      progress: 82,
      message: '正在上传 Speckle 对象'
    })

    expect(payload).to.deep.equal({
      type: 'rvt_conversion_progress',
      taskId: 'job-123',
      phase: 'uploading_version',
      progress: 82,
      message: '正在上传 Speckle 对象'
    })
  })

  it('rejects payloads without a stable taskId', () => {
    const payload = parseRvtConversionProgressMessage({
      type: 'rvt_conversion_progress',
      phase: 'converting_model',
      progress: 37,
      message: '正在转换模型'
    })

    expect(payload).to.equal(null)
  })

  it('rejects payloads whose progress is outside 0-100', () => {
    const payload = parseRvtConversionProgressMessage({
      type: 'rvt_conversion_progress',
      taskId: 'job-123',
      phase: 'converting_model',
      progress: 101,
      message: '正在转换模型'
    })

    expect(payload).to.equal(null)
  })

  it('rejects payloads that send current without total', () => {
    const payload = parseRvtConversionProgressMessage({
      type: 'rvt_conversion_progress',
      taskId: 'job-123',
      phase: 'converting_model',
      progress: 37,
      message: '正在转换模型',
      current: 370
    })

    expect(payload).to.equal(null)
  })

  it('rejects payloads whose current count is greater than total', () => {
    const payload = parseRvtConversionProgressMessage({
      type: 'rvt_conversion_progress',
      taskId: 'job-123',
      phase: 'converting_model',
      progress: 37,
      message: '正在转换模型',
      current: 1001,
      total: 1000
    })

    expect(payload).to.equal(null)
  })

  it('accepts a success result payload with version id', () => {
    const payload = parseRvtConversionResultMessage({
      type: 'rvt_conversion_result',
      taskId: 'job-123',
      status: 'success',
      versionId: 'version-123'
    })

    expect(payload).to.deep.equal({
      type: 'rvt_conversion_result',
      taskId: 'job-123',
      status: 'success',
      versionId: 'version-123'
    })
  })

  it('rejects failed result payloads without an error message', () => {
    const payload = parseRvtConversionResultMessage({
      type: 'rvt_conversion_result',
      taskId: 'job-123',
      status: 'failed'
    })

    expect(payload).to.equal(null)
  })

  it('distinguishes absent, null, empty object, and populated categoryCounts', () => {
    const absent = parseRvtConversionResultMessage({
      type: 'rvt_conversion_result',
      taskId: 'job-absent',
      status: 'success',
      versionId: 'v-1'
    })
    expect(absent).to.not.have.property('categoryCounts')
    expect(absent).to.not.have.property('categoryCountsError')

    const nullState = parseRvtConversionResultMessage({
      type: 'rvt_conversion_result',
      taskId: 'job-null',
      status: 'success',
      versionId: 'v-2',
      categoryCounts: null
    })
    expect(nullState).to.deep.equal({
      type: 'rvt_conversion_result',
      taskId: 'job-null',
      status: 'success',
      versionId: 'v-2',
      categoryCounts: null
    })

    const emptySnapshot = parseRvtConversionResultMessage({
      type: 'rvt_conversion_result',
      taskId: 'job-empty',
      status: 'success',
      versionId: 'v-3',
      categoryCounts: {}
    })
    expect(emptySnapshot).to.deep.equal({
      type: 'rvt_conversion_result',
      taskId: 'job-empty',
      status: 'success',
      versionId: 'v-3',
      categoryCounts: {}
    })

    const populated = parseRvtConversionResultMessage({
      type: 'rvt_conversion_result',
      taskId: 'job-full',
      status: 'success',
      versionId: 'v-4',
      categoryCounts: {
        OST_Walls: 1256,
        OST_Doors: 328,
        OST_CustomCategory: 7
      }
    })
    expect(populated).to.deep.equal({
      type: 'rvt_conversion_result',
      taskId: 'job-full',
      status: 'success',
      versionId: 'v-4',
      categoryCounts: {
        OST_Walls: 1256,
        OST_Doors: 328,
        OST_CustomCategory: 7
      }
    })
  })

  it('accepts packfile result with ingestionId and placeholder versionId latest', () => {
    const payload = parseRvtConversionResultMessage({
      type: 'rvt_conversion_result',
      taskId: 'task-b',
      status: 'success',
      versionId: 'latest',
      ingestionId: 'ingestion-b',
      categoryCounts: { OST_Walls: 12 }
    })

    expect(payload).to.deep.equal({
      type: 'rvt_conversion_result',
      taskId: 'task-b',
      status: 'success',
      versionId: 'latest',
      ingestionId: 'ingestion-b',
      categoryCounts: { OST_Walls: 12 }
    })
  })

  it('keeps upload success while reporting invalid categoryCounts reason', () => {
    const cases = [
      { ost_walls: 1 },
      { Walls: 1 },
      { OST_1Walls: 1 },
      { OST_Walls: 0 },
      { OST_Walls: -3 },
      { OST_Walls: 1.5 },
      { OST_Walls: '12' },
      { OST_Walls: { nested: 1 } },
      ['OST_Walls']
    ]

    for (const bad of cases) {
      const payload = parseRvtConversionResultMessage({
        type: 'rvt_conversion_result',
        taskId: 'task-bad',
        status: 'success',
        versionId: 'v-ok',
        categoryCounts: bad
      })
      expect(payload).to.not.equal(null)
      expect(payload?.type).to.equal('rvt_conversion_result')
      if (payload && payload.status === 'success') {
        expect(payload.versionId).to.equal('v-ok')
        expect(payload).to.not.have.property('categoryCounts')
        expect(payload.categoryCountsError).to.be.a('string')
      }
    }
  })

  it('ignores categoryCounts and ingestionId on failed result messages', () => {
    const payload = parseRvtConversionResultMessage({
      type: 'rvt_conversion_result',
      taskId: 'task-c',
      status: 'failed',
      errorMessage: '上传失败',
      ingestionId: 'ing-c',
      categoryCounts: { OST_Walls: 10 }
    })

    expect(payload).to.deep.equal({
      type: 'rvt_conversion_result',
      taskId: 'task-c',
      status: 'failed',
      errorMessage: '上传失败'
    })
  })

  it('parses optional sourceCounts for non-RVT conversion jobs', () => {
    const payload = parseRvtConversionResultMessage({
      type: 'rvt_conversion_result',
      taskId: 'task-nwd',
      status: 'success',
      versionId: 'v-nwd',
      sourceCounts: {
        architecture: 10,
        structure: 4,
        water: 2,
        invalidKey: 99,
        hvac: -1
      }
    })

    expect(payload).to.deep.equal({
      type: 'rvt_conversion_result',
      taskId: 'task-nwd',
      status: 'success',
      versionId: 'v-nwd',
      sourceCounts: {
        architecture: 10,
        structure: 4,
        water: 2
      }
    })
  })
})
