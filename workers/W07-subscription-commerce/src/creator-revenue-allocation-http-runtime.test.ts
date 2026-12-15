import { describe, expect, it, vi } from 'vitest'
import { CreatorRevenueAllocationError } from './creator-revenue-allocation-postgres.js'
import { handleCreatorRevenueAllocationRequest } from './creator-revenue-allocation-http-runtime.js'
import type { CreatorRevenueAllocationCommand, CreatorRevenueAllocationLifecycleCommand, CreatorRevenueAllocationRebuildCommand } from './creator-revenue-allocation-postgres.js'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'

const snapshot = {
  settlementCalculationId: 'calc_001', allocationVersion: 'alloc-v1', calculationVersion: 'calc-v1',
  agreementVersion: 'agreement-v1', licenseVersion: 'license-v1', pricingVersion: 'pricing-v1',
  royaltyRuleVersion: 'royalty-v1', commissionRuleVersion: 'commission-v1', reportingPeriod: 'MONTHLY',
  basisSnapshot: { basis: 'ORDER', scope: 'order:ord_001', sourceReference: 'order:ord_001' },
  rateSnapshot: { royaltyRuleVersion: 'royalty-v1', commissionRuleVersion: 'commission-v1' },
  participantsSnapshot: [{ partyRef: 'creator_001', shareType: 'PERCENTAGE', shareRate: '100/100',
    basis: 'Contract-defined basis', effectiveFrom: '2026-01-01T00:00:00Z', effectiveTo: null }],
  calculatedAt: '2026-12-10T00:00:00Z', currency: 'USD', payableBaseMinor: '10000',
  allocations: [{ allocationId: 'line_001', allocationVersion: 'alloc-v1', beneficiaryId: 'creator_001',
    ruleId: 'creator-rule-v1', amountMinor: '9000', currency: 'USD', reason: 'Contractual creator share',
    sourceReference: 'order:ord_001' }],
  retainedAmounts: [{ amountMinor: '1000', currency: 'USD', reason: 'Explicit retained amount', sourceReference: 'order:ord_001' }],
}
const command = { allocationId: 'cra_001', sourceType: 'ORDER' as const, sourceId: 'ord_001',
  sourceReference: 'order:ord_001', snapshot }
const headers = {
  'content-type': 'application/json',
  'X-LuckRead-Caller': 'W01',
  'X-LuckRead-Transport-Version': '1.0',
  'X-LuckRead-Correlation-Id': 'corr_pay007_001',
  'Idempotency-Key': 'order:ord_001:allocation:v1',
}
const requestAt = (path: string, body: unknown = command, overrides: Record<string,string> = {}) =>
  new Request('https://luckread-w07.internal' + path, {
    method: 'POST', headers: { ...headers, ...overrides }, body: JSON.stringify(body),
  })
const request = (body: unknown = command, overrides: Record<string,string> = {}) =>
  requestAt('/internal/creator-revenue-allocations', body, overrides)
const readRequest = (path: string, overrides: Record<string,string> = {}) => new Request('https://luckread-w07.internal' + path, {
  method: 'GET', headers: { 'X-LuckRead-Caller': 'W01', 'X-LuckRead-Transport-Version': '1.0', 'X-LuckRead-Correlation-Id': 'corr_pay007_read', 'X-LuckRead-Principal-User-Id': 'user_001', 'X-LuckRead-Principal-Layer': 'L3', 'X-LuckRead-Verified-Creator-Id': 'creator_001', ...overrides },
})
const pool = {} as W07WebhookPostgresPool
const deps = (overrides: Partial<Parameters<typeof handleCreatorRevenueAllocationRequest>[1]> = {}) => ({
  enabled: true,
  assertTransport: (req: Request) => {
    if (req.headers.get('X-LuckRead-Caller') !== 'W01' ||
        req.headers.get('X-LuckRead-Transport-Version') !== '1.0' ||
        !req.headers.get('X-LuckRead-Correlation-Id')) throw new Error('PERMISSION_DENIED')
  },
  applyRateLimit: vi.fn(async () => undefined),
  getPool: vi.fn(() => pool),
  requirePrincipal: vi.fn(() => 'user_001'),
  requireCreatorLayer: vi.fn(() => undefined),
  requireVerifiedCreatorId: vi.fn(() => 'creator_001'),
  record: vi.fn(async (_pool: W07WebhookPostgresPool, _command: CreatorRevenueAllocationCommand) => ({
    allocationId: 'cra_001', settlementCalculationId: 'calc_001', state: 'RECORDED' as const,
    replayed: false, beneficiaryLineCount: 1, retainedLineCount: 1,
  })),
  ...overrides,
})

