import { describe, expect, it, vi } from 'vitest'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import { createEntitlementGrant, transitionEntitlementGrant, reviseSubscriptionEntitlementGrantPeriod, type CreateGrantInput } from './entitlement-grant-postgres.js'
const input:CreateGrantInput={
 grantId:'grant_1',subjectId:'identity_user_1',beneficiaryId:'user_1',ownerType:'CREATOR',ownerId:'creator_1',
 sourceType:'SUBSCRIPTION',sourceId:'sub_1',planId:'plan_1',offerId:null,sourceVersion:2,
 entitlementKey:'creator.membership',resourceScopeType:'CREATOR',resourceScopeId:'creator_1',
 effectiveAt:'2026-12-01T00:00:00.000Z',expiresAt:'2027-01-01T00:00:00.000Z',status:'ACTIVE',
 grantReason:'verified subscription payment',revokeReason:null,idempotencyKey:'payevt_1',correlationId:'corr_1',grantedByActorId:null,w06AuditEventId:null
}
const row:Record<string,unknown>={grant_id:'grant_1',subject_id:'identity_user_1',beneficiary_id:'user_1',owner_type:'CREATOR',owner_id:'creator_1',
 source_type:'SUBSCRIPTION',source_id:'sub_1',plan_id:'plan_1',offer_id:null,source_version:2,entitlement_key:'creator.membership',
 resource_scope_type:'CREATOR',resource_scope_id:'creator_1',effective_at:input.effectiveAt,expires_at:input.expiresAt,status:'ACTIVE',
 grant_reason:input.grantReason,revoke_reason:null,version:1,idempotency_key:'payevt_1',correlation_id:'corr_1',granted_by_actor_id:null,w06_audit_event_id:null,
 created_at:input.effectiveAt,updated_at:input.effectiveAt}
const immutable=[input.grantId,input.subjectId,input.beneficiaryId,input.ownerType,input.ownerId,input.sourceType,input.sourceId,input.planId,input.offerId,input.sourceVersion,input.entitlementKey,input.resourceScopeType,input.resourceScopeId,input.effectiveAt,input.expiresAt,input.grantReason,input.idempotencyKey,input.correlationId,input.grantedByActorId,input.w06AuditEventId]
async function createFingerprint(){
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(['CREATE',immutable,input.status,input.revokeReason])))
 return Array.from(new Uint8Array(bytes)).map(x=>x.toString(16).padStart(2,'0')).join('')
}

