import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

describe('W01 bodyless operations and analytics ingress budgets', () => {
  it('budgets buyer verification session creation and enforces the empty-body contract', () => {
    const route = read('src/app/api/v1/buyer/jurisdiction/verification-session/route.ts')
    const post = route.slice(route.indexOf('export async function POST'))
    expect(post.indexOf('enforceW01WriteRateLimit(request)')).toBeLessThan(post.indexOf('resolveCookieSubscriptionPrincipal(request)'))
    expect(post.indexOf('resolveCookieSubscriptionPrincipal(request)')).toBeLessThan(post.indexOf('enforceW01WriteAccountRateLimit(principal.userId)'))
    expect(post).toContain("enforceW01WriteEndpointRateLimit('createBuyerJurisdictionVerificationSession')")
    expect(post.indexOf('isEmptyRequestBody(request.clone())')).toBeLessThan(post.indexOf('createBuyerJurisdictionVerificationSession({ request, principal })'))
  })

  it('budgets initial L7 bootstrap and streams bodyless validation before GitHub OIDC forwarding', () => {
    const route = read('src/app/api/v1/admin/bootstrap/initial-l7-admin/route.ts')
    const post = route.slice(route.indexOf('export async function POST'))
    expect(post.indexOf('enforceW01WriteRateLimit(request)')).toBeLessThan(post.indexOf('authorization = request.headers.get'))
    expect(post).toContain("enforceW01WriteEndpointRateLimit('initialL7AdminBootstrap')")
    expect(post.indexOf('isEmptyRequestBody(request.clone())')).toBeLessThan(post.indexOf('authorization = request.headers.get'))
    expect(post).not.toContain('request.json()')
    expect(post).not.toContain('const declaredLength')
  })

  it('adds endpoint and authenticated actor budgets to analytics batches', () => {
    const route = read('src/app/api/v1/analytics/events/route.ts')
    const post = route.slice(route.indexOf('export async function POST'))
    expect(post.indexOf('enforceW01WriteRateLimit(request)')).toBeLessThan(post.indexOf('readBoundedBody(request)'))
    expect(post.indexOf("enforceW01WriteEndpointRateLimit('analyticsEventBatch')")).toBeLessThan(post.indexOf('readBoundedBody(request)'))
    expect(post.indexOf('resolveOptionalCookieContentPrincipal(request)')).toBeLessThan(post.indexOf('enforceW01WriteAccountRateLimit(principal.userId)'))
    expect(route).toContain('const MAX_EVENTS = 90')
    expect(route).toContain('const MAX_BODY_BYTES = 64 * 1024')
  })

  it('budgets notification read mutations and rejects unexpected bodies before W05', () => {
    const paths = [
      'src/app/api/v1/notifications/read-all/route.ts',
      'src/app/api/v1/notifications/[notificationId]/read/route.ts',
    ]
    for (const path of paths) {
      const post = read(path).slice(read(path).indexOf('export async function POST'))
      expect(post.indexOf('enforceW01WriteRateLimit(request)')).toBeLessThan(post.indexOf('resolveCookieSocialPrincipal(request)'))
      expect(post.indexOf('resolveCookieSocialPrincipal(request)')).toBeLessThan(post.indexOf('enforceW01WriteAccountRateLimit(principal.userId)'))
      expect(post).toContain('isEmptyRequestBody(request.clone())')
      expect(post.indexOf('isEmptyRequestBody(request.clone())')).toBeLessThan(post.indexOf('callW05Social({'))
      expect(post).toContain('TrafficLimitError')
    }
  })

  it('budgets content pin and share operations by actor and endpoint and rejects bodies', () => {
    const pin = read('src/app/api/v1/content/[contentId]/pin/route.ts')
    const shares = read('src/app/api/v1/content/[contentId]/shares/route.ts')
    for (const route of [pin, shares]) {
      const mutate = route.slice(route.indexOf('async function mutatePin') >= 0 ? route.indexOf('async function mutatePin') : route.indexOf('export async function POST'))
      expect(mutate.indexOf('enforceW01WriteRateLimit(request)')).toBeLessThan(mutate.indexOf('resolveCookieSocialPrincipal(request)'))
      expect(mutate.indexOf('resolveCookieSocialPrincipal(request)')).toBeLessThan(mutate.indexOf('enforceW01WriteAccountRateLimit(principal.userId)'))
      expect(mutate).toContain('isEmptyRequestBody(request.clone())')
      expect(mutate).toContain('TrafficLimitError')
    }
    expect(pin).toContain("enforceW01WriteEndpointRateLimit('mutateContentPin')")
    expect(shares).toContain("enforceW01WriteEndpointRateLimit('createContentShare')")
  })
})
