'use client'

import { FormEvent, useState } from 'react'
import Link from 'next/link'
import { QRCodeSVG } from 'qrcode.react'
import '../../../../styles/account-auth.css'
import { useRouter } from 'next/navigation'
import { fetchJson, jsonHeaders } from '../../../../lib/client-api.js'
import PublicLanguageToggle, { usePublicLocale } from '../../i18n/PublicLanguageToggle'
import { getPublicMessage } from '../../i18n/public-locale'

type EnrollmentStartResponse = {
  data?: { totpUri?: string; recoveryCodes?: string[] }
  error?: { code?: string; message?: string }
}
type EnrollmentConfirmResponse = {
  data?: { enabled?: boolean; verified?: boolean; enrolledAt?: string | null }
  error?: { code?: string; message?: string }
}

export default function MfaSetupPage() {
  const router = useRouter()
  const locale = usePublicLocale()
  const t = (key: Parameters<typeof getPublicMessage>[1]) => getPublicMessage(locale, key)
  const [password, setPassword] = useState('')
  const [totpUri, setTotpUri] = useState('')
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([])
  const [code, setCode] = useState('')
  const [confirmationKey, setConfirmationKey] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [enabled, setEnabled] = useState(false)

  async function beginEnrollment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    if (!password.trim()) {
      setError(t('auth.recovery.mfaPasswordRequired'))
      return
    }

    setBusy(true)
    try {
      const { response, data: payload } = await fetchJson<EnrollmentStartResponse>('https://sso.luckread.com/v1/auth/mfa/enrollment', {
        method: 'POST',
        credentials: 'include',
        headers: jsonHeaders({ 'Idempotency-Key': 'mfa-enrollment:' + crypto.randomUUID() }),
        body: JSON.stringify({ currentPassword: password }),
      })
      const data = payload?.data
      if (!response.ok || typeof data?.totpUri !== 'string' ||
          !data.totpUri.startsWith('otpauth://totp/') ||
          !Array.isArray(data.recoveryCodes) || data.recoveryCodes.length < 1) {
        if (response.status === 401) {
          setError(t('auth.recovery.mfaSessionExpired'))
        } else if (response.status === 409) {
          setError(t('auth.recovery.mfaAlreadyEnabled'))
        } else if (response.status === 429) {
          setError(t('auth.recovery.mfaRateLimited'))
        } else {
          setError(t('auth.recovery.mfaBeginFailed'))
        }
        return
      }
      setTotpUri(data.totpUri)
      setRecoveryCodes(data.recoveryCodes.filter((value): value is string => typeof value === 'string'))
    } catch {
      setError(t('auth.recovery.mfaBeginNetworkError'))
    } finally {
      setBusy(false)
    }
  }

  async function verifyEnrollment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    const normalizedCode = code.trim()
    if (!/^\d{6}$/.test(normalizedCode)) {
      setError(t('auth.recovery.mfaCodeInvalid'))
      return
    }

    setBusy(true)
    const key = confirmationKey || ('mfa-confirm:' + crypto.randomUUID())
    setConfirmationKey(key)
    try {
      const { response, data: payload } = await fetchJson<EnrollmentConfirmResponse>('https://sso.luckread.com/v1/auth/mfa/enrollment/confirm', {
        method: 'POST',
        credentials: 'include',
        headers: jsonHeaders({ 'Idempotency-Key': key }),
        body: JSON.stringify({ code: normalizedCode }),
      })
      if (!response.ok || payload?.data?.enabled !== true ||
          payload.data.verified !== true || !payload.data.enrolledAt) {
        if (response.status === 401) {
          setError(t('auth.recovery.mfaVerifySessionExpired'))
        } else if (response.status === 409) {
          setError(t('auth.recovery.mfaEnrollmentConflict'))
        } else if (response.status === 429) {
          setError(t('auth.recovery.mfaVerifyRateLimited'))
        } else {
          setError(t('auth.recovery.mfaVerifyFailed'))
        }
        return
      }
      setEnabled(true)
      setCode('')
      setRecoveryCodes([])
      router.refresh()
    } catch {
      setError(t('auth.recovery.mfaVerifyNetworkError'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
    <div className="fixed right-4 top-4 z-50"><PublicLanguageToggle locale={locale} reloadOnChange={false} /></div>
    <main className="lr-account-auth-page mx-auto flex min-h-[70vh] w-full max-w-2xl items-center px-4 py-10">
      <section className="w-full rounded-2xl border border-light-line-reply bg-main-background p-6 shadow-sm dark:border-dark-border">
        <h1 className="text-2xl font-bold text-light-primary dark:text-dark-primary">{t('auth.recovery.mfaTitle')}</h1>
        <p className="mt-2 text-sm text-light-secondary dark:text-dark-secondary">
          {t('auth.recovery.mfaIntro')}
        </p>
        <p className="mt-2 text-sm">
          <Link className="text-main-accent hover:underline" href="/login/mfa/reset">
            {t('auth.recovery.mfaPendingResetTitle')}
          </Link>
        </p>
        {enabled ? (
          <div className="mt-6 grid gap-4">
            <p className="rounded-xl bg-main-sidebar-background p-3 text-sm text-light-primary dark:text-dark-primary" role="status">
              {t('auth.recovery.mfaEnabled')}
            </p>
            <Link className="text-main-accent hover:underline" href="/home">{t('auth.recovery.mfaReturnHome')}</Link>
          </div>
        ) : !totpUri ? (
          <form className="mt-6 grid gap-4" onSubmit={beginEnrollment} aria-busy={busy} noValidate>
            <label className="grid gap-2 text-sm font-semibold text-light-primary dark:text-dark-primary">
              {t('auth.recovery.mfaCurrentPassword')}
              <input
                autoComplete="current-password"
                onChange={(event) => setPassword(event.target.value)}
                required
                type="password"
                value={password}
                className="w-full rounded-md border border-light-line-reply bg-main-background px-3 py-3 text-base text-light-primary outline-none transition focus-visible:ring-2 focus-visible:ring-main-accent/80 dark:border-dark-border dark:text-dark-primary"
              />
            </label>
            {error ? <div className="rounded-xl border border-accent-red/20 bg-accent-red/10 p-3 text-sm text-accent-red" role="alert" aria-live="assertive">{error}</div> : null}
            <button className="rounded-full bg-main-accent px-4 py-3 font-bold text-white disabled:opacity-60" type="submit" disabled={busy}>
              {busy ? t('auth.recovery.mfaPreparing') : t('auth.recovery.mfaBegin')}
            </button>
          </form>
        ) : (
          <div className="mt-6 grid gap-5">
            <section className="grid gap-2">
              <h2 className="text-base font-bold text-light-primary dark:text-dark-primary">{t('auth.recovery.mfaAddAuthenticator')}</h2>
              <p className="text-sm text-light-secondary dark:text-dark-secondary">{t('auth.recovery.mfaAddAuthenticatorDescription')}</p>
              <div className="flex justify-center rounded-xl bg-white p-4">
                <QRCodeSVG value={totpUri} size={220} level="M" />
              </div>
              <code className="block break-all rounded-lg bg-main-sidebar-background p-3 text-xs text-light-primary dark:text-dark-primary">{totpUri}</code>
            </section>
            <section className="grid gap-2">
              <h2 className="text-base font-bold text-light-primary dark:text-dark-primary">{t('auth.recovery.mfaSaveRecoveryCodes')}</h2>
              <p className="text-sm text-light-secondary dark:text-dark-secondary">{t('auth.recovery.mfaRecoveryCodesWarning')}</p>
              <div className="grid grid-cols-2 gap-2 rounded-lg bg-main-sidebar-background p-3 sm:grid-cols-3">
                {recoveryCodes.map((value) => <code key={value} className="text-sm text-light-primary dark:text-dark-primary">{value}</code>)}
              </div>
            </section>
            <form className="grid gap-3" onSubmit={verifyEnrollment} aria-busy={busy} noValidate>
              <h2 className="text-base font-bold text-light-primary dark:text-dark-primary">{t('auth.recovery.mfaVerifyAndEnable')}</h2>
              <label className="grid gap-2 text-sm font-semibold text-light-primary dark:text-dark-primary">
                {t('auth.recovery.mfaCurrentCode')}
                <input
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  onChange={(event) => { setCode(event.target.value); setConfirmationKey('') }}
                  required
                  type="text"
                  value={code}
                  maxLength={6}
                  className="w-full rounded-md border border-light-line-reply bg-main-background px-3 py-3 text-base text-light-primary outline-none transition focus-visible:ring-2 focus-visible:ring-main-accent/80 dark:border-dark-border dark:text-dark-primary"
                />
              </label>
              {error ? <div className="rounded-xl border border-accent-red/20 bg-accent-red/10 p-3 text-sm text-accent-red" role="alert" aria-live="assertive">{error}</div> : null}
              <button className="rounded-full bg-main-accent px-4 py-3 font-bold text-white disabled:opacity-60" type="submit" disabled={busy}>
                {busy ? t('auth.recovery.mfaVerifying') : t('auth.recovery.mfaVerifyAndEnable')}
              </button>
            </form>
          </div>
        )}
      </section>
    </main>
    </>
  )
}
