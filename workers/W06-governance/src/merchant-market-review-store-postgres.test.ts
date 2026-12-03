import { describe, expect, it, vi } from 'vitest'
import type { W06ModerationPostgresPool } from './moderation-postgres-pool.js'
import { createPostgresMerchantMarketReviewStore, MerchantMarketReviewStoreError, type MerchantMarketReviewCommand } from './merchant-market-review-store-postgres.js'

const command = (overrides: Partial<MerchantMarketReviewCommand> = {}): MerchantMarketReviewCommand => ({
  reviewRequestId:'mmr_request_01', reviewerUserId:'admin_user_01', reviewerLayer:'L7', reviewerScope:'platform',
  decisionId:'mmrd_decision_01', outcome:'APPROVED', reasonCode:'MARKET_VERIFIED',
  evidenceRefs:['evidence:merchant:01'], expectedVersion:1, ifMatch:'"1"',
  idempotencyKey:'market-review-key-01', requestHash:'a'.repeat(64),
  requestId:'req_market_review_01', correlationId:'market-review-correlation',
  effectiveAt:'2026-12-01T00:00:00.000Z', expiresAt:null, now:'2026-12-01T00:00:00.000Z',
  idempotencyExpiresAt:'2026-12-02T00:00:00.000Z', ...overrides,
})

function poolFor(input: { applicantUserId?: string; idempotency?: Record<string, unknown>; status?: string } = {}) {
  const statements: string[] = []
  const client = {
    query: vi.fn(async (sql: string) => {
      statements.push(sql)
      if (sql.startsWith('SELECT review_request_id')) return { rows: [{
        review_request_id:'mmr_request_01', merchant_id:'mrc_01', creator_id:'creator_01',
        market_code:'US-CA', association_version:2, declaration_version:1, policy_version:'policy_us_ca_v1',
        applicant_user_id:input.applicantUserId??'creator_user_01', status:input.status??'PENDING', version:1,
      }], rowCount:1 }
      if (sql.startsWith('SELECT request_hash')) return { rows:input.idempotency?[input.idempotency]:[], rowCount:input.idempotency?1:0 }
      if (sql.startsWith('UPDATE merchant_market_review_requests')) return { rows:[], rowCount:1 }
      return { rows:[], rowCount:1 }
    }),
    release: vi.fn(),
  }
  const pool = { query:vi.fn(), connect:vi.fn(async()=>client) } as unknown as W06ModerationPostgresPool
  return {pool,client,statements}
}

describe('W06 merchant market review country catalog validation',()=>{
  it('rejects user-assigned and unknown country codes before database access',async()=>{
    const pool={connect:vi.fn(),query:vi.fn()} as never;
    const store=createPostgresMerchantMarketReviewStore(pool);
    for(const marketCode of ['XK','ZZ']) await expect(store.submitRequest({reviewRequestId:'mmrq_1234567890abcdef',merchantId:'mrc_01234567890123456789012345',creatorId:'creator_01',marketCode,associationVersion:2,declarationVersion:3,policyVersion:'policy_v1',applicantUserId:'creator_user_01',applicantLayer:'L3',requestId:'req_market_qual_01',correlationId:'market-qual-correlation',evidenceRefs:['evidence:business:01'],now:'2026-12-01T00:00:00.000Z'})).rejects.toMatchObject({code:'VALIDATION_FAILED',status:400});
    expect(pool.connect).not.toHaveBeenCalled();
  });
});

