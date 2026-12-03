import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'

export type GrantSourceType = 'SUBSCRIPTION' | 'LIFETIME_PURCHASE' | 'SINGLE_CONTENT_PURCHASE' | 'COLLECTION_PURCHASE' | 'GIFT_REDEMPTION' | 'GROUP_SEAT' | 'FREE_TRIAL' | 'ADMIN_COMPLIMENTARY'
export type GrantStatus = 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'EXPIRED' | 'REVOKED' | 'REFUNDED'
export type GrantScopeType = 'GLOBAL' | 'CREATOR' | 'CONTENT' | 'COLLECTION'
export type EntitlementGrant = Readonly<{
  grantId:string; subjectId:string; beneficiaryId:string; ownerType:'CREATOR'|'COMMUNITY'|'PLATFORM'; ownerId:string
  sourceType:GrantSourceType; sourceId:string; planId:string|null; offerId:string|null; sourceVersion:number|null
  entitlementKey:string; resourceScopeType:GrantScopeType; resourceScopeId:string; effectiveAt:string; expiresAt:string|null
  status:GrantStatus; grantReason:string; revokeReason:string|null; version:number; idempotencyKey:string
  correlationId:string; grantedByActorId:string|null; w06AuditEventId:string|null; createdAt:string; updatedAt:string
}>
export type CreateGrantInput = Omit<EntitlementGrant,'version'|'createdAt'|'updatedAt'>
export type TransitionGrantInput = Readonly<{
  grantId:string; expectedVersion:number; status:GrantStatus; reason:string; actorId:string|null
  idempotencyKey:string; correlationId:string; now:string
}>
export class GrantStoreError extends Error {
  constructor(readonly code:'VALIDATION_FAILED'|'CONFLICT'|'NOT_FOUND'|'SERVICE_UNAVAILABLE',readonly status:number){super(code);this.name='GrantStoreError'}
}
type Row=Record<string,unknown>&{
  grant_id:string;subject_id:string;beneficiary_id:string;owner_type:EntitlementGrant['ownerType'];owner_id:string
  source_type:GrantSourceType;source_id:string;plan_id:string|null;offer_id:string|null;source_version:number|null
  entitlement_key:string;resource_scope_type:GrantScopeType;resource_scope_id:string;effective_at:string;expires_at:string|null
  status:GrantStatus;grant_reason:string;revoke_reason:string|null;version:number;idempotency_key:string
  correlation_id:string;granted_by_actor_id:string|null;w06_audit_event_id:string|null;created_at:string;updated_at:string
}
const cols="grant_id,subject_id,beneficiary_id,owner_type,owner_id,source_type,source_id,plan_id,offer_id,source_version,entitlement_key,resource_scope_type,resource_scope_id,"+
  "to_char(effective_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS effective_at,"+
  "CASE WHEN expires_at IS NULL THEN NULL ELSE to_char(expires_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') END AS expires_at,"+
  "status,grant_reason,revoke_reason,version,idempotency_key,correlation_id,granted_by_actor_id,w06_audit_event_id,"+
  "to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS created_at,"+
  "to_char(updated_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS updated_at"
