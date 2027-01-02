import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

describe('W01 account-state and super-admin bootstrap ingress', () => {
  it('bounds account-state JSON after identity and account admission, before W02 transition work', () => {
    const route = read('src/app/users/[userId]/account-state/route.ts')
    const post = route.slice(route.indexOf('export async function POST'))
    expect(post.indexOf('enforceW01WriteRateLimit(request)')).toBeLessThan(post.indexOf('getBetterAuthPrincipal(request)'))
    expect(post.indexOf('getBetterAuthPrincipal(request)')).toBeLessThan(post.indexOf('enforceW01WriteAccountRateLimit(principal.userId)'))
    expect(post.indexOf('enforceW01WriteAccountRateLimit(principal.userId)')).toBeLessThan(post.indexOf('readBoundedJsonBody(request, 12 * 1024)'))
    expect(post.indexOf('readBoundedJsonBody(request, 12 * 1024)')).toBeLessThan(post.indexOf('transitionAccountState(request'))
    expect(post).not.toContain('request.json()')
    expect(post).toContain('body.reason.length > 2048')
  })

  it('rate limits GitHub OIDC bootstrap readiness and streams a 12 KiB body cap before W02', () => {
    const route = read('src/app/api/v1/admin/bootstrap/super-admin/readiness/route.ts')
    const post = route.slice(route.indexOf('export async function POST'))
    expect(post.indexOf('enforceW01WriteRateLimit(request)')).toBeLessThan(post.indexOf('authorization = request.headers.get'))
    expect(post).toContain("enforceW01WriteEndpointRateLimit('superAdminBootstrapReadiness')")
    expect(post.indexOf('authorization = request.headers.get')).toBeLessThan(post.indexOf('readBoundedJsonBody(request, 12 * 1024)'))
    expect(post.indexOf('readBoundedJsonBody(request, 12 * 1024)')).toBeLessThan(post.indexOf("callW02('/internal/authz/bootstrap-super-admin/readiness'"))
    expect(post).not.toContain('request.json()')
    expect(post).toContain('githubToken')
  })
})
