'use client'

import { useEffect, useRef, useState } from 'react'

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
}

const SCRIPT_ID = 'luckread-login-cloudflare-turnstile'
const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'

export default function LoginTurnstile({ onTokenChange, resetVersion }: LoginTurnstileProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const widgetIdRef = useRef<string | null>(null)
  const [widgetError, setWidgetError] = useState(false)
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
              return
            }
            onTokenChange(token)
            setWidgetError(false)
          },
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
  }, [onTokenChange, reloadVersion, resetVersion, siteKey])

  if (!siteKey) {
    return (
      <div className="rounded-xl border border-accent-red/20 bg-accent-red/10 p-3 text-sm text-accent-red" role="alert">
        登录安全验证尚未配置。为保护账号安全，当前暂不能提交登录。
      </div>
    )
  }

  return (
    <section className="grid gap-2" aria-label="登录安全验证">
      <p className="text-sm font-semibold">安全验证</p>
      <div ref={containerRef} className="min-h-[65px]" aria-live="polite" />
      {widgetError ? (
        <div className="grid gap-2">
          <p className="text-sm text-accent-red" role="alert">
            安全验证暂时无法加载，请检查网络后重试。
          </p>
          <button
            className="w-fit rounded-full border border-light-line-reply px-4 py-2 text-sm font-bold text-main-accent hover:bg-main-accent/10 dark:border-dark-border"
            type="button"
            onClick={() => { setWidgetError(false); setReloadVersion((version) => version + 1) }}
          >
            重新加载安全验证
          </button>
        </div>
      ) : null}
      <p className="text-xs text-light-secondary dark:text-dark-secondary">
        完成验证后才能提交登录；验证过期或失败时需要重新验证。
      </p>
    </section>
  )
}