const map=(r:Row):EntitlementGrant=>({
  grantId:r.grant_id,subjectId:r.subject_id,beneficiaryId:r.beneficiary_id,ownerType:r.owner_type,ownerId:r.owner_id,
  sourceType:r.source_type,sourceId:r.source_id,planId:r.plan_id,offerId:r.offer_id,sourceVersion:r.source_version,
  entitlementKey:r.entitlement_key,resourceScopeType:r.resource_scope_type,resourceScopeId:r.resource_scope_id,
  effectiveAt:r.effective_at,expiresAt:r.expires_at,status:r.status,grantReason:r.grant_reason,revokeReason:r.revoke_reason,
  version:r.version,idempotencyKey:r.idempotency_key,correlationId:r.correlation_id,grantedByActorId:r.granted_by_actor_id,w06AuditEventId:r.w06_audit_event_id,
  createdAt:r.created_at,updatedAt:r.updated_at,
})
const str=(v:unknown,max=256):v is string=>typeof v==='string'&&v.length>0&&v.length<=max&&v.trim()===v&&!/[\u0000-\u001f\u007f]/.test(v)
const date=(v:string)=>Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v
const sha256=async(v:unknown)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(v))))).map(x=>x.toString(16).padStart(2,'0')).join('')
function validate(i:CreateGrantInput):void{
  if(!str(i.grantId)||!str(i.subjectId)||!str(i.beneficiaryId)||!str(i.ownerId)||!str(i.sourceId)||!str(i.entitlementKey,160)||
    !str(i.resourceScopeId)||!str(i.grantReason,1000)||!str(i.idempotencyKey)||!str(i.correlationId)||
    !['CREATOR','COMMUNITY','PLATFORM'].includes(i.ownerType)||
    !['SUBSCRIPTION','LIFETIME_PURCHASE','SINGLE_CONTENT_PURCHASE','COLLECTION_PURCHASE','GIFT_REDEMPTION','GROUP_SEAT','FREE_TRIAL','ADMIN_COMPLIMENTARY'].includes(i.sourceType)||
    !['GLOBAL','CREATOR','CONTENT','COLLECTION'].includes(i.resourceScopeType)||
    !['PENDING','ACTIVE','SUSPENDED','EXPIRED','REVOKED','REFUNDED'].includes(i.status)||
    !date(i.effectiveAt)||(i.expiresAt!==null&&!date(i.expiresAt))||
    (i.expiresAt!==null&&Date.parse(i.expiresAt)<=Date.parse(i.effectiveAt))||
    (i.sourceVersion!==null&&(!Number.isSafeInteger(i.sourceVersion)||i.sourceVersion<1))||
    (i.sourceType==='ADMIN_COMPLIMENTARY'&&(!i.expiresAt||!str(i.grantedByActorId)||!str(i.w06AuditEventId)))||
    ((i.status==='REVOKED'||i.status==='REFUNDED')&&!str(i.revokeReason,1000)))throw new GrantStoreError('VALIDATION_FAILED',400)
}
const immutable=(i:CreateGrantInput)=>[i.grantId,i.subjectId,i.beneficiaryId,i.ownerType,i.ownerId,i.sourceType,i.sourceId,i.planId,i.offerId,i.sourceVersion,i.entitlementKey,i.resourceScopeType,i.resourceScopeId,i.effectiveAt,i.expiresAt,i.grantReason,i.idempotencyKey,i.correlationId,i.grantedByActorId,i.w06AuditEventId]
const transitions:Record<GrantStatus,GrantStatus[]>={PENDING:['ACTIVE','SUSPENDED','EXPIRED','REVOKED','REFUNDED'],ACTIVE:['SUSPENDED','EXPIRED','REVOKED','REFUNDED'],SUSPENDED:['ACTIVE','EXPIRED','REVOKED','REFUNDED'],EXPIRED:[],REVOKED:[],REFUNDED:[]}

