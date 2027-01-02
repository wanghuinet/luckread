import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

describe('W01 social mutation ingress cost guards', () => {
  it('uses the shared origin, account, and operation guard', () => {
    const guard = read('src/social/social-write-guard.ts')
    expect(guard).toContain('enforceW01WriteRateLimit(request)')
    expect(guard).toContain('resolveCookieSocialPrincipal(request)')
    expect(guard).toContain('enforceW01WriteAccountRateLimit(principal.userId)')
    expect(guard).toContain('enforceW01WriteEndpointRateLimit(operation)')
  })

  it('bounds comment edit bodies and admits edits/deletes before W05', () => {
    const route = read('src/app/api/v1/comments/[commentId]/route.ts')
    expect(route).toContain("resolveSocialWritePrincipal(request, 'commentUpdate')")
    expect(route).toContain("resolveSocialWritePrincipal(request, 'commentDelete')")
    expect(route).toContain('readBoundedJsonBody(request, 65536)')
    expect(route).not.toContain('request.json()')
    expect(route).toContain('socialWriteRateLimitResponse(error, request)')
    expect(route.indexOf('await readBoundedJsonBody')).toBeLessThan(route.indexOf('resolveSocialMentionTargets(bodyValue)'))
  })

  it('guards comment likes and content comment creation', () => {
    const likes = read('src/app/api/v1/comments/[commentId]/likes/route.ts')
    expect(likes).toContain("resolveSocialWritePrincipal(request, 'commentLike')")
    expect(likes).toContain('socialWriteRateLimitResponse(error, request)')

    const comments = read('src/app/api/v1/contents/[contentId]/comments/route.ts')
    expect(comments).toContain("resolveSocialWritePrincipal(request, 'contentCommentCreate')")
    expect(comments).toContain('readBoundedJsonBody(request, 65536)')
    expect(comments).not.toContain('value = await request.json()')
  })

  it('bounds poll votes and interaction mutations before cross-worker calls', () => {
    const poll = read('src/app/api/v1/contents/[contentId]/poll/votes/route.ts')
    expect(poll).toContain("resolveSocialWritePrincipal(request, 'contentPollVote')")
    expect(poll).toContain('readBoundedJsonBody(request, 4096)')

    const likes = read('src/app/api/v1/interactions/likes/route.ts')
    expect(likes).toContain('enforceW01WriteAccountRateLimit(principal.userId)')
    expect(likes).toContain("enforceW01WriteEndpointRateLimit('socialLikeMutation')")
    expect(likes).toContain('readBoundedJsonBody(request, 4096)')

    const bookmarks = read('src/app/api/v1/interactions/bookmarks/route.ts')
    expect(bookmarks).toContain("resolveSocialWritePrincipal(request, 'bookmarkMutation')")
    expect(bookmarks).toContain('readBoundedJsonBody(request, 4096)')

    const blocks = read('src/app/api/v1/interactions/blocks/route.ts')
    expect(blocks).toContain("resolveSocialWritePrincipal(request, 'socialBlockCreate')")
    expect(blocks).toContain('readBoundedJsonBody(request, 4096)')
  })

  it('adds account and operation buckets to follow mutations', () => {
    const route = read('src/app/api/v1/social/follows/[targetUserId]/route.ts')
    expect(route).toContain('enforceW01WriteAccountRateLimit(principal.userId)')
    expect(route).toContain("method==='POST' ? 'socialFollowCreate' : 'socialFollowDelete'")
    expect(route.indexOf('await enforceW01WriteRateLimit(request)')).toBeLessThan(route.indexOf('const principal=await resolveSocialPrincipal(request)'))
    expect(route.indexOf('enforceW01WriteAccountRateLimit')).toBeLessThan(route.indexOf('callW05Social({'))
  })
  it('guards block and mute create/delete operations with account and operation buckets', () => {
    const blockCreate = read('src/app/api/v1/interactions/blocks/route.ts')
    expect(blockCreate).toContain("resolveSocialWritePrincipal(request, 'socialBlockCreate')")
    expect(blockCreate).toContain('readBoundedJsonBody(request, 4096)')

    const blockDelete = read('src/app/api/v1/interactions/blocks/[targetUserId]/route.ts')
    expect(blockDelete).toContain('enforceW01WriteAccountRateLimit(principal.userId)')
    expect(blockDelete).toContain("enforceW01WriteEndpointRateLimit('socialBlockDelete')")

    const muteCreate = read('src/app/api/v1/interactions/mutes/route.ts')
    expect(muteCreate).toContain('enforceW01WriteAccountRateLimit(principal.userId)')
    expect(muteCreate).toContain("enforceW01WriteEndpointRateLimit('socialMuteCreate')")
    expect(muteCreate).toContain('readBoundedJsonBody(request, 4096)')

    const muteDelete = read('src/app/api/v1/interactions/mutes/[targetUserId]/route.ts')
    expect(muteDelete).toContain('enforceW01WriteAccountRateLimit(principal.userId)')
    expect(muteDelete).toContain("enforceW01WriteEndpointRateLimit('socialMuteDelete')")
  })

})
