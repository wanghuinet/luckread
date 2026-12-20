import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { registrationRollbackStore, registrationOperationStore, registrationConsentWriter, neonRuntime, authHandler } = vi.hoisted(() => {
  const identity = {
    id: 'identity-user-123',
    email: 'person@example.test',
    username: 'person123',
    accountState: 'PENDING_VERIFICATION',
    emailVerified: false,
  }
  const registrationRollbackStore = {
    findIdentityByEmail: vi.fn(async () => null),
    confirmIdentity: vi.fn(async () => ({
      identityById: identity,
      identityByEmail: identity,
    })),
    rollback: vi.fn(async () => ({ rolledBack: true })),
  }
  const registrationOperationStore = {
    reserve: vi.fn(async (input: { operationId: string }) => ({
      kind: 'ACQUIRED' as const,
      operationId: input.operationId,
      generation: 1,
      leaseToken: '00000000-0000-4000-8000-000000000021',
      state: 'IN_PROGRESS' as const,
      identityId: null,
      createdAt: '2026-12-20T00:00:00.000Z',
    })),
    renewLease: vi.fn(async () => true),
    recordRiskDecision: vi.fn(async () => undefined),
    recordIdentityCreated: vi.fn(async (input: { operationId: string; identityId: string; projectionPayload: Record<string, unknown> }) => ({
      eventId: '00000000-0000-4000-8000-000000000022',
      operationId: input.operationId,
      identityId: input.identityId,
      payload: input.projectionPayload,
    })),
    complete: vi.fn(async () => undefined),
    fail: vi.fn(async () => undefined),
  }
  const registrationConsentWriter = { commit: vi.fn(async () => undefined) }
  const authHandler = vi.fn(async () => Response.json({ user: { id: 'identity-user-123' } }))
  return {
    registrationRollbackStore,
    registrationOperationStore,
    registrationConsentWriter,
    neonRuntime: { pool: { connect: vi.fn(async () => ({ query: vi.fn(async () => ({ rowCount: 1, rows: [] })), release: vi.fn() })) }, registrationRollbackStore, registrationOperationStore, registrationConsentWriter },
    authHandler,
  }
})

vi.mock('../neon/runtime.js', () => ({
  getW02PostgresRuntime: vi.fn(() => neonRuntime),
}))

vi.mock('../auth/identity-provider.js', () => ({
  createIdentityProvider: vi.fn(() => ({ handleRequest: authHandler })),
}))

import worker from '../index.js'

const env = {
  W02_DATABASE_DRIVER: 'neon',
  CLOUDFLARE_ENV: 'development',
  REGISTRATION_FINGERPRINT_KEY_K1: 'k'.repeat(32),
  TURNSTILE_SECRET_KEY: 't'.repeat(32),
  REGISTRATION_GLOBAL_BUDGET_POLICY_VERSION: 'registration-global-budget-test.v1',
  REGISTRATION_GLOBAL_BUDGET_PER_MINUTE: '100',
  REGISTRATION_GLOBAL_BUDGET_PER_HOUR: '1000',
  REGISTRATION_GLOBAL_BUDGET_PER_DAY: '5000',
  AUTH_SESSION_WRITE_LIMITER: { limit: vi.fn(async (_input: { key: string }) => ({ success: true })) },
  HYPERDRIVE: {
    connectionString: 'postgresql://test:test@localhost:5432/luckread',
  },
} as never

const headers = {
  'content-type': 'application/json',
  origin: 'https://luckread.com',
  'X-LuckRead-Caller': 'W01',
  'X-LuckRead-Transport-Version': '1.0',
}

const body = {
  email: 'person@example.test',
  username: 'person123',
  password: 'correct-horse-battery-staple',
}

