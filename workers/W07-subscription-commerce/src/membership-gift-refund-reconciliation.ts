import type {W07WebhookPostgresPool} from './payment-webhook-database-postgres.js'
import {transitionEntitlementGrant} from './entitlement-grant-postgres.js'

type GiftFinanceRow={refund_id:string;payment_id:string;order_id:string;customer_id:string;refund_status:string;refund_amount:string|number;refund_currency:string;payment_status:string;payment_amount:string|number;payment_currency:string;order_total:string|number;order_currency:string;merchant_id:string}
type GiftLine={order_line_id:string;item_type:string;item_ref:string;item_version:string|number;quantity:string|number;line_total_minor:string|number;item_snapshot_json:string}
type GiftRow={gift_id:string;status:string;version:string|number;purchaser_id:string;recipient_id:string|null;grant_id:string|null;plan_id:string;plan_version:string|number;owner_id:string}
const id=(v:unknown)=>typeof v==='string'&&v.length>0&&v.length<=256&&v.trim()===v&&!/[\u0000-\u001f\u007f]/.test(v)
const integer=(v:unknown)=>{const n=typeof v==='number'?v:typeof v==='string'?Number(v):NaN;return Number.isSafeInteger(n)&&n>=0?n:null}
export type GiftRefundResult=Readonly<{outcome:'APPLIED'|'ALREADY_APPLIED'|'NOT_GIFT'|'RECONCILIATION_REQUIRED';giftId?:string;grantRevoked:boolean;reasonCode?:string}>

/**
 * Finance is the refund authority. Only a succeeded refund covering the complete
 * gift-only order can revoke the gift. The membership transition is resumable:
 * REFUND_PENDING is committed before changing the independently stored grant.
 */
