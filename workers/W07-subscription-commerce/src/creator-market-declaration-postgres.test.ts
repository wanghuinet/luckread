import { describe, expect, it, vi } from 'vitest'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import { CreatorMarketDeclarationError, declareCreatorMarketsPostgres, listCreatorMarketsPostgres } from './creator-market-declaration-postgres.js'

const command = {
  creatorId: 'creator_01',
  merchantId: 'mrc_' + 'A'.repeat(26),
  requestedByUserId: 'user_01',
  idempotencyKey: 'declare-markets-1',
  input: {
    sellerEstablishmentCountry: 'US',
    sellerLegalForm: 'LLC',
    sellerTaxResidenceCountry: 'US',
    markets: ['GB', 'US-CA'],
  },
  now: '2026-12-01T10:00:00.000Z',
}

function mockPool(handler: (sql: string, values: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>) {
  const calls: Array<{sql:string;values:unknown[]}> = []
  const client = {
    query: vi.fn(async (sql: string, values: unknown[] = []) => {
      calls.push({sql,values})
      return handler(sql, values)
    }),
    release: vi.fn(),
  }
  return { pool: { connect: vi.fn(async () => client) } as unknown as W07WebhookPostgresPool, client, calls }
}

describe('W07 creator multi-market declaration', () => {
  it('writes all selected markets atomically with immutable seller facts and monotonic declaration versions', async () => {
    const f = mockPool(async (sql) => {
      if (sql.includes('FROM creator_merchant_associations')) return { rows: [{ association_version: '2', association_status: 'PENDING_REVIEW', merchant_status: 'PENDING' }] }
      if (sql.includes('FROM merchant_market_admissions') && sql.includes('admission_id = ANY')) return { rows: [] }
      if (sql.includes('MAX(declaration_version)')) return { rows: [{ latest: '4' }] }
      return { rows: [] }
    })
    const result = await declareCreatorMarketsPostgres(f.pool, command)
    expect(result).toMatchObject({
      creatorId: 'creator_01', merchantId: command.merchantId, associationVersion: 2, replayed: false,
      markets: [
        { marketCode: 'GB', declarationVersion: 5, state: 'SELECTED' },
        { marketCode: 'US-CA', declarationVersion: 5, state: 'SELECTED' },
      ],
    })
    expect(f.calls[0]!.sql).toBe('BEGIN')
    expect(f.calls.some((call) => call.sql === 'COMMIT')).toBe(true)
    expect(f.calls.filter((call) => call.sql.includes('INSERT INTO merchant_market_admissions'))).toHaveLength(2)
    expect(f.calls.every((call) => !call.sql.includes('ACTIVE'))).toBe(true)
    expect(f.client.release).toHaveBeenCalledOnce()
  })

  it('returns an exact idempotent replay without inserting duplicate declarations', async () => {
    const f = mockPool(async (sql, values) => {
      if (sql.includes('FROM creator_merchant_associations')) return { rows: [{ association_version: '2', association_status: 'ACTIVE', merchant_status: 'ACTIVE' }] }
      if (sql.includes('admission_id = ANY')) {
        const ids = values[0] as string[]
        return { rows: ['GB','US-CA'].map((marketCode, i) => ({
          admission_id: ids[i], creator_id: command.creatorId, merchant_id: command.merchantId,
          market_code: marketCode, state: 'SELECTED', association_version: '2', declaration_version: String(i+1),
          seller_establishment_country: 'US', seller_legal_form: 'LLC', seller_tax_residence_country: 'US',
          declared_by_user_id: command.requestedByUserId,
        })) }
      }
      return { rows: [] }
    })
    const result = await declareCreatorMarketsPostgres(f.pool, command)
    expect(result.replayed).toBe(true)
    expect(result.markets.map((item) => item.declarationVersion)).toEqual([1,2])
    expect(f.calls.some((call) => call.sql.includes('INSERT INTO merchant_market_admissions'))).toBe(false)
  })

  it('rejects a semantic idempotency conflict and rolls back', async () => {
    const f = mockPool(async (sql, values) => {
      if (sql.includes('FROM creator_merchant_associations')) return { rows: [{ association_version: '2', association_status: 'ACTIVE', merchant_status: 'ACTIVE' }] }
      if (sql.includes('admission_id = ANY')) {
        const ids = values[0] as string[]
        return { rows: [{ admission_id: ids[0], creator_id: command.creatorId, merchant_id: command.merchantId, market_code: 'GB', state: 'SELECTED', association_version: '2', declaration_version: '1', seller_establishment_country: 'CA', seller_legal_form: 'LLC', seller_tax_residence_country: 'US', declared_by_user_id: command.requestedByUserId }] }
      }
      return { rows: [] }
    })
    await expect(declareCreatorMarketsPostgres(f.pool, command)).rejects.toMatchObject({code:'CONFLICT',status:409})
    expect(f.calls.some((call) => call.sql === 'ROLLBACK')).toBe(true)
  })

  it('rejects unknown, malformed and duplicate market declarations before connecting', async () => {
    for (const markets of [['ZZ'], ['XK'], ['us'], ['GB','GB'], []]) {
      const f = mockPool(async () => ({ rows: [] }))
      await expect(declareCreatorMarketsPostgres(f.pool, {...command,input:{...command.input,markets}}))
        .rejects.toBeInstanceOf(CreatorMarketDeclarationError)
      expect(f.pool.connect).not.toHaveBeenCalled()
    }
  })

  it('requires the current creator-merchant association and an allowed pending/active state', async () => {
    const f = mockPool(async () => ({ rows: [{ association_version: '1', association_status: 'REVOKED', merchant_status: 'ACTIVE' }] }))
    await expect(declareCreatorMarketsPostgres(f.pool, command)).rejects.toMatchObject({code:'CONFLICT',status:409})
    expect(f.calls.some((call) => call.sql.includes('INSERT INTO merchant_market_admissions'))).toBe(false)
  })

  it('rolls back every market when a later market insert fails', async () => {
    let inserts = 0
    const f = mockPool(async (sql) => {
      if (sql.includes('FROM creator_merchant_associations')) return { rows: [{ association_version: '2', association_status: 'ACTIVE', merchant_status: 'ACTIVE' }] }
      if (sql.includes('admission_id = ANY')) return { rows: [] }
      if (sql.includes('MAX(declaration_version)')) return { rows: [{ latest: '0' }] }
      if (sql.includes('INSERT INTO merchant_market_admissions')) {
        inserts++
        if (inserts === 2) throw { code: '23505' }
      }
      return { rows: [] }
    })
    await expect(declareCreatorMarketsPostgres(f.pool, command)).rejects.toMatchObject({code:'CONFLICT',status:409})
    expect(inserts).toBe(2)
    expect(f.calls.some((call) => call.sql === 'ROLLBACK')).toBe(true)
  })
})


describe('W07 creator market declaration read model', () => {
  it('returns only latest per-market state for the verified owner', async () => {
    const query = vi.fn(async (_sql: string, _values: unknown[]) => ({ rows: [
      { creator_id:'creator_01', merchant_id:command.merchantId, association_version:'3', merchant_status:'ACTIVE',
        admission_id:'mma_latest_gb', market_code:'GB', state:'REVIEW_REQUIRED', declaration_version:'4',
        seller_establishment_country:'US', seller_legal_form:'LLC', seller_tax_residence_country:'US',
        declaration_submitted_at:new Date('2026-12-01T10:00:00.000Z'), effective_at:null, expires_at:null, admission_version:'2' },
      { creator_id:'creator_01', merchant_id:command.merchantId, association_version:'3', merchant_status:'ACTIVE',
        admission_id:'mma_latest_us', market_code:'US', state:'SELECTED', declaration_version:'2',
        seller_establishment_country:'US', seller_legal_form:'LLC', seller_tax_residence_country:'US',
        declaration_submitted_at:new Date('2026-12-01T10:00:00.000Z'), effective_at:null, expires_at:null, admission_version:'1' },
    ] }))
    const result = await listCreatorMarketsPostgres({ query } as unknown as W07WebhookPostgresPool, command.creatorId, command.merchantId)
    expect(result.associationVersion).toBe(3)
    expect(result.markets.map(m => [m.marketCode,m.declarationVersion,m.state])).toEqual([
      ['GB',4,'REVIEW_REQUIRED'],['US',2,'SELECTED'],
    ])
    expect(query.mock.calls[0]![1]).toEqual([command.creatorId,command.merchantId])
    expect(query.mock.calls[0]![0]).toContain('SELECT DISTINCT ON (market_code)')
    expect(query.mock.calls[0]![0]).toContain('ORDER BY market_code, declaration_version DESC, version DESC')
  })

  it('returns an empty market list for a valid owner with no declarations', async () => {
    const query = vi.fn(async () => ({ rows: [{
      creator_id:'creator_01',merchant_id:command.merchantId,association_version:'1',merchant_status:'PENDING',
      admission_id:null,market_code:null,state:null,declaration_version:null,
    }] }))
    const result = await listCreatorMarketsPostgres({ query } as unknown as W07WebhookPostgresPool, command.creatorId, command.merchantId)
    expect(result.markets).toEqual([])
  })

  it('does not reveal merchants outside the current allowed association state', async () => {
    const query = vi.fn(async () => ({ rows: [] }))
    await expect(listCreatorMarketsPostgres({ query } as unknown as W07WebhookPostgresPool, command.creatorId, command.merchantId))
      .rejects.toMatchObject({ code:'RESOURCE_NOT_FOUND',status:404 })
  })
})
