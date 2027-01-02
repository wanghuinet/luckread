import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

describe('W01 Group Workspace mutation ingress', () => {
  it('applies origin/IP admission before identity and account plus endpoint buckets after identity', () => {
    const route = read('src/app/api/v1/group-workspaces/[[...segments]]/route.ts')
    const forward = route.slice(route.indexOf('async function forward('))
    const mutation = forward.slice(forward.indexOf('// Apply origin/IP admission'))
    expect(mutation.indexOf('enforceW01WriteRateLimit(request)')).toBeLessThan(mutation.indexOf('resolveCookieSubscriptionPrincipal(request)'))
    expect(mutation.indexOf('resolveCookieSubscriptionPrincipal(request)')).toBeLessThan(mutation.indexOf('enforceW01WriteAccountRateLimit(principal.userId)'))
    expect(mutation).toContain("enforceW01WriteEndpointRateLimit('groupWorkspace.mutation')")
    expect(mutation).toContain("enforceW01WriteEndpointRateLimit('groupWorkspace.' + operation.toLowerCase()")
    expect(mutation).toContain('if (error instanceof TrafficLimitError) return rateLimitResponse(request)')
  })

  it('uses streaming byte caps for every JSON mutation and never buffers unbounded request clones', () => {
    const route = read('src/app/api/v1/group-workspaces/[[...segments]]/route.ts')
    expect(route).toContain('readBoundedJsonBody(request.clone(), 16 * 1024)')
    expect(route).toContain('readBoundedJsonBody(request.clone(), 8 * 1024)')
    expect(route).toContain('readBoundedJsonBody(request.clone(), 4 * 1024)')
    expect(route).not.toContain('request.clone().json()')
    expect(route).not.toContain('request.clone().text()')
    expect(route).toContain('readEmptyRequestBody(request.clone())')
  })

  it('keeps read-only membership GET outside the write limiter and preserves W08/W07/W06 authority', () => {
    const route = read('src/app/api/v1/group-workspaces/[[...segments]]/route.ts')
    const forward = route.slice(route.indexOf('async function forward('))
    const get = forward.slice(forward.indexOf("if (method === 'GET')"), forward.indexOf('// Apply origin/IP admission'))
    expect(get.indexOf('enforcePublicReadRateLimit(request)')).toBeLessThan(get.indexOf('resolveCookieSubscriptionPrincipal(request)'))
    expect(get).toContain('callW08Creator(request, path, method)')
    expect(get).not.toContain('enforceW01WriteRateLimit')
    expect(route).toContain('authorizeGroupWorkspacePermission')
    expect(route).toContain('callW06GroupWorkspaceOperationRequestAudit')
    expect(route).toContain('callW07SeatMutation')
  })
})
