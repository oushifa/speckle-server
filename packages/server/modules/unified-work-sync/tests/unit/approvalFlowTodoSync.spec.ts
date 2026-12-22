import { expect } from 'chai'
import {
  buildDesiredTasks,
  buildRoute,
  buildTaskId,
  type InstanceSnapshot
} from '@/modules/unified-work-sync/services/approvalFlowTodoSync'

const baseDate = new Date('2026-11-24T08:00:00.000Z')
const step1CompletedAt = new Date('2026-11-24T09:00:00.000Z')
const step2CompletedAt = new Date('2026-11-24T10:00:00.000Z')

const createSnapshot = (overrides?: Partial<InstanceSnapshot>): InstanceSnapshot => {
  const userMap = new Map([
    ['u-creator', { id: 'u-creator', name: '李向红', email: 'lixianghong' }],
    ['u-1', { id: 'u-1', name: '施柳盛', email: 'shiliusheng' }],
    ['u-2', { id: 'u-2', name: '杨承星', email: 'yangchengxing' }],
    ['u-3', { id: 'u-3', name: '王雪江', email: 'wangxuejiang' }]
  ])

  return {
    instance: {
      id: 'inst001',
      projectId: 'proj001',
      resourceType: 'FORMS',
      resourceId: 'monthly_measurements:mm001',
      formData: null,
      flowSnapshot: { name: '月度验工申请审核', templateId: 'tpl001' },
      status: 'PENDING',
      currentStep: 1,
      createdBy: 'u-creator',
      createdAt: baseDate,
      updatedAt: baseDate
    },
    steps: [
      {
        id: 's0',
        name: '开始',
        stepIndex: 0,
        status: 'APPROVED',
        approverIds: ['u-creator'],
        approvedByIds: ['u-creator'],
        startedAt: baseDate,
        dueAt: null,
        completedAt: baseDate
      },
      {
        id: 's1',
        name: '施工单位',
        stepIndex: 1,
        status: 'PENDING',
        approverIds: ['u-1'],
        approvedByIds: [],
        startedAt: baseDate,
        dueAt: null,
        completedAt: null
      },
      {
        id: 's2',
        name: '监理审核',
        stepIndex: 2,
        status: 'WAITING',
        approverIds: ['u-2', 'u-3'],
        approvedByIds: [],
        startedAt: null,
        dueAt: null,
        completedAt: null
      }
    ],
    projectName: '南北通道工程',
    userMap,
    flowName: '月度验工申请审核',
    templateId: 'tpl001',
    historicalApproverTaskIds: [],
    recordedTaskIds: [],
    ...overrides
  }
}

