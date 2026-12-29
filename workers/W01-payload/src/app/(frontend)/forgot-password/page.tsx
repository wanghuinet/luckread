'use client'

import Link from 'next/link'
import PublicLanguageToggle, { usePublicLocale } from '../i18n/PublicLanguageToggle'
import '../../../styles/account-auth.css'
import LuckReadWordmark from '../../../components/LuckReadWordmark'
import { FormEvent, useState } from 'react'
import { fetchJson } from '../../../lib/client-api.js'
import { getPublicMessage } from '../i18n/public-locale'

export default function ForgotPasswordPage() {
  const locale = usePublicLocale()
  const t = (key: Parameters<typeof getPublicMessage>[1]) => getPublicMessage(locale, key)
  const [identifier, setIdentifier] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return

    const value = identifier.trim().toLowerCase()
    setError('')
    setMessage('')
    if (!value) {
      setError(t('auth.recovery.emailRequired'))
      return
    }
    if (value.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      setError(t('auth.recovery.emailInvalid'))
      return
    }

    setBusy(true)
    try {
      const { response, data } = await fetchJson<{ error?: { code?: string; message?: string } }>('https://sso.luckread.com/v1/auth/password/reset/request', {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ identifier: value }),
      })

      if (!response.ok) {
        if (response.status === 429) {
          throw new Error(t('auth.recovery.rateLimited'))
        }
        if (response.status >= 500) {
          throw new Error(t('auth.recovery.serviceUnavailable'))
        }
        const apiMessage = getApiErrorMessage(data, '')
        throw new Error(/[\u3400-\u9fff]/.test(apiMessage) ? apiMessage : t('auth.recovery.requestFailed'))
      }

      setMessage(t('auth.recovery.requestAccepted'))
    } catch (cause) {
      setError(cause instanceof TypeError
        ? t('auth.recovery.networkError')
        : cause instanceof Error ? cause.message : t('auth.recovery.fallbackError'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
    <div className="fixed right-4 top-4 z-50"><PublicLanguageToggle locale={locale} /></div>
    <main className="lr-account-auth-page min-h-screen bg-main-background px-4 py-10 text-light-primary dark:text-dark-primary">
      <section className="mx-auto flex w-full max-w-xl flex-col gap-5 border-x border-light-border px-6 py-8 dark:border-dark-border">
        <LuckReadWordmark className="text-2xl text-light-primary dark:text-dark-primary" />
        <h1 className="text-2xl font-bold tracking-tight">{t('auth.recovery.forgotTitle')}</h1>
        <p className="text-sm text-light-secondary dark:text-dark-secondary">{t('auth.recovery.forgotDescription')}</p>

        <form className="grid gap-4" onSubmit={submit} aria-busy={busy} noValidate>
          <label className="grid gap-2 text-sm font-semibold text-light-secondary dark:text-dark-secondary">
            {t('auth.recovery.emailLabel')}
            <input className="w-full rounded-xl border border-light-border bg-main-background px-3 py-3 text-base text-light-primary outline-none transition focus:border-main-accent focus:ring-2 focus:ring-main-accent/20 disabled:opacity-50 dark:border-dark-border dark:text-dark-primary"
              autoComplete="email"
              inputMode="email"
              onChange={(event) => setIdentifier(event.target.value)}
              placeholder={t("auth.recovery.emailPlaceholder")}
              required
              type="email"
              value={identifier}
            />
          </label>

          {error ? <div className="rounded-xl border border-accent-red/20 bg-accent-red/10 p-3 text-sm text-accent-red" role="alert" aria-live="assertive">{error}</div> : null}
          {message ? <div className="text-sm text-light-secondary dark:text-dark-secondary" role="status" aria-live="polite">{message}</div> : null}

          <button className="min-h-11 w-full rounded-full border-0 bg-main-accent px-4 py-3 font-bold text-white transition hover:brightness-90 disabled:cursor-not-allowed disabled:opacity-50" aria-busy={busy} disabled={busy} type="submit">
            {busy ? t('auth.recovery.submitting') : t('auth.recovery.submit')}
          </button>

          <div className="flex justify-between gap-3">
            <Link className="text-sm font-medium text-main-accent hover:underline" href="/login">{t('auth.register.goLogin')}</Link>
            <Link className="text-sm font-medium text-main-accent hover:underline" href="/register">{t('auth.recovery.verifyCreateAccount')}</Link>
          </div>
        </form>
      </section>
    </main>
    </>
  )
}
