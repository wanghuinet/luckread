import { expect, test } from '@playwright/test'

const planId = 'plan_' + 'a'.repeat(64)

const plan = (overrides: Record<string, unknown> = {}) => ({
  planId,
  creatorId: 'creator-phase2',
  planVersion: 1,
  name: 'Founding Supporter',
  tier: 'founding_supporter',
  billingInterval: 'MONTHLY',
  priceMode: 'FLEXIBLE',
  priceMinor: null as number | null,
  minimumPriceMinor: 500,
  suggestedPriceMinor: 1000,
  maximumPriceMinor: 2000,
  offerKind: 'FOUNDING',
  foundingCapacity: 10,
  currency: 'USD',
  benefits: ['Member-only posts'],
  status: 'DRAFT',
  visibility: 'PRIVATE',
  version: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  etag: '"lr-plan-v1"',
  replayed: false,
  ...overrides,
})

test.beforeEach(async ({ page }) => {
  await page.route('**/api/v1/membership/plans**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const method = request.method()

    if (method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: { docs: [], nextCursor: null, hasMore: false } }),
      })
      return
    }

    if (method === 'POST' && url.pathname === '/api/v1/membership/plans') {
      const body = request.postDataJSON() as Record<string, unknown>
      expect(body).toMatchObject({
        priceMode: 'FLEXIBLE',
        priceMinor: null,
        minimumPriceMinor: 500,
        suggestedPriceMinor: 1000,
        maximumPriceMinor: 2000,
        offerKind: 'FOUNDING',
        foundingCapacity: 10,
      })
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ data: plan() }),
      })
      return
    }

    if (method === 'POST' && url.pathname.endsWith('/publish')) {
      expect(request.headers()['if-match']).toBe('"lr-plan-v1"')
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: plan({ status: 'ACTIVE', visibility: 'PUBLIC', version: 2, etag: '"lr-plan-v2"' }) }),
      })
      return
    }

    if (method === 'PUT') {
      expect(request.headers()['if-match']).toBe('"lr-plan-v2"')
      await route.fulfill({
        status: 412,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'VERSION_CONFLICT', message: 'stale' } }),
      })
      return
    }

    await route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: 'unexpected request' }) })
  })
})

test('creates and publishes a flexible founding plan, then handles a stale revision in the browser', async ({ page }) => {
  await page.goto('/e2e/creator-membership-plans')

  await expect(page.getByText('还没有会员方案，先创建一个草稿。')).toBeVisible()
  await page.getByLabel('方案名称').fill('Founding Supporter')
  await page.getByLabel('等级标识').fill('founding_supporter')
  await page.getByLabel('方案类型').selectOption('FOUNDING')
  await page.getByLabel('创始会员名额').fill('10')
  await page.getByLabel('定价方式').selectOption('FLEXIBLE')
  await page.getByLabel('最低价格（USD）').fill('5.00')
  await page.getByLabel('建议价格（USD）').fill('10.00')
  await page.getByLabel('最高价格（USD）').fill('20.00')
  await page.getByLabel('会员权益（每行一项）').fill('Member-only posts')
  await page.getByRole('button', { name: '创建方案草稿' }).click()

  await expect(page.getByText('方案草稿已创建。')).toBeVisible()
  await expect(page.getByText('Founding Supporter')).toBeVisible()
  await page.getByRole('button', { name: '发布方案' }).click()
  await expect(page.getByText('方案已发布。')).toBeVisible()
  await expect(page.getByText('已发布 / 公开')).toBeVisible()

  await page.getByRole('button', { name: '编辑方案' }).click()
  await page.getByLabel('方案名称').last().fill('Updated Founding Supporter')
  await page.getByRole('button', { name: '保存新版本' }).click()
  await expect(page.locator('p[role="alert"]')).toContainText('方案已在其他位置变更，请刷新后重试。')
})
