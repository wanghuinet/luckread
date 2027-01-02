import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

describe('W01 content mutation ingress cost guards', () => {
  it('uses the shared origin, account, and operation guard', () => {
    const guard = read('src/content/content-write-guard.ts')
    expect(guard).toContain('enforceW01WriteRateLimit(request)')
    expect(guard).toContain('resolvePrincipal(request)')
    expect(guard).toContain('enforceW01WriteAccountRateLimit(principal.userId)')
    expect(guard).toContain('enforceW01WriteEndpointRateLimit(operation)')
  })

  it('admits content creation before bounded body parsing, media lookup, and W03', () => {
    const route = read('src/app/api/v1/contents/route.ts')
    const post = route.slice(route.indexOf('export async function POST'))
    expect(post).toContain("resolveContentWritePrincipal(request, 'contentCreate', resolveCookieContentPrincipal)")
    expect(post).toContain('readBoundedJsonBody(request, 65536)')
    expect(post.indexOf('resolveContentWritePrincipal')).toBeLessThan(post.indexOf('readBoundedJsonBody'))
    expect(post.indexOf('readBoundedJsonBody')).toBeLessThan(post.indexOf('validateOwnedPostMediaReferences'))
    expect(post.indexOf('validateOwnedPostMediaReferences')).toBeLessThan(post.indexOf('callW03Content'))
    expect(post).not.toContain('request.json()')
    expect(post).toContain('contentWriteRateLimitResponse(error, request)')
  })

  it('admits content edits and deletes before downstream mutations', () => {
    const route = read('src/app/api/v1/contents/[contentId]/route.ts')
    const patch = route.slice(route.indexOf('export async function PATCH'), route.indexOf('export async function DELETE'))
    const del = route.slice(route.indexOf('export async function DELETE'))
    expect(patch).toContain("resolveContentWritePrincipal(request, 'contentUpdate')")
    expect(patch).toContain('readBoundedJsonBody(request, 65536)')
    expect(patch.indexOf('resolveContentWritePrincipal')).toBeLessThan(patch.indexOf('readBoundedJsonBody'))
    expect(patch.indexOf('readBoundedJsonBody')).toBeLessThan(patch.indexOf('callW03Content'))
    expect(del).toContain("resolveContentWritePrincipal(request, 'contentDelete')")
    expect(del.indexOf('resolveContentWritePrincipal')).toBeLessThan(del.indexOf('callW03Content'))
  })

  it('bounds state transition and revision rollback payloads before W03 work', () => {
    const state = read('src/app/api/v1/contents/[contentId]/state/route.ts')
    expect(state).toContain("resolveContentWritePrincipal(request, 'contentStateTransition')")
    expect(state).toContain('readBoundedJsonBody(request, 16384)')
    expect(state.indexOf('await readBoundedJsonBody')).toBeLessThan(state.indexOf('await bindPreflightToStoredPost'))
    expect(state.indexOf('bindPreflightToStoredPost')).toBeLessThan(state.indexOf('await callW03Content'))

    const rollback = read('src/app/api/v1/contents/[contentId]/revisions/[revisionId]/rollback/route.ts')
    expect(rollback).toContain("resolveContentWritePrincipal(request, 'contentRevisionRollback'")
    expect(rollback).toContain('readBoundedJsonBody(request, 65536)')
    expect(rollback.indexOf('readBoundedJsonBody')).toBeLessThan(rollback.indexOf('await callW03Content'))
  })

  it('guards relationship create/delete before W03 and quote preflight before parsing', () => {
    const create = read('src/app/api/v1/contents/[contentId]/relationships/route.ts')
    const post = create.slice(create.indexOf('export async function POST'))
    expect(post).toContain("resolveContentWritePrincipal(request, 'contentRelationshipCreate'")
    expect(post).toContain('readBoundedJsonBody(request, 16384)')
    expect(post.indexOf('resolveContentWritePrincipal')).toBeLessThan(post.indexOf('readBoundedJsonBody'))
    expect(post.indexOf('readBoundedJsonBody')).toBeLessThan(post.indexOf('await callW05Social'))
    expect(post.indexOf('await callW05Social')).toBeLessThan(post.indexOf('await callW03Content'))

    const del = read('src/app/api/v1/contents/[contentId]/relationships/[relationshipId]/route.ts')
    expect(del).toContain("resolveContentWritePrincipal(request, 'contentRelationshipDelete'")
    expect(del.indexOf('resolveContentWritePrincipal')).toBeLessThan(del.indexOf('callW03Content'))
  })

  it('bounds reply audience and translation mutations before mention or translation work', () => {
    const reply = read('src/app/api/v1/contents/[contentId]/reply-audience/route.ts')
    const put = reply.slice(reply.indexOf('export async function PUT'))
    expect(put).toContain("resolveSocialWritePrincipal(request, 'contentReplyAudienceUpdate')")
    expect(put).toContain('readBoundedJsonBody(request, 32768)')
    expect(put.indexOf('readBoundedJsonBody')).toBeLessThan(put.indexOf('resolveSocialMentionTargets'))
    expect(put).not.toContain('request.text()')

    const translation = read('src/app/api/v1/contents/[contentId]/translations/route.ts')
    expect(translation).toContain("resolveContentWritePrincipal(request, 'contentTranslationCreate')")
    expect(translation).toContain('readBoundedJsonBody(request, 4096)')
    expect(translation.indexOf('await resolveContentWritePrincipal')).toBeLessThan(translation.indexOf('await readBoundedJsonBody'))
    expect(translation.indexOf('readBoundedJsonBody')).toBeLessThan(translation.indexOf('await callW03Content'))
    expect(translation).not.toContain('request.json()')
  })
})
