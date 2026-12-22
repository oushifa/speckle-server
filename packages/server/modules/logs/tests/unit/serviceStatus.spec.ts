import { expect } from 'chai'
import {
  collectSystemMetrics,
  createServiceStatusChecker,
  summarizeServiceStatuses,
  type ServiceProbe,
  type ServiceStatusItem
} from '@/modules/logs/services/serviceStatus'

const makeItem = (
  id: string,
  status: ServiceStatusItem['status']
): ServiceStatusItem => ({
  id,
  name: id,
  category: 'core',
  status,
  latencyMs: 5,
  message: 'ok',
  checkedAt: '2026-12-07T00:00:00.000Z'
})

describe('logs serviceStatus', () => {
  describe('summarizeServiceStatuses', () => {
    it('returns healthy when all services are healthy or disabled', () => {
      const summary = summarizeServiceStatuses(
        [makeItem('a', 'healthy'), makeItem('b', 'disabled')],
        '2026-12-07T00:00:00.000Z',
        false
      )

      expect(summary.overallStatus).to.equal('healthy')
      expect(summary.counts).to.deep.equal({
        total: 2,
        healthy: 1,
        degraded: 0,
        unhealthy: 0,
        disabled: 1
      })
    })

    it('returns degraded when at least one service is degraded and none unhealthy', () => {
      const summary = summarizeServiceStatuses(
        [
          makeItem('a', 'healthy'),
          makeItem('b', 'degraded'),
          makeItem('c', 'disabled')
        ],
        '2026-12-07T00:00:00.000Z',
        true
      )

      expect(summary.overallStatus).to.equal('degraded')
      expect(summary.cached).to.equal(true)
      expect(summary.counts.degraded).to.equal(1)
    })

    it('returns unhealthy when any service is unhealthy even if others are degraded', () => {
      const summary = summarizeServiceStatuses(
        [
          makeItem('a', 'healthy'),
          makeItem('b', 'degraded'),
          makeItem('c', 'unhealthy')
        ],
        '2026-12-07T00:00:00.000Z',
        false
      )

      expect(summary.overallStatus).to.equal('unhealthy')
      expect(summary.counts.unhealthy).to.equal(1)
    })
  })

  describe('createServiceStatusChecker', () => {
    it('caches results within TTL and refreshes when forceRefresh is true', async () => {
      let calls = 0
      const probes: ServiceProbe[] = [
        {
          id: 'db',
          name: 'DB',
          category: 'core',
          check: async () => {
            calls += 1
            return { status: 'healthy', message: `call-${calls}` }
          }
        }
      ]

      const check = createServiceStatusChecker({ probes, cacheTtlMs: 10_000 })

      const first = await check()
      expect(first.cached).to.equal(false)
      expect(first.services[0].message).to.equal('call-1')

      const second = await check()
      expect(second.cached).to.equal(true)
      expect(second.services[0].message).to.equal('call-1')
      expect(calls).to.equal(1)

      const third = await check({ forceRefresh: true })
      expect(third.cached).to.equal(false)
      expect(third.services[0].message).to.equal('call-2')
      expect(calls).to.equal(2)
    })

    it('isolates probe errors and timeouts as unhealthy without failing other probes', async () => {
      const probes: ServiceProbe[] = [
        {
          id: 'ok',
          name: 'OK Service',
          category: 'core',
          check: async () => ({ status: 'healthy', message: 'ok' })
        },
        {
          id: 'boom',
          name: 'Boom Service',
          category: 'conversion',
          check: async () => {
            throw new Error('connection refused')
          }
        },
        {
          id: 'slow',
          name: 'Slow Service',
          category: 'integration',
          timeoutMs: 25,
          check: async () =>
            await new Promise((resolve) =>
              setTimeout(() => resolve({ status: 'healthy', message: 'late' }), 200)
            )
        }
      ]

      const check = createServiceStatusChecker({ probes, cacheTtlMs: 0 })
      const summary = await check({ forceRefresh: true })

      expect(summary.overallStatus).to.equal('unhealthy')
      expect(summary.counts).to.deep.equal({
        total: 3,
        healthy: 1,
        degraded: 0,
        unhealthy: 2,
        disabled: 0
      })

      const byId = new Map(summary.services.map((s) => [s.id, s]))
      expect(byId.get('ok')?.status).to.equal('healthy')
      expect(byId.get('boom')?.status).to.equal('unhealthy')
      expect(byId.get('boom')?.message).to.equal('connection refused')
      expect(byId.get('slow')?.status).to.equal('unhealthy')
      expect(byId.get('slow')?.message).to.include('检测超时')
    })

    it('records history snapshots and respects minForceRefreshCooldownMs', async () => {
      let calls = 0
      const probes: ServiceProbe[] = [
        {
          id: 'api',
          name: 'API',
          category: 'core',
          check: async () => {
            calls += 1
            return { status: 'healthy', message: `run-${calls}` }
          }
        }
      ]

      const check = createServiceStatusChecker({
        probes,
        cacheTtlMs: 10_000,
        minForceRefreshCooldownMs: 5_000,
        maxHistoryPoints: 2
      })

      const first = await check()
      expect(first.cached).to.equal(false)
      expect(first.history).to.have.lengthOf(1)
      expect(first.history?.[0].services.api.status).to.equal('healthy')

      const second = await check({ forceRefresh: true })
      expect(second.cached).to.equal(true)
      expect(calls).to.equal(1)
      expect(second.history).to.have.lengthOf(1)
    })

    it('collects valid numeric system metrics', async () => {
      const metrics = await collectSystemMetrics()
      expect(metrics.cpu.coreCount).to.be.greaterThan(0)
      expect(metrics.cpu.usagePct).to.be.within(0, 100)
      expect(metrics.cpu.cores).to.have.lengthOf(metrics.cpu.coreCount)
      expect(metrics.memory.totalBytes).to.be.greaterThan(0)
      expect(metrics.memory.usagePct).to.be.within(0, 100)
      expect(metrics.uptimeSeconds).to.be.at.least(0)
    })
  })
})
