import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import { createEntitlementGrant, type CreateGrantInput } from './entitlement-grant-postgres.js'

export class GiftMembershipStoreError extends Error {
  constructor(readonly code:'VALIDATION_FAILED'|'CONFLICT'|'NOT_FOUND'|'EXPIRED'|'SERVICE_UNAVAILABLE',readonly status:number){
    super(code);this.name='GiftMembershipStoreError'
  }
}
type QueryResult<T extends Record<string,unknown>>={rows:T[]}
type Client={query<T extends Record<string,unknown>=Record<string,unknown>>(sql:string,values?:unknown[]):Promise<QueryResult<T>>;release():void}
const valid=(v:unknown,max=256):v is string=>typeof v==='string'&&v.length>0&&v.length<=max&&v.trim()===v&&!/[\u0000-\u001f\u007f]/.test(v)
const iso=(v:string)=>Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v
const digest=async(v:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v)))).map(x=>x.toString(16).padStart(2,'0')).join('')
const fingerprint=async(v:unknown)=>digest(JSON.stringify(v))
export type CreateGiftInput=Readonly<{
 giftId:string;orderId:string;purchaserId:string;planId:string;planVersion:number
 ownerType:'CREATOR'|'COMMUNITY'|'PLATFORM';ownerId:string;entitlementKey:string
 resourceScopeType:'GLOBAL'|'CREATOR'|'CONTENT'|'COLLECTION';resourceScopeId:string
 durationDays:number;claimToken:string;claimExpiresAt:string;idempotencyKey:string;correlationId:string;now:string
}>
export type GiftClaimInput=Readonly<{claimToken:string;recipientId:string;grantId:string;idempotencyKey:string;correlationId:string;now:string}>
/** Persists gift state; payment confirmation is a separate authenticated W07 transition. */
export async function createPendingMembershipGift(pool:W07WebhookPostgresPool,i:CreateGiftInput):Promise<boolean>{
 if(!valid(i.giftId)||!valid(i.orderId)||!valid(i.purchaserId)||!valid(i.planId)||!Number.isSafeInteger(i.planVersion)||i.planVersion<1||
 !valid(i.ownerId)||!valid(i.entitlementKey,160)||!valid(i.resourceScopeId)||!Number.isSafeInteger(i.durationDays)||i.durationDays<1||i.durationDays>3650||
 !valid(i.claimToken,512)||!valid(i.idempotencyKey)||!valid(i.correlationId)||!iso(i.claimExpiresAt)||!iso(i.now)||Date.parse(i.claimExpiresAt)<=Date.parse(i.now))
 throw new GiftMembershipStoreError('VALIDATION_FAILED',400)
 const c=await pool.connect();let tx=false
 try{
  await c.query('BEGIN');tx=true
  const tokenDigest=await digest(i.claimToken),fp=await fingerprint([i.giftId,i.orderId,i.purchaserId,i.planId,i.planVersion,i.durationDays])
  const inserted=await c.query(
   "INSERT INTO membership_gifts (gift_id,order_id,purchaser_id,plan_id,plan_version,owner_type,owner_id,entitlement_key,resource_scope_type,resource_scope_id,duration_days,status,claim_token_digest,claim_expires_at,version,created_at,updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'PENDING_PAYMENT',$12,$13::timestamptz,1,$14::timestamptz,$14::timestamptz) ON CONFLICT DO NOTHING RETURNING gift_id",
   [i.giftId,i.orderId,i.purchaserId,i.planId,i.planVersion,i.ownerType,i.ownerId,i.entitlementKey,i.resourceScopeType,i.resourceScopeId,i.durationDays,tokenDigest,i.claimExpiresAt,i.now])
  if(inserted.rows.length!==1){
   const existing=await c.query<{
    gift_id:string;order_id:string;purchaser_id:string;plan_id:string;plan_version:number|string
    owner_type:string;owner_id:string;entitlement_key:string;resource_scope_type:string;resource_scope_id:string;duration_days:number|string
   }>(
    'SELECT gift_id,order_id,purchaser_id,plan_id,plan_version,owner_type,owner_id,entitlement_key,resource_scope_type,resource_scope_id,duration_days FROM membership_gifts WHERE order_id=$1',[i.orderId])
   const row=existing.rows[0]
   if(!row||row.gift_id!==i.giftId||row.purchaser_id!==i.purchaserId||row.plan_id!==i.planId||
    Number(row.plan_version)!==i.planVersion||row.owner_type!==i.ownerType||row.owner_id!==i.ownerId||
    row.entitlement_key!==i.entitlementKey||row.resource_scope_type!==i.resourceScopeType||
    row.resource_scope_id!==i.resourceScopeId||Number(row.duration_days)!==i.durationDays)
    throw new GiftMembershipStoreError('CONFLICT',409)
   await c.query('COMMIT');tx=false;return false
  }
  await c.query("INSERT INTO membership_gift_events(event_id,gift_id,gift_version,event_type,actor_id,idempotency_key,request_fingerprint,correlation_id,created_at) VALUES ($1,$2,1,'CREATED',$3,$4,$5,$6,$7::timestamptz)",
   ['gge_'+crypto.randomUUID(),i.giftId,i.purchaserId,i.idempotencyKey,fp,i.correlationId,i.now])
  await c.query('COMMIT');tx=false;return true
 }catch(e){if(tx)await c.query('ROLLBACK').catch(()=>undefined);if(e instanceof GiftMembershipStoreError)throw e;throw new GiftMembershipStoreError('SERVICE_UNAVAILABLE',503)}
 finally{c.release()}
}
/** Called only after W07 has verified the payment; token is stored as a digest only. */
export async function confirmMembershipGiftPayment(pool:W07WebhookPostgresPool,input:{giftId:string;idempotencyKey:string;correlationId:string;now:string}):Promise<void>{
 if(!valid(input.giftId)||!valid(input.idempotencyKey)||!valid(input.correlationId)||!iso(input.now))throw new GiftMembershipStoreError('VALIDATION_FAILED',400)
 const c=await pool.connect();let tx=false
 try{
  await c.query('BEGIN');tx=true
  const r=await c.query<{gift_id:string;version:number|string;status:string}>('SELECT gift_id,version,status FROM membership_gifts WHERE gift_id=$1 FOR UPDATE',[input.giftId])
  const g=r.rows[0];if(!g)throw new GiftMembershipStoreError('NOT_FOUND',404)
  const currentVersion=Number(g.version);if(!Number.isSafeInteger(currentVersion)||currentVersion<1)throw new GiftMembershipStoreError('SERVICE_UNAVAILABLE',503)
  const fp=await fingerprint([input.giftId,'PAYMENT_CONFIRMED'])
  const replay=await c.query<{request_fingerprint:string}>('SELECT request_fingerprint FROM membership_gift_events WHERE gift_id=$1 AND idempotency_key=$2',[input.giftId,input.idempotencyKey])
  if(replay.rows[0]){if(replay.rows[0].request_fingerprint!==fp)throw new GiftMembershipStoreError('CONFLICT',409);await c.query('COMMIT');tx=false;return}
  // A refund webhook may win the race with the payment-success webhook.
  // Once refund reconciliation has started or completed, a late payment event
  // must not resurrect the gift or turn an already-refunded payment into retries.
  if(g.status==='REFUND_PENDING'||g.status==='REFUNDED'){
   await c.query('COMMIT');tx=false;return
  }
  if(g.status!=='PENDING_PAYMENT')throw new GiftMembershipStoreError('CONFLICT',409)
  const next=await c.query('UPDATE membership_gifts SET status=\'READY\',version=version+1,updated_at=$1::timestamptz WHERE gift_id=$2 AND version=$3 RETURNING gift_id',[input.now,input.giftId,currentVersion])
  if(next.rows.length!==1)throw new GiftMembershipStoreError('CONFLICT',409)
  await c.query("INSERT INTO membership_gift_events(event_id,gift_id,gift_version,event_type,actor_id,idempotency_key,request_fingerprint,correlation_id,created_at) VALUES ($1,$2,$3,'PAYMENT_CONFIRMED',NULL,$4,$5,$6,$7::timestamptz)",
   ['gge_'+crypto.randomUUID(),input.giftId,currentVersion+1,input.idempotencyKey,fp,input.correlationId,input.now])
  await c.query('COMMIT');tx=false
 }catch(e){if(tx)await c.query('ROLLBACK').catch(()=>undefined);if(e instanceof GiftMembershipStoreError)throw e;throw new GiftMembershipStoreError('SERVICE_UNAVAILABLE',503)}
 finally{c.release()}
}
/** Resolves a gift only from the exact successful finance Payment and immutable Order. */
export async function confirmMembershipGiftPaymentForVerifiedPayment(
 getMembershipPool:()=>W07WebhookPostgresPool|undefined,
 financePool:W07WebhookPostgresPool,
 input:{paymentId:string;merchantId:string;correlationId:string;now:string},
):Promise<boolean>{
 if(!valid(input.paymentId)||!valid(input.merchantId)||!valid(input.correlationId)||!iso(input.now))
  throw new GiftMembershipStoreError('VALIDATION_FAILED',400)
 const paid=await financePool.query<{order_id:string;customer_id:string;payment_status:string;payment_amount_minor:string;payment_currency:string;order_total_minor:string;order_currency:string;has_gift_marker:boolean}>(
  "SELECT p.order_id,p.customer_id,p.status AS payment_status,p.amount_minor::text AS payment_amount_minor,p.currency AS payment_currency,o.total_minor::text AS order_total_minor,o.currency AS order_currency,EXISTS(SELECT 1 FROM order_lines l WHERE l.order_id=o.order_id AND (l.item_snapshot_json::jsonb->'membershipGift'->>'version')='1') AS has_gift_marker FROM payments p INNER JOIN orders o ON o.order_id=p.order_id AND o.customer_id=p.customer_id WHERE p.payment_id=$1 AND p.provider='hyperswitch' AND p.merchant_id=$2",
  [input.paymentId,input.merchantId])
 const payment=paid.rows[0]
 if(!payment)return false
 const amount=Number(payment.payment_amount_minor),total=Number(payment.order_total_minor)
 if(!payment.has_gift_marker)return false
 if(payment.payment_status!=='succeeded'||!Number.isSafeInteger(amount)||amount<1||amount!==total||
   payment.payment_currency!==payment.order_currency||!/^[A-Z]{3}$/.test(payment.order_currency))
  throw new GiftMembershipStoreError('CONFLICT',409)
 const orderLines=await financePool.query<{item_ref:string;item_version:string|number;item_type:string;quantity:string;item_snapshot_json:string}>(
  'SELECT item_ref,item_version,item_type,quantity::text AS quantity,item_snapshot_json::text AS item_snapshot_json FROM order_lines WHERE order_id=$1 ORDER BY order_line_id',[payment.order_id])
 if(orderLines.rows.length!==1||orderLines.rows[0]!.item_type!=='MEMBERSHIP_PLAN'||orderLines.rows[0]!.quantity!=='1')return false
 let snapshot:unknown
 try{snapshot=JSON.parse(orderLines.rows[0]!.item_snapshot_json) as unknown}catch{throw new GiftMembershipStoreError('SERVICE_UNAVAILABLE',503)}
 const giftMarker=snapshot&&typeof snapshot==='object'&&!Array.isArray(snapshot)
  ?(snapshot as Record<string,unknown>).membershipGift:undefined
 if(giftMarker===undefined)return false
 if(!giftMarker||typeof giftMarker!=='object'||Array.isArray(giftMarker)||(giftMarker as Record<string,unknown>).version!==1)
  throw new GiftMembershipStoreError('CONFLICT',409)
 const snapshotRecord=snapshot as Record<string,unknown>
 const snapshotPlanVersion=Number(orderLines.rows[0]!.item_version)
 if(snapshotRecord.planId!==orderLines.rows[0]!.item_ref||
   !Number.isSafeInteger(snapshotPlanVersion)||snapshotPlanVersion<1||
   snapshotRecord.planVersion!==snapshotPlanVersion||
   typeof snapshotRecord.creatorId!=='string'||snapshotRecord.sellerRole!=='CREATOR'||
   snapshotRecord.sellerId!==snapshotRecord.creatorId||snapshotRecord.offerKind!=='STANDARD'||
   snapshotRecord.trialPeriodDays!==0||
   (snapshotRecord.billingInterval!=='MONTHLY'&&snapshotRecord.billingInterval!=='YEARLY'))
  throw new GiftMembershipStoreError('CONFLICT',409)
 const membershipPool=getMembershipPool()
 if(!membershipPool)throw new GiftMembershipStoreError('SERVICE_UNAVAILABLE',503)
 const gifts=await membershipPool.query<{gift_id:string;plan_id:string;plan_version:number|string;owner_id:string;status:string}>(
  'SELECT gift_id,plan_id,plan_version,owner_id,status FROM membership_gifts WHERE order_id=$1 AND purchaser_id=$2',[payment.order_id,payment.customer_id])
 if(gifts.rows.length!==1||gifts.rows[0]!.plan_id!==orderLines.rows[0]!.item_ref||
   Number(gifts.rows[0]!.plan_version)!==snapshotPlanVersion||gifts.rows[0]!.owner_id!==snapshotRecord.creatorId)
  throw new GiftMembershipStoreError('SERVICE_UNAVAILABLE',503)
 await confirmMembershipGiftPayment(membershipPool,{
  giftId:gifts.rows[0]!.gift_id,idempotencyKey:'gift-payment:'+input.paymentId,
  correlationId:input.correlationId,now:input.now,
 })
 return true
}

