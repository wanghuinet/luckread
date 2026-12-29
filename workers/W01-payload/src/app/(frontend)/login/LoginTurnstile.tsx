'use client'

import { useEffect, useRef, useState } from 'react'
import { getPublicMessage, type PublicLocale } from '../i18n/public-locale'

type TurnstileWidgetOptions = {
  sitekey: string
  action: 'auth_login'
  theme: 'auto'
  callback: (token: string) => void
  'expired-callback': () => void
  'error-callback': () => void
  'timeout-callback': () => void
}

type TurnstileApi = {
  render: (container: HTMLElement, options: TurnstileWidgetOptions) => string
  reset: (widgetId?: string) => void
  remove: (widgetId: string) => void
}

const getTurnstile = () => (window as unknown as { turnstile?: TurnstileApi }).turnstile

type LoginTurnstileProps = {
  onTokenChange: (token: string) => void
  resetVersion: number
  locale: PublicLocale
}

const SCRIPT_ID = 'luckread-login-cloudflare-turnstile'
const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'

export default function LoginTurnstile({ onTokenChange, resetVersion, locale }: LoginTurnstileProps) {
  const t = (key: Parameters<typeof getPublicMessage>[1]) => getPublicMessage(locale, key)
  const containerRef = useRef<HTMLDivElement>(null)
  const widgetIdRef = useRef<string | null>(null)
  const [widgetError, setWidgetError] = useState(false)
  const [challengeStatus, setChallengeStatus] = useState(t('auth.turnstile.complete'))
  const [reloadVersion, setReloadVersion] = useState(0)
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() ?? ''

  useEffect(() => {
    onTokenChange('')
    if (!siteKey || !containerRef.current) return

    let cancelled = false
    let script = document.getElementById(SCRIPT_ID) as HTMLScriptElement | null

    const renderWidget = () => {
      if (cancelled || !containerRef.current || !getTurnstile()) return
      try {
        const turnstile = getTurnstile()
        if (!turnstile) return
        if (widgetIdRef.current) turnstile.remove(widgetIdRef.current)
        widgetIdRef.current = turnstile.render(containerRef.current, {
          sitekey: siteKey,
          action: 'auth_login',
          theme: 'auto',
          callback: (token) => {
            if (!token || token.length > 2048) {
              onTokenChange('')
              setWidgetError(true)
              setChallengeStatus(t('auth.turnstile.invalid'))
              return
            }
            onTokenChange(token)
            setWidgetError(false)
            setChallengeStatus(t('auth.turnstile.success'))
          },
          'expired-callback': () => { onTokenChange(''); setChallengeStatus(t('auth.turnstile.expired')) },
          'error-callback': () => {
            onTokenChange('')
            setWidgetError(true)
            setChallengeStatus(t('auth.turnstile.unavailable'))
          },
          'timeout-callback': () => { onTokenChange(''); setChallengeStatus(t('auth.turnstile.timeout')) },
        })
      } catch {
        onTokenChange('')
        setWidgetError(true)
        setChallengeStatus(t('auth.turnstile.initFailed'))
      }
    }

    if (getTurnstile()) {
      renderWidget()
    } else {
      if (!script) {
        script = document.createElement('script')
        script.id = SCRIPT_ID
        script.src = SCRIPT_URL
        script.async = true
        script.defer = true
        document.head.appendChild(script)
      }
      script.addEventListener('load', renderWidget, { once: true })
      script.addEventListener('error', () => {
        if (!cancelled) {
          onTokenChange('')
          setWidgetError(true)
          setChallengeStatus(t('auth.turnstile.loadFailed'))
          script?.remove()
        }
      }, { once: true })
    }

    return () => {
      cancelled = true
      const turnstile = getTurnstile()
      if (widgetIdRef.current && turnstile) {
        turnstile.remove(widgetIdRef.current)
        widgetIdRef.current = null
      }
    }
  }, [locale, onTokenChange, reloadVersion, resetVersion, siteKey])

  if (!siteKey) {
    return (
      <div className="rounded-xl border border-accent-red/20 bg-accent-red/10 p-3 text-sm text-accent-red" role="alert">
        {t('auth.turnstile.loginNotConfigured')}
      </div>
    )
  }

  return (
    <section className="grid gap-2" aria-label={t("auth.turnstile.loginLabel")} aria-describedby="login-challenge-status">
      <p className="text-sm font-semibold">{t("auth.turnstile.loginLabel")}</p>
      <div ref={containerRef} className="min-h-[65px]" role="group" aria-label={t("auth.turnstile.widgetLabel")} />
      {widgetError ? (
        <div className="grid gap-2">
          <p className="text-sm text-accent-red" role="alert">
            {t('auth.turnstile.unavailableMessage')}
          </p>
          <button
            className="w-fit rounded-full border border-light-line-reply px-4 py-2 text-sm font-bold text-main-accent hover:bg-main-accent/10 dark:border-dark-border"
            type="button"
            onClick={() => { setWidgetError(false); setChallengeStatus(t('auth.turnstile.complete')); setReloadVersion((version) => version + 1) }}
          >
            {t('auth.turnstile.reload')}
          </button>
        </div>
      ) : null}
      <p id="login-challenge-status" className="text-xs text-light-secondary dark:text-dark-secondary" role="status" aria-live="polite" aria-atomic="true">
        {challengeStatus}
      </p>
    </section>
  )
}