describe('W02 single registration prepare service boundary', () => {
  beforeEach(() => vi.stubGlobal('fetch', vi.fn(async () => Response.json({
    success: true,
    hostname: 'luckread.com',
    action: 'auth_register',
    challenge_ts: new Date().toISOString(),
  }))))
  afterEach(() => vi.unstubAllGlobals())
  it('rejects callers outside W01 before invoking Better Auth or Neon storage', async () => {
    authHandler.mockClear()
    registrationRollbackStore.findIdentityByEmail.mockClear()
    const response = await worker.fetch(new Request(
      'https://luckread-w02.internal/internal/auth/registration/prepare',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
    ), env)

    expect(response.status).toBe(403)
    expect(authHandler).not.toHaveBeenCalled()
    expect(registrationRollbackStore.findIdentityByEmail).not.toHaveBeenCalled()
  })

  it('prepares the Neon identity through one W01 service call and returns only safe identity metadata', async () => {
    authHandler.mockClear()
    registrationRollbackStore.findIdentityByEmail.mockClear()
    registrationRollbackStore.confirmIdentity.mockClear()
    const response = await worker.fetch(new Request(
      'https://luckread-w02.internal/internal/auth/registration/prepare',
      { method: 'POST', headers, body: JSON.stringify(body) },
    ), env)

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({
      userId: 'identity-user-123',
      accountState: 'PENDING_VERIFICATION',
      resumed: false,
    })
    expect(authHandler).toHaveBeenCalledTimes(1)
    expect(registrationRollbackStore.findIdentityByEmail).toHaveBeenCalledWith(body.email)
    expect(registrationRollbackStore.confirmIdentity).toHaveBeenCalledTimes(1)
  })

  it('rejects malformed registration credentials before Better Auth or storage access', async () => {
    authHandler.mockClear()
    registrationRollbackStore.findIdentityByEmail.mockClear()
    const response = await worker.fetch(new Request(
      'https://luckread-w02.internal/internal/auth/registration/prepare',
      { method: 'POST', headers, body: JSON.stringify({ ...body, password: 'short' }) },
    ), env)

    expect(response.status).toBe(400)
    expect(authHandler).not.toHaveBeenCalled()
    expect(registrationRollbackStore.findIdentityByEmail).not.toHaveBeenCalled()
  })

  it('allows only W01 to invoke guarded pending-identity rollback', async () => {
    registrationRollbackStore.rollback.mockClear()
    const response = await worker.fetch(new Request(
      'https://luckread-w02.internal/internal/auth/registration/rollback',
      { method: 'POST', headers, body: JSON.stringify({
        userId: 'identity-user-123',
        email: 'person@example.test',
        username: 'person123',
      }) },
    ), env)

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ rolledBack: true })
    expect(registrationRollbackStore.rollback).toHaveBeenCalledWith({
      userId: 'identity-user-123',
      email: 'person@example.test',
      username: 'person123',
    })
  })

  it('rejects registration rollback callers outside W01 before touching Neon', async () => {
    registrationRollbackStore.rollback.mockClear()
    const response = await worker.fetch(new Request(
      'https://luckread-w02.internal/internal/auth/registration/rollback',
      { method: 'POST', headers: { ...headers, 'X-LuckRead-Caller': 'browser' }, body: JSON.stringify({
        userId: 'identity-user-123',
        email: 'person@example.test',
        username: 'person123',
      }) },
    ), env)

    expect(response.status).toBe(403)
    expect(registrationRollbackStore.rollback).not.toHaveBeenCalled()
  })


  it('exposes recovery-only proof to W01 and never signs up when the identity is missing', async () => {
    registrationRollbackStore.findIdentityByEmail.mockClear()
    registrationRollbackStore.confirmIdentity.mockClear()
    registrationRollbackStore.rollback.mockClear()
    registrationRollbackStore.findIdentityByEmail.mockResolvedValueOnce(null)
    authHandler.mockClear()
    const response = await worker.fetch(new Request(
      'https://luckread-w02.internal/internal/auth/registration/recover-existing',
      { method: 'POST', headers, body: JSON.stringify(body) },
    ), env)

    expect(response.status).toBe(409)
    expect(authHandler).not.toHaveBeenCalled()
    expect(registrationRollbackStore.findIdentityByEmail).toHaveBeenCalledWith(body.email)
    expect(registrationRollbackStore.confirmIdentity).not.toHaveBeenCalled()
    expect(registrationRollbackStore.rollback).not.toHaveBeenCalled()
  })

  it('rejects recovery callers outside W01 before touching Better Auth or Neon', async () => {
    registrationRollbackStore.findIdentityByEmail.mockClear()
    authHandler.mockClear()
    const response = await worker.fetch(new Request(
      'https://luckread-w02.internal/internal/auth/registration/recover-existing',
      { method: 'POST', headers: { ...headers, 'X-LuckRead-Caller': 'browser' }, body: JSON.stringify(body) },
    ), env)

    expect(response.status).toBe(403)
    expect(authHandler).not.toHaveBeenCalled()
    expect(registrationRollbackStore.findIdentityByEmail).not.toHaveBeenCalled()
  })


  it('routes the complete registration operation through the W02 coordinator and consent writer', async () => {
    authHandler.mockClear()
    registrationOperationStore.reserve.mockClear()
    registrationConsentWriter.commit.mockClear()
    const response = await worker.fetch(new Request(
      'https://luckread-w02.internal/internal/auth/registration/execute',
      {
        method: 'POST',
        headers: { ...headers, 'Idempotency-Key': 'integration-key-1', 'cf-connecting-ip': '203.0.113.10', 'x-captcha-response': 'turnstile-test-token' },
        body: JSON.stringify({
          identityType: 'email',
          identity: 'person@example.test',
          credential: 'correct-horse-battery-staple',
          username: 'person123',
          consent: { purpose: 'ACCOUNT_REGISTRATION', policyVersion: 'DEV-2026-09-28.1' },
        }),
      },
    ), env)
    expect(response.status).toBe(201)
    await expect(response.json()).resolves.toEqual({
      userId: 'identity-user-123',
      accountState: 'PENDING_VERIFICATION',
    })
    expect(registrationOperationStore.reserve).toHaveBeenCalledOnce()
    expect(registrationConsentWriter.commit).toHaveBeenCalledOnce()
    expect(registrationOperationStore.recordIdentityCreated).toHaveBeenCalledOnce()
    expect(registrationOperationStore.complete).toHaveBeenCalledOnce()
    expect(authHandler).toHaveBeenCalledOnce()
  })

  it('rejects public callers at the W02 registration operation route', async () => {
    authHandler.mockClear()
    registrationOperationStore.reserve.mockClear()
    const response = await worker.fetch(new Request(
      'https://luckread-w02.internal/internal/auth/registration/execute',
      {
        method: 'POST',
        headers: { ...headers, 'X-LuckRead-Caller': 'browser', 'Idempotency-Key': 'integration-key-2' },
        body: JSON.stringify({
          identityType: 'email',
          identity: 'person@example.test',
          credential: 'correct-horse-battery-staple',
          username: 'person123',
          consent: { purpose: 'ACCOUNT_REGISTRATION', policyVersion: 'DEV-2026-09-28.1' },
        }),
      },
    ), env)
    expect(response.status).toBe(403)
    expect(registrationOperationStore.reserve).not.toHaveBeenCalled()
    expect(authHandler).not.toHaveBeenCalled()
  })

})