/** Sender-authorized token rotation supports safe recovery when a checkout response is lost. */
export async function rotateMembershipGiftClaimToken(
 pool:W07WebhookPostgresPool,
 input:{giftId:string;purchaserId:string;claimToken:string;claimExpiresAt:string;idempotencyKey:string;correlationId:string;now:string},
):Promise<{status:string;rotated:boolean}>{
 if(!valid(input.giftId)||!valid(input.purchaserId)||!valid(input.claimToken,512)||
   !valid(input.idempotencyKey)||!valid(input.correlationId)||!iso(input.claimExpiresAt)||!iso(input.now)||
   Date.parse(input.claimExpiresAt)<=Date.parse(input.now))
  throw new GiftMembershipStoreError('VALIDATION_FAILED',400)
 const c=await pool.connect();let tx=false
 try{
  await c.query('BEGIN');tx=true
  const r=await c.query<{gift_id:string;purchaser_id:string;version:number|string;status:string}>(
   'SELECT gift_id,purchaser_id,version,status FROM membership_gifts WHERE gift_id=$1 FOR UPDATE',[input.giftId])
  const g=r.rows[0];if(!g||g.purchaser_id!==input.purchaserId)throw new GiftMembershipStoreError('NOT_FOUND',404)
  const currentVersion=Number(g.version)
  if(!Number.isSafeInteger(currentVersion)||currentVersion<1)throw new GiftMembershipStoreError('SERVICE_UNAVAILABLE',503)
  if(g.status!=='PENDING_PAYMENT'&&g.status!=='READY'){
   await c.query('COMMIT');tx=false;return {status:g.status,rotated:false}
  }
  const tokenDigest=await digest(input.claimToken)
  const fp=await fingerprint([input.giftId,input.purchaserId,tokenDigest,input.claimExpiresAt])
  const replay=await c.query<{request_fingerprint:string}>(
   'SELECT request_fingerprint FROM membership_gift_events WHERE gift_id=$1 AND idempotency_key=$2',
   [input.giftId,input.idempotencyKey])
  if(replay.rows[0]){
   if(replay.rows[0].request_fingerprint!==fp)throw new GiftMembershipStoreError('CONFLICT',409)
   await c.query('COMMIT');tx=false;return {status:g.status,rotated:true}
  }
  const changed=await c.query(
   "UPDATE membership_gifts SET claim_token_digest=$1,claim_expires_at=$2::timestamptz,version=version+1,updated_at=$3::timestamptz WHERE gift_id=$4 AND purchaser_id=$5 AND version=$6 AND status IN ('PENDING_PAYMENT','READY') RETURNING gift_id",
   [tokenDigest,input.claimExpiresAt,input.now,input.giftId,input.purchaserId,currentVersion])
  if(changed.rows.length!==1)throw new GiftMembershipStoreError('CONFLICT',409)
  await c.query(
   "INSERT INTO membership_gift_events(event_id,gift_id,gift_version,event_type,actor_id,idempotency_key,request_fingerprint,correlation_id,created_at) VALUES ($1,$2,$3,'TOKEN_ROTATED',$4,$5,$6,$7,$8::timestamptz)",
   ['gge_'+crypto.randomUUID(),input.giftId,currentVersion+1,input.purchaserId,input.idempotencyKey,fp,input.correlationId,input.now])
  await c.query('COMMIT');tx=false;return {status:g.status,rotated:true}
 }catch(e){if(tx)await c.query('ROLLBACK').catch(()=>undefined);if(e instanceof GiftMembershipStoreError)throw e;throw new GiftMembershipStoreError('SERVICE_UNAVAILABLE',503)}
 finally{c.release()}
}

