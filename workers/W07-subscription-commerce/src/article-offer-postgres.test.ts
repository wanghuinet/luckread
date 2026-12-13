import { describe, expect, it, vi } from 'vitest'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import {
  createArticleOfferDraftPostgres, getOwnedArticleOfferPostgres,
  reviseArticleOfferPostgres, publishArticleOfferPostgres,
  markArticleOfferRightsPendingPostgres, suspendArticleOfferPostgres, type ArticleOfferCommand,
} from './article-offer-postgres.js'

const command: ArticleOfferCommand = {
  actorId: 'creator_user_01',
  verifiedCreatorId: 'creator_user_01',
  idempotencyKey: 'article-offer-create-01',
  input: {
    contentId: 'content_01', creatorId: 'creator_user_01', ipId: 'ip_01', ipAuthoritySnapshotsJson: "[{\"territory\":\"SG\",\"snapshot\":{\"ip\":{\"ipId\":\"ip_01\"},\"disputeOpen\":false}},{\"territory\":\"US\",\"snapshot\":{\"ip\":{\"ipId\":\"ip_01\"},\"disputeOpen\":false}}]", contentVersion: 'content-v1',
    priceMinor: 499, currency: 'USD', territoryCodes: ['US', 'SG'],
  },
  now: '2026-12-04T10:00:00.000Z',
  requestId: 'request_01', correlationId: 'correlation_01',
}

const storedVersion = (overrides: Record<string, unknown> = {}) => ({
  offer_id: 'aof_test', offer_version: 1, content_id: 'content_01', creator_id: 'creator_user_01',
  content_version: 'content-v1', ip_id: 'ip_01', ip_authority_snapshots_json: "[{\"territory\":\"SG\",\"snapshot\":{\"ip\":{\"ipId\":\"ip_01\"},\"disputeOpen\":false}},{\"territory\":\"US\",\"snapshot\":{\"ip\":{\"ipId\":\"ip_01\"},\"disputeOpen\":false}}]", price_minor: 499, currency: 'USD', territory_codes_json: '["SG","US"]',
  rights_decision_id: null, rights_decision_version: null, price_decision_ref: null,
  created_by: 'creator_user_01', created_at: '2026-12-04T10:00:00.000Z', ...overrides,
})

function mockPool(handler: (sql: string, values: unknown[]) => Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }>) {
  const calls: Array<{ sql: string; values: unknown[] }> = []
  const query = vi.fn(async (sql: string, values: unknown[] = []) => {
    calls.push({ sql, values })
    return handler(sql, values)
  })
  const client = { query, release: vi.fn() }
  const pool = { query, connect: vi.fn(async () => client) } as unknown as W07WebhookPostgresPool
  return { pool, query, calls, client }
}

