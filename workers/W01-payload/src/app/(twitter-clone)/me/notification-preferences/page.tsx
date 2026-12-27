'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'

import { fetchJson, getApiErrorMessage } from '../../../../lib/client-api.js'
import { usePublicLocale } from '../../../(frontend)/i18n/PublicLanguageToggle'
import { getPublicMessage } from '../../../(frontend)/i18n/public-locale'
import TwitterCloneSecondaryPageLayout from '../../TwitterCloneSecondaryPageLayout'

type NotificationPreferences = {
  follow: boolean
  like: boolean
  comment: boolean
  mention: boolean
}

type PreferencesResponse = {
  data?: Partial<NotificationPreferences>
  error?: { code?: string; message?: string }
}

const preferenceKeys: Array<keyof NotificationPreferences> = ['follow', 'like', 'comment', 'mention']

export default function NotificationPreferencesPage() {
  const router = useRouter()
  const locale = usePublicLocale()
  const copy = {
    title: getPublicMessage(locale, 'notifications.title'),
    eyebrow: getPublicMessage(locale, 'notifications.eyebrow'),
    description: getPublicMessage(locale, 'notifications.description'),
    follow: getPublicMessage(locale, 'notifications.follow'),
    followDescription: getPublicMessage(locale, 'notifications.followDescription'),
    like: getPublicMessage(locale, 'notifications.like'),
    likeDescription: getPublicMessage(locale, 'notifications.likeDescription'),
    comment: getPublicMessage(locale, 'notifications.comment'),
    commentDescription: getPublicMessage(locale, 'notifications.commentDescription'),
    mention: getPublicMessage(locale, 'notifications.mention'),
    mentionDescription: getPublicMessage(locale, 'notifications.mentionDescription'),
    loading: getPublicMessage(locale, 'notifications.loading'),
    loadError: getPublicMessage(locale, 'notifications.loadError'),
    saveError: getPublicMessage(locale, 'notifications.saveError'),
    save: getPublicMessage(locale, 'notifications.save'),
    saving: getPublicMessage(locale, 'notifications.saving'),
    saved: getPublicMessage(locale, 'notifications.saved'),
    retry: getPublicMessage(locale, 'notifications.retry'),
    loginMessage: getPublicMessage(locale, 'notifications.loginMessage'),
    login: getPublicMessage(locale, 'notifications.login'),
    back: getPublicMessage(locale, 'notifications.back'),
  }
  const loadError = copy.loadError
  const loginMessage = copy.loginMessage
  const [preferences, setPreferences] = useState<NotificationPreferences | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [reloadVersion, setReloadVersion] = useState(0)

  useEffect(() => {
    let cancelled = false

    async function loadPreferences() {
      setLoading(true)
      setError('')
      setMessage('')
      try {
        const { response, data } = await fetchJson<PreferencesResponse>('/api/v1/notification-preferences', {
          credentials: 'include',
          cache: 'no-store',
          headers: { accept: 'application/json' },
        })
        if (response.status === 401) {
          const returnTo = window.location.pathname + window.location.search + window.location.hash
          setError(loginMessage)
          router.replace('/login?returnTo=' + encodeURIComponent(returnTo))
          return
        }
        if (!response.ok || !data?.data || preferenceKeys.some((key) => typeof data.data?.[key] !== 'boolean')) {
          throw new Error(getApiErrorMessage(data, loadError))
        }
        if (cancelled) return
        setPreferences({
          follow: data.data.follow as boolean,
          like: data.data.like as boolean,
          comment: data.data.comment as boolean,
          mention: data.data.mention as boolean,
        })
      } catch (cause) {
        if (cancelled) return
        setError(cause instanceof Error ? cause.message : loadError)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    void loadPreferences()
    return () => { cancelled = true }
  }, [router, reloadVersion, loadError, loginMessage])

  async function savePreferences() {
    if (!preferences || saving) return
    setSaving(true)
    setError('')
    setMessage('')
    try {
      const { response, data } = await fetchJson<PreferencesResponse>('/api/v1/notification-preferences', {
        method: 'PATCH',
        credentials: 'include',
        cache: 'no-store',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
        },
        body: JSON.stringify(preferences),
      })
      if (response.status === 401) {
        const returnTo = window.location.pathname + window.location.search + window.location.hash
        window.location.assign('/login?returnTo=' + encodeURIComponent(returnTo))
        return
      }
      if (!response.ok || !data?.data || preferenceKeys.some((key) => typeof data.data?.[key] !== 'boolean')) {
        throw new Error(getApiErrorMessage(data, copy.saveError))
      }
      setPreferences({
        follow: data.data.follow as boolean,
        like: data.data.like as boolean,
        comment: data.data.comment as boolean,
        mention: data.data.mention as boolean,
      })
      setMessage(copy.saved)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : copy.saveError)
    } finally {
      setSaving(false)
    }
  }

  const options: Array<{ key: keyof NotificationPreferences; title: string; description: string }> = [
    { key: 'follow', title: copy.follow, description: copy.followDescription },
    { key: 'like', title: copy.like, description: copy.likeDescription },
    { key: 'comment', title: copy.comment, description: copy.commentDescription },
    { key: 'mention', title: copy.mention, description: copy.mentionDescription },
  ]

  return (
    <TwitterCloneSecondaryPageLayout locale={locale} title={copy.title} active="none">
      <section aria-busy={loading || saving} className="flex flex-col">
        <header className="border-b border-light-border px-4 py-4 dark:border-dark-border">
          <p className="text-xs font-bold uppercase tracking-widest text-main-accent">{copy.eyebrow}</p>
          <p className="mt-2 text-sm leading-6 text-light-secondary dark:text-dark-secondary">{copy.description}</p>
          <Link className="main-tab mt-3 inline-flex rounded-md py-1 text-sm" href="/me/profile">{copy.back}</Link>
        </header>

        {loading ? <p className="px-4 py-5 text-sm text-light-secondary dark:text-dark-secondary" role="status">{copy.loading}</p> : null}

        {!loading && error ? (
          <div className="flex flex-col items-start gap-3 px-4 py-8" role="alert">
            <p className="text-sm text-red-500">{error}</p>
            <button className="rounded-full border border-light-border px-4 py-2 text-sm font-bold hover:bg-light-primary/10 dark:border-dark-border dark:hover:bg-dark-primary/10" onClick={() => setReloadVersion((value) => value + 1)} type="button">
              {copy.retry}
            </button>
            {error === copy.loginMessage ? (
              <Link className="rounded-full bg-main-accent px-5 py-2 text-sm font-bold text-white" href={'/login?returnTo=' + encodeURIComponent('/me/notification-preferences')}>{copy.login}</Link>
            ) : null}
          </div>
        ) : null}

        {!loading && !error && preferences ? (
          <>
            <div>
              {options.map((option) => (
                <label className="flex cursor-pointer items-start gap-3 border-b border-light-border px-4 py-4 dark:border-dark-border" key={option.key}>
                  <input
                    checked={preferences[option.key]}
                    className="mt-1 h-4 w-4 shrink-0 accent-main-accent"
                    disabled={saving}
                    onChange={(event) => {
                      setMessage('')
                      setPreferences((current) => current ? { ...current, [option.key]: event.target.checked } : current)
                    }}
                    type="checkbox"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-bold">{option.title}</span>
                    <span className="mt-1 block text-sm leading-5 text-light-secondary dark:text-dark-secondary">{option.description}</span>
                  </span>
                </label>
              ))}
            </div>
            <div className="flex flex-col gap-3 px-4 py-4">
              {error ? <p className="text-sm text-red-500" role="alert">{error}</p> : null}
              {message ? <p className="text-sm text-light-secondary dark:text-dark-secondary" role="status">{message}</p> : null}
              <button className="self-start rounded-full bg-main-accent px-5 py-2 text-sm font-bold text-white transition hover:brightness-90 disabled:cursor-not-allowed disabled:opacity-50" disabled={saving || loading} onClick={() => void savePreferences()} type="button">
                {saving ? copy.saving : copy.save}
              </button>
            </div>
          </>
        ) : null}
      </section>
    </TwitterCloneSecondaryPageLayout>
  )
}
