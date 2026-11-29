import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  fetchJson: vi.fn(),
  getApiErrorMessage: vi.fn((_value: unknown, fallback: string) => fallback),
  router: { push: vi.fn() },
}))

vi.mock('next/navigation', () => ({ useRouter: () => mocks.router }))
vi.mock('../../src/lib/client-api.js', () => ({
  fetchJson: mocks.fetchJson,
  getApiErrorMessage: mocks.getApiErrorMessage,
}))

import CreatorMembershipPlans from '../../src/app/(frontend)/creator-center/CreatorMembershipPlans'

const makePlan = (overrides: Record<string, unknown> = {}) => ({
  planId: 'plan_' + 'a'.repeat(64),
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

const ok = (data: unknown, status = 200) => ({
  response: { ok: status >= 200 && status < 300, status },
  data,
})

describe('CreatorMembershipPlans interaction contract', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.fetchJson.mockResolvedValue(ok({ data: { docs: [], nextCursor: null, hasMore: false } }))
  })

  it('creates a flexible founding plan and publishes it through versioned API calls', async () => {
    const created = makePlan()
    const published = makePlan({
      status: 'ACTIVE',
      visibility: 'PUBLIC',
      version: 2,
      etag: '"lr-plan-v2"',
      updatedAt: '2026-01-02T00:00:00.000Z',
    })
    mocks.fetchJson
      .mockResolvedValueOnce(ok({ data: { docs: [], nextCursor: null, hasMore: false } }))
      .mockResolvedValueOnce(ok({ data: created }, 201))
      .mockResolvedValueOnce(ok({ data: published }))

    render(<CreatorMembershipPlans locale="zh-CN" />)

    await screen.findByText('还没有会员方案，先创建一个草稿。')
    fireEvent.change(screen.getByLabelText('方案名称'), { target: { value: 'Founding Supporter' } })
    fireEvent.change(screen.getByLabelText('等级标识'), { target: { value: 'founding_supporter' } })
    fireEvent.change(screen.getByLabelText('方案类型'), { target: { value: 'FOUNDING' } })
    fireEvent.change(screen.getByLabelText('创始会员名额'), { target: { value: '10' } })
    fireEvent.change(screen.getByLabelText('定价方式'), { target: { value: 'FLEXIBLE' } })
    fireEvent.change(screen.getByLabelText('最低价格（USD）'), { target: { value: '5.00' } })
    fireEvent.change(screen.getByLabelText('建议价格（USD）'), { target: { value: '10.00' } })
    fireEvent.change(screen.getByLabelText('最高价格（USD）'), { target: { value: '20.00' } })
    fireEvent.change(screen.getByLabelText('会员权益（每行一项）'), { target: { value: 'Member-only posts' } })

    const createForm = screen.getByLabelText('方案名称').closest('form')
    expect(createForm).not.toBeNull()
    fireEvent.submit(createForm!)

    await screen.findByText('方案草稿已创建。')
    expect(mocks.fetchJson).toHaveBeenNthCalledWith(
      2,
      '/api/v1/membership/plans',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"priceMode":"FLEXIBLE"'),
      }),
    )
    const createBody = JSON.parse(mocks.fetchJson.mock.calls[1][1].body)
    expect(createBody).toMatchObject({
      priceMinor: null,
      minimumPriceMinor: 500,
      suggestedPriceMinor: 1000,
      maximumPriceMinor: 2000,
      offerKind: 'FOUNDING',
      foundingCapacity: 10,
    })

    fireEvent.click(screen.getByRole('button', { name: '发布方案' }))
    await screen.findByText('会员方案已发布。')
    expect(mocks.fetchJson).toHaveBeenNthCalledWith(
      3,
      '/api/v1/membership/plans/' + created.planId + '/publish',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ 'If-Match': '"lr-plan-v1"' }),
      }),
    )
    expect(await screen.findByText('已发布 / 公开')).toBeTruthy()
  })

  it('shows a stable stale-version error when an edit loses the If-Match race', async () => {
    const draft = makePlan()
    mocks.fetchJson
      .mockResolvedValueOnce(ok({ data: { docs: [draft], nextCursor: null, hasMore: false } }))
      .mockResolvedValueOnce({
        response: { ok: false, status: 412 },
        data: { error: { code: 'VERSION_CONFLICT', message: 'stale' } },
      })

    render(<CreatorMembershipPlans locale="zh-CN" />)
    await screen.findByText('Founding Supporter')
    fireEvent.click(screen.getByRole('button', { name: '编辑方案' }))
    fireEvent.change(screen.getAllByLabelText('方案名称')[1], { target: { value: 'Updated Founding Supporter' } })
    const revisionForm = screen.getByText('创建不可变方案版本').closest('form')
    expect(revisionForm).not.toBeNull()
    fireEvent.submit(revisionForm!)

    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('方案已在其他位置变更，请刷新后重试。'))
    expect(mocks.fetchJson).toHaveBeenNthCalledWith(
      2,
      '/api/v1/membership/plans/' + draft.planId,
      expect.objectContaining({
        method: 'PUT',
        headers: expect.objectContaining({ 'If-Match': '"lr-plan-v1"' }),
      }),
    )
  })
})