export async function reconcileSucceededMembershipGiftRefund(
 finance:W07WebhookPostgresPool,membership:W07WebhookPostgresPool,
 refundId:string,merchantId:string,now=new Date().toISOString(),
):Promise<GiftRefundResult>{
 if(!/^ref_[A-Za-z0-9]{26}$/.test(refundId)||!id(merchantId)||!Number.isFinite(Date.parse(now))||new Date(now).toISOString()!==now)
  return {outcome:'RECONCILIATION_REQUIRED',grantRevoked:false,reasonCode:'GIFT_REFUND_INPUT_INVALID'}
 const facts=await finance.query<GiftFinanceRow & Record<string,unknown>>(
  'SELECT r.refund_id,r.payment_id,r.order_id,r.customer_id,r.status AS refund_status,r.amount_minor::text AS refund_amount,r.currency AS refund_currency,'+
  'p.status AS payment_status,p.amount_minor::text AS payment_amount,p.currency AS payment_currency,o.total_minor::text AS order_total,o.currency AS order_currency,p.merchant_id '+
  'FROM refunds r JOIN payments p ON p.payment_id=r.payment_id AND p.order_id=r.order_id AND p.customer_id=r.customer_id AND p.provider=r.provider AND p.merchant_id=r.merchant_id '+
  'JOIN orders o ON o.order_id=r.order_id AND o.customer_id=r.customer_id '+
  'WHERE r.refund_id=$1 AND r.provider=$2 AND r.merchant_id=$3 LIMIT 2',[refundId,'hyperswitch',merchantId])
 if(facts.rows.length!==1)return {outcome:'RECONCILIATION_REQUIRED',grantRevoked:false,reasonCode:'GIFT_REFUND_FACT_NOT_UNIQUE'}
 const f=facts.rows[0]
 const amount=integer(f.refund_amount),payment=integer(f.payment_amount),total=integer(f.order_total)
 if(f.refund_status!=='SUCCEEDED'||f.payment_status!=='succeeded'||!id(f.payment_id)||!id(f.order_id)||!id(f.customer_id)||
  amount===null||payment===null||total===null||amount<1||amount!==payment||payment!==total||
  f.refund_currency!==f.payment_currency||f.payment_currency!==f.order_currency||!/^([A-Z]{3})$/.test(f.refund_currency))
  return {outcome:'RECONCILIATION_REQUIRED',grantRevoked:false,reasonCode:'GIFT_REFUND_NOT_FULL_SETTLED_ORDER'}
 const lines=await finance.query<GiftLine & Record<string,unknown>>(
  'SELECT order_line_id,item_type,item_ref,item_version,quantity::text AS quantity,line_total_minor::text AS line_total_minor,item_snapshot_json::text AS item_snapshot_json '+
  'FROM order_lines WHERE order_id=$1 ORDER BY order_line_id LIMIT 2',[f.order_id])
 if(lines.rows.length!==1)return {outcome:'RECONCILIATION_REQUIRED',grantRevoked:false,reasonCode:'GIFT_REFUND_ORDER_LINE_NOT_UNIQUE'}
 const line=lines.rows[0];let snapshot:unknown
 try{snapshot=JSON.parse(line.item_snapshot_json)}catch{return {outcome:'RECONCILIATION_REQUIRED',grantRevoked:false,reasonCode:'GIFT_REFUND_SNAPSHOT_INVALID'}}
 if(line.item_type!=='MEMBERSHIP_PLAN'||integer(line.quantity)!==1||integer(line.line_total_minor)!==amount||
  !snapshot||typeof snapshot!=='object'||Array.isArray(snapshot))
  return {outcome:'NOT_GIFT',grantRevoked:false}
 const snapshotRecord=snapshot as Record<string,unknown>
 const marker=snapshotRecord.membershipGift
 if(marker===undefined)return {outcome:'NOT_GIFT',grantRevoked:false}
 const itemVersion=integer(line.item_version)
 if(!marker||typeof marker!=='object'||Array.isArray(marker)||
  (marker as Record<string,unknown>).version!==1||
  snapshotRecord.planId!==line.item_ref||itemVersion===null||itemVersion<1||
  snapshotRecord.planVersion!==itemVersion||typeof snapshotRecord.creatorId!=='string'||
  snapshotRecord.sellerRole!=='CREATOR'||snapshotRecord.sellerId!==snapshotRecord.creatorId)
  return {outcome:'RECONCILIATION_REQUIRED',grantRevoked:false,reasonCode:'GIFT_REFUND_SNAPSHOT_MISMATCH'}
 const c=await membership.connect();let tx=false;let gift:GiftRow|undefined
 try{
  await c.query('BEGIN');tx=true
  const rows=await c.query<GiftRow & Record<string,unknown>>(
   'SELECT gift_id,status,version::text AS version,purchaser_id,recipient_id,grant_id,plan_id,plan_version,owner_id FROM membership_gifts WHERE order_id=$1 AND purchaser_id=$2 FOR UPDATE',[f.order_id,f.customer_id])
  if(rows.rows.length!==1){await c.query('ROLLBACK');tx=false;return {outcome:'RECONCILIATION_REQUIRED',grantRevoked:false,reasonCode:'GIFT_REFUND_GIFT_NOT_UNIQUE'}}
  gift=rows.rows[0]
  if(gift.plan_id!==line.item_ref||integer(gift.plan_version)!==itemVersion||gift.owner_id!==snapshotRecord.creatorId){
   await c.query('ROLLBACK');tx=false
   return {outcome:'RECONCILIATION_REQUIRED',giftId:gift.gift_id,grantRevoked:false,reasonCode:'GIFT_REFUND_GIFT_SNAPSHOT_MISMATCH'}
  }
  const version=integer(gift.version)
  if(version===null||version<1||!id(gift.gift_id)){throw new Error('GIFT_ROW_INVALID')}
  if(gift.status==='REFUNDED'){await c.query('COMMIT');tx=false;return {outcome:'ALREADY_APPLIED',giftId:gift.gift_id,grantRevoked:false}}
  if(!['PENDING_PAYMENT','READY','CLAIMED','REFUND_PENDING'].includes(gift.status)){
   await c.query('ROLLBACK');tx=false;return {outcome:'RECONCILIATION_REQUIRED',giftId:gift.gift_id,grantRevoked:false,reasonCode:'GIFT_STATUS_NOT_REFUNDABLE'}
  }
  if(gift.status!=='REFUND_PENDING'){
   const changed=await c.query("UPDATE membership_gifts SET status='REFUND_PENDING',claim_token_digest=NULL,version=version+1,updated_at=$1::timestamptz WHERE gift_id=$2 AND version=$3 RETURNING gift_id",[now,gift.gift_id,version])
   if(changed.rows.length!==1)throw new Error('GIFT_REFUND_VERSION_CONFLICT')
   await c.query("INSERT INTO membership_gift_events(event_id,gift_id,gift_version,event_type,actor_id,idempotency_key,request_fingerprint,correlation_id,created_at) VALUES ($1,$2,$3,'REFUND_REQUESTED',NULL,$4,$5,$6,$7::timestamptz)",
    ['gge_'+crypto.randomUUID(),gift.gift_id,version+1,'gift-refund-request:'+refundId,refundId,'refund:'+refundId,now])
  }else{
   const exists=await c.query('SELECT event_id FROM membership_gift_events WHERE gift_id=$1 AND idempotency_key=$2',[gift.gift_id,'gift-refund-request:'+refundId])
   if(!exists.rows.length)throw new Error('GIFT_REFUND_EVENT_MISSING')
  }
  await c.query('COMMIT');tx=false
 }catch(e){if(tx)await c.query('ROLLBACK').catch(()=>undefined);throw e}
 finally{c.release()}
 if(!gift)return {outcome:'RECONCILIATION_REQUIRED',grantRevoked:false,reasonCode:'GIFT_ROW_MISSING'}
 let giftGrantOutboxCancelled=false
 let grantRevoked=false
 if((gift.status==='CLAIMED'||gift.status==='REFUND_PENDING')&&(gift.grant_id!==null||gift.recipient_id!==null)){
  const outbox=await membership.query<{state:string}&Record<string,unknown>>(
   'SELECT state FROM membership_gift_grant_outbox WHERE gift_id=$1 LIMIT 2',[gift.gift_id])
  if(outbox.rows.length!==1)return {outcome:'RECONCILIATION_REQUIRED',giftId:gift.gift_id,grantRevoked:false,reasonCode:'GIFT_REFUND_OUTBOX_NOT_UNIQUE'}
  if(outbox.rows[0]!.state==='PENDING'){
   const cancelled=await membership.query(
    "UPDATE membership_gift_grant_outbox SET state='DEAD',locked_at=NULL,last_error_code='GIFT_REFUNDED',updated_at=$1::timestamptz WHERE gift_id=$2 AND state='PENDING' RETURNING outbox_id",[now,gift.gift_id])
   giftGrantOutboxCancelled=cancelled.rows.length===1
  }else if(outbox.rows[0]!.state==='DEAD'){
   giftGrantOutboxCancelled=true
  }else if(outbox.rows[0]!.state==='PROCESSING'){
   return {outcome:'RECONCILIATION_REQUIRED',giftId:gift.gift_id,grantRevoked:false,reasonCode:'GIFT_REFUND_GRANT_DELIVERY_IN_FLIGHT'}
  }
 }
 if((gift.status==='CLAIMED'||gift.status==='REFUND_PENDING')&&(gift.grant_id!==null||gift.recipient_id!==null)){
  if(!gift.grant_id||!gift.recipient_id)return {outcome:'RECONCILIATION_REQUIRED',giftId:gift.gift_id,grantRevoked:false,reasonCode:'GIFT_REFUND_CLAIM_IDENTITY_MISSING'}
  // Outbox state is not proof that grant creation did or did not commit. A prior
  // attempt may have created the grant and then failed while marking the outbox
  // DELIVERED. Always inspect the authoritative grant row, even after cancelling
  // a PENDING/DEAD outbox item.
  const grants=await membership.query<{grant_id:string;status:string;version:string|number;source_type:string;source_id:string;beneficiary_id:string;owner_id:string}>(
   'SELECT grant_id,status,version::text AS version,source_type,source_id,beneficiary_id,owner_id FROM membership_entitlement_grants WHERE grant_id=$1 LIMIT 2',[gift.grant_id])
  if(grants.rows.length===0){
   if(!giftGrantOutboxCancelled)return {outcome:'RECONCILIATION_REQUIRED',giftId:gift.gift_id,grantRevoked:false,reasonCode:'GIFT_REFUND_GRANT_MISSING'}
  }else{
   if(grants.rows.length!==1)return {outcome:'RECONCILIATION_REQUIRED',giftId:gift.gift_id,grantRevoked:false,reasonCode:'GIFT_REFUND_GRANT_NOT_UNIQUE'}
   const g=grants.rows[0]
   if(g.source_type!=='GIFT_REDEMPTION'||g.source_id!==gift.gift_id||g.beneficiary_id!==gift.recipient_id||!id(g.owner_id))
    return {outcome:'RECONCILIATION_REQUIRED',giftId:gift.gift_id,grantRevoked:false,reasonCode:'GIFT_REFUND_GRANT_IDENTITY_MISMATCH'}
   if(!['REFUNDED','REVOKED','EXPIRED'].includes(g.status)){
    const v=integer(g.version)
    if(v===null||v<1||!['ACTIVE','PENDING','SUSPENDED'].includes(g.status))
     return {outcome:'RECONCILIATION_REQUIRED',giftId:gift.gift_id,grantRevoked:false,reasonCode:'GIFT_REFUND_GRANT_STATUS_UNSUPPORTED'}
    await transitionEntitlementGrant(membership,{grantId:g.grant_id,expectedVersion:v,status:'REFUNDED',
     reason:'PROVIDER_REFUND_SUCCEEDED:'+refundId,actorId:null,idempotencyKey:'gift-refund-grant:'+refundId+':'+g.grant_id,
     correlationId:'gift-refund:'+refundId,now})
   }
   grantRevoked=true
  }
 }
 const finalVersion=integer(gift.version)!+(gift.status==='REFUND_PENDING'?1:2)
 const finalizer=await membership.connect();let finalTx=false
 try{
  await finalizer.query('BEGIN');finalTx=true
  const done=await finalizer.query("UPDATE membership_gifts SET status='REFUNDED',claim_token_digest=NULL,version=version+1,updated_at=$1::timestamptz WHERE gift_id=$2 AND status='REFUND_PENDING' AND version=$3 RETURNING gift_id",[now,gift.gift_id,finalVersion-1])
  if(done.rows.length!==1)throw new Error('GIFT_REFUND_FINALIZE_CONFLICT')
  await finalizer.query("INSERT INTO membership_gift_events(event_id,gift_id,gift_version,event_type,actor_id,idempotency_key,request_fingerprint,correlation_id,created_at) VALUES ($1,$2,$3,'REFUNDED',NULL,$4,$5,$6,$7::timestamptz)",
   ['gge_'+crypto.randomUUID(),gift.gift_id,finalVersion,'gift-refunded:'+refundId,refundId,'refund:'+refundId,now])
  await finalizer.query('COMMIT');finalTx=false
 }catch(e){if(finalTx)await finalizer.query('ROLLBACK').catch(()=>undefined);return {outcome:'RECONCILIATION_REQUIRED',giftId:gift.gift_id,grantRevoked:false,reasonCode:'GIFT_REFUND_FINALIZE_CONFLICT'}}
 finally{finalizer.release()}
 return {outcome:'APPLIED',giftId:gift.gift_id,grantRevoked}
}