/** Atomic one-time claim; outbox delivery can safely retry without issuing a second claim. */
export async function claimMembershipGift(pool:W07WebhookPostgresPool,i:GiftClaimInput):Promise<{giftId:string;grantId:string}>{
 if(!valid(i.claimToken,512)||!valid(i.recipientId)||!valid(i.grantId)||!valid(i.idempotencyKey)||!valid(i.correlationId)||!iso(i.now))
 throw new GiftMembershipStoreError('VALIDATION_FAILED',400)
 const tokenDigest=await digest(i.claimToken),c=await pool.connect();let tx=false
 try{
  await c.query('BEGIN');tx=true
  const r=await c.query<{gift_id:string;version:number|string;status:string;claim_expires_at:string;grant_id:string|null;plan_id:string;plan_version:number;owner_type:string;owner_id:string;entitlement_key:string;resource_scope_type:string;resource_scope_id:string;duration_days:number;recipient_id:string}>(
   'SELECT gift_id,version,status,claim_expires_at,grant_id,plan_id,plan_version,owner_type,owner_id,entitlement_key,resource_scope_type,resource_scope_id,duration_days,recipient_id FROM membership_gifts WHERE claim_token_digest=$1 FOR UPDATE',[tokenDigest])
  const g=r.rows[0];if(!g)throw new GiftMembershipStoreError('NOT_FOUND',404)
  const currentVersion=Number(g.version);if(!Number.isSafeInteger(currentVersion)||currentVersion<1)throw new GiftMembershipStoreError('SERVICE_UNAVAILABLE',503)
  const fp=await fingerprint([g.gift_id,i.recipientId,i.grantId])
  const replay=await c.query<{request_fingerprint:string}&Record<string,unknown>>('SELECT request_fingerprint FROM membership_gift_events WHERE gift_id=$1 AND idempotency_key=$2',[g.gift_id,i.idempotencyKey])
  if(replay.rows[0]){
   if(replay.rows[0].request_fingerprint!==fp||g.status!=='CLAIMED'||g.recipient_id!==i.recipientId||g.grant_id!==i.grantId)throw new GiftMembershipStoreError('CONFLICT',409)
   await c.query('COMMIT');tx=false;return {giftId:g.gift_id,grantId:g.grant_id}
  }
  if(g.status!=='READY')throw new GiftMembershipStoreError('CONFLICT',409)
  if(Date.parse(g.claim_expires_at)<=Date.parse(i.now))throw new GiftMembershipStoreError('EXPIRED',410)
  const expiresAt=new Date(Date.parse(i.now)+g.duration_days*86400000).toISOString()
  const grantPayload:CreateGrantInput={grantId:i.grantId,subjectId:i.recipientId,beneficiaryId:i.recipientId,ownerType:g.owner_type as CreateGrantInput['ownerType'],ownerId:g.owner_id,sourceType:'GIFT_REDEMPTION',sourceId:g.gift_id,planId:g.plan_id,offerId:null,sourceVersion:g.plan_version,entitlementKey:g.entitlement_key,resourceScopeType:g.resource_scope_type as CreateGrantInput['resourceScopeType'],resourceScopeId:g.resource_scope_id,effectiveAt:i.now,expiresAt,status:'ACTIVE',grantReason:'gift membership redemption',revokeReason:null,idempotencyKey:'gift-grant:'+g.gift_id,correlationId:i.correlationId,grantedByActorId:null,w06AuditEventId:null}
  const changed=await c.query('UPDATE membership_gifts SET status=\'CLAIMED\',recipient_id=$1,claimed_at=$2::timestamptz,grant_id=$3,version=version+1,updated_at=$2::timestamptz WHERE gift_id=$4 AND version=$5 AND status=\'READY\' RETURNING gift_id',[i.recipientId,i.now,i.grantId,g.gift_id,currentVersion])
  if(changed.rows.length!==1)throw new GiftMembershipStoreError('CONFLICT',409)
  await c.query("INSERT INTO membership_gift_grant_outbox(outbox_id,gift_id,grant_id,payload_json,state,available_at,created_at,updated_at) VALUES ($1,$2,$3,$4::jsonb,'PENDING',$5::timestamptz,$5::timestamptz,$5::timestamptz)",
   ['ggo_'+crypto.randomUUID(),g.gift_id,i.grantId,JSON.stringify(grantPayload),i.now])
  await c.query("INSERT INTO membership_gift_events(event_id,gift_id,gift_version,event_type,actor_id,idempotency_key,request_fingerprint,correlation_id,created_at) VALUES ($1,$2,$3,'CLAIMED',$4,$5,$6,$7,$8::timestamptz)",
   ['gge_'+crypto.randomUUID(),g.gift_id,currentVersion+1,i.recipientId,i.idempotencyKey,fp,i.correlationId,i.now])
  await c.query('COMMIT');tx=false;return {giftId:g.gift_id,grantId:i.grantId}
 }catch(e){if(tx)await c.query('ROLLBACK').catch(()=>undefined);if(e instanceof GiftMembershipStoreError)throw e;throw new GiftMembershipStoreError('SERVICE_UNAVAILABLE',503)}
 finally{c.release()}
}

