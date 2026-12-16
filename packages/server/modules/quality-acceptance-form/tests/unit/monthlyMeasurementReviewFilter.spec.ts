/* eslint-disable camelcase */
import { expect } from 'chai'
import type { BoqItemRecord } from '@/modules/bop-item/repositories/boq'
import type {
  MonthlyMeasurementItemRecord,
  MonthlyMeasurementRecord,
  QualityAcceptanceFormRecord
} from '@/modules/core/helpers/types'
import {
  buildMonthlyMeasurementPreviewFactory,
  createMonthlyMeasurementFromPreviewFactory
} from '@/modules/quality-acceptance-form/services/monthlyMeasurements'

const makeBoqItem = (overrides: Partial<BoqItemRecord> = {}): BoqItemRecord => ({
  id: 'boq-item-1',
  projectId: 'proj-1',
  parentId: null,
  type: 'ITEM',
  code: '0101',
  name: '混凝土工程',
  unit: 'm3',
  quantity: '100',
  price: '500',
  amount: '50000',
  reviewQuantity: null,
  changeQuantity: null,
  reviewPrice: null,
  reviewAmount: null,
  sortOrder: 1,
  depth: 0,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
  ...overrides
})

const makeForm = (
  overrides: Partial<QualityAcceptanceFormRecord> = {}
): QualityAcceptanceFormRecord => ({
  id: 'qa-default',
  name: '质量验收单',
  boqItemId: 'boq-item-1',
  code: 'QA-001',
  inspectionLotNumber: 'LOT-001',
  acceptancePart: '1#楼二层梁板',
  acceptanceContent: '混凝土浇筑',
  actualFinishDate: '1770000000000',
  workVolume: 10,
  approveStatus: null,
  reviewStatus: 'APPROVED',
  project_id: 'proj-1',
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
  ...overrides
})

