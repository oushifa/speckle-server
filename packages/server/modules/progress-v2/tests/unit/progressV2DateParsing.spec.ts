import { expect } from 'chai'
import { parseNullableDateUpdate } from '@/modules/progress-v2/rest/router'

describe('progressV2DateParsing', () => {
  describe('parseNullableDateUpdate', () => {
    it('returns undefined when value is undefined', () => {
      expect(parseNullableDateUpdate(undefined)).to.equal(undefined)
    })

    it('returns null when value is null', () => {
      expect(parseNullableDateUpdate(null)).to.equal(null)
    })

    it('returns null when value is empty or whitespace string', () => {
      expect(parseNullableDateUpdate('')).to.equal(null)
      expect(parseNullableDateUpdate('   ')).to.equal(null)
    })

    it('returns a valid Date instance matching the date string', () => {
      const parsed = parseNullableDateUpdate('2026-12-07')
      expect(parsed).to.be.instanceOf(Date)
      expect(Number.isNaN((parsed as Date).getTime())).to.equal(false)
      expect((parsed as Date).toISOString().slice(0, 10)).to.equal('2026-12-07')
    })
  })
})
