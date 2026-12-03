import { describe, expect, it, vi } from 'vitest'
import { validPolicyEvidenceRefs, createPostgresJurisdictionPolicyReviewStore, JurisdictionPolicyReviewError } from './jurisdiction-policy-review-store-postgres.js'

describe('W06 jurisdiction policy review country catalog validation',()=>{
  it('rejects user-assigned and unknown country codes before database access',async()=>{
    const pool={connect:vi.fn(),query:vi.fn()} as never;
    const store=createPostgresJurisdictionPolicyReviewStore(pool);
    for(const marketCode of ['XK','ZZ']) await expect(store.submit({reviewRequestId:'jpr_request_12345678',policyId:'jpv_123456789012',policyVersion:1,marketCode,productType:'SUBSCRIPTION',transactionType:'INITIAL',policyHash:'a'.repeat(64),applicantUserId:'applicant-1',evidenceRefs:[{kind:'LEGAL_REVIEW',reference:'legal:1'}],requestId:'req_12345678',correlationId:'corr-1',now:'2026-12-01T00:00:00.000Z'})).rejects.toMatchObject({code:'VALIDATION_FAILED',status:400});
    expect(pool.connect).not.toHaveBeenCalled();
  });
});

describe('W06 jurisdiction policy review evidence validation', () => {
  it('requires distinct legal, tax and provider evidence classes for approval', () => {
    expect(validPolicyEvidenceRefs([
      {kind:'LEGAL_REVIEW',reference:'legal:case-1'},
      {kind:'TAX_REVIEW',reference:'tax:case-1'},
      {kind:'PROVIDER_CAPABILITY',reference:'provider:profile-1'},
    ],true)).toBe(true)
    expect(validPolicyEvidenceRefs([{kind:'LEGAL_REVIEW',reference:'legal:case-1'}],true)).toBe(false)
    expect(validPolicyEvidenceRefs([
      {kind:'LEGAL_REVIEW',reference:'legal:case-1'},
      {kind:'LEGAL_REVIEW',reference:'legal:case-2'},
      {kind:'TAX_REVIEW',reference:'tax:case-1'},
      {kind:'PROVIDER_CAPABILITY',reference:'provider:profile-1'},
    ],true)).toBe(false)
    expect(validPolicyEvidenceRefs([{kind:'TAX_REVIEW',reference:'bad\u0000ref'}])).toBe(false)
  })

  it('fails closed before database access when an approval lacks one required evidence class', async () => {
    const pool = { connect: vi.fn(), query: vi.fn() } as never
    const store = createPostgresJurisdictionPolicyReviewStore(pool)
    await expect(store.decide({
      reviewRequestId:'jpr_request_12345678',reviewerUserId:'reviewer-1',reviewerScope:'platform',
      decisionId:'jprd_decision_12345678',outcome:'APPROVED',reasonCode:'POLICY_REVIEW_APPROVED',
      evidenceRefs:[{kind:'LEGAL_REVIEW',reference:'legal:1'}],expectedVersion:1,ifMatch:'"v1"',
      idempotencyKey:'policy-approval-1',requestHash:'a'.repeat(64),requestId:'req_12345678',
      correlationId:'corr-1',now:'2026-12-01T00:00:00.000Z',idempotencyExpiresAt:'2026-12-02T00:00:00.000Z',
    })).rejects.toMatchObject({code:'VALIDATION_FAILED',status:400})
    expect((pool as {connect:ReturnType<typeof vi.fn>}).connect).not.toHaveBeenCalled()
  })

  it('fails closed on self-review before committing a policy decision', async () => {
    const db = {
      query: vi.fn(async (sql:string) => {
        if(sql==='BEGIN') return {rows:[],rowCount:0}
        if(sql.includes('SELECT * FROM jurisdiction_policy_review_requests')) return {rows:[{
          review_request_id:'jpr_request_12345678',applicant_user_id:'same-user',status:'PENDING',version:1,
          policy_id:'jpv_123456789012',policy_version:1,market_code:'SG',product_type:'SUBSCRIPTION',
          transaction_type:'INITIAL',policy_hash:'a'.repeat(64),
        }],rowCount:1}
        return {rows:[],rowCount:0}
      }),
      release:vi.fn(),
    }
    const pool={connect:vi.fn(async()=>db),query:vi.fn()} as never
    const store=createPostgresJurisdictionPolicyReviewStore(pool)
    await expect(store.decide({
      reviewRequestId:'jpr_request_12345678',reviewerUserId:'same-user',reviewerScope:'platform',
      decisionId:'jprd_decision_12345678',outcome:'REJECTED',reasonCode:'POLICY_REJECTED',
      evidenceRefs:[],expectedVersion:1,ifMatch:'"v1"',idempotencyKey:'policy-review-1',
      requestHash:'b'.repeat(64),requestId:'req_12345678',correlationId:'corr-1',
      now:'2026-12-01T00:00:00.000Z',idempotencyExpiresAt:'2026-12-02T00:00:00.000Z',
    })).rejects.toMatchObject({code:'PERMISSION_DENIED',status:403})
    expect(db.query).toHaveBeenCalledWith('ROLLBACK')
    expect(db.release).toHaveBeenCalled()
  })
})