describe('monthlyMeasurementReviewFilter', () => {
  it('buildMonthlyMeasurementPreviewFactory 仅纳入 reviewStatus === APPROVED 的质量验收单（含 pinnedAcceptanceIds 校验）', async () => {
    const boqItems = [makeBoqItem()]
    const approvedPendingMeasure = makeForm({
      id: 'qa-approved-unmeasured',
      inspectionLotNumber: 'LOT-001',
      acceptancePart: '东区一层',
      workVolume: 12,
      reviewStatus: 'APPROVED',
      approveStatus: null
    })
    const approvedAlreadyMeasured = makeForm({
      id: 'qa-approved-measured',
      inspectionLotNumber: 'LOT-002',
      acceptancePart: '东区二层',
      workVolume: 8,
      reviewStatus: 'APPROVED',
      approveStatus: 'APPROVED'
    })
    const draftForm = makeForm({
      id: 'qa-draft',
      workVolume: 20,
      reviewStatus: 'DRAFT',
      approveStatus: null
    })
    const pendingForm = makeForm({
      id: 'qa-pending',
      workVolume: 30,
      reviewStatus: 'PENDING',
      approveStatus: null
    })
    const returnedForm = makeForm({
      id: 'qa-returned',
      workVolume: 40,
      reviewStatus: 'RETURNED',
      approveStatus: null
    })
    const nullStatusForm = makeForm({
      id: 'qa-null',
      workVolume: 50,
      reviewStatus: null,
      approveStatus: null
    })
    const emptyStatusForm = makeForm({
      id: 'qa-empty',
      workVolume: 60,
      reviewStatus: '',
      approveStatus: null
    })
    const pinnedApprovedForm = makeForm({
      id: 'qa-pinned-approved',
      inspectionLotNumber: 'LOT-PIN-1',
      acceptancePart: '西区基础',
      workVolume: 5,
      reviewStatus: 'APPROVED',
      approveStatus: 'PENDING'
    })
    const pinnedReturnedForm = makeForm({
      id: 'qa-pinned-returned',
      workVolume: 99,
      reviewStatus: 'RETURNED',
      approveStatus: 'PENDING'
    })

    const buildPreview = buildMonthlyMeasurementPreviewFactory({
      getQualityAcceptanceFormsBeforeBaseDate: async () => [
        approvedPendingMeasure,
        approvedAlreadyMeasured,
        draftForm,
        pendingForm,
        returnedForm,
        nullStatusForm,
        emptyStatusForm
      ],
      getProjectBoqItems: async () => boqItems,
      getQualityAcceptanceFormsByIds: async () => [
        pinnedApprovedForm,
        pinnedReturnedForm
      ]
    })

    const preview = await buildPreview({
      projectId: 'proj-1',
      baseDate: 1775000000000,
      pinnedAcceptanceIds: ['qa-pinned-approved', 'qa-pinned-returned']
    })

    expect(preview.items).to.have.length(1)
    const row = preview.items[0]
    expect(row.sourceAcceptanceIds).to.deep.equal([
      'qa-pinned-approved',
      'qa-approved-unmeasured'
    ])
    expect(row.sourceAcceptances.map((f) => f.id)).to.deep.equal([
      'qa-pinned-approved',
      'qa-approved-unmeasured'
    ])
    expect(row.measuredQtyDefault).to.equal(17)
    expect(row.approvedCumulativeQty).to.equal(8)
  })

  it('createMonthlyMeasurementFromPreviewFactory 仅关联并占用 reviewStatus === APPROVED 的质量验收单', async () => {
    const boqItems = [makeBoqItem()]
    const approvedForm = makeForm({
      id: 'qa-approved',
      workVolume: 15,
      reviewStatus: 'APPROVED',
      approveStatus: null
    })
    const draftForm = makeForm({
      id: 'qa-draft',
      workVolume: 25,
      reviewStatus: 'DRAFT',
      approveStatus: null
    })
    const pendingForm = makeForm({
      id: 'qa-pending',
      workVolume: 35,
      reviewStatus: 'PENDING',
      approveStatus: null
    })

    const occupiedCalls: Array<{
      table: string
      whereIn?: { col: string; ids: string[] }
      andWhere: Array<[string, unknown]>
      updatePayload?: Record<string, unknown>
    }> = []

    const fakeDb = ((table: string) => {
      if (table === 'monthly_measurement_items') {
        const chain: Record<string, unknown> = {
          join: () => chain,
          where: () => chain,
          andWhere: () => chain,
          select: async () => []
        }
        return chain
      }
      if (table === 'quality_acceptance_forms') {
        const callRecord: (typeof occupiedCalls)[number] = {
          table,
          andWhere: []
        }
        occupiedCalls.push(callRecord)
        const chain = {
          whereIn: (col: string, ids: string[]) => {
            callRecord.whereIn = { col, ids }
            return chain
          },
          andWhere: (col: string, val: unknown) => {
            callRecord.andWhere.push([col, val])
            return chain
          },
          update: async (payload: Record<string, unknown>) => {
            callRecord.updatePayload = payload
            return 1
          }
        }
        return chain
      }
      throw new Error(`Unexpected table: ${table}`)
    }) as unknown

    const insertedItems: MonthlyMeasurementItemRecord[] = []
    let createdMeasurement: MonthlyMeasurementRecord | null = null

    const buildPreview = buildMonthlyMeasurementPreviewFactory({
      getQualityAcceptanceFormsBeforeBaseDate: async () => [
        approvedForm,
        draftForm,
        pendingForm
      ],
      getProjectBoqItems: async () => boqItems,
      getQualityAcceptanceFormsByIds: async () => []
    })

    const createMeasurementFromPreview = createMonthlyMeasurementFromPreviewFactory({
      db: fakeDb,
      buildPreview,
      createMeasurement: async (payload) => {
        createdMeasurement = payload
        return payload
      },
      insertMeasurementItems: async (items) => {
        insertedItems.push(...items)
      }
    })

    const res = await createMeasurementFromPreview({
      projectId: 'proj-1',
      code: 'YG-2026-001',
      baseDate: 1775000000000,
      creator: 'user-1'
    })

    expect(createdMeasurement).to.not.equal(null)
    expect(res.items).to.have.length(1)
    expect(insertedItems[0].sourceAcceptanceIds).to.deep.equal(['qa-approved'])
    expect(insertedItems[0].measuredQty).to.equal(15)

    expect(occupiedCalls).to.have.length(1)
    expect(occupiedCalls[0].whereIn).to.deep.equal({
      col: 'id',
      ids: ['qa-approved']
    })
    expect(occupiedCalls[0].andWhere).to.deep.equal([['reviewStatus', 'APPROVED']])
    expect(occupiedCalls[0].updatePayload?.occupiedMeasurementId).to.equal(
      res.measurement.id
    )
  })
})
