import {describe,it,expect,vi} from 'vitest'
import {createPostgresProviderCapabilityReviewStore} from './provider-capability-review-store-postgres.js'
describe('W06 provider capability review',()=>{
 it('rejects empty evidence before database access',async()=>{const pool={connect:vi.fn(),query:vi.fn()} as never;const s=createPostgresProviderCapabilityReviewStore(pool);await expect(s.submit({reviewRequestId:'pcr_request_12345678',providerId:'tax-1',capabilityType:'TAX_CALCULATION',marketCode:'SG',providerReference:'tax-sg',applicantUserId:'creator-1',evidenceRefs:[],requestId:'req_12345678',correlationId:'corr-1',now:'2026-12-02T00:00:00.000Z'})).rejects.toMatchObject({code:'VALIDATION_FAILED',status:400});expect(pool.connect).not.toHaveBeenCalled()} )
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
