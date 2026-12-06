import {describe,it,expect} from 'vitest'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
const read=(path:string)=>readFileSync(resolve(process.cwd(),path),'utf8')
const claimRoute=read('src/app/api/v1/commerce/membership-gifts/claim/route.ts')
const w07Index=read('../W07-subscription-commerce/src/index.ts')
const giftStore=read('../W07-subscription-commerce/src/membership-gift-store-postgres.ts')
describe('v1 membership gift claim adapter',()=>{
 it('authenticates the W01 principal and applies account and endpoint write limits before forwarding',()=>{
  expect(claimRoute).toContain('resolveCookieSubscriptionPrincipal')
  expect(claimRoute).toContain('enforceW01WriteRateLimit(request)')
  expect(claimRoute).toContain('enforceW01WriteAccountRateLimit(principal.userId)')
  expect(claimRoute).toContain("enforceW01WriteEndpointRateLimit('claimMembershipGift')")
  expect(claimRoute).toContain("pathname:'/commerce/membership-gifts/claim'")
  expect(claimRoute).toContain("method:'POST'")
  expect(claimRoute).toContain('/^gift_[a-f0-9]{64}$/')
  expect(claimRoute).toContain('/^giftgrant_[a-f0-9]{64}$/')
 })
 it('accepts only a single 256-bit hexadecimal token and requires idempotency',()=>{
  expect(claimRoute).toContain("Object.keys(body as Record<string,unknown>).length!==1")
  expect(claimRoute).toContain("/^[a-f0-9]{64}$/")
  expect(claimRoute).toContain("Idempotency-Key")
 })
 it('keeps one-time claim ownership and grant creation inside W07',()=>{
  expect(w07Index).toContain("'/commerce/membership-gifts/claim'")
  expect(w07Index).toContain('claimMembershipGift(getW07MembershipPostgresPool(runtimeEnv)')
  expect(giftStore).toContain("status=\\'CLAIMED\\'")
  expect(giftStore).toContain("SET status=")
  expect(giftStore).toContain("INSERT INTO membership_gift_grant_outbox")
  expect(giftStore).toContain("sourceType:'GIFT_REDEMPTION'")
 })
})
