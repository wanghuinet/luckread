'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { fetchJson, getApiErrorMessage } from '../../../../lib/client-api.js'
import { getPublicLocaleTag, getPublicMessage, type PublicLocale } from '../../i18n/public-locale'

type PollOption = {
  optionId: string
  text: string
  position: number
  votes: number
}

type Poll = {
  pollId: string
  contentId: string
  options: PollOption[]
  durationMinutes: number
  durationHours?: number
  endsAt: string | null
  totalVotes: number
  viewerOptionId: string | null
  closed: boolean
}

type ApiResponse<T> = { data?: T; error?: { message?: string } }

export default function SocialPoll({ contentId, locale = 'zh' }: { contentId: string; locale?: PublicLocale }) {
  const [poll, setPoll] = useState<Poll | null>(null)
  const [selectedOptionId, setSelectedOptionId] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [requiresLogin, setRequiresLogin] = useState(false)
  const [message, setMessage] = useState('')
  const [loadAttempt, setLoadAttempt] = useState(0)
  const text = {
    title: getPublicMessage(locale, 'social.poll.title'),
    vote: getPublicMessage(locale, 'social.poll.vote'),
    voting: getPublicMessage(locale, 'social.poll.voting'),
    votes: getPublicMessage(locale, 'social.poll.votes'),
    choose: getPublicMessage(locale, 'social.poll.choose'),
    closed: getPublicMessage(locale, 'social.poll.closed'),
    ends: getPublicMessage(locale, 'social.poll.ends'),
    login: getPublicMessage(locale, 'social.poll.login'),
    failed: getPublicMessage(locale, 'social.poll.failed'),
    retry: getPublicMessage(locale, 'social.poll.retry'),
    unavailable: getPublicMessage(locale, 'social.poll.unavailable'),
    loading: getPublicMessage(locale, 'social.poll.loading'),
    voteFailed: getPublicMessage(locale, 'social.poll.voteFailed'),
  }
  const dateLocale = getPublicLocaleTag(locale)
  const returnTo = '/content/' + encodeURIComponent(contentId)

  useEffect(() => {
    const controller = new AbortController()
    let cancelled = false
    const load = async () => {
      try {
        const { response, data } = await fetchJson<ApiResponse<{ poll?: Poll | null }>>(
          '/api/v1/contents/' + encodeURIComponent(contentId) + '/poll',
          { credentials: 'include', cache: 'no-store', signal: controller.signal, headers: { accept: 'application/json' } },
        )
        if (cancelled) return
        if (!response.ok || !data?.data) throw new Error(text.failed)
        const value = data.data.poll ?? null
        setPoll(value)
        setSelectedOptionId(value?.viewerOptionId ?? '')
        if (!value) setMessage(text.unavailable)
      } catch {
        if (!cancelled) setMessage(text.failed)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void load()
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [contentId, text.failed, text.unavailable, loadAttempt])

  async function vote() {
    if (!poll || busy || poll.closed || poll.viewerOptionId) return
    if (!selectedOptionId) {
      setMessage(text.choose)
      return
    }
    setBusy(true)
    setMessage('')
    setRequiresLogin(false)
    try {
      const { response, data } = await fetchJson<ApiResponse<{ poll?: Poll }>>(
        '/api/v1/contents/' + encodeURIComponent(contentId) + '/poll/votes',
        {
          method: 'POST',
          credentials: 'include',
          headers: {
            accept: 'application/json',
            'content-type': 'application/json',
            'Idempotency-Key': 'social-poll-vote:' + contentId + ':' + crypto.randomUUID(),
          },
          body: JSON.stringify({ optionId: selectedOptionId }),
        },
      )
      if (response.status === 401) {
        setRequiresLogin(true)
        setMessage('')
        return
      }
      if (!response.ok || !data?.data?.poll) {
        throw new Error(getApiErrorMessage(data, text.voteFailed))
      }
      setPoll(data.data.poll)
      setSelectedOptionId(data.data.poll.viewerOptionId ?? selectedOptionId)
      setMessage('')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : text.failed)
    } finally {
      setBusy(false)
    }
  }

  if (loading) return <section className="my-3 rounded-2xl border border-light-border p-3 dark:border-dark-border" aria-busy="true" aria-label={text.title}><p className="text-sm text-light-secondary dark:text-dark-secondary" role="status">{text.loading}</p></section>
  if (!poll) return <section className="my-3 rounded-2xl border border-light-border p-3 dark:border-dark-border" aria-label={text.title}><p className="text-sm" role="status">{message || text.failed}</p><button type="button" className="mt-2 rounded-full border border-light-border px-4 py-2 text-sm font-semibold dark:border-dark-border" onClick={() => { setMessage(''); setLoading(true); setLoadAttempt(current => current + 1) }}>{text.retry}</button></section>
  const showResults = Boolean(poll.viewerOptionId || poll.closed)
  const endsAt = poll.endsAt && Number.isFinite(Date.parse(poll.endsAt))
    ? new Date(poll.endsAt).toLocaleString(dateLocale)
    : null

  return (
    <section className="my-3 rounded-2xl border border-light-border p-3 dark:border-dark-border" aria-label={text.title}>
      <h3 className="mb-3 text-sm font-bold">{text.title}</h3>
      <div className="flex flex-col gap-2">
        {poll.options.map((option) => {
          const percentage = poll.totalVotes > 0 ? Math.round(option.votes / poll.totalVotes * 100) : 0
          const isSelected = selectedOptionId === option.optionId
          const isViewerVote = poll.viewerOptionId === option.optionId
          return (
            <div key={option.optionId}>
              {showResults ? (
                <div className="mb-1 flex items-center justify-between gap-3 text-sm">
                  <span className="font-medium">{option.text}{isViewerVote ? ' ✓' : ''}</span>
                  <span className="shrink-0 text-light-secondary dark:text-dark-secondary">{percentage}% · {option.votes} {text.votes}</span>
                </div>
              ) : (
                <button
                  type="button"
                  className={'w-full rounded-full border px-3 py-2 text-left text-sm font-semibold transition ' + (isSelected ? 'border-main-accent bg-main-accent/10' : 'border-light-border hover:bg-light-primary/10 dark:border-dark-border dark:hover:bg-dark-primary/10')}
                  aria-pressed={isSelected}
                  disabled={busy || poll.closed}
                  onClick={() => { setSelectedOptionId(option.optionId); setMessage('') }}
                >
                  {option.text}
                </button>
              )}
              {showResults ? (
                <div className="h-1.5 overflow-hidden rounded-full bg-light-border dark:bg-dark-border" aria-hidden="true">
                  <div className="h-full rounded-full bg-main-accent" style={{ width: percentage + '%' }} />
                </div>
              ) : null}
            </div>
          )
        })}
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-light-secondary dark:text-dark-secondary">
        <span>{poll.totalVotes.toLocaleString(dateLocale)} {text.votes}</span>
        {poll.closed
          ? <span>{text.closed}</span>
          : endsAt ? <time dateTime={poll.endsAt ?? undefined}>{text.ends}: {endsAt}</time> : null}
      </div>
      {!showResults && !poll.closed ? (
        <div className="mt-3">
          <button type="button" className="rounded-full bg-main-accent px-5 py-2 text-sm font-bold text-white disabled:opacity-50" disabled={busy || !selectedOptionId} onClick={() => void vote()}>
            {busy ? text.voting : text.vote}
          </button>
        </div>
      ) : null}
      {requiresLogin ? (
        <p className="mt-2 text-sm"><Link className="font-bold text-main-accent underline" href={'/login?returnTo=' + encodeURIComponent(returnTo)}>{text.login}</Link></p>
      ) : null}
      {message ? <p className="mt-2 text-sm" role="status">{message}</p> : null}
    </section>
  )
}
