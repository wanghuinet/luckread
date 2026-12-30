'use client'

import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'

import { fetchJson, getApiErrorMessage } from '../../../lib/client-api.js'
import { usePublicLocale } from '../i18n/PublicLanguageToggle'
import { getPublicMessage } from '../i18n/public-locale'
import TwitterCloneFollowRow from '../users/TwitterCloneFollowRow'
import TwitterCloneSecondaryPageLayout from '../../(twitter-clone)/TwitterCloneSecondaryPageLayout'

type MutedUserItem = {
  relationshipId: string
  targetUserId: string
  createdAt: string
}

type MutedUserPage = {
  items: MutedUserItem[]
  nextCursor: string | null
  hasMore: boolean
}

type MutedUserResponse = {
  data?: MutedUserPage
  error?: { message?: string }
}

const PAGE_SIZE = 20

export default function MutedUsersPage() {
  const locale = usePublicLocale()
  const message = (key: Parameters<typeof getPublicMessage>[1]) => getPublicMessage(locale, key)
  const labels = {
    title: message('social.muted.title'),
    eyebrow: message('social.muted.eyebrow'),
    description: message('social.muted.description'),
    mutedSince: message('social.muted.since'),
    loading: message('social.muted.loading'),
    loadingMore: message('social.muted.loadingMore'),
    more: message('social.muted.more'),
    empty: message('social.muted.empty'),
    emptyHelp: message('social.muted.emptyHelp'),
    error: message('social.muted.error'),
    unmute: message('social.muted.unmute'),
    unmuting: message('social.muted.unmuting'),
    unmuteError: message('social.muted.unmuteError'),
    loginMessage: message('social.muted.loginMessage'),
    login: message('social.muted.login'),
    discover: message('social.muted.discover'),
    safety: message('social.muted.safety'),
    retry: message('social.muted.retry'),
  }

  const [page, setPage] = useState<MutedUserPage>({ items: [], nextCursor: null, hasMore: false })
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [unmutingIds, setUnmutingIds] = useState<Set<string>>(() => new Set())
  const [error, setError] = useState('')
  const [authRequired, setAuthRequired] = useState(false)
  const requestIdRef = useRef(0)
  const abortControllerRef = useRef<AbortController | null>(null)

  const load = useCallback(async (cursor: string | null) => {
    const requestId = ++requestIdRef.current
    abortControllerRef.current?.abort()
    const controller = new AbortController()
    abortControllerRef.current = controller
    if (cursor) setLoadingMore(true)
    else setLoading(true)
    setError('')
    setAuthRequired(false)

    try {
      const params = new URLSearchParams({ limit: String(PAGE_SIZE) })
      if (cursor) params.set('cursor', cursor)
      const { response, data } = await fetchJson<MutedUserResponse>(
        '/api/v1/interactions/mutes?' + params.toString(),
        {
          credentials: 'include',
          headers: { accept: 'application/json' },
          cache: 'no-store',
          signal: controller.signal,
        },
      )

      if (requestId !== requestIdRef.current || controller.signal.aborted) return
      if (response.status === 401) {
        setAuthRequired(true)
        setError(labels.loginMessage)
        setPage({ items: [], nextCursor: null, hasMore: false })
        return
      }
      if (!response.ok || !data?.data || !Array.isArray(data.data.items)) {
        throw new Error(getApiErrorMessage(data, labels.error))
      }

      const incoming = data.data
      setPage((current) => {
        if (!cursor) return incoming
        const known = new Set(current.items.map((item) => item.relationshipId))
        return {
          items: [...current.items, ...incoming.items.filter((item) => !known.has(item.relationshipId))],
          nextCursor: incoming.nextCursor ?? null,
          hasMore: incoming.hasMore === true,
        }
      })
    } catch (cause) {
      if (requestId !== requestIdRef.current || controller.signal.aborted) return
      if (cause instanceof DOMException && cause.name === 'AbortError') return
      setError(cause instanceof Error ? cause.message : labels.error)
    } finally {
      if (requestId !== requestIdRef.current || controller.signal.aborted) return
      setLoading(false)
      setLoadingMore(false)
      if (abortControllerRef.current === controller) abortControllerRef.current = null
    }
  }, [labels.error, labels.loginMessage])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load(null)
    }, 0)
    return () => {
      window.clearTimeout(timer)
      requestIdRef.current += 1
      abortControllerRef.current?.abort()
      abortControllerRef.current = null
    }
  }, [load])

  const unmute = async (targetUserId: string) => {
    if (unmutingIds.has(targetUserId)) return
    setUnmutingIds((current) => new Set(current).add(targetUserId))
    setError('')
    try {
      const { response, data } = await fetchJson<{ error?: { message?: string } }>(
        '/api/v1/interactions/mutes/' + encodeURIComponent(targetUserId),
        {
          method: 'DELETE',
          credentials: 'include',
          cache: 'no-store',
          headers: {
            accept: 'application/json',
            'Idempotency-Key': 'social-mute-remove:' + crypto.randomUUID(),
          },
        },
      )
      if (response.status === 401) {
        const returnTo = window.location.pathname + window.location.search
        window.location.assign('/login?returnTo=' + encodeURIComponent(returnTo))
        return
      }
      if (!response.ok && response.status !== 204) {
        throw new Error(getApiErrorMessage(data, labels.unmuteError))
      }
      setPage((current) => ({
        ...current,
        items: current.items.filter((item) => item.targetUserId !== targetUserId),
      }))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : labels.unmuteError)
    } finally {
      setUnmutingIds((current) => {
        const next = new Set(current)
        next.delete(targetUserId)
        return next
      })
    }
  }

  return (
    <TwitterCloneSecondaryPageLayout locale={locale} title={labels.title} active="none">
      <section aria-busy={loading || loadingMore} className="flex flex-col">
        <header className="border-b border-light-border px-4 py-4 dark:border-dark-border">
          <p className="text-xs font-bold uppercase tracking-widest text-main-accent">{labels.eyebrow}</p>
          <p className="mt-2 text-sm leading-6 text-light-secondary dark:text-dark-secondary">{labels.description}</p>
        </header>

        {loading ? <p className="border-b border-light-border px-4 py-4 text-sm text-light-secondary dark:border-dark-border" role="status">{labels.loading}</p> : null}

        {!loading && error ? (
          <div className="flex flex-col items-center gap-3 border-b border-light-border px-6 py-10 text-center text-sm dark:border-dark-border" role="alert">
            <p>{error}</p>
            {authRequired ? (
              <Link className="rounded-full bg-main-accent px-5 py-2 font-bold text-white" href={'/login?returnTo=' + encodeURIComponent('/me/muted')}>{labels.login}</Link>
            ) : (
              <button className="main-tab rounded-full border border-light-border px-4 py-2 font-bold dark:border-dark-border" onClick={() => void load(null)} type="button">
                {labels.retry}
              </button>
            )}
          </div>
        ) : null}

        {!loading && !error && page.items.length === 0 ? (
          <section className="flex flex-col items-center gap-3 px-6 py-16 text-center">
            <strong className="text-lg">{labels.empty}</strong>
            <p className="max-w-sm text-sm text-light-secondary dark:text-dark-secondary">{labels.emptyHelp}</p>
            <Link className="rounded-full bg-main-accent px-5 py-2 text-sm font-bold text-white" href="/content">{labels.discover}</Link>
          </section>
        ) : null}

        {page.items.length > 0 ? (
          <section aria-label={labels.title} className="flex flex-col">
            {page.items.map((item) => (
              <TwitterCloneFollowRow
                key={item.relationshipId}
                userId={item.targetUserId}
                followedAt={item.createdAt}
                dateLabel={labels.mutedSince}
                presentation="x-timeline"
                locale={locale}
                action={(
                  <button
                    className="main-tab rounded-full border border-light-border px-4 py-2 text-sm font-bold hover:bg-light-primary/10 disabled:cursor-not-allowed disabled:opacity-50 dark:border-dark-border dark:hover:bg-dark-primary/10"
                    disabled={unmutingIds.has(item.targetUserId)}
                    onClick={() => void unmute(item.targetUserId)}
                    type="button"
                  >
                    {unmutingIds.has(item.targetUserId) ? labels.unmuting : labels.unmute}
                  </button>
                )}
              />
            ))}

            {page.hasMore && page.nextCursor ? (
              <div className="flex justify-center px-4 py-5">
                <button
                  className="main-tab rounded-full border border-light-border px-5 py-2 text-sm font-bold hover:bg-light-primary/10 disabled:cursor-not-allowed disabled:opacity-50 dark:border-dark-border dark:hover:bg-dark-primary/10"
                  disabled={loadingMore}
                  onClick={() => void load(page.nextCursor)}
                  type="button"
                >
                  {loadingMore ? labels.loadingMore : labels.more}
                </button>
              </div>
            ) : null}
          </section>
        ) : null}
      </section>
    </TwitterCloneSecondaryPageLayout>
  )
}
