import {describe,it,expect,vi} from 'vitest'
import {createPostgresProviderCapabilityReviewStore} from './provider-capability-review-store-postgres.js'
describe('W06 provider capability market catalog validation',()=>{
 it('rejects user-assigned and unknown country codes before database access',async()=>{const pool={connect:vi.fn(),query:vi.fn()} as never;const store=createPostgresProviderCapabilityReviewStore(pool);for(const marketCode of ['XK','ZZ'])await expect(store.submit({reviewRequestId:'pcr_request_12345678',providerId:'tax-1',capabilityType:'TAX_CALCULATION',marketCode,providerReference:'tax-ref',applicantUserId:'creator-1',evidenceRefs:['evidence:tax'],requestId:'req_12345678',correlationId:'corr-1',now:'2026-12-02T00:00:00.000Z'})).rejects.toMatchObject({code:'VALIDATION_FAILED',status:400});expect(pool.connect).not.toHaveBeenCalled()});
});

describe('W06 provider capability review',()=>{
 it('rejects empty evidence before database access',async()=>{const pool={connect:vi.fn(),query:vi.fn()} as never;const s=createPostgresProviderCapabilityReviewStore(pool);await expect(s.submit({reviewRequestId:'pcr_request_12345678',providerId:'tax-1',capabilityType:'TAX_CALCULATION',marketCode:'SG',providerReference:'tax-sg',applicantUserId:'creator-1',evidenceRefs:[],requestId:'req_12345678',correlationId:'corr-1',now:'2026-12-02T00:00:00.000Z'})).rejects.toMatchObject({code:'VALIDATION_FAILED',status:400});expect(pool.connect).not.toHaveBeenCalled()} )
 it('allows a fresh review request for the same provider tuple after an earlier review cycle',async()=>{
  const db={query:vi.fn(async(sql:string)=>{
   if(sql==='BEGIN'||sql==='COMMIT')return{rows:[],rowCount:0}
   if(sql.includes('INSERT INTO provider_capability_review_requests'))return{rows:[{review_request_id:'pcr_request_new_123456'}],rowCount:1}
   if(sql.includes('SELECT review_request_id,provider_id,capability_type,market_code,provider_reference,applicant_user_id,status,version,evidence_refs_json'))return{rows:[{review_request_id:'pcr_request_new_123456',provider_id:'tax-1',capability_type:'TAX_CALCULATION',market_code:'SG',provider_reference:'tax-sg',applicant_user_id:'admin-1',status:'PENDING',version:1,evidence_refs_json:['evidence:new']}],rowCount:1}
   return{rows:[],rowCount:1}
  }),release:vi.fn()}
  const pool={connect:vi.fn(async()=>db),query:vi.fn()} as never
  const store=createPostgresProviderCapabilityReviewStore(pool)
  const result=await store.submit({reviewRequestId:'pcr_request_new_123456',providerId:'tax-1',capabilityType:'TAX_CALCULATION',marketCode:'SG',providerReference:'tax-sg',applicantUserId:'admin-1',evidenceRefs:['evidence:new'],requestId:'req_12345678',correlationId:'corr-1',now:'2026-12-02T00:00:00.000Z'})
  expect(result).toMatchObject({reviewRequestId:'pcr_request_new_123456',status:'PENDING',replayed:false})
  expect(String(db.query.mock.calls[1]?.[0])).toContain('ON CONFLICT(review_request_id) DO NOTHING')
  expect(String(db.query.mock.calls[2]?.[0])).toContain('SELECT review_request_id,provider_id,capability_type,market_code,provider_reference,applicant_user_id')
  expect(String(db.query.mock.calls[2]?.[0])).toContain('WHERE review_request_id=$1 FOR UPDATE')
  expect(db.release).toHaveBeenCalledOnce()
 })
 it('invalidates an older approval when a later terminal decision exists for the same provider tuple',async()=>{
  const pool={query:vi.fn(async()=>({rows:[]})),connect:vi.fn()}
  const store=createPostgresProviderCapabilityReviewStore(pool as never)
  const result=await store.verifyApprovedDecision({decisionId:'pcrd_decision_123456',providerId:'tax-1',capabilityType:'TAX_CALCULATION',marketCode:'SG',providerReference:'tax-sg',now:'2026-12-02T00:00:00.000Z'})
  const sql=String(pool.query.mock.calls[0]?.[0])
  expect(result).toBe(false)
  expect(sql).toContain('JOIN provider_capability_review_requests nr')
  expect(sql).toContain("n.outcome IN ('APPROVED','REJECTED','REVOKED')")
  expect(sql).toContain('nr.provider_reference=r.provider_reference')
 })
 it('rejects applicant self-review and rolls back without recording a decision',async()=>{
  const db={query:vi.fn(async(sql:string)=>sql==='BEGIN'?{rows:[],rowCount:0}:sql.includes('SELECT * FROM provider_capability_review_requests')?{rows:[{review_request_id:'pcr_request_12345678',provider_id:'tax-1',capability_type:'TAX_CALCULATION',market_code:'SG',provider_reference:'tax-sg',applicant_user_id:'admin-1',status:'PENDING',version:1}],rowCount:1}:{rows:[],rowCount:0}),release:vi.fn()}
  const pool={connect:vi.fn(async()=>db),query:vi.fn()} as never
  const store=createPostgresProviderCapabilityReviewStore(pool)
  await expect(store.decide({reviewRequestId:'pcr_request_12345678',reviewerUserId:'admin-1',reviewerScope:'platform',decisionId:'pcrd_decision_12345678',outcome:'APPROVED',reasonCode:'CAPABILITY_APPROVED',evidenceRefs:['evidence:provider-a'],expectedVersion:1,ifMatch:'"v1"',idempotencyKey:'review-1',requestHash:'a'.repeat(64),requestId:'req_12345678',correlationId:'corr-1',now:'2026-12-02T00:00:00.000Z',expiresAt:null,idempotencyExpiresAt:'2026-12-03T00:00:00.000Z'})).rejects.toMatchObject({code:'PERMISSION_DENIED',status:403})
  expect(db.query).toHaveBeenCalledWith('ROLLBACK')
  expect(db.query.mock.calls.some(([sql])=>String(sql).includes('INSERT INTO provider_capability_review_decisions'))).toBe(false)
  expect(db.release).toHaveBeenCalledOnce()
 })
 it('returns false when no exact approved, current provider decision exists',async()=>{const pool={query:vi.fn(async()=>({rows:[],rowCount:0}))} as never;const s=createPostgresProviderCapabilityReviewStore(pool);await expect(s.verifyApprovedDecision({providerId:'tax-1',capabilityType:'TAX_CALCULATION',marketCode:'SG',providerReference:'tax-sg',decisionId:'pcrd_decision_12345678',now:'2026-12-02T00:00:00.000Z'})).resolves.toBe(false)})
})
