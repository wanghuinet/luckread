import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

describe('user profile page', () => {
  it('uses the canonical versioned self-profile API and optimistic concurrency', () => {
    const page = read('src/app/(twitter-clone)/me/profile/page.tsx')
    expect(page).toContain("fetchJson<{ data?: Profile; error?: { message?: string } }>('https://sso.luckread.com/v1/users/me'")
    expect(page).toContain("method: 'PATCH'")
    expect(page).toContain("'If-Match': etag")
    expect(page).toContain("fetchJson<{ data?: { username?: string; canChangeAt?: string | null }; error?: { message?: string } }>('/api/v1/users/me/username'")
    expect(page).toContain("'If-Match': usernameEtag")
    expect(page).toContain("'Idempotency-Key': idempotencyKey")
    expect(page).toContain('Boolean(usernameCanChangeAt)')
    expect(page).not.toContain('Date.now()')
    expect(page).toContain('function saveUsername()')
    expect(page).toContain("response.status === 412")
    expect(page).toContain('const savedProfile = data?.data')
    expect(page).toContain('setProfile(savedProfile)')
    expect(page).toContain('normalizePublicLocale(savedProfile.locale)')
    expect(page).toContain("router.replace('/login?returnTo='")
    expect(page).toContain('username')
    expect(page).toContain('displayName')
    expect(page).toContain('个人简介')
    expect(page).toContain('保存资料')
    expect(page).toContain("href=\"/creator-center\"")
    expect(page).toContain('href="/me/password"')
  })


  it('loads the viewer profile and hides self-follow on the public profile', () => {
    const page = read('src/app/(frontend)/users/[userId]/UserProfilePage.tsx')
    expect(page).toContain("fetchJson<{ id?: string; identityId?: string | null }>('https://sso.luckread.com/v1/users/me'")
    expect(page).toContain('setViewerUserId(typeof viewerData?.identityId === \'string\' ? viewerData.identityId : typeof viewerData?.id === \'string\' ? viewerData.id : null)')
    expect(page).toContain('viewerUserId !== (profile.identityId || profile.id)')
    expect(page).toContain('viewerUserId !== (profile.identityId || profile.id)')
  })

  it('uses the existing authenticated logout API and returns to the public homepage', () => {
    const page = read('src/app/(twitter-clone)/me/profile/page.tsx')

    expect(page).toContain("fetchJson('https://sso.luckread.com/v1/auth/logout'")
    expect(page).toContain("method: 'POST'")
    expect(page).toContain("credentials: 'include'")
    expect(page).toContain("response.status !== 401")
    expect(page).toContain("window.location.assign('/')")
    expect(page).toContain('onClick={() => void logout()}')
    expect(page).toContain('退出登录')
    expect(page).toContain('disabled={saving || loggingOut}')
  })

  it('uploads avatars through the existing authenticated media API and waits for profile save', () => {
    const page = read('src/app/(twitter-clone)/me/profile/page.tsx')

    expect(page).toContain("fetchJson<{ doc?: { url?: string }; url?: string; error?: { message?: string } }>('/api/v1/media'")
    expect(page).toContain("method: 'POST'")
    expect(page).toContain("form.append('file', file)")
    expect(page).toContain("form.append('_payload', JSON.stringify({ alt: file.name }))")
    expect(page).not.toContain("form.append('alt', file.name)")
    expect(page).toContain("headers: { 'Idempotency-Key': 'media-upload:' + crypto.randomUUID() }")
    expect(page).toContain("setProfile((current) => current ? { ...current, avatar: url } : current)")
    expect(page).toContain('上传后仍需点击“保存资料”。')
  })

})

describe('password change page', () => {
  it('uses the versioned password-change API and existing session lifecycle', () => {
    const page = read('src/app/(twitter-clone)/me/password/page.tsx')
    expect(page).toContain("fetchJson<{ error?: { message?: string } }>('https://sso.luckread.com/v1/auth/password/change'")
    expect(page).toContain("method: 'POST'")
    expect(page).toContain("'Idempotency-Key'")
    expect(page).toContain('crypto.randomUUID()')
    expect(page).toContain("credentials: 'include'")
    expect(page).toContain('currentPassword')
    expect(page).toContain('newPassword')
    expect(page).toContain('confirmPassword')
    expect(page).toContain('MIN_PASSWORD_LENGTH = 15')
    expect(page).toContain('MAX_PASSWORD_LENGTH = 128')
    expect(page).toContain("response.status === 401")
    expect(page).toContain("const returnTo = window.location.pathname + window.location.search + window.location.hash")
    expect(page).toContain("router.replace('/login?returnTo=' + encodeURIComponent(returnTo))")
    expect(page).toContain("router.replace('/login?returnTo='")
  })
})

describe('public profile locale propagation', () => {
  it('passes the selected interface locale to embedded social cards and formats profile dates with the shared locale manifest', () => {
    const page = read('src/app/(frontend)/users/[userId]/UserProfilePage.tsx')
    const header = read('src/app/(frontend)/users/[userId]/TwitterCloneProfileHeader.tsx')
    const nav = read('src/app/(frontend)/users/[userId]/TwitterCloneProfileNav.tsx')
    const en = JSON.parse(read('../../packages/i18n/catalogs/en.json')) as Record<string, string>
    const zh = JSON.parse(read('../../packages/i18n/catalogs/zh.json')) as Record<string, string>
    const tw = JSON.parse(read('../../packages/i18n/catalogs/tw.json')) as Record<string, string>
    expect(page).toContain('locale={locale}')
    expect(page).toContain("import { getPublicLocaleTag, getPublicMessage } from '../../i18n/public-locale'")
    expect(page).not.toContain('locale="zh"')
    expect(page).toContain('toLocaleDateString(getPublicLocaleTag(locale))')
    expect(page).toContain("getPublicMessage(locale, 'social.publicProfile.channelLabel')")
    expect(header).toContain('getPublicLocaleTag(locale)')
    expect(nav).toContain('aria-label={ariaLabel}')
    expect(en['social.publicProfile.channelLabel']).toBe('Creator content channels')
    expect(zh['social.publicProfile.channelLabel']).toBe('作者内容频道')
    expect(tw['social.publicProfile.channelLabel']).toBe('創作者內容頻道')
    expect(page).toContain("getPublicMessage(locale, 'social.publicProfile.posts')")
    expect(page).toContain("getPublicMessage(locale, 'social.publicProfile.reportDescription')")
    expect(page).toContain("getPublicMessage(locale, 'social.publicProfile.block')")
    expect(page).not.toContain("locale === 'en' ? 'Report user'")
    const profileKeys = Object.keys(en).filter((key) => key.startsWith('social.publicProfile.'))
    expect(profileKeys.length).toBeGreaterThan(50)
    for (const key of profileKeys) {
      expect(typeof zh[key]).toBe('string')
      expect(typeof tw[key]).toBe('string')
    }
  })

  it('keeps the existing profile APIs and relationship safety actions unchanged', () => {
    const page = read('src/app/(frontend)/users/[userId]/UserProfilePage.tsx')
    expect(page).toContain("'/api/v1/social/follows/' + encodeURIComponent(userId)")
    expect(page).toContain("'/api/v1/users/' + encodeURIComponent(userId) + '/pinned-content'")
    expect(page).toContain("const relationPath = action === 'block' ? 'blocks' : 'mutes'")
    expect(page).toContain("'/api/v1/reports'")
    expect(page).toContain('sortPinnedFirst')
    expect(page).toContain('loadMoreContents')
  })
})
