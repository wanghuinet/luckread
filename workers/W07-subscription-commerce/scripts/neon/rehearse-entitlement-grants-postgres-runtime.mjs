import { Pool } from 'pg'
import { createEntitlementGrant, transitionEntitlementGrant } from '../../src/entitlement-grant-postgres.ts'
import { decideEntitlementGrantAccess } from '../../src/entitlement-grant-access-postgres.ts'

const connectionString=process.env.W07_ENTITLEMENT_GRANT_POSTGRES_DATABASE_URL
if(!connectionString) throw new Error('W07_ENTITLEMENT_GRANT_POSTGRES_DATABASE_URL is required')
const schema='phase3_entitlement_grants'
const pool=new Pool({connectionString,options:'-c search_path='+schema+',public',max:6})
const admin=new Pool({connectionString,max:1})
const now='2026-12-03T00:00:00.000Z'
const base={
 grantId:'grant_phase3_subscription',subjectId:'user_phase3',beneficiaryId:'user_phase3',
 ownerType:'CREATOR',ownerId:'creator_phase3',sourceType:'SUBSCRIPTION',sourceId:'subscription_phase3',
 planId:'plan_phase3',offerId:null,sourceVersion:1,entitlementKey:'creator.membership',
 resourceScopeType:'CREATOR',resourceScopeId:'creator_phase3',effectiveAt:now,expiresAt:'2027-01-03T00:00:00.000Z',
 status:'ACTIVE',grantReason:'verified subscription source',revokeReason:null,idempotencyKey:'event_phase3_subscription',
 correlationId:'corr_phase3_subscription',grantedByActorId:null,w06AuditEventId:null,
}
const assert=(condition,message)=>{if(!condition)throw new Error(message)}
try{
 const store=pool
 const [first,duplicate]=await Promise.all([
  createEntitlementGrant(store,base,now),
  createEntitlementGrant(store,base,now),
 ])
 assert(first.grantId===duplicate.grantId,'concurrent duplicate create returned different grants')
 assert((await pool.query('SELECT COUNT(*)::int AS count FROM membership_entitlement_grants WHERE grant_id=$1',[base.grantId])).rows[0].count===1,'duplicate create persisted more than one row')
 const second=await createEntitlementGrant(store,{
  ...base,grantId:'grant_phase3_purchase',sourceType:'SINGLE_CONTENT_PURCHASE',sourceId:'orderline_phase3',
  planId:null,sourceVersion:null,entitlementKey:'content.read',resourceScopeType:'CONTENT',
  resourceScopeId:'article_phase3',idempotencyKey:'event_phase3_purchase',correlationId:'corr_phase3_purchase',
  grantReason:'verified single-content purchase',
 },now)
 const third=await createEntitlementGrant(store,{
  ...base,grantId:'grant_phase3_second_key',entitlementKey:'creator.archive.read',
  idempotencyKey:'event_phase3_subscription',correlationId:'corr_phase3_second_key',
  grantReason:'second entitlement from same subscription source',
 },now)
 assert(second.status==='ACTIVE'&&third.status==='ACTIVE','independent source grants did not activate')
 const alternateMembership=await createEntitlementGrant(store,{
  ...base,grantId:'grant_phase3_alternate_subscription',sourceId:'subscription_phase3_alternate',
  idempotencyKey:'event_phase3_alternate_subscription',correlationId:'corr_phase3_alternate_subscription',
  grantReason:'independent verified subscription source for the same creator membership scope',
 },now)
 assert(second.status==='ACTIVE'&&third.status==='ACTIVE'&&alternateMembership.status==='ACTIVE','independent source grants did not activate')
 const adminGrantInput={
  ...base,grantId:'grant_phase3_admin_complimentary',subjectId:'admin_comp_beneficiary_phase3',
  beneficiaryId:'admin_comp_beneficiary_phase3',sourceType:'ADMIN_COMPLIMENTARY',
  sourceId:'admin_complimentary_phase3',planId:null,offerId:null,sourceVersion:null,
  entitlementKey:'creator.membership',resourceScopeType:'CREATOR',resourceScopeId:'creator_phase3',
  expiresAt:'2026-12-10T00:00:00.000Z',grantReason:'time-limited support compensation',
  idempotencyKey:'event_phase3_admin_complimentary',correlationId:'corr_phase3_admin_complimentary',
  grantedByActorId:'platform_admin_phase3',w06AuditEventId:'evt_phase3_admin_complimentary',
 }
 const adminGrant=await createEntitlementGrant(store,adminGrantInput,now)
 const adminGrantReplay=await createEntitlementGrant(store,adminGrantInput,now)
 assert(adminGrant.grantId===adminGrantReplay.grantId&&adminGrant.status==='ACTIVE','admin complimentary Grant did not replay idempotently')
 const adminGrantRow=await pool.query('SELECT granted_by_actor_id,w06_audit_event_id,expires_at FROM membership_entitlement_grants WHERE grant_id=$1',[adminGrant.grantId])
 assert(adminGrantRow.rows.length===1&&adminGrantRow.rows[0].granted_by_actor_id==='platform_admin_phase3'&&
  adminGrantRow.rows[0].w06_audit_event_id==='evt_phase3_admin_complimentary'&&
  new Date(adminGrantRow.rows[0].expires_at).toISOString()==='2026-12-10T00:00:00.000Z',
  'admin complimentary Grant actor, audit or finite expiry was not persisted')
 const adminAccess=await decideEntitlementGrantAccess(store,{
  beneficiaryId:'admin_comp_beneficiary_phase3',entitlementKey:'creator.membership',
  resourceScopeType:'CREATOR',resourceScopeId:'creator_phase3',now,
 })
 assert(adminAccess.allowed&&adminAccess.reason==='GRANT_ACTIVE','active admin complimentary Grant did not authorize creator membership')
 const adminAccessAfterExpiry=await decideEntitlementGrantAccess(store,{
  beneficiaryId:'admin_comp_beneficiary_phase3',entitlementKey:'creator.membership',
  resourceScopeType:'CREATOR',resourceScopeId:'creator_phase3',now:'2026-12-11T00:00:00.000Z',
 })
 assert(!adminAccessAfterExpiry.allowed&&adminAccessAfterExpiry.reason==='GRANT_REQUIRED',
  'expired admin complimentary Grant continued to authorize creator membership')
 let unboundedAdminGrantRejected=false
 try{
  await createEntitlementGrant(store,{
   ...adminGrantInput,grantId:'grant_phase3_admin_complimentary_unbounded',
   sourceId:'admin_complimentary_phase3_unbounded',expiresAt:null,
   idempotencyKey:'event_phase3_admin_complimentary_unbounded',
   w06AuditEventId:'evt_phase3_admin_complimentary_unbounded',
  },now)
 }catch(e){unboundedAdminGrantRejected=e?.code==='VALIDATION_FAILED'}
 assert(unboundedAdminGrantRejected,'admin complimentary Grant accepted an indefinite expiry')
 const accessInput={beneficiaryId:base.beneficiaryId,entitlementKey:base.entitlementKey,
  resourceScopeType:'CREATOR',resourceScopeId:base.ownerId,now}
 const initialAccess=await decideEntitlementGrantAccess(store,accessInput)
 assert(initialAccess.allowed&&initialAccess.reason==='GRANT_ACTIVE','two independent membership sources did not authorize creator access')
 const suspended=await transitionEntitlementGrant(store,{
  grantId:first.grantId,expectedVersion:1,status:'SUSPENDED',reason:'source paused',
  actorId:null,idempotencyKey:'event_phase3_pause',correlationId:'corr_phase3_pause',now,
 })
 assert(suspended.status==='SUSPENDED'&&suspended.version===2,'expected-version transition failed')
 const revoked=await transitionEntitlementGrant(store,{
  grantId:first.grantId,expectedVersion:2,status:'REVOKED',reason:'source revoked',
  actorId:null,idempotencyKey:'event_phase3_revoke',correlationId:'corr_phase3_revoke',now,
 })
 assert(revoked.status==='REVOKED'&&revoked.version===3,'source revoke failed')
 const survivors=await pool.query("SELECT grant_id,status FROM membership_entitlement_grants WHERE grant_id=ANY($1::text[]) ORDER BY grant_id",[[second.grantId,third.grantId]])
 assert(survivors.rows.length===2&&survivors.rows.every(r=>r.status==='ACTIVE'),'revoking one source affected an independent grant')
 const afterPrimaryRevoke=await decideEntitlementGrantAccess(store,accessInput)
 assert(afterPrimaryRevoke.allowed&&afterPrimaryRevoke.reason==='GRANT_ACTIVE','revoking the primary subscription incorrectly removed access backed by the alternate source')
 const expiredAlternate=await transitionEntitlementGrant(store,{
  grantId:alternateMembership.grantId,expectedVersion:1,status:'EXPIRED',reason:'alternate subscription period ended',
  actorId:null,idempotencyKey:'event_phase3_alternate_expiry',correlationId:'corr_phase3_alternate_expiry',now,
 })
 assert(expiredAlternate.status==='EXPIRED'&&expiredAlternate.version===2,'alternate subscription source did not expire independently')
 const afterAllSourcesTerminal=await decideEntitlementGrantAccess(store,accessInput)
 assert(!afterAllSourcesTerminal.allowed&&afterAllSourcesTerminal.reason==='GRANT_REQUIRED','terminal membership sources continued to authorize access')
 let expiredReactivationRejected=false
 try{
  await transitionEntitlementGrant(store,{grantId:alternateMembership.grantId,expectedVersion:2,status:'ACTIVE',reason:'attempted terminal resurrection',actorId:null,idempotencyKey:'event_phase3_alternate_resurrection',correlationId:'corr_phase3_alternate_resurrection',now})
 }catch(e){expiredReactivationRejected=e?.code==='CONFLICT'}
 assert(expiredReactivationRejected,'expired alternate source was resurrected')
 let staleRejected=false
 try{
  await transitionEntitlementGrant(store,{grantId:first.grantId,expectedVersion:2,status:'ACTIVE',reason:'stale replay',actorId:null,idempotencyKey:'event_phase3_stale',correlationId:'corr_phase3_stale',now})
 }catch(e){staleRejected=e?.code==='CONFLICT'}
 assert(staleRejected,'stale CAS or terminal reactivation was not rejected')
 const eventCount=await pool.query('SELECT COUNT(*)::int AS count FROM membership_entitlement_grant_events WHERE grant_id=$1',[first.grantId])
 assert(eventCount.rows[0].count===3,'append-only lifecycle history did not retain all versions')
 let immutableRejected=false
 try{await pool.query("UPDATE membership_entitlement_grant_events SET reason='tampered' WHERE grant_id=$1",[first.grantId])}
 catch(e){immutableRejected=e?.code==='23514'}
 assert(immutableRejected,'grant event history accepted mutation')
 console.log(JSON.stringify({status:'W07_ENTITLEMENT_GRANT_POSTGRES18_REHEARSAL_PASS',concurrentIdempotency:true,sourceIsolation:true,multipleGrantsPerSource:true,multipleMembershipSourcesSameScope:true,accessSurvivesSingleSourceRevocation:true,accessDeniedAfterAllSourcesTerminal:true,expiredGrantCannotResurrect:true,adminComplimentaryGrantPersistence:true,adminComplimentaryGrantActorAndAuditBound:true,adminComplimentaryGrantFiniteExpiry:true,adminComplimentaryGrantAccessExpires:true,versionCas:true,terminalStateGuard:true,appendOnlyEvents:true}))
}finally{
 await pool.end()
 await admin.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE').catch(()=>undefined)
 await admin.end()
}
