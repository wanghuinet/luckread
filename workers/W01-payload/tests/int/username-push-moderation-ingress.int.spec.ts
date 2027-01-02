import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

describe('W01 username, push endpoint, and moderation ingress', () => {
  it('bounds username mutation JSON and applies actor and endpoint limits after Better Auth identity', () => {
    const route = read('src/app/(payload)/api/users/me/username/route.ts')
    const patch = route.slice(route.indexOf('export async function PATCH'))
    expect(patch.indexOf('enforceW01WriteRateLimit(request)')).toBeLessThan(patch.indexOf('getBetterAuthPrincipal(request)'))
    expect(patch.indexOf('getBetterAuthPrincipal(request)')).toBeLessThan(patch.indexOf('enforceW01WriteAccountRateLimit(principal.userId)'))
    expect(patch).toContain("enforceW01WriteEndpointRateLimit('changeUsername')")
    expect(patch).toContain('readBoundedJsonBody(request, 4 * 1024)')
    expect(patch).not.toContain('request.json()')
  })

  it('keeps push endpoint rate limits and bounds registration before authorization and audit work', () => {
    const route = read('src/app/api/v1/push/endpoints/[installationId]/route.ts')
    const forward = route.slice(route.indexOf('async function forwardPushEndpoint'))
    expect(forward).toContain('enforceW01WriteRateLimit(request)')
    expect(forward).toContain('enforceW01WriteAccountRateLimit(principal.userId)')
    expect(forward).toContain('enforceW01WriteEndpointRateLimit')
    expect(forward).toContain('readBoundedJsonBody(request, 16 * 1024)')
    expect(forward.indexOf('readBoundedJsonBody(request, 16 * 1024)')).toBeLessThan(forward.indexOf('authorizePushEndpoint(request, principal)'))
    expect(forward).not.toContain('request.json()')
  })

  it('rate limits moderation POST before identity and bounds every W06/W07 mutation body', () => {
    const route = read('src/app/api/v1/admin/moderation/[[...path]]/route.ts')
    const run = route.slice(route.indexOf('const run = async'), route.indexOf('export async function GET'))
    expect(run.indexOf('enforceW01WriteRateLimit(request)')).toBeLessThan(run.indexOf('resolveCookieContentPrincipal(request)'))
    const readAdmission = run.slice(run.indexOf('  else {'), run.indexOf('  const principal'))
    expect(readAdmission.indexOf('enforcePublicReadRateLimit(request)')).toBeLessThan(readAdmission.indexOf('resolveCookieContentPrincipal(request)'))
    expect(run.indexOf('resolveCookieContentPrincipal(request)')).toBeLessThan(run.indexOf('enforceW01WriteAccountRateLimit(principal.userId)'))
    expect(run).toContain('enforceW01WriteEndpointRateLimit')
    expect(run).toContain('readBoundedJson(request, 16_384, jsonError)')
    expect(run).not.toContain('request.json()')
    expect(route).toContain("!['L7','L8'].includes(principal.layer)")
  })
})
