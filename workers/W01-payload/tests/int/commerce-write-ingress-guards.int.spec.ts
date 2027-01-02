import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

describe('W01 commerce write ingress budgets', () => {
  it('limits membership plan reads and creation before W08/W07 fan-out', () => {
    const route = read('src/app/api/v1/membership/plans/route.ts')
    const get = route.slice(route.indexOf('export async function GET'), route.indexOf('export async function POST'))
    const post = route.slice(route.indexOf('export async function POST'))
    expect(get.indexOf('enforcePublicReadRateLimit(request)')).toBeLessThan(get.indexOf('resolveCookieSubscriptionPrincipal(request)'))
    expect(post.indexOf('enforceW01WriteRateLimit(request)')).toBeLessThan(post.indexOf('resolveCookieSubscriptionPrincipal(request)'))
    expect(post.indexOf('resolveCookieSubscriptionPrincipal(request)')).toBeLessThan(post.indexOf('enforceW01WriteAccountRateLimit(principal.userId)'))
    expect(post).toContain("enforceW01WriteEndpointRateLimit('createMembershipPlan')")
    expect(post.indexOf('enforceW01WriteAccountRateLimit(principal.userId)')).toBeLessThan(post.indexOf('authorizePlanPermission('))
  })

  it('limits coupon reads and creation before authorization and W07 writes', () => {
    const route = read('src/app/api/v1/commerce/coupons/route.ts')
    const get = route.slice(route.indexOf('export async function GET'), route.indexOf('export async function POST'))
    const post = route.slice(route.indexOf('export async function POST'))
    expect(get.indexOf('enforcePublicReadRateLimit(request)')).toBeLessThan(get.indexOf('resolveCookieSubscriptionPrincipal(request)'))
    expect(post.indexOf('enforceW01WriteRateLimit(request)')).toBeLessThan(post.indexOf('resolveCookieSubscriptionPrincipal(request)'))
    expect(post.indexOf('resolveCookieSubscriptionPrincipal(request)')).toBeLessThan(post.indexOf('enforceW01WriteAccountRateLimit(principal.userId)'))
    expect(post).toContain("enforceW01WriteEndpointRateLimit('createCreatorCoupon')")
    expect(post.indexOf('enforceW01WriteAccountRateLimit(principal.userId)')).toBeLessThan(post.indexOf('authorizeCouponPermission('))
  })

  it('limits payment intent creation independently from order creation', () => {
    const route = read('src/app/api/v1/payments/intents/route.ts')
    const post = route.slice(route.indexOf('export async function POST'))
    expect(post.indexOf('enforceW01WriteRateLimit(request)')).toBeLessThan(post.indexOf('resolveCookieSubscriptionPrincipal(request)'))
    expect(post.indexOf('resolveCookieSubscriptionPrincipal(request)')).toBeLessThan(post.indexOf('enforceW01WriteAccountRateLimit(principal.userId)'))
    expect(post).toContain("enforceW01WriteEndpointRateLimit('createPaymentIntent')")
    expect(post.indexOf('enforceW01WriteAccountRateLimit(principal.userId)')).toBeLessThan(post.indexOf('authorizeOrderPermission('))
    expect(post).toContain('readBoundedOrderBody(request)')
  })

  it('limits complimentary grants before identity, parsing and L7/L8 authorization without weakening the role gate', () => {
    const route = read('src/app/api/v1/admin/entitlements/complimentary-grants/route.ts')
    const post = route.slice(route.indexOf('async function post('), route.indexOf('export async function POST'))
    expect(post.indexOf('enforceW01WriteRateLimit(request)')).toBeLessThan(post.indexOf('resolveCookieContentPrincipal(request)'))
    expect(post.indexOf('resolveCookieContentPrincipal(request)')).toBeLessThan(post.indexOf('enforceW01WriteAccountRateLimit(principal.userId)'))
    expect(post).toContain("enforceW01WriteEndpointRateLimit('grantComplimentaryEntitlement')")
    expect(post).toContain("!['L7', 'L8'].includes(principal.layer)")
    expect(post.indexOf('readBoundedJson(request, 16_384, jsonError)')).toBeLessThan(post.indexOf('callW08Creator('))
  })
})
