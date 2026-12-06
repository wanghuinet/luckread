'use client'

import { useCallback, useEffect, useState } from 'react'
import { fetchJson } from '../../../lib/client-api.js'

type Coupon = {
  couponId: string
  version: number
  definitionVersion: number
  status: 'DRAFT' | 'PUBLISHED' | 'SUSPENDED' | 'EXPIRED' | 'REVOKED'
  productType: 'MEMBERSHIP_PLAN' | 'SINGLE_ARTICLE'
  scopeRef: string
  currency: string
  discountMethod: 'FIXED_AMOUNT' | 'PERCENT_BPS'
  discountValue: number
  minimumSubtotalMinor: number
  maximumRedemptions: number | null
  perBuyerLimit: number
  startsAt: string
  endsAt: string
  codeAvailableOnce: false
}
type Envelope = { data?: { items?: Coupon[]; nextCursor?: string | null }; error?: { message?: string } }

export default function CouponsPageClient({ locale = 'zh-CN' }: { locale?: 'zh-CN' | 'en-US' }) {
  const en = locale === 'en-US'
  const [items, setItems] = useState<Coupon[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const load = useCallback(async (append = false, after: string | null = null) => {
    setBusy(true)
    setError('')
    try {
      const query = new URLSearchParams({ limit: '20' })
      if (after) query.set('cursor', after)
      const { response, data: body } = await fetchJson<Envelope>(
        '/api/v1/commerce/coupons?' + query.toString(),
        { credentials: 'include', cache: 'no-store', headers: { accept: 'application/json' } },
      )
      if (response.status === 401) {
        window.location.assign('/login?returnTo=%2Fcreator-center%2Fcoupons')
        return
      }
      if (!response.ok || !Array.isArray(body.data?.items) ||
          !(body.data.nextCursor === null || typeof body.data.nextCursor === 'string')) {
        throw new Error(body.error?.message || (en ? 'Could not load coupons.' : '无法读取优惠券。'))
      }
      setItems((current) => append ? [...current, ...body.data!.items!] : body.data!.items!)
      setNextCursor(body.data.nextCursor)
      setCursor(after)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : (en ? 'Could not load coupons.' : '无法读取优惠券。'))
    } finally { setBusy(false) }
  }, [en])
  useEffect(() => { void load() }, [load])
  const status = (value: Coupon['status']) => ({
    DRAFT: en ? 'Draft' : '草稿',
    PUBLISHED: en ? 'Published' : '已发布',
    SUSPENDED: en ? 'Suspended' : '已暂停',
    EXPIRED: en ? 'Expired' : '已过期',
    REVOKED: en ? 'Revoked' : '已撤销',
  })[value]
  const discount = (coupon: Coupon) => coupon.discountMethod === 'FIXED_AMOUNT'
    ? (coupon.discountValue / 100).toFixed(2) + ' ' + coupon.currency
    : (coupon.discountValue / 100).toFixed(2) + '%'
  return <main className="mx-auto w-full max-w-5xl space-y-6 px-4 py-8">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <p className="text-sm text-muted-foreground">{en ? 'Creator commerce' : '创作者商业中心'}</p>
        <h1 className="text-2xl font-semibold">{en ? 'Coupons' : '优惠券管理'}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{en ? 'Manage your coupon definitions and lifecycle.' : '查看优惠券、折扣规则及当前生命周期状态。'}</p>
      </div>
      <button type="button" onClick={() => void load()} disabled={busy}
        className="rounded-md border px-4 py-2 text-sm disabled:opacity-50">
        {busy ? (en ? 'Loading…' : '加载中…') : (en ? 'Refresh' : '刷新')}
      </button>
    </header>
    {error && <p role="alert" className="rounded-md border border-red-300 p-3 text-sm text-red-700">{error}</p>}
    {!busy && items.length === 0 && !error &&
      <p className="rounded-lg border p-6 text-sm text-muted-foreground">{en ? 'No coupons yet.' : '目前还没有优惠券。'}</p>}
    <div className="space-y-3">
      {items.map((coupon) => <article key={coupon.couponId} className="rounded-lg border p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <strong>{coupon.productType === 'MEMBERSHIP_PLAN' ? (en ? 'Membership' : '会员方案') : (en ? 'Article' : '单篇文章')} · {discount(coupon)}</strong>
          <span className="rounded-full bg-muted px-3 py-1 text-xs">{status(coupon.status)}</span>
        </div>
        <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
          <div><dt className="text-muted-foreground">{en ? 'Coupon ID' : '优惠券 ID'}</dt><dd className="break-all font-mono">{coupon.couponId}</dd></div>
          <div><dt className="text-muted-foreground">{en ? 'Version' : '版本'}</dt><dd>{coupon.definitionVersion}</dd></div>
          <div><dt className="text-muted-foreground">{en ? 'Valid until' : '有效期至'}</dt><dd>{new Date(coupon.endsAt).toLocaleString(en ? 'en-US' : 'zh-CN')}</dd></div>
          <div><dt className="text-muted-foreground">{en ? 'Per-buyer limit' : '每位买家限用'}</dt><dd>{coupon.perBuyerLimit}</dd></div>
        </dl>
        <p className="mt-3 text-xs text-muted-foreground">{en ? 'The raw coupon code is shown only once at creation and is never retrievable from this list.' : '优惠码仅在创建成功时展示一次；此列表不会返回或重新显示原始优惠码。'}</p>
      </article>)}
    </div>
    {nextCursor && <button type="button" disabled={busy} onClick={() => void load(true, nextCursor)}
      className="w-full rounded-md border px-4 py-3 text-sm disabled:opacity-50">
      {en ? 'Load more' : '加载更多'}
    </button>}
  </main>
}
