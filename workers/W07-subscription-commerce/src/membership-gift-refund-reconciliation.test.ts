import {describe,it,expect,vi} from 'vitest'
import type {W07WebhookPostgresPool} from './payment-webhook-database-postgres.js'
vi.mock('./entitlement-grant-postgres.js',()=>({transitionEntitlementGrant:vi.fn(async()=>({outcome:'APPLIED'}))}))
import {transitionEntitlementGrant} from './entitlement-grant-postgres.js'
import {reconcileSucceededMembershipGiftRefund} from './membership-gift-refund-reconciliation.js'
const NOW='2026-12-06T12:00:00.000Z'
const giftSnapshot={membershipGift:{version:1},planId:'plan_1',planVersion:1,creatorId:'creator_1',sellerRole:'CREATOR',sellerId:'creator_1'}
function finance(snapshot:unknown){
 const line={order_line_id:'line_1',item_type:'MEMBERSHIP_PLAN',item_ref:'plan_1',item_version:1,quantity:'1',line_total_minor:'1200',item_snapshot_json:JSON.stringify(snapshot)}
 return {query:vi.fn(async(sql:string)=>{
  if(sql.includes('FROM refunds r JOIN payments'))return {rows:[{refund_id:'ref_12345678901234567890123456',payment_id:'pay_12345678901234567890123456',order_id:'order_1',customer_id:'buyer_1',refund_status:'SUCCEEDED',refund_amount:'1200',refund_currency:'USD',payment_status:'succeeded',payment_amount:'1200',payment_currency:'USD',order_total:'1200',order_currency:'USD',merchant_id:'merchant_1'}]}
  if(sql.includes('FROM order_lines'))return {rows:[line]}
  return {rows:[]}
 })} as unknown as W07WebhookPostgresPool
}
function membership(status='READY'){
 const calls:string[]=[]
 const handler=async(sql:string)=>{
  calls.push(sql)
  if(sql.includes('SELECT gift_id,status,version::text'))return {rows:[{gift_id:'gift_1',status,version:4,purchaser_id:'buyer_1',recipient_id:null,grant_id:null,plan_id:'plan_1',plan_version:1,owner_id:'creator_1'}]}
  if(sql.includes('SELECT event_id FROM membership_gift_events'))return {rows:status==='REFUND_PENDING'?[{event_id:'event_1'}]:[]}
  if(sql.includes("SET status='REFUND_PENDING'"))return {rows:[{gift_id:'gift_1'}]}
  if(sql.includes("SET status='REFUNDED'"))return {rows:[{gift_id:'gift_1'}]}
  return {rows:[]}
 }
 const client={query:vi.fn(handler),release:vi.fn()}
 return {pool:{connect:vi.fn(async()=>client),query:vi.fn(handler)} as unknown as W07WebhookPostgresPool,calls,client}
}
function claimedMembership(outboxState:'PENDING'|'DEAD'|'DELIVERED',grantExists:boolean){
 const calls:string[]=[]
 const handler=async(sql:string)=>{
  calls.push(sql)
  if(sql.includes('SELECT gift_id,status,version::text'))return {rows:[{gift_id:'gift_1',status:'CLAIMED',version:4,purchaser_id:'buyer_1',recipient_id:'recipient_1',grant_id:'grant_1',plan_id:'plan_1',plan_version:1,owner_id:'creator_1'}]}
  if(sql.includes('SELECT state FROM membership_gift_grant_outbox'))return {rows:[{state:outboxState}]}
  if(sql.includes('SELECT grant_id,status,version::text'))return {rows:grantExists?[{grant_id:'grant_1',status:'ACTIVE',version:2,source_type:'GIFT_REDEMPTION',source_id:'gift_1',beneficiary_id:'recipient_1',owner_id:'creator_1'}]:[]}
  if(sql.includes("SET status='REFUND_PENDING'"))return {rows:[{gift_id:'gift_1'}]}
  if(sql.includes("SET status='REFUNDED'"))return {rows:[{gift_id:'gift_1'}]}
  if(sql.includes("SET state='DEAD'"))return {rows:[{outbox_id:'outbox_1'}]}
  return {rows:[]}
 }
 const client={query:vi.fn(handler),release:vi.fn()}
 return {pool:{connect:vi.fn(async()=>client),query:vi.fn(handler)} as unknown as W07WebhookPostgresPool,calls}
}
describe('W07 gift refund reconciliation',()=>{
 it('binds the refund payment to the same order and customer before touching gift state',async()=>{
  const financePool=finance(giftSnapshot)
  await reconcileSucceededMembershipGiftRefund(financePool,membership().pool,'ref_12345678901234567890123456','merchant_1',NOW)
  expect(financePool.query).toHaveBeenCalledWith(
   expect.stringContaining('p.order_id=r.order_id AND p.customer_id=r.customer_id'),
   expect.any(Array),
  )
 })
 it('fails closed when the immutable gift snapshot does not match the persisted plan',async()=>{
  const m=membership()
  const result=await reconcileSucceededMembershipGiftRefund(
   finance({membershipGift:{version:1},planId:'different_plan',planVersion:1,creatorId:'creator_1',sellerRole:'CREATOR',sellerId:'creator_1'}),
   m.pool,'ref_12345678901234567890123456','merchant_1',NOW)
  expect(result).toMatchObject({outcome:'RECONCILIATION_REQUIRED',reasonCode:'GIFT_REFUND_SNAPSHOT_MISMATCH'})
  expect(m.calls).toHaveLength(0)
 })
 it('does not change gift state for an ordinary membership refund',async()=>{
  const result=await reconcileSucceededMembershipGiftRefund(finance({planId:'plan_1'}),membership().pool,'ref_12345678901234567890123456','merchant_1',NOW)
  expect(result).toMatchObject({outcome:'NOT_GIFT',grantRevoked:false})
 })
 it('moves a fully refunded unclaimed gift to REFUNDED with immutable events',async()=>{
  const m=membership()
  const result=await reconcileSucceededMembershipGiftRefund(finance(giftSnapshot),m.pool,'ref_12345678901234567890123456','merchant_1',NOW)
  expect(result).toMatchObject({outcome:'APPLIED',giftId:'gift_1',grantRevoked:false})
  expect(m.calls.some(sql=>sql.includes("SET status='REFUND_PENDING'"))).toBe(true)
  expect(m.calls.some(sql=>sql.includes("SET status='REFUNDED'"))).toBe(true)
  expect(m.calls.filter(sql=>sql==='COMMIT')).toHaveLength(2)
 })
 it('revokes a grant even when a DEAD outbox hides a prior successful grant insert',async()=>{
  vi.mocked(transitionEntitlementGrant).mockClear()
  const m=claimedMembership('DEAD',true)
  const result=await reconcileSucceededMembershipGiftRefund(finance(giftSnapshot),m.pool,'ref_12345678901234567890123456','merchant_1',NOW)
  expect(result).toMatchObject({outcome:'APPLIED',giftId:'gift_1',grantRevoked:true})
  expect(m.calls.some(sql=>sql.includes('FROM membership_entitlement_grants'))).toBe(true)
  expect(transitionEntitlementGrant).toHaveBeenCalledWith(m.pool,expect.objectContaining({grantId:'grant_1',status:'REFUNDED'}))
 })
 it('allows a cancelled outbox without a grant row, but fails closed for a delivered outbox missing its grant',async()=>{
  const cancelled=claimedMembership('PENDING',false)
  await expect(reconcileSucceededMembershipGiftRefund(finance(giftSnapshot),cancelled.pool,'ref_12345678901234567890123456','merchant_1',NOW))
   .resolves.toMatchObject({outcome:'APPLIED',grantRevoked:false})
  const delivered=claimedMembership('DELIVERED',false)
  await expect(reconcileSucceededMembershipGiftRefund(finance(giftSnapshot),delivered.pool,'ref_12345678901234567890123456','merchant_1',NOW))
   .resolves.toMatchObject({outcome:'RECONCILIATION_REQUIRED',reasonCode:'GIFT_REFUND_GRANT_MISSING'})
 })
 it('resumes REFUND_PENDING for an unclaimed gift without requiring grant identity',async()=>{
  const m=membership('REFUND_PENDING')
  const result=await reconcileSucceededMembershipGiftRefund(finance(giftSnapshot),m.pool,'ref_12345678901234567890123456','merchant_1',NOW)
  expect(result).toMatchObject({outcome:'APPLIED',giftId:'gift_1',grantRevoked:false})
  expect(m.calls.some(sql=>sql.includes('FROM membership_gift_grant_outbox'))).toBe(false)
  expect(m.calls.some(sql=>sql.includes('FROM membership_entitlement_grants'))).toBe(false)
 })
 it('does not proceed when the refund does not cover the complete order',async()=>{
  const f=finance(giftSnapshot)
  const wrapped={query:vi.fn(async(sql:string)=>sql.includes('FROM refunds r JOIN payments')
   ?{rows:[{refund_id:'ref_12345678901234567890123456',payment_id:'pay_12345678901234567890123456',order_id:'order_1',customer_id:'buyer_1',refund_status:'SUCCEEDED',refund_amount:'500',refund_currency:'USD',payment_status:'succeeded',payment_amount:'1200',payment_currency:'USD',order_total:'1200',order_currency:'USD',merchant_id:'merchant_1'}]}
   :{rows:[]})} as unknown as W07WebhookPostgresPool
  const m=membership()
  const result=await reconcileSucceededMembershipGiftRefund(wrapped,m.pool,'ref_12345678901234567890123456','merchant_1',NOW)
  expect(result).toMatchObject({outcome:'RECONCILIATION_REQUIRED',reasonCode:'GIFT_REFUND_NOT_FULL_SETTLED_ORDER'})
  expect(m.calls).toHaveLength(0)
 })
})
