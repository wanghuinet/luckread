import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

describe('W01 series, collection, report, and bootstrap ingress guards', () => {
  it('uses the shared content write guard', () => {
    const guard = read('src/content/content-write-guard.ts')
    expect(guard).toContain('enforceW01WriteRateLimit(request)')
    expect(guard).toContain('enforceW01WriteAccountRateLimit(principal.userId)')
    expect(guard).toContain('enforceW01WriteEndpointRateLimit(operation)')
  })

  it('bounds series and collection create/update payloads and guards deletes', () => {
    const routes = [
      ['src/app/api/v1/series/route.ts', 'export async function POST', "resolveContentWritePrincipal(request, 'seriesCreate')", 16384],
      ['src/app/api/v1/series/[seriesId]/route.ts', 'export async function PATCH', "resolveContentWritePrincipal(request, 'seriesUpdate')", 16384],
      ['src/app/api/v1/series/[seriesId]/members/route.ts', 'export async function POST', "resolveContentWritePrincipal(request, 'seriesMemberCreate')", 16384],
      ['src/app/api/v1/series/[seriesId]/members/[contentId]/route.ts', 'export async function PATCH', "resolveContentWritePrincipal(request, 'seriesMemberUpdate')", 4096],
      ['src/app/api/v1/collections/route.ts', 'export async function POST', "resolveContentWritePrincipal(request, 'collectionCreate')", 16384],
      ['src/app/api/v1/collections/[collectionId]/route.ts', 'export async function PATCH', "resolveContentWritePrincipal(request, 'collectionUpdate')", 16384],
      ['src/app/api/v1/collections/[collectionId]/members/route.ts', 'export async function POST', "resolveContentWritePrincipal(request, 'collectionMemberCreate')", 16384],
      ['src/app/api/v1/collections/[collectionId]/members/[contentId]/route.ts', 'export async function PATCH', "resolveContentWritePrincipal(request, 'collectionMemberUpdate')", 4096],
    ] as const
    for (const [path, start, guard, max] of routes) {
      const route = read(path)
      const method = route.slice(route.indexOf(start))
      expect(method).toContain(guard)
      expect(method).toContain(`readBoundedJsonBody(request, ${max})`)
      expect(method.indexOf(guard)).toBeLessThan(method.indexOf('readBoundedJsonBody'))
      expect(method.indexOf('readBoundedJsonBody')).toBeLessThan(method.indexOf('callW03Content'))
      expect(method).not.toContain('request.json()')
    }

    for (const [path, start, guard] of [
      ['src/app/api/v1/series/[seriesId]/route.ts', 'export async function DELETE', "resolveContentWritePrincipal(request, 'seriesDelete')"],
      ['src/app/api/v1/series/[seriesId]/members/[contentId]/route.ts', 'export async function DELETE', "resolveContentWritePrincipal(request, 'seriesMemberDelete')"],
      ['src/app/api/v1/collections/[collectionId]/route.ts', 'export async function DELETE', "resolveContentWritePrincipal(request, 'collectionDelete')"],
      ['src/app/api/v1/collections/[collectionId]/members/[contentId]/route.ts', 'export async function DELETE', "resolveContentWritePrincipal(request, 'collectionMemberDelete')"],
    ] as const) {
      const method = read(path).slice(read(path).indexOf(start))
      expect(method).toContain(guard)
      expect(method.indexOf(guard)).toBeLessThan(method.indexOf('callW03Content'))
    }
  })

  it('protects report and creator-content creation before parsing and downstream calls', () => {
    const reportSource = read('src/app/api/v1/reports/route.ts')
    const report = reportSource.slice(reportSource.indexOf('export async function POST'))
    expect(report).toContain("resolveContentWritePrincipal(request, 'reportCreate', resolveCookieContentPrincipal)")
    expect(report).toContain('readBoundedJsonBody(request, 32768)')
    expect(report.indexOf('resolveContentWritePrincipal')).toBeLessThan(report.indexOf('readBoundedJsonBody'))
    expect(report.indexOf('readBoundedJsonBody')).toBeLessThan(report.indexOf('resolveSocialProfileIdentity'))
    expect(report.indexOf('resolveSocialProfileIdentity')).toBeLessThan(report.indexOf('callW06Moderation'))
    expect(report).not.toContain('request.json()')

    const creator = read('src/app/(payload)/api/creator/contents/route.ts')
    const post = creator.slice(creator.indexOf('export async function POST'))
    expect(post).toContain("resolveContentWritePrincipal(request, 'creatorContentCreate', resolveCookieContentPrincipal)")
    expect(post).toContain('readBoundedJsonBody(request, 65536)')
    expect(post.indexOf('resolveContentWritePrincipal')).toBeLessThan(post.indexOf('readBoundedJsonBody'))
    expect(post.indexOf('readBoundedJsonBody')).toBeLessThan(post.indexOf('resolveVerifiedContentCreatorId'))
    expect(post.indexOf('resolveVerifiedContentCreatorId')).toBeLessThan(post.indexOf('callW03Content'))
    expect(post).not.toContain('request.json()')
  })

  it('rate limits privileged bootstrap and streams a 12 KiB JSON cap', () => {
    const route = read('src/app/api/v1/admin/bootstrap/super-admin/route.ts')
    expect(route).toContain('await enforceW01WriteRateLimit(request)')
    expect(route).toContain("await enforceW01WriteEndpointRateLimit('superAdminBootstrap')")
    expect(route).toContain('readBoundedJsonBody(request, 12_288)')
    expect(route.indexOf('await enforceW01WriteRateLimit(request)')).toBeLessThan(route.indexOf('await readBoundedJsonBody'))
    expect(route.indexOf('await readBoundedJsonBody')).toBeLessThan(route.indexOf("callW02('/internal/authz/bootstrap-super-admin'"))
    expect(route).not.toContain('request.json()')
  })
})
