import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

describe('login frontend', () => {
  it('uses the versioned login API surface', () => {
    const page = readFileSync(
      resolve(process.cwd(), 'src/app/(frontend)/login/LoginForm.tsx'),
      'utf8',
    )

    expect(page).toContain("fetchJson<ApiError | null>('https://sso.luckread.com/v1/auth/login'")
    expect(page).toContain("errorCode === 'EMAIL_NOT_VERIFIED'")
    expect(page).toContain("errorCode === 'LOGIN_CHALLENGE_REQUIRED'")
    expect(page).toContain("loginHeaders.set('x-captcha-response', challengeToken)")
    expect(page).toContain('<LoginTurnstile key={challengeResetVersion} locale={locale} onTokenChange={setChallengeToken}')
    expect(page).toContain('disabled={busy || (challengeRequired && !challengeToken)}')
    const challenge = readFileSync(resolve(process.cwd(), 'src/app/(frontend)/login/LoginTurnstile.tsx'), 'utf8')
    expect(challenge).toContain("action: 'auth_login'")
    expect(challenge).toContain('NEXT_PUBLIC_TURNSTILE_SITE_KEY')
    expect(challenge).toContain('expired-callback')
    expect(challenge).toContain('error-callback')
    expect(challenge).toContain("t('auth.turnstile.reload')")
    expect(challenge).toContain('token.length > 2048')
    expect(challenge).toContain('aria-live="polite"')
    expect(challenge).toContain('aria-atomic="true"')
    expect(challenge).toContain("t('auth.turnstile.success')")
    expect(challenge).toContain("t('auth.turnstile.expired')")
    expect(page).toContain("'https://sso.luckread.com/v1/auth/verification/send'")
    expect(page).toContain("get('verified') === '1'")
    expect(page).not.toContain("fetch('/auth/login'")
    expect(page).not.toContain('deviceId')
    expect(page).toContain("credentials: 'include'")
    expect(page).toContain('data?.data?.challengeRequired === true')
    expect(page).toContain("'/login/two-factor?returnTo='")
    expect(page).toContain('href="/login/mfa"')
    expect(page).not.toContain('accessToken')
    expect(page).not.toContain('refreshToken')
    expect(page).toContain("router.push(returnTo)")
  })

  it('does not treat a pending MFA challenge as an authenticated Payload admin session', () => {
    const page = readFileSync(
      resolve(process.cwd(), 'src/app/(payload)/admin/login/page.tsx'),
      'utf8',
    )

    expect(page).toContain('data?.data?.challengeRequired === true')
    expect(page).toContain("window.location.assign('/login/two-factor?returnTo=%2Fadmin')")
    expect(page).toContain("window.location.assign('/admin')")
    expect(page).not.toContain('window.location.assign(\'/admin\')\n      if')
  })
})
