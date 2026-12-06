import {describe,it,expect,vi} from 'vitest'
import type {W07WebhookPostgresPool} from './payment-webhook-database-postgres.js'
import {createPendingMembershipGift,confirmMembershipGiftPayment,confirmMembershipGiftPaymentForVerifiedPayment,claimMembershipGift,rotateMembershipGiftClaimToken,listMembershipGiftsForActor,expireReadyMembershipGifts,requeueDeadMembershipGiftGrantOutbox,deliverMembershipGiftGrantOutbox,GiftMembershipStoreError} from './membership-gift-store-postgres.js'
const NOW='2026-12-06T12:00:00.000Z'
function fixture(handler:(sql:string,values:unknown[])=>Record<string,unknown>[]){
 const calls:Array<{sql:string;values:unknown[]}>=[]
 const client={query:vi.fn(async(sql:string,values:unknown[]=[])=>(calls.push({sql,values}),{rows:handler(sql,values)})),release:vi.fn()}
 return {pool:{connect:vi.fn(async()=>client),query:client.query} as unknown as W07WebhookPostgresPool,calls,client}
}
const base={giftId:'gift_1',orderId:'order_1',purchaserId:'buyer_1',planId:'plan_1',planVersion:1,ownerType:'CREATOR' as const,ownerId:'creator_1',entitlementKey:'creator.membership',resourceScopeType:'CREATOR' as const,resourceScopeId:'creator_1',durationDays:30,claimToken:'secret-token',claimExpiresAt:'2027-01-06T12:00:00.000Z',idempotencyKey:'gift-create-1',correlationId:'corr-1',now:NOW}
describe('W07 membership gift PostgreSQL store',()=>{
 it('stores only a token digest and appends creation event atomically',async()=>{
  const f=fixture(sql=>sql.includes('INSERT INTO membership_gifts')?[{gift_id:'gift_1'}]:[])
  await expect(createPendingMembershipGift(f.pool,base)).resolves.toBe(true)
  const insert=f.calls.find(x=>x.sql.includes('INSERT INTO membership_gifts'))!
  expect(insert.values).not.toContain('secret-token')
  expect(insert.values?.[11]).toMatch(/^[a-f0-9]{64}$/)
  expect(f.calls.some(x=>x.sql.includes('INSERT INTO membership_gift_events'))).toBe(true)
  expect(f.calls.at(-1)?.sql).toBe('COMMIT')
 })
 it('replays an existing gift order without replacing its claim-token digest',async()=>{
  const f=fixture(sql=>sql.includes('INSERT INTO membership_gifts')?[]:sql.includes('SELECT gift_id,order_id,purchaser_id,plan_id,plan_version')?[{gift_id:'gift_1',order_id:'order_1',purchaser_id:'buyer_1',plan_id:'plan_1',plan_version:1,owner_type:'CREATOR',owner_id:'creator_1',entitlement_key:'creator.membership',resource_scope_type:'CREATOR',resource_scope_id:'creator_1',duration_days:30}]:[])
  await expect(createPendingMembershipGift(f.pool,base)).resolves.toBe(false)
  expect(f.calls.some(x=>x.sql.includes('INSERT INTO membership_gift_events'))).toBe(false)
  expect(f.calls.at(-1)?.sql).toBe('COMMIT')
 })
 it('rejects an idempotent order replay when immutable gift terms differ',async()=>{
  const f=fixture(sql=>sql.includes('INSERT INTO membership_gifts')?[]:
   sql.includes('SELECT gift_id,order_id,purchaser_id,plan_id,plan_version')?[{
    gift_id:'gift_1',order_id:'order_1',purchaser_id:'buyer_1',plan_id:'plan_1',plan_version:1,
    owner_type:'CREATOR',owner_id:'different_creator',entitlement_key:'creator.membership',
    resource_scope_type:'CREATOR',resource_scope_id:'creator_1',duration_days:30,
   }]:[])
  await expect(createPendingMembershipGift(f.pool,base)).rejects.toMatchObject({code:'CONFLICT',status:409})
  expect(f.calls.at(-1)?.sql).toBe('ROLLBACK')
 })
 it('rejects a conflicting order replay owned by another purchaser',async()=>{
  const f=fixture(sql=>sql.includes('INSERT INTO membership_gifts')?[]:sql.includes('SELECT gift_id,order_id,purchaser_id,plan_id,plan_version')?[{gift_id:'gift_1',order_id:'order_1',purchaser_id:'other_buyer',plan_id:'plan_1',plan_version:1}]:[])
  await expect(createPendingMembershipGift(f.pool,base)).rejects.toMatchObject({code:'CONFLICT',status:409})
  expect(f.calls.at(-1)?.sql).toBe('ROLLBACK')
 })
 it('rejects malformed and expired token windows before database access',async()=>{
  const f=fixture(()=>[])
  await expect(createPendingMembershipGift(f.pool,{...base,claimExpiresAt:NOW})).rejects.toBeInstanceOf(GiftMembershipStoreError)
  expect(f.calls).toHaveLength(0)
 })
 it('rotates claim tokens only for the purchaser and appends a versioned immutable event',async()=>{
  const f=fixture(sql=>sql.includes('SELECT gift_id,purchaser_id,version,status')?[{gift_id:'gift_1',purchaser_id:'buyer_1',version:1,status:'READY'}]:
   sql.startsWith('UPDATE membership_gifts')?[{gift_id:'gift_1'}]:[])
  await expect(rotateMembershipGiftClaimToken(f.pool,{
   giftId:'gift_1',purchaserId:'buyer_1',claimToken:'replacement-token',
   claimExpiresAt:'2027-01-06T12:00:00.000Z',idempotencyKey:'rotate-1',correlationId:'corr-1',now:NOW,
  })).resolves.toEqual({status:'READY',rotated:true})
  const update=f.calls.find(x=>x.sql.startsWith('UPDATE membership_gifts'))!
  expect(update.values?.[0]).toMatch(/^[a-f0-9]{64}$/)
  expect(update.values).not.toContain('replacement-token')
  expect(f.calls.some(x=>x.sql.includes("'TOKEN_ROTATED'"))).toBe(true)
  expect(f.calls.at(-1)?.sql).toBe('COMMIT')
 })
 it('does not rotate a token after the gift has been claimed',async()=>{
  const f=fixture(sql=>sql.includes('SELECT gift_id,purchaser_id,version,status')?[{gift_id:'gift_1',purchaser_id:'buyer_1',version:3,status:'CLAIMED'}]:[])
  await expect(rotateMembershipGiftClaimToken(f.pool,{
   giftId:'gift_1',purchaserId:'buyer_1',claimToken:'replacement-token',
   claimExpiresAt:'2027-01-06T12:00:00.000Z',idempotencyKey:'rotate-after-claim',correlationId:'corr-1',now:NOW,
  })).resolves.toEqual({status:'CLAIMED',rotated:false})
  expect(f.calls.some(x=>x.sql.startsWith('UPDATE membership_gifts'))).toBe(false)
  expect(f.calls.at(-1)?.sql).toBe('COMMIT')
 })
 it('promotes only pending gifts after the trusted payment-confirmation call',async()=>{
  const f=fixture(sql=>sql.includes('FROM membership_gifts')?[{gift_id:'gift_1',version:1,status:'PENDING_PAYMENT'}]:
   sql.startsWith('UPDATE membership_gifts')?[{gift_id:'gift_1'}]:[])
  await expect(confirmMembershipGiftPayment(f.pool,{giftId:'gift_1',idempotencyKey:'paid-1',correlationId:'corr-1',now:NOW})).resolves.toBeUndefined()
  expect(f.calls.some(x=>x.sql.includes("status='READY'")||x.sql.includes("status='READY'"))).toBe(true)
  expect(f.calls.at(-1)?.sql).toBe('COMMIT')
 })
 it('does not resurrect a gift when the payment-success webhook arrives after refund',async()=>{
  for(const status of ['REFUND_PENDING','REFUNDED']){
   const f=fixture(sql=>sql.includes('FROM membership_gifts')
    ?[{gift_id:'gift_1',version:4,status}]
    :[])
   await expect(confirmMembershipGiftPayment(f.pool,{giftId:'gift_1',idempotencyKey:'late-paid-1',correlationId:'corr-1',now:NOW})).resolves.toBeUndefined()
   expect(f.calls.some(x=>x.sql.includes("status='READY'"))).toBe(false)
   expect(f.calls.at(-1)?.sql).toBe('COMMIT')
  }
 })
 it('confirms only a paid gift whose finance order snapshot matches the persisted gift',async()=>{
  const financeCalls:string[]=[]
  const financePool={
   query:vi.fn(async(sql:string)=>{
    financeCalls.push(sql)
    if(sql.includes('SELECT p.order_id'))return {rows:[{
     order_id:'order_1',customer_id:'buyer_1',payment_status:'succeeded',
     payment_amount_minor:'1200',payment_currency:'USD',order_total_minor:'1200',
     order_currency:'USD',has_gift_marker:true,
    }]}
    return {rows:[{
     item_ref:'plan_1',item_version:1,item_type:'MEMBERSHIP_PLAN',quantity:'1',
     item_snapshot_json:JSON.stringify({
      membershipGift:{version:1},planId:'plan_1',planVersion:1,creatorId:'creator_1',
      sellerRole:'CREATOR',sellerId:'creator_1',offerKind:'STANDARD',
      trialPeriodDays:0,billingInterval:'MONTHLY',
     }),
    }]}
   }),
  } as unknown as W07WebhookPostgresPool
  const membership=fixture(sql=>sql.includes('SELECT gift_id,plan_id,plan_version,owner_id,status')
   ?[{gift_id:'gift_1',plan_id:'plan_1',plan_version:1,owner_id:'creator_1',status:'PENDING_PAYMENT'}]
   :sql.includes('FROM membership_gifts')?[{gift_id:'gift_1',version:1,status:'PENDING_PAYMENT'}]
   :sql.startsWith('UPDATE membership_gifts')?[{gift_id:'gift_1'}]:[])
  await expect(confirmMembershipGiftPaymentForVerifiedPayment(()=>membership.pool,financePool,{
   paymentId:'pay_1',merchantId:'merchant_1',correlationId:'corr-1',now:NOW,
  })).resolves.toBe(true)
  expect(financeCalls).toHaveLength(2)
  expect(membership.calls.some(x=>x.sql.includes("status='READY'"))).toBe(true)
 })
 it('does not open the membership database for an ordinary non-gift payment',async()=>{
  const financePool={query:vi.fn(async()=>({rows:[{
   order_id:'order_1',customer_id:'buyer_1',payment_status:'succeeded',
   payment_amount_minor:'1200',payment_currency:'USD',order_total_minor:'1200',
   order_currency:'USD',has_gift_marker:false,
  }]}))} as unknown as W07WebhookPostgresPool
  const getMembershipPool=vi.fn()
  await expect(confirmMembershipGiftPaymentForVerifiedPayment(getMembershipPool,financePool,{
   paymentId:'pay_ordinary',merchantId:'merchant_1',correlationId:'corr-1',now:NOW,
  })).resolves.toBe(false)
  expect(getMembershipPool).not.toHaveBeenCalled()
 })
 it('atomically claims once and writes the grant outbox payload',async()=>{
  const f=fixture(sql=>sql.includes('FROM membership_gifts')?[{gift_id:'gift_1',version:2,status:'READY',claim_expires_at:'2027-01-06T12:00:00.000Z',plan_id:'plan_1',plan_version:1,owner_type:'CREATOR',owner_id:'creator_1',entitlement_key:'creator.membership',resource_scope_type:'CREATOR',resource_scope_id:'creator_1',duration_days:30,recipient_id:null}]:
   sql.startsWith('UPDATE membership_gifts')?[{gift_id:'gift_1'}]:[])
  await expect(claimMembershipGift(f.pool,{claimToken:'secret-token',recipientId:'recipient_1',grantId:'grant_1',idempotencyKey:'claim-1',correlationId:'corr-1',now:NOW})).resolves.toEqual({giftId:'gift_1',grantId:'grant_1'})
  const outbox=f.calls.find(x=>x.sql.includes('INSERT INTO membership_gift_grant_outbox'))!
  expect(outbox.values?.[2]).toBe('grant_1')
  expect(String(outbox.values?.[3])).toContain('GIFT_REDEMPTION')
  expect(f.calls.some(x=>x.sql.includes("status='CLAIMED'"))).toBe(true)
  expect(f.calls.at(-1)?.sql).toBe('COMMIT')
 })
 it('rejects expired gifts without changing state',async()=>{
  const f=fixture(sql=>sql.includes('FROM membership_gifts')?[{gift_id:'gift_1',version:2,status:'READY',claim_expires_at:'2026-12-01T00:00:00.000Z'}]:[])
  await expect(claimMembershipGift(f.pool,{claimToken:'secret-token',recipientId:'recipient_1',grantId:'grant_1',idempotencyKey:'claim-1',correlationId:'corr-1',now:NOW})).rejects.toMatchObject({code:'EXPIRED',status:410})
  expect(f.calls.some(x=>x.sql.startsWith('UPDATE membership_gifts'))).toBe(false)
 })

 it('lists only caller-owned gifts and never selects token material',async()=>{
  const f=fixture(sql=>sql.includes('FROM membership_gifts WHERE (purchaser_id=$1 OR recipient_id=$1)')
   ?[{gift_id:'gift_1',order_id:'order_1',status:'READY',plan_id:'plan_1',duration_days:30,
     purchaser_id:'buyer_1',recipient_id:null,claim_expires_at:'2027-01-06T12:00:00.000Z',
     claimed_at:null,grant_id:null,created_at:NOW,updated_at:NOW}]:[])
  const result=await listMembershipGiftsForActor(f.pool,{actorId:'buyer_1',limit:20})
  expect(result.items[0]).toMatchObject({giftId:'gift_1',status:'READY',purchaserId:'buyer_1'})
  expect(result).not.toHaveProperty('claimToken')
  expect(f.calls[0]?.sql).not.toContain('claim_token_digest')
  expect(f.calls[0]?.values?.[0]).toBe('buyer_1')
 })
 it('expires due READY gifts with a versioned immutable event in one transaction',async()=>{
  const f=fixture(sql=>sql.includes("status='READY' AND claim_expires_at")
   ?[{gift_id:'gift_1',version:3}]:sql.startsWith("UPDATE membership_gifts SET status='EXPIRED'")
   ?[{gift_id:'gift_1'}]:[])
  await expect(expireReadyMembershipGifts(f.pool,NOW,10)).resolves.toBe(1)
  expect(f.calls.some(x=>x.sql.includes("SET status='EXPIRED'")&&x.sql.includes('claim_token_digest=NULL'))).toBe(true)
  expect(f.calls.some(x=>x.sql.includes("'EXPIRED'"))).toBe(true)
  expect(f.calls.at(-1)?.sql).toBe('COMMIT')
 })
 it('locks only CLAIMED gifts while selecting grant outbox work',async()=>{
  const f=fixture(()=>[])
  await expect(deliverMembershipGiftGrantOutbox(f.pool,NOW)).resolves.toBe(false)
  const pick=f.calls.find(x=>x.sql.includes('FROM membership_gift_grant_outbox'))!
  expect(pick.sql).toContain("JOIN membership_gifts g ON g.gift_id=o.gift_id AND g.status='CLAIMED'")
  expect(pick.sql).toContain('FOR UPDATE OF o,g SKIP LOCKED')
  expect(f.calls.at(-1)?.sql).toBe('COMMIT')
 })
 it('requeues only bounded DEAD grant outbox rows and resets retry budget',async()=>{
  const f=fixture(sql=>sql.includes("state='DEAD'")?[{outbox_id:'outbox_1'}]:[])
  await expect(requeueDeadMembershipGiftGrantOutbox(f.pool,NOW,5)).resolves.toBe(1)
  const update=f.calls.find(x=>x.sql.includes("SET state='PENDING'"))!
  expect(update.values).toEqual([NOW,'outbox_1'])
  expect(update.sql).toContain('attempts=0')
  expect(f.calls.at(-1)?.sql).toBe('COMMIT')
 })
})