describe('W07 ArticleOffer PostgreSQL store', () => {
  it('creates a private draft, immutable v1 and idempotency receipt atomically', async () => {
    const f = mockPool(async (sql) => {
      if (sql.includes('FROM article_offer_idempotency_receipts')) return { rows: [] }
      return { rows: [], rowCount: 1 }
    })
    const result = await createArticleOfferDraftPostgres(f.pool, command)
    expect(result).toMatchObject({
      contentId: 'content_01', creatorId: 'creator_user_01', currentVersion: 1,
      status: 'DRAFT', version: 1, replayed: false,
      offer: { version: 1, priceMinor: 499, currency: 'USD', territoryCodes: ['SG', 'US'] },
    })
    expect(result.offerId).toMatch(/^aof_[a-f0-9]{64}$/)
    expect(f.calls.map(x => x.sql)).toEqual(expect.arrayContaining([
      expect.stringContaining('INSERT INTO article_offers'),
      expect.stringContaining('INSERT INTO article_offer_versions'),
      expect.stringContaining('INSERT INTO article_offer_audit'),
      expect.stringContaining('INSERT INTO article_offer_idempotency_receipts'),
      'COMMIT',
    ]))
    expect(f.client.release).toHaveBeenCalledOnce()
  })

  it('rejects an actor-supplied creator identity not independently verified by W03', async () => {
    const f = mockPool(async () => ({ rows: [] }))
    await expect(createArticleOfferDraftPostgres(f.pool, {
      ...command, verifiedCreatorId: 'different_creator',
    })).rejects.toMatchObject({ code: 'VALIDATION_FAILED', status: 400 })
    expect(f.pool.connect).not.toHaveBeenCalled()
  })

  it('rejects malformed price, currency and market input before opening a transaction', async () => {
    const f = mockPool(async () => ({ rows: [] }))
    await expect(createArticleOfferDraftPostgres(f.pool, {
      ...command, input: { ...command.input, priceMinor: 0 },
    })).rejects.toMatchObject({ code: 'VALIDATION_FAILED', status: 400 })
    await expect(createArticleOfferDraftPostgres(f.pool, {
      ...command, input: { ...command.input, currency: 'usd' },
    })).rejects.toMatchObject({ code: 'VALIDATION_FAILED', status: 400 })
    await expect(createArticleOfferDraftPostgres(f.pool, {
      ...command, input: { ...command.input, territoryCodes: ['SG', 'SG'] },
    })).rejects.toMatchObject({ code: 'VALIDATION_FAILED', status: 400 })
    expect(f.pool.connect).not.toHaveBeenCalled()
  })

  it('accepts the explicit WORLDWIDE territory scope without inventing a first market', async () => {
    const f = mockPool(async (sql) => {
      if (sql.includes('FROM article_offer_idempotency_receipts')) return { rows: [] }
      return { rows: [], rowCount: 1 }
    })
    const result = await createArticleOfferDraftPostgres(f.pool, {
      ...command, idempotencyKey: 'article-offer-worldwide-01',
      input: { ...command.input, territoryCodes: ['WORLDWIDE'] },
    })
    expect(result.offer.territoryCodes).toEqual(['WORLDWIDE'])
  })

  it('replays the original result when the same idempotency key and payload are repeated', async () => {
    const f = mockPool(async (sql) => {
      if (sql.includes('FROM article_offer_idempotency_receipts')) {
        return { rows: [{ request_fingerprint: await (async () => {
          const bytes = new TextEncoder().encode(JSON.stringify({
            contentId: 'content_01', creatorId: 'creator_user_01', ipId: 'ip_01',
            ipAuthoritySnapshotsJson: command.input.ipAuthoritySnapshotsJson, contentVersion: 'content-v1',
            priceMinor: 499, currency: 'USD', territoryCodes: ['SG', 'US'],
          }))
          const digest = await crypto.subtle.digest('SHA-256', bytes)
          return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
        })(), offer_id: 'aof_eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee', offer_version: 1 }] }
      }
      if (sql.includes('FROM article_offers WHERE offer_id=$1')) return { rows: [{
        offer_id: 'aof_eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee', content_id: 'content_01', creator_id: 'creator_user_01',
        current_version: 1, status: 'RIGHTS_PENDING', version: 2, created_by: 'creator_user_01',
        created_at: command.now, updated_at: command.now,
      }] }
      if (sql.includes('FROM article_offer_versions')) return { rows: [storedVersion({ offer_id: 'aof_eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee' })] }
      return { rows: [] }
    })
    const result = await createArticleOfferDraftPostgres(f.pool, command)
    expect(result.offerId).toBe('aof_eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee')
    expect(result.replayed).toBe(true)
    expect(f.calls.some(x => x.sql.includes('INSERT INTO article_offers'))).toBe(false)
    expect(f.calls).toContainEqual({ sql: 'COMMIT', values: [] })
  })

  it('uses creator ownership and hides offers belonging to another creator', async () => {
    const f = mockPool(async (sql) => sql.includes('FROM article_offers')
      ? { rows: [] } : { rows: [] })
    await expect(getOwnedArticleOfferPostgres(f.pool, 'other_creator', 'aof_test'))
      .rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND', status: 404 })
  })

  it('appends a new immutable version only when the expected aggregate version matches', async () => {
    const f = mockPool(async (sql) => {
      if (sql.includes('FOR UPDATE')) return { rows: [{
        offer_id: 'aof_test', content_id: 'content_01', creator_id: 'creator_user_01',
        current_version: 1, status: 'DRAFT', version: 1, created_by: 'creator_user_01',
        created_at: command.now,
      }] }
      if (sql.includes('FROM article_offer_versions v')) {
        return { rows: [storedVersion({ offer_version: 2, content_version: 'content-v2', price_minor: 599 })] }
      }
      return { rows: [], rowCount: 1 }
    })
    const result = await reviseArticleOfferPostgres(f.pool, {
      actorId: 'operator_user_01', verifiedCreatorId: 'creator_user_01',
      offerId: 'aof_test', expectedVersion: 1,
      input: { contentVersion: 'content-v2', ipId: 'ip_01', ipAuthoritySnapshotsJson: command.input.ipAuthoritySnapshotsJson, priceMinor: 599, currency: 'USD', territoryCodes: ['US'] },
      now: '2026-12-04T11:00:00.000Z', requestId: 'request_02', correlationId: 'correlation_02',
    })
    expect(result).toMatchObject({
      currentVersion: 2, version: 2, status: 'DRAFT',
      offer: { version: 2, contentVersion: 'content-v2', priceMinor: 599 },
    })
    expect(f.calls.some(x => x.sql.includes('INSERT INTO article_offer_versions'))).toBe(true)
    expect(f.calls.some(x => x.sql.includes('UPDATE article_offers'))).toBe(true)
    expect(f.calls.some(x => x.sql === 'COMMIT')).toBe(true)
  })

  it('rejects stale revision and rolls back without appending a version', async () => {
    const f = mockPool(async (sql) => sql.includes('FOR UPDATE')
      ? { rows: [{ offer_id: 'aof_test', content_id: 'content_01', creator_id: 'creator_user_01',
          current_version: 2, status: 'DRAFT', version: 2, created_by: 'creator_user_01',
          created_at: command.now }] }
      : { rows: [] })
    await expect(reviseArticleOfferPostgres(f.pool, {
      actorId: 'operator_user_01', verifiedCreatorId: 'creator_user_01',
      offerId: 'aof_test', expectedVersion: 1,
      input: { contentVersion: 'content-v2', ipId: 'ip_01', ipAuthoritySnapshotsJson: command.input.ipAuthoritySnapshotsJson, priceMinor: 599, currency: 'USD', territoryCodes: ['US'] },
      now: '2026-12-04T11:00:00.000Z', requestId: 'request_02', correlationId: 'correlation_02',
    })).rejects.toMatchObject({ code: 'PRECONDITION_FAILED', status: 412 })
    expect(f.calls.some(x => x.sql.includes('INSERT INTO article_offer_versions'))).toBe(false)
    expect(f.calls.some(x => x.sql === 'ROLLBACK')).toBe(true)
  })
})


