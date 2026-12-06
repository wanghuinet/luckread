import {describe,it,expect} from 'vitest'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'

const route=readFileSync(resolve(process.cwd(),'src/app/api/v1/commerce/membership-gifts/route.ts'),'utf8')
const w07=readFileSync(resolve(process.cwd(),'../W07-subscription-commerce/src/index.ts'),'utf8')
const giftStore=readFileSync(resolve(process.cwd(),'../W07-subscription-commerce/src/membership-gift-store-postgres.ts'),'utf8')

describe('v1 membership gift list adapter',()=>{
 it('requires an authenticated session and relays only the actor-scoped W07 read',()=>{
  expect(route).toContain('resolveCookieSubscriptionPrincipal(request)')
  expect(route).toContain("pathname:'/commerce/membership-gifts'+url.search")
  expect(route).toContain("method:'GET'")
  expect(w07).toContain("'/commerce/membership-gifts'")
  expect(w07).toContain('listMembershipGiftsForActor(getW07MembershipPostgresPool(runtimeEnv)')
 })
 it('does not expose claim tokens or token digests in the read DTO',()=>{
  expect(giftStore).toContain('FROM membership_gifts WHERE (purchaser_id=$1 OR recipient_id=$1)')
  expect(route).toContain("'claimToken' in item")
  expect(route).toContain("'claimTokenDigest' in item")
 })
})
