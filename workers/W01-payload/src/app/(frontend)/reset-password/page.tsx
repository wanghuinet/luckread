'use client'

import Link from 'next/link'
import PublicLanguageToggle, { usePublicLocale } from '../i18n/PublicLanguageToggle'
import '../../../styles/account-auth.css'
import LuckReadWordmark from '../../../components/LuckReadWordmark'
import { useSearchParams } from 'next/navigation'
import { FormEvent, Suspense, useEffect, useState } from 'react'
import { fetchJson } from '../../../lib/client-api.js'
import { getPublicMessage, type PublicLocale } from '../i18n/public-locale'

const MIN_PASSWORD_LENGTH = 15
const MAX_PASSWORD_LENGTH = 128

function validLength(value: string): boolean {
  const length = Array.from(value).length
  return length >= MIN_PASSWORD_LENGTH && length <= MAX_PASSWORD_LENGTH
}

function ResetPasswordForm({ locale }: { locale: PublicLocale }) {
  const t = (key: Parameters<typeof getPublicMessage>[1]) => getPublicMessage(locale, key)
  const searchParams = useSearchParams()
  const [recoveryToken, setRecoveryToken] = useState(searchParams.get('token') || '')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  // A recovery token is a short-lived secret. Preserve it in component state
  // but remove it from the address bar and browser history as soon as the page
  // mounts, rather than leaving it in copied URLs or later navigations.
  useEffect(() => {
    const url = new URL(window.location.href)
    if (!url.searchParams.has('token')) return
    url.searchParams.delete('token')
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash)
  }, [])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return

    setError('')
    setMessage('')

    if (!recoveryToken) {
      setError(t('auth.recovery.tokenMissing'))
      return
    }
    if (!newPassword) {
      setError(t('auth.recovery.passwordRequired'))
      return
    }
    if (!validLength(newPassword)) {
      setError(t('auth.recovery.passwordLength'))
      return
    }
    if (!confirmPassword) {
      setError(t('auth.recovery.confirmRequired'))
      return
    }
    if (newPassword !== confirmPassword) {
      setError(t('auth.recovery.passwordMismatch'))
      return
    }

    setBusy(true)
    try {
      const { response, data } = await fetchJson<{ error?: { code?: string; message?: string } }>('https://sso.luckread.com/v1/auth/password/reset/confirm', {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ recoveryToken, newPassword }),
      })

      if (!response.ok) {
        if (response.status === 429) {
          throw new Error(t('auth.recovery.resetRateLimited'))
        }
        if (response.status >= 500) {
          throw new Error(t('auth.recovery.resetUnavailable'))
        }
        const apiMessage = getApiErrorMessage(data, '')
        if (/[\u3400-\u9fff]/.test(apiMessage) && data?.error?.code?.toUpperCase() !== 'RESET_TOKEN_INVALID_OR_EXPIRED') {
          throw new Error(apiMessage)
        }
        if (response.status === 400 || response.status === 401 || response.status === 422) {
          throw new Error(t('auth.recovery.tokenInvalid'))
        }
        throw new Error(t('auth.recovery.resetFailed'))
      }

      setRecoveryToken('')
      setNewPassword('')
      setConfirmPassword('')
      setMessage(t('auth.recovery.resetSuccess'))
      window.history.replaceState(null, '', '/reset-password')
    } catch (cause) {
      setError(cause instanceof TypeError
        ? t('auth.recovery.resetNetworkError')
        : cause instanceof Error ? cause.message : t('auth.recovery.resetFallbackError'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="lr-account-auth-page min-h-screen bg-main-background px-4 py-10 text-light-primary dark:text-dark-primary">
      <section className="mx-auto flex w-full max-w-xl flex-col gap-5 border-x border-light-border px-6 py-8 dark:border-dark-border">
        <LuckReadWordmark className="text-2xl text-light-primary dark:text-dark-primary" />
        <h1 className="text-2xl font-bold tracking-tight">{t('auth.recovery.resetTitle')}</h1>
        <p className="text-sm text-light-secondary dark:text-dark-secondary">{t('auth.recovery.resetDescription')}</p>

        <form className="grid gap-4" onSubmit={submit} aria-busy={busy} noValidate>
          <label className="grid gap-2 text-sm font-semibold text-light-secondary dark:text-dark-secondary">
            {t('auth.recovery.tokenLabel')}
            <input className="w-full rounded-xl border border-light-border bg-main-background px-3 py-3 text-base text-light-primary outline-none transition focus:border-main-accent focus:ring-2 focus:ring-main-accent/20 disabled:opacity-50 dark:border-dark-border dark:text-dark-primary"
              autoComplete="off"
              disabled={busy}
              onChange={(event) => setRecoveryToken(event.target.value)}
              placeholder={t("auth.recovery.tokenPlaceholder")}
              required
              type="text"
              value={recoveryToken}
            />
          </label>
          <label className="grid gap-2 text-sm font-semibold text-light-secondary dark:text-dark-secondary">
            {t('auth.recovery.passwordLabel')}
            <input className="w-full rounded-xl border border-light-border bg-main-background px-3 py-3 text-base text-light-primary outline-none transition focus:border-main-accent focus:ring-2 focus:ring-main-accent/20 disabled:opacity-50 dark:border-dark-border dark:text-dark-primary"
              autoComplete="new-password"
              disabled={busy}
              maxLength={MAX_PASSWORD_LENGTH * 2}
              minLength={MIN_PASSWORD_LENGTH}
              onChange={(event) => setNewPassword(event.target.value)}
              required
              type="password"
              value={newPassword}
            />
          </label>
          <label className="grid gap-2 text-sm font-semibold text-light-secondary dark:text-dark-secondary">
            {t('auth.recovery.confirmPasswordLabel')}
            <input className="w-full rounded-xl border border-light-border bg-main-background px-3 py-3 text-base text-light-primary outline-none transition focus:border-main-accent focus:ring-2 focus:ring-main-accent/20 disabled:opacity-50 dark:border-dark-border dark:text-dark-primary"
              autoComplete="new-password"
              disabled={busy}
              maxLength={MAX_PASSWORD_LENGTH * 2}
              minLength={MIN_PASSWORD_LENGTH}
              onChange={(event) => setConfirmPassword(event.target.value)}
              required
              type="password"
              value={confirmPassword}
            />
          </label>

          <p className="text-sm text-light-secondary dark:text-dark-secondary">{t('auth.recovery.passwordLength')}</p>

          {error ? <div className="rounded-xl border border-accent-red/20 bg-accent-red/10 p-3 text-sm text-accent-red" role="alert" aria-live="assertive">{error}</div> : null}
          {message ? <div className="text-sm text-light-secondary dark:text-dark-secondary" role="status" aria-live="polite">{message}</div> : null}

          {!message ? (
            <button className="min-h-11 w-full rounded-full border-0 bg-main-accent px-4 py-3 font-bold text-white transition hover:brightness-90 disabled:cursor-not-allowed disabled:opacity-50" aria-busy={busy} disabled={busy} type="submit">
              {busy ? t('auth.recovery.resetSubmitting') : t('auth.recovery.resetSubmit')}
            </button>
          ) : null}

          <Link className="text-sm font-medium text-main-accent hover:underline" href="/login">{t('auth.register.goLogin')}</Link>
        </form>
      </section>
    </main>
  )
}

export default function ResetPasswordPage() {
  const locale = usePublicLocale()
  return (
    <>
    <div className="fixed right-4 top-4 z-50"><PublicLanguageToggle locale={locale} /></div>
    <Suspense fallback={
      <main className="lr-account-auth-page min-h-screen bg-main-background px-4 py-10 text-light-primary dark:text-dark-primary">
        <section className="mx-auto flex w-full max-w-xl flex-col gap-5 border-x border-light-border px-6 py-8 dark:border-dark-border">
          <LuckReadWordmark className="text-2xl text-light-primary dark:text-dark-primary" />
          <p className="text-sm text-light-secondary dark:text-dark-secondary" role="status">{t('auth.recovery.loading')}</p>
        </section>
      </main>
    }>
      <ResetPasswordForm locale={locale} />
    </Suspense>
    </>
  )
}