/** Delivers one durable outbox item. Grant creation is independently idempotent. */
export async function deliverMembershipGiftGrantOutbox(pool:W07WebhookPostgresPool,now:string):Promise<boolean>{
 if(!iso(now))throw new GiftMembershipStoreError('VALIDATION_FAILED',400)
 const c=await pool.connect();let tx=false
 let item:{outbox_id:string;gift_id:string;grant_id:string;payload_json:CreateGrantInput}|undefined
 try{
  await c.query('BEGIN');tx=true
  const r=await c.query<{outbox_id:string;gift_id:string;grant_id:string;payload_json:CreateGrantInput}>(
   "SELECT o.outbox_id,o.gift_id,o.grant_id,o.payload_json FROM membership_gift_grant_outbox o "+
   "JOIN membership_gifts g ON g.gift_id=o.gift_id AND g.status='CLAIMED' "+
   "WHERE (o.state='PENDING' AND o.available_at<=$1::timestamptz) OR (o.state='PROCESSING' AND o.locked_at<=$1::timestamptz - INTERVAL '5 minutes') "+
   "ORDER BY o.created_at,o.outbox_id LIMIT 1 FOR UPDATE OF o,g SKIP LOCKED",[now])
  item=r.rows[0]
  if(!item){await c.query('COMMIT');tx=false;return false}
  await c.query("UPDATE membership_gift_grant_outbox SET state='PROCESSING',attempts=attempts+1,locked_at=$1::timestamptz,updated_at=$1::timestamptz WHERE outbox_id=$2",[now,item.outbox_id])
  await c.query('COMMIT');tx=false
 }catch(e){if(tx)await c.query('ROLLBACK').catch(()=>undefined);throw new GiftMembershipStoreError('SERVICE_UNAVAILABLE',503)}
 finally{c.release()}
 if(!item)return false
 try{
  await createEntitlementGrant(pool,item.payload_json,now)
  const done=await pool.query("UPDATE membership_gift_grant_outbox SET state='DELIVERED',delivered_at=$1::timestamptz,locked_at=NULL,last_error_code=NULL,updated_at=$1::timestamptz WHERE outbox_id=$2 AND state='PROCESSING' RETURNING outbox_id",[now,item.outbox_id])
  if(done.rows.length!==1)throw new GiftMembershipStoreError('CONFLICT',409)

  return true
 }catch(e){
  await pool.query("UPDATE membership_gift_grant_outbox SET state=CASE WHEN attempts>=12 THEN 'DEAD' ELSE 'PENDING' END,available_at=$1::timestamptz + LEAST(3600,POWER(2,LEAST(attempts,10))) * INTERVAL '1 second',locked_at=NULL,last_error_code='GRANT_DELIVERY_FAILED',updated_at=$1::timestamptz WHERE outbox_id=$2 AND state='PROCESSING'",[now,item.outbox_id]).catch(()=>undefined)
  throw e instanceof GiftMembershipStoreError?e:new GiftMembershipStoreError('SERVICE_UNAVAILABLE',503)
 }
}


