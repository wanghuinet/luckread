import { beforeEach, describe, expect, it, vi } from 'vitest'

const { callW02, w04Fetch } = vi.hoisted(() => ({ callW02: vi.fn(), w04Fetch: vi.fn() }))

vi.mock('../../src/auth/w02-session-client.js', () => ({ callW02 }))
vi.mock('@opennextjs/cloudflare', () => ({ getCloudflareContext: vi.fn(async () => ({ env: { W04_FEED: { fetch: w04Fetch } } })) }))
vi.mock('../../src/auth/traffic-limit.js', () => ({
  enforcePublicReadRateLimit: vi.fn(async () => undefined),
  TrafficLimitError: class TrafficLimitError extends Error {},
  rateLimitResponse: vi.fn(() => Response.json({ error: { code: 'RATE_LIMITED' } }, { status: 429 })),
}))
vi.mock('../../src/lib/public-response-cache.js', () => ({
  cachedPublicGet: vi.fn(async (
    _request: Request,
    _namespace: string,
    loader: () => Promise<Response>,
  ) => loader()),
}))

import { GET } from '../../src/app/api/v1/users/[userId]/route.js'

describe('public profile lookup through W02 identity', () => {
  beforeEach(() => {
    callW02.mockReset()
    w04Fetch.mockReset()
    w04Fetch.mockImplementation(async (input: RequestInfo | URL) => {
      const request = input instanceof Request ? input : new Request(input)
      const userId = new URL(request.url).pathname.split('/').at(-1)
      return Response.json({ data: { fresh: true, userId, accountState: 'ACTIVE', sourceVersion: 1 } })
    })
  })

  it('returns the documented 404 when W02 has no active canonical identity', async () => {
    callW02.mockResolvedValueOnce(Response.json({
      error: { code: 'NOT_FOUND', message: 'user not found' },
    }, { status: 404 }))

    const response = await GET(
      new Request('https://api.luckread.com/v1/users/missing-user'),
      { params: Promise.resolve({ userId: 'missing-user' }) },
    )

    expect(response.status).toBe(404)
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'NOT_FOUND', message: 'User not found' },
    })
    expect(callW02).toHaveBeenCalledWith(expect.stringContaining('/internal/identity/profiles/missing-user'), expect.any(Object))
  })

  it('returns the canonical W02 public profile DTO', async () => {
    callW02.mockResolvedValueOnce(Response.json({
      data: {
        id: 'w02-user-27', username: 'alice27', displayName: 'Alice',
        bio: 'Hello', avatar: null,
      },
    }))

    const response = await GET(
      new Request('https://api.luckread.com/v1/users/w02-user-27'),
      { params: Promise.resolve({ userId: 'w02-user-27' }) },
    )

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({
      id: 'w02-user-27', identityId: 'w02-user-27', username: 'alice27',
      displayName: 'Alice', bio: 'Hello', avatar: null,
    })
  })

  it('keeps W02 infrastructure failures as 503 instead of misclassifying them as missing users', async () => {
    callW02.mockRejectedValueOnce(new Error('W02 unavailable'))

    const response = await GET(
      new Request('https://api.luckread.com/v1/users/w02-user-27'),
      { params: Promise.resolve({ userId: 'w02-user-27' }) },
    )

    expect(response.status).toBe(503)
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'SERVICE_UNAVAILABLE' },
    })
  })
})
