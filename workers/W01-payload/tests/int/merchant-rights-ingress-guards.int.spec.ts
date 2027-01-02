import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

describe('W01 merchant and rights ingress budgets', () => {
  it('applies write admission before merchant onboarding identity and body parsing', () => {
    const route = read('src/app/api/v1/merchant/onboarding/route.ts')
    const post = route.slice(route.indexOf('export async function POST'))
    expect(post.indexOf('enforceW01WriteRateLimit(request)')).toBeLessThan(post.indexOf('resolveCookieSubscriptionPrincipal(request)'))
    expect(post.indexOf('resolveCookieSubscriptionPrincipal(request)')).toBeLessThan(post.indexOf('enforceW01WriteAccountRateLimit(principal.userId)'))
    expect(post.indexOf('enforceW01WriteAccountRateLimit(principal.userId)')).toBeLessThan(post.indexOf('readBoundedBody(request)'))
    expect(post).toContain("enforceW01WriteEndpointRateLimit('merchantOnboarding')")
    expect(post).toContain('if (error instanceof TrafficLimitError) return rateLimitResponse(request)')
  })

  it('applies read limits to market GET and write/account/operation limits to market PUT', () => {
    const route = read('src/app/api/v1/merchants/[merchantId]/markets/route.ts')
    const put = route.slice(route.indexOf('export async function PUT'), route.indexOf('export async function GET'))
    const get = route.slice(route.indexOf('export async function GET'))
    expect(put.indexOf('enforceW01WriteRateLimit(request)')).toBeLessThan(put.indexOf('resolveCookieSubscriptionPrincipal(request)'))
    expect(put.indexOf('resolveCookieSubscriptionPrincipal(request)')).toBeLessThan(put.indexOf('enforceW01WriteAccountRateLimit(principal.userId)'))
    expect(put).toContain("enforceW01WriteEndpointRateLimit('declareMerchantMarkets')")
    expect(put.indexOf('enforceW01WriteAccountRateLimit(principal.userId)')).toBeLessThan(put.indexOf('readBoundedBody(request)'))
    expect(get.indexOf('enforcePublicReadRateLimit(request)')).toBeLessThan(get.indexOf('resolveCookieSubscriptionPrincipal(request)'))
  })

  it('adds write admission to bounded commercial rights submissions without replacing W08 authorization', () => {
    const route = read('src/app/api/v1/rights/commercial-licenses/route.ts')
    const post = route.slice(route.indexOf('export async function POST'))
    expect(post.indexOf('enforceW01WriteRateLimit(request)')).toBeLessThan(post.indexOf('resolveCookieContentPrincipal(request)'))
    expect(post.indexOf('resolveCookieContentPrincipal(request)')).toBeLessThan(post.indexOf('enforceW01WriteAccountRateLimit(principal.userId)'))
    expect(post).toContain("enforceW01WriteEndpointRateLimit('submitRightsCommercialLicense')")
    expect(post).toContain('readBoundedJson(request,16_384,errorResponse')
    expect(post).toContain("'/internal/authz/check-permission'")
    expect(post).toContain('callW06Moderation')
  })
})
