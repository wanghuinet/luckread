'use client'

import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchJson, getApiErrorMessage } from '../../lib/client-api.js'
import LuckReadSocialPostCard from '../(frontend)/components/reuse/LuckReadSocialPostCard'
import type { PublicLocale } from '../(frontend)/i18n/public-locale'
import { getPublicMessage } from '../(frontend)/i18n/public-locale'

export type HomeContentAuthor = { id:string; username?:string; displayName?:string|null; avatar?:string|null }
export type HomeContentItem = { id:string; slug?:string; ownerUserId?:string; creatorId?:string|null; creator?:HomeContentAuthor|null; author?:HomeContentAuthor|null; createdAt?:string; updatedAt?:string; contentType:'article'|'post'|'video'; title:string; bodyRef?:string; mediaRefs?:string[]; coverRef?:string|null; mediaWarning?:'NUDITY'|'VIOLENCE'|'SENSITIVE'|null }
export type HomeContentPage = { items:HomeContentItem[]; nextCursor:string|null; hasMore:boolean; candidateWindowTruncated?:boolean; initialLoadError?:boolean }
export type HomeFeedMode = 'for-you' | 'following'

export default function TwitterCloneHomeFeed({initialPage,locale,feedMode}:{initialPage:HomeContentPage;locale:PublicLocale;feedMode:HomeFeedMode}) {
  const copy = { feed: {
    timeline: getPublicMessage(locale, 'social.homeFeed.timeline'),
    noPublicContent: getPublicMessage(locale, 'social.homeFeed.noPublicContent'),
    emptyDescription: getPublicMessage(locale, 'social.homeFeed.emptyDescription'),
    exploreContent: getPublicMessage(locale, 'social.homeFeed.exploreContent'),
    loadMoreError: getPublicMessage(locale, 'social.homeFeed.loadMoreError'),
    loadError: getPublicMessage(locale, 'social.homeFeed.loadError'),
    retry: getPublicMessage(locale, 'social.homeFeed.retry'),
    loading: getPublicMessage(locale, 'social.homeFeed.loading'),
    loadingMore: getPublicMessage(locale, 'social.homeFeed.loadingMore'),
    followingEmptyTitle: getPublicMessage(locale, 'social.homeFeed.followingEmptyTitle'),
    signInTitle: getPublicMessage(locale, 'social.homeFeed.signInTitle'),
    signInLabel: getPublicMessage(locale, 'social.homeFeed.signInLabel'),
    refreshFeed: getPublicMessage(locale, 'social.homeFeed.refreshFeed'),
    followingWindowNotice: getPublicMessage(locale, 'social.homeFeed.followingWindowNotice'),
    followMoreAccounts: getPublicMessage(locale, 'social.homeFeed.followMoreAccounts'),
  } }
  const [items,setItems] = useState<HomeContentItem[]>(initialPage.items)
  const [nextCursor,setNextCursor] = useState<string|null>(initialPage.nextCursor)
  const [hasMore,setHasMore] = useState(initialPage.hasMore)
  const [loading,setLoading] = useState(feedMode === 'following')
  const [error,setError] = useState(initialPage.initialLoadError ? copy.feed.loadError : '')
  const [retryInitial,setRetryInitial] = useState(initialPage.initialLoadError === true || feedMode === 'following')
  const [requiresAuth,setRequiresAuth] = useState(false)
  const [candidateWindowTruncated,setCandidateWindowTruncated] = useState(initialPage.candidateWindowTruncated === true)
  const sentinelRef = useRef<HTMLDivElement|null>(null)
  const loadingRef = useRef(false)
  const requestedCursorsRef = useRef(new Set<string>())
  const itemIdsRef = useRef(new Set(initialPage.items.map(item => item.id)))
  const activeRequestRef = useRef<AbortController | null>(null)
  // Increment on every initial/refresh request so stale pagination cannot mutate newer state.
  const requestGenerationRef = useRef(0)
  const scrollRestoreFramesRef = useRef<number[]>([])

  const loadInitial = useCallback(async (force = false) => {
    if (loadingRef.current && !force) return
    const scrollPosition = force && typeof window !== 'undefined' ? window.scrollY : null
    if (force) { loadingRef.current = false; activeRequestRef.current?.abort() }
    activeRequestRef.current?.abort()
    const generation = ++requestGenerationRef.current
    requestedCursorsRef.current.clear()
    loadingRef.current = true
    const controller = new AbortController()
    activeRequestRef.current = controller
    setLoading(true)
    setError('')
    try {
      const params = new URLSearchParams({ limit: '20' })
      const endpoint = feedMode === 'following' ? '/api/v1/feed/following?' : '/api/v1/contents?'
      const { response, data } = await fetchJson<{data?:HomeContentPage;error?:{code?:string;message?:string}}>(
        endpoint + params.toString(),
        { headers: { accept: 'application/json' }, cache: 'no-store', credentials: feedMode === 'following' ? 'include' : 'omit', signal: controller.signal },
      )
      if (controller.signal.aborted || generation !== requestGenerationRef.current) return
      if (feedMode === 'following' && (response.status === 401 || data?.error?.code === 'UNAUTHENTICATED')) {
        setRequiresAuth(true)
        setItems([])
        setNextCursor(null)
        setHasMore(false)
        return
      }
      if (!response.ok || !data?.data) throw new Error(getApiErrorMessage(data, copy.feed.loadError))
      const page = data.data
      requestedCursorsRef.current.clear()
      setRequiresAuth(false)
      setRetryInitial(false)
      const initialItems = page.items ?? []
      itemIdsRef.current = new Set(initialItems.map(item => item.id))
      setItems(initialItems)
      setNextCursor(page.nextCursor ?? null)
      setHasMore(page.hasMore === true)
      setCandidateWindowTruncated(page.candidateWindowTruncated === true)
      if (scrollPosition !== null && scrollPosition > 0) {
        scrollRestoreFramesRef.current.forEach(frame => cancelAnimationFrame(frame))
        scrollRestoreFramesRef.current = []
        const firstFrame = requestAnimationFrame(() => {
          const secondFrame = requestAnimationFrame(() => {
            if (generation === requestGenerationRef.current) window.scrollTo({ top: scrollPosition, behavior: 'auto' })
            scrollRestoreFramesRef.current = []
          })
          scrollRestoreFramesRef.current.push(secondFrame)
        })
        scrollRestoreFramesRef.current.push(firstFrame)
      }
    } catch (cause) {
      if (!controller.signal.aborted && generation === requestGenerationRef.current) {
        setRetryInitial(true)
        setError(cause instanceof Error ? cause.message : copy.feed.loadError)
      }
    } finally {
      if (activeRequestRef.current === controller) {
        activeRequestRef.current = null
        loadingRef.current = false
        if (!controller.signal.aborted) setLoading(false)
      }
    }
  }, [copy.feed.loadError, copy.feed.loadMoreError, feedMode])

  const loadMore = useCallback(async () => {
    if(loadingRef.current||!hasMore||!nextCursor||requiresAuth)return
    if (requestedCursorsRef.current.has(nextCursor)) return
    requestedCursorsRef.current.add(nextCursor)
    const generation = requestGenerationRef.current
    const controller = new AbortController()
    activeRequestRef.current = controller
    loadingRef.current=true;setLoading(true);setRetryInitial(false);setError('')
    try {
      const params=new URLSearchParams({limit:'20',cursor:nextCursor})
      const endpoint = feedMode === 'following' ? '/api/v1/feed/following?' : '/api/v1/contents?'
      const {response,data}=await fetchJson<{data?:HomeContentPage;error?:{code?:string;message?:string}}>(
        endpoint + params.toString(),
        {headers:{accept:'application/json'},cache:'no-store',credentials:feedMode==='following'?'include':'omit',signal:controller.signal},
      )
      if (controller.signal.aborted || generation !== requestGenerationRef.current) return
      if (feedMode === 'following' && (response.status === 401 || data?.error?.code === 'UNAUTHENTICATED')) {
        setRequiresAuth(true)
        setItems([])
        setNextCursor(null)
        setHasMore(false)
        return
      }
      if(!response.ok||!data?.data)throw new Error(getApiErrorMessage(data,copy.feed.loadMoreError))
      const page=data.data
      const uniqueItems = (page.items ?? []).filter(item => {
        if (itemIdsRef.current.has(item.id)) return false
        itemIdsRef.current.add(item.id)
        return true
      })
      if (uniqueItems.length > 0) setItems(current => [...current, ...uniqueItems])
      const next = page.nextCursor ?? null
      const cursorAlreadyRequested = next !== null && requestedCursorsRef.current.has(next)
      setNextCursor(cursorAlreadyRequested ? null : next)
      setHasMore(page.hasMore === true && next !== null && !cursorAlreadyRequested)
      setCandidateWindowTruncated(current => current || page.candidateWindowTruncated === true)
    } catch(cause) {if(generation === requestGenerationRef.current){requestedCursorsRef.current.delete(nextCursor);if(!controller.signal.aborted){setRetryInitial(false);setError(cause instanceof Error?cause.message:copy.feed.loadMoreError)}}}
    finally {if(activeRequestRef.current===controller){activeRequestRef.current=null;loadingRef.current=false;if(!controller.signal.aborted)setLoading(false)}}
  }, [copy.feed.loadMoreError, feedMode, hasMore, nextCursor, requiresAuth])

  useEffect(() => {
    if (typeof window === 'undefined' || loading) return
    let saved: { href?: string; y?: number } | null = null
    try {
      const raw = sessionStorage.getItem('luckread:home-feed:return-scroll')
      if (raw) saved = JSON.parse(raw) as { href?: string; y?: number }
    } catch { return }
    if (!saved || saved.href !== window.location.pathname + window.location.search || typeof saved.y !== 'number' || saved.y <= 0) return
    // Following starts empty and hydrates asynchronously. Wait until its first page
    // has settled so the browser has enough document height to restore the offset.
    if (items.length === 0) {
      // Keep the return position while the first page is unavailable. A successful
      // retry can then restore the timeline instead of silently losing the position.
      if (error || requiresAuth) return
      try { sessionStorage.removeItem('luckread:home-feed:return-scroll') } catch { /* Ignore unavailable storage. */ }
      return
    }
    let secondFrame = 0
    const firstFrame = requestAnimationFrame(() => {
      secondFrame = requestAnimationFrame(() => {
        window.scrollTo({ top: saved!.y!, behavior: 'auto' })
        try { sessionStorage.removeItem('luckread:home-feed:return-scroll') } catch { /* Ignore unavailable storage. */ }
      })
    })
    return () => { cancelAnimationFrame(firstFrame); if (secondFrame) cancelAnimationFrame(secondFrame) }
  }, [error, items.length, loading, requiresAuth])

  useEffect(() => () => {
    activeRequestRef.current?.abort()
    scrollRestoreFramesRef.current.forEach(frame => cancelAnimationFrame(frame))
    scrollRestoreFramesRef.current = []
  }, [])

  useEffect(() => {
    if (feedMode !== 'following') return
    let cancelled = false
    // Defer the fetch to the microtask queue; it synchronously updates loading state.
    void Promise.resolve().then(() => {
      if (!cancelled) void loadInitial()
    })
    return () => { cancelled = true }
  }, [feedMode, loadInitial])

  useEffect(()=>{
    if (typeof IntersectionObserver === 'undefined') return
    const target=sentinelRef.current;if(!target||!hasMore)return
    const observer=new IntersectionObserver(entries=>{if(entries.some(entry=>entry.isIntersecting))void loadMore()},{rootMargin:'500px 0px'})
    observer.observe(target);return()=>observer.disconnect()
  },[hasMore,nextCursor,feedMode,requiresAuth,loadMore])

  const followingEmptyTitle = copy.feed.followingEmptyTitle
  const signInTitle = copy.feed.signInTitle
  const signInLabel = copy.feed.signInLabel

  return <section aria-busy={loading} aria-label={copy.feed.timeline}>
    <div className="flex justify-end border-b border-light-border px-4 py-2 dark:border-dark-border"><button type="button" className="rounded-full border border-light-line-reply px-3 py-1.5 text-sm font-bold disabled:opacity-50 dark:border-dark-border" onClick={() => void loadInitial(true)}>{copy.feed.refreshFeed}</button></div>
    {feedMode === 'following' && candidateWindowTruncated ? <p className="border-b border-light-border px-4 py-3 text-sm text-light-secondary dark:border-dark-border dark:text-dark-secondary" role="status">{copy.feed.followingWindowNotice}</p> : null}
    {requiresAuth ? <div className="flex flex-col items-center gap-3 px-6 py-16 text-center" role="status"><h2 className="text-xl font-bold">{signInTitle}</h2><Link className="rounded-full bg-main-accent px-5 py-2 font-bold text-white" href={'/login?returnTo=' + encodeURIComponent('/home?feed=following')}>{signInLabel}</Link></div> : null}
    {!requiresAuth ? items.map(item=><LuckReadSocialPostCard key={item.id} contentId={item.id} slug={item.slug} title={item.title} creatorId={item.creatorId ?? (feedMode === 'following' ? item.ownerUserId : undefined)} author={item.creator ?? item.author} coverRef={item.coverRef} mediaRefs={item.mediaRefs} mediaWarning={item.mediaWarning} createdAt={item.createdAt} updatedAt={item.updatedAt} presentation="x-timeline" locale={locale}/>) : null}
    {!requiresAuth&&items.length===0&&!loading&&!error?<div className="flex flex-col items-center gap-3 px-6 py-16 text-center"><h2 className="text-xl font-bold">{feedMode==='following'?followingEmptyTitle:copy.feed.noPublicContent}</h2><p className="text-sm text-light-secondary dark:text-dark-secondary">{feedMode==='following'?copy.feed.followMoreAccounts:copy.feed.emptyDescription}</p><Link className="rounded-full bg-main-accent px-5 py-2 font-bold text-white" href="/content">{copy.feed.exploreContent}</Link></div>:null}
    {loading&&items.length===0?<div className="space-y-0" role="status" aria-label={copy.feed.loading}>
      <span className="sr-only">{copy.feed.loading}</span>
      {[0, 1, 2].map((skeleton) => <article aria-hidden="true" className="animate-pulse border-b border-light-border px-4 py-4 dark:border-dark-border" key={skeleton}>
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 shrink-0 rounded-full bg-light-line-reply dark:bg-dark-border" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="h-3 w-32 rounded bg-light-line-reply dark:bg-dark-border" />
            <div className="h-3 w-20 rounded bg-light-line-reply dark:bg-dark-border" />
          </div>
        </div>
        <div className="mt-4 space-y-2">
          <div className="h-3 w-full rounded bg-light-line-reply dark:bg-dark-border" />
          <div className="h-3 w-4/5 rounded bg-light-line-reply dark:bg-dark-border" />
          {skeleton === 1 ? <div className="mt-3 aspect-video rounded-2xl bg-light-line-reply dark:bg-dark-border" /> : null}
        </div>
      </article>)}
    </div>:null}
    {error?<div className="flex items-center justify-between gap-3 border-b border-light-border px-4 py-4 text-sm dark:border-dark-border" role="status"><p>{error}</p><button className="rounded-full border border-light-line-reply px-4 py-2 font-bold dark:border-dark-border" onClick={()=>retryInitial?void loadInitial():void loadMore()} type="button">{copy.feed.retry}</button></div>:null}
    {hasMore?<div className="flex justify-center px-4 py-6 text-sm text-light-secondary dark:text-dark-secondary" ref={sentinelRef}><button className="rounded-full border border-light-line-reply px-4 py-2 font-bold dark:border-dark-border disabled:opacity-50" disabled={loading} onClick={()=>void loadMore()} type="button">{loading?copy.feed.loading:copy.feed.loadingMore}</button></div>:null}
  </section>
}
