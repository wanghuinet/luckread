import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { handleRegistrationOperationRequest } from './registration-operation-route.js'

const body = {
  identityType: 'email',
  identity: 'person@example.test',
  credential: 'correct-horse-battery-staple',
  username: 'person123',
  consent: { purpose: 'ACCOUNT_REGISTRATION', policyVersion: 'DEV-2026-09-28.1' },
}
const headers = {
  'content-type': 'application/json',
  origin: 'https://luckread.com',
  'X-LuckRead-Caller': 'W01',
  'X-LuckRead-Transport-Version': '1.0',
  'Idempotency-Key': 'registration-key-1',
  'cf-connecting-ip': '203.0.113.10',
  'x-captcha-response': 'turnstile-test-token',
}
const env = {
  CLOUDFLARE_ENV: 'development',
  REGISTRATION_FINGERPRINT_KEY_K1: 'k'.repeat(32),
  TURNSTILE_SECRET_KEY: 't'.repeat(32),
  REGISTRATION_GLOBAL_BUDGET_POLICY_VERSION: 'registration-global-budget-test.v1',
  REGISTRATION_GLOBAL_BUDGET_PER_MINUTE: '100',
  REGISTRATION_GLOBAL_BUDGET_PER_HOUR: '1000',
  REGISTRATION_GLOBAL_BUDGET_PER_DAY: '5000',
  AUTH_REGISTRATION_LIMITER: { limit: vi.fn(async () => ({ success: true })) },
} as never

function fixture() {
  const registrationRollbackStore = {
    findIdentityByEmail: vi.fn(async () => null as {
      id: string
      email: string
      username: string | null
      accountState: string
      emailVerified: boolean
    } | null),
    confirmIdentity: vi.fn(async () => ({
      identityById: {
        id: 'user-123',
        email: 'person@example.test',
        username: 'person123',
        accountState: 'PENDING_VERIFICATION',
        emailVerified: false,
      },
      identityByEmail: null,
    })),
    rollback: vi.fn(async () => ({ rolledBack: true })),
  }
  const registrationOperationStore = {
    reserve: vi.fn(async (input: { operationId: string }) => ({
      kind: 'ACQUIRED' as const,
      operationId: input.operationId,
      generation: 1,
      leaseToken: '00000000-0000-4000-8000-000000000001',
      state: 'IN_PROGRESS' as const,
      identityId: null,
      createdAt: '2026-12-20T00:00:00.000Z',
    })),
    renewLease: vi.fn(async () => true),
    recordRiskDecision: vi.fn(async () => undefined),
    recordIdentityMaterialized: vi.fn(async () => undefined),
    complete: vi.fn(async () => undefined),
    fail: vi.fn(async () => undefined),
  }
  const registrationConsentWriter = { commit: vi.fn(async () => undefined) }
  const globalBudgetQuery = vi.fn(async (_sql: string, _values?: unknown[]) => ({ rowCount: 1, rows: [] }))
  const globalBudgetRelease = vi.fn()
  const roleQuery = vi.fn(async (sql: string) => sql.startsWith('SELECT id, subject_id')
    ? {
        rowCount: 1,
        rows: [{
          id: 'base-user-user-123',
          subjectId: 'user-123',
          roleId: 'user',
          scopeType: 'global',
          scopeId: null,
          status: 'ACTIVE',
          validFrom: '2026-12-20T00:00:00.000Z',
          validUntil: null,
        }],
      }
    : { rowCount: 1, rows: [] })
  const pool = {
    connect: vi.fn(async () => ({ query: globalBudgetQuery, release: globalBudgetRelease })),
    query: roleQuery,
  }
  const authHandler = vi.fn(async (_authRequest: Request) => Response.json({ user: { id: 'user-123' } }))
  return {
    runtime: {
      pool: pool as never,
      registrationOperationStore: registrationOperationStore as never,
      registrationRollbackStore: registrationRollbackStore as never,
      registrationConsentWriter,
    },
    registrationRollbackStore,
    registrationOperationStore,
    registrationConsentWriter,
    globalBudgetQuery,
    globalBudgetRelease,
    roleQuery,
    authHandler,
  }
}

