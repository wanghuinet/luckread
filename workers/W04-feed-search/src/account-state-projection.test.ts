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

describe('W04 public profile account-state projection boundary', () => {
  it('returns only fresh projection state to the W01 service caller', async () => {
    const get = vi.fn(async () => record())
    const response = await worker.fetch(
      new Request('https://luckread-w04.internal/internal/account-state/projection/user-1', { headers }),
      {
        AUTH013_W04_DERIVED_PROJECTION: { get, put: vi.fn() },
        AUTH013_PROJECTION_QUEUE: { send: vi.fn() },
        W05_SOCIAL: { fetch: vi.fn() },
      },
    )
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({
      data: { fresh: true, userId: 'user-1', accountState: 'ACTIVE', sourceVersion: 7, eligiblePublicProfile: true },
    })
    expect(get).toHaveBeenCalledWith('auth013:projection:User:user-1', 'json')
  })

  it('reports missing or expired projections as stale rather than assuming ACTIVE', async () => {
    for (const value of [null, record({ staleAfter: '2020-01-01T00:00:00.000Z' })]) {
      const response = await worker.fetch(
        new Request('https://luckread-w04.internal/internal/account-state/projection/user-1', { headers }),
        {
          AUTH013_W04_DERIVED_PROJECTION: { get: vi.fn(async () => value), put: vi.fn() },
          AUTH013_PROJECTION_QUEUE: { send: vi.fn() },
          W05_SOCIAL: { fetch: vi.fn() },
        },
      )
      expect(response.status).toBe(200)
      await expect(response.json()).resolves.toMatchObject({ data: { fresh: false, userId: 'user-1' } })
    }
  })

  it('rejects browser-spoofed callers and enqueues validated refreshes for serialized application', async () => {
    const send = vi.fn(async () => undefined)
    const env = {
      AUTH013_W04_DERIVED_PROJECTION: { get: vi.fn(), put: vi.fn() },
      AUTH013_PROJECTION_QUEUE: { send },
      W05_SOCIAL: { fetch: vi.fn() },
    }
    const denied = await worker.fetch(
      new Request('https://luckread-w04.internal/internal/account-state/projection/user-1', {
        headers: { ...headers, 'X-LuckRead-Caller': 'browser' },
      }),
      env,
    )
    expect(denied.status).toBe(403)

    const invalid = await worker.fetch(
      new Request('https://luckread-w04.internal/internal/account-state/projection/refresh', {
        method: 'POST', headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ userId: 'user-1', accountState: 'NOT_A_STATE', accountStateVersion: 8 }),
      }),
      env,
    )
    expect(invalid.status).toBe(422)
    expect(send).not.toHaveBeenCalled()

    const accepted = await worker.fetch(
      new Request('https://luckread-w04.internal/internal/account-state/projection/refresh', {
        method: 'POST', headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ userId: 'user-1', accountState: 'ACTIVE', accountStateVersion: 8 }),
      }),
      env,
    )
    expect(accepted.status).toBe(202)
    expect(send).toHaveBeenCalledWith({
      type: 'account_state_projection_refresh',
      schemaVersion: '1.0',
      userId: 'user-1',
      accountState: 'ACTIVE',
      accountStateVersion: 8,
    })
  })
})
