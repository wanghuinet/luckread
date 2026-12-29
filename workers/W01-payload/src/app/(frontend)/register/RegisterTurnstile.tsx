'use client'

import { useEffect, useRef, useState } from 'react'
import { getPublicMessage, type PublicLocale } from '../i18n/public-locale'

type TurnstileWidgetOptions = {
  sitekey: string
  action: 'auth_register'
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

declare global {
  interface Window {
    turnstile?: TurnstileApi
  }
}

type RegisterTurnstileProps = {
  onTokenChange: (token: string) => void
  resetVersion: number
  locale: PublicLocale
}

const SCRIPT_ID = 'luckread-cloudflare-turnstile'
const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'

export default function RegisterTurnstile({ onTokenChange, resetVersion, locale }: RegisterTurnstileProps) {
  const t = (key: Parameters<typeof getPublicMessage>[1]) => getPublicMessage(locale, key)
  const containerRef = useRef<HTMLDivElement>(null)
  const widgetIdRef = useRef<string | null>(null)
  const [widgetError, setWidgetError] = useState(false)
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() ?? ''

  useEffect(() => {
    onTokenChange('')
    if (!siteKey || !containerRef.current) return

    let cancelled = false
    let script = document.getElementById(SCRIPT_ID) as HTMLScriptElement | null

    const renderWidget = () => {
      if (cancelled || !containerRef.current || !window.turnstile) return
      try {
        if (widgetIdRef.current) window.turnstile.remove(widgetIdRef.current)
        widgetIdRef.current = window.turnstile.render(containerRef.current, {
          sitekey: siteKey,
          action: 'auth_register',
          theme: 'auto',
          callback: (token) => onTokenChange(token),
          'expired-callback': () => onTokenChange(''),
          'error-callback': () => {
            onTokenChange('')
            setWidgetError(true)
          },
          'timeout-callback': () => onTokenChange(''),
        })
      } catch {
        onTokenChange('')
        setWidgetError(true)
      }
    }

    if (window.turnstile) {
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
        }
      }, { once: true })
    }

    return () => {
      cancelled = true
      if (widgetIdRef.current && window.turnstile) {
        window.turnstile.remove(widgetIdRef.current)
        widgetIdRef.current = null
      }
    }
  }, [onTokenChange, resetVersion, siteKey])

  if (!siteKey) {
    return (
      <div className="rounded-xl border border-accent-red/20 bg-accent-red/10 p-3 text-sm text-accent-red" role="alert">
        {t('auth.turnstile.registerNotConfigured')}
      </div>
    )
  }

  return (
    <section className="grid gap-2" aria-label={t("auth.turnstile.registerLabel")}>
      <p className="text-sm font-semibold">{t("auth.turnstile.registerLabel")}</p>
      <div ref={containerRef} className="min-h-[65px]" aria-live="polite" />
      {widgetError ? (
        <p className="text-sm text-accent-red" role="alert">
          {t('auth.turnstile.unavailableMessage')}
        </p>
      ) : null}
      <p className="text-xs text-light-secondary dark:text-dark-secondary">
        {t('auth.turnstile.registerInstruction')}
      </p>
    </section>
  )
}
