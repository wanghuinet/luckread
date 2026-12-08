import { expect, test } from '@playwright/test'

const creatorId = 'creator-phase2'
const planId = 'plan_' + 'a'.repeat(64)
const couponCode = 'LR' + 'A'.repeat(48)
const orderId = 'ord_' + 'b'.repeat(26)

const activePlan = {
  planId,
  creatorId,
  planVersion: 3,
  name: 'Supporter',
  tier: 'supporter',
  billingInterval: 'MONTHLY',
  priceMode: 'FIXED',
  priceMinor: 1200,
  minimumPriceMinor: null as number | null,
  suggestedPriceMinor: null as number | null,
  maximumPriceMinor: null as number | null,
  currency: 'USD',
  benefits: ['Member-only posts'],
}

async function openPurchasePage(page: import('@playwright/test').Page) {
  await page.route('**/api/v1/plans**', async (route) => {
    expect(new URL(route.request().url()).searchParams.get('creatorId')).toBe(creatorId)
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: { docs: [activePlan], hasMore: false, nextCursor: null } }),
    })
  })
  await page.goto('/membership/' + creatorId)
  await expect(page.getByRole('heading', { name: 'Supporter' })).toBeVisible()
}

test('fails closed for an invalid coupon before market or order requests', async ({ page }) => {
  let eligibilityCalls = 0
  let orderCalls = 0
  await openPurchasePage(page)
  await page.route('**/api/v1/commerce/market-eligibility**', async (route) => {
    eligibilityCalls += 1
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { eligible: true, marketCode: 'SG' } }) })
  })
  await page.route('**/api/v1/commerce/orders', async (route) => {
    orderCalls += 1
    await route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
  })

  await page.getByLabel('账单国家/地区代码').fill('SG')
  await page.getByLabel('优惠码（可选）').fill('NOT-A-COUPON')
  await page.getByRole('button', { name: '选择此方案' }).click()

  await expect(page.locator('p[role="alert"]')).toContainText('优惠码格式无效')
  expect(eligibilityCalls).toBe(0)
  expect(orderCalls).toBe(0)
})

test('blocks order creation when the server rejects the buyer market', async ({ page }) => {
  let orderCalls = 0
  await openPurchasePage(page)
  await page.route('**/api/v1/commerce/market-eligibility**', async (route) => {
    await route.fulfill({
      status: 403,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'MARKET_NOT_ELIGIBLE', message: 'Market is not eligible' } }),
    })
  })
  await page.route('**/api/v1/commerce/orders', async (route) => {
    orderCalls += 1
    await route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
  })

  await page.getByLabel('账单国家/地区代码').fill('SG')
  await page.getByRole('button', { name: '选择此方案' }).click()

  await expect(page.locator('p[role="alert"]')).toContainText('Market is not eligible')
  expect(orderCalls).toBe(0)
})

test('creates a server-priced coupon order and reuses the exact idempotency key after an uncertain retry', async ({ page }) => {
  const orderAttempts: Array<{ key: string | undefined; body: unknown }> = []
  let eligibilityCalls = 0
  await openPurchasePage(page)
  await page.route('**/api/v1/commerce/market-eligibility**', async (route) => {
    eligibilityCalls += 1
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: { eligible: true, marketCode: 'SG', checkedAt: '2026-12-07T00:00:00.000Z' } }),
    })
  })
  await page.route('**/api/v1/commerce/orders', async (route) => {
    const request = route.request()
    orderAttempts.push({
      key: request.headers()['idempotency-key'],
      body: request.postDataJSON(),
    })
    if (orderAttempts.length === 1) {
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'TEMPORARY_UNAVAILABLE', message: 'Retry safely' } }),
      })
      return
    }
    await route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({ data: { orderId } }),
    })
  })

  await page.getByLabel('账单国家/地区代码').fill('SG')
  await page.getByLabel('优惠码（可选）').fill(couponCode)
  await page.getByRole('button', { name: '选择此方案' }).click()
  await expect(page.locator('p[role="alert"]')).toContainText('Retry safely')
  await page.getByRole('button', { name: '选择此方案' }).click()

  await expect(page).toHaveURL('/checkout?orderId=' + orderId)
  expect(eligibilityCalls).toBe(2)
  expect(orderAttempts).toHaveLength(2)
  expect(orderAttempts[0]?.key).toBeTruthy()
  expect(orderAttempts[1]?.key).toBe(orderAttempts[0]?.key)
  expect(orderAttempts[1]?.body).toEqual(orderAttempts[0]?.body)
  expect(orderAttempts[0]?.body).toMatchObject({
    buyerMarketCode: 'SG',
    couponCode,
    items: [{ itemRef: planId, quantity: 1 }],
  })
  const storedValues = await page.evaluate(() => Object.values(sessionStorage))
  expect(storedValues.join(' ')).not.toContain(couponCode)
})

test('uses a new idempotency key when the coupon changes after an uncertain attempt', async ({ page }) => {
  const attempts: Array<{ key: string | undefined; body: Record<string, unknown> }> = []
  await openPurchasePage(page)
  await page.route('**/api/v1/commerce/market-eligibility**', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { eligible: true, marketCode: 'SG', checkedAt: '2026-12-07T00:00:00.000Z' } }) })
  })
  await page.route('**/api/v1/commerce/orders', async (route) => {
    const request = route.request()
    attempts.push({ key: request.headers()['idempotency-key'], body: request.postDataJSON() as Record<string, unknown> })
    await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'TEMPORARY_UNAVAILABLE', message: 'Retry safely' } }) })
  })

  await page.getByLabel('账单国家/地区代码').fill('SG')
  await page.getByLabel('优惠码（可选）').fill(couponCode)
  await page.getByRole('button', { name: '选择此方案' }).click()
  await expect(page.locator('p[role="alert"]')).toContainText('Retry safely')

  const changedCoupon = 'LR' + 'B'.repeat(48)
  await page.getByLabel('优惠码（可选）').fill(changedCoupon)
  await page.getByRole('button', { name: '选择此方案' }).click()
  await expect(page.locator('p[role="alert"]')).toContainText('Retry safely')

  expect(attempts).toHaveLength(2)
  expect(attempts[0]?.key).toBeTruthy()
  expect(attempts[1]?.key).toBeTruthy()
  expect(attempts[1]?.key).not.toBe(attempts[0]?.key)
  expect(attempts[0]?.body.couponCode).toBe(couponCode)
  expect(attempts[1]?.body.couponCode).toBe(changedCoupon)
})
