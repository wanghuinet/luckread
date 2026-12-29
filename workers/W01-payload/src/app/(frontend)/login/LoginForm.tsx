'use client'

import { FormEvent, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { fetchJson, jsonHeaders } from '../../../lib/client-api.js'
import LoginTurnstile from './LoginTurnstile'
import { getPublicMessage, PUBLIC_AUTH_STATE_CHANGE_EVENT, type PublicLocale } from '../i18n/public-locale'

type ApiError = {
  data?: {
    challengeRequired?: boolean
    methods?: string[]
  }
  error?: {
    code?: string
    message?: string
  }
}

export default function LoginForm({ locale }: { locale: PublicLocale }) {
  const t = (key: Parameters<typeof getPublicMessage>[1]) => getPublicMessage(locale, key)
  const router = useRouter()
  const searchParams = useSearchParams()
  const verifiedNotice = searchParams.get('verified') === '1' ? t('auth.login.verified') : ''
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [needsVerification, setNeedsVerification] = useState(false)
  const [verificationBusy, setVerificationBusy] = useState(false)
  const [verificationMessage, setVerificationMessage] = useState('')
  const [challengeRequired, setChallengeRequired] = useState(false)
  const [challengeToken, setChallengeToken] = useState('')
  const [challengeResetVersion, setChallengeResetVersion] = useState(0)

  async function resendVerification() {
    const normalizedEmail = email.trim().toLowerCase()
    if (!normalizedEmail) {
      setVerificationMessage(t('auth.login.resendEmailRequired'))
      return
    }
    if (normalizedEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setVerificationMessage(t('auth.login.emailInvalid'))
      return
    }

    setVerificationBusy(true)
    setVerificationMessage('')
    try {
      const { response, data } = await fetchJson<ApiError | null>('https://sso.luckread.com/v1/auth/verification/send', {
        method: 'POST',
        headers: jsonHeaders(),
        body: JSON.stringify({ identity: normalizedEmail }),
      })

      if (!response.ok) {
        if (response.status === 429) {
          setVerificationMessage(t('auth.login.resendRateLimited'))
        } else if (response.status >= 500) {
          setVerificationMessage(t('auth.login.resendUnavailable'))
        } else {
          setVerificationMessage(t('auth.login.resendFailed'))
        }
        return
      }

      setVerificationMessage(t('auth.login.resendAccepted'))
    } catch {
      setVerificationMessage(t('auth.login.resendNetworkError'))
    } finally {
      setVerificationBusy(false)
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setNeedsVerification(false)
    setVerificationMessage('')
    if (challengeRequired && !challengeToken) {
      setError(t('auth.login.securityRequired'))
      return
    }

    const normalizedEmail = email.trim().toLowerCase()
    if (!normalizedEmail) {
      setError(t('auth.login.emailRequired'))
      return
    }
    if (normalizedEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setError(t('auth.login.emailInvalid'))
      return
    }
    if (!password) {
      setError(t('auth.login.passwordRequired'))
      return
    }

    setBusy(true)
    const loginHeaders = jsonHeaders()
    if (challengeToken) loginHeaders.set('x-captcha-response', challengeToken)
    try {
      const { response, data } = await fetchJson<ApiError | null>('https://sso.luckread.com/v1/auth/login', {
        method: 'POST',
        headers: loginHeaders,
        credentials: 'include',
        body: JSON.stringify({ identity: normalizedEmail, credential: password }),
      })
      if (!response.ok) {
        const errorCode = data?.error?.code?.toUpperCase()
        if (response.status === 403 && errorCode === 'LOGIN_CHALLENGE_REQUIRED') {
          setChallengeRequired(true)
          setChallengeToken('')
          setChallengeResetVersion((version) => version + 1)
          setError(t('auth.login.challengePrompt'))
        } else if (response.status === 403 && errorCode === 'EMAIL_NOT_VERIFIED') {
          setNeedsVerification(true)
          setError(t('auth.login.emailNotVerified'))
        } else if (response.status === 429) {
          setError(t('auth.login.loginRateLimited'))
        } else if (response.status >= 500) {
          setError(t('auth.login.loginUnavailable'))
        } else if (response.status === 400 || response.status === 401 || response.status === 422) {
          setError(t('auth.login.credentialsInvalid'))
        } else {
          setError(t('auth.login.loginFailed'))
        }
        return
      }
      const requestedReturnTo = new URLSearchParams(window.location.search).get('returnTo')
      const returnTo = requestedReturnTo && requestedReturnTo.startsWith('/') && !requestedReturnTo.startsWith('//')
        ? requestedReturnTo
        : '/home'
      // A 202 MFA challenge is not an authenticated session. Redirect only
      // after the W01 login adapter explicitly reports the challenge DTO.
      if (data?.data?.challengeRequired === true) {
        router.push('/login/two-factor?returnTo=' + encodeURIComponent(returnTo))
        return
      }
      window.dispatchEvent(new Event(PUBLIC_AUTH_STATE_CHANGE_EVENT))
      router.push(returnTo)
    } catch {
      setError(t('auth.login.networkError'))
    } finally {
      if (challengeToken) {
        setChallengeToken('')
        setChallengeResetVersion((version) => version + 1)
      }
      setBusy(false)
    }
  }

  return (
    <form className="grid gap-4" onSubmit={submit} aria-busy={busy} noValidate>
      {verifiedNotice ? <div className="rounded-xl bg-main-sidebar-background p-3 text-sm text-light-secondary dark:text-dark-secondary" role="status" aria-live="polite">{verifiedNotice}</div> : null}
      <label className="grid gap-2 text-sm font-semibold text-light-primary dark:text-dark-primary">
        {t('auth.login.email')}
        <input autoComplete="email" inputMode="email" onChange={(event) => {
          setEmail(event.target.value)
          setChallengeRequired(false)
          setChallengeToken('')
          setChallengeResetVersion((version) => version + 1)
        }} placeholder={t("auth.login.emailPlaceholder")} required type="email" value={email} className="w-full rounded-md border border-light-line-reply bg-main-background px-3 py-3 text-base text-light-primary outline-none transition focus-visible:ring-2 focus-visible:ring-main-accent/80 dark:border-dark-border dark:text-dark-primary" />
      </label>
      <label className="grid gap-2 text-sm font-semibold text-light-primary dark:text-dark-primary">
        {t('auth.login.password')}
        <input autoComplete="current-password" onChange={(event) => {
          setPassword(event.target.value)
          setChallengeToken('')
          setChallengeResetVersion((version) => version + 1)
        }} placeholder={t("auth.login.passwordPlaceholder")} required type="password" value={password} className="w-full rounded-md border border-light-line-reply bg-main-background px-3 py-3 text-base text-light-primary outline-none transition focus-visible:ring-2 focus-visible:ring-main-accent/80 dark:border-dark-border dark:text-dark-primary" />
      </label>
      {challengeRequired ? <LoginTurnstile key={challengeResetVersion} locale={locale} onTokenChange={setChallengeToken} resetVersion={challengeResetVersion} /> : null}
      {error ? <div className="rounded-xl border border-accent-red/20 bg-accent-red/10 p-3 text-sm text-accent-red" role="alert" aria-live="assertive">{error}</div> : null}
      {needsVerification ? (
        <div role="group" aria-label={t("auth.login.verificationGroup")}>
          <button className="rounded-full border border-light-line-reply px-4 py-2 text-sm font-bold text-main-accent hover:bg-main-accent/10 disabled:opacity-50 dark:border-dark-border" type="button" disabled={verificationBusy} onClick={() => void resendVerification()}>
            {verificationBusy ? t('auth.login.sending') : t('auth.login.resend')}
          </button>
          {verificationMessage ? <div className="rounded-xl bg-main-sidebar-background p-3 text-sm text-light-secondary dark:text-dark-secondary" role="status" aria-live="polite">{verificationMessage}</div> : null}
        </div>
      ) : null}
      <button className="rounded-full bg-main-accent px-4 py-3 font-bold text-white transition hover:brightness-90 disabled:cursor-wait disabled:opacity-60" aria-busy={busy} disabled={busy || (challengeRequired && !challengeToken)} type="submit">{busy ? t('auth.login.busy') : t('auth.login.signIn')}</button>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link className="text-center text-sm text-main-accent hover:underline" href="/forgot-password">{t("auth.login.forgotPassword")}</Link>
        <Link className="text-center text-sm text-main-accent hover:underline" href="/register">{t("auth.login.noAccount")} {t("auth.login.signUp")}</Link>
      </div>
      <Link className="text-center text-sm text-main-accent hover:underline" href="/login/mfa">{t("auth.login.configureMfa")}</Link>
      <Link className="text-center text-sm text-main-accent hover:underline" href="/verify-email">{t("auth.login.noVerification")}</Link>
    </form>
  )
}
