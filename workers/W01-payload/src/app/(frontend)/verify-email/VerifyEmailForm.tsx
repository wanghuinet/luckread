'use client'

import { FormEvent, useState } from 'react'

import { fetchJson, jsonHeaders } from '../../../lib/client-api.js'
import { getPublicMessage, type PublicLocale } from '../i18n/public-locale'

type FormStatus = 'idle' | 'sending' | 'accepted' | 'error'

export default function VerifyEmailForm({ locale }: { locale: PublicLocale }) {
  const t = (key: Parameters<typeof getPublicMessage>[1]) => getPublicMessage(locale, key)
  const [email, setEmail] = useState('')
  const [status, setStatus] = useState<FormStatus>('idle')
  const [message, setMessage] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setMessage('')

    const normalizedEmail = email.trim().toLowerCase()
    if (
      normalizedEmail.length === 0 ||
      normalizedEmail.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)
    ) {
      setStatus('error')
      setMessage(t('auth.recovery.verifyEmailInvalid'))
      return
    }

    setStatus('sending')
    try {
      const { response, data } = await fetchJson<unknown>('https://sso.luckread.com/v1/auth/verification/send', {
        method: 'POST',
        headers: jsonHeaders(),
        body: JSON.stringify({ identity: normalizedEmail }),
      })

      if (!response.ok) {
        throw new Error(t('auth.recovery.verifyRequestFailed'))
      }

      setStatus('accepted')
      setMessage(t('auth.recovery.verifyAccepted'))
    } catch (error) {
      setStatus('error')
      setMessage(error instanceof TypeError ? t('auth.recovery.verifyNetworkError') : error instanceof Error ? error.message : t('auth.recovery.verifyNetworkError'))
    }
  }

  return (
    <form className="grid gap-4" onSubmit={submit} aria-busy={status === 'sending'}>
      <label className="grid gap-2 text-sm font-semibold text-light-secondary dark:text-dark-secondary">
        {t('auth.recovery.emailLabel')}
        <input className="w-full rounded-xl border border-light-border bg-main-background px-3 py-3 text-base text-light-primary outline-none transition focus:border-main-accent focus:ring-2 focus:ring-main-accent/20 disabled:opacity-50 dark:border-dark-border dark:text-dark-primary"
          autoComplete="email"
          inputMode="email"
          maxLength={254}
          name="email"
          onChange={(event) => setEmail(event.target.value)}
          placeholder={t("auth.recovery.emailPlaceholder")}
          required
          type="email"
          value={email}
        />
      </label>
      {message ? (
        <div
          className={status === 'error' ? 'rounded-xl border border-accent-red/20 bg-accent-red/10 p-3 text-sm text-accent-red' : 'text-sm text-light-secondary dark:text-dark-secondary'}
          role={status === 'error' ? 'alert' : 'status'}
          aria-live="polite"
        >
          {message}
        </div>
      ) : null}
      <button className="min-h-11 w-full rounded-full border-0 bg-main-accent px-4 py-3 font-bold text-white transition hover:brightness-90 disabled:cursor-not-allowed disabled:opacity-50" type="submit" disabled={status === 'sending'}>
        {status === 'sending'
          ? t('auth.recovery.verifySubmitting')
          : status === 'accepted'
            ? t('auth.recovery.verifyResend')
            : t('auth.recovery.verifySend')}
      </button>
    </form>
  )
}
