"use client"

import Link from 'next/link'
import { memo, useEffect, useRef, useState } from 'react'

import { fetchJson, getApiErrorMessage } from '../../../../lib/client-api.js'
import { getSharedFollowRelationship } from '../../../../lib/social-follow-request-coalescer.js'
import { buildPublicContentHref } from '../../../../lib/public-content-url.js'
import { getCachedPublicProfile, type PublicProfile } from '../../../../lib/social-post-profile-cache.js'
import { resolveSocialPostMedia } from '../../../../lib/social-post-media.js'
import { getSharedViewerRequest } from '../../../../lib/viewer-request-coalescer.js'
import { getSharedSocialSummary } from '../../../../lib/social-summary-request-coalescer.js'
import { observeTimelineCard } from '../../../../lib/timeline-card-visibility.js'
import SocialPoll from './SocialPoll'
import QuotePostRelationshipPreview from './QuotePostRelationshipPreview'
import { getPublicLocaleTag, getPublicMessage, type PublicLocale } from '../../i18n/public-locale'

/**
 * UI structure adapted from ccrsxx/twitter-clone's Tweet, TweetStats and user
 * components (MIT). The default LuckRead content-card surface remains available; the
 * X timeline presentation uses LuckRead W01/W05 APIs for all reads and mutations.
 */
type ContentDetail = {
  id?: string
  creatorId?: string | null
  state?: string
  version?: number
  etag?: string
  createdAt?: string
  updatedAt?: string
}

type SocialSummary = {
  data?: {
    counts?: { likes?: number; favorites?: number; comments?: number; shares?: number; reposts?: number }
    viewer?: { liked?: boolean; favorited?: boolean; reposted?: boolean } | null
    pinned?: boolean
  }
  error?: { message?: string }
}

type ApiResponse<T> = {
  data?: T
  error?: { message?: string }
}


type TimelineIconName = 'reply' | 'repost' | 'like' | 'bookmark' | 'share' | 'more' | 'pin'