export type MembershipGiftSummary=Readonly<{
 giftId:string;orderId:string;status:string;planId:string;durationDays:number
 purchaserId:string;recipientId:string|null;claimExpiresAt:string|null;claimedAt:string|null
 grantId:string|null;createdAt:string;updatedAt:string
}>

/** Returns only the caller's own gifts; claim-token digests and outbox payloads never leave W07. */
export async function listMembershipGiftsForActor(
 pool:W07WebhookPostgresPool,
 input:{actorId:string;limit:number;cursor?:string|null},
):Promise<Readonly<{items:MembershipGiftSummary[];nextCursor:string|null}>>{
 if(!valid(input.actorId)||!Number.isSafeInteger(input.limit)||input.limit<1||input.limit>50||
   (input.cursor!==undefined&&input.cursor!==null&&!valid(input.cursor,256)))
  throw new GiftMembershipStoreError('VALIDATION_FAILED',400)
 try{
  const result=await pool.query<{
   gift_id:string;order_id:string;status:string;plan_id:string;duration_days:number
   purchaser_id:string;recipient_id:string|null;claim_expires_at:string|null;claimed_at:string|null
   grant_id:string|null;created_at:string;updated_at:string
  }>(
   "SELECT gift_id,order_id,status,plan_id,duration_days,purchaser_id,recipient_id,"+
   "CASE WHEN claim_expires_at IS NULL THEN NULL ELSE to_char(claim_expires_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') END AS claim_expires_at,"+
   "CASE WHEN claimed_at IS NULL THEN NULL ELSE to_char(claimed_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') END AS claimed_at,"+
   "grant_id,to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS created_at,"+
   "to_char(updated_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS updated_at "+
   "FROM membership_gifts WHERE (purchaser_id=$1 OR recipient_id=$1) AND ($2::text IS NULL OR gift_id<$2) "+
   "ORDER BY gift_id DESC LIMIT $3",
   [input.actorId,input.cursor??null,input.limit+1])
  const hasMore=result.rows.length>input.limit
  const rows=result.rows.slice(0,input.limit)
  return {items:rows.map(r=>({giftId:r.gift_id,orderId:r.order_id,status:r.status,planId:r.plan_id,
   durationDays:Number(r.duration_days),purchaserId:r.purchaser_id,recipientId:r.recipient_id,
   claimExpiresAt:r.claim_expires_at,claimedAt:r.claimed_at,grantId:r.grant_id,
   createdAt:r.created_at,updatedAt:r.updated_at})),nextCursor:hasMore?(rows.at(-1)?.gift_id??null):null}
 }catch{throw new GiftMembershipStoreError('SERVICE_UNAVAILABLE',503)}
}