describe('PAY-007 internal creator revenue allocation HTTP runtime', () => {

  it('serves only the verified creator-scoped allocation statement over the internal GET route', async () => {
    const getStatement = vi.fn(async (_pool: W07WebhookPostgresPool, allocationId: string, creatorId: string) => ({
      outcome: 'FOUND' as const,
      statement: { allocationId, creatorAmountMinor: '850', financialStatus: 'NOT_SETTLED' },
    } as never))
    const runtime = deps({ getStatement })
    const response = await handleCreatorRevenueAllocationRequest(
      readRequest('/internal/creator-revenue-allocations/cra_001/statement'), runtime,
    )
    expect(response?.status).toBe(200)
    expect(getStatement).toHaveBeenCalledWith(pool, 'cra_001', 'creator_001')
    expect(runtime.requirePrincipal).toHaveBeenCalledOnce()
    expect(runtime.requireCreatorLayer).toHaveBeenCalledOnce()
    const body = await response?.json() as { data?: Record<string, unknown> }
    expect(body.data).toMatchObject({ allocationId: 'cra_001', financialStatus: 'NOT_SETTLED' })
  })


  it('rejects a non-creator layer before querying the allocation statement', async () => {
    const getStatement = vi.fn()
    const runtime = deps({
      requireCreatorLayer: vi.fn(() => { throw Object.assign(new Error('PERMISSION_DENIED'), { status: 403 }) }),
      getStatement,
    })
    const response = await handleCreatorRevenueAllocationRequest(
      readRequest('/internal/creator-revenue-allocations/cra_001/statement'), runtime,
    )
    expect(response?.status).toBe(403)
    expect(getStatement).not.toHaveBeenCalled()
  })

  it('does not read a creator statement when browser credentials cross the W07 service boundary', async () => {
    const getStatement = vi.fn()
    const response = await handleCreatorRevenueAllocationRequest(
      readRequest('/internal/creator-revenue-allocations/cra_001/statement', { Cookie: 'session=unexpected' }),
      deps({ getStatement }),
    )
    expect(response?.status).toBe(403)
    expect(getStatement).not.toHaveBeenCalled()
  })


  it('does not expose a route outside the exact internal path', async () => {
    const response = await handleCreatorRevenueAllocationRequest(
      new Request('https://luckread-w07.internal/commerce/creator-revenue-allocations', { method: 'POST' }),
      deps(),
    )
    expect(response).toBeNull()
  })

  it('requires POST and an explicitly enabled feature flag', async () => {
    const wrongMethod = await handleCreatorRevenueAllocationRequest(
      new Request('https://luckread-w07.internal/internal/creator-revenue-allocations', { method: 'GET' }),
      deps(),
    )
    expect(wrongMethod?.status).toBe(405)
    const disabled = await handleCreatorRevenueAllocationRequest(request(), deps({ enabled: false }))
    expect(disabled?.status).toBe(503)
  })

  it('rejects browser credentials and malformed idempotency before persistence', async () => {
    const record = vi.fn()
    const cookie = await handleCreatorRevenueAllocationRequest(request(command, { Cookie: 'session=secret' }), deps({ record }))
    const auth = await handleCreatorRevenueAllocationRequest(request(command, { Authorization: 'Bearer token' }), deps({ record }))
    const missingKey = await handleCreatorRevenueAllocationRequest(request(command, { 'Idempotency-Key': '' }), deps({ record }))
    expect([cookie?.status, auth?.status, missingKey?.status]).toEqual([403, 403, 428])
    expect(record).not.toHaveBeenCalled()
  })

  it('rejects extra body fields and invalid source identity before persistence', async () => {
    const record = vi.fn()
    const extra = await handleCreatorRevenueAllocationRequest(request({ ...command, actorId: 'client-controlled' }), deps({ record }))
    const invalidSource = await handleCreatorRevenueAllocationRequest(request({ ...command, sourceType: 'REFUND' }), deps({ record }))
    expect([extra?.status, invalidSource?.status]).toEqual([400, 400])
    expect(record).not.toHaveBeenCalled()
  })

  it('persists only the pre-calculated snapshot and returns 201 for a new record', async () => {
    const runtime = deps()
    const response = await handleCreatorRevenueAllocationRequest(request(), runtime)
    expect(response?.status).toBe(201)
    expect(runtime.applyRateLimit).toHaveBeenCalledOnce()
    expect(runtime.getPool).toHaveBeenCalledOnce()
    expect(runtime.record).toHaveBeenCalledOnce()
    expect(runtime.record).toHaveBeenCalledWith(pool, {
      ...command, idempotencyKey: 'order:ord_001:allocation:v1',
    })
  })

  it('returns 200 for exact replay and 409 for changed idempotency payload', async () => {
    const replay = deps({ record: vi.fn(async () => ({
      allocationId: 'cra_001', settlementCalculationId: 'calc_001', state: 'RECORDED' as const,
      replayed: true, beneficiaryLineCount: 1, retainedLineCount: 1,
    })) })
    const replayResponse = await handleCreatorRevenueAllocationRequest(request(), replay)
    expect(replayResponse?.status).toBe(200)
    const conflict = deps({ record: vi.fn(async () => { throw new CreatorRevenueAllocationError('IDEMPOTENCY_CONFLICT', 409) }) })
    const conflictResponse = await handleCreatorRevenueAllocationRequest(request(), conflict)
    expect(conflictResponse?.status).toBe(409)
  })


  it('appends an idempotent REVOKED lifecycle event without changing the allocation snapshot', async () => {
    const revoke = vi.fn(async (_pool: W07WebhookPostgresPool, input: CreatorRevenueAllocationLifecycleCommand) => ({
      allocationId: input.allocationId, relatedAllocationId: null, state: 'REVOKED' as const, replayed: false,
    }))
    const runtime = deps({ revoke })
    const response = await handleCreatorRevenueAllocationRequest(
      requestAt('/internal/creator-revenue-allocations/cra_001/revoke', { reason: 'source correction' }), runtime,
    )
    expect(response?.status).toBe(201)
    expect(revoke).toHaveBeenCalledWith(pool, {
      allocationId: 'cra_001', reason: 'source correction', idempotencyKey: 'order:ord_001:allocation:v1',
    })
    const replay = deps({ revoke: vi.fn(async () => ({
      allocationId: 'cra_001', relatedAllocationId: null, state: 'REVOKED' as const, replayed: true,
    })) })
    const replayResponse = await handleCreatorRevenueAllocationRequest(
      requestAt('/internal/creator-revenue-allocations/cra_001/revoke', { reason: 'source correction' }), replay,
    )
    expect(replayResponse?.status).toBe(200)
  })

  it('atomically requests a replacement snapshot through the REBUILT lifecycle operation', async () => {
    const newAllocation = { allocationId: 'cra_002', sourceType: 'ORDER', sourceId: 'ord_001',
      sourceReference: 'order:ord_001', snapshot }
    const rebuild = vi.fn(async (_pool: W07WebhookPostgresPool, input: CreatorRevenueAllocationRebuildCommand) => ({
      allocationId: input.allocationId, relatedAllocationId: input.newAllocation.allocationId,
      state: 'REBUILT' as const, replayed: false,
    }))
    const runtime = deps({ rebuild })
    const response = await handleCreatorRevenueAllocationRequest(
      requestAt('/internal/creator-revenue-allocations/cra_001/rebuild', { reason: 'corrected source split', newAllocation }), runtime,
    )
    expect(response?.status).toBe(201)
    expect(rebuild).toHaveBeenCalledWith(pool, {
      allocationId: 'cra_001', reason: 'corrected source split',
      idempotencyKey: 'order:ord_001:allocation:v1', newAllocation,
    })
  })

  it('maps missing, already-lifecycled and source-mismatch errors to safe HTTP responses', async () => {
    const notFound = deps({ revoke: vi.fn(async () => { throw new CreatorRevenueAllocationError('ALLOCATION_NOT_FOUND', 404) }) })
    const missing = await handleCreatorRevenueAllocationRequest(
      requestAt('/internal/creator-revenue-allocations/cra_missing/revoke', { reason: 'no source' }), notFound,
    )
    expect(missing?.status).toBe(404)
    const already = deps({ revoke: vi.fn(async () => { throw new CreatorRevenueAllocationError('ALLOCATION_ALREADY_LIFECYCLED', 409) }) })
    const conflict = await handleCreatorRevenueAllocationRequest(
      requestAt('/internal/creator-revenue-allocations/cra_001/revoke', { reason: 'duplicate' }), already,
    )
    expect(conflict?.status).toBe(409)
    const mismatch = deps({ rebuild: vi.fn(async () => { throw new CreatorRevenueAllocationError('SOURCE_MISMATCH', 409) }) })
    const newAllocation = { allocationId: 'cra_002', sourceType: 'PAYMENT', sourceId: 'pay_002',
      sourceReference: 'payment:pay_002', snapshot }
    const sourceConflict = await handleCreatorRevenueAllocationRequest(
      requestAt('/internal/creator-revenue-allocations/cra_001/rebuild', { reason: 'bad source', newAllocation }), mismatch,
    )
    expect(sourceConflict?.status).toBe(409)
  })

  it('maps persistence outages without leaking database errors', async () => {
    const unavailable = deps({ record: vi.fn(async () => { throw new CreatorRevenueAllocationError('PERSISTENCE_FAILED', 503) }) })
    const response = await handleCreatorRevenueAllocationRequest(request(), unavailable)
    expect(response?.status).toBe(503)
    const payload = await response?.json() as { error?: { message?: string } }
    expect(payload.error?.message).toBe('creator revenue allocation service unavailable')
  })
})
