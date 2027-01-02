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

  it('limits payment refunds separately from payment history reads', () => {
    const route = read('src/app/api/v1/payments/refunds/route.ts')
    const post = route.slice(route.indexOf('export async function POST'), route.indexOf('function readListQuery'))
    const get = route.slice(route.indexOf('export async function GET'))
    expect(post.indexOf('enforceW01WriteRateLimit(request)')).toBeLessThan(post.indexOf('resolveCookieSubscriptionPrincipal(request)'))
    expect(post.indexOf('resolveCookieSubscriptionPrincipal(request)')).toBeLessThan(post.indexOf('enforceW01WriteAccountRateLimit(principal.userId)'))
    expect(post).toContain("enforceW01WriteEndpointRateLimit('createPaymentRefund')")
    expect(post.indexOf('enforceW01WriteAccountRateLimit(principal.userId)')).toBeLessThan(post.indexOf('authorizePaymentRefundPermission('))
    expect(get.indexOf('enforcePublicReadRateLimit(request)')).toBeLessThan(get.indexOf('resolveCookieSubscriptionPrincipal(request)'))
  })

  it('limits coupon reads and each coupon lifecycle mutation before W08/W06/W07 work', () => {
    const route = read('src/app/api/v1/commerce/coupons/[couponId]/route.ts')
    const get = route.slice(route.indexOf('export async function GET'), route.indexOf('export async function PATCH'))
    const mutate = route.slice(route.indexOf('async function mutateCoupon'))
    expect(get.indexOf('enforcePublicReadRateLimit(request)')).toBeLessThan(get.indexOf('resolveCookieSubscriptionPrincipal(request)'))
    expect(mutate.indexOf('enforceW01WriteRateLimit(request)')).toBeLessThan(mutate.indexOf('resolveCookieSubscriptionPrincipal(request)'))
    expect(mutate.indexOf('resolveCookieSubscriptionPrincipal(request)')).toBeLessThan(mutate.indexOf('enforceW01WriteAccountRateLimit(principal.userId)'))
    expect(mutate).toContain("enforceW01WriteEndpointRateLimit('mutateCoupon.' + operation.toLowerCase())")
    expect(mutate.indexOf('enforceW01WriteAccountRateLimit(principal.userId)')).toBeLessThan(mutate.indexOf('authorizeCouponPermission('))
  })

  it('limits membership plan update, publish, and lifecycle mutations independently', () => {
    const update = read('src/app/api/v1/membership/plans/[planId]/route.ts')
    const publish = read('src/app/api/v1/membership/plans/[planId]/publish/route.ts')
    const lifecycle = read('src/app/api/v1/membership/plans/[planId]/lifecycle/route.ts')
    for (const [route, endpoint] of [
      [update, 'updateMembershipPlan'],
      [publish, 'publishMembershipPlan'],
      [lifecycle, 'changeMembershipPlanLifecycle'],
    ] as const) {
      const post = route.slice(route.indexOf('export async function PUT') >= 0 ? route.indexOf('export async function PUT') : route.indexOf('export async function POST'))
      expect(post.indexOf('enforceW01WriteRateLimit(request)')).toBeLessThan(post.indexOf('resolveCookieSubscriptionPrincipal(request)'))
      expect(post.indexOf('resolveCookieSubscriptionPrincipal(request)')).toBeLessThan(post.indexOf('enforceW01WriteAccountRateLimit(principal.userId)'))
      expect(post).toContain("enforceW01WriteEndpointRateLimit('" + endpoint + "')")
      expect(post).toContain('if (error instanceof TrafficLimitError) return rateLimitResponse(request)')
    }
  })

  it('limits payment method listing and saved-method revocation before W08/W06/W07 work', () => {
    const list = read('src/app/api/v1/payment-methods/route.ts')
    const revoke = read('src/app/api/v1/payment-methods/[savedPaymentMethodId]/route.ts')
    const get = list.slice(list.indexOf('export async function GET'))
    const del = revoke.slice(revoke.indexOf('export async function DELETE'))
    expect(get.indexOf('enforcePublicReadRateLimit(request)')).toBeLessThan(get.indexOf('resolveCookieSubscriptionPrincipal(request)'))
    expect(del.indexOf('enforceW01WriteRateLimit(request)')).toBeLessThan(del.indexOf('resolveCookieSubscriptionPrincipal(request)'))
    expect(del.indexOf('resolveCookieSubscriptionPrincipal(request)')).toBeLessThan(del.indexOf('enforceW01WriteAccountRateLimit(principal.userId)'))
    expect(del).toContain("enforceW01WriteEndpointRateLimit('revokeSavedPaymentMethod')")
    expect(del.indexOf('enforceW01WriteAccountRateLimit(principal.userId)')).toBeLessThan(del.indexOf('authorizePaymentMethodRevocation('))
    expect(del).toContain('Payment method removal does not accept a request body')
  })

  it('rate limits payment history, billing document, and order detail reads before W08/W07 fan-out', () => {
    const history = read('src/app/api/v1/payments/history/route.ts')
    const billing = read('src/app/api/v1/billing/documents/route.ts')
    const order = read('src/app/api/v1/commerce/orders/[orderId]/route.ts')
    for (const route of [history, billing, order]) {
      const get = route.slice(route.indexOf('export async function GET'))
      expect(get.indexOf('enforcePublicReadRateLimit(request)')).toBeLessThan(get.indexOf('resolveCookieSubscriptionPrincipal(request)'))
      expect(get).toContain('if (error instanceof TrafficLimitError) return rateLimitResponse(request)')
    }
  })

  it('applies public read and operation-specific write budgets to subscription lifecycle routes', () => {
    const route = read('src/app/api/v1/memberships/subscriptions/[[...segments]]/route.ts')
    const forward = route.slice(route.indexOf('async function forward('), route.indexOf('export async function GET'))
    expect(forward.indexOf('enforceW01WriteRateLimit(request)')).toBeLessThan(forward.indexOf('resolveCookieSubscriptionPrincipal(request)'))
    expect(forward).toContain('await enforcePublicReadRateLimit(request)')
    expect(forward.indexOf('enforceW01WriteAccountRateLimit(principal.userId)')).toBeLessThan(forward.indexOf('readBoundedJson(request, 16_384'))
    for (const endpoint of ['subscriptionPlanUpgradeCheckout','subscriptionPlanDowngradeSchedule','subscriptionBillingIntervalSchedule','subscriptionTrialStart','subscriptionTrialTerms','subscriptionLifecycle']) {
      expect(forward).toContain("'" + endpoint + "'")
    }
    expect(forward).toContain('if (error instanceof TrafficLimitError) return rateLimitResponse(request)')
  })
})
