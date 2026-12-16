import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

describe('AUTH-001 registration idempotency ordering', () => {
  it('reserves the idempotency key through the selected persistence store before creating a Better Auth identity', () => {
    const route = readFileSync(
      resolve(process.cwd(), 'src/app/auth/register/route.ts'),
      'utf8',
    )
    const persistence = readFileSync(
      resolve(process.cwd(), 'src/auth/registration-persistence.ts'),
      'utf8',
    )

    const reservation = route.indexOf('await persistence.reserveEnvelope({')
    const betterAuth = route.indexOf("proxyBetterAuth(request, '/sign-up/email'")
    expect(reservation).toBeGreaterThanOrEqual(0)
    expect(betterAuth).toBeGreaterThanOrEqual(0)
    expect(reservation).toBeLessThan(betterAuth)
    expect(persistence).toContain('INSERT INTO auth_registration_envelopes')
    expect(persistence).toContain('active_key')
    expect(persistence).toContain('createPostgresRegistrationPersistenceStore')
  })

  it('releases an in-progress reservation on downstream registration failure', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/app/auth/register/route.ts'),
      'utf8',
    )

    expect(source).toContain('const releaseReservation = async')
    expect(source).toContain('await releaseReservation()')
    expect(source).toContain("event: 'auth.register.profile_projection_failure'")
    expect(source).toContain("return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Registration service unavailable')")
  })

  it('confirms that W02 returned a persisted identity before creating the Payload profile', () => {
    const route = readFileSync(
      resolve(process.cwd(), 'src/app/auth/register/route.ts'),
      'utf8',
    )
    const persistence = readFileSync(
      resolve(process.cwd(), 'src/auth/registration-persistence.ts'),
      'utf8',
    )
    const w02Client = readFileSync(
      resolve(process.cwd(), 'src/auth/w02-session-client.ts'),
      'utf8',
    )

    const identityLookup = route.indexOf('confirmRegistrationIdentity(request,')
    const projectionWrite = route.indexOf('await payload.create({')
    expect(identityLookup).toBeGreaterThanOrEqual(0)
    expect(projectionWrite).toBeGreaterThanOrEqual(0)
    expect(identityLookup).toBeLessThan(projectionWrite)
    expect(route).toContain('identityConfirmation.identityById')
    expect(route).toContain('identityConfirmation.identityByEmail')
    expect(route).toContain("credentialErrorCode !== 'EMAIL_NOT_VERIFIED'")
    expect(route).toContain("event: 'auth.register.pending_identity_resumed'")
    expect(route).toContain('userId = identityByEmail.id')
    const credentialProof = route.indexOf("proxyBetterAuth(request, '/sign-in/email'")
    const orphanRollback = route.indexOf('userId = identityByEmail.id')
    expect(credentialProof).toBeGreaterThanOrEqual(0)
    expect(orphanRollback).toBeGreaterThan(credentialProof)
    expect(route).toContain('await rollbackRegistrationUser(request, {\n        userId,')
    expect(route).toContain("event: 'auth.register.identity_not_persisted'")
    expect(route).toContain("return errorResponse(422, 'VALIDATION_FAILED', 'Registration could not be completed')")
    expect(w02Client).toContain('/internal/auth/registration/identity-confirmation')
    expect(w02Client).toContain("'X-LuckRead-Caller': 'W01'")
    expect(w02Client).toContain('confirmRegistrationIdentity(')
    expect(persistence).not.toContain('findIdentityById')
    expect(persistence).not.toContain('findIdentityByEmail')
    expect(persistence).not.toContain('FROM "user"')
  })

  it('validates email, username and password policy at the registration API boundary', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/app/auth/register/route.ts'),
      'utf8',
    )

    expect(source).toContain("'EMAIL_INVALID'")
    expect(source).toContain("'USERNAME_INVALID'")
    expect(source).toContain("'PASSWORD_LENGTH_INVALID'")
    expect(source).toContain("'USERNAME_TAKEN'")
    expect(source).toContain('isUniqueConstraintError(error) && /username/i.test(error.message)')
    expect(source).toContain('/^[A-Za-z0-9]{6,32}$/.test(username.trim())')
    expect(source).toContain('credentialLength < 15 || credentialLength > 128')
  })

  it('preserves origin rejection semantics and logs a correlation identifier', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/app/auth/register/route.ts'),
      'utf8',
    )

    expect(source).toContain("authResponse.status === 403 || upstreamCode === 'INVALID_ORIGIN'")
    expect(source).toContain("errorResponse(403, 'INVALID_ORIGIN'")
    expect(source).toContain("cfRay: request.headers.get('cf-ray') ?? null")
  })
  it('categorizes upstream registration failures and commit conflicts without logging raw payloads', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/app/auth/register/route.ts'),
      'utf8',
    )

    expect(source).toContain('const betterAuthFailureDiagnostic = (value: unknown)')
    expect(source).toContain('const diagnostic = betterAuthFailureDiagnostic(authPayload)')
    expect(source).toContain('failureCategory: diagnostic.failureCategory')
    expect(source).toContain("'PASSWORD_POLICY'")
    expect(source).toContain("'IDENTITY_CONFLICT'")
    expect(source).toContain("'ORIGIN_OR_CSRF_REJECTION'")

    const rejection = source.indexOf("event: 'auth.register.upstream_rejection'")
    const rejectionBlockEnd = source.indexOf('}))', rejection)
    expect(rejection).toBeGreaterThanOrEqual(0)
    const rejectionBlock = source.slice(rejection, rejectionBlockEnd)
    expect(rejectionBlock).not.toContain('authPayload')
    expect(rejectionBlock).not.toContain('upstreamError.message')

    const commitConflict = source.indexOf("event: 'auth.register.commit_conflict'")
    const commitConflictBlockEnd = source.indexOf('}))', commitConflict)
    expect(commitConflict).toBeGreaterThanOrEqual(0)
    const commitConflictBlock = source.slice(commitConflict, commitConflictBlockEnd)
    expect(source).toContain("'IDEMPOTENCY_CONFLICT'")
    expect(source).toContain("'CONSENT_CONSTRAINT'")
    expect(commitConflictBlock).toContain('failureCategory,')
    expect(commitConflictBlock).not.toContain('message,')
  })

})