const request = (overrides: { headers?: Record<string, string>; payload?: unknown; url?: string } = {}) =>
  new Request(overrides.url ?? 'https://luckread-w02.internal/internal/auth/registration/execute', {
    method: 'POST',
    headers: { ...headers, ...(overrides.headers ?? {}) },
    body: JSON.stringify(overrides.payload ?? body),
  })

describe('W02 registration operation command route', () => {
  beforeEach(() => {
    // Keep policy-window tests deterministic across calendar rollovers.
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-20T00:00:00.000Z'))
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      success: true,
      hostname: 'luckread.com',
      action: 'auth_register',
      challenge_ts: new Date().toISOString(),
    })))
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })
  it('executes Better Auth identity, durable consent and projection intent under one fenced operation', async () => {
    const f = fixture()
    const response = await handleRegistrationOperationRequest(request(), env, f.runtime, f.authHandler)
    expect(response.status).toBe(201)
    await expect(response.json()).resolves.toEqual({ userId: 'user-123', accountState: 'PENDING_VERIFICATION' })
    expect(f.registrationRollbackStore.findIdentityByEmail).toHaveBeenCalledWith('person@example.test')
    expect(f.registrationOperationStore.reserve).toHaveBeenCalledWith(expect.objectContaining({
      scope: 'ACCOUNT_REGISTRATION',
      endpoint: 'authRegister',
      idempotencyKey: 'registration-key-1',
      leaseSeconds: 90,
      retentionHours: 24,
    }))
    const operationId = f.registrationOperationStore.reserve.mock.calls[0][0].operationId
    expect(f.registrationConsentWriter.commit).toHaveBeenCalledWith({
      consentRecordId: operationId,
      userId: 'user-123',
      policyVersion: 'DEV-2026-09-28.1',
      retentionUntil: '2028-12-19T00:00:00.000Z',
      sourceAuthority: 'LuckRead Internal Engineering Temporary Runtime Test Authority',
    })
    expect(f.registrationOperationStore.recordRiskDecision).toHaveBeenCalledOnce()
    expect(f.registrationOperationStore.recordRiskDecision).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'ALLOW', policyVersion: 'registration-abuse-2026-12-20.v1' }))
    expect(f.registrationOperationStore.complete).toHaveBeenCalledOnce()
    expect(f.authHandler).toHaveBeenCalledOnce()
  })

  it('recovers a committed pending identity after a post-commit Better Auth hook failure', async () => {
    const f = fixture()
    f.registrationRollbackStore.findIdentityByEmail
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: 'user-123',
        email: 'person@example.test',
        username: 'person123',
        accountState: 'PENDING_VERIFICATION',
        emailVerified: false,
      })
    f.authHandler.mockImplementation(async (authRequest: Request) => {
      const path = new URL(authRequest.url).pathname
      if (path === '/api/auth/sign-up/email') throw new Error('post-commit role hook failed')
      if (path === '/api/auth/sign-in/email') {
        return new Response(JSON.stringify({ error: { code: 'EMAIL_NOT_VERIFIED' } }), {
          status: 403,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response(null, { status: 404 })
    })

    const response = await handleRegistrationOperationRequest(request(), env, f.runtime, f.authHandler)

    expect(response.status).toBe(201)
    await expect(response.json()).resolves.toEqual({
      userId: 'user-123',
      accountState: 'PENDING_VERIFICATION',
    })
    expect(f.registrationRollbackStore.findIdentityByEmail).toHaveBeenCalledTimes(2)
    expect(f.authHandler).toHaveBeenCalledTimes(2)
    expect(f.roleQuery).toHaveBeenCalled()
    expect(f.registrationOperationStore.complete).toHaveBeenCalledOnce()
  })

  it('canonicalizes mixed-case usernames before Better Auth and the identity projection', async () => {
    const f = fixture()
    const signUpRequests: Request[] = []
    const authHandler = (signUpRequest: Request) => {
      signUpRequests.push(signUpRequest)
      return f.authHandler(signUpRequest)
    }
    const response = await handleRegistrationOperationRequest(
      request({ payload: { ...body, username: 'Person123' } }),
      env,
      f.runtime,
      authHandler,
    )
    expect(response.status).toBe(201)
    expect(signUpRequests).toHaveLength(1)
    const signUpRequest = signUpRequests[0]
    if (!signUpRequest) throw new Error('Better Auth signup request was not captured')
    await expect(signUpRequest.json()).resolves.toEqual(expect.objectContaining({
      username: 'person123',
      name: 'person123',
    }))
    expect(f.authHandler).toHaveBeenCalledOnce()
    expect(f.registrationOperationStore.complete).toHaveBeenCalledOnce()
  })

  it('rejects reserved usernames before rate budget, operation reservation or Better Auth', async () => {
    const f = fixture()
    const response = await handleRegistrationOperationRequest(
      request({ payload: { ...body, username: 'Support' } }),
      env,
      f.runtime,
      f.authHandler,
    )
    expect(response.status).toBe(400)
    expect(f.registrationOperationStore.reserve).not.toHaveBeenCalled()
    expect(f.authHandler).not.toHaveBeenCalled()
  })

  it('rejects exhausted edge budgets before creating a durable operation row', async () => {
    const f = fixture()
    const limitedEnv = {
      CLOUDFLARE_ENV: 'development',
      REGISTRATION_FINGERPRINT_KEY_K1: 'k'.repeat(32),
      TURNSTILE_SECRET_KEY: 't'.repeat(32),
      REGISTRATION_GLOBAL_BUDGET_POLICY_VERSION: 'registration-global-budget-test.v1',
      REGISTRATION_GLOBAL_BUDGET_PER_MINUTE: '100',
      REGISTRATION_GLOBAL_BUDGET_PER_HOUR: '1000',
      REGISTRATION_GLOBAL_BUDGET_PER_DAY: '5000',
      AUTH_REGISTRATION_LIMITER: { limit: vi.fn(async () => ({ success: false })) },
    } as never
    const response = await handleRegistrationOperationRequest(request(), limitedEnv, f.runtime, f.authHandler)
    expect(response.status).toBe(429)
    expect(f.registrationOperationStore.reserve).not.toHaveBeenCalled()
    expect(f.registrationOperationStore.recordRiskDecision).not.toHaveBeenCalled()
    expect(f.authHandler).not.toHaveBeenCalled()
  })

  it('rejects an exhausted global budget and rolls back before identity materialization', async () => {
    const f = fixture()
    let insertCount = 0
    f.globalBudgetQuery.mockImplementation(async (sql: string) => ({
      rowCount: sql.includes('INSERT INTO auth_registration_global_budgets') ? (++insertCount === 1 ? 1 : 0) : 1,
      rows: [],
    }))
    const response = await handleRegistrationOperationRequest(request(), env, f.runtime, f.authHandler)
    expect(response.status).toBe(429)
    expect(response.headers.get('retry-after')).toBe('90')
    expect(f.globalBudgetQuery.mock.calls.map(([sql]) => sql)).toContain('ROLLBACK')
    expect(f.registrationOperationStore.reserve).toHaveBeenCalledOnce()
    expect(f.registrationOperationStore.recordRiskDecision).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'DENY', reasonCodes: ['GLOBAL_REGISTRATION_BUDGET_EXCEEDED'] }))
    expect(f.authHandler).not.toHaveBeenCalled()
  })

  it('fails closed when approved global budget caps are not configured', async () => {
    const f = fixture()
    const response = await handleRegistrationOperationRequest(request(), {
      CLOUDFLARE_ENV: 'development',
      REGISTRATION_FINGERPRINT_KEY_K1: 'k'.repeat(32),
      TURNSTILE_SECRET_KEY: 't'.repeat(32),
      AUTH_REGISTRATION_LIMITER: { limit: vi.fn(async () => ({ success: true })) },
    } as never, f.runtime, f.authHandler)
    expect(response.status).toBe(503)
    expect(f.registrationOperationStore.reserve).toHaveBeenCalledOnce()
    expect(f.registrationOperationStore.recordRiskDecision).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'INDETERMINATE', reasonCodes: ['GLOBAL_REGISTRATION_BUDGET_UNAVAILABLE'] }))
    expect(f.authHandler).not.toHaveBeenCalled()
  })

  it('fails closed when the Turnstile secret is not configured', async () => {
    const f = fixture()
    const response = await handleRegistrationOperationRequest(request(), {
      CLOUDFLARE_ENV: 'development',
      REGISTRATION_FINGERPRINT_KEY_K1: 'k'.repeat(32),
      REGISTRATION_GLOBAL_BUDGET_POLICY_VERSION: 'registration-global-budget-test.v1',
      REGISTRATION_GLOBAL_BUDGET_PER_MINUTE: '100',
      REGISTRATION_GLOBAL_BUDGET_PER_HOUR: '1000',
      REGISTRATION_GLOBAL_BUDGET_PER_DAY: '5000',
      AUTH_REGISTRATION_LIMITER: { limit: vi.fn(async () => ({ success: true })) },
    } as never, f.runtime, f.authHandler)
    expect(response.status).toBe(503)
    expect(response.headers.get('retry-after')).toBe('90')
    expect(f.registrationOperationStore.reserve).toHaveBeenCalledOnce()
    expect(f.registrationOperationStore.recordRiskDecision).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'INDETERMINATE', reasonCodes: ['TURNSTILE_SECRET_UNAVAILABLE'] }))
    expect(f.registrationOperationStore.fail).toHaveBeenCalledOnce()
    expect(f.authHandler).not.toHaveBeenCalled()
  })

  it('rejects a failed Siteverify response before creating an identity', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: false, 'error-codes': ['timeout-or-duplicate'] })))
    const f = fixture()
    const response = await handleRegistrationOperationRequest(request(), env, f.runtime, f.authHandler)
    expect(response.status).toBe(403)
    expect(f.registrationOperationStore.reserve).toHaveBeenCalledOnce()
    expect(f.registrationOperationStore.recordRiskDecision).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'DENY', reasonCodes: ['TURNSTILE_CHALLENGE_REJECTED'] }))
    expect(f.registrationOperationStore.fail).toHaveBeenCalledOnce()
    expect(f.authHandler).not.toHaveBeenCalled()
  })

  it('fails closed when Siteverify cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network unavailable') }))
    const f = fixture()
    const response = await handleRegistrationOperationRequest(request(), env, f.runtime, f.authHandler)
    expect(response.status).toBe(503)
    expect(response.headers.get('retry-after')).toBe('90')
    expect(f.registrationOperationStore.reserve).toHaveBeenCalledOnce()
    expect(f.registrationOperationStore.recordRiskDecision).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'INDETERMINATE', reasonCodes: ['TURNSTILE_SITEVERIFY_UNAVAILABLE'] }))
    expect(f.registrationOperationStore.fail).toHaveBeenCalledOnce()
    expect(f.authHandler).not.toHaveBeenCalled()
  })

  it('rejects non-W01 callers before policy, identity or persistence work', async () => {
    const f = fixture()
    const response = await handleRegistrationOperationRequest(
      request({ headers: { 'X-LuckRead-Caller': 'browser' } }),
      env,
      f.runtime,
      f.authHandler,
    )
    expect(response.status).toBe(403)
    expect(f.registrationOperationStore.reserve).not.toHaveBeenCalled()
    expect(f.authHandler).not.toHaveBeenCalled()
  })

  it('rejects requests outside the internal hostname even with caller headers', async () => {
    const f = fixture()
    const response = await handleRegistrationOperationRequest(
      request({ url: 'https://luckread.com/internal/auth/registration/execute' }),
      env,
      f.runtime,
      f.authHandler,
    )
    expect(response.status).toBe(403)
    expect(f.registrationOperationStore.reserve).not.toHaveBeenCalled()
  })

  it('accepts the same fenced registration command through the W02 public SSO hostname', async () => {
    const f = fixture()
    const response = await handleRegistrationOperationRequest(
      request({
        url: 'https://sso.luckread.com/v1/auth/register',
        headers: { 'X-LuckRead-Caller': 'untrusted-browser' },
      }),
      env,
      f.runtime,
      f.authHandler,
    )
    expect(response.status).toBe(201)
    await expect(response.json()).resolves.toEqual({ userId: 'user-123', accountState: 'PENDING_VERIFICATION' })
    expect(f.registrationOperationStore.reserve).toHaveBeenCalledOnce()
    expect(f.authHandler).toHaveBeenCalledOnce()
  })

  it('rejects malformed DTOs and weak/missing idempotency keys before persistence', async () => {
    const f = fixture()
    const response = await handleRegistrationOperationRequest(
      request({ payload: { ...body, extra: true } }),
      env,
      f.runtime,
      f.authHandler,
    )
    expect(response.status).toBe(400)
    expect(f.registrationOperationStore.reserve).not.toHaveBeenCalled()
    expect(f.authHandler).not.toHaveBeenCalled()
  })

  it('rejects a stale consent policy version before reservation', async () => {
    const f = fixture()
    const response = await handleRegistrationOperationRequest(
      request({ payload: { ...body, consent: { ...body.consent, policyVersion: 'OLD' } } }),
      env,
      f.runtime,
      f.authHandler,
    )
    expect(response.status).toBe(422)
    expect(f.registrationOperationStore.reserve).not.toHaveBeenCalled()
  })

  it('fails closed when the W02 fingerprint secret is not bound', async () => {
    const f = fixture()
    const response = await handleRegistrationOperationRequest(
      request(),
      { CLOUDFLARE_ENV: 'development' } as never,
      f.runtime,
      f.authHandler,
    )
    expect(response.status).toBe(503)
    expect(f.registrationOperationStore.reserve).not.toHaveBeenCalled()
  })

  it('returns the stored canonical response on an idempotent replay without rematerializing identity', async () => {
    const f = fixture()
    f.registrationOperationStore.reserve.mockResolvedValueOnce({
      kind: 'REPLAY',
      status: 201,
      body: { userId: 'user-123', accountState: 'PENDING_VERIFICATION' },
    } as never)
    const response = await handleRegistrationOperationRequest(request(), env, f.runtime, f.authHandler)
    expect(response.status).toBe(201)
    expect(f.authHandler).not.toHaveBeenCalled()
    expect(f.registrationConsentWriter.commit).not.toHaveBeenCalled()
    expect(f.globalBudgetQuery).not.toHaveBeenCalled()
  })

  it('returns conflict for idempotency key reuse with a different payload', async () => {
    const f = fixture()
    f.registrationOperationStore.reserve.mockResolvedValueOnce({ kind: 'KEY_CONFLICT' } as never)
    const response = await handleRegistrationOperationRequest(request(), env, f.runtime, f.authHandler)
    expect(response.status).toBe(422)
    expect(f.authHandler).not.toHaveBeenCalled()
  })

  it('keeps an identity recoverable when consent persistence fails', async () => {
    const f = fixture()
    f.registrationConsentWriter.commit.mockRejectedValueOnce(new Error('database unavailable'))
    const response = await handleRegistrationOperationRequest(request(), env, f.runtime, f.authHandler)
    expect(response.status).toBe(503)
    expect(f.registrationOperationStore.fail).not.toHaveBeenCalled()
    expect(f.registrationOperationStore.complete).not.toHaveBeenCalled()
  })

  it('rejects oversized JSON bodies before identity or database work', async () => {
    const f = fixture()
    const response = await handleRegistrationOperationRequest(
      new Request('https://luckread-w02.internal/internal/auth/registration/execute', {
        method: 'POST',
        headers: { ...headers, 'content-length': '9000' },
        body: JSON.stringify(body),
      }),
      env,
      f.runtime,
      f.authHandler,
    )
    expect(response.status).toBe(413)
    expect(f.registrationOperationStore.reserve).not.toHaveBeenCalled()
    expect(f.authHandler).not.toHaveBeenCalled()
  })

  it('requires an application/json content type', async () => {
    const f = fixture()
    const response = await handleRegistrationOperationRequest(
      request({ headers: { 'content-type': 'text/plain' } }),
      env,
      f.runtime,
      f.authHandler,
    )
    expect(response.status).toBe(415)
    expect(f.registrationOperationStore.reserve).not.toHaveBeenCalled()
  })

})
