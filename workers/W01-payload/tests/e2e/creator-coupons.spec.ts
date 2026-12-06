import { expect, test } from '@playwright/test'

const planId = 'plan_' + 'a'.repeat(64)
const couponId = 'cpc_' + 'b'.repeat(32)
const code = 'LR' + 'A'.repeat(48)

const plan = {
  planId,
  creatorId: 'creator-phase5b',
  planVersion: 1,
  name: 'Standard Supporter',
  tier: 'supporter',
  billingInterval: 'MONTHLY',
  priceMode: 'FIXED',
  priceMinor: 1000,
  minimumPriceMinor: null as number | null,
  suggestedPriceMinor: null as number | null,
  maximumPriceMinor: null as number | null,
  offerKind: 'STANDARD',
  foundingCapacity: null as number | null,
  currency: 'USD',
  benefits: ['Member-only posts'],
  status: 'ACTIVE',
  visibility: 'PUBLIC',
  version: 2,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  etag: '"lr-plan-v2"',
  replayed: false,
}

const coupon = (status: string, definitionVersion: number) => ({
  couponId,
  issuerType: 'CREATOR',
  issuerId: 'creator-phase5b',
  version: 1,
  definitionVersion,
  status,
  productType: 'MEMBERSHIP_PLAN',
  scopeRef: planId,
  currency: 'USD',
  discountMethod: 'PERCENT_BPS',
  discountValue: 1500,
  minimumSubtotalMinor: 0,
  maximumRedemptions: 10,
  perBuyerLimit: 1,
  startsAt: '2026-12-06T00:00:00.000Z',
  endsAt: '2027-01-06T23:59:59.999Z',
  refundPolicy: 'NO_RESTORE',
  code: null as string | null,
  codeAvailableOnce: false,
  replayed: false,
})

test('creator creates a coupon, receives the code once, and publishes it', async ({ page }) => {
  let published = false
  await page.route('**/api/v1/membership/plans?limit=50', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: { docs: [plan], nextCursor: null, hasMore: false } }),
    })
  })
  await page.route('**/api/v1/commerce/coupons**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (request.method() === 'GET' && url.pathname === `/api/v1/commerce/coupons/${couponId}`) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { ETag: '"coupon-definition-v' + (published ? '2' : '1') + '"' },
        body: JSON.stringify({ data: coupon(published ? 'PUBLISHED' : 'DRAFT', published ? 2 : 1) }),
      })
      return
    }
    if (request.method() === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: { items: published ? [coupon('PUBLISHED', 2)] : [], hasMore: false } }),
      })
      return
    }
    if (request.method() === 'POST' && url.pathname === '/api/v1/commerce/coupons') {
      const body = request.postDataJSON() as Record<string, unknown>
      expect(body).toMatchObject({
        productType: 'MEMBERSHIP_PLAN',
        scopeRef: planId,
        currency: 'USD',
        discount: { method: 'PERCENT_BPS', basisPoints: 1500 },
        maximumRedemptions: 10,
        perBuyerLimit: 1,
        refundPolicy: 'NO_RESTORE',
      })
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ data: { ...coupon('DRAFT', 1), code, codeAvailableOnce: true } }),
      })
      return
    }
    if (request.method() === 'POST' && url.pathname.endsWith('/publish')) {
      expect(request.headers()['if-match']).toBe('"coupon-definition-v1"')
      expect(request.postDataJSON()).toEqual({ expectedVersion: 1 })
      published = true
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: coupon('PUBLISHED', 2) }),
      })
      return
    }
    await route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: 'unexpected request' }) })
  })

  await page.goto('/e2e/creator-coupons')
  await expect(page.getByRole('heading', { name: '优惠券与折扣' })).toBeVisible()
  await page.getByLabel('基点（100 = 1%）').fill('1500')
  await page.getByLabel('最大使用次数').fill('10')
  await page.getByRole('button', { name: '创建并发布优惠券' }).click()

  await expect(page.getByText(code)).toBeVisible()
  await expect(page.getByText('优惠券已发布。优惠码仅显示这一次。')).toBeVisible()
  await expect(page.getByText('PUBLISHED')).toBeVisible()
  await expect(page.locator('table')).not.toContainText(code)
})