/** Bounded expiry sweep. Each READY -> EXPIRED transition and immutable event commit atomically. */
export async function expireReadyMembershipGifts(
 pool:W07WebhookPostgresPool,now:string,limit=100,
):Promise<number>{
 if(!iso(now)||!Number.isSafeInteger(limit)||limit<1||limit>500)
  throw new GiftMembershipStoreError('VALIDATION_FAILED',400)
 const c=await pool.connect();let tx=false
 try{
  await c.query('BEGIN');tx=true
  const due=await c.query<{gift_id:string;version:number|string}>(
   "SELECT gift_id,version FROM membership_gifts WHERE status='READY' AND claim_expires_at<=$1::timestamptz "+
   "ORDER BY claim_expires_at,gift_id LIMIT $2 FOR UPDATE SKIP LOCKED",[now,limit])
  for(const gift of due.rows){
   const version=Number(gift.version)
   if(!Number.isSafeInteger(version)||version<1)throw new GiftMembershipStoreError('SERVICE_UNAVAILABLE',503)
   const next=await c.query(
    "UPDATE membership_gifts SET status='EXPIRED',claim_token_digest=NULL,version=version+1,updated_at=$1::timestamptz "+
    "WHERE gift_id=$2 AND status='READY' AND version=$3 RETURNING gift_id",[now,gift.gift_id,version])
   if(next.rows.length!==1)throw new GiftMembershipStoreError('CONFLICT',409)
   const fp=await fingerprint([gift.gift_id,'EXPIRED',version+1])
   await c.query(
    "INSERT INTO membership_gift_events(event_id,gift_id,gift_version,event_type,actor_id,idempotency_key,request_fingerprint,correlation_id,created_at) "+
    "VALUES ($1,$2,$3,'EXPIRED',NULL,$4,$5,$6,$7::timestamptz)",
    ['gge_'+crypto.randomUUID(),gift.gift_id,version+1,'gift-expire:'+gift.gift_id+':'+String(version+1),fp,'gift-expiry-sweep',now])
  }
  await c.query('COMMIT');tx=false;return due.rows.length
 }catch(e){
  if(tx)await c.query('ROLLBACK').catch(()=>undefined)
  if(e instanceof GiftMembershipStoreError)throw e
  throw new GiftMembershipStoreError('SERVICE_UNAVAILABLE',503)
 }finally{c.release()}
}

