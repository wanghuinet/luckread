import { describe, expect, it, vi } from 'vitest'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import {
  createJurisdictionPolicyDraftPostgres,
  JurisdictionPolicyRegistryError,
  type CreateJurisdictionPolicyDraftInput,
} from './jurisdiction-policy-registry-postgres.js'

const input: CreateJurisdictionPolicyDraftInput = {
  policyId: 'jpv_abcdefghijkl',
  marketCode: 'SG',
  productType: 'SUBSCRIPTION',
  transactionType: 'INITIAL',
  taxCollectionRole: 'REQUIRES_REVIEW',
  taxClassificationRef: 'tax-classification:pending-review',
  consumerPolicyRef: 'consumer-policy:pending-review',
  sourceReferences: [{
    sourceType: 'REGULATOR_GUIDANCE',
    jurisdiction: 'SG',
    title: 'Official regulator guidance',
    url: 'https://example.gov.sg/guidance',
    provision: 'Section 1',
    retrievedAt: '2026-12-01T00:00:00.000Z',
  }],
  effectiveFrom: '2027-01-01T00:00:00.000Z',
  effectiveUntil: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  actorUserId: 'admin_01',
  requestId: 'req_123456789',
}

function poolWith(options: { latest?: number; failAudit?: boolean; existingPolicy?: { policy_version: number; policy_hash: string; status: string } } = {}) {
  const calls: Array<{ sql: string; values?: unknown[] }> = []
  const query = vi.fn(async (sql: string, values?: unknown[]) => {
    calls.push({ sql, values })
    if (sql.includes('WHERE policy_id=$1')) return { rows: options.existingPolicy ? [options.existingPolicy] : [], rowCount: options.existingPolicy ? 1 : 0 }\n    if (sql.includes('SELECT policy_version')) {
      return { rows: options.latest === undefined ? [] : [{ policy_version: options.latest }], rowCount: options.latest === undefined ? 0 : 1 }
    }
    if (options.failAudit && sql.includes('INSERT INTO audit_events')) throw new Error('audit write failed')
    return { rows: [], rowCount: 1 }
  })
  const client = { query, release: vi.fn() }
  const pool = { query, connect: vi.fn(async () => client) } as unknown as W07WebhookPostgresPool
  return { pool, query, calls, client }
}

describe('W07 jurisdiction policy registry draft persistence', () => {
  it('creates the next immutable DRAFT version and audits it in the same transaction', async () => {
    const f = poolWith({ latest: 4 })
    const result = await createJurisdictionPolicyDraftPostgres(f.pool, input)

    expect(result).toEqual({
      policyId: input.policyId,
      marketCode: 'SG',
      productType: 'SUBSCRIPTION',
      transactionType: 'INITIAL',
      policyVersion: 5,
      policyHash: expect.stringMatching(/^[a-f0-9]{64}$/),
      status: 'DRAFT',
      replayed: false,
    })
    expect(f.calls.map((call) => call.sql)).toEqual(expect.arrayContaining([
      'BEGIN',
      'SELECT pg_advisory_xact_lock(hashtext($1))',
      expect.stringContaining('INSERT INTO jurisdiction_policy_versions'),
      expect.stringContaining('INSERT INTO audit_events'),
      'COMMIT',
    ]))
    expect(f.client.release).toHaveBeenCalledOnce()
    const insert = f.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO jurisdiction_policy_versions'))
    expect(insert?.[0]).toContain('policy_hash')
    expect(insert?.[1]).toContain('REQUIRES_REVIEW')
    expect(insert?.[1]?.[5]).toMatch(/^[a-f0-9]{64}$/)
  })

  it('hashes the complete canonical policy payload and changes the hash when policy content changes', async () => {
    const first = await createJurisdictionPolicyDraftPostgres(poolWith().pool, input)
    const replayShape = await createJurisdictionPolicyDraftPostgres(poolWith().pool, input)
    const changed = await createJurisdictionPolicyDraftPostgres(poolWith().pool, {
      ...input,
      consumerPolicyRef: 'consumer-policy:version-2',
    })
    expect(first.policyHash).toMatch(/^[a-f0-9]{64}$/)
    expect(replayShape.policyHash).toBe(first.policyHash)
    expect(changed.policyHash).not.toBe(first.policyHash)
  })

  it('replays the exact same immutable draft by policy ID without a second insert or audit', async () => {
    const firstPool = poolWith()
    const first = await createJurisdictionPolicyDraftPostgres(firstPool.pool, input)
    const retryPool = poolWith({ existingPolicy: {
      policy_version: first.policyVersion,
      policy_hash: first.policyHash,
      status: 'DRAFT',
    } })
    const replay = await createJurisdictionPolicyDraftPostgres(retryPool.pool, input)
    expect(replay).toEqual({ ...first, replayed: true })
    expect(retryPool.calls.some((call) => call.sql.includes('INSERT INTO jurisdiction_policy_versions'))).toBe(false)
    expect(retryPool.calls.some((call) => call.sql.includes('INSERT INTO audit_events'))).toBe(false)
    expect(retryPool.calls).toContainEqual({ sql: 'COMMIT', values: undefined })
  })

  it('rejects non-HTTPS provenance before opening a database connection', async () => {
    const f = poolWith()
    const invalid = { ...input, sourceReferences: [{ ...input.sourceReferences[0]!, url: 'http://example.gov.sg/rule' }] }
    await expect(createJurisdictionPolicyDraftPostgres(f.pool, invalid))
      .rejects.toBeInstanceOf(JurisdictionPolicyRegistryError)
    expect(f.pool.connect).not.toHaveBeenCalled()
  })

  it('requires a durable evidence reference for legal, tax and provider capability attestations', async () => {
    const f = poolWith()
    const invalid = {
      ...input,
      sourceReferences: [{
        ...input.sourceReferences[0]!,
        sourceType: 'TAX_REVIEW' as const,
        evidenceRef: undefined,
      }],
    }
    await expect(createJurisdictionPolicyDraftPostgres(f.pool, invalid))
      .rejects.toMatchObject({ code: 'VALIDATION_FAILED', status: 400 })
    expect(f.pool.connect).not.toHaveBeenCalled()
  })

  it('rejects control characters in policy references before database access', async () => {
    const f = poolWith()
    const invalid = { ...input, consumerPolicyRef: 'consumer-policy:\u0000injected' }
    await expect(createJurisdictionPolicyDraftPostgres(f.pool, invalid))
      .rejects.toMatchObject({ code: 'VALIDATION_FAILED', status: 400 })
    expect(f.pool.connect).not.toHaveBeenCalled()
  })

  it('rolls back policy creation when its audit record cannot be written', async () => {
    const f = poolWith({ failAudit: true })
    await expect(createJurisdictionPolicyDraftPostgres(f.pool, input))
      .rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 })
    expect(f.calls.map((call) => call.sql)).toContain('ROLLBACK')
    expect(f.calls.map((call) => call.sql)).not.toContain('COMMIT')
    expect(f.client.release).toHaveBeenCalledOnce()
  })
})
