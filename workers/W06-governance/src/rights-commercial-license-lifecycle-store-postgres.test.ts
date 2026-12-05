import { describe,expect,it,vi } from 'vitest'
import type { W06ModerationPostgresPool } from './moderation-postgres-pool.js'
import { createPostgresRightsLicenseLifecycleStore, RightsLicenseLifecycleError } from './rights-commercial-license-lifecycle-store-postgres.js'

const base={requestId:'rlrq_rehearsal_000001',workRef:'work_123',contentVersion:7,licensorRef:'creator_123',applicantUserId:'user_creator',rightsBasis:'AUTHORSHIP' as const,territoryCodes:['SG'],effectiveAt:'2026-12-01T00:00:00.000Z',expiresAt:null,evidenceRefs:['evidence:authorship:1'],idempotencyKey:'rights-submit-0001',requestHash:'a'.repeat(64),applicantLayer:'L3',transportRequestId:'req_rights_submit',correlationId:'corr_rights_submit',now:'2026-12-04T00:00:00.000Z'}
function fixture(row:Record<string,unknown>={request_id:base.requestId,work_ref:base.workRef,content_version:7,licensor_ref:base.licensorRef,applicant_user_id:base.applicantUserId,status:'PENDING',version:1}){
 const statements:Array<{sql:string;values?:unknown[]}>=[]
 const client={query:vi.fn(async(sql:string,values?:unknown[])=>{statements.push({sql,values});if(sql.startsWith('SELECT request_hash'))return{rows:[],rowCount:0};if(sql.startsWith('SELECT request_id,status'))return{rows:[{request_id:base.requestId,status:'PENDING',version:1}],rowCount:1};if(sql.startsWith('SELECT * FROM rights_commercial_license_requests'))return{rows:[row],rowCount:1};if(sql.startsWith('UPDATE rights_commercial_license_requests'))return{rows:[],rowCount:1};return{rows:[],rowCount:1}}),release:vi.fn()}
 const pool={query:vi.fn(),connect:vi.fn(async()=>client)} as unknown as W06ModerationPostgresPool
 return{pool,client,statements}
}
describe('W06 rights license application and independent review lifecycle',()=>{
 it('submits an exact content/version/territory application with idempotency',async()=>{const f=fixture();const result=await createPostgresRightsLicenseLifecycleStore(f.pool).submit(base);expect(result).toMatchObject({requestId:base.requestId,status:'PENDING',version:1,replayed:false});expect(f.statements.some(x=>x.sql.includes("'SINGLE_ARTICLE_SALE'"))).toBe(true);expect(f.statements.some(x=>x.sql.startsWith('INSERT INTO audit_events'))).toBe(true);expect(f.statements.at(-1)?.sql).toBe('COMMIT')})
 it('rejects malformed evidence or territory before database access',async()=>{const f=fixture();await expect(createPostgresRightsLicenseLifecycleStore(f.pool).submit({...base,territoryCodes:['SG?']})).rejects.toBeInstanceOf(RightsLicenseLifecycleError);await expect(createPostgresRightsLicenseLifecycleStore(f.pool).submit({...base,evidenceRefs:[]})).rejects.toMatchObject({code:'VALIDATION_FAILED'});expect(f.pool.connect).not.toHaveBeenCalled()})
 it('prevents the applicant from reviewing their own rights request',async()=>{const f=fixture();const input={requestId:base.requestId,decisionId:'rld_rehearsal_000001',reviewerUserId:'user_creator',reviewerLayer:'L7',transportRequestId:'req_rights_review',correlationId:'corr_rights_review',outcome:'APPROVED' as const,reasonCode:'EVIDENCE_VERIFIED',evidenceRefs:['review:evidence:1'],expectedVersion:1,ifMatch:'"v1"',effectiveAt:base.now,expiresAt:null,now:base.now};await expect(createPostgresRightsLicenseLifecycleStore(f.pool).decide(input)).rejects.toMatchObject({code:'PERMISSION_DENIED',status:403});expect(f.statements.some(x=>x.sql.startsWith('INSERT INTO rights_commercial_license_review_decisions'))).toBe(false)})
 it('requires L7/L8 and exact optimistic version for reviewer decisions',async()=>{const f=fixture();const store=createPostgresRightsLicenseLifecycleStore(f.pool);const input={requestId:base.requestId,decisionId:'rld_rehearsal_000002',reviewerUserId:'independent_reviewer',reviewerLayer:'L6',transportRequestId:'req_rights_review',correlationId:'corr_rights_review',outcome:'APPROVED' as const,reasonCode:'EVIDENCE_VERIFIED',evidenceRefs:['review:evidence:1'],expectedVersion:1,ifMatch:'"v1"',effectiveAt:base.now,expiresAt:null,now:base.now};await expect(store.decide(input)).rejects.toMatchObject({code:'VALIDATION_FAILED'});await expect(store.decide({...input,reviewerLayer:'L7',expectedVersion:2})).rejects.toMatchObject({code:'PRECONDITION_FAILED',status:412})})
 it('writes append-only approval decision and updates the application state atomically',async()=>{const f=fixture();const input={requestId:base.requestId,decisionId:'rld_rehearsal_000003',reviewerUserId:'independent_reviewer',reviewerLayer:'L7',transportRequestId:'req_rights_review',correlationId:'corr_rights_review',outcome:'APPROVED' as const,reasonCode:'EVIDENCE_VERIFIED',evidenceRefs:['review:evidence:1'],expectedVersion:1,ifMatch:'"v1"',effectiveAt:base.now,expiresAt:null,now:base.now};const result=await createPostgresRightsLicenseLifecycleStore(f.pool).decide(input);expect(result).toMatchObject({decisionId:input.decisionId,outcome:'APPROVED',version:2,replayed:false});expect(f.statements.some(x=>x.sql.startsWith('INSERT INTO rights_commercial_license_review_decisions'))).toBe(true);expect(f.statements.some(x=>x.sql.startsWith('INSERT INTO audit_events'))).toBe(true);expect(f.statements.some(x=>x.sql.startsWith('INSERT INTO audit_events')&&x.values?.includes('article_rights.approved'))).toBe(true);expect(f.statements.some(x=>x.sql.startsWith('UPDATE rights_commercial_license_requests'))).toBe(true);expect(f.statements.at(-1)?.sql).toBe('COMMIT')})
 it('verifies only a current approved decision for the exact content version, licensor and territory',async()=>{
  const f=fixture()
  f.pool.query=vi.fn(async(sql:string,values?:unknown[])=>{
   expect(sql).toContain("d.outcome='APPROVED'")
   expect(sql).toContain("r.status='APPROVED'")
   expect(sql).toContain('d.request_version = r.version - 1')
   expect(sql).toContain("'[\"WORLDWIDE\"]'::jsonb")
   expect(sql).toContain("d.territory_codes_json @> to_jsonb(ARRAY[$4]::text[])")
   expect(sql).toContain("split_part($4, '-', 1)")
   expect(values).toEqual([base.workRef,7,base.licensorRef,'SG',base.now])
   return {rows:[{decision_id:'rld_current_0001',request_id:base.requestId,request_version:1,work_ref:base.workRef,content_version:7,licensor_ref:base.licensorRef,use_case:'SINGLE_ARTICLE_SALE',effective_at:base.now,expires_at:null}],rowCount:1}
  })
  const result=await createPostgresRightsLicenseLifecycleStore(f.pool).verify({workRef:base.workRef,contentVersion:7,licensorRef:base.licensorRef,territoryCode:'SG',at:base.now})
  expect(result).toMatchObject({verified:true,decisionId:'rld_current_0001',contentVersion:7,territoryCode:'SG'})
 })
 it('allows a country-level rights decision to cover the buyer sub-market while checking the exact buyer market',async()=>{
  const f=fixture()
  f.pool.query=vi.fn(async(sql:string,values?:unknown[])=>{
   expect(sql).toContain("split_part($4, '-', 1)")
   expect(values).toEqual([base.workRef,7,base.licensorRef,'US-CA',base.now])
   return {rows:[{decision_id:'rld_country_0001',request_id:base.requestId,request_version:1,work_ref:base.workRef,content_version:7,licensor_ref:base.licensorRef,use_case:'SINGLE_ARTICLE_SALE',effective_at:base.now,expires_at:null}],rowCount:1}
  })
  const result=await createPostgresRightsLicenseLifecycleStore(f.pool).verify({workRef:base.workRef,contentVersion:7,licensorRef:base.licensorRef,territoryCode:'US-CA',at:base.now})
  expect(result).toMatchObject({verified:true,decisionId:'rld_country_0001',territoryCode:'US-CA'})
 })
 it('fails closed when no current approved W06 decision matches the requested territory',async()=>{
  const f=fixture()
  f.pool.query=vi.fn(async()=>({rows:[],rowCount:0}))
  const result=await createPostgresRightsLicenseLifecycleStore(f.pool).verify({workRef:base.workRef,contentVersion:7,licensorRef:base.licensorRef,territoryCode:'US-CA',at:base.now})
  expect(result).toEqual({verified:false,reason:'NO_CURRENT_APPROVED_DECISION'})
 })

})
