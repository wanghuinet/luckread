import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

describe('X-style notifications page', () => {
  const page = read('src/app/(twitter-clone)/notifications/page.tsx')
  const shell = read('src/app/(twitter-clone)/TwitterCloneSecondaryPageLayout.tsx')
  const home = read('src/app/(twitter-clone)/home/page.tsx')
  const w05Runtime = read('../../workers/W05-social/src/social-closure-runtime.ts')
  const w05ReadStore = read('../../workers/W05-social/src/social-closure-read-store-postgres.ts')
  const w05Worker = read('../../workers/W05-social/src/index.ts')
  const apiContract = read('../../contracts/openapi/v1/openapi.yaml')

  it('is reachable from the homepage sidebar and uses the shared X-style page shell', () => {
    expect(home).toContain('<TwitterCloneSecondaryPageLayout locale={locale} title={copy.home.home} active="home">')
    expect(shell).toContain("{ key: 'notifications', href: '/notifications', icon: 'bell' }")
    expect(page).toContain('TwitterCloneSecondaryPageLayout')
    expect(page).toContain('active="notifications"')
    expect(shell).toContain("href: '/notifications'")
    expect(shell).toContain('TwitterCloneSidebarProfile locale={locale}')
    expect(shell).toContain('<TwitterClonePostComposerModal />')
  })

  it('loads authenticated cursor-paginated notifications from the existing W01 API', () => {
    expect(page).toContain("'/api/v1/notifications?'")
    expect(page).toContain("new URLSearchParams({ limit: '20' })")
    expect(page).toContain("params.set('cursor', cursor)")
    expect(page).toContain("credentials: 'include'")
    expect(page).toContain("cache: 'no-store'")
    expect(page).toContain("response.status === 401")
    expect(page).toContain("encodeURIComponent('/notifications')")
  })

  it('resolves actor names and avatars through the existing public-profile cache', () => {
    expect(page).toContain("getCachedPublicProfile(id)")
    expect(page).toContain('const [actorProfiles, setActorProfiles]')
    expect(page).toContain('requestedActorIdsRef')
    expect(page).toContain('actorProfile?.displayName?.trim()')
    expect(page).toContain('actorProfile?.username?.trim()')
    expect(page).toContain('actorProfile?.avatar?.trim()')
    expect(page).toContain("'/users/' + encodeURIComponent(actorProfile?.id || item.actorUserId)")
    expect(page).toContain('href={message.actorHref}')
    expect(page).toContain('message.actorHandle !== message.actor')
    expect(page).toContain('next/image')
    expect(page).toContain('unoptimized')
    expect(page).not.toContain('notifications.module.css')
  })

  it('uses the resolved public profile ID for actor links and falls back to the notification identity ID', () => {
    expect(page).toContain("const actorHref = '/users/' + encodeURIComponent(actorProfile?.id || item.actorUserId)")
    expect(page).toContain('const actorProfile = actorProfiles[item.actorUserId]')
    expect(page).toContain('href={message.actorHref}')
  })

  it('filters the notification timeline to mentions through the existing W05 authority', () => {
    expect(page).toContain("type NotificationFilter = 'all' | 'mentions'")
    expect(page).toContain("params.set('type', 'MENTION')")
    expect(page).toContain('role="tablist"')
    expect(page).toContain("setFilter('mentions')")
    expect(page).toContain('labels.emptyMentions')
    expect(w05Worker).toContain("url.searchParams.get('type')")
    expect(w05Runtime).toContain("NOTIFICATION_TYPES.includes")
    expect(w05ReadStore).toContain("notification_type = $")
    expect(w05ReadStore).toContain("recipient_user_id = $1")
    expect(apiContract).toContain('description: Optional notification type filter.')
  })

  it('marks a single notification and all notifications read through existing endpoints', () => {
    expect(page).toContain("'/api/v1/notifications/' + encodeURIComponent(item.id) + '/read'")
    expect(page).toContain("'/api/v1/notifications/read-all'")
    expect(page).toContain("setUnreadCount((count) => Math.max(0, count - 1))")
    expect(page).toContain('setUnreadCount(0)')
  })

  it('links comment-target notifications back to their containing published content', () => {
    expect(page).toContain("item.targetType === 'comment'")
    expect(page).toContain("typeof item.payload?.contentId === 'string'")
    expect(page).toContain("'/content/' + encodeURIComponent(contentTargetId)")
  })


  it('implements roving keyboard tabs and a labelled notification panel', () => {
    expect(page).toContain('id="notifications-tab-all"')
    expect(page).toContain('id="notifications-tab-mentions"')
    expect(page).toContain('aria-controls="notifications-panel"')
    expect(page).toContain("tabIndex={filter === 'all' ? 0 : -1}")
    expect(page).toContain("event.key === 'ArrowRight'")
    expect(page).toContain("event.key === 'Home'")
    expect(page).toContain('role="tabpanel"')
    expect(page).toContain("aria-labelledby={filter === 'all' ? 'notifications-tab-all' : 'notifications-tab-mentions'}")
  })

  it('stops notification pagination when the API repeats or omits its next cursor', () => {
    expect(page).toContain('const consumedCursorsRef = useRef(new Set<string>())')
    expect(page).toContain('consumedCursorsRef.current.clear()')
    expect(page).toContain('consumedCursorsRef.current.add(cursor)')
    expect(page).toContain('consumedCursorsRef.current.has(candidateNextCursor)')
    expect(page).toContain('!candidateNextCursor')
    expect(page).toContain('setHasMore(data.data.hasMore === true && !cursorCycle)')
  })

  it('uses the shared notification catalog for all visible UI copy and locale-aware dates', () => {
    const locale = read('src/app/(frontend)/i18n/public-locale.ts')
    const catalogs = ['en', 'zh', 'tw'].map((name) => JSON.parse(read(`../../packages/i18n/catalogs/${name}.json`)) as Record<string, string>)
    const keys = ["notifications.inbox.title","notifications.inbox.filters","notifications.inbox.allTab","notifications.inbox.mentionsTab","notifications.inbox.allCaughtUp","notifications.inbox.empty","notifications.inbox.emptyMentions","notifications.inbox.readAll","notifications.inbox.markRead","notifications.inbox.loading","notifications.inbox.loadError","notifications.inbox.retry","notifications.inbox.loadMore","notifications.inbox.loadingMore","notifications.inbox.user","notifications.inbox.follow","notifications.inbox.like","notifications.inbox.comment","notifications.inbox.reply","notifications.inbox.mention","notifications.inbox.view","notifications.inbox.unread","notifications.inbox.unreadLabel","notifications.inbox.pageError","notifications.inbox.readError","notifications.inbox.backHome","notifications.inbox.signInPrompt","notifications.inbox.signIn"]
    for (const key of keys) {
      expect(catalogs.every((catalog) => typeof catalog[key] === 'string' && catalog[key].length > 0)).toBe(true)
    }
    expect(page).toContain("getPublicMessage(locale, 'notifications.inbox.title')")
    expect(page).toContain('getPublicLocaleTag(locale)')
    expect(page).not.toMatch(/locale\s*===/)
    expect(locale).toContain('getPublicLocaleTag')
  })

  it('keeps notification UI on LuckRead auth and API boundaries without upstream backend code or bespoke CSS', () => {
    expect(page).not.toContain('firebase/')
    expect(page).not.toContain('tweetsCollection')
    expect(page).not.toContain('notifications.module.css')
    expect(page).not.toContain('styles.css')
  })
})
