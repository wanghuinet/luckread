import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

describe('AUTH-001 registration idempotency and bounded W02 compensation', () => {
  const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

  it('reserves the idempotency key before exactly one W02 prepare RPC and uses a separate failure-only rollback operation', () => {
    const route = read('src/app/auth/register/route.ts')
    const client = read('src/auth/w02-session-client.ts')
    const persistence = read('src/auth/registration-persistence.ts')

    const reservation = route.indexOf('await persistence.reserveEnvelope({')
    const prepare = route.indexOf('await prepareRegistrationIdentity(request, {')
    expect(reservation).toBeGreaterThanOrEqual(0)
    expect(prepare).toBeGreaterThan(reservation)
    expect((route.match(/await prepareRegistrationIdentity\(/g) ?? []).length).toBe(1)
    expect(route).not.toContain('proxyBetterAuth(')
    expect(route).not.toContain('rollbackRegistrationUser')
    expect(client).toContain('/internal/auth/registration/prepare')
    expect(client).toContain('timeoutMs: 25_000')
    expect(client).toContain("'X-LuckRead-Caller': 'W01'")
    expect(persistence).toContain('INSERT INTO auth_registration_envelopes')
    expect(persistence).toContain('active_key')
  })

  it('releases the reservation and compensates only a newly created W02 identity after W01 profile cleanup succeeds', () => {
    const source = read('src/app/auth/register/route.ts')
    const client = read('src/auth/w02-session-client.ts')
    expect(source).toContain('const releaseReservation = async')
    expect(source).toContain('await releaseReservation()')
    expect(source).toContain("event: 'auth.register.profile_projection_failure'")
    expect(source).toContain('if (profileRollbackSucceeded && !identityPreparation.resumed)')
    expect(source).toContain('await rollbackNewIdentity()')
    expect(source).toContain("event: 'auth.register.identity_rollback_failure'")
    expect(client).toContain('/internal/auth/registration/rollback')
    expect(source).toContain("return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Registration service unavailable')")
  })

  it('rejects an already projected identity before attempting another Payload profile', () => {
    const route = read('src/app/auth/register/route.ts')
    const identityProbe = route.indexOf('const existingIdentityProfile = await payload.find({')
    const profileCreate = route.indexOf('await payload.create({')
    const completion = route.indexOf('await persistence.completeRegistration(')
    expect(identityProbe).toBeGreaterThanOrEqual(0)
    expect(profileCreate).toBeGreaterThan(identityProbe)
    expect(completion).toBeGreaterThan(profileCreate)
    expect(route).toContain('where: { identityId: { equals: userId } }')
    expect(route).toContain("'EMAIL_ALREADY_REGISTERED'")
  })

  it('validates email, username and password policy at the registration API boundary', () => {
    const source = read('src/app/auth/register/route.ts')
    expect(source).toContain("'EMAIL_INVALID'")
    expect(source).toContain("'USERNAME_INVALID'")
    expect(source).toContain("'PASSWORD_LENGTH_INVALID'")
    expect(source).toContain("'USERNAME_TAKEN'")
    expect(source).toContain('isUniqueConstraintError(error) && /username/i.test(error.message)')
    expect(source).toContain('/^[A-Za-z0-9]{6,32}$/.test(username.trim())')
    expect(source).toContain('credentialLength < 15 || credentialLength > 128')
  })

  it('preserves origin rejection and emits only sanitized correlation diagnostics', () => {
    const route = read('src/app/auth/register/route.ts')
    const prepare = read('src/auth/w02-session-client.ts')
    expect(route).toContain('error.status === 403')
    expect(route).toContain("errorResponse(403, 'INVALID_ORIGIN'")
    expect(route).toContain("cfRay: request.headers.get('cf-ray') ?? null")
    expect(prepare).toContain('errorCode(payload)')
    expect(route).not.toContain('upstreamError.message')
    expect(route).not.toContain('authPayload')
  })

  it('keeps consent and registration-envelope writes in the W01 Neon transaction', () => {
    const persistence = read('src/auth/registration-persistence.ts')
    expect(persistence).toContain('await inTransaction(client')
    expect(persistence).toContain('INSERT INTO consents')
    expect(persistence).toContain("SET state = 'COMPLETED'")
    expect(persistence).toContain('COMMIT')
  })
})
