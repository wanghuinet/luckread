'use client'

import Link from 'next/link'
import { FormEvent, useState } from 'react'

import RegisterTurnstile from './RegisterTurnstile'
import LuckReadWordmark from '../../../components/LuckReadWordmark'

import { fetchJson } from '../../../lib/client-api.js'
import { getPublicMessage } from '../i18n/public-locale'
import { getBrandTagline } from '../../../../../../packages/i18n/src'

type RegisterFormProps = {
  policyVersion: string
  locale: import('../i18n/public-locale').PublicLocale
}

type RegistrationResponse = {
  userId: string
  accountState: 'PENDING_VERIFICATION'
}

type ApiError = {
  code?: string
  detail?: string
  title?: string
  error?: {
    code?: string
    message?: string
  }
}

export default function RegisterForm({ policyVersion, locale }: RegisterFormProps) {
  const t = (key: Parameters<typeof getPublicMessage>[1]) => getPublicMessage(locale, key)
  const [email, setEmail] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [consent, setConsent] = useState(false)
  const [captchaToken, setCaptchaToken] = useState('')
  const [captchaResetVersion, setCaptchaResetVersion] = useState(0)
  const [status, setStatus] = useState<'idle' | 'submitting' | 'success' | 'error'>('idle')
  const [message, setMessage] = useState('')
  const [result, setResult] = useState<RegistrationResponse | null>(null)
  const [registeredEmail, setRegisteredEmail] = useState('')
  const [verificationStatus, setVerificationStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle')
  const [verificationMessage, setVerificationMessage] = useState('')

  async function sendVerificationEmail(identity: string) {
    setVerificationStatus('sending')
    setVerificationMessage('')

    try {
      const { response, data: payload } = await fetchJson<ApiError | null>('https://sso.luckread.com/v1/auth/verification/send', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ identity }),
      })

      if (!response.ok) {
        if (response.status === 429) {
          throw new Error(t('auth.register.verificationTooFrequent'))
        }
        if (response.status >= 500) {
          throw new Error(t('auth.register.verificationUnavailable'))
        }
        throw new Error(t('auth.register.verificationFailed'))
      }

      setVerificationStatus('sent')
      setVerificationMessage(t('auth.register.verificationAccepted').replace('{email}', identity))
    } catch (error) {
      setVerificationStatus('error')
      setVerificationMessage(error instanceof TypeError ? t('auth.register.verificationNetworkError') : error instanceof Error ? error.message : t('auth.register.verificationNetworkError'))
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setMessage('')
    setResult(null)

    const normalizedEmail = email.trim().toLowerCase()
    const normalizedUsername = username.trim()

    if (!normalizedEmail) {
      setStatus('error')
      setMessage(t('auth.register.emailRequired'))
      return
    }

    if (normalizedEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setStatus('error')
      setMessage(t('auth.register.emailInvalid'))
      return
    }

    if (!normalizedUsername) {
      setStatus('error')
      setMessage(t('auth.register.usernameRequired'))
      return
    }

    if (!/^[A-Za-z0-9]{6,32}$/.test(normalizedUsername)) {
      setStatus('error')
      setMessage(t('auth.register.usernameInvalid'))
      return
    }

    const passwordLength = Array.from(password).length
    if (!password) {
      setStatus('error')
      setMessage(t('auth.register.passwordRequired'))
      return
    }

    if (passwordLength < 15 || passwordLength > 128) {
      setStatus('error')
      setMessage(t('auth.register.passwordLength'))
      return
    }

    if (!confirmPassword) {
      setStatus('error')
      setMessage(t('auth.register.confirmRequired'))
      return
    }

    if (password !== confirmPassword) {
      setStatus('error')
      setMessage(t('auth.register.passwordMismatch'))
      return
    }

    if (!consent) {
      setStatus('error')
      setMessage(t('auth.register.consentRequired'))
      return
    }

    if (!captchaToken) {
      setStatus('error')
      setMessage(t('auth.register.captchaRequired'))
      return
    }

    setStatus('submitting')

    try {
      const { response, data: payload } = await fetchJson<RegistrationResponse | ApiError>('https://sso.luckread.com/v1/auth/register', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'Idempotency-Key': crypto.randomUUID(),
          'x-captcha-response': captchaToken,
        },
        body: JSON.stringify({
          identityType: 'email',
          identity: normalizedEmail,
          credential: password,
          username: normalizedUsername,
          consent: {
            purpose: 'ACCOUNT_REGISTRATION',
            policyVersion,
          },
        }),
      })

      if (!response.ok) {
        const apiError = payload && typeof payload === 'object' ? payload as ApiError : undefined
        const candidateCode = apiError?.code ?? apiError?.error?.code
        const code = typeof candidateCode === 'string' && /^[A-Z0-9_.-]{1,80}$/i.test(candidateCode)
          ? candidateCode.toUpperCase()
          : ''
        if (code === 'CHALLENGE_REQUIRED') {
          throw new Error(t('auth.register.challengeFailed'))
        }
        if (code === 'RATE_LIMITED' || response.status === 429) {
          const retryAfter = Number.parseInt(response.headers.get('retry-after') ?? '', 10)
          const wait = Number.isFinite(retryAfter) && retryAfter > 0
            ? Math.min(retryAfter, 3600)
            : 60
          throw new Error(t('auth.register.rateLimited').replace('{wait}', String(wait)))
        }
        if (code === 'SERVICE_UNAVAILABLE' || response.status >= 500) {
          const retryAfter = Number.parseInt(response.headers.get('retry-after') ?? '', 10)
          const wait = Number.isFinite(retryAfter) && retryAfter > 0
            ? Math.min(retryAfter, 3600)
            : 90
          throw new Error(t('auth.register.unavailable').replace('{wait}', String(wait)))
        }
        if (code === 'REGISTRATION_IN_PROGRESS') {
          throw new Error(t('auth.register.inProgress'))
        }
        if (code === 'USERNAME_TAKEN' || code === 'USERNAME_ALREADY_EXISTS') {
          throw new Error(t('auth.register.usernameTaken'))
        }
        if (code === 'CONSENT_POLICY_VERSION_INVALID') {
          throw new Error(t('auth.register.policyVersion'))
        }
        if (code === 'CONSENT_CONFLICT') {
          throw new Error(t('auth.register.consentConflict'))
        }
        if (code === 'INVALID_ORIGIN' || response.status === 403) {
          throw new Error(t('auth.register.invalidOrigin'))
        }
        if (code === 'IDEMPOTENCY_KEY_REUSE_CONFLICT' || code === 'REGISTRATION_OPERATION_CONFLICT') {
          throw new Error(t('auth.register.operationConflict'))
        }
        if (code === 'VALIDATION_FAILED') {
          throw new Error(t('auth.register.validationFailed'))
        }
        throw new Error(t('auth.register.failed').replace('{code}', code || 'UNKNOWN_ERROR'))
      }

      if (
        !payload ||
        !('userId' in payload) ||
        payload.accountState !== 'PENDING_VERIFICATION'
      ) {
        throw new Error(t('auth.register.resultUnconfirmed'))
      }

      setResult(payload)
      setRegisteredEmail(normalizedEmail)
      setStatus('success')
      setEmail('')
      setUsername('')
      setPassword('')
      setConfirmPassword('')
      setConsent(false)
      await sendVerificationEmail(normalizedEmail)
    } catch (error) {
      setStatus('error')
      setMessage(error instanceof TypeError
        ? t('auth.register.networkError')
        : error instanceof Error ? error.message : t('auth.register.failed').replace('{code}', 'UNKNOWN_ERROR'))
    } finally {
      // Turnstile tokens are single-use. Every attempted registration must
      // obtain a fresh token, including retries after a network/HTTP failure.
      setCaptchaToken('')
      setCaptchaResetVersion((version) => version + 1)
    }
  }

  return (
    <main className="lr-account-auth-page min-h-screen bg-main-background text-light-primary dark:text-dark-primary">
      <div className="mx-auto flex min-h-screen w-full max-w-xl flex-col border-x border-light-border dark:border-dark-border">

        <section className="flex flex-1 flex-col px-4 py-6 sm:px-8" aria-labelledby="register-title">
          <div className="mb-6 flex items-center justify-between">
            <LuckReadWordmark className="text-2xl text-light-primary dark:text-dark-primary" />
            <span className="text-xs text-light-secondary dark:text-dark-secondary"><span aria-hidden="true">✦</span> {t('auth.register.secure')}</span>
          </div>

          <div className="w-full">
            <div className="mb-6 grid gap-2">
              <span className="text-xs font-bold uppercase tracking-wide text-main-accent">{t('auth.register.eyebrow')}</span>
              <h2 className="text-2xl font-bold tracking-tight" id="register-title">{t('auth.register.title')}</h2>
              <p className="text-sm text-light-secondary dark:text-dark-secondary">{t('auth.register.intro')}</p>
            </div>

            {status === 'success' && result ? (
              <div className="grid gap-4 rounded-2xl border border-light-border p-4 dark:border-dark-border" role="status" aria-live="polite">
                <div className="grid h-10 w-10 place-items-center rounded-full bg-accent-green/10 text-xl font-bold text-accent-green" aria-hidden="true">✓</div>
                <h3 className="text-lg font-bold">{t('auth.register.successTitle')}</h3>
                <p className="text-sm text-light-secondary dark:text-dark-secondary">{t('auth.register.successDescription')}</p>
                <div className="flex items-center gap-3 rounded-xl bg-main-sidebar-background p-3">
                  <span className="grid h-10 w-10 place-items-center rounded-full bg-main-background text-main-accent" aria-hidden="true">✉</span>
                  <span className="grid min-w-0 gap-1"><small className="text-xs text-light-secondary dark:text-dark-secondary">{t('auth.register.verificationEmail')}</small><strong className="break-all text-sm">{registeredEmail}</strong></span>
                </div>
                {verificationMessage ? (
                  <p
                    className={verificationStatus === 'error' ? 'rounded-xl border border-accent-red/20 bg-accent-red/10 p-3 text-sm text-accent-red' : 'text-sm text-light-secondary dark:text-dark-secondary'}
                    role={verificationStatus === 'error' ? 'alert' : 'status'}
                    aria-live="polite"
                  >
                    {verificationMessage}
                  </p>
                ) : null}
                <button
                  className="flex min-h-11 w-full items-center justify-center gap-2 rounded-full bg-main-accent px-4 py-3 font-bold text-white transition hover:brightness-90 disabled:cursor-not-allowed disabled:opacity-50"
                  type="button"
                  disabled={verificationStatus === 'sending' || !registeredEmail}
                  onClick={() => void sendVerificationEmail(registeredEmail)}
                >
                  {verificationStatus === 'sending'
                    ? t('auth.register.sendBusy')
                    : verificationStatus === 'sent'
                      ? t('auth.register.resend')
                      : t('auth.register.sendRetry')}
                </button>
                <Link className="flex min-h-11 w-full items-center justify-center rounded-full border border-light-border px-4 py-3 text-center font-bold text-main-accent hover:bg-main-accent/10 dark:border-dark-border" href="/login">{t('auth.register.goLogin')}</Link>
              </div>
            ) : (
              <form aria-busy={status === 'submitting'} className="grid gap-4" onSubmit={handleSubmit} noValidate>
                <label className="grid gap-2 text-sm font-semibold">
                  <span>{t('auth.register.email')}</span>
                  <input className="w-full rounded-xl border border-light-border bg-main-background px-3 py-3 text-base text-light-primary outline-none transition focus:border-main-accent focus:ring-2 focus:ring-main-accent/20 disabled:opacity-60 dark:border-dark-border dark:text-dark-primary"
                    autoComplete="email"
                    inputMode="email"
                    name="email"
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="name@example.com"
                    maxLength={254}
                    required
                    type="email"
                    value={email}
                    aria-label={t("auth.register.email")}
                  />
                </label>

                <label className="grid gap-2 text-sm font-semibold">
                  <span>{t('auth.register.username')}</span>
                  <input className="w-full rounded-xl border border-light-border bg-main-background px-3 py-3 text-base text-light-primary outline-none transition focus:border-main-accent focus:ring-2 focus:ring-main-accent/20 disabled:opacity-60 dark:border-dark-border dark:text-dark-primary"
                    autoComplete="username"
                    minLength={6}
                    maxLength={32}
                    name="username"
                    onChange={(event) => setUsername(event.target.value)}
                    placeholder={t("auth.register.usernamePlaceholder")}
                    required
                    spellCheck={false}
                    type="text"
                    value={username}
                    aria-label={t("auth.register.username")}
                  />
                  <small>{t('auth.register.usernameHint')}</small>
                </label>

                <label className="grid gap-2 text-sm font-semibold">
                  <span>{t('auth.register.password')}</span>
                  <input className="w-full rounded-xl border border-light-border bg-main-background px-3 py-3 text-base text-light-primary outline-none transition focus:border-main-accent focus:ring-2 focus:ring-main-accent/20 disabled:opacity-60 dark:border-dark-border dark:text-dark-primary"
                    autoComplete="new-password"
                    name="password"
                    minLength={15}
                    maxLength={256}
                    required
                    onChange={(event) => setPassword(event.target.value)}
                    placeholder={t("auth.register.passwordPlaceholder")}
                    type="password"
                    value={password}
                    aria-label={t("auth.register.password")}
                    aria-describedby="register-password-hint"
                  />
                  <small id="register-password-hint">{t('auth.register.passwordHint')}</small>
                </label>

                <label className="grid gap-2 text-sm font-semibold">
                  <span>{t('auth.register.confirmPassword')}</span>
                  <input className="w-full rounded-xl border border-light-border bg-main-background px-3 py-3 text-base text-light-primary outline-none transition focus:border-main-accent focus:ring-2 focus:ring-main-accent/20 disabled:opacity-60 dark:border-dark-border dark:text-dark-primary"
                    autoComplete="new-password"
                    name="confirmPassword"
                    onChange={(event) => setConfirmPassword(event.target.value)}
                    placeholder={t("auth.register.confirmPasswordPlaceholder")}
                    minLength={15}
                    maxLength={256}
                    required
                    type="password"
                    value={confirmPassword}
                    aria-label={t("auth.register.confirmPassword")}
                  />
                </label>

                <RegisterTurnstile locale={locale} onTokenChange={setCaptchaToken} resetVersion={captchaResetVersion} />

                <label className="flex items-start gap-2 text-sm text-light-secondary dark:text-dark-secondary">
                  <input className="mt-1 h-4 w-4 accent-[#1d9bf0]"
                    checked={consent}
                    onChange={(event) => setConsent(event.target.checked)}
                    type="checkbox"
                  />
                  <span>{t('auth.register.consentLead')} <Link className="text-main-accent hover:underline" href="/terms" target="_blank">{t('auth.register.terms')}</Link> {t('auth.register.and')} <Link className="text-main-accent hover:underline" href="/privacy" target="_blank">{t('auth.register.privacy')}</Link></span>
                </label>

                {status === 'error' ? (
                  <p className="rounded-xl border border-accent-red/20 bg-accent-red/10 p-3 text-sm text-accent-red" role="alert">{message}</p>
                ) : null}

                <button
                  aria-busy={status === 'submitting'}
                  className="flex min-h-11 w-full items-center justify-center gap-2 rounded-full bg-main-accent px-4 py-3 font-bold text-white transition hover:brightness-90 disabled:cursor-not-allowed disabled:opacity-50"
                  disabled={status === 'submitting' || !captchaToken}
                  type="submit"
                >
                  {status === 'submitting' ? t('auth.register.submitBusy') : t('auth.register.submit')}
                  {status !== 'submitting' ? <span aria-hidden="true">→</span> : null}
                </button>
                <p className="text-xs text-light-secondary dark:text-dark-secondary">{t('auth.register.communityNote')}</p>
              </form>
            )}

            <div className="mt-6 flex items-center justify-center gap-2 text-sm text-light-secondary dark:text-dark-secondary">
              <span>{t('auth.register.alreadyHave')}</span>
              <Link className="font-bold text-main-accent hover:underline" href="/login">{t('auth.register.signIn')}</Link>
            </div>
          </div>

          <p className="mt-8 text-center text-xs text-light-secondary dark:text-dark-secondary">© {new Date().getFullYear()} LuckRead <span>·</span> {getBrandTagline(locale)}</p>
        </section>
      </div>
    </main>
  )
}
