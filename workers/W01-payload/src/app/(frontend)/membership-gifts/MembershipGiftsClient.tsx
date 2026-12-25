'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'

import { fetchJson, getApiErrorMessage } from '../../../lib/client-api.js'

type Gift = {
  giftId: string
  orderId: string
  status: string
  planId: string
  durationDays: number
  purchaserId: string
  recipientId: string | null
  claimExpiresAt: string | null
  claimedAt: string | null
  grantId: string | null
  createdAt: string
  updatedAt: string
}

const statusLabel: Record<string, string> = {
  PENDING_PAYMENT: '等待付款', READY: '等待领取', CLAIMED: '已领取',
  EXPIRED: '已过期', REFUND_PENDING: '退款处理中', REFUNDED: '已退款',
}

function isGift(value: unknown): value is Gift {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const gift = value as Record<string, unknown>
  return typeof gift.giftId === 'string' && /^gift_[a-f0-9]{64}$/.test(gift.giftId) &&
    typeof gift.orderId === 'string' && typeof gift.planId === 'string' &&
    typeof gift.status === 'string' && Object.hasOwn(statusLabel, gift.status) &&
    typeof gift.durationDays === 'number' && Number.isSafeInteger(gift.durationDays) &&
    typeof gift.purchaserId === 'string' &&
    (gift.recipientId === null || typeof gift.recipientId === 'string') &&
    (gift.claimExpiresAt === null || typeof gift.claimExpiresAt === 'string') &&
    (gift.claimedAt === null || typeof gift.claimedAt === 'string') &&
    (gift.grantId === null || typeof gift.grantId === 'string') &&
    typeof gift.createdAt === 'string' && typeof gift.updatedAt === 'string' &&
    !('claimToken' in gift) && !('claimTokenDigest' in gift)
}

