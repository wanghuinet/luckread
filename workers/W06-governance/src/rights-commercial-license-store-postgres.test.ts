import { describe, expect, it, vi } from 'vitest'
import type { W06ModerationPostgresPool } from './moderation-postgres-pool.js'
import { createPostgresRightsCommercialLicenseStore, RightsCommercialLicenseStoreError } from './rights-commercial-license-store-postgres.js'

const input = {
  decisionId: 'rld_rehearsal_000001',
  workRef: 'work_123',
  contentVersion: 7,
  licensorRef: 'creator_123',
  territoryCode: 'SG',
  at: '2026-12-04T00:00:00.000Z',
}

function fixture(overrides: Record<string, unknown> = {}, options: { noRow?: boolean; failOn?: string } = {}) {
  const statements: Array<{sql:string;values?:unknown[]}> = []
  const client = {
    query: vi.fn(async (sql: string, values?: unknown[]) => {
      statements.push({sql,values})
      if (sql.startsWith('SELECT l.license_id')) return options.noRow ? { rows: [], rowCount: 0 } : { rows: [{
        license_id:'rcl_123',licensor_ref:'creator_123',work_ref:'work_123',content_version:7,claimant_ref:'creator_123',
        use_case:'SINGLE_ARTICLE_SALE',territory_codes_json:['SG','US-CA'],
        effective_at:'2026-12-01T00:00:00.000Z',expires_at:null,
        license_status:'APPROVED',license_version:3,evidence_refs_json:['license:evidence:1'],
        verification_state:'VERIFIED',evidence_version:4,provenance_refs_json:['provenance:1'],
        ...overrides,
      }],rowCount:1}
      if (options.failOn && sql.startsWith(options.failOn)) throw new Error('database unavailable')
      return {rows:[],rowCount:1}
    }),
    release:vi.fn(),
  }
  const pool={query:vi.fn(),connect:vi.fn(async()=>client)} as unknown as W06ModerationPostgresPool
  return {pool,client,statements}
}

describe('W06 exact-scope commercial rights verifier',()=>{
  it('records an approval only for verified provenance, approved license and exact territory',async()=>{
    const f=fixture()
    const result=await createPostgresRightsCommercialLicenseStore(f.pool).verifyAndRecord(input)
    expect(result).toMatchObject({verified:true,decisionId:input.decisionId,licenseVersion:3,evidenceVersion:4,reasonCode:'RIGHTS_LICENSE_APPROVED'})
    expect(f.statements[0].sql).toBe('BEGIN')
    expect(f.statements.some(x=>x.sql.startsWith('INSERT INTO rights_license_decisions'))).toBe(true)
    expect(f.statements.at(-1)?.sql).toBe('COMMIT')
    expect(f.client.release).toHaveBeenCalledOnce()
  })

  it('binds verification to the exact content version and claimant identity',async()=>{
    const f=fixture()
    await createPostgresRightsCommercialLicenseStore(f.pool).verifyAndRecord(input)
    const query=f.statements.find(x=>x.sql.startsWith('SELECT l.license_id'))
    expect(query?.sql).toContain('l.content_version=$2')
    expect(query?.sql).toContain('r.content_version=l.content_version')
    expect(query?.sql).toContain('r.claimant_ref=l.licensor_ref')
    expect(query?.values).toEqual(['work_123',7,'creator_123'])
  })

  it('rejects an invalid content version before database access',async()=>{
    const f=fixture()
    await expect(createPostgresRightsCommercialLicenseStore(f.pool).verifyAndRecord({...input,contentVersion:0}))
      .rejects.toMatchObject({code:'VALIDATION_FAILED',status:400})
    expect(f.pool.connect).not.toHaveBeenCalled()
  })

  it('accepts a WORLDWIDE license for a specific buyer territory',async()=>{
    const f=fixture({territory_codes_json:['WORLDWIDE']})
    const result=await createPostgresRightsCommercialLicenseStore(f.pool).verifyAndRecord(input)
    expect(result).toMatchObject({verified:true,reasonCode:'RIGHTS_LICENSE_APPROVED'})
  })

  it('denies an otherwise approved license when the exact territory is absent',async()=>{
    const f=fixture({territory_codes_json:['US-CA']})
    const result=await createPostgresRightsCommercialLicenseStore(f.pool).verifyAndRecord(input)
    expect(result).toMatchObject({verified:false,reasonCode:'RIGHTS_TERRITORY_NOT_COVERED'})
    expect(f.statements.some(x=>x.sql.startsWith('INSERT INTO rights_license_decisions'))).toBe(true)
  })

  it('denies a license when provenance is not verified or the license is revoked',async()=>{
    const f=fixture({verification_state:'DISPUTED'})
    const result=await createPostgresRightsCommercialLicenseStore(f.pool).verifyAndRecord(input)
    expect(result).toMatchObject({verified:false,reasonCode:'RIGHTS_PROVENANCE_NOT_VERIFIED'})
  })

  it('denies a revoked license even when its rights provenance remains verified',async()=>{
    const f=fixture({license_status:'REVOKED'})
    const result=await createPostgresRightsCommercialLicenseStore(f.pool).verifyAndRecord(input)
    expect(result).toMatchObject({verified:false,reasonCode:'RIGHTS_LICENSE_NOT_APPROVED'})
  })

  it('denies an expired license and a license that is not yet effective',async()=>{
    const expired=fixture({expires_at:'2026-12-03T23:59:59.000Z'})
    const expiredResult=await createPostgresRightsCommercialLicenseStore(expired.pool).verifyAndRecord(input)
    expect(expiredResult).toMatchObject({verified:false,reasonCode:'RIGHTS_LICENSE_EXPIRED'})
    const future=fixture({effective_at:'2026-12-05T00:00:00.000Z'})
    const futureResult=await createPostgresRightsCommercialLicenseStore(future.pool).verifyAndRecord(input)
    expect(futureResult).toMatchObject({verified:false,reasonCode:'RIGHTS_LICENSE_NOT_YET_EFFECTIVE'})
  })

  it('fails closed when no exact license exists without fabricating a decision row',async()=>{
    const f=fixture({}, {noRow:true})
    const result=await createPostgresRightsCommercialLicenseStore(f.pool).verifyAndRecord(input)
    expect(result).toMatchObject({verified:false,decisionId:null,reasonCode:'RIGHTS_LICENSE_NOT_FOUND'})
    expect(f.statements.some(x=>x.sql.startsWith('INSERT INTO rights_license_decisions'))).toBe(false)
    expect(f.statements.at(-1)?.sql).toBe('COMMIT')
  })

  it('rolls back and maps database failures to service unavailable',async()=>{
    const f=fixture({}, {failOn:'INSERT INTO rights_license_decisions'})
    await expect(createPostgresRightsCommercialLicenseStore(f.pool).verifyAndRecord(input))
      .rejects.toMatchObject({code:'SERVICE_UNAVAILABLE',status:503})
    expect(f.statements.at(-1)?.sql).toBe('ROLLBACK')
    expect(f.client.release).toHaveBeenCalledOnce()
  })

  it('rejects malformed territory and identity before database access',async()=>{
    const f=fixture()
    const store=createPostgresRightsCommercialLicenseStore(f.pool)
    await expect(store.verifyAndRecord({...input,territoryCode:'ZZ?' })).rejects.toBeInstanceOf(RightsCommercialLicenseStoreError)
    expect(f.pool.connect).not.toHaveBeenCalled()
  })
})
