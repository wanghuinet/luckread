import { beforeEach, describe, expect, it, vi } from 'vitest'

const { callW02, w04Fetch } = vi.hoisted(() => ({ callW02: vi.fn(), w04Fetch: vi.fn() }))

vi.mock('../../src/auth/w02-session-client.js', () => ({ callW02 }))
vi.mock('@opennextjs/cloudflare', () => ({
  getCloudflareContext: vi.fn(async () => ({ env: { W04_FEED: { fetch: w04Fetch } } })),
}))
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

import { GET as getByUsername } from '../../src/app/api/v1/users/by-username/[username]/route.js'
import { GET as getByIdentityId } from '../../src/app/api/v1/users/by-identity-id/[identityId]/route.js'

describe('W01 public user lookup routes use W02 identity', () => {
  beforeEach(() => {
    callW02.mockReset()
    w04Fetch.mockReset()
    w04Fetch.mockImplementation(async (input: RequestInfo | URL) => {
      const request = input instanceof Request ? input : new Request(input)
      const userId = new URL(request.url).pathname.split('/').at(-1)
      return Response.json({
        data: { fresh: true, userId, accountState: 'ACTIVE', sourceVersion: 1 },
      })
    })
  })

  it('resolves public usernames through W02 without Payload Users access', async () => {
    callW02.mockResolvedValueOnce(Response.json({
      data: {
        id: 'identity-1', username: 'Reader01', displayName: 'Reader One',
        bio: 'Hello', avatar: '/avatar.png',
      },
    }))

    const response = await getByUsername(
      new Request('https://api.luckread.com/v1/users/by-username/reader01'),
      { params: Promise.resolve({ username: 'reader01' }) },
    )

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({
      id: 'identity-1', identityId: 'identity-1', username: 'Reader01',
      displayName: 'Reader One', bio: 'Hello', avatar: '/avatar.png',
    })
    expect(callW02).toHaveBeenCalledWith(
      '/internal/identity/profiles/by-username/reader01',
      expect.objectContaining({ method: 'GET' }),
    )
  })

  it('rejects malformed usernames before calling W02', async () => {
    const response = await getByUsername(
      new Request('https://api.luckread.com/v1/users/by-username/not-valid'),
      { params: Promise.resolve({ username: 'not-valid' }) },
    )
    expect(response.status).toBe(422)
    expect(callW02).not.toHaveBeenCalled()
  })

  it('resolves public identity IDs through the canonical W02 profile reader', async () => {
    callW02.mockResolvedValueOnce(Response.json({
      data: {
        id: 'identity-2', username: 'Reader02', displayName: null,
        bio: null, avatar: null,
      },
    }))

    const response = await getByIdentityId(
      new Request('https://api.luckread.com/v1/users/by-identity-id/identity-2'),
      { params: Promise.resolve({ identityId: 'identity-2' }) },
    )

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({
      id: 'identity-2', identityId: 'identity-2', username: 'Reader02',
    })
    expect(callW02).toHaveBeenCalledWith(
      '/internal/identity/profiles/identity-2',
      expect.objectContaining({ method: 'GET' }),
    )
  })

  it('fails closed when the canonical identity service is unavailable', async () => {
    callW02.mockRejectedValueOnce(new Error('W02 unavailable'))
    const response = await getByIdentityId(
      new Request('https://api.luckread.com/v1/users/by-identity-id/identity-2'),
      { params: Promise.resolve({ identityId: 'identity-2' }) },
    )
    expect(response.status).toBe(503)
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'SERVICE_UNAVAILABLE' },
    })
  })
})
