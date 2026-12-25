import { describe, expect, it, vi } from 'vitest'
import type { IdentityProvider, IdentityProviderEnv } from './identity-provider-contract.js'
import type { getW02PostgresRuntime } from '../neon/runtime.js'
import { handlePublicSelfProfileRequest } from './public-self-profile-route.js'

const origin = 'https://luckread.com'
const auth = (trusted = true) => ({
  isTrustedOrigin: vi.fn(async () => trusted),
}) as unknown as IdentityProvider

const env = {
  AUTH_SESSION_READ_LIMITER: { limit: vi.fn(async () => ({ success: true })) },
  AUTH_SESSION_WRITE_LIMITER: { limit: vi.fn(async () => ({ success: true })) },
} as unknown as IdentityProviderEnv

const profileRow = {
  id: 'user-1',
  username: 'reader01',
  email: 'reader@example.test',
  name: 'Reader',
  bio: null,
  image: null,
  locale: 'en',
  timezone: 'UTC',
  account_state: 'ACTIVE',
  updated_at: new Date('2026-12-25T00:00:00.000Z'),
}

describe('W02 public self-profile ingress', () => {
  it('serves credentialed preflight only for trusted origins', async () => {
    const provider = auth()
    const response = await handlePublicSelfProfileRequest(
      new Request('https://sso.luckread.com/v1/users/me', { method: 'OPTIONS', headers: { origin } }),
      env,
      { auth: provider },
    )
    expect(response.status).toBe(204)
    expect(response.headers.get('access-control-allow-origin')).toBe(origin)
    expect(response.headers.get('access-control-allow-methods')).toContain('PATCH')
    expect(response.headers.get('access-control-expose-headers')).toContain('ETag')
  })

  it('rejects untrusted browser origins before resolving a principal or touching Neon', async () => {
    const provider = auth(false)
    const resolvePrincipal = vi.fn()
    const getRuntime = vi.fn()
    const response = await handlePublicSelfProfileRequest(
      new Request('https://sso.luckread.com/v1/users/me', { headers: { origin: 'https://attacker.example' } }),
      env,
      {
        auth: provider,
        resolvePrincipal: resolvePrincipal as unknown as typeof import('./principal.js').resolveBetterAuthPrincipal,
        getRuntime: getRuntime as unknown as typeof getW02PostgresRuntime,
      },
    )
    expect(response.status).toBe(403)
    expect(resolvePrincipal).not.toHaveBeenCalled()
    expect(getRuntime).not.toHaveBeenCalled()
  })

  it('returns only the authenticated user profile with a no-store ETag', async () => {
    const provider = auth()
    const pool = { query: vi.fn(async () => ({ rows: [profileRow] })) }
    const runtime = { pool } as unknown as ReturnType<typeof getW02PostgresRuntime>
    const response = await handlePublicSelfProfileRequest(
      new Request('https://sso.luckread.com/v1/users/me', { headers: { origin, authorization: 'Bearer session-token' } }),
      env,
      {
        auth: provider,
        resolvePrincipal: vi.fn(async () => ({ userId: 'user-1', accountState: 'ACTIVE' })) as unknown as typeof import('./principal.js').resolveBetterAuthPrincipal,
        getRuntime: vi.fn(() => runtime),
      },
    )
    const payload = await response.json() as Record<string, unknown>
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('etag')).toMatch(/^W\//)
    expect(payload).toMatchObject({ id: 'user-1', username: 'reader01', email: 'reader@example.test' })
    expect(pool.query).toHaveBeenCalledOnce()
  })
  it('rejects malformed and oversized PATCH bodies through the shared bounded reader', async () => {
    const provider = auth()
    const resolvePrincipal = vi.fn(async () => ({ userId: 'user-1', accountState: 'ACTIVE' }))
    const pool = { query: vi.fn(async () => ({ rows: [profileRow] })) }
    const runtime = { pool } as unknown as ReturnType<typeof getW02PostgresRuntime>
    const invoke = (body: string) => handlePublicSelfProfileRequest(
      new Request('https://sso.luckread.com/v1/users/me', {
        method: 'PATCH',
        headers: { origin, authorization: 'Bearer session-token', 'content-type': 'application/json', 'if-match': 'W/"profile-v1"' },
        body,
      }),
      env,
      {
        auth: provider,
        resolvePrincipal: resolvePrincipal as unknown as typeof import('./principal.js').resolveBetterAuthPrincipal,
        getRuntime: vi.fn(() => runtime),
      },
    )

    const malformed = await invoke('{')
    expect(malformed.status).toBe(422)
    expect(await malformed.json()).toMatchObject({ error: { code: 'VALIDATION_FAILED' } })

    const oversized = await invoke(JSON.stringify({ bio: 'x'.repeat(8192) }))
    expect(oversized.status).toBe(422)
    expect(await oversized.json()).toMatchObject({ error: { code: 'VALIDATION_FAILED' } })
    expect(pool.query).not.toHaveBeenCalled()
  })

})
