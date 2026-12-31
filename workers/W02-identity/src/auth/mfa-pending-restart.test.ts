import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { IdentityProvider, IdentityProviderEnv } from './identity-provider-contract.js'
import type { MfaPendingRestartGrantStore } from './mfa-pending-restart-grant-store.js'
import {
  handleMfaPendingRestartAuthorizeRequest,
  handleMfaPendingRestartRequest,
} from './mfa-pending-restart.js'

const principal = { userId: 'user-12345678', sessionId: 'session-12345678', accountState: 'ACTIVE' }
const fixedNow = new Date('2026-12-31T00:00:00.000Z')
const makeRequest = (path: string, body: unknown) => new Request('https://luckread-w02.internal' + path, {
  method: 'POST',
  headers: { cookie: 'better-auth.session_token=opaque-session', 'content-type': 'application/json' },
  body: JSON.stringify(body),
})
function makeStore() {
  return {
    issue: vi.fn<() => Promise<import('./mfa-pending-restart-grant-store.js').MfaPendingRestartGrantIssueResult>>(async () => 'ISSUED'),
    consume: vi.fn(async () => true),
  } satisfies MfaPendingRestartGrantStore
}
function makeAuth() {
  return {
    verifyPassword: vi.fn(async () => undefined),
    handleRequest: vi.fn(async () => Response.json({
      method: 'totp',
      totpURI: 'otpauth://totp/LuckRead:user%40example.com?secret=ABCDEFGHIJKLMNOP&issuer=LuckRead',
      backupCodes: ['RECOVERY-ONE', 'RECOVERY-TWO'],
    })),
  } as unknown as IdentityProvider
}
function makeEnrollmentStartStore() {
  return {
    reserve: vi.fn(async () => true),
    recordFailure: vi.fn(async () => undefined),
    releaseReservationIfNoFactor: vi.fn(async () => undefined),
  }
}
const env = {
  AUTH_SESSION_WRITE_LIMITER: { limit: vi.fn(async () => ({ success: true })) },
} as unknown as IdentityProviderEnv
const resolvePrincipal = vi.fn(async () => principal)

