import { describe, expect, it, vi } from 'vitest'
import type { W06ModerationPostgresPool } from './moderation-postgres-pool.js'
import { createPostgresMerchantMarketReviewStore, MerchantMarketReviewStoreError, type MerchantMarketReviewCommand } from './merchant-market-review-store-postgres.js'

const command = (overrides: Partial<MerchantMarketReviewCommand> = {}): MerchantMarketReviewCommand => ({
  reviewRequestId: 'mmr_request_01',
  reviewerUserId: 'admin_user_01',
  reviewerLayer: 'L7',
  reviewerScope: 'platform',
  decisionId: 'mmrd_decision_01',
  outcome: 'APPROVED',
  reasonCode: 'MARKET_VERIFIED',
  evidenceRefs: ['evidence:merchant:01'],
  expectedVersion: 1,
  ifMatch: '"1"',
  idempotencyKey: 'market-review-key-01',
  requestHash: 'a'.repeat(64),
  requestId: 'req_market_review_01',
  correlationId: 'market-review-correlation',
  effectiveAt: '2026-12-01T00:00:00.000Z',
  expiresAt: null,
  now: '2026-12-01T00:00:00.000Z',
  idempotencyExpiresAt: '2026-12-02T00:00:00.000Z',
  ...overrides,
  it('lists only pending and needs-information review requests from the authoritative queue', async () => {
    const query = vi.fn(async () => ({
      rows: [{
        review_request_id:'mmr_queue_01',merchant_id:'mrc_01',creator_id:'creator_01',market_code:'US-CA',
        association_version:'2',declaration_version:'1',policy_version:'policy_us_ca_v1',
        status:'PENDING',evidence_refs_json:['evidence:01'],
        created_at:new Date('2026-12-01T00:00:00.000Z'),updated_at:new Date('2026-12-01T00:00:00.000Z'),version:'1',
      }],
      rowCount:1,
    }))
    const pool = { query, connect: vi.fn() } as unknown as W06ModerationPostgresPool
    const store = createPostgresMerchantMarketReviewStore(pool)
    await expect(store.listPending(25)).resolves.toMatchObject([{
      reviewRequestId:'mmr_queue_01',merchantId:'mrc_01',marketCode:'US-CA',
      associationVersion:2,declarationVersion:1,status:'PENDING',evidenceRefs:['evidence:01'],version:1,
    }])
    expect(query).toHaveBeenCalledWith(expect.stringContaining("status IN ('PENDING','NEEDS_INFORMATION')"),[25])
  })

  it('rejects an unbounded merchant market review queue limit', async () => {
    const query = vi.fn()
    const pool = { query, connect: vi.fn() } as unknown as W06ModerationPostgresPool
    const store = createPostgresMerchantMarketReviewStore(pool)
    await expect(store.listPending(500)).rejects.toMatchObject({code:'VALIDATION_FAILED',status:400})
    expect(query).not.toHaveBeenCalled()
  })

})

function poolFor(input: { applicantUserId?: string; idempotency?: Record<string, unknown> } = {}) {
  const statements: string[] = []
  const client = {
    query: vi.fn(async (sql: string) => {
      statements.push(sql)
      if (sql.startsWith('SELECT review_request_id')) return {
        rows: [{
          review_request_id: 'mmr_request_01', merchant_id: 'mrc_01', creator_id: 'creator_01',
          market_code: 'US-CA', association_version: 2, declaration_version: 1,
          policy_version: 'policy_us_ca_v1', applicant_user_id: input.applicantUserId ?? 'creator_user_01',
          status: 'PENDING', version: 1,
        }],
        rowCount: 1,
      }
      if (sql.startsWith('SELECT request_hash')) return {
        rows: input.idempotency ? [input.idempotency] : [],
        rowCount: input.idempotency ? 1 : 0,
      }
      if (sql.startsWith('UPDATE merchant_market_review_requests')) return { rows: [], rowCount: 1 }
      return { rows: [], rowCount: 1 }
    }),
    release: vi.fn(),
  }
  const pool = {
    query: vi.fn(),
    connect: vi.fn(async () => client),
  } as unknown as W06ModerationPostgresPool
  return { pool, client, statements }
}

describe('W06 merchant market review PostgreSQL store', () => {
  it('rejects applicant self-review before any decision or audit write', async () => {
    const fixture = poolFor({ applicantUserId: 'admin_user_01' })
    const store = createPostgresMerchantMarketReviewStore(fixture.pool)
    await expect(store.decide(command())).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
      status: 403,
    } satisfies Partial<MerchantMarketReviewStoreError>)
    expect(fixture.statements.some((sql) => sql.startsWith('INSERT INTO merchant_market_review_decisions'))).toBe(false)
    expect(fixture.statements.some((sql) => sql.startsWith('INSERT INTO audit_events'))).toBe(false)
    expect(fixture.client.release).toHaveBeenCalledOnce()
  })

  it('commits decision, request state, audit and idempotency in one transaction', async () => {
    const fixture = poolFor()
    const store = createPostgresMerchantMarketReviewStore(fixture.pool)
    await expect(store.decide(command())).resolves.toMatchObject({
      reviewRequestId: 'mmr_request_01',
      decisionId: 'mmrd_decision_01',
      outcome: 'APPROVED',
      version: 2,
      replayed: false,
    })
    expect(fixture.statements[0]).toBe('BEGIN')
    expect(fixture.statements).toContain('COMMIT')
    expect(fixture.statements.some((sql) => sql.startsWith('INSERT INTO merchant_market_review_decisions'))).toBe(true)
    expect(fixture.statements.some((sql) => sql.startsWith('UPDATE merchant_market_review_requests'))).toBe(true)
    expect(fixture.statements.some((sql) => sql.startsWith('INSERT INTO audit_events'))).toBe(true)
    expect(fixture.statements.some((sql) => sql.startsWith('INSERT INTO merchant_market_review_idempotency'))).toBe(true)
    expect(fixture.client.release).toHaveBeenCalledOnce()
  })

  it('replays an exact idempotent decision without appending another decision', async () => {
    const stored = {
      request_hash: 'a'.repeat(64),
      response_json: JSON.stringify({
        reviewRequestId: 'mmr_request_01', decisionId: 'mmrd_decision_original',
        outcome: 'APPROVED', version: 2, effectiveAt: '2026-12-01T00:00:00.000Z',
      }),
      expires_at: '2026-12-02T00:00:00.000Z',
    }
    const fixture = poolFor({ idempotency: stored })
    const store = createPostgresMerchantMarketReviewStore(fixture.pool)
    await expect(store.decide(command())).resolves.toMatchObject({
      decisionId: 'mmrd_decision_original',
      replayed: true,
    })
    expect(fixture.statements.some((sql) => sql.startsWith('INSERT INTO merchant_market_review_decisions'))).toBe(false)
    expect(fixture.statements).toContain('COMMIT')
  })

  it('rejects stale If-Match and expectedVersion before writing a decision', async () => {
    const fixture = poolFor()
    const store = createPostgresMerchantMarketReviewStore(fixture.pool)
    await expect(store.decide(command({ ifMatch: '"2"' }))).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      status: 412,
    })
    expect(fixture.statements.some((sql) => sql.startsWith('INSERT INTO merchant_market_review_decisions'))).toBe(false)
  })
})
