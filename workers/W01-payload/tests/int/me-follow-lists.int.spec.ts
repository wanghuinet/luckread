import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const read = (relativePath: string) => readFileSync(resolve(process.cwd(), relativePath), 'utf8')

describe('personal social relationship pages', () => {
  it('provides separate authenticated follower and following pages', () => {
    const followers = read('src/app/(twitter-clone)/me/followers/page.tsx')
    const following = read('src/app/(twitter-clone)/me/following/page.tsx')
    const component = read('src/app/(frontend)/me/MeFollowList.tsx')
    const row = read('src/app/(frontend)/users/TwitterCloneFollowRow.tsx')

    expect(followers).toContain('<MeFollowList direction="followers" />')
    expect(following).toContain('<MeFollowList direction="following" />')
    expect(component).toContain("fetchJson<ProfileResponse>('https://sso.luckread.com/v1/users/me'")
    expect(component).toContain("fetchJson<FollowListResponse>")
    expect(component).toContain("'/' + direction")
    expect(component).toContain('nextCursor')
    expect(component).toContain("getPublicMessage(locale, 'social.relationships.loadMore')")
    expect(component).toContain('social.relationships.emptyFollowers')
    expect(component).toContain("window.location.assign('/login?returnTo='")
    expect(component).toContain("credentials: 'include'")
    expect(component).toContain('<TwitterCloneFollowRow')
    expect(component).toContain('<TwitterCloneSecondaryPageLayout locale={locale} title={title} active={isFollowers ? \'connections\' : \'following\'}>')
    expect(component).toContain('presentation="x-timeline"')
    expect(row).toContain("const profileHref = '/users/' + encodeURIComponent(userId)")
    expect(row).toContain('href={profileHref}')
    expect(component).toContain("method: 'DELETE'")
    expect(component).toContain("'Idempotency-Key': 'social-unfollow:' + crypto.randomUUID()")
    expect(component).toContain('if (isFollowers || unfollowingId) return')
    expect(component).toContain("getPublicMessage(locale, 'social.relationships.unfollow')")
    expect(component).toContain('const locale = usePublicLocale()')
    expect(component).not.toContain("selectedLocale === 'zh' || selectedLocale === 'tw'")
  })

  it('cancels stale follow-list requests on refresh, pagination, and navigation', () => {
    const component = read('src/app/(frontend)/me/MeFollowList.tsx')
    expect(component).toContain('useRef<AbortController | null>(null)')
    expect(component).toContain('const requestIdRef = useRef(0)')
    expect(component).toContain('requestControllerRef.current?.abort()')
    expect(component).toContain('await loadProfile(controller.signal)')
    expect(component).toContain('await loadList(ownerId, null, false, controller.signal)')
    expect(component).toContain('await loadList(userId, nextCursor, true, controller.signal)')
    expect(component).toContain('requestIdRef.current += 1')
  })

  it('links the personal relationship pages from the account profile', () => {
    const profile = read('src/app/(twitter-clone)/me/profile/page.tsx')

    expect(profile).toContain('href="/me/followers"')
    expect(profile).toContain('href="/me/following"')
  })

  it('keeps relationship lists on the existing Social API rather than adding a second authority', () => {
    const component = read('src/app/(frontend)/me/MeFollowList.tsx')

    expect(component).not.toContain('social_follow_relationships')
    expect(component).not.toContain('getPayload(')
    expect(component).toContain("cache: 'no-store'")
    expect(component).toContain('PAGE_SIZE = 20')
  })
})
