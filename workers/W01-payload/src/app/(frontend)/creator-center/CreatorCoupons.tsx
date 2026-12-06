'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { fetchJson } from '../../../lib/client-api.js'

type Plan = {
  planId: string
  name: string
  currency: string
  priceMode: 'FIXED' | 'FLEXIBLE'
  priceMinor: number | null
  status: string
  visibility: string
  offerKind: string
}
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
  startsAt: string
  endsAt: string
}
type Envelope = { data?: unknown; error?: { message?: string } }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

const unwrap = (value: unknown): unknown => isRecord(value) ? value.data : undefined

function validPlan(value: unknown): value is Plan {
  if (!isRecord(value)) return false
  return typeof value.planId === 'string' && /^plan_[a-f0-9]{64}$/.test(value.planId) &&
    typeof value.name === 'string' && typeof value.currency === 'string' &&
    /^[A-Z]{3}$/.test(value.currency) &&
    (value.priceMode === 'FIXED' || value.priceMode === 'FLEXIBLE') &&
    (value.priceMinor === null || (typeof value.priceMinor === 'number' && Number.isSafeInteger(value.priceMinor))) &&
    typeof value.status === 'string' && typeof value.visibility === 'string' &&
    typeof value.offerKind === 'string'
}

function validCoupon(value: unknown): value is Coupon {
  if (!isRecord(value)) return false
  return typeof value.couponId === 'string' && /^cpc_[a-f0-9]{32}$/.test(value.couponId) &&
    Number.isSafeInteger(value.version) && Number.isSafeInteger(value.definitionVersion) &&
    ['DRAFT', 'PUBLISHED', 'SUSPENDED', 'EXPIRED', 'REVOKED'].includes(String(value.status)) &&
    value.productType === 'MEMBERSHIP_PLAN' && typeof value.scopeRef === 'string' &&
    typeof value.currency === 'string' && /^[A-Z]{3}$/.test(value.currency) &&
    ['FIXED_AMOUNT', 'PERCENT_BPS'].includes(String(value.discountMethod)) &&
    typeof value.discountValue === 'number' && Number.isSafeInteger(value.discountValue) &&
    typeof value.startsAt === 'string' && typeof value.endsAt === 'string' && value.code === null
}

const money = (minor: number, currency: string) => new Intl.NumberFormat(undefined, {
  style: 'currency', currency, maximumFractionDigits: 2,
}).format(minor / 100)