describe('W07 ArticleOffer rights-pending and suspension lifecycle', () => {
  it('moves a draft to RIGHTS_PENDING and records the exact W06 request reference', async () => {
    const f = mockPool(async (sql) => {
      if (sql.includes('FROM article_offers WHERE offer_id=$1 FOR UPDATE')) return { rows: [{
        offer_id: 'aof_test', content_id: 'content_01', creator_id: 'creator_user_01',
        current_version: 1, status: 'DRAFT', version: 1, created_by: 'creator_user_01',
        created_at: command.now, updated_at: command.now,
      }] }
      if (sql.includes('FROM article_offer_versions v')) return { rows: [storedVersion()] }
      return { rows: [], rowCount: 1 }
    })
    const result = await markArticleOfferRightsPendingPostgres(f.pool, {
      actorId: 'creator_user_01', verifiedCreatorId: 'creator_user_01',
      offerId: 'aof_test', expectedVersion: 1, rightsRequestId: 'rlrq_' + 'a'.repeat(32),
      now: '2026-12-04T11:00:00.000Z', requestId: 'request_rights', correlationId: 'correlation_rights',
    })
    expect(result).toMatchObject({ status: 'RIGHTS_PENDING', version: 2, currentVersion: 1, replayed: false })
    expect(f.calls.some(x => x.sql.includes("SET status='RIGHTS_PENDING'"))).toBe(true)
    expect(f.calls.some(x => x.sql.includes("'RIGHTS_SUBMITTED'"))).toBe(true)
    expect(f.calls.some(x => x.sql === 'COMMIT')).toBe(true)
  })

  it('suspends an active offer with CAS, immutable audit and idempotency receipt', async () => {
    const f = mockPool(async (sql) => {
      if (sql.includes('FROM article_offer_idempotency_receipts')) return { rows: [] }
      if (sql.includes('FROM article_offers WHERE offer_id=$1 FOR UPDATE')) return { rows: [{
        offer_id: 'aof_test', content_id: 'content_01', creator_id: 'creator_user_01',
        current_version: 2, status: 'ACTIVE', version: 3, created_by: 'creator_user_01',
        created_at: command.now,
      }] }
      if (sql.includes('FROM article_offer_versions v')) return { rows: [storedVersion({
        offer_version: 2, rights_decision_id: 'rld_approved_123456', rights_decision_version: 4,
      })] }
      return { rows: [], rowCount: 1 }
    })
    const result = await suspendArticleOfferPostgres(f.pool, {
      actorId: 'creator_user_01', verifiedCreatorId: 'creator_user_01',
      offerId: 'aof_test', expectedVersion: 3, idempotencyKey: 'suspend-article-01',
      reasonCode: 'CREATOR_REQUEST', now: '2026-12-04T12:00:00.000Z',
      requestId: 'request_suspend', correlationId: 'correlation_suspend',
    })
    expect(result).toMatchObject({ status: 'SUSPENDED', version: 4, currentVersion: 2, replayed: false })
    expect(f.calls.some(x => x.sql.includes("SET status='SUSPENDED'"))).toBe(true)
    expect(f.calls.some(x => x.sql.includes("'SUSPENDED','ACTIVE','SUSPENDED'"))).toBe(true)
    expect(f.calls.some(x => x.sql.includes('INSERT INTO article_offer_idempotency_receipts'))).toBe(true)
    expect(f.calls.some(x => x.sql === 'COMMIT')).toBe(true)
  })

  it('rejects stale suspension without writing an audit event', async () => {
    const f = mockPool(async (sql) => {
      if (sql.includes('FROM article_offer_idempotency_receipts')) return { rows: [] }
      if (sql.includes('FOR UPDATE')) return { rows: [{
        offer_id: 'aof_test', content_id: 'content_01', creator_id: 'creator_user_01',
        current_version: 2, status: 'ACTIVE', version: 4, created_by: 'creator_user_01',
        created_at: command.now,
      }] }
      return { rows: [] }
    })
    await expect(suspendArticleOfferPostgres(f.pool, {
      actorId: 'creator_user_01', verifiedCreatorId: 'creator_user_01',
      offerId: 'aof_test', expectedVersion: 3, idempotencyKey: 'suspend-article-02',
      reasonCode: 'CREATOR_REQUEST', now: '2026-12-04T12:00:00.000Z',
      requestId: 'request_suspend', correlationId: 'correlation_suspend',
    })).rejects.toMatchObject({ code: 'PRECONDITION_FAILED', status: 412 })
    expect(f.calls.some(x => x.sql.includes('INSERT INTO article_offer_audit'))).toBe(false)
    expect(f.calls.some(x => x.sql === 'ROLLBACK')).toBe(true)
  })
})

