'use client'

import { FormEvent, useState } from 'react'
import Link from 'next/link'
import '../../../../styles/account-auth.css'
import { useRouter } from 'next/navigation'
import { fetchJson, jsonHeaders } from '../../../../lib/client-api.js'
import { getPublicMessage, PUBLIC_AUTH_STATE_CHANGE_EVENT } from '../../i18n/public-locale'
import PublicLanguageToggle, { usePublicLocale } from '../../i18n/PublicLanguageToggle'

type ChallengeResponse = {
  data?: { authenticated?: boolean }
  error?: { code?: string; message?: string }
}

function safeReturnTo(): string {
  const requested = new URLSearchParams(window.location.search).get('returnTo')
  return requested && requested.startsWith('/') && !requested.startsWith('//')
    ? requested
    : '/home'
}

export default function TwoFactorChallengePage() {
  const router = useRouter()
  const locale = usePublicLocale()
  const t = (key: Parameters<typeof getPublicMessage>[1]) => getPublicMessage(locale, key)
  const [code, setCode] = useState('')
  const [method, setMethod] = useState<'totp' | 'recovery_code'>('totp')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    const normalizedCode = code.trim()
    if (!normalizedCode) {
      setError(method === 'totp' ? t('auth.recovery.twoFactorCodeMissing') : t('auth.recovery.twoFactorRecoveryMissing'))
      return
    }
    if (method === 'totp' && !/^\d{6}$/.test(normalizedCode)) {
      setError(t('auth.recovery.twoFactorCodeInvalid'))
      return
    }
    if (method === 'recovery_code' && (normalizedCode.length > 128 || !/^[\x21-\x7E]+$/.test(normalizedCode))) {
      setError(t('auth.recovery.twoFactorRecoveryInvalid'))
      return
    }

    setBusy(true)
    try {
      const { response, data: payload } = await fetchJson<ChallengeResponse>('https://sso.luckread.com/v1/auth/mfa/challenge/verify', {
        method: 'POST',
        credentials: 'include',
        headers: jsonHeaders({ 'Idempotency-Key': 'mfa-challenge:' + crypto.randomUUID() }),
        body: JSON.stringify({ code: normalizedCode, method }),
      })
      if (!response.ok || payload?.data?.authenticated !== true) {
        if (response.status === 429) {
          setError(t('auth.recovery.twoFactorTooManyAttempts'))
        } else if (response.status === 401 && payload?.error?.code === 'MFA_CHALLENGE_REQUIRED') {
          setError(t('auth.recovery.twoFactorSessionExpired'))
        } else if (response.status === 401) {
          setError(t('auth.recovery.twoFactorFailed'))
        } else if (response.status >= 500) {
          setError(t('auth.recovery.twoFactorUnavailable'))
        } else {
          setError(t('auth.recovery.twoFactorFailed'))
        }
        return
      }

      // The W01 DTO endpoint delivers browser auth only through HttpOnly
      // Set-Cookie and never returns a raw session credential in JSON.
      setCode('')
      window.dispatchEvent(new Event(PUBLIC_AUTH_STATE_CHANGE_EVENT))
      router.replace(safeReturnTo())
      router.refresh()
    } catch {
      setError(t('auth.recovery.twoFactorNetworkError'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
    <div className="fixed right-4 top-4 z-50"><PublicLanguageToggle locale={locale} reloadOnChange={false} /></div>
    <main className="lr-account-auth-page mx-auto flex min-h-[70vh] w-full max-w-md items-center px-4 py-10">
      <section className="w-full rounded-2xl border border-light-line-reply bg-main-background p-6 shadow-sm dark:border-dark-border">
        <h1 className="text-2xl font-bold text-light-primary dark:text-dark-primary">{t('auth.recovery.twoFactorTitle')}</h1>
        <p className="mt-2 text-sm text-light-secondary dark:text-dark-secondary">
          {t('auth.recovery.twoFactorIntro')}
        </p>
        <form className="mt-6 grid gap-4" onSubmit={submit} aria-busy={busy} noValidate>
          <label className="grid gap-2 text-sm font-semibold text-light-primary dark:text-dark-primary">
            {method === 'totp' ? t('auth.recovery.twoFactorCodeLabel') : t('auth.recovery.twoFactorRecoveryLabel')}
            <input
              autoComplete="one-time-code"
              autoFocus
              inputMode={method === 'totp' ? 'numeric' : 'text'}
              onChange={(event) => setCode(event.target.value)}
              value={code}
              required
              maxLength={method === 'totp' ? 6 : 128}
              className="w-full rounded-md border border-light-line-reply bg-main-background px-3 py-3 text-base text-light-primary outline-none transition focus-visible:ring-2 focus-visible:ring-main-accent/80 dark:border-dark-border dark:text-dark-primary"
            />
          </label>
          {error ? <div className="rounded-xl border border-accent-red/20 bg-accent-red/10 p-3 text-sm text-accent-red" role="alert" aria-live="assertive">{error}</div> : null}
          <button
            className="rounded-full bg-main-accent px-4 py-3 font-bold text-white transition hover:brightness-90 disabled:cursor-wait disabled:opacity-60"
            disabled={busy}
            type="submit"
          >
            {busy ? t('auth.recovery.twoFactorVerifying') : t('auth.recovery.twoFactorSubmit')}
          </button>
          <button
            className="text-sm text-main-accent hover:underline"
            type="button"
            disabled={busy}
            onClick={() => {
              setMethod((current) => current === 'totp' ? 'recovery_code' : 'totp')
              setCode('')
              setError('')
            }}
          >
            {method === 'totp' ? t('auth.recovery.twoFactorUseRecovery') : t('auth.recovery.twoFactorUseAuthenticator')}
          </button>
        </form>
        <div className="mt-5 text-sm">
          <Link className="text-main-accent hover:underline" href="/login">{t('auth.register.goLogin')}</Link>
        </div>
      </section>
    </main>
    </>
  )
}
