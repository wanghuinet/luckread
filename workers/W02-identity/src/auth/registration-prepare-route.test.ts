import { describe, expect, it, vi } from 'vitest'

const { registrationRollbackStore, neonRuntime, authHandler } = vi.hoisted(() => {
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
  const authHandler = vi.fn(async () => Response.json({ user: { id: 'identity-user-123' } }))
  return {
    registrationRollbackStore,
    neonRuntime: { pool: {}, registrationRollbackStore },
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

})
