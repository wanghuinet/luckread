import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

describe('AUTH-001 registration idempotency and single-RPC boundary', () => {
  const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

  it('reserves the idempotency key before exactly one W02 prepare RPC', () => {
    const route = read('src/app/auth/register/route.ts')
    const client = read('src/auth/w02-session-client.ts')
    const persistence = read('src/auth/registration-persistence.ts')
    const fingerprint = read('src/auth/registration-fingerprint.ts')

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
    expect(route).toContain('REGISTRATION_FINGERPRINT_KEY_K1')
    expect(route).toContain('createRegistrationPayloadFingerprints')
    expect(route).toContain('matchesRegistrationPayloadHash')
    expect(route).toContain('AUTH001_FINGERPRINT_KEY_UNAVAILABLE')
    expect(route).toContain('AUTH001_FINGERPRINT_COMPUTATION_FAILED')
    expect(route).not.toContain('sha256Hex(JSON.stringify(canonicalize(normalized)))')
    expect(fingerprint).toContain('hmac-sha256:k1:')
  })

  it('cleans only the W01 profile projection and never issues a second W02 RPC on failure', () => {
    const source = read('src/app/auth/register/route.ts')
    const client = read('src/auth/w02-session-client.ts')
    expect(source).toContain('const releaseReservation = async')
    expect(source).toContain('await releaseReservation()')
    expect(source).toContain("event: 'auth.register.profile_projection_failure'")
    expect(source).toContain('await rollbackPayloadProfile()')
    expect(source).not.toContain('rollbackRegistrationIdentity')
    expect(source).not.toContain('rollbackNewIdentity')
    expect(client).toContain('/internal/auth/registration/prepare')
    expect(client).not.toContain('/internal/auth/registration/rollback')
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


  it('preserves the W01 projection when the Neon COMMIT acknowledgement is uncertain', () => {
    const persistence = read('src/auth/registration-persistence.ts')
    const route = read('src/app/auth/register/route.ts')
    expect(persistence).toContain('RegistrationCommitOutcomeUnknownError')
    expect(persistence).toContain('SELECT state, committed_response FROM auth_registration_envelopes')
    expect(persistence).toContain('client.release(discardClient)')
    const unknownOutcome = route.indexOf('if (error instanceof RegistrationCommitOutcomeUnknownError)')
    const uniqueConflict = route.indexOf('if (isUniqueConstraintError(error))', unknownOutcome)
    expect(unknownOutcome).toBeGreaterThanOrEqual(0)
    expect(uniqueConflict).toBeGreaterThan(unknownOutcome)
    expect(route.slice(unknownOutcome, uniqueConflict)).toContain('Do not delete the Payload projection or release the reservation')
    expect(route.slice(unknownOutcome, uniqueConflict)).not.toContain('rollbackPayloadProfile()')
    expect(route.slice(unknownOutcome, uniqueConflict)).not.toContain('releaseReservation()')
    expect(route.slice(unknownOutcome, uniqueConflict)).toContain("'AUTH001_COMMIT_OUTCOME_UNKNOWN'")
  })

  it('never deletes an expired IN_PROGRESS reservation before lease-based recovery is implemented', () => {
    const route = read('src/app/auth/register/route.ts')
    const staleGuard = route.indexOf("existing?.state === 'IN_PROGRESS' && isExpired(existing.expiresAt, now)")
    const reservation = route.indexOf('await persistence.reserveEnvelope({')
    expect(staleGuard).toBeGreaterThanOrEqual(0)
    expect(reservation).toBeGreaterThan(staleGuard)
    expect(route.slice(staleGuard, reservation)).toContain('AUTH001_STALE_RESERVATION_RECOVERY_REQUIRED')
    expect(route.slice(staleGuard, reservation)).toContain('matchesRegistrationPayloadHash(existing.payloadHash, payloadFingerprints)')
    expect(route.slice(staleGuard, reservation)).toContain("'IDEMPOTENCY_KEY_REUSE_CONFLICT'")
    expect(route.slice(staleGuard, reservation)).toContain("return errorResponse(\n      503")
  })

  it('keeps consent and registration-envelope writes in the W01 Neon transaction', () => {
    const persistence = read('src/auth/registration-persistence.ts')
    expect(persistence).toContain('await inTransaction(client')
    expect(persistence).toContain('INSERT INTO consents')
    expect(persistence).toContain("SET state = 'COMPLETED'")
    expect(persistence).toContain('COMMIT')
  })
})
