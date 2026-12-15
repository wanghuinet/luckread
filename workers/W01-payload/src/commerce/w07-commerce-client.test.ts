import { beforeEach, describe, expect, it, vi } from 'vitest'

const { callW08CreatorMock } = vi.hoisted(() => ({ callW08CreatorMock: vi.fn() }))
vi.mock('../auth/w08-creator-client.js', () => ({
  callW08Creator: (...args: unknown[]) => callW08CreatorMock(...args),
  W08CreatorClientError: class W08CreatorClientError extends Error {},
}))

import { authorizeCreatorAllocationStatementReadPermission } from './w07-commerce-client.js'

const principal = { userId: 'user_001', layer: 'L3' } as never
const request = () => new Request('https://luckread.test/api/v1/creator/revenue-allocations/alloc_001/statement', {
  method: 'GET',
  headers: { cookie: 'session=opaque' },
})

describe('PAY-007 creator allocation statement permission', () => {
  beforeEach(() => callW08CreatorMock.mockReset())

  it('asks W08 for the exact creator-owned allocation and allows only an explicit ALLOW', async () => {
    callW08CreatorMock.mockResolvedValue(Response.json({ data: { decision: 'ALLOW' } }))
    await expect(authorizeCreatorAllocationStatementReadPermission(request(), principal, 'alloc_001', 'creator_001'))
      .resolves.toBeNull()
    expect(callW08CreatorMock).toHaveBeenCalledOnce()
    const [permissionRequest, path, method] = callW08CreatorMock.mock.calls[0] as [Request, string, string]
    expect(path).toBe('/internal/authz/check-permission')
    expect(method).toBe('POST')
    await expect(permissionRequest.json()).resolves.toMatchObject({
      action: 'creator.revenue.read.own',
      resourceType: 'CreatorRevenueAllocation',
      resourceAttributes: { id: 'alloc_001', creatorId: 'creator_001', ownerId: 'user_001' },
    })
  })

  it('denies when W08 denies the creator revenue permission', async () => {
    callW08CreatorMock.mockResolvedValue(Response.json({ data: { decision: 'DENY' } }))
    const response = await authorizeCreatorAllocationStatementReadPermission(request(), principal, 'alloc_001', 'creator_001')
    expect(response?.status).toBe(403)
  })

  it('fails closed when W08 cannot provide a decision', async () => {
    callW08CreatorMock.mockResolvedValue(Response.json({ data: { decision: 'UNKNOWN' } }))
    const response = await authorizeCreatorAllocationStatementReadPermission(request(), principal, 'alloc_001', 'creator_001')
    expect(response?.status).toBe(503)
  })

  it('does not call W08 for invalid resource identifiers', async () => {
    const response = await authorizeCreatorAllocationStatementReadPermission(request(), principal, '../other', 'creator_001')
    expect(response?.status).toBe(404)
    expect(callW08CreatorMock).not.toHaveBeenCalled()
  })
})