describe('pending MFA enrollment restart', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resolvePrincipal.mockResolvedValue(principal)
  })

  it('issues a short-lived opaque one-time grant only after Better Auth password verification', async () => {
    const store = makeStore()
    const auth = makeAuth()
    const response = await handleMfaPendingRestartAuthorizeRequest(env, makeRequest(
      '/internal/auth/mfa/pending/authorize',
      { currentPassword: 'correct horse battery staple' },
    ), { store, auth, resolvePrincipal, now: () => fixedNow })
    expect(response.status).toBe(200)
    const payload = await response.json() as { data: { grantToken: string; expiresAt: string } }
    expect(payload.data.grantToken).toMatch(/^[a-f0-9]{64}$/)
    expect(payload.data.expiresAt).toBe('2026-12-31T00:05:00.000Z')
    expect(store.issue).toHaveBeenCalledWith(expect.objectContaining({
      userId: principal.userId,
      sessionId: principal.sessionId,
      grantHash: expect.stringMatching(/^[a-f0-9]{64}$/),
      now: fixedNow,
    }))
    expect(JSON.stringify(store.issue.mock.calls)).not.toContain('correct horse')
    expect(auth.verifyPassword).toHaveBeenCalledWith(expect.any(Headers), 'correct horse battery staple')
  })

  it('does not issue overlapping restart grants during the five-minute consumed-grant window', async () => {
    const store = makeStore()
    store.issue.mockResolvedValueOnce('RESTART_IN_PROGRESS')
    const auth = makeAuth()
    const response = await handleMfaPendingRestartAuthorizeRequest(env, makeRequest(
      '/internal/auth/mfa/pending/authorize',
      { currentPassword: 'correct horse battery staple' },
    ), { store, auth, resolvePrincipal, now: () => fixedNow })
    expect(response.status).toBe(409)
    await expect(response.json()).resolves.toMatchObject({ error: { code: 'MFA_RESTART_IN_PROGRESS' } })
  })

  it('does not issue a grant when password verification fails', async () => {
    const store = makeStore()
    const auth = makeAuth()
    vi.mocked(auth.verifyPassword).mockRejectedValueOnce(new Error('bad password'))
    const response = await handleMfaPendingRestartAuthorizeRequest(env, makeRequest(
      '/internal/auth/mfa/pending/authorize',
      { currentPassword: 'wrong password' },
    ), { store, auth, resolvePrincipal, now: () => fixedNow })
    expect(response.status).toBe(401)
    expect(store.issue).not.toHaveBeenCalled()
  })

  it('fails closed when there is no unverified pending factor', async () => {
    const store = makeStore()
    store.issue.mockResolvedValueOnce('NO_PENDING_FACTOR')
    const auth = makeAuth()
    const response = await handleMfaPendingRestartAuthorizeRequest(env, makeRequest(
      '/internal/auth/mfa/pending/authorize',
      { currentPassword: 'correct horse battery staple' },
    ), { store, auth, resolvePrincipal, now: () => fixedNow })
    expect(response.status).toBe(409)
  })

  it('consumes the grant before asking Better Auth to replace the pending factor', async () => {
    const store = makeStore()
    const auth = makeAuth()
    const response = await handleMfaPendingRestartRequest(env, makeRequest(
      '/internal/auth/mfa/pending/restart',
      { grantToken: 'a'.repeat(64), currentPassword: 'correct horse battery staple' },
    ), { store, auth, enrollmentStartStore: makeEnrollmentStartStore(), resolvePrincipal, now: () => fixedNow })
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({
      data: {
        totpUri: 'otpauth://totp/LuckRead:user%40example.com?secret=ABCDEFGHIJKLMNOP&issuer=LuckRead',
        recoveryCodes: ['RECOVERY-ONE', 'RECOVERY-TWO'],
      },
    })
    expect(store.consume).toHaveBeenCalledWith(expect.objectContaining({
      userId: principal.userId,
      sessionId: principal.sessionId,
      grantHash: expect.stringMatching(/^[a-f0-9]{64}$/),
      reservationKeyHash: expect.stringMatching(/^[a-f0-9]{64}$/),
      event: expect.objectContaining({
        eventType: 'auth.mfa.enrollment_started',
        payload: expect.objectContaining({ reasonCode: 'PENDING_ENROLLMENT_RESTARTED' }),
      }),
      now: fixedNow,
    }))
    expect(auth.verifyPassword).toHaveBeenCalledWith(expect.any(Headers), 'correct horse battery staple')
    const upstream = vi.mocked(auth.handleRequest).mock.calls[0]?.[0] as Request
    expect(new URL(upstream.url).pathname).toBe('/api/auth/two-factor/enable')
    await expect(upstream.json()).resolves.toEqual({
      password: 'correct horse battery staple',
      method: 'totp',
    })
    expect(JSON.stringify(store.consume.mock.calls)).not.toContain('correct horse')
  })

  it('never calls Better Auth if the grant is expired, consumed, or bound to another session', async () => {
    const store = makeStore()
    store.consume.mockResolvedValueOnce(false)
    const auth = makeAuth()
    const response = await handleMfaPendingRestartRequest(env, makeRequest(
      '/internal/auth/mfa/pending/restart',
      { grantToken: 'b'.repeat(64), currentPassword: 'correct horse battery staple' },
    ), { store, auth, enrollmentStartStore: makeEnrollmentStartStore(), resolvePrincipal, now: () => fixedNow })
    expect(response.status).toBe(409)
    expect(auth.handleRequest).not.toHaveBeenCalled()
  })

  it('rejects inactive accounts and missing sessions before touching the grant store', async () => {
    const store = makeStore()
    const auth = makeAuth()
    resolvePrincipal.mockResolvedValueOnce({ ...principal, accountState: 'SUSPENDED' })
    const response = await handleMfaPendingRestartAuthorizeRequest(env, makeRequest(
      '/internal/auth/mfa/pending/authorize',
      { currentPassword: 'correct horse battery staple' },
    ), { store, auth, resolvePrincipal, now: () => fixedNow })
    expect(response.status).toBe(403)
    expect(store.issue).not.toHaveBeenCalled()
  })
  it('does not consume the grant or delete the pending factor when the restart password is wrong', async () => {
    const store = makeStore()
    const auth = makeAuth()
    vi.mocked(auth.verifyPassword).mockRejectedValueOnce(new Error('bad password'))
    const response = await handleMfaPendingRestartRequest(env, makeRequest(
      '/internal/auth/mfa/pending/restart',
      { grantToken: 'c'.repeat(64), currentPassword: 'wrong password' },
    ), { store, auth, enrollmentStartStore: makeEnrollmentStartStore(), resolvePrincipal, now: () => fixedNow })
    expect(response.status).toBe(401)
    expect(store.consume).not.toHaveBeenCalled()
    expect(auth.handleRequest).not.toHaveBeenCalled()
  })

  it('releases only the new reservation if Better Auth fails before creating a replacement factor', async () => {
    const store = makeStore()
    const auth = makeAuth()
    vi.mocked(auth.handleRequest).mockResolvedValueOnce(new Response('rejected', { status: 400 }))
    const enrollmentStartStore = makeEnrollmentStartStore()
    const response = await handleMfaPendingRestartRequest(env, makeRequest(
      '/internal/auth/mfa/pending/restart',
      { grantToken: 'd'.repeat(64), currentPassword: 'correct horse battery staple' },
    ), { store, auth, enrollmentStartStore, resolvePrincipal, now: () => fixedNow })
    expect(response.status).toBe(409)
    expect(enrollmentStartStore.releaseReservationIfNoFactor).toHaveBeenCalledWith(
      principal.userId,
      expect.stringMatching(/^[a-f0-9]{64}$/),
    )
  })

})
