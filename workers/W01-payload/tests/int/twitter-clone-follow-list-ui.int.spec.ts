import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

describe('Twitter Clone follow-list UI reuse with LuckRead social authority', () => {
  it('uses an accessible reason selector instead of a browser prompt for profile reports', () => {
    const profile = read("src/app/(frontend)/users/[userId]/UserProfilePage.tsx")

    expect(profile).toContain("const [reportDialogOpen, setReportDialogOpen] = useState(false)")
    expect(profile).toContain('aria-modal="true"')
    expect(profile).toContain('role="dialog"')
    expect(profile).toContain("value: 'ABUSE'")
    expect(profile).toContain("value: 'SPAM'")
    expect(profile).toContain("value: 'IMPERSONATION'")
    expect(profile).toContain("setReportDialogOpen(true)")
    expect(profile).toContain("body: JSON.stringify({ targetType: 'profile', targetId: profile.identityId || profile.id, reasonCode: reportReasonCode })")
    expect(profile).not.toContain('window.prompt(')
  })

  it('uses the upstream X utility composition for the shared row', () => {
    const row = read('src/app/(frontend)/users/TwitterCloneFollowRow.tsx')
    const styles = read('src/app/(frontend)/styles.css')
    const publicList = read('src/app/(frontend)/users/[userId]/UserFollowList.tsx')
    const personalList = read('src/app/(frontend)/me/MeFollowList.tsx')

    expect(row).toContain("profileHref = '/users/' + encodeURIComponent(userId)")
    expect(row).toContain('dateTime={followedAt}')
    expect(row).toContain('{action}')
    expect(row).toContain('getCachedPublicProfile(userId)')
    expect(row).not.toContain('firebase/')
    expect(row).not.toContain('.module.css')
    expect(row).toContain('className="flex min-w-0 items-center gap-4 border-b border-light-border px-4 py-4 dark:border-dark-border"')
    expect(row).toContain('className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-main-sidebar-background text-base font-bold"')
    expect(row).toContain('className="min-w-0 flex-1"')
    expect(row).toContain('className="flex flex-wrap items-center gap-2"')
    expect(row).toContain('className="main-tab rounded-full border border-light-border px-4 py-2 text-sm font-bold hover:bg-light-primary/10 dark:border-dark-border dark:hover:bg-dark-primary/10"')
    expect(styles).not.toContain('.creator-profile-stats')
    expect(styles).not.toContain('.creator-profile-circle-button')
    expect(styles).not.toContain('.creator-profile-card-body')
    expect(row).not.toContain('className="content-detail-follow"')
    expect(styles).not.toContain('.twitter-follow-row')
    expect(publicList).toContain("import TwitterCloneFollowRow from '../TwitterCloneFollowRow'")
    expect(personalList).toContain("import TwitterCloneFollowRow from '../users/TwitterCloneFollowRow'")
    expect(publicList).toContain('<TwitterCloneFollowRow')
    expect(publicList).toContain('getPublicMessage')
    expect(personalList).toContain('getPublicMessage')
    expect(personalList).toContain('<TwitterCloneFollowRow')
  })

  it('renders real public profile names, handles and avatars with a safe ID fallback', () => {
    const row = read('src/app/(frontend)/users/TwitterCloneFollowRow.tsx')
    const profileCache = read('src/lib/social-post-profile-cache.ts')

    expect(row).toContain('getCachedPublicProfile(userId)')
    expect(row).toContain('profile?.displayName?.trim()')
    expect(row).toContain('profile?.username?.trim()')
    expect(row).toContain('profile?.avatar?.trim()')
    expect(row).toContain('visibleName || fallbackName')
    expect(row).toContain('cancelled')
    expect(profileCache).toContain("'/api/v1/users/' + encodeURIComponent(normalizedId)")
    expect(profileCache).toContain("'/api/v1/users/by-identity-id/' + encodeURIComponent(normalizedId)")
    expect(row).not.toContain('.module.css')
  })

  it('renders public profile names, handles and avatars with a safe ID fallback', () => {
    const row = read('src/app/(frontend)/users/TwitterCloneFollowRow.tsx')
    const profileCache = read('src/lib/social-post-profile-cache.ts')

    expect(row).toContain('getCachedPublicProfile(userId)')
    expect(row).toContain('profile?.displayName?.trim()')
    expect(row).toContain('profile?.username?.trim()')
    expect(row).toContain('profile?.avatar?.trim()')
    expect(row).toContain('visibleName || fallbackName')
    expect(row).toContain('cancelled')
    expect(profileCache).toContain("'/api/v1/users/' + encodeURIComponent(normalizedId)")
    expect(profileCache).toContain("'/api/v1/users/by-identity-id/' + encodeURIComponent(normalizedId)")
    expect(row).not.toContain('.module.css')
  })

  it('keeps public relationship reads on existing W05-backed paginated endpoints', () => {
    const list = read('src/app/(frontend)/users/[userId]/UserFollowList.tsx')

    expect(list).toContain("'/api/v1/users/' + encodeURIComponent(userId) + '/' + direction + '?' + params.toString()")
    expect(list).toContain("credentials: 'omit'")
    expect(list).toContain("params.set('cursor', cursor)")
    expect(list).toContain('setNextCursor(data.data.nextCursor)')
    expect(list).toContain('setHasMore(data.data.hasMore)')
    expect(list).toContain('activeRequestRef.current?.abort()')
  })

  it('preserves login redirects and idempotent unfollow mutations in the personal list', () => {
    const list = read('src/app/(frontend)/me/MeFollowList.tsx')

    expect(list).toContain("fetchJson<ProfileResponse>('https://sso.luckread.com/v1/users/me'")
    expect(list).toContain("window.location.assign('/login?returnTo=' + encodeURIComponent(returnTo))")
    expect(list).toContain("'/api/v1/social/follows/' + encodeURIComponent(targetUserId)")
    expect(list).toContain("method: 'DELETE'")
    expect(list).toContain("'Idempotency-Key': 'social-unfollow:' + crypto.randomUUID()")
    expect(list).toContain('onClick={() => void unfollow(item.userId)}')
    expect(list).toContain('hasMore && nextCursor')
  })

  it('retains the upstream MIT attribution without importing Firebase implementations', () => {
    const notice = read('src/app/(frontend)/users/TWITTER_CLONE_FOLLOW_ATTRIBUTION.md')
    const row = read('src/app/(frontend)/users/TwitterCloneFollowRow.tsx')

    expect(notice).toContain('Copyright (c) 2022 ccrsxx')
    expect(notice).toContain('MIT License')
    expect(notice).toContain('No Firebase/Auth/Firestore code is copied.')
    expect(row).toContain('UserCard/UserCards')
  })
})
