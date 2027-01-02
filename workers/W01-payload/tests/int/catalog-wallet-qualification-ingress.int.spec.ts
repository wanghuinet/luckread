import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

describe('W01 catalog, wallet, and merchant qualification ingress', () => {
  it('limits public plan and article-offer reads before downstream service calls', () => {
    const plans = read('src/app/api/v1/plans/route.ts')
    const offers = read('src/app/api/v1/article-offers/[offerId]/route.ts')
    const plansGet = plans.slice(plans.indexOf('export async function GET'))
    const offersGet = offers.slice(offers.indexOf('export async function GET'))
    expect(plansGet.indexOf('enforcePublicReadRateLimit(request)')).toBeLessThan(plansGet.indexOf('resolveCookieSubscriptionPrincipal(request)'))
    expect(offersGet.indexOf('enforcePublicReadRateLimit(request)')).toBeLessThan(offersGet.indexOf('callW07Subscription('))
    for (const get of [plansGet, offersGet]) expect(get).toContain('if (error instanceof TrafficLimitError) return rateLimitResponse(request)')
  })

  it('limits wallet list, detail, and transaction reads before W08/W07 fan-out', () => {
    const paths = [
      'src/app/api/v1/wallets/route.ts',
      'src/app/api/v1/wallets/[walletId]/route.ts',
      'src/app/api/v1/wallets/[walletId]/transactions/route.ts',
    ]
    for (const path of paths) {
      const route = read(path)
      const get = route.slice(route.indexOf('export async function GET'))
      expect(get.indexOf('enforcePublicReadRateLimit(request)')).toBeLessThan(get.indexOf('resolveCookieSubscriptionPrincipal(request)'))
      expect(get).toContain('TrafficLimitError')
      expect(get).toContain('rateLimitResponse(request)')
    }
  })

  it('budgets merchant market qualification before identity, authorization, and W07 mutation', () => {
    const route = read('src/app/api/v1/merchants/[merchantId]/markets/[countryCode]/qualification/route.ts')
    const post = route.slice(route.indexOf('export async function POST'))
    expect(post.indexOf('enforceW01WriteRateLimit(request)')).toBeLessThan(post.indexOf('resolveCookieSubscriptionPrincipal(request)'))
    expect(post.indexOf('resolveCookieSubscriptionPrincipal(request)')).toBeLessThan(post.indexOf('enforceW01WriteAccountRateLimit(principal.userId)'))
    expect(post).toContain("enforceW01WriteEndpointRateLimit('qualifyMerchantMarket')")
    expect(post.indexOf('enforceW01WriteAccountRateLimit(principal.userId)')).toBeLessThan(post.indexOf('authorize(request, principal.userId'))
    expect(post.indexOf('readBody(request)')).toBeLessThan(post.indexOf('callW07Subscription({'))
    expect(route).toContain('size > 16384')
  })
})
