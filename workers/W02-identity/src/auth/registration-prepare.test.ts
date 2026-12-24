import { describe, expect, it, vi } from 'vitest'

import {
  prepareRegistrationIdentity,
  RegistrationPrepareError,
} from './registration-prepare.js'
import type {
  RegistrationIdentity,
  RegistrationRollbackStore,
} from './registration-rollback-store.js'

const input = {
  email: 'person@example.test',
  username: 'person123',
  password: 'correct-horse-battery-staple',
}

const identity = (overrides: Partial<RegistrationIdentity> = {}): RegistrationIdentity => ({
  id: 'identity-user-123',
  email: input.email,
  username: input.username,
  accountState: 'PENDING_VERIFICATION',
  emailVerified: false,
  ...overrides,
})

const request = () => new Request('https://luckread-w02.internal/internal/auth/registration/prepare', {
  method: 'POST',
  headers: { origin: 'https://luckread.com', 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.10', 'cf-connecting-ip': '203.0.113.10', 'user-agent': 'LuckRead-Test/1.0' },
})

const storeFixture = (confirmation: {
  identityById: RegistrationIdentity | null
  identityByEmail: RegistrationIdentity | null
}) => ({
  findIdentityByEmail: vi.fn(async () => null as RegistrationIdentity | null),
  confirmIdentity: vi.fn(async () => confirmation),
  rollback: vi.fn(async () => ({ rolledBack: true as const })),
}) satisfies RegistrationRollbackStore

describe('W02 single-RPC registration identity preparation', () => {
  it('never compensates a concurrent same-email winner; it resumes only after Better Auth credential proof', async () => {
    const winner = identity({ id: 'concurrent-winning-user' })
    const store = storeFixture({ identityById: null, identityByEmail: winner })
    const authHandler = vi.fn(async (authRequest: Request) => {
      const path = new URL(authRequest.url).pathname
      if (path === '/api/auth/sign-up/email') {
        // Better Auth reports success for this request, but the authoritative
        // email lookup resolves to a different concurrently committed identity.
        return Response.json({ user: { id: 'losing-attempt-user' } })
      }
      if (path === '/api/auth/sign-in/email') {
        return new Response(JSON.stringify({ error: { code: 'EMAIL_NOT_VERIFIED' } }), {
          status: 403,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response(null, { status: 404 })
    })

    const result = await prepareRegistrationIdentity({
      request: request(),
      body: input,
      authHandler,
      store,
    })

    expect(result).toEqual({
      userId: 'concurrent-winning-user',
      accountState: 'PENDING_VERIFICATION',
      resumed: true,
    })
    expect(authHandler.mock.calls.map(([call]) => new URL(call.url).pathname)).toEqual([
      '/api/auth/sign-up/email',
      '/api/auth/sign-in/email',
    ])
    expect(store.rollback).not.toHaveBeenCalled()
  })

  it('returns a newly created pending identity without a second auth operation', async () => {
    const created = identity({ id: 'new-identity' })
    const store = storeFixture({ identityById: created, identityByEmail: created })
    const authHandler = vi.fn(async (authRequest: Request) => {
      expect(new URL(authRequest.url).pathname).toBe('/api/auth/sign-up/email')
      expect(authRequest.headers.get('x-forwarded-for')).toBe('203.0.113.10')
      expect(authRequest.headers.get('cf-connecting-ip')).toBe('203.0.113.10')
      return Response.json({ user: { id: 'new-identity' } })
    })

    const result = await prepareRegistrationIdentity({
      request: request(),
      body: input,
      authHandler,
      store,
    })

    expect(result).toEqual({
      userId: 'new-identity',
      accountState: 'PENDING_VERIFICATION',
      resumed: false,
    })
    expect(authHandler).toHaveBeenCalledTimes(1)
    expect(store.confirmIdentity).toHaveBeenCalledTimes(1)
  })

  it('reuses an existing pending identity after password proof even when the retry username differs', async () => {
    const existing = identity()
    const store = storeFixture({ identityById: null, identityByEmail: existing })
    store.findIdentityByEmail.mockResolvedValue(existing)
    const authHandler = vi.fn(async (authRequest: Request) => {
      const path = new URL(authRequest.url).pathname
      if (path === '/api/auth/sign-in/email') {
        return new Response(JSON.stringify({ error: { code: 'EMAIL_NOT_VERIFIED' } }), {
          status: 403,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response(null, { status: 404 })
    })

    const result = await prepareRegistrationIdentity({
      request: request(),
      body: { ...input, username: 'differentname123' },
      authHandler,
      store,
    })

    expect(result).toEqual({
      userId: existing.id,
      accountState: 'PENDING_VERIFICATION',
      resumed: true,
    })
    // Retrying with another username must not replace W02's canonical username.
    expect(existing.username).toBe(input.username)
    expect(authHandler).toHaveBeenCalledTimes(1)
    expect(store.confirmIdentity).not.toHaveBeenCalled()
    expect(store.rollback).not.toHaveBeenCalled()
  })

  it('does not resume an existing pending identity when the password is wrong', async () => {
    const store = storeFixture({ identityById: null, identityByEmail: identity() })
    store.findIdentityByEmail.mockResolvedValue(identity())
    const authHandler = vi.fn(async (authRequest: Request) => {
      expect(new URL(authRequest.url).pathname).toBe('/api/auth/sign-in/email')
      return new Response(JSON.stringify({ error: { code: 'INVALID_EMAIL_OR_PASSWORD' } }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      })
    })

    await expect(prepareRegistrationIdentity({
      request: request(),
      body: input,
      authHandler,
      store,
    })).rejects.toMatchObject({ code: 'CONFLICT', diagnosticCode: 'EXISTING_IDENTITY_CREDENTIAL_NOT_PROVEN' })
    expect(store.rollback).not.toHaveBeenCalled()
  })

  it('fails closed for verified or non-pending existing identities', async () => {
    const store = storeFixture({
      identityById: null,
      identityByEmail: identity({ accountState: 'ACTIVE', emailVerified: true }),
    })
    store.findIdentityByEmail.mockResolvedValue(identity({ accountState: 'ACTIVE', emailVerified: true }))
    const authHandler = vi.fn(async () => Response.json({ user: { id: 'synthetic-id' } }))

    await expect(prepareRegistrationIdentity({
      request: request(),
      body: input,
      authHandler,
      store,
    })).rejects.toMatchObject({ code: 'CONFLICT', diagnosticCode: 'EXISTING_IDENTITY_NOT_ELIGIBLE' })
    expect(authHandler).not.toHaveBeenCalled()
  })

  it('maps the official Better Auth username conflict code to a typed username-taken error', async () => {
    const store = storeFixture({ identityById: null, identityByEmail: null })
    const authHandler = vi.fn(async () => new Response(JSON.stringify({
      error: { code: 'USERNAME_IS_ALREADY_TAKEN' },
    }), {
      status: 422,
      headers: { 'content-type': 'application/json' },
    }))

    await expect(prepareRegistrationIdentity({
      request: request(),
      body: input,
      authHandler,
      store,
    })).rejects.toMatchObject({ code: 'USERNAME_TAKEN' })
    expect(store.confirmIdentity).not.toHaveBeenCalled()
    expect(store.rollback).not.toHaveBeenCalled()
  })

  it('preserves Better Auth invalid-origin rejection for new registration', async () => {
    const store = storeFixture({ identityById: null, identityByEmail: null })
    const authHandler = vi.fn(async () => new Response(JSON.stringify({
      error: { code: 'INVALID_ORIGIN' },
    }), {
      status: 403,
      headers: { 'content-type': 'application/json' },
    }))

    await expect(prepareRegistrationIdentity({
      request: request(),
      body: input,
      authHandler,
      store,
    })).rejects.toMatchObject({ code: 'INVALID_ORIGIN' })
    expect(store.confirmIdentity).not.toHaveBeenCalled()
    expect(store.rollback).not.toHaveBeenCalled()
  })

  it('rolls back a newly created identity inside W02 if confirmation fails', async () => {
    const store = storeFixture({ identityById: null, identityByEmail: null })
    store.confirmIdentity.mockRejectedValue(new Error('database timeout'))
    const authHandler = vi.fn(async () => Response.json({ user: { id: 'new-identity' } }))

    await expect(prepareRegistrationIdentity({
      request: request(),
      body: input,
      authHandler,
      store,
    })).rejects.toBeInstanceOf(RegistrationPrepareError)
    expect(store.rollback).toHaveBeenCalledWith({
      userId: 'new-identity',
      email: input.email,
      username: input.username,
    })
  })

  it('rolls back a newly created identity when neither ID nor email lookup finds it', async () => {
    const store = storeFixture({ identityById: null, identityByEmail: null })
    const authHandler = vi.fn(async () => Response.json({ user: { id: 'new-identity' } }))

    await expect(prepareRegistrationIdentity({
      request: request(),
      body: input,
      authHandler,
      store,
    })).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' })
    expect(store.rollback).toHaveBeenCalledWith({
      userId: 'new-identity',
      email: input.email,
      username: input.username,
    })
  })

  it('rejects an unexpected successful sign-in and signs its cookie session out', async () => {
    const store = storeFixture({ identityById: null, identityByEmail: identity() })
    store.findIdentityByEmail.mockResolvedValue(identity())
    const authHandler = vi.fn(async (authRequest: Request) => {
      const path = new URL(authRequest.url).pathname
      if (path === '/api/auth/sign-in/email') {
        return new Response(JSON.stringify({ token: 'ignored' }), {
          status: 200,
          headers: { 'set-cookie': 'better-auth.session_token=secret; Path=/; HttpOnly' },
        })
      }
      if (path === '/api/auth/sign-out') {
        expect(authRequest.headers.get('cookie')).toContain('better-auth.session_token=secret')
        return Response.json({ success: true })
      }
      return new Response(null, { status: 404 })
    })

    await expect(prepareRegistrationIdentity({
      request: request(),
      body: input,
      authHandler,
      store,
    })).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(authHandler).toHaveBeenCalledTimes(2)
  })
})