export function MembershipGiftsClient() {
  const router = useRouter()
  const [principalId, setPrincipalId] = useState<string | null>(null)
  const [items, setItems] = useState<Gift[]>([])
  const [claimToken, setClaimToken] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  const load = useCallback(async (expectedPrincipal?: string) => {
    setLoading(true)
    setError('')
    try {
      const auth = await fetchJson<{ data?: { active?: boolean; userId?: string } }>(
        'https://sso.luckread.com/v1/auth/principal', { credentials: 'include', cache: 'no-store' },
      )
      if (auth.response.status === 401) {
        router.push('/login?returnTo=' + encodeURIComponent('/membership-gifts'))
        return
      }
      const userId = auth.data?.data?.userId
      if (!auth.response.ok || auth.data?.data?.active !== true || typeof userId !== 'string' ||
          (expectedPrincipal && expectedPrincipal !== userId)) {
        throw new Error('登录状态已变化，请刷新页面后重试。')
      }
      setPrincipalId(userId)
      const result = await fetchJson<{ data?: { items?: unknown[]; nextCursor?: unknown } }>(
        '/api/v1/commerce/membership-gifts?limit=20',
        { credentials: 'include', cache: 'no-store' },
      )
      if (result.response.status === 401) {
        router.push('/login?returnTo=' + encodeURIComponent('/membership-gifts'))
        return
      }
      if (!result.response.ok || !Array.isArray(result.data?.data?.items) ||
          !result.data.data.items.every(isGift) ||
          !(result.data.data.nextCursor === null || typeof result.data.data.nextCursor === 'string')) {
        throw new Error(getApiErrorMessage(result.data, '赠礼列表读取失败。'))
      }
      const after = await fetchJson<{ data?: { active?: boolean; userId?: string } }>(
        'https://sso.luckread.com/v1/auth/principal', { credentials: 'include', cache: 'no-store' },
      )
      if (after.data?.data?.userId !== userId || after.data?.data?.active !== true) {
        setItems([])
        setPrincipalId(null)
        throw new Error('检测到账号切换，已清除旧账号的赠礼数据。')
      }
      setItems(result.data.data.items as Gift[])
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '赠礼列表读取失败。')
    } finally {
      setLoading(false)
    }
  }, [router])

  useEffect(() => {
    let active = true
    void Promise.resolve().then(() => {
      if (active) void load()
    })
    return () => { active = false }
  }, [load])

  const claim = async () => {
    const token = claimToken.trim().toLowerCase()
    if (!principalId || !/^[a-f0-9]{64}$/.test(token) || busy) return
    setBusy(true); setError(''); setMessage('')
    try {
      const before = await fetchJson<{ data?: { active?: boolean; userId?: string } }>(
        'https://sso.luckread.com/v1/auth/principal', { credentials: 'include', cache: 'no-store' },
      )
      if (before.data?.data?.active !== true || before.data?.data?.userId !== principalId) {
        setItems([]); setPrincipalId(null)
        throw new Error('登录账号已变化，请重新进入赠礼页面。')
      }
      const result = await fetchJson<{ data?: { giftId?: string; grantId?: string } }>(
        '/api/v1/commerce/membership-gifts/claim',
        {
          method: 'POST', credentials: 'include',
          headers: { 'content-type': 'application/json', 'Idempotency-Key': crypto.randomUUID().replaceAll('-', '') },
          body: JSON.stringify({ claimToken: token }),
        },
      )
      if (!result.response.ok || !/^gift_[a-f0-9]{64}$/.test(result.data?.data?.giftId ?? '') ||
          !/^giftgrant_[a-f0-9]{64}$/.test(result.data?.data?.grantId ?? '')) {
        throw new Error(getApiErrorMessage(result.data, '领取失败，请检查领取码或稍后重试。'))
      }
      setClaimToken('')
      setMessage('领取成功。会员权益正在由服务端发放。')
      await load(principalId)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '领取失败。')
    } finally {
      setBusy(false)
    }
  }

  return <main className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
    <header className="mb-6 flex items-center justify-between gap-4">
      <div><p className="text-xs font-bold uppercase tracking-widest text-sky-600">MEMBERSHIP</p><h1 className="mt-1 text-2xl font-extrabold text-neutral-900 dark:text-white">我的会员赠礼</h1></div>
      <button type="button" onClick={() => void load(principalId ?? undefined)} disabled={loading} className="rounded-full border px-4 py-2 text-sm font-semibold disabled:opacity-50">刷新</button>
    </header>
    <section className="rounded-2xl border border-neutral-200 bg-white p-5 dark:border-neutral-800 dark:bg-neutral-950">
      <h2 className="font-bold text-neutral-900 dark:text-white">领取会员赠礼</h2>
      <p className="mt-1 text-sm leading-6 text-neutral-500">粘贴赠礼链接中的 64 位领取码。每份赠礼只能由一个 LuckRead 账户领取一次。</p>
      <label htmlFor="gift-claim-token" className="mt-4 block text-sm font-semibold">领取码</label>
      <input id="gift-claim-token" value={claimToken} onChange={event => setClaimToken(event.target.value)} autoComplete="off" spellCheck={false} maxLength={64} className="mt-2 w-full rounded-xl border border-neutral-300 bg-transparent px-3 py-3 font-mono text-sm dark:border-neutral-700" placeholder="64 位十六进制领取码" />
      <button type="button" disabled={busy || !/^[a-fA-F0-9]{64}$/.test(claimToken.trim())} onClick={() => void claim()} className="mt-3 rounded-full bg-sky-500 px-5 py-3 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-40">{busy ? '正在领取…' : '领取赠礼'}</button>
      {message ? <p role="status" className="mt-3 text-sm text-emerald-700">{message}</p> : null}
      {error ? <p role="alert" className="mt-3 text-sm text-rose-600">{error}</p> : null}
    </section>
    <section className="mt-7">
      <h2 className="mb-3 text-lg font-bold text-neutral-900 dark:text-white">赠礼记录</h2>
      {loading ? <p className="py-8 text-center text-sm text-neutral-500">正在加载…</p> : items.length === 0 ? <p className="rounded-xl border border-dashed p-8 text-center text-sm text-neutral-500">还没有赠礼记录</p> : <ul className="space-y-3">{items.map(item => <li key={item.giftId} className="rounded-xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-950">
        <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-semibold text-neutral-900 dark:text-white">{item.planId}</span><span className="rounded-full bg-sky-50 px-3 py-1 text-xs font-bold text-sky-700">{statusLabel[item.status]}</span></div>
        <p className="mt-2 text-sm text-neutral-500">有效期 {item.durationDays} 天</p>
        {item.claimExpiresAt ? <p className="mt-1 text-xs text-neutral-500">领取截止：{new Date(item.claimExpiresAt).toLocaleString()}</p> : null}
        {item.claimedAt ? <p className="mt-1 text-xs text-neutral-500">领取时间：{new Date(item.claimedAt).toLocaleString()}</p> : null}
      </li>)}</ul>}
    </section>
  </main>
}