describe('W06 merchant market review PostgreSQL store', () => {
  it('rejects applicant self-review before any decision or audit write', async () => {
    const f=poolFor({applicantUserId:'admin_user_01'})
    const store=createPostgresMerchantMarketReviewStore(f.pool)
    await expect(store.decide(command())).rejects.toMatchObject({code:'PERMISSION_DENIED',status:403} satisfies Partial<MerchantMarketReviewStoreError>)
    expect(f.statements.some(x=>x.startsWith('INSERT INTO merchant_market_review_decisions'))).toBe(false)
    expect(f.statements.some(x=>x.startsWith('INSERT INTO audit_events'))).toBe(false)
    expect(f.client.release).toHaveBeenCalledOnce()
  })

  it('rejects approval without evidence references before opening a database connection', async () => {
    const f=poolFor(),store=createPostgresMerchantMarketReviewStore(f.pool)
    await expect(store.decide(command({evidenceRefs:[]}))).rejects.toMatchObject({code:'VALIDATION_FAILED',status:400})
    expect(f.pool.connect).not.toHaveBeenCalled()
  })

  it('rejects control characters in decision evidence references before opening a database connection', async () => {
    const f=poolFor(),store=createPostgresMerchantMarketReviewStore(f.pool)
    await expect(store.decide(command({evidenceRefs:['legal-review:\u0000invalid']}))).rejects.toMatchObject({code:'VALIDATION_FAILED',status:400})
    expect(f.pool.connect).not.toHaveBeenCalled()
  })

  it('commits decision, request state, audit and idempotency in one transaction', async () => {
    const f=poolFor(),store=createPostgresMerchantMarketReviewStore(f.pool)
    await expect(store.decide(command())).resolves.toMatchObject({reviewRequestId:'mmr_request_01',decisionId:'mmrd_decision_01',outcome:'APPROVED',version:2,replayed:false})
    expect(f.statements[0]).toBe('BEGIN')
    expect(f.statements).toContain('COMMIT')
    expect(f.statements.some(x=>x.startsWith('INSERT INTO merchant_market_review_decisions'))).toBe(true)
    expect(f.statements.some(x=>x.startsWith('UPDATE merchant_market_review_requests'))).toBe(true)
    expect(f.statements.some(x=>x.startsWith('INSERT INTO audit_events'))).toBe(true)
    expect(f.statements.some(x=>x.startsWith('INSERT INTO merchant_market_review_idempotency'))).toBe(true)
    expect(f.client.release).toHaveBeenCalledOnce()
  })

  it('replays an exact idempotent decision without appending another decision', async () => {
    const stored={request_hash:'a'.repeat(64),response_json:JSON.stringify({reviewRequestId:'mmr_request_01',decisionId:'mmrd_decision_original',outcome:'APPROVED',version:2,effectiveAt:'2026-12-01T00:00:00.000Z'}),expires_at:'2026-12-02T00:00:00.000Z'}
    const f=poolFor({idempotency:stored}),store=createPostgresMerchantMarketReviewStore(f.pool)
    await expect(store.decide(command())).resolves.toMatchObject({decisionId:'mmrd_decision_original',replayed:true})
    expect(f.statements.some(x=>x.startsWith('INSERT INTO merchant_market_review_decisions'))).toBe(false)
    expect(f.statements).toContain('COMMIT')
  })

  it('rejects stale If-Match before writing a decision', async () => {
    const f=poolFor(),store=createPostgresMerchantMarketReviewStore(f.pool)
    await expect(store.decide(command({ifMatch:'"2"'}))).rejects.toMatchObject({code:'PRECONDITION_FAILED',status:412})
    expect(f.statements.some(x=>x.startsWith('INSERT INTO merchant_market_review_decisions'))).toBe(false)
  })

  it('lists only pending and needs-information requests from the authoritative queue', async () => {
    const query=vi.fn(async()=>({rows:[{
      review_request_id:'mmr_queue_01',merchant_id:'mrc_01',creator_id:'creator_01',market_code:'US-CA',
      association_version:'2',declaration_version:'1',policy_version:'policy_us_ca_v1',status:'PENDING',
      evidence_refs_json:['evidence:01'],created_at:new Date('2026-12-01T00:00:00.000Z'),
      updated_at:new Date('2026-12-01T00:00:00.000Z'),version:'1',
    }],rowCount:1}))
    const pool={query,connect:vi.fn()} as unknown as W06ModerationPostgresPool
    const store=createPostgresMerchantMarketReviewStore(pool)
    await expect(store.listPending(25)).resolves.toMatchObject([{reviewRequestId:'mmr_queue_01',merchantId:'mrc_01',marketCode:'US-CA',associationVersion:2,declarationVersion:1,status:'PENDING',evidenceRefs:['evidence:01'],version:1}])
    expect(query).toHaveBeenCalledWith(expect.stringContaining("status IN ('PENDING','NEEDS_INFORMATION')"),[25])
  })

  it('rejects an unbounded market review queue limit', async () => {
    const query=vi.fn(),pool={query,connect:vi.fn()} as unknown as W06ModerationPostgresPool
    const store=createPostgresMerchantMarketReviewStore(pool)
    await expect(store.listPending(500)).rejects.toMatchObject({code:'VALIDATION_FAILED',status:400})
    expect(query).not.toHaveBeenCalled()
  })

  it('verifies only a current approved W06 decision bound to the exact W07 admission snapshot', async () => {
    const query=vi.fn(async(_sql:string,_values:unknown[]=[])=>({rows:[{decision_id:'mmrd_decision_01'}],rowCount:1}))
    const pool={query,connect:vi.fn()} as unknown as W06ModerationPostgresPool
    const store=createPostgresMerchantMarketReviewStore(pool)
    await expect(store.verifyApprovedDecision({
      decisionId:'mmrd_decision_01',creatorId:'creator_01',merchantId:'mrc_01',marketCode:'US-CA',
      associationVersion:2,declarationVersion:1,policyVersion:'jurisdiction:us-ca:subscription:v4',
      now:'2026-12-01T00:00:00.000Z',
    })).resolves.toBe(true)
    const [sql,values]=query.mock.calls[0]!
    expect(sql).toContain("d.outcome='APPROVED'")
    expect(sql).toContain("r.status='APPROVED'")
    expect(sql).toContain('d.association_version=$5')
    expect(sql).toContain('d.declaration_version=$6')
    expect(sql).toContain('d.policy_version=$7')
    expect(sql).toContain('d.effective_at<=$8::timestamptz')
    expect(sql).toContain('NOT EXISTS (')
    expect(sql).toContain('newer.created_at>d.created_at')
    expect(sql).toContain("newer.decision_id>d.decision_id")
    expect(values).toEqual(['mmrd_decision_01','creator_01','mrc_01','US-CA',2,1,'jurisdiction:us-ca:subscription:v4','2026-12-01T00:00:00.000Z'])
  })

  it('does not accept a missing, malformed or mismatched W06 decision reference', async () => {
    const query=vi.fn(async(_sql:string,_values:unknown[]=[])=>({rows:[],rowCount:0}))
    const pool={query,connect:vi.fn()} as unknown as W06ModerationPostgresPool
    const store=createPostgresMerchantMarketReviewStore(pool)
    const input={decisionId:'mmrd_missing',creatorId:'creator_01',merchantId:'mrc_01',marketCode:'US',
      associationVersion:1,declarationVersion:1,policyVersion:'policy_us_v1',now:'2026-12-01T00:00:00.000Z'}
    await expect(store.verifyApprovedDecision(input)).resolves.toBe(false)
    await expect(store.verifyApprovedDecision({...input,decisionId:'not-a-decision'})).resolves.toBe(false)
    expect(query).toHaveBeenCalledOnce()
  })

  it('revokes a previously approved market request with a new append-only decision and audit', async () => {
    const f=poolFor({status:'APPROVED'}),store=createPostgresMerchantMarketReviewStore(f.pool)
    await expect(store.decide(command({outcome:'REVOKED',reasonCode:'MARKET_QUALIFICATION_REVOKED'})))
      .resolves.toMatchObject({outcome:'REVOKED',version:2,replayed:false})
    expect(f.statements.some(x=>x.startsWith('INSERT INTO merchant_market_review_decisions'))).toBe(true)
    expect(f.statements.some(x=>x.startsWith('UPDATE merchant_market_review_requests'))).toBe(true)
    expect(f.statements.some(x=>x.startsWith('INSERT INTO audit_events'))).toBe(true)
    expect(f.statements).toContain('COMMIT')
  })

  it('does not allow revocation of a request that is not currently approved', async () => {
    const f=poolFor(),store=createPostgresMerchantMarketReviewStore(f.pool)
    await expect(store.decide(command({outcome:'REVOKED'}))).rejects.toMatchObject({code:'INVALID_STATE',status:409})
    expect(f.statements.some(x=>x.startsWith('INSERT INTO merchant_market_review_decisions'))).toBe(false)
  })

})

