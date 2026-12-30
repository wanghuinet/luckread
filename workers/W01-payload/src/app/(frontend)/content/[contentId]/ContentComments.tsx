'use client'

import Image from 'next/image'
import Link from 'next/link'
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react'

import { fetchJson, getApiErrorMessage } from '../../../../lib/client-api.js'
import { getCachedPublicProfile, type PublicProfile } from '../../../../lib/social-post-profile-cache.js'
import { getPublicLocaleTag, getPublicMessage, type PublicLocale } from '../../i18n/public-locale'
import DiscussionThread from './DiscussionThread'
import { resolveCommentPagePagination } from './comment-pagination'
import SocialMentionText, { type SocialMentionReference } from '../../../../components/SocialMentionText.js'

type CommentItem = {
  id: string
  contentId: string
  authorUserId: string
  parentId: string | null
  body: string
  state: 'PENDING' | 'PUBLISHED' | 'REJECTED'
  depth: number
  createdAt: string
  updatedAt: string
  mentions?: SocialMentionReference[]
  likedByViewer?: boolean
}

type CommentPage = {
  items: CommentItem[]
  nextCursor: string | null
  hasMore: boolean
}

export default function ContentComments({
  contentId,
  viewerUserId,
  interactionRestricted = false,
  locale = 'en',
}: {
  contentId: string
  viewerUserId: string | null
  interactionRestricted?: boolean
  locale?: PublicLocale
}) {
  const dateLocale = getPublicLocaleTag(locale)
  const [comments, setComments] = useState<CommentItem[]>([])
  const [commentProfiles, setCommentProfiles] = useState<Record<string, PublicProfile>>({})
  const [cursor, setCursor] = useState<string | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [body, setBody] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [replyingTo, setReplyingTo] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const [likedComments, setLikedComments] = useState<Record<string, boolean>>({})
  const [likingCommentId, setLikingCommentId] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editBody, setEditBody] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [reportingCommentId, setReportingCommentId] = useState<string | null>(null)
  const [reportReasonCode, setReportReasonCode] = useState('ABUSE')
  const [reportBusy, setReportBusy] = useState(false)
  const commentsRequestRef = useRef<AbortController | null>(null)
  const commentsRequestIdRef = useRef(0)
  const requestedCommentCursorsRef = useRef(new Set<string>())

  const loadComments = useCallback(async (nextCursor: string | null = null) => {
    if (nextCursor && requestedCommentCursorsRef.current.has(nextCursor)) {
      setCursor(null)
      setHasMore(false)
      setMessage(getPublicMessage(locale, 'content.comments.loadError'))
      return
    }
    if (!nextCursor) requestedCommentCursorsRef.current.clear()
    else requestedCommentCursorsRef.current.add(nextCursor)
    commentsRequestRef.current?.abort()
    const requestId = ++commentsRequestIdRef.current
    const controller = new AbortController()
    commentsRequestRef.current = controller
    if (nextCursor) setLoadingMore(true)
    else setLoading(true)
    try {
      const params = new URLSearchParams({ limit: '20' })
      if (nextCursor) params.set('cursor', nextCursor)
      const { response, data } = await fetchJson<{ data?: CommentPage; error?: { message?: string } }>(
        '/api/v1/contents/' + encodeURIComponent(contentId) + '/comments?' + params.toString(),
        {
          headers: { accept: 'application/json' },
          cache: 'no-store',
          signal: controller.signal,
        },
      )
      if (!response.ok || !data?.data) {
        throw new Error(getApiErrorMessage(data, getPublicMessage(locale, 'content.comments.loadError')))
      }
      const page = data.data as CommentPage
      if (requestId !== commentsRequestIdRef.current) return
      const pageLikeState = Object.fromEntries(
        page.items.map((item) => [item.id, item.likedByViewer === true]),
      )
      setLikedComments((current) => nextCursor ? { ...current, ...pageLikeState } : pageLikeState)
      setComments((current) => {
        if (!nextCursor) return page.items
        const existingIds = new Set(current.map((item) => item.id))
        return [...current, ...page.items.filter((item) => !existingIds.has(item.id))]
      })
      const pagination = resolveCommentPagePagination({
        requestedCursor: nextCursor,
        nextCursor: page.nextCursor,
        hasMore: page.hasMore,
        requestedCursors: requestedCommentCursorsRef.current,
      })
      setCursor(pagination.nextCursor)
      setHasMore(pagination.hasMore)
      if (pagination.repeatedCursor) setMessage(getPublicMessage(locale, 'content.comments.loadError'))
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return
      if (requestId !== commentsRequestIdRef.current) return
      if (nextCursor) requestedCommentCursorsRef.current.delete(nextCursor)
      setMessage(error instanceof Error ? error.message : getPublicMessage(locale, 'content.comments.loadError'))
    } finally {
      if (requestId !== commentsRequestIdRef.current) return
      commentsRequestRef.current = null
      setLoading(false)
      setLoadingMore(false)
    }
  }, [contentId, getPublicMessage(locale, 'content.comments.loadError')])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadComments()
    }, 0)
    return () => {
      window.clearTimeout(timer)
      commentsRequestRef.current?.abort()
      commentsRequestRef.current = null
      commentsRequestIdRef.current += 1
    }
  }, [loadComments])

  useEffect(() => {
    let active = true
    const authorIds = [...new Set(comments.map((comment) => comment.authorUserId).filter(Boolean))]
    if (authorIds.length === 0) return () => { active = false }

    void Promise.all(authorIds.map(async (authorId) => {
      try {
        return [authorId, await getCachedPublicProfile(authorId)] as const
      } catch {
        return [authorId, null] as const
      }
    })).then((results) => {
      if (!active) return
      const resolved: Record<string, PublicProfile> = {}
      for (const [authorId, profile] of results) {
        if (profile) resolved[authorId] = profile
      }
      if (Object.keys(resolved).length > 0) {
        setCommentProfiles((current) => ({ ...current, ...resolved }))
      }
    })

    return () => { active = false }
  }, [comments])




  async function toggleCommentLike(comment: CommentItem) {
    if (likingCommentId) return
    setLikingCommentId(comment.id)
    setMessage('')
    try {
      const { response: statusResponse, data: statusData } = await fetchJson<{ data?: { liked?: boolean }; error?: { message?: string } }>(
        '/api/v1/interactions/likes?targetType=comment&targetId=' + encodeURIComponent(comment.id),
        {
          credentials: 'include',
          headers: { accept: 'application/json' },
          cache: 'no-store',
        },
      )

      if (statusResponse.status === 401) {
        const returnTo = window.location.pathname + window.location.search + window.location.hash
        window.location.assign('/login?returnTo=' + encodeURIComponent(returnTo))
        return
      }

      if (!statusResponse.ok || typeof statusData?.data?.liked !== 'boolean') {
        setMessage(statusData?.data ? (getPublicMessage(locale, 'content.comments.likeStatusFailed')) : getPublicMessage(locale, 'content.comments.like')Error)
        return
      }

      const liked = statusData.data.liked
      const method = liked ? 'DELETE' : 'POST'
      const { response, data } = await fetchJson<{ error?: { message?: string } }>('/api/v1/comments/' + encodeURIComponent(comment.id) + '/likes', {
        method,
        credentials: 'include',
        headers: {
          accept: 'application/json',
          'Idempotency-Key': 'social-comment-like:' + crypto.randomUUID(),
        },
      })

      if (response.status === 401) {
        const returnTo = window.location.pathname + window.location.search + window.location.hash
        window.location.assign('/login?returnTo=' + encodeURIComponent(returnTo))
        return
      }
      if (!response.ok && response.status !== 204) {
        setMessage(getApiErrorMessage(data, getPublicMessage(locale, 'content.comments.like')Error))
        return
      }

      setLikedComments((current) => ({ ...current, [comment.id]: !liked }))
    } catch {
      setMessage(getPublicMessage(locale, 'content.comments.networkError'))
    } finally {
      setLikingCommentId(null)
    }
  }

  async function deleteComment(comment: CommentItem) {
    if (deletingId || comment.authorUserId !== viewerUserId) return
    setDeletingId(comment.id)
    setMessage('')
    try {
      const { response, data } = await fetchJson<{ error?: { code?: string; message?: string } }>(
        '/api/v1/comments/' + encodeURIComponent(comment.id),
        {
          method: 'DELETE',
          credentials: 'include',
          headers: {
            accept: 'application/json',
            'Idempotency-Key': 'social-comment-delete:' + crypto.randomUUID(),
          },
        },
      )
      if (response.status === 401) {
        const returnTo = window.location.pathname + window.location.search + window.location.hash
        window.location.assign('/login?returnTo=' + encodeURIComponent(returnTo))
        return
      }
      if (!response.ok) {
        setMessage(
          data?.error?.code === 'COMMENT_HAS_REPLIES'
            ? getPublicMessage(locale, 'content.comments.tooManyReplies')
            : getApiErrorMessage(data, getPublicMessage(locale, 'content.comments.delete')Error),
        )
        return
      }
      setComments((current) => current.filter((item) => item.id !== comment.id))
    } catch {
      setMessage(getPublicMessage(locale, 'content.comments.networkError'))
    } finally {
      setDeletingId(null)
    }
  }

  async function updateComment(comment: CommentItem) {
    if (savingEdit || comment.authorUserId !== viewerUserId || !editBody.trim()) return
    setSavingEdit(true)
    setMessage('')
    try {
      const { response, data } = await fetchJson<{ data?: CommentItem; error?: { message?: string } }>(
        '/api/v1/comments/' + encodeURIComponent(comment.id),
        {
          method: 'PATCH',
          credentials: 'include',
          headers: {
            accept: 'application/json',
            'content-type': 'application/json',
            'Idempotency-Key': 'social-comment-update:' + crypto.randomUUID(),
            'If-Match': '"' + comment.updatedAt + '"',
          },
          body: JSON.stringify({ body: editBody.trim() }),
        },
      )
      if (response.status === 401) {
        const returnTo = window.location.pathname + window.location.search + window.location.hash
        window.location.assign('/login?returnTo=' + encodeURIComponent(returnTo))
        return
      }
      if (response.status === 412) {
        setMessage(getPublicMessage(locale, 'content.comments.conflict'))
        return
      }
      if (!response.ok || !data?.data) {
        setMessage(getApiErrorMessage(data, getPublicMessage(locale, 'content.comments.updateError')))
        return
      }
      const updated = data.data as CommentItem
      setComments((current) => current.map((item) => item.id === updated.id ? updated : item))
      setEditingId(null)
      setEditBody('')
    } catch {
      setMessage(getPublicMessage(locale, 'content.comments.networkError'))
    } finally {
      setSavingEdit(false)
    }
  }

  function openCommentReport(comment: CommentItem) {
    if (comment.authorUserId === viewerUserId) return
    if (!viewerUserId) {
      const returnTo = window.location.pathname + window.location.search + window.location.hash
      window.location.assign('/login?returnTo=' + encodeURIComponent(returnTo))
      return
    }
    setMessage('')
    setReportReasonCode('ABUSE')
    setReportingCommentId(comment.id)
  }

  async function submitCommentReport() {
    const commentId = reportingCommentId
    if (!commentId || reportBusy || !reportReasonCode.trim()) return
    if (!viewerUserId) {
      const returnTo = window.location.pathname + window.location.search + window.location.hash
      window.location.assign('/login?returnTo=' + encodeURIComponent(returnTo))
      return
    }

    setReportBusy(true)
    setMessage('')
    try {
      const { response, data } = await fetchJson<{ data?: { status?: string }; error?: { message?: string } }>('/api/v1/reports', {
        method: 'POST',
        credentials: 'include',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          'Idempotency-Key': 'report:comment:' + commentId + ':' + crypto.randomUUID(),
        },
        body: JSON.stringify({ targetType: 'comment', targetId: commentId, reasonCode: reportReasonCode }),
      })
      if (response.status === 401) {
        const returnTo = window.location.pathname + window.location.search + window.location.hash
        window.location.assign('/login?returnTo=' + encodeURIComponent(returnTo))
        return
      }
      if (!response.ok || !data?.data) {
        throw new Error(getApiErrorMessage(data, getPublicMessage(locale, 'content.comments.reportFailed')))
      }
      setReportingCommentId(null)
      setMessage(data.data.status === 'DEDUPLICATED'
        ? (getPublicMessage(locale, 'content.comments.reportDuplicate'))
        : (getPublicMessage(locale, 'content.comments.reportSubmitted')))
    } catch (error) {
      setMessage(error instanceof Error
        ? error.message
        : (getPublicMessage(locale, 'content.comments.reportFailed')))
    } finally {
      setReportBusy(false)
    }
  }

  async function submitComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!body.trim() || submitting) return
    setSubmitting(true)
    setMessage('')
    const idempotencyKey = crypto.randomUUID()
    try {
      const { response, data } = await fetchJson<{ data?: CommentItem; error?: { message?: string } }>(
        '/api/v1/contents/' + encodeURIComponent(contentId) + '/comments',
        {
          method: 'POST',
          credentials: 'include',
          headers: {
            accept: 'application/json',
            'content-type': 'application/json',
            'Idempotency-Key': idempotencyKey,
          },
          body: JSON.stringify({ body: body.trim(), parentId: replyingTo }),
        },
      )
      if (response.status === 401) {
        const returnTo = window.location.pathname + window.location.search + window.location.hash
        window.location.assign('/login?returnTo=' + encodeURIComponent(returnTo))
        return
      }
      if (!response.ok || !data?.data) {
        setMessage(getApiErrorMessage(data, getPublicMessage(locale, 'content.comments.submit')Error))
        return
      }
      const created = data.data as CommentItem
      setComments((current) => [...current, created])
      setBody('')
      setReplyingTo(null)
    } catch {
      setMessage(getPublicMessage(locale, 'content.comments.networkError'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <section className="content-comments" aria-labelledby="content-comments-heading">
      <div className="content-comments-heading">
        <h2 id="content-comments-heading">{getPublicMessage(locale, 'content.comments.title')}</h2>
      </div>

      {!interactionRestricted ? (
        <form className="content-comment-form" onSubmit={submitComment}>
        <label htmlFor="content-comment-body">{getPublicMessage(locale, 'content.comments.formLabel')}</label>
        <textarea
          id="content-comment-body"
          maxLength={10000}
          onChange={(event) => setBody(event.target.value)}
          placeholder={replyingTo ? getPublicMessage(locale, 'content.comments.replyPlaceholder') : getPublicMessage(locale, 'content.comments.commentPlaceholder')}
          rows={4}
          value={body}
        />
        <div className="content-comment-form-actions">
          <span>{body.length}/10000</span>
          {replyingTo ? (
            <button disabled={submitting} onClick={() => { setReplyingTo(null); setBody('') }} type="button">{getPublicMessage(locale, 'content.comments.cancelReply')}</button>
          ) : null}
          <button disabled={!body.trim() || submitting} type="submit">
            {submitting ? getPublicMessage(locale, 'content.comments.submitting') : getPublicMessage(locale, 'content.comments.submit')}
          </button>
          </div>
        </form>
      ) : (
        <p className="content-comment-message" role="status">{getPublicMessage(locale, 'content.comments.restricted')}</p>
      )}

      {message && !reportingCommentId ? <p className="content-comment-message" role="status">{message}</p> : null}

      {loading ? (
        <p className="content-comment-state" role="status">{getPublicMessage(locale, 'content.comments.loading')}</p>
      ) : comments.length === 0 ? (
        <p className="content-comment-state">{getPublicMessage(locale, 'content.comments.empty')}</p>
      ) : (
        <DiscussionThread
          comments={comments}
          renderComment={(comment) => (
            <article className="content-comment-item" key={comment.id} style={{ marginInlineStart: Math.min(comment.depth, 3) * 24 }}>
              {(() => {
                const authorProfile = commentProfiles[comment.authorUserId]
                const authorName = authorProfile?.displayName?.trim() || authorProfile?.username?.trim() || getPublicMessage(locale, 'content.comments.reader')
                const authorHref = authorProfile?.id
                  ? '/users/' + encodeURIComponent(authorProfile.id)
                  : '/users/' + encodeURIComponent(comment.authorUserId)
                const authorInitial = authorName.slice(0, 1).toUpperCase() || 'L'
                return (
                  <header className="flex items-center gap-2">
                    <Link
                      aria-label={authorName}
                      className="grid h-8 w-8 shrink-0 place-items-center overflow-hidden rounded-full bg-main-sidebar-background text-xs font-bold text-main-accent"
                      href={authorHref}
                    >
                      {authorProfile?.avatar?.trim()
                        ? <Image alt="" className="h-8 w-8 rounded-full object-cover" height={32} loading="lazy" src={authorProfile.avatar} unoptimized width={32} />
                        : authorInitial}
                    </Link>
                    <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                      <Link className="font-bold hover:underline" href={authorHref}>{authorName}</Link>
                      {authorProfile?.username?.trim() ? (
                        <span className="text-sm text-light-secondary dark:text-dark-secondary">@{authorProfile.username.trim()}</span>
                      ) : null}
                      <time className="text-xs text-light-secondary dark:text-dark-secondary" dateTime={comment.createdAt}>
                        {new Date(comment.createdAt).toLocaleString(dateLocale, { hour12: false })}
                      </time>
                    </div>
                  </header>
                )
              })()}
              {editingId === comment.id ? (
                <div className="content-comment-form">
                  <label htmlFor={'content-comment-edit-' + comment.id}>{getPublicMessage(locale, 'content.comments.editComment')}</label>
                  <textarea
                    id={'content-comment-edit-' + comment.id}
                    maxLength={10000}
                    onChange={(event) => setEditBody(event.target.value)}
                    rows={4}
                    value={editBody}
                  />
                  <div className="content-comment-form-actions">
                    <span>{editBody.length}/10000</span>
                    <button
                      disabled={savingEdit}
                      onClick={() => {
                        setEditingId(null)
                        setEditBody('')
                      }}
                      type="button"
                    >
                      {getPublicMessage(locale, 'content.comments.cancel')}
                    </button>
                    <button
                      disabled={!editBody.trim() || savingEdit}
                      onClick={() => void updateComment(comment)}
                      type="button"
                    >
                      {savingEdit ? getPublicMessage(locale, 'content.comments.saving') : getPublicMessage(locale, 'content.comments.save')}
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <p className="whitespace-pre-wrap break-words">
                    <SocialMentionText text={comment.body} mentions={comment.mentions ?? []} />
                  </p>
                  {!interactionRestricted ? (
                    <button
                      className="content-comment-reply"
                      disabled={likingCommentId === comment.id}
                      onClick={() => void toggleCommentLike(comment)}
                      type="button"
                    >
                      {likingCommentId === comment.id
                        ? getPublicMessage(locale, 'content.comments.processing')
                        : likedComments[comment.id]
                          ? getPublicMessage(locale, 'content.comments.liked')
                          : getPublicMessage(locale, 'content.comments.like')}
                    </button>
                  ) : null}
                  {comment.authorUserId === viewerUserId ? (
                    <button
                      className="content-comment-reply"
                      onClick={() => {
                        setEditingId(comment.id)
                        setEditBody(comment.body)
                        setReplyingTo(null)
                        setMessage('')
                      }}
                      type="button"
                    >
                      {getPublicMessage(locale, 'content.comments.edit')}
                    </button>
                  ) : null}
                  {comment.authorUserId !== viewerUserId ? (
                    <button
                      className="content-comment-reply"
                      disabled={reportBusy}
                      onClick={() => openCommentReport(comment)}
                      type="button"
                    >
                      {getPublicMessage(locale, 'content.comments.report')}
                    </button>
                  ) : null}
                  {comment.authorUserId === viewerUserId ? (
                    <button
                      className="content-comment-reply"
                      disabled={deletingId === comment.id}
                      onClick={() => void deleteComment(comment)}
                      type="button"
                    >
                      {deletingId === comment.id ? getPublicMessage(locale, 'content.comments.deleting') : getPublicMessage(locale, 'content.comments.delete')}
                    </button>
                  ) : null}
                  {!interactionRestricted && comment.depth < 3 ? (
                    <button
                      className="content-comment-reply"
                      onClick={() => {
                        setReplyingTo(comment.id)
                        setBody('')
                        setMessage('')
                      }}
                      type="button"
                    >
                      {getPublicMessage(locale, 'content.comments.reply')}
                    </button>
                  ) : null}
                </>
              )}
            </article>
          )}
        />
      )}

      {hasMore ? (
        <button
          className="content-comments-load-more"
          disabled={loadingMore}
          onClick={() => void loadComments(cursor)}
          type="button"
        >
          {loadingMore ? getPublicMessage(locale, 'content.comments.moreLoading') : getPublicMessage(locale, 'content.comments.more')}
        </button>
      ) : null}

      {reportingCommentId ? (
        <div
          className="fixed inset-0 z-[110] flex items-center justify-center bg-black/50 px-4 py-8"
          onClick={(event) => {
            if (event.target === event.currentTarget && !reportBusy) setReportingCommentId(null)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && !reportBusy) setReportingCommentId(null)
          }}
        >
          <section
            aria-labelledby="comment-report-title"
            aria-modal="true"
            autoFocus
            className="w-full max-w-md rounded-2xl border border-light-border bg-main-background p-5 text-light-primary shadow-xl dark:border-dark-border dark:text-dark-primary"
            role="dialog"
            tabIndex={-1}
          >
            <h2 className="text-lg font-bold" id="comment-report-title">
              {getPublicMessage(locale, 'content.comments.reportComment')}
            </h2>
            <p className="mt-2 text-sm text-light-secondary dark:text-dark-secondary">
              {getPublicMessage(locale, 'content.comments.reportDescription')}
            </p>
            {comments.find((comment) => comment.id === reportingCommentId) ? (
              <blockquote className="mt-3 line-clamp-3 rounded-xl bg-main-sidebar-background px-3 py-2 text-sm">
                {comments.find((comment) => comment.id === reportingCommentId)?.body}
              </blockquote>
            ) : null}
            <fieldset className="mt-4 flex flex-col gap-2">
              <legend className="sr-only">
                {getPublicMessage(locale, 'content.comments.reportReason')}
              </legend>
              {[
                { value: 'SPAM', label: getPublicMessage(locale, 'content.comments.reasonSpam') },
                { value: 'ABUSE', label: getPublicMessage(locale, 'content.comments.reasonAbuse') },
                { value: 'IMPERSONATION', label: getPublicMessage(locale, 'content.comments.reasonImpersonation') },
                { value: 'COPYRIGHT', label: getPublicMessage(locale, 'content.comments.reasonCopyright') },
                { value: 'OTHER', label: getPublicMessage(locale, 'content.comments.reasonOther') },
              ].map((reason) => (
                <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-3 hover:bg-light-primary/10 dark:hover:bg-dark-primary/10" key={reason.value}>
                  <input
                    checked={reportReasonCode === reason.value}
                    className="h-4 w-4 accent-main-accent"
                    name="comment-report-reason"
                    onChange={() => setReportReasonCode(reason.value)}
                    type="radio"
                    value={reason.value}
                  />
                  <span className="text-sm">{reason.label}</span>
                </label>
              ))}
            </fieldset>
            {message ? (
              <p className="mt-3 text-sm text-light-secondary dark:text-dark-secondary" role="status">{message}</p>
            ) : null}
            <div className="mt-5 flex justify-end gap-3">
              <button
                className="content-comment-reply"
                disabled={reportBusy}
                onClick={() => setReportingCommentId(null)}
                type="button"
              >
                {getPublicMessage(locale, 'content.comments.cancel')}
              </button>
              <button
                className="rounded-full bg-main-accent px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
                disabled={reportBusy || !reportReasonCode}
                onClick={() => void submitCommentReport()}
                type="button"
              >
                {reportBusy
                  ? (getPublicMessage(locale, 'content.comments.submittingReport'))
                  : (getPublicMessage(locale, 'content.comments.submitReport'))}
              </button>
            </div>
          </section>
        </div>
      ) : null}
    </section>
  )
}
