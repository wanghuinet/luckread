'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { apiFetch, getApiErrorMessage } from '../../../lib/client-api.js'

type Plan = {
  planId: string
  creatorId: string
  planVersion: number
  name: string
  tier: string
  billingInterval: 'MONTHLY' | 'YEARLY'
  priceMode: 'FIXED' | 'FLEXIBLE'
  priceMinor: number | null
  minimumPriceMinor: number | null
  suggestedPriceMinor: number | null
  maximumPriceMinor: number | null
  currency: string
  benefits: string[]
}
type Envelope<T> = { data?: T; error?: { message?: string } }
type OrderData = { orderId?: string; amountMinor?: number; currency?: string }
type PlanPage = { docs?: Plan[]; hasMore?: boolean; nextCursor?: string | null }

const validCreatorId = (value: string) => /^[A-Za-z0-9][A-Za-z0-9_-]{0,255}$/.test(value)
const validPlanId = (value: unknown): value is string => typeof value === 'string' && /^plan_[a-f0-9]{64}$/.test(value)
const validCoupon = (value: string) => value === '' || /^LR[A-F0-9]{48}$/.test(value)

function money(minor: number, currency: string): string {
  const digits = new Intl.NumberFormat(undefined, { style: 'currency', currency }).resolvedOptions().maximumFractionDigits
  return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(minor / (10 ** digits))
}

function parseMinor(value: string, currency: string): number | null {
  const digits = new Intl.NumberFormat(undefined, { style: 'currency', currency }).resolvedOptions().maximumFractionDigits
  const pattern = digits === 0 ? /^(0|[1-9]\d*)$/ : new RegExp('^(0|[1-9]\\d*)(?:\\.(\\d{1,' + digits + '}))?$')
  const match = value.trim().match(pattern)
  if (!match) return null
  const whole = Number(match[1])
  const fraction = digits === 0 ? 0 : Number((match[2] ?? '').padEnd(digits, '0'))
  const amount = whole * (10 ** digits) + fraction
  return Number.isSafeInteger(amount) && amount > 0 && amount <= 2_147_483_647 ? amount : null
}

function isPlan(value: unknown, creatorId: string): value is Plan {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const plan = value as Record<string, unknown>
  return validPlanId(plan.planId) && plan.creatorId === creatorId &&
    Number.isSafeInteger(plan.planVersion) && Number(plan.planVersion) > 0 &&
    typeof plan.name === 'string' && plan.name.length > 0 &&
    (plan.billingInterval === 'MONTHLY' || plan.billingInterval === 'YEARLY') &&
    (plan.priceMode === 'FIXED'
      ? Number.isSafeInteger(plan.priceMinor) && Number(plan.priceMinor) > 0 && plan.minimumPriceMinor === null && plan.maximumPriceMinor === null
      : plan.priceMode === 'FLEXIBLE' && Number.isSafeInteger(plan.minimumPriceMinor) &&
        Number(plan.minimumPriceMinor) > 0 && Number.isSafeInteger(plan.maximumPriceMinor) &&
        Number(plan.maximumPriceMinor) >= Number(plan.minimumPriceMinor) &&
        (plan.suggestedPriceMinor === null || Number.isSafeInteger(plan.suggestedPriceMinor))) &&
    typeof plan.currency === 'string' && /^[A-Z]{3}$/.test(plan.currency) &&
    Array.isArray(plan.benefits) && plan.benefits.length <= 20 &&
    plan.benefits.every((item) => typeof item === 'string' && item.length <= 180)
}

