import { describe, expect, it, vi } from 'vitest'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import {
  createArticleOfferDraftPostgres, getOwnedArticleOfferPostgres,
  reviseArticleOfferPostgres, type ArticleOfferCommand,
} from './article-offer-postgres.js'

const command: ArticleOfferCommand = {
  actorId: 'creator_user_01',
  verifiedCreatorId: 'creator_user_01',
  idempotencyKey: 'article-offer-create-01',
  input: {
    contentId: 'content_01', creatorId: 'creator_user_01', contentVersion: 'content-v1',
    priceMinor: 499, currency: 'USD', territoryCodes: ['US', 'SG'],
  },
  now: '2026-12-04T10:00:00.000Z',
  requestId: 'request_01', correlationId: 'correlation_01',
}

const storedVersion = (overrides: Record<string, unknown> = {}) => ({
  offer_id: 'aof_test', offer_version: 1, content_id: 'content_01', creator_id: 'creator_user_01',
  content_version: 'content-v1', price_minor: 499, currency: 'USD', territory_codes_json: '["SG","US"]',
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

  it('replays the original result when the same idempotency key and payload are repeated', async () => {
    const f = mockPool(async (sql) => {
      if (sql.includes('FROM article_offer_idempotency_receipts')) {
        return { rows: [{ request_fingerprint: await (async () => {
          const bytes = new TextEncoder().encode(JSON.stringify({
            contentId: 'content_01', creatorId: 'creator_user_01', contentVersion: 'content-v1',
            priceMinor: 499, currency: 'USD', territoryCodes: ['SG', 'US'],
          }))
          const digest = await crypto.subtle.digest('SHA-256', bytes)
          return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
        })(), offer_id: 'aof_existing', offer_version: 1 }] }
      }
      if (sql.includes('FROM article_offers WHERE offer_id=$1')) return { rows: [{
        offer_id: 'aof_existing', content_id: 'content_01', creator_id: 'creator_user_01',
        current_version: 1, status: 'DRAFT', version: 1, created_by: 'creator_user_01',
        created_at: command.now, updated_at: command.now,
      }] }
      if (sql.includes('FROM article_offer_versions WHERE offer_id=$1')) return { rows: [storedVersion({ offer_id: 'aof_existing' })] }
      return { rows: [] }
    })
    const result = await createArticleOfferDraftPostgres(f.pool, command)
    expect(result.offerId).toBe('aof_existing')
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
      if (sql.includes('FROM article_offer_versions v JOIN article_offers')) {
        return { rows: [storedVersion({ offer_version: 2, content_version: 'content-v2', price_minor: 599 })] }
      }
      return { rows: [], rowCount: 1 }
    })
    const result = await reviseArticleOfferPostgres(f.pool, {
      actorId: 'operator_user_01', verifiedCreatorId: 'creator_user_01',
      offerId: 'aof_test', expectedVersion: 1,
      input: { contentVersion: 'content-v2', priceMinor: 599, currency: 'USD', territoryCodes: ['US'] },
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
      input: { contentVersion: 'content-v2', priceMinor: 599, currency: 'USD', territoryCodes: ['US'] },
      now: '2026-12-04T11:00:00.000Z', requestId: 'request_02', correlationId: 'correlation_02',
    })).rejects.toMatchObject({ code: 'PRECONDITION_FAILED', status: 412 })
    expect(f.calls.some(x => x.sql.includes('INSERT INTO article_offer_versions'))).toBe(false)
    expect(f.calls.some(x => x.sql === 'ROLLBACK')).toBe(true)
  })
})