function TimelineIcon({ name, filled = false }: { name: TimelineIconName; filled?: boolean }) {
  if (name === 'more') {
    return <svg aria-hidden="true" className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.7" /><circle cx="12" cy="12" r="1.7" /><circle cx="19" cy="12" r="1.7" /></svg>
  }
  const paths: Record<Exclude<TimelineIconName, 'more'>, string> = {
    reply: 'M21 11.5a8.5 8.5 0 0 1-8.5 8.5H4l-1 2v-6.5A8.5 8.5 0 1 1 21 11.5Z',
    repost: 'M17 1l4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 23l-4-4 4-4m14-1v2a4 4 0 0 1-4 4H3',
    like: 'M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78L12 21.23l8.84-8.84a5.5 5.5 0 0 0 0-7.78Z',
    bookmark: 'M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1Z',
    share: 'M18 8a3 3 0 1 0-2.83-4L8.7 7.74a3.5 3.5 0 1 0 0 8.52l6.47 3.74A3 3 0 1 0 16.5 18l-6.47-3.74a3.5 3.5 0 0 0 0-4.52L16.5 6A3 3 0 0 0 18 8Z',
    pin: 'M16 3l5 5-3 1-4 4-1 5-2-2-2-2-2-2-2-2 5-1 4-4 0-2Z',
  }
  return <svg aria-hidden="true" className="h-5 w-5" viewBox="0 0 24 24" fill={filled && (name === 'like' || name === 'bookmark') ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>
}

type ContentMediaWarning = 'NUDITY' | 'VIOLENCE' | 'SENSITIVE'

const POST_CARD_MESSAGES = {
  "sensitiveNudity": "social.postCard.sensitiveNudity",
  "sensitiveViolence": "social.postCard.sensitiveViolence",
  "sensitiveEvents": "social.postCard.sensitiveEvents",
  "sensitiveMediaTitle": "social.postCard.sensitiveMediaTitle",
  "warningPrefix": "social.postCard.warningPrefix",
  "viewMedia": "social.postCard.viewMedia",
  "likeFailed": "social.postCard.likeFailed",
  "repostFailed": "social.postCard.repostFailed",
  "reposted": "social.postCard.reposted",
  "repostRemoved": "social.postCard.repostRemoved",
  "bookmarkFailed": "social.postCard.bookmarkFailed",
  "followFailed": "social.postCard.followFailed",
  "followingCreator": "social.postCard.followingCreator",
  "unfollowedCreator": "social.postCard.unfollowedCreator",
  "postStateUpdateFailed": "social.postCard.postStateUpdateFailed",
  "editConfirm": "social.postCard.editConfirm",
  "editUnavailable": "social.postCard.editUnavailable",
  "editOfflineNextStep": "social.postCard.editOfflineNextStep",
  "deleteConfirm": "social.postCard.deleteConfirm",
  "deleteFailed": "social.postCard.deleteFailed",
  "reportFailed": "social.postCard.reportFailed",
  "reportDuplicate": "social.postCard.reportDuplicate",
  "reportSubmitted": "social.postCard.reportSubmitted",
  "pinFailed": "social.postCard.pinFailed",
  "pinnedToProfile": "social.postCard.pinnedToProfile",
  "removedFromProfile": "social.postCard.removedFromProfile",
  "shareLinkFailed": "social.postCard.shareLinkFailed",
  "shareOpened": "social.postCard.shareOpened",
  "shareCopied": "social.postCard.shareCopied",
  "clipboardFallback": "social.postCard.clipboardFallback",
  "pinned": "social.postCard.pinned",
  "postActions": "social.postCard.postActions",
  "morePostActions": "social.postCard.morePostActions",
  "working": "social.postCard.working",
  "unfollow": "social.postCard.unfollow",
  "followCreator": "social.postCard.followCreator",
  "unpinFromProfile": "social.postCard.unpinFromProfile",
  "pinToProfile": "social.postCard.pinToProfile",
  "editPost": "social.postCard.editPost",
  "deleting": "social.postCard.deleting",
  "deletePost": "social.postCard.deletePost",
  "quotePost": "social.postCard.quotePost",
  "reporting": "social.postCard.reporting",
  "reportPost": "social.postCard.reportPost",
  "closeMenu": "social.postCard.closeMenu",
  "postMedia": "social.postCard.postMedia",
  "replyOrDiscuss": "social.postCard.replyOrDiscuss",
  "undoRepost": "social.postCard.undoRepost",
  "repost": "social.postCard.repost",
  "unlike": "social.postCard.unlike",
  "like": "social.postCard.like",
  "removeBookmark": "social.postCard.removeBookmark",
  "bookmark": "social.postCard.bookmark",
  "sharePost": "social.postCard.sharePost",
  "share": "social.postCard.share",
  "shareLink": "social.postCard.shareLink",
  "openDiscussion": "social.postCard.openDiscussion",
  "openReplies": "social.postCard.openReplies",
  "discuss": "social.postCard.discuss",
  "liked": "social.postCard.liked",
  "likesPrefix": "social.postCard.likesPrefix",
  "reposting": "social.postCard.reposting",
  "saving": "social.postCard.saving",
  "saved": "social.postCard.saved",
  "sharing": "social.postCard.sharing",
  "more": "social.postCard.more",
  "reportTitle": "social.postCard.reportTitle",
  "reportDescription": "social.postCard.reportDescription",
  "reportReason": "social.postCard.reportReason",
  "reasonAbuse": "social.postCard.reasonAbuse",
  "reasonSpam": "social.postCard.reasonSpam",
  "reasonImpersonation": "social.postCard.reasonImpersonation",
  "reasonCopyright": "social.postCard.reasonCopyright",
  "reasonOther": "social.postCard.reasonOther",
  "cancel": "social.postCard.cancel",
  "submittingReport": "social.postCard.submittingReport",
  "submitReport": "social.postCard.submitReport"
} as const

function SensitiveMediaNotice({
  warning,
  locale,
  onReveal,
}: {
  warning: ContentMediaWarning
  locale: PublicLocale
  onReveal: () => void
}) {
    const category = warning === 'NUDITY'
    ? getPublicMessage(locale, 'social.postCard.sensitiveNudity')
    : warning === 'VIOLENCE'
      ? getPublicMessage(locale, 'social.postCard.sensitiveViolence')
      : getPublicMessage(locale, 'social.postCard.sensitiveEvents')
  return (
    <div className="mt-3 flex min-h-[220px] flex-col items-center justify-center gap-3 rounded-2xl border border-light-border bg-neutral-900 px-6 py-8 text-center text-white dark:border-dark-border">
      <span aria-hidden="true" className="text-2xl">⚠</span>
      <strong className="text-base font-semibold">
        {getPublicMessage(locale, 'social.postCard.sensitiveMediaTitle')}
      </strong>
      <p className="max-w-sm text-sm leading-5 text-neutral-300">
        {getPublicMessage(locale, 'social.postCard.warningPrefix')}{category}
      </p>
      <button
        className="rounded-full border border-neutral-500 px-5 py-2 text-sm font-semibold text-white transition hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        onClick={onReveal}
        type="button"
      >
        {getPublicMessage(locale, 'social.postCard.viewMedia')}
      </button>
    </div>
  )
}

type Props = {
  contentId: string
  slug?: string
  title: string
  creatorId?: string | null
  /** Batched public author projection from the W01 content-list adapter. */
  author?: PublicProfile | null
  coverRef?: string | null
  mediaRefs?: string[]
  mediaWarning?: ContentMediaWarning | null
  createdAt?: string
  updatedAt?: string
  presentation?: 'content' | 'x-timeline'
  locale?: PublicLocale
  onBookmarkChanged?: (bookmarked: boolean) => void
  onPinChanged?: (contentId: string, pinned: boolean) => void
}

function LuckReadSocialPostCard({
  contentId,
  slug,
  title,
  creatorId,
  author,
  coverRef,
  mediaRefs,
  mediaWarning = null,
  createdAt,
  updatedAt,
  presentation = 'content',
  locale = 'en',
  onBookmarkChanged,
  onPinChanged,
}: Props) {
  const [profile, setProfile] = useState<PublicProfile | null>(null)
  const [resolvedCreatorId, setResolvedCreatorId] = useState<string | null>(creatorId ?? null)
  const [viewerUserId, setViewerUserId] = useState<string | null>(null)
  const [contentState, setContentState] = useState<string | null>(null)
  const [contentVersion, setContentVersion] = useState<number | null>(null)
  const [contentEtag, setContentEtag] = useState<string | null>(null)
  const [following, setFollowing] = useState(false)
  const [followRestricted, setFollowRestricted] = useState(false)
  const [followBusy, setFollowBusy] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [ownerActionBusy, setOwnerActionBusy] = useState(false)
  const [isDeleted, setIsDeleted] = useState(false)
  const [postTimestamp, setPostTimestamp] = useState(createdAt || updatedAt || '')
  const [liked, setLiked] = useState(false)
  const [likeCount, setLikeCount] = useState<number | null>(null)
  const [commentCount, setCommentCount] = useState<number | null>(null)
  const [likeStateLoading, setLikeStateLoading] = useState(true)
  const [likeBusy, setLikeBusy] = useState(false)
  const [bookmarked, setBookmarked] = useState(false)
  const [bookmarkBusy, setBookmarkBusy] = useState(false)
  const [reposted, setReposted] = useState(false)
  const [repostCount, setRepostCount] = useState<number | null>(null)
  const [repostBusy, setRepostBusy] = useState(false)
  const [pinned, setPinned] = useState(false)
  const [pinBusy, setPinBusy] = useState(false)
  const [shareBusy, setShareBusy] = useState(false)
  const [shareLink, setShareLink] = useState<string | null>(null)
  const [reportBusy, setReportBusy] = useState(false)
  const [reportDialogOpen, setReportDialogOpen] = useState(false)
  const [reportReasonCode, setReportReasonCode] = useState('ABUSE')
  const [message, setMessage] = useState('')
  const timelineCardRef = useRef<HTMLElement | null>(null)
  const [timelineCardNearViewport, setTimelineCardNearViewport] = useState(presentation !== 'x-timeline')

  const contentHref = buildPublicContentHref({ id: contentId, slug, contentType: 'post', creator: profile || author })
  const mediaItems = resolveSocialPostMedia(mediaRefs, coverRef)
  const mediaSourceKey = JSON.stringify(mediaItems.map((media) => media.src))
  const mediaRevealKey = contentId + ':' + (mediaWarning ?? 'none') + ':' + mediaSourceKey
  const [revealedMediaKey, setRevealedMediaKey] = useState<string | null>(null)
  const mediaRevealed = !mediaWarning || revealedMediaKey === mediaRevealKey
  const singleMedia = mediaItems.length === 1 ? mediaItems[0] : undefined
  const displayedProfile = profile || author || null
  const profileName = displayedProfile?.displayName?.trim() || displayedProfile?.username || ''
  const username = displayedProfile?.username ? '@' + displayedProfile.username : ''
  const profileHref = displayedProfile?.username ? '/@' + encodeURIComponent(displayedProfile.username) : null
  const dateLocale = getPublicLocaleTag(locale)
  const t = (key: keyof typeof POST_CARD_MESSAGES) => getPublicMessage(locale, POST_CARD_MESSAGES[key])
  const isOwnPost = Boolean(viewerUserId && resolvedCreatorId && viewerUserId === resolvedCreatorId)
  const canManagePost = Boolean(
    isOwnPost &&
    contentState === 'PUBLISHED' &&
    typeof contentVersion === 'number' &&
    contentVersion > 0 &&
    contentEtag,
  )
  const formattedDate = postTimestamp && Number.isFinite(Date.parse(postTimestamp))
    ? new Date(postTimestamp).toLocaleDateString(dateLocale, { month: 'short', day: 'numeric' })
    : ''

  useEffect(() => {
    if (presentation === 'x-timeline' && !timelineCardNearViewport) return
    const controller = new AbortController()
    let cancelled = false

    const load = async () => {
      setResolvedCreatorId(creatorId ?? null)
      setViewerUserId(null)
      setContentState(null)
      setContentVersion(null)
      setContentEtag(null)
      setFollowing(false)
      setFollowRestricted(false)
      setPostTimestamp(createdAt || updatedAt || '')
      setProfile(author ?? null)
      setBookmarked(false)
      setReposted(false)
      setRepostCount(null)
      setPinned(false)
      setCommentCount(null)
      setLikeStateLoading(true)

      const detailRequest = presentation === 'x-timeline'
        ? Promise.resolve(null)
        : fetchJson<ContentDetail>(
            '/api/v1/contents/' + encodeURIComponent(contentId),
            {
              credentials: 'include',
              headers: { accept: 'application/json' },
              cache: 'no-store',
              signal: controller.signal,
            },
          )
      const viewerRequest = getSharedViewerRequest()
      const socialRequest = getSharedSocialSummary(contentId)

      const [detailResult, socialResult, viewerResult] = await Promise.allSettled([
        detailRequest,
        socialRequest,
        viewerRequest,
      ])
      if (cancelled) return

      let authorId = creatorId ?? null
      if (detailResult.status === 'fulfilled' && detailResult.value?.response.ok) {
        const detail = detailResult.value.data
        authorId = authorId || (typeof detail?.creatorId === 'string' ? detail.creatorId : null)
        setContentState(typeof detail?.state === 'string' ? detail.state : null)
        setContentVersion(typeof detail?.version === 'number' ? detail.version : null)
        setContentEtag(typeof detail?.etag === 'string' ? detail.etag : null)
        setPostTimestamp(createdAt || updatedAt || detail?.createdAt || detail?.updatedAt || '')
        setResolvedCreatorId(authorId)
      }

      let viewerId: string | null = null
      if (
        viewerResult.status === 'fulfilled' &&
        viewerResult.value.response.ok &&
        typeof viewerResult.value.data?.id === 'string'
      ) {
        viewerId = viewerResult.value.data.id
        setViewerUserId(viewerId)
      }

      if (presentation !== 'x-timeline' && authorId && viewerId && authorId !== viewerId) {
        try {
          const followResult = await getSharedFollowRelationship(authorId)
          if (!cancelled && followResult.response.ok) {
            const relationship = followResult.data?.data?.relationship
            setFollowRestricted(relationship?.blocked === true || relationship?.blockedBy === true)
            setFollowing(
              relationship?.blocked !== true &&
              relationship?.blockedBy !== true &&
              followResult.data?.data?.following === true,
            )
          }
        } catch {
          // A failed relationship lookup must not prevent viewing or reporting a public post.
        }
      }

      if (socialResult.status === 'fulfilled') {
        const result = socialResult.value
        const summary = result.data?.data
        setLiked(result.response.ok && summary?.viewer?.liked === true)
        setBookmarked(result.response.ok && summary?.viewer?.favorited === true)
        setLikeCount(result.response.ok && typeof summary?.counts?.likes === 'number'
          ? Math.max(0, summary.counts.likes)
          : null)
        setReposted(result.response.ok && summary?.viewer?.reposted === true)
        setRepostCount(result.response.ok && typeof summary?.counts?.reposts === 'number'
          ? Math.max(0, summary.counts.reposts)
          : null)
        setPinned(result.response.ok && summary?.pinned === true)
        setCommentCount(result.response.ok && typeof summary?.counts?.comments === 'number'
          ? Math.max(0, summary.counts.comments)
          : null)
      }

      if (!author && authorId) {
        try {
          const authorProfile = await getCachedPublicProfile(authorId)
          if (!cancelled) setProfile(authorProfile)
        } catch {
          // The social post remains readable if public profile metadata is unavailable.
        }
      }
      if (!cancelled) setLikeStateLoading(false)
    }

    void load().catch(() => {
      if (!cancelled) setLikeStateLoading(false)
    })

    return () => {
      cancelled = true
      controller.abort()
    }
  }, [contentId, creatorId, author, createdAt, updatedAt, slug, presentation, timelineCardNearViewport])

  useEffect(() => {
    if (presentation !== 'x-timeline') return
    const target = timelineCardRef.current
    if (!target) return
    return observeTimelineCard(target, () => setTimelineCardNearViewport(true))
  }, [presentation, contentId])

  // Timeline cards defer the heavier owner-action detail read until the user opens
  // the overflow menu. The initial feed only needs the lightweight social summary.
  useEffect(() => {
    if (presentation !== 'x-timeline' || !timelineCardNearViewport || !moreOpen) return
    const controller = new AbortController()
    let cancelled = false

    void fetchJson<ContentDetail>(
      '/api/v1/contents/' + encodeURIComponent(contentId),
      {
        credentials: 'include',
        headers: { accept: 'application/json' },
        cache: 'no-store',
        signal: controller.signal,
      },
    ).then(async ({ response, data }) => {
      if (cancelled || !response.ok) return
      const authorId = creatorId || (typeof data?.creatorId === 'string' ? data.creatorId : null)
      setResolvedCreatorId(authorId)
      setContentState(typeof data?.state === 'string' ? data.state : null)
      setContentVersion(typeof data?.version === 'number' ? data.version : null)
      setContentEtag(typeof data?.etag === 'string' ? data.etag : null)
      setPostTimestamp(createdAt || updatedAt || data?.createdAt || data?.updatedAt || '')
      if (authorId && viewerUserId && authorId !== viewerUserId) {
        try {
          const relationship = await getSharedFollowRelationship(authorId)
          if (cancelled || !relationship.response.ok) return
          const state = relationship.data?.data?.relationship
          setFollowRestricted(state?.blocked === true || state?.blockedBy === true)
          setFollowing(state?.blocked !== true && state?.blockedBy !== true && relationship.data?.data?.following === true)
        } catch {
          // The menu remains usable when relationship status cannot be loaded.
        }
      }
    }).catch(() => {
      // Detail metadata is optional until an owner-only action is requested.
    })

    return () => {
      cancelled = true
      controller.abort()
    }
  }, [presentation, timelineCardNearViewport, moreOpen, contentId, creatorId, viewerUserId, createdAt, updatedAt])

  const requireLogin = () => {
    const returnTo = window.location.pathname + window.location.search + window.location.hash
    window.location.assign('/login?returnTo=' + encodeURIComponent(returnTo))
  }

  const toggleLike = async () => {
    if (likeBusy || likeStateLoading) return
    const previousLiked = liked
    setLikeBusy(true)
    setMessage('')
    const nextLiked = !previousLiked
    setLiked(nextLiked)
    setLikeCount((current) => current === null ? null : Math.max(0, current + (nextLiked ? 1 : -1)))
    try {
      const { response, data } = await fetchJson<ApiResponse<unknown>>('/api/v1/interactions/likes', {
        method: previousLiked ? 'DELETE' : 'POST',
        credentials: 'include',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          'Idempotency-Key': 'twitter-clone-reuse-like:' + crypto.randomUUID(),
        },
        body: JSON.stringify({ targetType: 'content', targetId: contentId }),
      })
      if (response.status === 401) {
        setLiked(previousLiked)
        setLikeCount((current) => current === null ? null : Math.max(0, current + (previousLiked ? 1 : -1)))
        requireLogin()
        return
      }
      if (!response.ok && response.status !== 204) {
        throw new Error(getApiErrorMessage(data, t('likeFailed')))
      }
    } catch (cause) {
      setLiked(previousLiked)
      setLikeCount((current) => current === null ? null : Math.max(0, current + (previousLiked ? 1 : -1)))
      setMessage(cause instanceof Error
        ? cause.message
        : t('likeFailed'))
    } finally {
      setLikeBusy(false)
    }
  }

  const toggleRepost = async () => {
    if (repostBusy || likeStateLoading) return
    const previousReposted = reposted
    setRepostBusy(true)
    setMessage('')
    const nextReposted = !previousReposted
    setReposted(nextReposted)
    setRepostCount((current) => current === null ? null : Math.max(0, current + (nextReposted ? 1 : -1)))
    try {
      const { response, data } = await fetchJson<ApiResponse<unknown>>(
        '/api/v1/content/' + encodeURIComponent(contentId) + '/reposts',
        {
          method: previousReposted ? 'DELETE' : 'POST',
          credentials: 'include',
          cache: 'no-store',
          headers: {
            accept: 'application/json',
            'Idempotency-Key': 'twitter-clone-reuse-repost:' + crypto.randomUUID(),
          },
        },
      )
      if (response.status === 401) {
        setReposted(previousReposted)
        setRepostCount((current) => current === null ? null : Math.max(0, current + (previousReposted ? 1 : -1)))
        requireLogin()
        return
      }
      if (!response.ok && response.status !== 204) {
        throw new Error(getApiErrorMessage(data, t('repostFailed')))
      }
      setMessage(previousReposted ? t('repostRemoved') : t('reposted'))
    } catch (cause) {
      setReposted(previousReposted)
      setRepostCount((current) => current === null ? null : Math.max(0, current + (previousReposted ? 1 : -1)))
      setMessage(cause instanceof Error
        ? cause.message
        : t('repostFailed'))
    } finally {
      setRepostBusy(false)
    }
  }

  const toggleBookmark = async () => {
    if (bookmarkBusy || likeStateLoading) return
    const previousBookmarked = bookmarked
    setBookmarkBusy(true)
    setMessage('')
    const nextBookmarked = !previousBookmarked
    setBookmarked(nextBookmarked)
    onBookmarkChanged?.(nextBookmarked)
    try {
      const { response, data } = await fetchJson<ApiResponse<unknown>>('/api/v1/interactions/bookmarks', {
        method: previousBookmarked ? 'DELETE' : 'POST',
        credentials: 'include',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          'Idempotency-Key': 'twitter-clone-reuse-bookmark:' + crypto.randomUUID(),
        },
        body: JSON.stringify({ targetType: 'content', targetId: contentId }),
      })
      if (response.status === 401) {
        setBookmarked(previousBookmarked)
        onBookmarkChanged?.(previousBookmarked)
        requireLogin()
        return
      }
      if (!response.ok) {
        throw new Error(getApiErrorMessage(data, t('bookmarkFailed')))
      }
    } catch (cause) {
      setBookmarked(previousBookmarked)
      onBookmarkChanged?.(previousBookmarked)
      setMessage(cause instanceof Error
        ? cause.message
        : t('bookmarkFailed'))
    } finally {
      setBookmarkBusy(false)
    }
  }


  const toggleFollow = async () => {
    if (!resolvedCreatorId || followBusy || followRestricted || isOwnPost) return
    const wasFollowing = following
    setFollowBusy(true)
    setMoreOpen(false)
    setMessage('')
    try {
      const { response, data } = await fetchJson<ApiResponse<{ following?: boolean }>>(
        '/api/v1/social/follows/' + encodeURIComponent(resolvedCreatorId),
        {
          method: wasFollowing ? 'DELETE' : 'POST',
          credentials: 'include',
          headers: {
            accept: 'application/json',
            'Idempotency-Key': 'twitter-clone-reuse-follow:' + contentId + ':' + crypto.randomUUID(),
          },
        },
      )
      if (response.status === 401) {
        requireLogin()
        return
      }
      if (!response.ok) {
        throw new Error(getApiErrorMessage(
          data,
          t('followFailed'),
        ))
      }
      const nextFollowing = typeof data?.data?.following === 'boolean'
        ? data.data.following
        : !wasFollowing
      setFollowing(nextFollowing)
      setMessage(nextFollowing
        ? (t('followingCreator'))
        : (t('unfollowedCreator')))
    } catch (cause) {
      setMessage(cause instanceof Error
        ? cause.message
        : t('followFailed'))
    } finally {
      setFollowBusy(false)
    }
  }

  const transitionOwnedContent = async (
    to: 'UNPUBLISHED' | 'DRAFT',
    version: number,
  ): Promise<number> => {
    const { response, data } = await fetchJson<{ version?: unknown; error?: { message?: string } }>(
      '/api/creator/contents/' + encodeURIComponent(contentId) + '/state',
      {
        method: 'POST',
        credentials: 'include',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          'If-Match': 'W/"' + version + '"',
          'Idempotency-Key': 'twitter-clone-reuse-post-edit:' + contentId + ':' + to + ':' + crypto.randomUUID(),
        },
        body: JSON.stringify({ to }),
      },
    )
    if (response.status === 401) {
      requireLogin()
      throw new Error('AUTH_REQUIRED')
    }
    if (!response.ok) {
      throw new Error(getApiErrorMessage(data, t('postStateUpdateFailed')))
    }
    return typeof data?.version === 'number' ? data.version : version + 1
  }

  const editPost = async () => {
    if (!canManagePost || contentVersion === null || ownerActionBusy) return
    const confirmed = window.confirm(t('editConfirm'))
    if (!confirmed) return

    setOwnerActionBusy(true)
    setMoreOpen(false)
    setMessage('')
    let hasBeenUnpublished = false
    try {
      const unpublishedVersion = await transitionOwnedContent('UNPUBLISHED', contentVersion)
      hasBeenUnpublished = true
      const draftVersion = await transitionOwnedContent('DRAFT', unpublishedVersion)
      window.location.assign('/publish?draft=' + encodeURIComponent(contentId) + '&version=' + draftVersion)
    } catch (cause) {
      if (cause instanceof Error && cause.message === 'AUTH_REQUIRED') return
      const baseMessage = cause instanceof Error
        ? cause.message
        : t('editUnavailable')
      setMessage(hasBeenUnpublished
        ? baseMessage + (' ' + t('editOfflineNextStep'))
        : baseMessage)
    } finally {
      setOwnerActionBusy(false)
    }
  }

  const deletePost = async () => {
    if (!canManagePost || !contentEtag || ownerActionBusy) return
    const confirmed = window.confirm(t('deleteConfirm'))
    if (!confirmed) return

    setOwnerActionBusy(true)
    setMoreOpen(false)
    setMessage('')
    try {
      const { response, data } = await fetchJson<ApiResponse<unknown>>(
        '/api/v1/contents/' + encodeURIComponent(contentId),
        {
          method: 'DELETE',
          credentials: 'include',
          headers: {
            accept: 'application/json',
            'If-Match': contentEtag,
            'Idempotency-Key': 'twitter-clone-reuse-post-delete:' + contentId + ':' + crypto.randomUUID(),
          },
          cache: 'no-store',
        },
      )
      if (response.status === 401) {
        requireLogin()
        return
      }
      if (!response.ok) {
        throw new Error(getApiErrorMessage(data, t('deleteFailed')))
      }
      setIsDeleted(true)
      window.dispatchEvent(new Event('luckread:content-mutated'))
    } catch (cause) {
      setMessage(cause instanceof Error
        ? cause.message
        : t('deleteFailed'))
    } finally {
      setOwnerActionBusy(false)
    }
  }

  const reportContent = async () => {
    if (reportBusy || !reportReasonCode.trim()) return

    setReportBusy(true)
    setMessage('')
    try {
      const { response, data } = await fetchJson<ApiResponse<{ status?: string }>>('/api/v1/reports', {
        method: 'POST',
        credentials: 'include',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          'Idempotency-Key': 'twitter-clone-reuse-report:content:' + contentId + ':' + crypto.randomUUID(),
        },
        body: JSON.stringify({ targetType: 'content', targetId: contentId, reasonCode: reportReasonCode }),
      })
      if (response.status === 401) {
        requireLogin()
        return
      }
      if (!response.ok || !data?.data) {
        throw new Error(getApiErrorMessage(data, t('reportFailed')))
      }
      setMessage(data.data.status === 'DEDUPLICATED'
        ? (t('reportDuplicate'))
        : (t('reportSubmitted')))
      setReportDialogOpen(false)
    } catch (cause) {
      setMessage(cause instanceof Error
        ? cause.message
        : t('reportFailed'))
    } finally {
      setReportBusy(false)
    }
  }

  const toggleProfilePin = async () => {
    if (!canManagePost || pinBusy) return
    const previousPinned = pinned
    setPinBusy(true)
    setMoreOpen(false)
    setMessage('')
    try {
      const { response, data } = await fetchJson<ApiResponse<unknown>>(
        '/api/v1/content/' + encodeURIComponent(contentId) + '/pin',
        {
          method: previousPinned ? 'DELETE' : 'POST',
          credentials: 'include',
          cache: 'no-store',
          headers: {
            accept: 'application/json',
            'Idempotency-Key': 'twitter-clone-reuse-pin:' + contentId + ':' + crypto.randomUUID(),
          },
        },
      )
      if (response.status === 401) {
        requireLogin()
        return
      }
      if (!response.ok && response.status !== 204) {
        throw new Error(getApiErrorMessage(data, t('pinFailed')))
      }
      const nextPinned = !previousPinned
      setPinned(nextPinned)
      onPinChanged?.(contentId, nextPinned)
      window.dispatchEvent(new CustomEvent('luckread:profile-pin-changed', {
        detail: { contentId, pinned: nextPinned },
      }))
      setMessage(locale === 'en'
        ? (nextPinned ? 'Pinned to profile.' : 'Removed from profile pin.')
        : locale === 'tw'
          ? (nextPinned ? '已置頂到個人頁。' : '已取消個人頁置頂。')
          : (nextPinned ? '已置顶到个人主页。' : '已取消个人主页置顶。'))
    } catch (cause) {
      setMessage(cause instanceof Error
        ? cause.message
        : t('pinFailed'))
    } finally {
      setPinBusy(false)
    }
  }

  useEffect(() => {
    const handleProfilePinChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ contentId?: string; pinned?: boolean }>).detail
      if (!detail?.contentId) return
      setPinned(detail.contentId === contentId && detail.pinned === true)
    }
    window.addEventListener('luckread:profile-pin-changed', handleProfilePinChanged)
    return () => window.removeEventListener('luckread:profile-pin-changed', handleProfilePinChanged)
  }, [contentId])

  const shareContent = async () => {
    if (shareBusy) return
    setShareBusy(true)
    setMessage('')
    setShareLink(null)
    try {
      const { response, data } = await fetchJson<ApiResponse<{ shareId?: string }>>(
        '/api/v1/content/' + encodeURIComponent(contentId) + '/shares',
        {
          method: 'POST',
          credentials: 'include',
          cache: 'no-store',
          headers: {
            accept: 'application/json',
            'content-type': 'application/json',
            'Idempotency-Key': 'twitter-clone-reuse-share:' + crypto.randomUUID(),
          },
          body: JSON.stringify({ contentId }),
        },
      )
      if (response.status === 401) {
        requireLogin()
        return
      }
      const shareId = data?.data?.shareId
      if (!response.ok || typeof shareId !== 'string' || !shareId) {
        throw new Error(getApiErrorMessage(data, t('shareLinkFailed')))
      }
      const shareUrl = window.location.origin + '/s/' + encodeURIComponent(shareId)
      if (typeof navigator.share === 'function') {
        try {
          await navigator.share({ title, url: shareUrl })
          setMessage(t('shareOpened'))
          return
        } catch (shareError) {
          if (shareError instanceof DOMException && shareError.name === 'AbortError') return
          // Fall back to the clipboard if native sharing is unavailable.
        }
      }
      try {
        await navigator.clipboard.writeText(shareUrl)
        setMessage(t('shareCopied'))
      } catch {
        setShareLink(shareUrl)
        setMessage(t('clipboardFallback'))
      }
    } catch (cause) {
      setMessage(cause instanceof Error
        ? cause.message
        : t('shareLinkFailed'))
    } finally {
      setShareBusy(false)
    }
  }

  if (isDeleted) return null


  if (presentation === 'x-timeline') {
    const authorHref = profileHref
    const actionClass = 'group/action inline-flex min-w-0 items-center justify-center gap-1.5 rounded-full p-2 text-light-secondary transition-colors hover:bg-sky-500/10 hover:text-sky-500 disabled:cursor-wait disabled:opacity-50 dark:text-dark-secondary'
    const actionText = 'min-w-[14px] text-xs tabular-nums'
    return (
      <article
        ref={timelineCardRef}
        className="border-b border-light-border px-4 py-3 transition-colors hover:bg-black/[0.025] dark:border-dark-border dark:hover:bg-white/[0.03]"
        data-testid="luckread-social-post-card"
        style={{
          contentVisibility: presentation === 'x-timeline' ? 'auto' : undefined,
          containIntrinsicSize: presentation === 'x-timeline' ? 'auto 560px' : undefined,
        }}
      >
        <div className="grid grid-cols-[auto,minmax(0,1fr)] gap-x-3">
          {authorHref ? (
            <Link href={authorHref} aria-label={profileName} className="mt-0.5 grid h-10 w-10 place-items-center overflow-hidden rounded-full bg-main-sidebar-background text-sm font-bold text-light-primary dark:text-dark-primary">
              {displayedProfile?.avatar ? <img alt="" className="h-full w-full object-cover" height={40} loading="lazy" src={displayedProfile.avatar} width={40} /> : profileName ? profileName.slice(0, 1).toUpperCase() : ''}
            </Link>
          ) : (
            <div aria-label={profileName} className="mt-0.5 grid h-10 w-10 place-items-center overflow-hidden rounded-full bg-main-sidebar-background text-sm font-bold text-light-primary dark:text-dark-primary">
              {displayedProfile?.avatar ? <img alt="" className="h-full w-full object-cover" height={40} loading="lazy" src={displayedProfile.avatar} width={40} /> : profileName ? profileName.slice(0, 1).toUpperCase() : ''}
            </div>
          )}
          <div className="min-w-0">
            {pinned ? <div className="mb-1 flex items-center gap-2 pl-1 text-xs font-bold text-light-secondary dark:text-dark-secondary"><TimelineIcon name="pin" /><span>{t('pinned')}</span></div> : null}
            <div className="flex min-w-0 items-start justify-between gap-2">
              <div className="flex min-w-0 flex-wrap items-baseline gap-x-1 text-[15px] leading-5">
                {authorHref ? <Link className="max-w-full truncate font-bold text-light-primary hover:underline dark:text-dark-primary" href={authorHref}>{profileName}</Link> : profileName ? <strong className="max-w-full truncate font-bold text-light-primary dark:text-dark-primary">{profileName}</strong> : null}
                {username ? <span className="max-w-full truncate text-light-secondary dark:text-dark-secondary">{username}</span> : null}
                {formattedDate ? <><span aria-hidden="true" className="text-light-secondary dark:text-dark-secondary">·</span><time className="whitespace-nowrap text-light-secondary dark:text-dark-secondary" dateTime={postTimestamp}>{formattedDate}</time></> : null}
              </div>
              <div className="relative -mr-2 -mt-2 shrink-0">
                <button aria-controls={'post-more-actions-' + contentId} aria-expanded={moreOpen} aria-haspopup="true" aria-label={t('postActions')} className="rounded-full p-2 text-light-secondary transition-colors hover:bg-main-accent/10 hover:text-main-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-main-accent dark:text-dark-secondary" disabled={ownerActionBusy} onClick={() => setMoreOpen((open) => !open)} type="button">
                  <TimelineIcon name="more" />
                </button>
                {moreOpen ? (
                  <div id={'post-more-actions-' + contentId} className="absolute right-0 top-full z-20 mt-1 w-56 overflow-hidden rounded-xl border border-light-border bg-main-background p-1 text-light-primary shadow-xl dark:border-dark-border dark:text-dark-primary" role="menu" aria-label={t('morePostActions')}>
                    {resolvedCreatorId && !isOwnPost && !followRestricted ? <button className="block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-black/5 dark:hover:bg-white/5" disabled={followBusy} onClick={() => void toggleFollow()} role="menuitem" type="button">{followBusy ? t('working') : following ? t('unfollow') : t('followCreator')}</button> : null}
                    {canManagePost ? <>
                      <button className="block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-black/5 dark:hover:bg-white/5" aria-pressed={pinned} disabled={pinBusy} onClick={() => void toggleProfilePin()} role="menuitem" type="button">{pinBusy ? t('working') : pinned ? t('unpinFromProfile') : t('pinToProfile')}</button>
                      <button className="block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-black/5 dark:hover:bg-white/5" disabled={ownerActionBusy} onClick={() => void editPost()} role="menuitem" type="button">{ownerActionBusy ? t('working') : t('editPost')}</button>
                      <button className="block w-full rounded-lg px-3 py-2 text-left text-sm text-red-600 hover:bg-red-500/10" disabled={ownerActionBusy} onClick={() => void deletePost()} role="menuitem" type="button">{ownerActionBusy ? t('deleting') : t('deletePost')}</button>
                    </> : null}
                    <button
                      className="block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-black/5 dark:hover:bg-white/5"
                      onClick={() => {
                        setMoreOpen(false)
                        window.dispatchEvent(new CustomEvent('luckread:open-post-composer', {
                          detail: { quoteContentId: contentId },
                        }))
                      }}
                      role="menuitem"
                      type="button"
                    >
                      {t('quotePost')}
                    </button>
                    <button className="block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-black/5 dark:hover:bg-white/5" disabled={reportBusy} onClick={() => void reportContent()} role="menuitem" type="button">{reportBusy ? t('reporting') : t('reportPost')}</button>
                    <button className="block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-black/5 dark:hover:bg-white/5" onClick={() => setMoreOpen(false)} role="menuitem" type="button">{t('closeMenu')}</button>
                  </div>
                ) : null}
              </div>
            </div>
            <Link className="block whitespace-pre-wrap break-words text-[15px] leading-5 text-light-primary dark:text-dark-primary" href={contentHref} onClick={() => { if (presentation === 'x-timeline' && typeof window !== 'undefined') { try { sessionStorage.setItem('luckread:home-feed:return-scroll', JSON.stringify({ href: window.location.pathname + window.location.search, y: window.scrollY })) } catch { /* Native history restoration remains available. */ } } }} data-umami-event="content-open" data-umami-event-content-type="post">
              {title}
            </Link>
            {mediaWarning && !mediaRevealed ? (
              <SensitiveMediaNotice warning={mediaWarning} locale={locale} onReveal={() => setRevealedMediaKey(mediaRevealKey)} />
            ) : singleMedia ? (
              <div className="mt-3 overflow-hidden rounded-2xl border border-light-border dark:border-dark-border">
                {singleMedia.kind === 'video' ? <video aria-label={title} className="block aspect-video max-h-[510px] w-full bg-black object-contain" controls muted playsInline preload="none" poster={singleMedia.poster} src={singleMedia.src} /> : <img alt={title} className="block aspect-video max-h-[510px] w-full bg-black object-contain" decoding="async" height={675} loading="lazy" src={singleMedia.src} width={1200} />}
              </div>
            ) : mediaItems.length > 1 ? (
              <div className="mt-3 grid grid-cols-2 gap-0.5 overflow-hidden rounded-2xl border border-light-border dark:border-dark-border" role="group" aria-label={t('postMedia')}>
                {mediaItems.map((media) => media.kind === 'video' ? (
                  <video key={media.src} aria-label={title} className="aspect-square max-h-[300px] w-full bg-black object-cover" controls muted playsInline preload="none" poster={media.poster} src={media.src} />
                ) : <img key={media.src} alt="" className="aspect-square max-h-[300px] w-full object-cover" loading="lazy" src={media.src} />)}
              </div>
            ) : null}
            <footer className="mt-2 flex items-center justify-between gap-1 text-light-secondary dark:text-dark-secondary">
              <Link aria-label={t('replyOrDiscuss')} className={actionClass} href={contentHref} onClick={() => { if (presentation === 'x-timeline' && typeof window !== 'undefined') { try { sessionStorage.setItem('luckread:home-feed:return-scroll', JSON.stringify({ href: window.location.pathname + window.location.search, y: window.scrollY })) } catch { /* Native history restoration remains available. */ } } }}>
                <TimelineIcon name="reply" /><span className={actionText}>{commentCount === null ? '' : commentCount.toLocaleString(dateLocale)}</span>
              </Link>
              <button aria-label={reposted ? t('undoRepost') : t('repost')} aria-pressed={reposted} className={actionClass} disabled={repostBusy || likeStateLoading} onClick={() => void toggleRepost()} title={reposted ? t('undoRepost') : t('repost')} type="button">
                <TimelineIcon name="repost" /><span className={actionText}>{repostBusy ? '…' : repostCount === null ? '' : repostCount.toLocaleString(dateLocale)}</span>
              </button>
              <button aria-label={liked ? t('unlike') : t('like')} aria-pressed={liked} className={actionClass + (liked ? ' text-pink-500 dark:text-pink-400' : '')} disabled={likeBusy || likeStateLoading} onClick={() => void toggleLike()} title={liked ? t('unlike') : t('like')} type="button">
                <TimelineIcon name="like" filled={liked} /><span className={actionText}>{likeStateLoading ? '…' : likeCount === null ? '' : likeCount.toLocaleString(dateLocale)}</span>
              </button>
              <button aria-label={bookmarked ? t('removeBookmark') : t('bookmark')} aria-pressed={bookmarked} className={actionClass + (bookmarked ? ' text-sky-500 dark:text-sky-400' : '')} disabled={bookmarkBusy || likeStateLoading} onClick={() => void toggleBookmark()} title={bookmarked ? t('removeBookmark') : t('bookmark')} type="button">
                <TimelineIcon name="bookmark" filled={bookmarked} /><span className={actionText}>{bookmarkBusy ? '…' : ''}</span>
              </button>
              <button aria-label={t('sharePost')} className={actionClass} disabled={shareBusy} onClick={() => void shareContent()} title={t('share')} type="button">
                <TimelineIcon name="share" /><span className={actionText}>{shareBusy ? '…' : ''}</span>
              </button>
            </footer>
            {message ? <p className="mt-2 rounded-lg bg-main-sidebar-background px-3 py-2 text-xs text-light-secondary dark:text-dark-secondary" role="status">{message}</p> : null}
            {shareLink ? <label className="mt-2 block text-xs text-light-secondary dark:text-dark-secondary">{t('shareLink')}<input aria-label={t('shareLink')} className="mt-1 w-full rounded-lg border border-light-border bg-main-background px-3 py-2 text-sm text-light-primary dark:border-dark-border dark:text-dark-primary" onFocus={(event) => event.currentTarget.select()} readOnly value={shareLink} /></label> : null}
          </div>
        </div>
      </article>
    )
  }

  return (
    <article className="content-feed-card" data-testid="luckread-social-post-card">
      <div className="content-feed-body">
        <div className="content-feed-meta">
          {profileHref ? (
            <Link className="content-detail-follow" href={profileHref}>
              {profileName}
            </Link>
          ) : profileName ? (
            <strong>{profileName}</strong>
          ) : null}
          {username ? <span>{username}</span> : null}
          {formattedDate ? <time dateTime={postTimestamp}>{formattedDate}</time> : null}
          {pinned ? <span className="content-detail-action-status">{t('pinned')}</span> : null}
        </div>

        <h3>{title}</h3>
        <QuotePostRelationshipPreview contentId={contentId} locale={locale} />

        {mediaWarning && !mediaRevealed ? (
          <SensitiveMediaNotice warning={mediaWarning} locale={locale} onReveal={() => setRevealedMediaKey(mediaRevealKey)} />
        ) : singleMedia ? (
          <div className="content-feed-cover">
            {singleMedia.kind === 'video' ? (
              <video
                aria-label={title}
                controls
                muted
                playsInline
                preload="metadata"
                poster={singleMedia.poster}
                src={singleMedia.src}
              />
            ) : (
              <img alt={title} loading="lazy" src={singleMedia.src} />
            )}
          </div>
        ) : mediaItems.length > 1 ? (
          <div className="lr-preview-media" role="group" aria-label={t('postMedia')}>
            {mediaItems.map((media) => (
              media.kind === 'video' ? (
                <video
                  key={media.src}
                  aria-label={title}
                  controls
                  muted
                  playsInline
                  preload="metadata"
                  poster={media.poster}
                  src={media.src}
                />
              ) : (
                <img key={media.src} alt="" loading="lazy" src={media.src} />
              )
            ))}
          </div>
        ) : null}

        <SocialPoll contentId={contentId} locale={locale} />

        <Link
          className="content-feed-open"
          href={contentHref}
          data-umami-event="content-open"
          data-umami-event-content-type="post"
        >
          {t('openDiscussion')}
        </Link>

        <footer className="content-detail-actions">
          <Link className="content-comment-reply" href={contentHref} aria-label={t('openReplies')}>
            {t('discuss')}
          </Link>
          <button
            className="content-detail-like"
            type="button"
            disabled={likeBusy || likeStateLoading}
            aria-pressed={liked}
            onClick={() => void toggleLike()}
          >
            {likeStateLoading
              ? '…'
              : likeCount === null
                ? (liked ? (t('liked')) : (t('like')))
                : (t('likesPrefix')) + likeCount.toLocaleString(dateLocale)}
          </button>
          <button
            className="content-detail-like"
            type="button"
            disabled={repostBusy || likeStateLoading}
            aria-pressed={reposted}
            onClick={() => void toggleRepost()}
          >
            {repostBusy
              ? (t('reposting'))
              : (locale === 'en' ? (reposted ? 'Undo repost' : 'Repost') : locale === 'tw' ? (reposted ? '取消轉推' : '轉推') : (reposted ? '取消转推' : '转推'))}
            {repostCount !== null ? ' ' + repostCount.toLocaleString(dateLocale) : ''}
          </button>
          <button
            className="content-detail-like"
            type="button"
            disabled={bookmarkBusy || likeStateLoading}
            aria-pressed={bookmarked}
            onClick={() => void toggleBookmark()}
          >
            {bookmarkBusy
              ? (t('saving'))
              : bookmarked
                ? (t('saved'))
                : (t('bookmark'))}
          </button>
          <button
            className="content-detail-share"
            type="button"
            disabled={shareBusy}
            onClick={() => void shareContent()}
          >
            {shareBusy
              ? (t('sharing'))
              : (t('share'))}
          </button>
          <button
            aria-controls={'post-more-actions-' + contentId}
            aria-expanded={moreOpen}
            aria-haspopup="true"
            className="content-detail-like"
            type="button"
            onClick={() => setMoreOpen((open) => !open)}
          >
            {t('more')} ⋯
          </button>
          {moreOpen ? (
            <div id={'post-more-actions-' + contentId} role="group" aria-label={t('morePostActions')}>
              {resolvedCreatorId && !isOwnPost && !followRestricted ? (
                <button
                  className="content-detail-like"
                  type="button"
                  disabled={followBusy}
                  onClick={() => void toggleFollow()}
                >
                  {followBusy
                    ? (t('working'))
                    : following
                      ? (t('unfollow'))
                      : (t('followCreator'))}
                </button>
              ) : null}
              {canManagePost ? (
                <>
                  <button
                    className="content-detail-like"
                    type="button"
                    disabled={pinBusy}
                    aria-pressed={pinned}
                    onClick={() => void toggleProfilePin()}
                  >
                    {pinBusy
                      ? (t('working'))
                      : pinned
                        ? (t('unpinFromProfile'))
                        : (t('pinToProfile'))}
                  </button>
                  <button
                    className="content-detail-like"
                    type="button"
                    disabled={ownerActionBusy}
                    onClick={() => void editPost()}
                  >
                    {ownerActionBusy
                      ? (t('working'))
                      : (t('editPost'))}
                  </button>
                  <button
                    className="content-detail-like"
                    type="button"
                    disabled={ownerActionBusy}
                    onClick={() => void deletePost()}
                  >
                    {ownerActionBusy
                      ? (t('deleting'))
                      : (t('deletePost'))}
                  </button>
                </>
              ) : null}
              <button
                className="content-detail-like"
                type="button"
                disabled={reportBusy}
                onClick={() => {
                  setMoreOpen(false)
                  setMessage('')
                  setReportReasonCode('ABUSE')
                  setReportDialogOpen(true)
                }}
              >
                {reportBusy
                  ? (t('reporting'))
                  : (t('report'))}
              </button>
            </div>
          ) : null}
          {message && !reportDialogOpen ? <span className="content-detail-action-status" role="status">{message}</span> : null}
          {shareLink ? <label className="mt-2 block w-full text-xs text-light-secondary dark:text-dark-secondary">{t('shareLink')}<input aria-label={t('shareLink')} className="mt-1 w-full rounded-lg border border-light-border bg-main-background px-3 py-2 text-sm text-light-primary dark:border-dark-border dark:text-dark-primary" onFocus={(event) => event.currentTarget.select()} readOnly value={shareLink} /></label> : null}
        </footer>
      </div>
      {reportDialogOpen ? (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 px-4 py-8"
          onClick={(event) => {
            if (event.target === event.currentTarget && !reportBusy) setReportDialogOpen(false)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && !reportBusy) setReportDialogOpen(false)
          }}
        >
          <section
            aria-labelledby={'post-report-title-' + contentId}
            aria-modal="true"
            autoFocus
            className="w-full max-w-md rounded-2xl border border-light-border bg-main-background p-5 shadow-xl dark:border-dark-border"
            role="dialog"
            tabIndex={-1}
          >
            <h2 className="text-lg font-bold" id={'post-report-title-' + contentId}>
              {t('reportPost')}
            </h2>
            <p className="mt-2 text-sm text-light-secondary dark:text-dark-secondary">
              {t('reportDescription')}
            </p>
            <fieldset className="mt-4 flex flex-col gap-2">
              <legend className="sr-only">
                {t('reportReason')}
              </legend>
              {[
                { value: 'ABUSE', label: t('reasonAbuse') },
                { value: 'SPAM', label: t('reasonSpam') },
                { value: 'IMPERSONATION', label: t('reasonImpersonation') },
                { value: 'COPYRIGHT', label: t('reasonCopyright') },
                { value: 'OTHER', label: t('reasonOther') },
              ].map((reason) => (
                <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-3 hover:bg-light-primary/10 dark:hover:bg-dark-primary/10" key={reason.value}>
                  <input
                    checked={reportReasonCode === reason.value}
                    className="h-4 w-4 accent-main-accent"
                    name={'post-report-reason-' + contentId}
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
                className="content-detail-like"
                disabled={reportBusy}
                onClick={() => setReportDialogOpen(false)}
                type="button"
              >
                {t('cancel')}
              </button>
              <button
                className="rounded-full bg-main-accent px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
                disabled={reportBusy || !reportReasonCode}
                onClick={() => void reportContent()}
                type="button"
              >
                {reportBusy
                  ? (t('reporting'))
                  : (t('submitReport'))}
              </button>
            </div>
          </section>
        </div>
      ) : null}
    </article>
  )
}

export default memo(LuckReadSocialPostCard)