describe('approvalFlowTodoSync - 固定 taskId 与终态流转', () => {
  it('buildTaskId 返回流程级固定格式 SPK-${instanceId}', () => {
    expect(buildTaskId('inst001')).to.equal('SPK-inst001')
  })

  it('进行中单审批人：生成固定 taskId，reviewer 仅含当前节点待审批人且不删当前 taskId', () => {
    const snapshot = createSnapshot()
    const { desiredItems, completionItems, skippedItems, removableTaskIds } =
      buildDesiredTasks(snapshot)

    expect(skippedItems).to.have.length(0)
    expect(completionItems).to.have.length(0)
    expect(removableTaskIds).to.deep.equal([])
    expect(desiredItems).to.have.length(1)

    const [item] = desiredItems
    expect(item.meta.taskId).to.equal('SPK-inst001')
    expect(item.payload.taskId).to.equal('SPK-inst001')
    expect(item.payload.assignee).to.equal('shiliusheng')
    expect(item.payload.reviewer).to.deep.equal([
      { user: 'shiliusheng', status: 'pending' }
    ])
  })

  it('quality_acceptance_forms 资源：生成固定 taskId 待办并保留质量验收资源标识', () => {
    const snapshot = createSnapshot({
      instance: {
        ...createSnapshot().instance,
        id: 'inst-qa-001',
        projectId: 'proj001',
        resourceType: 'FORMS',
        resourceId: 'quality_acceptance_forms:qaf001',
        formData: { title: '主体结构质量验收' },
        flowSnapshot: { name: '质量验收审核', templateId: 'tpl-qa-001' }
      },
      flowName: '质量验收审核',
      templateId: 'tpl-qa-001'
    })

    const { desiredItems, completionItems, skippedItems, removableTaskIds } =
      buildDesiredTasks(snapshot)

    expect(skippedItems).to.have.length(0)
    expect(completionItems).to.have.length(0)
    expect(removableTaskIds).to.deep.equal([])
    expect(desiredItems).to.have.length(1)

    const [item] = desiredItems
    expect(item.meta.taskId).to.equal('SPK-inst-qa-001')
    expect(item.payload.taskId).to.equal('SPK-inst-qa-001')
    expect(item.payload.title).to.equal('南北通道工程 - 质量验收审核')
    expect(item.payload.assignee).to.equal('shiliusheng')
    expect(item.payload.reviewer).to.deep.equal([
      { user: 'shiliusheng', status: 'pending' }
    ])
    expect(item.payload.extraData.resourceType).to.equal('FORMS')
    expect(item.payload.extraData.resourceId).to.equal(
      'quality_acceptance_forms:qaf001'
    )
    expect(item.payload.route).to.satisfy(
      (route: string) =>
        route.includes('/flow/detail/inst-qa-001') ||
        route === '/projects/proj001/quality-acceptance/qaf001'
    )
  })

  it('quality_acceptance_forms 资源：flowName 为空时忽略 formData.title 并兜底为 质量验收', () => {
    const snapshot = createSnapshot({
      instance: {
        ...createSnapshot().instance,
        id: 'inst-qa-002',
        projectId: 'proj001',
        resourceType: 'FORMS',
        resourceId: 'quality_acceptance_forms:qaf002',
        formData: { title: '主体结构质量验收' },
        flowSnapshot: { templateId: 'tpl-qa-001' }
      },
      flowName: null,
      templateId: 'tpl-qa-001'
    })

    const { desiredItems } = buildDesiredTasks(snapshot)
    expect(desiredItems).to.have.length(1)
    expect(desiredItems[0].payload.title).to.equal('南北通道工程 - 质量验收')
  })

  it('buildRoute：quality_acceptance_forms 跳转到质量验收独立审批单页面', () => {
    const snapshot = createSnapshot({
      instance: {
        ...createSnapshot().instance,
        id: 'inst-qa-route',
        projectId: 'proj001',
        resourceType: 'FORMS',
        resourceId: 'quality_acceptance_forms:qaf001'
      }
    })

    expect(buildRoute(snapshot)).to.equal('/projects/proj001/quality-acceptance/qaf001')
  })

  it('节点流转与多审批人：复用相同 taskId，仅包含当前节点尚未审批的人（方案 B）', () => {
    const snapshot = createSnapshot({
      instance: {
        ...createSnapshot().instance,
        currentStep: 2,
        updatedAt: step1CompletedAt
      },
      steps: [
        {
          id: 's0',
          name: '开始',
          stepIndex: 0,
          status: 'APPROVED',
          approverIds: ['u-creator'],
          approvedByIds: ['u-creator'],
          startedAt: baseDate,
          dueAt: null,
          completedAt: baseDate
        },
        {
          id: 's1',
          name: '施工单位',
          stepIndex: 1,
          status: 'APPROVED',
          approverIds: ['u-1'],
          approvedByIds: ['u-1'],
          startedAt: baseDate,
          dueAt: null,
          completedAt: step1CompletedAt
        },
        {
          id: 's2',
          name: '监理审核',
          stepIndex: 2,
          status: 'PENDING',
          approverIds: ['u-2', 'u-3'],
          approvedByIds: ['u-2'],
          startedAt: step1CompletedAt,
          dueAt: null,
          completedAt: null
        }
      ],
      recordedTaskIds: ['SPK-inst001']
    })

    const { desiredItems, completionItems, removableTaskIds } =
      buildDesiredTasks(snapshot)

    expect(completionItems).to.have.length(0)
    expect(removableTaskIds).to.deep.equal([])
    expect(desiredItems).to.have.length(1)
    expect(desiredItems[0].payload.taskId).to.equal('SPK-inst001')
    expect(desiredItems[0].payload.reviewer).to.deep.equal([
      { user: 'wangxuejiang', status: 'pending' }
    ])
    expect(desiredItems[0].payload.extraData.approverIds).to.deep.equal(['u-3'])
  })

  it('存量旧格式清理：recordedTaskIds 与 historicalApproverTaskIds 中的旧 taskId 被放入 removableTaskIds', () => {
    const snapshot = createSnapshot({
      recordedTaskIds: ['SPK-inst001-S1-u-1', 'SPK-inst001'],
      historicalApproverTaskIds: ['SPK-inst001-S1-u-old']
    })

    const { desiredItems, removableTaskIds } = buildDesiredTasks(snapshot)

    expect(desiredItems).to.have.length(1)
    expect(desiredItems[0].payload.taskId).to.equal('SPK-inst001')
    expect(removableTaskIds).to.deep.equal([
      'SPK-inst001-S1-u-1',
      'SPK-inst001-S1-u-old'
    ])
    expect(removableTaskIds).to.not.include('SPK-inst001')
  })

  it('RETURNED 回退状态：不推 done 且不删当前 taskId，按当前节点或发起人继续推送待办', () => {
    const snapshot = createSnapshot({
      instance: {
        ...createSnapshot().instance,
        status: 'RETURNED',
        currentStep: 0
      },
      steps: [
        {
          id: 's0',
          name: '开始',
          stepIndex: 0,
          status: 'PENDING',
          approverIds: ['u-creator'],
          approvedByIds: [],
          startedAt: step1CompletedAt,
          dueAt: null,
          completedAt: null
        },
        {
          id: 's1',
          name: '施工单位',
          stepIndex: 1,
          status: 'WAITING',
          approverIds: ['u-1'],
          approvedByIds: [],
          startedAt: null,
          dueAt: null,
          completedAt: null
        }
      ],
      recordedTaskIds: ['SPK-inst001']
    })

    const { desiredItems, completionItems, removableTaskIds } =
      buildDesiredTasks(snapshot)

    expect(completionItems).to.have.length(0)
    expect(removableTaskIds).to.deep.equal([])
    expect(desiredItems).to.have.length(1)
    expect(desiredItems[0].payload.taskId).to.equal('SPK-inst001')
    expect(desiredItems[0].payload.reviewer).to.deep.equal([
      { user: 'lixianghong', status: 'pending' }
    ])
    expect(desiredItems[0].payload.extraData.status).to.equal('RETURNED')
  })

  for (const terminalStatus of ['APPROVED', 'REJECTED', 'CANCELED'] as const) {
    it(`终态 ${terminalStatus}：生成 status=done 的 completionItem，并将固定 taskId 加入 removableTaskIds`, () => {
      const snapshot = createSnapshot({
        instance: {
          ...createSnapshot().instance,
          status: terminalStatus,
          currentStep: 2,
          updatedAt: step2CompletedAt
        },
        steps: [
          {
            id: 's0',
            name: '开始',
            stepIndex: 0,
            status: 'APPROVED',
            approverIds: ['u-creator'],
            approvedByIds: ['u-creator'],
            startedAt: baseDate,
            dueAt: null,
            completedAt: baseDate
          },
          {
            id: 's1',
            name: '施工单位',
            stepIndex: 1,
            status: 'APPROVED',
            approverIds: ['u-1'],
            approvedByIds: ['u-1'],
            startedAt: baseDate,
            dueAt: null,
            completedAt: step1CompletedAt
          },
          {
            id: 's2',
            name: '监理审核',
            stepIndex: 2,
            status: terminalStatus === 'APPROVED' ? 'APPROVED' : terminalStatus,
            approverIds: ['u-2', 'u-3'],
            approvedByIds: terminalStatus === 'APPROVED' ? ['u-2', 'u-3'] : [],
            startedAt: step1CompletedAt,
            dueAt: null,
            completedAt: step2CompletedAt
          }
        ],
        recordedTaskIds: ['SPK-inst001', 'SPK-inst001-S1-u-1']
      })

      const { desiredItems, completionItems, removableTaskIds } =
        buildDesiredTasks(snapshot)

      expect(desiredItems).to.have.length(0)
      expect(completionItems).to.have.length(1)
      expect(removableTaskIds).to.deep.equal(['SPK-inst001', 'SPK-inst001-S1-u-1'])

      const [doneItem] = completionItems
      expect(doneItem.payload.taskId).to.equal('SPK-inst001')
      expect(doneItem.payload.reviewer).to.deep.equal([
        { user: 'shiliusheng', status: 'done' },
        { user: 'yangchengxing', status: 'done' },
        { user: 'wangxuejiang', status: 'done' }
      ])
      expect(doneItem.payload.extraData.status).to.equal('done')
      expect(doneItem.payload.extraData.instanceStatus).to.equal(terminalStatus)
    })
  }
})
