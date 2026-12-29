'use client'

import { useEffect, useRef } from 'react'
import { fetchJson } from '../../../lib/client-api.js'
import {
  clearPublicLocaleCookie,
  getPublicLocaleTag,
  normalizePublicLocale,
  PUBLIC_AUTH_STATE_CHANGE_EVENT,
  PUBLIC_LOCALE_CHANGE_EVENT,
  readPublicLocaleCookieSource,
  readStoredPublicLocaleCookie,
  setPublicLocaleCookie,
  type PublicLocale,
} from './public-locale'

const defaultReload = (): void => window.location.reload()
const ACCOUNT_PROFILE_URL = 'https://sso.luckread.com/v1/users/me'

const readAccountLocale = (value: unknown): PublicLocale | null => {
  if (!value || typeof value !== 'object') return null
  const outer = value as { data?: unknown; locale?: unknown }
  const profile = outer.data && typeof outer.data === 'object'
    ? outer.data as { locale?: unknown }
    : outer
  return typeof profile.locale === 'string' && profile.locale.trim()
    ? normalizePublicLocale(profile.locale)
    : null
}

export default function PublicLocaleBootstrap({
  hasSession,
  reload = defaultReload,
}: {
  hasSession: boolean
  reload?: () => void
}): null {
  const generationRef = useRef(0)
  const lastAttemptAtRef = useRef(0)
  const authenticatedRef = useRef(hasSession)
  const writingCookieRef = useRef(false)

  useEffect(() => {
    const writeCookie = (locale: PublicLocale, source: 'guest' | 'account') => {
      writingCookieRef.current = true
      try {
        setPublicLocaleCookie(locale, source)
      } finally {
        writingCookieRef.current = false
      }
    }

    const clearNonGuestCookie = () => {
      writingCookieRef.current = true
      try {
        return clearPublicLocaleCookie()
      } finally {
        writingCookieRef.current = false
      }
    }

    const synchronize = async (force: boolean) => {
      const now = Date.now()
      if (!force && now - lastAttemptAtRef.current < 10_000) return
      lastAttemptAtRef.current = now
      const generation = ++generationRef.current

      try {
        const current = await fetchJson<unknown>(ACCOUNT_PROFILE_URL, {
          credentials: 'include',
          cache: 'no-store',
          headers: { accept: 'application/json' },
        })
        if (generation !== generationRef.current) return

        if (current.response.status === 401) {
          authenticatedRef.current = false
          const previousLocale = readStoredPublicLocaleCookie()
          if (readPublicLocaleCookieSource() !== 'guest' && clearNonGuestCookie() && previousLocale && previousLocale !== 'en') reload()
          return
        }
        if (!current.response.ok) return

        authenticatedRef.current = true
        const accountLocale = readAccountLocale(current.data)
        const localLocale = readStoredPublicLocaleCookie()
        const localLocaleSource = readPublicLocaleCookieSource()
        const effectiveLocalLocale = localLocale ?? 'en'

        if (accountLocale) {
          if (effectiveLocalLocale !== accountLocale || localLocaleSource !== 'account') {
            writeCookie(accountLocale, 'account')
            if (effectiveLocalLocale !== accountLocale) reload()
          }
          return
        }

        // A previously account-owned cookie must not become the next account's
        // guest preference when the current account has never chosen a locale.
        if (localLocaleSource !== 'guest') {
          if (clearNonGuestCookie() && effectiveLocalLocale !== 'en') reload()
          return
        }

        // A visitor's explicit choice is migrated once to W02. Device/default
        // English is never written as an account preference automatically.
        if (!localLocale) return
        const etag = current.response.headers.get('ETag')
        if (!etag) return
        const saved = await fetchJson<unknown>(ACCOUNT_PROFILE_URL, {
          method: 'PATCH',
          credentials: 'include',
          cache: 'no-store',
          headers: {
            accept: 'application/json',
            'content-type': 'application/json',
            'If-Match': etag,
          },
          body: JSON.stringify({ locale: getPublicLocaleTag(localLocale) }),
        })
        if (generation !== generationRef.current) return
        if (saved.response.ok) writeCookie(localLocale, 'account')
      } catch {
        // Locale synchronization is best-effort and never blocks page rendering
        // or authentication. A later focus/navigation can retry the request.
      }
    }

    const handleAuthStateChange = () => {
      authenticatedRef.current = true
      void synchronize(true)
    }
    const handleLocaleChange = () => {
      if (!writingCookieRef.current) generationRef.current += 1
    }
    const handleFocus = () => {
      if (authenticatedRef.current) void synchronize(false)
    }
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && authenticatedRef.current) {
        void synchronize(false)
      }
    }

    if (hasSession) void synchronize(true)
    window.addEventListener(PUBLIC_AUTH_STATE_CHANGE_EVENT, handleAuthStateChange)
    window.addEventListener(PUBLIC_LOCALE_CHANGE_EVENT, handleLocaleChange)
    window.addEventListener('focus', handleFocus)
    document.addEventListener('visibilitychange', handleVisibilityChange)

    return () => {
      generationRef.current += 1
      window.removeEventListener(PUBLIC_AUTH_STATE_CHANGE_EVENT, handleAuthStateChange)
      window.removeEventListener(PUBLIC_LOCALE_CHANGE_EVENT, handleLocaleChange)
      window.removeEventListener('focus', handleFocus)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [hasSession, reload])

  return null
}
