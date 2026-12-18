import { describe, expect, it, vi } from 'vitest'
import worker from './index.js'

const headers = {
  'X-LuckRead-Caller': 'W01',
  'X-LuckRead-Transport-Version': '1.0',
  'X-LuckRead-Correlation-Id': 'w04-account-state-test',
}

const record = (overrides: Record<string, unknown> = {}) => ({
  schemaVersion: 1,
  resourceType: 'User',
  resourceId: 'user-1',
  sourceAuthority: 'D1-01',
  sourceVersion: 7,
  eventId: 'evt_7',
  projectionVersion: 7,
  accountState: 'ACTIVE',
  state: 'ACTIVE',
  deindex: false,
  createdAt: new Date().toISOString(),
  staleAfter: '2099-01-01T00:00:00.000Z',
  policyVersion: 'AUTH-013-v1',
  ...overrides,
})

const makeEnv = (projectionValue: unknown, authorityState = 'ACTIVE', version = 8) => {
  const get = vi.fn(async () => projectionValue)
  const send = vi.fn(async () => undefined)
  const authorityFetch = vi.fn(async (input: RequestInfo | URL) => {
    const request = input instanceof Request ? input : new Request(input)
    expect(new URL(request.url).pathname).toBe('/internal/identity/account-state/user-1')
    expect(request.headers.get('X-LuckRead-Caller')).toBe('W04')
    expect(request.headers.get('X-LuckRead-Transport-Version')).toBe('1.0')
    return Response.json({ data: { userId: 'user-1', accountState: authorityState, accountStateVersion: version } })
  })
  return {
    get,
    send,
    authorityFetch,
    env: {
      AUTH013_W04_DERIVED_PROJECTION: { get, put: vi.fn() },
      AUTH013_PROJECTION_QUEUE: { send },
      W02_AUTH: { fetch: authorityFetch },
      W05_SOCIAL: { fetch: vi.fn() },
    },
  }
}

describe('W04 public profile account-state projection boundary', () => {
  it('returns a fresh projection without querying W02', async () => {
    const fixture = makeEnv(record())
    const response = await worker.fetch(
      new Request('https://luckread-w04.internal/internal/account-state/projection/user-1', { headers }),
      fixture.env,
    )
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({
      data: { fresh: true, userId: 'user-1', accountState: 'ACTIVE', sourceVersion: 7, eligiblePublicProfile: true, source: 'W04_PROJECTION' },
    })
    expect(fixture.get).toHaveBeenCalledWith('auth013:projection:User:user-1', 'json')
    expect(fixture.authorityFetch).not.toHaveBeenCalled()
    expect(fixture.send).not.toHaveBeenCalled()
  })

  it('falls back to W02 for missing or expired projections and enqueues a versioned refresh', async () => {
    for (const value of [null, record({ staleAfter: '2020-01-01T00:00:00.000Z' })]) {
      const fixture = makeEnv(value)
      const response = await worker.fetch(
        new Request('https://luckread-w04.internal/internal/account-state/projection/user-1', { headers }),
        fixture.env,
      )
      expect(response.status).toBe(200)
      await expect(response.json()).resolves.toMatchObject({
        data: { fresh: true, userId: 'user-1', accountState: 'ACTIVE', sourceVersion: 8, eligiblePublicProfile: true, source: 'W02_AUTHORITY' },
      })
      expect(fixture.authorityFetch).toHaveBeenCalledTimes(1)
      expect(fixture.send).toHaveBeenCalledWith({
        type: 'account_state_projection_refresh',
        schemaVersion: '1.0',
        userId: 'user-1',
        accountState: 'ACTIVE',
        accountStateVersion: 8,
      })
    }
  })

  it('refreshes non-ACTIVE states too and never reports them eligible', async () => {
    const fixture = makeEnv(null, 'FROZEN', 9)
    const response = await worker.fetch(
      new Request('https://luckread-w04.internal/internal/account-state/projection/user-1', { headers }),
      fixture.env,
    )
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({
      data: { fresh: true, accountState: 'FROZEN', sourceVersion: 9, eligiblePublicProfile: false },
    })
    expect(fixture.send).toHaveBeenCalledWith({
      type: 'account_state_projection_refresh',
      schemaVersion: '1.0',
      userId: 'user-1',
      accountState: 'FROZEN',
      accountStateVersion: 9,
    })
  })

  it('fails closed when W02 authority is unavailable and handles missing identities', async () => {
    const unavailable = makeEnv(null)
    unavailable.authorityFetch.mockRejectedValueOnce(new Error('W02 unavailable'))
    const failed = await worker.fetch(
      new Request('https://luckread-w04.internal/internal/account-state/projection/user-1', { headers }),
      unavailable.env,
    )
    expect(failed.status).toBe(503)

    const missing = makeEnv(null)
    missing.authorityFetch.mockResolvedValueOnce(new Response(null, { status: 404 }))
    const notFound = await worker.fetch(
      new Request('https://luckread-w04.internal/internal/account-state/projection/user-1', { headers }),
      missing.env,
    )
    expect(notFound.status).toBe(200)
    await expect(notFound.json()).resolves.toMatchObject({ data: { fresh: false, notFound: true, userId: 'user-1' } })
    expect(missing.send).not.toHaveBeenCalled()
  })

  it('rejects browser-spoofed callers before accessing KV or W02', async () => {
    const fixture = makeEnv(record())
    const response = await worker.fetch(
      new Request('https://luckread-w04.internal/internal/account-state/projection/user-1', {
        headers: { ...headers, 'X-LuckRead-Caller': 'browser' },
      }),
      fixture.env,
    )
    expect(response.status).toBe(403)
    expect(fixture.get).not.toHaveBeenCalled()
    expect(fixture.authorityFetch).not.toHaveBeenCalled()
  })
})