export async function createEntitlementGrant(pool:W07WebhookPostgresPool,input:CreateGrantInput,now:string):Promise<EntitlementGrant>{
  validate(input);if(!date(now))throw new GrantStoreError('VALIDATION_FAILED',400)
  const c=await pool.connect();let tx=false
  try{
    await c.query('BEGIN');tx=true
    const ins=await c.query<Row>(
      'INSERT INTO membership_entitlement_grants (grant_id,subject_id,beneficiary_id,owner_type,owner_id,source_type,source_id,plan_id,offer_id,source_version,entitlement_key,resource_scope_type,resource_scope_id,effective_at,expires_at,status,grant_reason,revoke_reason,version,idempotency_key,correlation_id,granted_by_actor_id,w06_audit_event_id,created_at,updated_at) '+
      'VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::timestamptz,$15::timestamptz,$16,$17,$18,1,$19,$20,$21,$22,$23::timestamptz,$23::timestamptz) '+
      'ON CONFLICT DO NOTHING RETURNING '+cols,
      [input.grantId,input.subjectId,input.beneficiaryId,input.ownerType,input.ownerId,input.sourceType,input.sourceId,input.planId,input.offerId,input.sourceVersion,input.entitlementKey,input.resourceScopeType,input.resourceScopeId,input.effectiveAt,input.expiresAt,input.status,input.grantReason,input.revokeReason,input.idempotencyKey,input.correlationId,input.grantedByActorId,input.w06AuditEventId,now])
    let row=ins.rows[0]
    if(!row){
      const found=await c.query<Row>('SELECT '+cols+' FROM membership_entitlement_grants WHERE source_type=$1 AND source_id=$2 AND beneficiary_id=$3 AND entitlement_key=$4 AND resource_scope_type=$5 AND resource_scope_id=$6 FOR UPDATE',
        [input.sourceType,input.sourceId,input.beneficiaryId,input.entitlementKey,input.resourceScopeType,input.resourceScopeId])
      row=found.rows[0]
      if(!row||JSON.stringify(immutable(input))!==JSON.stringify(immutable({...input,grantId:row.grant_id,subjectId:row.subject_id,beneficiaryId:row.beneficiary_id,ownerType:row.owner_type,ownerId:row.owner_id,sourceType:row.source_type,sourceId:row.source_id,planId:row.plan_id,offerId:row.offer_id,sourceVersion:row.source_version,entitlementKey:row.entitlement_key,resourceScopeType:row.resource_scope_type,resourceScopeId:row.resource_scope_id,effectiveAt:row.effective_at,expiresAt:row.expires_at,grantReason:row.grant_reason,idempotencyKey:row.idempotency_key,correlationId:row.correlation_id,grantedByActorId:row.granted_by_actor_id,w06AuditEventId:row.w06_audit_event_id})))throw new GrantStoreError('CONFLICT',409)
      const fp=await sha256(['CREATE',immutable(input),input.status,input.revokeReason])
      const initial=await c.query<{request_fingerprint:string}&Record<string,unknown>>('SELECT request_fingerprint FROM membership_entitlement_grant_events WHERE grant_id=$1 AND grant_version=1',[row.grant_id])
      if(initial.rows[0]?.request_fingerprint!==fp)throw new GrantStoreError('CONFLICT',409)
    }else{
      const fp=await sha256(['CREATE',immutable(input),input.status,input.revokeReason])
      await c.query('INSERT INTO membership_entitlement_grant_events (event_id,grant_id,grant_version,from_status,to_status,actor_id,reason,idempotency_key,request_fingerprint,correlation_id,created_at) VALUES ($1,$2,1,NULL,$3,$4,$5,$6,$7,$8,$9::timestamptz)',
        ['gev_'+crypto.randomUUID(),input.grantId,input.status,input.grantedByActorId,input.grantReason,input.idempotencyKey,fp,input.correlationId,now])
    }
    await c.query('COMMIT');tx=false;return map(row)
  }catch(e){
    if(tx)await c.query('ROLLBACK').catch(()=>undefined)
    if(e instanceof GrantStoreError)throw e
    const code=typeof e==='object'&&e!==null&&'code'in e?String((e as {code?:unknown}).code??''):''
    if(code==='23505')throw new GrantStoreError('CONFLICT',409)
    throw new GrantStoreError('SERVICE_UNAVAILABLE',503)
  }finally{c.release()}
}
export async function transitionEntitlementGrant(pool:W07WebhookPostgresPool,i:TransitionGrantInput):Promise<EntitlementGrant>{
  if(!str(i.grantId)||!Number.isSafeInteger(i.expectedVersion)||i.expectedVersion<1||!str(i.reason,1000)||
    !str(i.idempotencyKey)||!str(i.correlationId)||!date(i.now)||
    !['PENDING','ACTIVE','SUSPENDED','EXPIRED','REVOKED','REFUNDED'].includes(i.status))throw new GrantStoreError('VALIDATION_FAILED',400)
  const c=await pool.connect();let tx=false
  try{
    await c.query('BEGIN');tx=true
    const found=await c.query<Row>('SELECT '+cols+' FROM membership_entitlement_grants WHERE grant_id=$1 FOR UPDATE',[i.grantId])
    const current=found.rows[0];if(!current)throw new GrantStoreError('NOT_FOUND',404)
    const fp=await sha256([i.grantId,i.expectedVersion,i.status,i.reason,i.actorId,i.correlationId])
    const replay=await c.query<{request_fingerprint:string}&Record<string,unknown>>('SELECT request_fingerprint FROM membership_entitlement_grant_events WHERE grant_id=$1 AND idempotency_key=$2',[i.grantId,i.idempotencyKey])
    if(replay.rows[0]){
      if(replay.rows[0].request_fingerprint!==fp)throw new GrantStoreError('CONFLICT',409)
      await c.query('COMMIT');tx=false;return map(current)
    }
    if(current.version!==i.expectedVersion||!transitions[current.status].includes(i.status))throw new GrantStoreError('CONFLICT',409)
    const nextResult=await c.query<Row>('UPDATE membership_entitlement_grants SET status=$1,revoke_reason=$2,version=version+1,updated_at=$3::timestamptz WHERE grant_id=$4 AND version=$5 RETURNING '+cols,
      [i.status,(i.status==='REVOKED'||i.status==='REFUNDED')?i.reason:null,i.now,i.grantId,i.expectedVersion])
    const next=nextResult.rows[0];if(!next)throw new GrantStoreError('CONFLICT',409)
    await c.query('INSERT INTO membership_entitlement_grant_events (event_id,grant_id,grant_version,from_status,to_status,actor_id,reason,idempotency_key,request_fingerprint,correlation_id,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::timestamptz)',
      ['gev_'+crypto.randomUUID(),i.grantId,next.version,current.status,i.status,i.actorId,i.reason,i.idempotencyKey,fp,i.correlationId,i.now])
    await c.query('COMMIT');tx=false;return map(next)
  }catch(e){
    if(tx)await c.query('ROLLBACK').catch(()=>undefined)
    if(e instanceof GrantStoreError)throw e
    const code=typeof e==='object'&&e!==null&&'code'in e?String((e as {code?:unknown}).code??''):''
    if(code==='23505')throw new GrantStoreError('CONFLICT',409)
    throw new GrantStoreError('SERVICE_UNAVAILABLE',503)
  }finally{c.release()}
}