describe('W07 ArticleOffer rights-gated publication', () => {
  const publishDraft = {
    offer_id: 'aof_ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff', offer_version: 1, content_id: 'content_01', creator_id: 'creator_user_01',
    content_version: '7', ip_id: 'ip_01', ip_authority_snapshots_json: "[{\"territory\":\"SG\",\"snapshot\":{\"ip\":{\"ipId\":\"ip_01\"},\"disputeOpen\":false}},{\"territory\":\"US\",\"snapshot\":{\"ip\":{\"ipId\":\"ip_01\"},\"disputeOpen\":false}}]", price_minor: 499, currency: 'USD', territory_codes_json: '["SG","US"]',
    rights_decision_id: null, rights_decision_version: null, price_decision_ref: null,
    created_by: 'creator_user_01', created_at: '2026-12-04T10:00:00.000Z',
  }
  const aggregate = {
    offer_id: 'aof_ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff', content_id: 'content_01', creator_id: 'creator_user_01',
    current_version: 1, status: 'RIGHTS_PENDING', version: 2, created_by: 'creator_user_01',
    created_at: '2026-12-04T10:00:00.000Z',
  }
  const publishCommand = (pool: W07WebhookPostgresPool, w06: { fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> }) => ({
    pool, w06, actorId: 'creator_user_01', verifiedCreatorId: 'creator_user_01',
    offerId: 'aof_ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff', expectedVersion: 2, idempotencyKey: 'publish-article-01', now: '2026-12-04T11:00:00.000Z',
    requestId: 'request_publish', correlationId: 'correlation_publish',
  })

  it('requires the same exact approved W06 decision for every territory and appends a rights-bound version', async () => {
    const calls: Array<{ sql: string; values: unknown[] }> = []
    const client = {
      query: vi.fn(async (sql: string, values: unknown[] = []) => {
        calls.push({ sql, values })
        if (sql.includes('FROM article_offers WHERE offer_id=$1 FOR UPDATE')) return { rows: [aggregate] }
        if (sql.includes('FROM article_offer_versions v')) return { rows: [publishDraft] }
        return { rows: [], rowCount: 1 }
      }),
      release: vi.fn(),
    }
    const pool = { query: vi.fn(), connect: vi.fn(async () => client) } as unknown as W07WebhookPostgresPool
    const w06 = { fetch: vi.fn(async (input: RequestInfo | URL) => {
      const body = await new Request(input).json() as Record<string, unknown>
      return Response.json({ data: {
        verified: true, decisionId: 'rld_approved_123456', requestVersion: 2,
        workRef: 'content_01', contentVersion: 7, licensorRef: 'creator_user_01',
        useCase: 'SINGLE_ARTICLE_SALE', territoryCode: body.territoryCode,
      } })
    }) }
    const result = await publishArticleOfferPostgres(publishCommand(pool, w06))
    expect(result).toMatchObject({
      currentVersion: 2, version: 4, status: 'ACTIVE',
      offer: { version: 2, rightsDecisionId: 'rld_approved_123456', rightsDecisionVersion: 2 },
    })
    expect(w06.fetch).toHaveBeenCalledTimes(2)
    const insert = calls.find(call => call.sql.includes('INSERT INTO article_offer_versions'))
    expect(insert?.values).toContain('rld_approved_123456')
    expect(insert?.values).toContain(2)
    expect(calls.some(call => call.sql.includes("status='READY_TO_PUBLISH'"))).toBe(true)
    expect(calls.some(call => call.sql.includes("'RIGHTS_APPROVED'"))).toBe(true)
    expect(calls.some(call => call.sql.includes("status='ACTIVE'"))).toBe(true)
    expect(client.release).toHaveBeenCalledOnce()
  })

  it('replays a published offer without re-verifying or appending another version', async () => {
    const key = 'publish-article-01'
    const hash = async (value: string) => {
      const bytes = new TextEncoder().encode(value)
      const digest = await crypto.subtle.digest('SHA-256', bytes)
      return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
    }
    const fingerprint = await hash(JSON.stringify({ offerId: 'aof_ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff', expectedVersion: 2 }))
    const keyHash = await hash(key)
    const calls: string[] = []
    const client = {
      query: vi.fn(async (sql: string) => {
        calls.push(sql)
        if (sql.includes('FROM article_offer_idempotency_receipts')) return { rows: [{
          request_fingerprint: fingerprint, offer_id: 'aof_ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff', offer_version: 2,
          response_json: { status: 'ACTIVE', version: 3, currentVersion: 2 },
        }] }
        if (sql.includes('FROM article_offers WHERE offer_id=$1')) return { rows: [{
          offer_id: 'aof_ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff', content_id: 'content_01', creator_id: 'creator_user_01',
          current_version: 2, status: 'ACTIVE', version: 3, created_by: 'creator_user_01',
          created_at: '2026-12-04T10:00:00.000Z', updated_at: '2026-12-04T11:00:00.000Z',
        }] }
        if (sql.includes('FROM article_offer_versions v')) return { rows: [storedVersion({
          offer_id: 'aof_ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff', offer_version: 2,
          rights_decision_id: 'rld_approved_123456', rights_decision_version: 2,
        })] }
        return { rows: [], rowCount: 1 }
      }),
      release: vi.fn(),
    }
    const pool = { query: vi.fn(), connect: vi.fn(async () => client) } as unknown as W07WebhookPostgresPool
    const w06 = { fetch: vi.fn(async () => { throw new Error('replay must not call W06') }) }
    const result = await publishArticleOfferPostgres({
      ...publishCommand(pool, w06), idempotencyKey: key,
    })
    expect(result).toMatchObject({ status: 'ACTIVE', version: 3, currentVersion: 2, replayed: true })
    expect(w06.fetch).not.toHaveBeenCalled()
    expect(calls.some(sql => sql.includes('INSERT INTO article_offer_versions'))).toBe(false)
    expect(calls).toContain('COMMIT')
    expect(keyHash).toHaveLength(64)
  })

  it('fails closed when one territory has no current approved decision', async () => {
    const calls: Array<{ sql: string; values: unknown[] }> = []
    const client = {
      query: vi.fn(async (sql: string, values: unknown[] = []) => {
        calls.push({ sql, values })
        if (sql.includes('FROM article_offers WHERE offer_id=$1 FOR UPDATE')) return { rows: [aggregate] }
        if (sql.includes('FROM article_offer_versions v')) return { rows: [publishDraft] }
        return { rows: [], rowCount: 1 }
      }),
      release: vi.fn(),
    }
    const pool = { query: vi.fn(), connect: vi.fn(async () => client) } as unknown as W07WebhookPostgresPool
    const w06 = { fetch: vi.fn(async () => Response.json({ data: { verified: false, reason: 'NO_CURRENT_APPROVED_DECISION' } })) }
    await expect(publishArticleOfferPostgres(publishCommand(pool, w06))).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED', status: 412,
    })
    expect(calls.some(call => call.sql.includes('INSERT INTO article_offer_versions'))).toBe(false)
    expect(calls.some(call => call.sql === 'ROLLBACK')).toBe(true)
  })

  it('rejects different per-territory decision identities because one immutable version stores one decision', async () => {
    const calls: Array<{ sql: string; values: unknown[] }> = []
    const client = {
      query: vi.fn(async (sql: string, values: unknown[] = []) => {
        calls.push({ sql, values })
        if (sql.includes('FROM article_offers WHERE offer_id=$1 FOR UPDATE')) return { rows: [aggregate] }
        if (sql.includes('FROM article_offer_versions v')) return { rows: [publishDraft] }
        return { rows: [], rowCount: 1 }
      }),
      release: vi.fn(),
    }
    const pool = { query: vi.fn(), connect: vi.fn(async () => client) } as unknown as W07WebhookPostgresPool
    let count = 0
    const w06 = { fetch: vi.fn(async (input: RequestInfo | URL) => {
      const body = await new Request(input).json() as Record<string, unknown>
      count++
      return Response.json({ data: {
        verified: true, decisionId: count === 1 ? 'rld_first_123456' : 'rld_second_123456',
        requestVersion: 2, workRef: 'content_01', contentVersion: 7,
        licensorRef: 'creator_user_01', useCase: 'SINGLE_ARTICLE_SALE',
        territoryCode: body.territoryCode,
      } })
    }) }
    await expect(publishArticleOfferPostgres(publishCommand(pool, w06))).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED', status: 412,
    })
    expect(calls.some(call => call.sql.includes('INSERT INTO article_offer_versions'))).toBe(false)
  })

  it('rejects stale aggregate versions before requesting rights verification', async () => {
    const client = {
      query: vi.fn(async (sql: string) => sql.includes('FROM article_offers WHERE offer_id=$1 FOR UPDATE')
        ? { rows: [{ ...aggregate, version: 3 }] } : { rows: [] }),
      release: vi.fn(),
    }
    const pool = { query: vi.fn(), connect: vi.fn(async () => client) } as unknown as W07WebhookPostgresPool
    const w06 = { fetch: vi.fn(async () => Response.json({ data: { verified: true } })) }
    await expect(publishArticleOfferPostgres(publishCommand(pool, w06))).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED', status: 412,
    })
    expect(w06.fetch).not.toHaveBeenCalled()
  })
})