describe('W06 creator market qualification request intake',()=>{
 it('creates a pending request with immutable applicant and evidence references',async()=>{
  const statements:string[]=[]
  const client={query:vi.fn(async(sql:string,_values:unknown[] =[])=>{statements.push(sql);if(sql.startsWith('SELECT review_request_id,merchant_id,creator_id,market_code,association_version,declaration_version,policy_version,applicant_user_id,status,evidence_refs_json,version'))return {rows:[{review_request_id:'mmrq_1234567890abcdef',merchant_id:'mrc_01234567890123456789012345',creator_id:'creator_01',market_code:'US-CA',association_version:2,declaration_version:3,policy_version:'policy_us_ca_subscription_v4',applicant_user_id:'creator_user_01',status:'PENDING',evidence_refs_json:['evidence:business:01'],version:1}],rowCount:1};return {rows:[],rowCount:1}}),release:vi.fn()}
  const pool={query:vi.fn(),connect:vi.fn(async()=>client)} as unknown as W06ModerationPostgresPool
  await expect(createPostgresMerchantMarketReviewStore(pool).submitRequest({reviewRequestId:'mmrq_1234567890abcdef',merchantId:'mrc_01234567890123456789012345',creatorId:'creator_01',marketCode:'US-CA',associationVersion:2,declarationVersion:3,policyVersion:'policy_us_ca_subscription_v4',applicantUserId:'creator_user_01',applicantLayer:'L3',requestId:'req_market_qual_01',correlationId:'market-qual-correlation',evidenceRefs:['evidence:business:01'],now:'2026-12-01T00:00:00.000Z'})).resolves.toMatchObject({status:'PENDING',version:1})
  expect(statements[0]).toBe('BEGIN');expect(statements.some(x=>x.includes('ON CONFLICT (merchant_id,creator_id,market_code,declaration_version) DO NOTHING'))).toBe(true);expect(statements.some(x=>x.startsWith('INSERT INTO audit_events'))).toBe(true);expect(client.release).toHaveBeenCalledOnce()
 })
})
