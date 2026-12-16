import { expect } from 'chai'
import {
  canDeleteQualityAcceptanceForm,
  canEditQualityAcceptanceForm,
  canSubmitQualityAcceptanceForm,
  isQualityAcceptanceFormLocked,
  isQualityAcceptanceFormStatusLocked,
  normalizeQualityAcceptanceReviewStatus
} from '@/modules/quality-acceptance-form/helpers/formLock'

describe('qualityAcceptanceFormLock', () => {
  it('查验中/已查验状态禁止编辑', () => {
    expect(isQualityAcceptanceFormStatusLocked({ approveStatus: 'PENDING' })).to.equal(
      true
    )
    expect(isQualityAcceptanceFormStatusLocked({ approveStatus: 'APPROVED' })).to.equal(
      true
    )
    // 兼容小写与前后空格
    expect(
      isQualityAcceptanceFormStatusLocked({ approveStatus: ' approved ' })
    ).to.equal(true)
  })

  it('未查验/已拒绝/已取消状态不因状态本身被锁定', () => {
    for (const approveStatus of [
      null,
      undefined,
      '',
      'START',
      'REJECTED',
      'CANCELED'
    ]) {
      expect(
        isQualityAcceptanceFormStatusLocked({ approveStatus }),
        `status=${String(approveStatus)}`
      ).to.equal(false)
    }
  })

  it('被月度验工占用的单据始终锁定', () => {
    expect(
      isQualityAcceptanceFormLocked({
        approveStatus: null,
        occupiedMeasurementId: 'mm12345678'
      })
    ).to.equal(true)
    expect(
      isQualityAcceptanceFormLocked({
        approveStatus: 'APPROVED',
        occupiedMeasurementId: null
      })
    ).to.equal(true)
    expect(
      isQualityAcceptanceFormLocked({
        approveStatus: 'REJECTED',
        occupiedMeasurementId: null
      })
    ).to.equal(false)
  })

  describe('qualityAcceptanceReviewStatus permissions', () => {
    it('normalizeQualityAcceptanceReviewStatus handles empty, lowercase and unknown values', () => {
      expect(normalizeQualityAcceptanceReviewStatus(null)).to.equal('DRAFT')
      expect(normalizeQualityAcceptanceReviewStatus(undefined)).to.equal('DRAFT')
      expect(normalizeQualityAcceptanceReviewStatus('')).to.equal('DRAFT')
      expect(normalizeQualityAcceptanceReviewStatus('  pending ')).to.equal('PENDING')
      expect(normalizeQualityAcceptanceReviewStatus('returned')).to.equal('RETURNED')
      expect(normalizeQualityAcceptanceReviewStatus('Approved')).to.equal('APPROVED')
      expect(normalizeQualityAcceptanceReviewStatus('UNKNOWN')).to.equal('DRAFT')
    })

    it('canEditQualityAcceptanceForm enforces reviewStatus, creator/submitter, occupied and admin rules', () => {
      // PENDING: nobody can edit (including admin)
      expect(
        canEditQualityAcceptanceForm({
          reviewStatus: 'PENDING',
          creatorId: 'u1',
          userId: 'u1',
          isAdmin: true
        })
      ).to.equal(false)

      // APPROVED: only admin can edit (even if occupied)
      expect(
        canEditQualityAcceptanceForm({
          reviewStatus: 'APPROVED',
          creatorId: 'u1',
          userId: 'u1',
          isAdmin: false
        })
      ).to.equal(false)
      expect(
        canEditQualityAcceptanceForm({
          reviewStatus: 'APPROVED',
          creatorId: 'u1',
          occupiedMeasurementId: 'mm1',
          userId: 'admin',
          isAdmin: true
        })
      ).to.equal(true)

      // DRAFT: blocked if occupied; otherwise admin, empty creator, or creator
      expect(
        canEditQualityAcceptanceForm({
          reviewStatus: 'DRAFT',
          creatorId: 'u1',
          occupiedMeasurementId: 'mm1',
          userId: 'u1',
          isAdmin: true
        })
      ).to.equal(false)
      expect(
        canEditQualityAcceptanceForm({
          reviewStatus: 'DRAFT',
          creatorId: 'u1',
          userId: 'u1',
          isAdmin: false
        })
      ).to.equal(true)
      expect(
        canEditQualityAcceptanceForm({
          reviewStatus: 'DRAFT',
          creatorId: 'u1',
          userId: 'u2',
          isAdmin: false
        })
      ).to.equal(false)
      expect(
        canEditQualityAcceptanceForm({
          reviewStatus: 'DRAFT',
          creatorId: null,
          userId: 'u2',
          isAdmin: false
        })
      ).to.equal(true)
      expect(
        canEditQualityAcceptanceForm({
          reviewStatus: 'DRAFT',
          creatorId: 'u1',
          userId: 'admin',
          isAdmin: true
        })
      ).to.equal(true)

      // RETURNED: blocked if occupied; otherwise admin, creator, or lastSubmittedBy
      expect(
        canEditQualityAcceptanceForm({
          reviewStatus: 'RETURNED',
          creatorId: 'u1',
          lastSubmittedBy: 'u2',
          userId: 'u1',
          isAdmin: false
        })
      ).to.equal(true)
      expect(
        canEditQualityAcceptanceForm({
          reviewStatus: 'RETURNED',
          creatorId: 'u1',
          lastSubmittedBy: 'u2',
          userId: 'u2',
          isAdmin: false
        })
      ).to.equal(true)
      expect(
        canEditQualityAcceptanceForm({
          reviewStatus: 'RETURNED',
          creatorId: 'u1',
          lastSubmittedBy: 'u2',
          userId: 'u3',
          isAdmin: false
        })
      ).to.equal(false)
      expect(
        canEditQualityAcceptanceForm({
          reviewStatus: 'RETURNED',
          creatorId: null,
          lastSubmittedBy: null,
          userId: null,
          isAdmin: false
        })
      ).to.equal(false)
    })

    it('canSubmitQualityAcceptanceForm allows DRAFT/RETURNED for authorized actors only', () => {
      expect(
        canSubmitQualityAcceptanceForm({
          reviewStatus: 'DRAFT',
          creatorId: 'u1',
          userId: 'u1',
          isAdmin: false
        })
      ).to.equal(true)
      expect(
        canSubmitQualityAcceptanceForm({
          reviewStatus: 'DRAFT',
          creatorId: 'u1',
          userId: 'u2',
          isAdmin: false
        })
      ).to.equal(false)
      expect(
        canSubmitQualityAcceptanceForm({
          reviewStatus: 'DRAFT',
          creatorId: null,
          userId: 'u2',
          isAdmin: false
        })
      ).to.equal(true)
      expect(
        canSubmitQualityAcceptanceForm({
          reviewStatus: 'RETURNED',
          creatorId: 'u1',
          lastSubmittedBy: 'u2',
          userId: 'u2',
          isAdmin: false
        })
      ).to.equal(true)
      expect(
        canSubmitQualityAcceptanceForm({
          reviewStatus: 'RETURNED',
          creatorId: 'u1',
          lastSubmittedBy: 'u2',
          userId: 'u3',
          isAdmin: false
        })
      ).to.equal(false)
      expect(
        canSubmitQualityAcceptanceForm({
          reviewStatus: 'PENDING',
          creatorId: 'u1',
          userId: 'admin',
          isAdmin: true
        })
      ).to.equal(false)
      expect(
        canSubmitQualityAcceptanceForm({
          reviewStatus: 'APPROVED',
          creatorId: 'u1',
          userId: 'admin',
          isAdmin: true
        })
      ).to.equal(false)
    })

    it('canDeleteQualityAcceptanceForm enforces occupied, approveStatus lock, reviewStatus and admin rules', () => {
      // Occupied or approveStatus locked -> false even for admin
      expect(
        canDeleteQualityAcceptanceForm({
          reviewStatus: 'DRAFT',
          creatorId: 'u1',
          occupiedMeasurementId: 'mm1',
          userId: 'admin',
          isAdmin: true
        })
      ).to.equal(false)
      expect(
        canDeleteQualityAcceptanceForm({
          reviewStatus: 'DRAFT',
          creatorId: 'u1',
          approveStatus: 'PENDING',
          userId: 'admin',
          isAdmin: true
        })
      ).to.equal(false)
      expect(
        canDeleteQualityAcceptanceForm({
          reviewStatus: 'DRAFT',
          creatorId: 'u1',
          approveStatus: 'APPROVED',
          userId: 'admin',
          isAdmin: true
        })
      ).to.equal(false)

      // DRAFT / RETURNED
      expect(
        canDeleteQualityAcceptanceForm({
          reviewStatus: 'DRAFT',
          creatorId: 'u1',
          userId: 'u1',
          isAdmin: false
        })
      ).to.equal(true)
      expect(
        canDeleteQualityAcceptanceForm({
          reviewStatus: 'DRAFT',
          creatorId: 'u1',
          userId: 'u2',
          isAdmin: false
        })
      ).to.equal(false)
      expect(
        canDeleteQualityAcceptanceForm({
          reviewStatus: 'RETURNED',
          creatorId: 'u1',
          lastSubmittedBy: 'u2',
          userId: 'u2',
          isAdmin: false
        })
      ).to.equal(true)

      // PENDING: only admin
      expect(
        canDeleteQualityAcceptanceForm({
          reviewStatus: 'PENDING',
          creatorId: 'u1',
          userId: 'u1',
          isAdmin: false
        })
      ).to.equal(false)
      expect(
        canDeleteQualityAcceptanceForm({
          reviewStatus: 'PENDING',
          creatorId: 'u1',
          userId: 'admin',
          isAdmin: true
        })
      ).to.equal(true)

      // APPROVED: nobody can delete
      expect(
        canDeleteQualityAcceptanceForm({
          reviewStatus: 'APPROVED',
          creatorId: 'u1',
          userId: 'admin',
          isAdmin: true
        })
      ).to.equal(false)
    })
  })
})