/** Operator-triggered bounded recovery of DEAD grant deliveries; stable grant idempotency prevents duplicates. */
export async function requeueDeadMembershipGiftGrantOutbox(
 pool:W07WebhookPostgresPool,now:string,limit=25,
):Promise<number>{
 if(!iso(now)||!Number.isSafeInteger(limit)||limit<1||limit>100)
  throw new GiftMembershipStoreError('VALIDATION_FAILED',400)
 const c=await pool.connect();let tx=false
 try{
  await c.query('BEGIN');tx=true
  const picked=await c.query<{outbox_id:string}>(
   "SELECT o.outbox_id FROM membership_gift_grant_outbox o JOIN membership_gifts g ON g.gift_id=o.gift_id "+
   "WHERE o.state='DEAD' AND g.status='CLAIMED' "+
   "ORDER BY o.updated_at,o.outbox_id LIMIT $1 FOR UPDATE OF o SKIP LOCKED",[limit])
  for(const item of picked.rows){
   await c.query(
    "UPDATE membership_gift_grant_outbox SET state='PENDING',attempts=0,available_at=$1::timestamptz,"+
    "locked_at=NULL,last_error_code=NULL,updated_at=$1::timestamptz WHERE outbox_id=$2 AND state='DEAD'",
    [now,item.outbox_id])
  }
  await c.query('COMMIT');tx=false;return picked.rows.length
 }catch(e){
  if(tx)await c.query('ROLLBACK').catch(()=>undefined)
  throw e instanceof GiftMembershipStoreError?e:new GiftMembershipStoreError('SERVICE_UNAVAILABLE',503)
 }finally{c.release()}
}
