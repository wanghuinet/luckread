import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')
const exists = (path: string) => existsSync(resolve(process.cwd(), path))

describe('direct W02 session management', () => {
  it('routes H5 session listing and revocation directly to W02', () => {
    const page = read('src/app/(twitter-clone)/me/sessions/page.tsx')
    expect(page).toContain('https://sso.luckread.com/v1/auth/sessions?')
    expect(page).toContain('https://sso.luckread.com/v1/auth/sessions/')
    expect(page).toContain("credentials: 'include'")
    expect(page).toContain("cache: 'no-store'")
    expect(page).toContain('currentSessionId')
    expect(page).toContain("method: 'DELETE'")
    expect(page).toContain("'Idempotency-Key': 'session-revoke-' + crypto.randomUUID()")
    expect(page).toContain("if (sessionId === currentSessionId || revokingId) return")
  })

  it('serves session lifecycle operations from the W02 public adapter and existing W02 stores', () => {
    const route = read('../W02-identity/src/auth/public-session-route.ts')
    const list = read('../W02-identity/src/auth/session-list.ts')
    const revoke = read('../W02-identity/src/auth/session-revoke.ts')
    expect(route).toContain('handleCurrentUserSessionList')
    expect(route).toContain('handleCurrentUserSessionRevoke')
    expect(route).toContain('handleCurrentUserSessionLogout')
    expect(list).toContain('currentSessionId')
    expect(list).toContain('nextCursor')
    expect(revoke).toContain('CURRENT_SESSION_PROTECTED')
  })

  it('routes native session list and revocation through the fixed identity authority', () => {
    const api = read('../../app/lib/session-management-api.ts')
    expect(api).toContain("identityAuthority: true")
    expect(api).toContain("'/auth/sessions?'")
    expect(api).toContain("method: 'DELETE'")
  })

  it('has no W01 session API or proxy implementation left', () => {
    expect(exists('src/app/auth/sessions/[[...segments]]/route.ts')).toBe(false)
    expect(exists('src/app/api/v1/auth/sessions/[[...segments]]/route.ts')).toBe(false)
    expect(exists('src/app/auth/session/route.ts')).toBe(false)
    expect(exists('src/app/auth/logout/route.ts')).toBe(false)
  })

  it('preserves the full return path when the session list expires', () => {
    const page = read('src/app/(twitter-clone)/me/sessions/page.tsx')
    expect(page).toContain("const returnTo = window.location.pathname + window.location.search + window.location.hash")
    expect(page).toContain("router.replace('/login?returnTo=' + encodeURIComponent(returnTo))")
  })

  it('links the profile security entry to the session management page', () => {
    const profile = read('src/app/(twitter-clone)/me/profile/page.tsx')
    expect(profile).toContain('href="/me/sessions"')
    expect(profile).toContain('href="/me/subscriptions"')
  })
})