async function revisionFingerprint(){
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([
  'grant_1',1,'SUBSCRIPTION','sub_1','user_1','2027-02-01T00:00:00.000Z',
  'subscription resumed',null,'corr_resume_1'
 ])))
 return Array.from(new Uint8Array(bytes)).map(x=>x.toString(16).padStart(2,'0')).join('')
}
function fixture(handler:(sql:string,values:unknown[])=>Record<string,unknown>[]){
 const calls:Array<{sql:string;values:unknown[]}>=[]
 const client={query:vi.fn(async(sql:string,values:unknown[]=[])=>(calls.push({sql,values}),{rows:handler(sql,values),rowCount:1})),release:vi.fn()}
 return {pool:{connect:vi.fn(async()=>client)} as unknown as W07WebhookPostgresPool,calls}
}
describe('W07 unified entitlement grant PostgreSQL store',()=>{
 it('writes grant and immutable initial event in one transaction',async()=>{
  const f=fixture(sql=>sql.startsWith('INSERT INTO membership_entitlement_grants')?[row]:[])
  await expect(createEntitlementGrant(f.pool,input,'2026-12-01T00:00:00.000Z')).resolves.toMatchObject({grantId:'grant_1',beneficiaryId:'user_1',sourceId:'sub_1',version:1})
  expect(f.calls[0]?.sql).toBe('BEGIN')
  expect(f.calls.some(x=>x.sql.includes('membership_entitlement_grant_events'))).toBe(true)
  expect(f.calls.at(-1)?.sql).toBe('COMMIT')
 })
 it('replays only an identical source/beneficiary/entitlement/scope creation request',async()=>{
  const fp=await createFingerprint()
  const f=fixture(sql=>sql.startsWith('INSERT INTO membership_entitlement_grants')?[]:
    sql.includes('FROM membership_entitlement_grants')?[row]:
    sql.includes('FROM membership_entitlement_grant_events')?[{request_fingerprint:fp}]:[])
  await expect(createEntitlementGrant(f.pool,input,'2026-12-01T00:00:00.000Z')).resolves.toMatchObject({grantId:'grant_1'})
  expect(f.calls.some(x=>x.sql.includes('FOR UPDATE'))).toBe(true)
 })
 it('rejects an administrative complimentary grant without finite expiry and actor',async()=>{
  await expect(createEntitlementGrant({} as W07WebhookPostgresPool,{...input,sourceType:'ADMIN_COMPLIMENTARY',expiresAt:'2027-01-01T00:00:00.000Z',grantedByActorId:'admin_1',w06AuditEventId:null},'2026-12-01T00:00:00.000Z')).rejects.toMatchObject({code:'VALIDATION_FAILED'})
 })
 it('uses expected-version compare-and-set and appends a lifecycle event',async()=>{
  const next={...row,status:'SUSPENDED',version:2}
  const f=fixture(sql=>sql.includes('FROM membership_entitlement_grants')?[row]:
    sql.startsWith('UPDATE membership_entitlement_grants')?[next]:[])
  await expect(transitionEntitlementGrant(f.pool,{grantId:'grant_1',expectedVersion:1,status:'SUSPENDED',reason:'subscription paused',actorId:null,idempotencyKey:'pause_1',correlationId:'corr_2',now:'2026-12-02T00:00:00.000Z'})).resolves.toMatchObject({status:'SUSPENDED',version:2})
  expect(f.calls.some(x=>x.sql.includes('WHERE grant_id=$4 AND version=$5'))).toBe(true)
 })
 it('never reactivates terminal grants',async()=>{
  const revoked={...row,status:'REVOKED',version:2}
  const f=fixture(sql=>sql.includes('FROM membership_entitlement_grants')?[revoked]:[])
  await expect(transitionEntitlementGrant(f.pool,{grantId:'grant_1',expectedVersion:2,status:'ACTIVE',reason:'retry',actorId:null,idempotencyKey:'again',correlationId:'corr_3',now:'2026-12-02T00:00:00.000Z'})).rejects.toMatchObject({code:'CONFLICT'})
 })

 it('revises only the exact subscription source period and appends before/after expiry evidence',async()=>{
  const revised={...row,expires_at:'2027-02-01T00:00:00.000Z',version:2}
  const f=fixture(sql=>sql.includes('FROM membership_entitlement_grants')?[row]:
    sql.startsWith('UPDATE membership_entitlement_grants')?[revised]:[])
  await expect(reviseSubscriptionEntitlementGrantPeriod(f.pool,{
   grantId:'grant_1',expectedVersion:1,sourceType:'SUBSCRIPTION',sourceId:'sub_1',
   beneficiaryId:'user_1',expiresAt:'2027-02-01T00:00:00.000Z',
   reason:'subscription resumed',actorId:null,idempotencyKey:'resume_sub_1_v1',
   correlationId:'corr_resume_1',now:'2026-12-15T00:00:00.000Z'
  })).resolves.toMatchObject({grantId:'grant_1',expiresAt:'2027-02-01T00:00:00.000Z',version:2})
  const event=f.calls.find(x=>x.sql.startsWith('INSERT INTO membership_entitlement_grant_events'))
  expect(event?.sql).toContain('expires_at_before')
  expect(event?.sql).toContain('expires_at_after')
  expect(event?.values).toContain('2027-01-01T00:00:00.000Z')
  expect(event?.values).toContain('2027-02-01T00:00:00.000Z')
  expect(f.calls.at(-1)?.sql).toBe('COMMIT')
 })

 it('replays a completed period revision without applying another version',async()=>{
  const revised={...row,expires_at:'2027-02-01T00:00:00.000Z',version:2}
  const fp=await revisionFingerprint()
  const f=fixture(sql=>sql.includes('FROM membership_entitlement_grants')?[revised]:
    sql.includes('FROM membership_entitlement_grant_events')?[{request_fingerprint:fp}]:[])
  await expect(reviseSubscriptionEntitlementGrantPeriod(f.pool,{
   grantId:'grant_1',expectedVersion:1,sourceType:'SUBSCRIPTION',sourceId:'sub_1',
   beneficiaryId:'user_1',expiresAt:'2027-02-01T00:00:00.000Z',
   reason:'subscription resumed',actorId:null,idempotencyKey:'resume_sub_1_v1',
   correlationId:'corr_resume_1',now:'2026-12-15T00:00:00.000Z'
  })).resolves.toMatchObject({expiresAt:'2027-02-01T00:00:00.000Z',version:2})
  expect(f.calls.some(x=>x.sql.startsWith('UPDATE membership_entitlement_grants'))).toBe(false)
  expect(f.calls.at(-1)?.sql).toBe('COMMIT')
 })

 it('rejects a period revision when the grant belongs to another subscription source',async()=>{
  const otherSource={...row,source_id:'sub_other'}
  const f=fixture(sql=>sql.includes('FROM membership_entitlement_grants')?[otherSource]:[])
  await expect(reviseSubscriptionEntitlementGrantPeriod(f.pool,{
   grantId:'grant_1',expectedVersion:1,sourceType:'SUBSCRIPTION',sourceId:'sub_1',
   beneficiaryId:'user_1',expiresAt:'2027-02-01T00:00:00.000Z',
   reason:'subscription resumed',actorId:null,idempotencyKey:'resume_sub_1_v1',
   correlationId:'corr_resume_1',now:'2026-12-15T00:00:00.000Z'
  })).rejects.toMatchObject({code:'CONFLICT'})
  expect(f.calls.some(x=>x.sql.startsWith('UPDATE membership_entitlement_grants'))).toBe(false)
 })
})