export type ReviseGrantPeriodInput = Readonly<{
  grantId:string; expectedVersion:number; sourceType:'SUBSCRIPTION'; sourceId:string
  beneficiaryId:string; expiresAt:string; reason:string; actorId:string|null
  idempotencyKey:string; correlationId:string; now:string
}>

/**
 * Changes only the period of the exact subscription-source grant.
 * The grant row and its immutable event are committed in one PostgreSQL transaction.
 */
export async function reviseSubscriptionEntitlementGrantPeriod(
  pool:W07WebhookPostgresPool,
  i:ReviseGrantPeriodInput,
):Promise<EntitlementGrant>{
  if(!str(i.grantId)||!Number.isSafeInteger(i.expectedVersion)||i.expectedVersion<1||
    !str(i.sourceId)||!str(i.beneficiaryId)||!date(i.expiresAt)||!str(i.reason,1000)||
    !str(i.idempotencyKey)||!str(i.correlationId)||!date(i.now)||
    (i.actorId!==null&&!str(i.actorId)))throw new GrantStoreError('VALIDATION_FAILED',400)
  const c=await pool.connect();let tx=false
  try{
    await c.query('BEGIN');tx=true
    const found=await c.query<Row>('SELECT '+cols+' FROM membership_entitlement_grants WHERE grant_id=$1 FOR UPDATE',[i.grantId])
    const current=found.rows[0]
    if(!current)throw new GrantStoreError('NOT_FOUND',404)
    if(current.source_type!=='SUBSCRIPTION'||current.source_id!==i.sourceId||
      current.beneficiary_id!==i.beneficiaryId)throw new GrantStoreError('CONFLICT',409)
    if(Date.parse(i.expiresAt)<=Date.parse(current.effective_at))throw new GrantStoreError('VALIDATION_FAILED',400)
    const fp=await sha256([i.grantId,i.expectedVersion,i.sourceType,i.sourceId,i.beneficiaryId,
      i.expiresAt,i.reason,i.actorId,i.correlationId])
    const replay=await c.query<{request_fingerprint:string}&Record<string,unknown>>(
      'SELECT request_fingerprint FROM membership_entitlement_grant_events WHERE grant_id=$1 AND idempotency_key=$2',
      [i.grantId,i.idempotencyKey])
    if(replay.rows[0]){
      if(replay.rows[0].request_fingerprint!==fp)throw new GrantStoreError('CONFLICT',409)
      await c.query('COMMIT');tx=false;return map(current)
    }
    if(current.version!==i.expectedVersion||!['ACTIVE','SUSPENDED','PENDING'].includes(current.status)||
      current.expires_at===i.expiresAt)throw new GrantStoreError('CONFLICT',409)
    const nextResult=await c.query<Row>(
      'UPDATE membership_entitlement_grants SET expires_at=$1::timestamptz,version=version+1,updated_at=$2::timestamptz '+
      'WHERE grant_id=$3 AND version=$4 AND source_type=$5 AND source_id=$6 AND beneficiary_id=$7 RETURNING '+cols,
      [i.expiresAt,i.now,i.grantId,i.expectedVersion,'SUBSCRIPTION',i.sourceId,i.beneficiaryId])
    const next=nextResult.rows[0]
    if(!next)throw new GrantStoreError('CONFLICT',409)
    await c.query(
      'INSERT INTO membership_entitlement_grant_events '+
      '(event_id,grant_id,grant_version,from_status,to_status,actor_id,reason,idempotency_key,request_fingerprint,correlation_id,expires_at_before,expires_at_after,created_at) '+
      'VALUES ($1,$2,$3,$4,$4,$5,$6,$7,$8,$9,$10::timestamptz,$11::timestamptz,$12::timestamptz)',
      ['gev_'+crypto.randomUUID(),i.grantId,next.version,current.status,i.actorId,i.reason,
        i.idempotencyKey,fp,i.correlationId,current.expires_at,i.expiresAt,i.now])
    await c.query('COMMIT');tx=false;return map(next)
  }catch(e){
    if(tx)await c.query('ROLLBACK').catch(()=>undefined)
    if(e instanceof GrantStoreError)throw e
    const code=typeof e==='object'&&e!==null&&'code'in e?String((e as {code?:unknown}).code??''):''
    if(code==='23505')throw new GrantStoreError('CONFLICT',409)
    throw new GrantStoreError('SERVICE_UNAVAILABLE',503)
  }finally{c.release()}
}