export default function MembershipPurchaseClient({ creatorId }: { creatorId: string }) {
  const router = useRouter()
  const [plans, setPlans] = useState<Plan[]>([])
  const [loading, setLoading] = useState(true)
  const [busyPlanId, setBusyPlanId] = useState<string | null>(null)
  const [market, setMarket] = useState('')
  const [coupon, setCoupon] = useState('')
  const [flexibleAmounts, setFlexibleAmounts] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const loadPlans = useCallback(async (signal?: AbortSignal) => {
    if (!validCreatorId(creatorId)) {
      setError('创作者编号无效。')
      setLoading(false)
      return
    }
    setLoading(true)
    setError('')
    try {
      const response = await apiFetch('/api/v1/plans?creatorId=' + encodeURIComponent(creatorId), {
        method: 'GET', credentials: 'include', cache: 'no-store', signal,
        headers: { accept: 'application/json' },
      })
      const result = await response.json().catch((): null => null) as Envelope<PlanPage> | null
      if (!response.ok || !result?.data || !Array.isArray(result.data.docs)) {
        throw new Error(getApiErrorMessage(result, '暂时无法读取该创作者的公开会员方案。'))
      }
      const valid = result.data.docs.filter((plan) => isPlan(plan, creatorId))
      setPlans(valid)
      if (valid.length === 0) setNotice('该创作者目前没有可购买的公开会员方案。')
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === 'AbortError') return
      setError(cause instanceof Error ? cause.message : '会员方案加载失败。')
    } finally {
      setLoading(false)
    }
  }, [creatorId])

  useEffect(() => {
    const controller = new AbortController()
    void loadPlans(controller.signal)
    return () => controller.abort()
  }, [loadPlans])

  const normalizedCoupon = coupon.trim().toUpperCase()
  const couponValid = useMemo(() => validCoupon(normalizedCoupon), [normalizedCoupon])

  const purchase = async (plan: Plan) => {
    if (!/^[A-Z]{2}(?:-[A-Z0-9]{1,8})?$/.test(market.trim().toUpperCase())) {
      setError('请填写有效的账单国家/地区代码，例如 SG、US-CA 或 JP。')
      return
    }
    if (!couponValid) {
      setError('优惠码格式无效，请检查后重试。')
      return
    }
    const buyerMarketCode = market.trim().toUpperCase()
    const selectedAmountMinor = plan.priceMode === 'FLEXIBLE'
      ? parseMinor(flexibleAmounts[plan.planId] ?? '', plan.currency)
      : undefined
    if (plan.priceMode === 'FLEXIBLE' &&
      (selectedAmountMinor === null || selectedAmountMinor < (plan.minimumPriceMinor ?? 1) ||
       selectedAmountMinor > (plan.maximumPriceMinor ?? 2_147_483_647))) {
      setError('请输入方案允许范围内的有效金额。')
      return
    }

    setBusyPlanId(plan.planId)
    setError('')
    setNotice('')
    const semanticPayload = JSON.stringify({
      planId: plan.planId, planVersion: plan.planVersion, buyerMarketCode,
      couponCode: normalizedCoupon || null, selectedAmountMinor: selectedAmountMinor ?? null,
    })
    const storageKey = 'luckread.membership-order.' + encodeURIComponent(creatorId) + '.' +
      encodeURIComponent(plan.planId) + '.' + encodeURIComponent(buyerMarketCode) + '.' +
      encodeURIComponent(normalizedCoupon || 'no-coupon') + '.' + String(selectedAmountMinor ?? 'default')
    try {
      let idempotencyKey: string
      try {
        const stored = window.sessionStorage.getItem(storageKey)
        idempotencyKey = stored && /^[A-Za-z0-9_-]{1,128}$/.test(stored) ? stored : window.crypto.randomUUID()
        window.sessionStorage.setItem(storageKey, idempotencyKey)
      } catch {
        throw new Error('浏览器无法安全保存订单重试标识，请启用会话存储后重试。')
      }

      const eligibilityResponse = await apiFetch('/api/v1/commerce/market-eligibility?' +
        new URLSearchParams({ planId: plan.planId, buyerMarketCode }).toString(), {
        method: 'GET', credentials: 'include', cache: 'no-store',
        headers: { accept: 'application/json' },
      })
      const eligibility = await eligibilityResponse.json().catch((): null => null) as Envelope<{ eligible?: boolean; marketCode?: string }> | null
      if (!eligibilityResponse.ok || eligibility?.data?.eligible !== true ||
          eligibility.data.marketCode !== buyerMarketCode) {
        throw new Error(getApiErrorMessage(eligibility, '该会员方案目前不允许在所选市场购买。'))
      }

      const body = {
        buyerMarketCode,
        items: [{ itemRef: plan.planId, quantity: 1, ...(selectedAmountMinor === undefined ? {} : { selectedAmountMinor }) }],
        ...(normalizedCoupon ? { couponCode: normalizedCoupon } : {}),
      }
      const orderResponse = await apiFetch('/api/v1/commerce/orders', {
        method: 'POST', credentials: 'include', cache: 'no-store',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          'Idempotency-Key': idempotencyKey,
        },
        body: JSON.stringify(body),
      })
      const orderResult = await orderResponse.json().catch((): null => null) as Envelope<OrderData> | null
      const orderId = orderResult?.data?.orderId
      if (!orderResponse.ok || typeof orderId !== 'string' || !/^ord_[A-Za-z0-9_-]{1,90}$/.test(orderId)) {
        throw new Error(getApiErrorMessage(orderResult, '订单创建失败，暂未进入支付。'))
      }
      // Never calculate a discount or payable amount in the browser; checkout reads the immutable server order.
      window.sessionStorage.removeItem(storageKey)
      router.push('/checkout?orderId=' + encodeURIComponent(orderId))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '暂时无法创建订单。')
    } finally {
      setBusyPlanId(null)
    }
  }

  return (
    <main className="mx-auto min-h-screen w-full max-w-3xl px-4 py-10">
      <header className="mb-8">
        <p className="text-xs font-bold uppercase tracking-[0.18em] text-light-secondary">LUCKREAD MEMBERSHIP</p>
        <h1 className="mt-2 text-2xl font-bold">创作者会员方案</h1>
        <p className="mt-2 text-sm text-light-secondary">价格、折扣、税额和最终应付金额均由服务端权威计算；本页面不会自行计算折扣。</p>
      </header>

      <section className="mb-6 grid gap-3 rounded-2xl border border-light-border p-4 dark:border-dark-border">
        <label className="grid gap-1 text-sm font-medium">
          账单国家/地区代码
          <input className="min-h-11 rounded-lg border border-light-border bg-transparent px-3 dark:border-dark-border"
            autoComplete="country" maxLength={11} placeholder="例如 SG、US-CA、JP"
            value={market} onChange={(event) => setMarket(event.target.value.toUpperCase())} />
        </label>
        <label className="grid gap-1 text-sm font-medium">
          优惠码（可选）
          <input className="min-h-11 rounded-lg border border-light-border bg-transparent px-3 font-mono uppercase dark:border-dark-border"
            autoComplete="off" maxLength={50} placeholder="LR…" value={coupon}
            onChange={(event) => setCoupon(event.target.value.toUpperCase())} />
        </label>
        <p className="text-xs text-light-secondary">优惠码会由 W07 在创建订单时重新验证；是否适用及折扣金额以订单快照为准。</p>
      </section>

      {error ? <p className="mb-4 rounded-lg border border-red-300 px-3 py-2 text-sm text-red-700" role="alert">{error}</p> : null}
      {notice ? <p className="mb-4 text-sm text-light-secondary" role="status">{notice}</p> : null}
      {loading ? <p className="py-8 text-sm text-light-secondary" role="status">正在加载会员方案…</p> : null}

      <div className="grid gap-4">
        {plans.map((plan) => (
          <article className="rounded-2xl border border-light-border p-5 dark:border-dark-border" key={plan.planId}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold">{plan.name}</h2>
                <p className="mt-1 text-sm text-light-secondary">
                  {plan.billingInterval === 'MONTHLY' ? '按月' : '按年'} · 方案版本 {plan.planVersion}
                </p>
              </div>
              <p className="text-lg font-bold tabular-nums">
                {plan.priceMode === 'FIXED' && plan.priceMinor !== null
                  ? money(plan.priceMinor, plan.currency)
                  : '自定义金额'}
              </p>
            </div>
            {plan.priceMode === 'FLEXIBLE' ? (
              <label className="mt-4 grid max-w-sm gap-1 text-sm font-medium">
                购买金额（{plan.currency}）
                <input className="min-h-11 rounded-lg border border-light-border bg-transparent px-3 dark:border-dark-border"
                  inputMode="decimal" value={flexibleAmounts[plan.planId] ?? ''}
                  onChange={(event) => setFlexibleAmounts((current) => ({ ...current, [plan.planId]: event.target.value }))}
                  placeholder={money(plan.suggestedPriceMinor ?? plan.minimumPriceMinor ?? 1, plan.currency)} />
                <span className="text-xs text-light-secondary">
                  范围：{money(plan.minimumPriceMinor ?? 1, plan.currency)} – {money(plan.maximumPriceMinor ?? 1, plan.currency)}
                </span>
              </label>
            ) : null}
            {plan.benefits.length ? (
              <ul className="mt-4 list-disc space-y-1 pl-5 text-sm">
                {plan.benefits.map((benefit, index) => <li key={index}>{benefit}</li>)}
              </ul>
            ) : null}
            <button className="mt-5 min-h-11 rounded-full bg-main-accent px-5 text-sm font-bold text-white disabled:cursor-wait disabled:opacity-50"
              disabled={busyPlanId !== null} onClick={() => void purchase(plan)} type="button">
              {busyPlanId === plan.planId ? '正在创建订单…' : '选择此方案'}
            </button>
          </article>
        ))}
      </div>
      <p className="mt-8 text-xs text-light-secondary">
        市场准入检查仅用于购买前提示；创建订单时 W07 会再次校验。若市场、税务、卖方或支付条件未获准，系统将拒绝下单。此页面不会开启生产支付。
      </p>
      <button className="mt-5 text-sm underline" onClick={() => router.back()} type="button">返回</button>
    </main>
  )
}