export default function CreatorCoupons({ locale = 'zh-CN' }: { locale?: 'zh-CN' | 'en-US' }) {
  const en = locale === 'en-US'
  const [plans, setPlans] = useState<Plan[]>([])
  const [coupons, setCoupons] = useState<Coupon[]>([])
  const [planId, setPlanId] = useState('')
  const [method, setMethod] = useState<'FIXED_AMOUNT' | 'PERCENT_BPS'>('PERCENT_BPS')
  const [value, setValue] = useState('1000')
  const [maximum, setMaximum] = useState('100')
  const [endsOn, setEndsOn] = useState(() => new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10))
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [oneTimeCode, setOneTimeCode] = useState('')

  const selectedPlan = useMemo(() => plans.find((plan) => plan.planId === planId) ?? null, [plans, planId])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [planResult, couponResult] = await Promise.all([
        fetchJson<Envelope>('/api/v1/membership/plans?limit=50', {
          credentials: 'include', cache: 'no-store', headers: { accept: 'application/json' },
        }),
        fetchJson<Envelope>('/api/v1/commerce/coupons?limit=50', {
          credentials: 'include', cache: 'no-store', headers: { accept: 'application/json' },
        }),
      ])
      const planData = unwrap(planResult.data)
      const couponData = unwrap(couponResult.data)
      if (!planResult.response.ok || !isRecord(planData) || !Array.isArray(planData.docs) ||
          !planData.docs.every(validPlan)) throw new Error(en ? 'Could not load membership plans.' : '无法读取会员方案。')
      if (!couponResult.response.ok || !isRecord(couponData) || !Array.isArray(couponData.items) ||
          !couponData.items.every(validCoupon)) throw new Error(en ? 'Could not load coupons.' : '无法读取优惠券。')
      const eligiblePlans = (planData.docs as Plan[]).filter((plan) =>
        plan.status === 'ACTIVE' && plan.visibility === 'PUBLIC' &&
        plan.offerKind === 'STANDARD' && plan.priceMode === 'FIXED' &&
        typeof plan.priceMinor === 'number' && plan.priceMinor > 0)
      setPlans(eligiblePlans)
      setCoupons(couponData.items as Coupon[])
      setPlanId((current) => eligiblePlans.some((plan) => plan.planId === current)
        ? current : eligiblePlans[0]?.planId ?? '')
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : (en ? 'Coupon data unavailable.' : '优惠券数据暂不可用。'))
    } finally {
      setLoading(false)
    }
  }, [en])

  useEffect(() => { void Promise.resolve().then(load) }, [load])

  const createCoupon = async () => {
    if (!selectedPlan || busy) return
    const discountValue = Number(value)
    const maxRedemptions = Number(maximum)
    const end = new Date(endsOn + 'T23:59:59.999Z')
    if (!Number.isSafeInteger(discountValue) ||
        (method === 'FIXED_AMOUNT' ? discountValue < 1 : discountValue < 1 || discountValue > 9999) ||
        !Number.isSafeInteger(maxRedemptions) || maxRedemptions < 1 || maxRedemptions > 100000 ||
        !Number.isFinite(end.getTime()) || end.getTime() <= Date.now()) {
      setError(en ? 'Check the discount, redemption limit and expiry date.' : '请检查折扣数值、使用次数和有效期。')
      return
    }
    setBusy(true)
    setError('')
    setMessage('')
    setOneTimeCode('')
    try {
      const createKey = crypto.randomUUID()
      const created = await fetchJson<Envelope>('/api/v1/commerce/coupons', {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: { 'content-type': 'application/json', 'Idempotency-Key': createKey },
        body: JSON.stringify({
          productType: 'MEMBERSHIP_PLAN',
          scopeRef: selectedPlan.planId,
          currency: selectedPlan.currency,
          discount: method === 'FIXED_AMOUNT'
            ? { method, amountMinor: discountValue }
            : { method, basisPoints: discountValue },
          minimumSubtotalMinor: 0,
          maximumRedemptions: maxRedemptions,
          perBuyerLimit: 1,
          eligibleBuyerRules: {},
          refundPolicy: 'NO_RESTORE',
          startsAt: new Date().toISOString(),
          endsAt: end.toISOString(),
        }),
      })
      const data = unwrap(created.data)
      if (!created.response.ok || !isRecord(data) ||
          typeof data.couponId !== 'string' || typeof data.code !== 'string' ||
          !/^LR[A-F0-9]{48}$/.test(data.code) || data.status !== 'DRAFT' ||
          !Number.isSafeInteger(data.version)) {
        throw new Error(en ? 'Coupon creation could not be verified.' : '优惠券创建结果无法验证。')
      }
      setOneTimeCode(data.code)
      const publishKey = crypto.randomUUID()
      const published = await fetchJson<Envelope>(`/api/v1/commerce/coupons/${data.couponId}/publish`, {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: {
          'content-type': 'application/json',
          'Idempotency-Key': publishKey,
          'If-Match': '"coupon-definition-v1"',
        },
        body: JSON.stringify({ expectedVersion: data.version }),
      })
      if (!published.response.ok) {
        setMessage(en
          ? 'Coupon created as a draft. Copy the one-time code now; publish it from the coupon list after refreshing.'
          : '优惠券已创建为草稿。请先复制一次性优惠码，刷新后可在列表中发布。')
      } else {
        setMessage(en ? 'Coupon published. The code is shown only once.' : '优惠券已发布。优惠码仅显示这一次。')
      }
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : (en ? 'Coupon creation failed.' : '创建优惠券失败。'))
    } finally {
      setBusy(false)
    }
  }

  const mutate = async (coupon: Coupon, action: 'publish' | 'suspend' | 'revoke') => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const result = await fetchJson<Envelope>(`/api/v1/commerce/coupons/${coupon.couponId}/${action}`, {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: {
          'content-type': 'application/json',
          'Idempotency-Key': crypto.randomUUID(),
          'If-Match': '"coupon-definition-v' + coupon.definitionVersion + '"',
        },
        body: JSON.stringify({ expectedVersion: coupon.definitionVersion }),
      })
      if (!result.response.ok) throw new Error(en ? 'Coupon status update failed.' : '优惠券状态更新失败。')
      setMessage(en ? 'Coupon status updated.' : '优惠券状态已更新。')
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : (en ? 'Coupon update failed.' : '优惠券更新失败。'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section id="creator-coupons" className="mt-8 rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm dark:border-neutral-800 dark:bg-neutral-950">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold tracking-[0.18em] text-neutral-500">MEMBERSHIP COMMERCE</p>
          <h2 className="mt-1 text-xl font-semibold text-neutral-900 dark:text-white">{en ? 'Coupons & discounts' : '优惠券与折扣'}</h2>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-neutral-600 dark:text-neutral-400">
            {en ? 'Create creator-owned discounts for public fixed-price membership plans. Codes are shown once and never appear in the list.' : '为公开固定价格会员方案创建创作者优惠券。优惠码只显示一次，列表不会再次显示。'}
          </p>
        </div>
        <button type="button" onClick={() => void load()} disabled={loading || busy} className="rounded-lg border border-neutral-300 px-3 py-2 text-sm font-medium disabled:opacity-50 dark:border-neutral-700">
          {en ? 'Refresh' : '刷新'}
        </button>
      </div>

      {error ? <p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-300">{error}</p> : null}
      {message ? <p role="status" className="mt-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200">{message}</p> : null}
      {oneTimeCode ? (
        <div className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-4 dark:border-amber-900 dark:bg-amber-950/20">
          <p className="text-sm font-semibold">{en ? 'Copy your one-time coupon code now' : '请立即复制一次性优惠码'}</p>
          <code className="mt-2 block break-all text-sm">{oneTimeCode}</code>
          <button type="button" onClick={() => void navigator.clipboard?.writeText(oneTimeCode)} className="mt-3 rounded-lg bg-neutral-900 px-3 py-2 text-sm font-medium text-white dark:bg-white dark:text-neutral-900">
            {en ? 'Copy code' : '复制优惠码'}
          </button>
        </div>
      ) : null}

      <div className="mt-5 grid gap-3 md:grid-cols-2 lg:grid-cols-4">
        <label className="grid gap-1 text-sm">
          <span>{en ? 'Membership plan' : '会员方案'}</span>
          <select value={planId} onChange={(event) => setPlanId(event.target.value)} disabled={busy || plans.length === 0} className="min-h-10 rounded-lg border border-neutral-300 bg-transparent px-3 dark:border-neutral-700">
            {plans.map((plan) => <option key={plan.planId} value={plan.planId}>{plan.name} · {plan.currency}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          <span>{en ? 'Discount type' : '折扣类型'}</span>
          <select value={method} onChange={(event) => setMethod(event.target.value as typeof method)} disabled={busy} className="min-h-10 rounded-lg border border-neutral-300 bg-transparent px-3 dark:border-neutral-700">
            <option value="PERCENT_BPS">{en ? 'Percentage' : '百分比'}</option>
            <option value="FIXED_AMOUNT">{en ? 'Fixed amount (minor units)' : '固定金额（最小货币单位）'}</option>
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          <span>{method === 'PERCENT_BPS' ? (en ? 'Basis points (100 = 1%)' : '基点（100 = 1%）') : (en ? 'Amount in minor units' : '金额（最小货币单位）')}</span>
          <input inputMode="numeric" value={value} onChange={(event) => setValue(event.target.value)} disabled={busy} className="min-h-10 rounded-lg border border-neutral-300 bg-transparent px-3 dark:border-neutral-700" />
        </label>
        <label className="grid gap-1 text-sm">
          <span>{en ? 'Maximum redemptions' : '最大使用次数'}</span>
          <input inputMode="numeric" value={maximum} onChange={(event) => setMaximum(event.target.value)} disabled={busy} className="min-h-10 rounded-lg border border-neutral-300 bg-transparent px-3 dark:border-neutral-700" />
        </label>
        <label className="grid gap-1 text-sm md:col-span-2">
          <span>{en ? 'Valid through (UTC)' : '有效期至（UTC）'}</span>
          <input type="date" value={endsOn} onChange={(event) => setEndsOn(event.target.value)} disabled={busy} className="min-h-10 rounded-lg border border-neutral-300 bg-transparent px-3 dark:border-neutral-700" />
        </label>
        <div className="flex items-end md:col-span-2">
          <button type="button" onClick={() => void createCoupon()} disabled={busy || loading || !selectedPlan} className="min-h-10 rounded-lg bg-neutral-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 dark:bg-white dark:text-neutral-900">
            {busy ? (en ? 'Working…' : '处理中…') : (en ? 'Create & publish coupon' : '创建并发布优惠券')}
          </button>
          {plans.length === 0 && !loading ? <p className="ml-3 text-sm text-neutral-500">{en ? 'Publish a fixed-price standard membership plan first.' : '请先发布固定价格的普通会员方案。'}</p> : null}
        </div>
      </div>

      <div className="mt-6 overflow-x-auto">
        <h3 className="mb-2 text-base font-semibold">{en ? 'Your coupons' : '我的优惠券'}</h3>
        {loading ? <p className="text-sm text-neutral-500">{en ? 'Loading…' : '加载中…'}</p> : coupons.length === 0
          ? <p className="text-sm text-neutral-500">{en ? 'No coupons yet.' : '暂无优惠券。'}</p>
          : <table className="w-full min-w-[620px] text-left text-sm">
              <thead><tr className="border-b border-neutral-200 dark:border-neutral-800"><th className="py-2 pr-3">{en ? 'Coupon' : '优惠券'}</th><th className="py-2 pr-3">{en ? 'Discount' : '折扣'}</th><th className="py-2 pr-3">{en ? 'Status' : '状态'}</th><th className="py-2 pr-3">{en ? 'Expiry' : '有效期'}</th><th className="py-2">{en ? 'Actions' : '操作'}</th></tr></thead>
              <tbody>{coupons.map((coupon) => <tr key={coupon.couponId} className="border-b border-neutral-100 dark:border-neutral-900">
                <td className="py-3 pr-3"><span className="font-mono text-xs">{coupon.couponId}</span><span className="block text-xs text-neutral-500">{plans.find((plan) => plan.planId === coupon.scopeRef)?.name ?? coupon.scopeRef}</span></td>
                <td className="py-3 pr-3">{coupon.discountMethod === 'PERCENT_BPS' ? (coupon.discountValue / 100).toFixed(2) + '%' : money(coupon.discountValue, coupon.currency)}</td>
                <td className="py-3 pr-3">{coupon.status}</td>
                <td className="py-3 pr-3">{new Date(coupon.endsAt).toLocaleDateString()}</td>
                <td className="py-3"><div className="flex gap-2">
                  {coupon.status === 'DRAFT' || coupon.status === 'SUSPENDED' ? <button type="button" disabled={busy} onClick={() => void mutate(coupon, 'publish')} className="underline">{en ? 'Publish' : '发布'}</button> : null}
                  {coupon.status === 'PUBLISHED' ? <button type="button" disabled={busy} onClick={() => void mutate(coupon, 'suspend')} className="underline">{en ? 'Suspend' : '暂停'}</button> : null}
                  {coupon.status !== 'REVOKED' && coupon.status !== 'EXPIRED' ? <button type="button" disabled={busy} onClick={() => void mutate(coupon, 'revoke')} className="underline text-red-600">{en ? 'Revoke' : '撤销'}</button> : null}
                </div></td>
              </tr>)}</tbody>
            </table>}
      </div>
    </section>
  )
}
