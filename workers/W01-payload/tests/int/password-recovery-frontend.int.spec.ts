import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

describe('password recovery frontend', () => {
  it('exposes the recovery request flow on the login surface', () => {
    const login = read('src/app/(frontend)/login/LoginForm.tsx')
    const page = read('src/app/(frontend)/forgot-password/page.tsx')

    expect(login).toContain('href="/forgot-password"')
    expect(page).toContain("fetchJson<{ error?: { code?: string; message?: string } }>('https://sso.luckread.com/v1/auth/password/reset/request'")
    expect(page).toContain("method: 'POST'")
    expect(page).toContain('identifier')
    expect(page).toContain("t('auth.recovery.requestAccepted')")
    expect(page).toContain("t('auth.recovery.forgotTitle')")
    expect(page).toContain('getPublicMessage(locale, key)')
    expect(page).toContain("t('auth.recovery.emailInvalid')")
    expect(page).toContain("t('auth.recovery.rateLimited')")
    expect(page).toContain("t('auth.recovery.serviceUnavailable')")
  })

  it('submits password reset confirmation through the versioned recovery API', () => {
    const page = read('src/app/(frontend)/reset-password/page.tsx')

    expect(page).toContain("fetchJson<{ error?: { code?: string; message?: string } }>('https://sso.luckread.com/v1/auth/password/reset/confirm'")
    expect(page).toContain("method: 'POST'")
    expect(page).toContain('recoveryToken')
    expect(page).toContain('newPassword')
    expect(page).toContain('MIN_PASSWORD_LENGTH = 15')
    expect(page).toContain('MAX_PASSWORD_LENGTH = 128')
    expect(page).toContain("t('auth.recovery.tokenInvalid')")
    expect(page).toContain("t('auth.recovery.passwordLength')")
    expect(page).toContain("t('auth.recovery.resetTitle')")
    expect(page).toContain('<ResetPasswordForm locale={locale} />')
    expect(page).toContain("const searchParams = useSearchParams()")
    expect(page).toContain("useState(searchParams.get('token') || '')")
    expect(page).toContain("url.searchParams.delete('token')")
    expect(page).toContain("window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash)")
    expect(page).toContain("window.history.replaceState(null, '', '/reset-password')")
  })

  it('keeps malformed JSON and oversized auth requests guarded at the W02 public boundary', () => {
    const loginRoute = read('../W02-identity/src/auth/public-login-route.ts')
    const passwordRoute = read('../W02-identity/src/auth/public-password-route.ts')
    const index = read('../W02-identity/src/index.ts')

    expect(loginRoute).toContain('readBoundedJson(request, 4096)')
    expect(loginRoute).toContain('if (!isRecord(body))')
    expect(passwordRoute).toContain('readBoundedJson')
    expect(passwordRoute).toContain('if (!isRecord(body))')
    expect(index).toContain('readBoundedJson(request, 2048)')
    expect(index).toContain('invalid verification request')
  })
})
