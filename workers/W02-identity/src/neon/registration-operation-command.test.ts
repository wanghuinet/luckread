import { describe, expect, it, vi } from 'vitest'
import { executeRegistrationOperation } from './registration-operation-command.js'
import { RegistrationAbuseGuardError } from '../auth/registration-abuse-guard.js'
import type { RegistrationReservation } from './registration-operation-postgres.js'

const lease = {
  kind: 'ACQUIRED' as const, operationId: 'op-1', generation: 1,
  leaseToken: '00000000-0000-4000-8000-000000000001',
  state: 'IN_PROGRESS' as const, identityId: null, createdAt: '2026-12-20T00:00:00.000Z',
}
const riskDecision = { decisionId: '00000000-0000-4000-8000-000000000099', policyVersion: 'registration-abuse-2026-12-20.v1', outcome: 'ALLOW' as const, reasonCodes: ['REGISTRATION_RATE_BUDGETS_PASSED', 'TURNSTILE_VERIFIED'], expiresInSeconds: 900 }

function store(reservation: RegistrationReservation = lease) {
  return {
    reserve: vi.fn().mockResolvedValue(reservation),
    renewLease: vi.fn().mockResolvedValue(true),
    recordRiskDecision: vi.fn().mockResolvedValue(undefined),
    recordIdentityMaterialized: vi.fn().mockResolvedValue(undefined),
    complete: vi.fn().mockResolvedValue(undefined),
    fail: vi.fn().mockResolvedValue(undefined),
  }
}

describe('W02 registration operation command', () => {
  it('completes after W02 identity and consent are durable without W01 profile projection', async () => {
    const db = store()
    const consent = vi.fn().mockResolvedValue(undefined)
    const result = await executeRegistrationOperation({
      store: db as never,
      reservation: {
        scope: 'ACCOUNT_REGISTRATION', endpoint: 'authRegister',
        idempotencyKey: 'key-1', requestFingerprint: 'hmac-sha256:k1:' + 'a'.repeat(64),
        leaseSeconds: 30, retentionHours: 24,
      },
      prepareIdentity: vi.fn().mockResolvedValue({
        userId: 'user-1', accountState: 'PENDING_VERIFICATION',
      }),
      commitConsent: consent,
      evaluateRisk: async () => riskDecision,
    })
    expect(consent).toHaveBeenCalledWith({ userId: 'user-1', operationId: 'op-1', createdAt: '2026-12-20T00:00:00.000Z' })
    expect(db.recordRiskDecision).toHaveBeenCalledOnce()
    expect(db.recordRiskDecision).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'ALLOW', policyVersion: 'registration-abuse-2026-12-20.v1' }))
    expect(db.recordIdentityMaterialized).toHaveBeenCalledWith(expect.objectContaining({ identityId: 'user-1' }))
    expect(db.complete).toHaveBeenCalledOnce()
    expect(result).toMatchObject({ kind: 'COMPLETED', status: 201, body: { userId: 'user-1' } })
    expect(result).not.toHaveProperty('projection')
  })

  it('does not mark a materialized identity failed when consent persistence fails', async () => {
    const db = store()
    await expect(executeRegistrationOperation({
      store: db as never,
      reservation: {
        scope: 'ACCOUNT_REGISTRATION', endpoint: 'authRegister',
        idempotencyKey: 'key-1', requestFingerprint: 'hmac-sha256:k1:' + 'a'.repeat(64),
        leaseSeconds: 30, retentionHours: 24,
      },
      prepareIdentity: vi.fn().mockResolvedValue({
        userId: 'user-1', accountState: 'PENDING_VERIFICATION',
      }),
      commitConsent: vi.fn().mockRejectedValue(new Error('consent unavailable')),
      evaluateRisk: async () => riskDecision,
    })).rejects.toThrow('consent unavailable')
    expect(db.recordIdentityMaterialized).toHaveBeenCalledWith(expect.objectContaining({
      operationId: 'op-1',
      identityId: 'user-1',
    }))
    expect(db.fail).not.toHaveBeenCalled()
    expect(db.complete).not.toHaveBeenCalled()
  })

  it('replays a completed idempotent response without creating an identity', async () => {
    const db = store({ kind: 'REPLAY', status: 201, body: { userId: 'user-1', accountState: 'PENDING_VERIFICATION' } })
    const prepare = vi.fn()
    const result = await executeRegistrationOperation({
      store: db as never,
      reservation: {
        scope: 'ACCOUNT_REGISTRATION', endpoint: 'authRegister',
        idempotencyKey: 'key-1', requestFingerprint: 'hmac-sha256:k1:' + 'a'.repeat(64),
        leaseSeconds: 30, retentionHours: 24,
      },
      prepareIdentity: prepare,
      commitConsent: vi.fn(),
      evaluateRisk: async () => riskDecision,
    })
    expect(result.kind).toBe('REPLAY')
    expect(prepare).not.toHaveBeenCalled()
  })

  it('rejects recovery when the prepared identity differs from the identity already reserved', async () => {
    const recoveredLease: RegistrationReservation = {
      kind: 'ACQUIRED', operationId: 'op-1', generation: 2,
      leaseToken: '00000000-0000-4000-8000-000000000003',
      state: 'IDENTITY_CREATED', identityId: 'user-1', createdAt: '2026-12-20T00:00:00.000Z',
    }
    const db = store(recoveredLease)
    const consent = vi.fn()
    await expect(executeRegistrationOperation({
      store: db as never,
      reservation: {
        scope: 'ACCOUNT_REGISTRATION', endpoint: 'authRegister',
        idempotencyKey: 'key-1', requestFingerprint: 'hmac-sha256:k1:' + 'a'.repeat(64),
        leaseSeconds: 30, retentionHours: 24,
      },
      prepareIdentity: vi.fn().mockResolvedValue({
        userId: 'user-2', accountState: 'PENDING_VERIFICATION',
      }),
      commitConsent: consent,
      evaluateRisk: async () => riskDecision,
    })).rejects.toThrow('registration recovery identity does not match the reserved identity')
    expect(consent).not.toHaveBeenCalled()
    expect(db.complete).not.toHaveBeenCalled()
    expect(db.fail).not.toHaveBeenCalled()
  })

  it('stops before identity creation when the reservation lease cannot be renewed', async () => {
    const db = store()
    db.renewLease.mockResolvedValue(false)
    const prepare = vi.fn()
    const consent = vi.fn()
    await expect(executeRegistrationOperation({
      store: db as never,
      reservation: {
        scope: 'ACCOUNT_REGISTRATION', endpoint: 'authRegister',
        idempotencyKey: 'key-1', requestFingerprint: 'hmac-sha256:k1:' + 'a'.repeat(64),
        leaseSeconds: 30, retentionHours: 24,
      },
      prepareIdentity: prepare,
      commitConsent: consent,
      evaluateRisk: async () => riskDecision,
    })).rejects.toThrow('registration lease was fenced')
    expect(prepare).not.toHaveBeenCalled()
    expect(consent).not.toHaveBeenCalled()
    expect(db.fail).toHaveBeenCalledOnce()
  })

  it('fails only an operation that has not materialized an identity', async () => {
    const db = store()
    await expect(executeRegistrationOperation({
      store: db as never,
      reservation: {
        scope: 'ACCOUNT_REGISTRATION', endpoint: 'authRegister',
        idempotencyKey: 'key-1', requestFingerprint: 'hmac-sha256:k1:' + 'a'.repeat(64),
        leaseSeconds: 30, retentionHours: 24,
      },
      prepareIdentity: vi.fn().mockRejectedValue(new Error('identity unavailable')),
      commitConsent: vi.fn(),
      evaluateRisk: async () => riskDecision,
    })).rejects.toThrow('identity unavailable')
    expect(db.fail).toHaveBeenCalledOnce()
  })
  it('durably records a denied risk decision before failing the operation and never creates an identity', async () => {
    const db = store()
    const prepare = vi.fn()
    const denied = {
      decisionId: '00000000-0000-4000-8000-000000000098',
      policyVersion: 'registration-abuse-2026-12-20.v1',
      outcome: 'DENY' as const,
      reasonCodes: ['TURNSTILE_CHALLENGE_REJECTED'],
      expiresInSeconds: 900,
    }
    await expect(executeRegistrationOperation({
      store: db as never,
      reservation: {
        scope: 'ACCOUNT_REGISTRATION', endpoint: 'authRegister',
        idempotencyKey: 'key-1', requestFingerprint: 'hmac-sha256:k1:' + 'a'.repeat(64),
        leaseSeconds: 30, retentionHours: 24,
      },
      prepareIdentity: prepare,
      commitConsent: vi.fn(),
      evaluateRisk: async () => { throw new RegistrationAbuseGuardError('challenge', denied) },
    })).rejects.toMatchObject({ reason: 'challenge' })
    expect(db.recordRiskDecision).toHaveBeenCalledWith(expect.objectContaining({
      decisionId: denied.decisionId,
      outcome: 'DENY',
      reasonCodes: ['TURNSTILE_CHALLENGE_REJECTED'],
    }))
    expect(db.fail).toHaveBeenCalledOnce()
    expect(prepare).not.toHaveBeenCalled()
  })

  it('recovers the same journaled identity and retries idempotent consent after a lost acknowledgement', async () => {
    const firstStore = store()
    const recoveredLease: RegistrationReservation = {
      kind: 'ACQUIRED', operationId: 'op-1', generation: 2,
      leaseToken: '00000000-0000-4000-8000-000000000003',
      state: 'IDENTITY_CREATED', identityId: 'user-1', createdAt: '2026-12-20T00:00:00.000Z',
    }
    const secondStore = store(recoveredLease)
    const firstPrepare = vi.fn().mockResolvedValue({
      userId: 'user-1', accountState: 'PENDING_VERIFICATION',
    })
    const recoveryPrepare = vi.fn().mockImplementation(async ({ existingIdentityId }: { existingIdentityId: string | null }) => {
      expect(existingIdentityId).toBe('user-1')
      if (!existingIdentityId) throw new Error('recovery identity ID is missing')
      return { userId: existingIdentityId, accountState: 'PENDING_VERIFICATION' }
    })
    const consent = vi.fn()
      // Model a committed consent write whose acknowledgement is lost in transit.
      .mockRejectedValueOnce(new Error('consent acknowledgement lost'))
      .mockResolvedValueOnce(undefined)

    await expect(executeRegistrationOperation({
      store: firstStore as never,
      reservation: {
        scope: 'ACCOUNT_REGISTRATION', endpoint: 'authRegister',
        idempotencyKey: 'key-1', requestFingerprint: 'hmac-sha256:k1:' + 'a'.repeat(64),
        leaseSeconds: 30, retentionHours: 24,
      },
      prepareIdentity: firstPrepare,
      commitConsent: consent,
      evaluateRisk: async () => riskDecision,
    })).rejects.toThrow('consent acknowledgement lost')

    expect(firstStore.recordIdentityMaterialized).toHaveBeenCalledWith(expect.objectContaining({
      operationId: 'op-1', identityId: 'user-1',
    }))
    expect(firstStore.fail).not.toHaveBeenCalled()

    const recovered = await executeRegistrationOperation({
      store: secondStore as never,
      reservation: {
        scope: 'ACCOUNT_REGISTRATION', endpoint: 'authRegister',
        idempotencyKey: 'key-1', requestFingerprint: 'hmac-sha256:k1:' + 'a'.repeat(64),
        leaseSeconds: 30, retentionHours: 24,
      },
      prepareIdentity: recoveryPrepare,
      commitConsent: consent,
      evaluateRisk: async () => riskDecision,
    })

    expect(recoveryPrepare).toHaveBeenCalledWith({ existingIdentityId: 'user-1' })
    expect(consent).toHaveBeenCalledTimes(2)
    expect(consent).toHaveBeenLastCalledWith({
      userId: 'user-1', operationId: 'op-1', createdAt: '2026-12-20T00:00:00.000Z',
    })
    expect(secondStore.recordIdentityMaterialized).toHaveBeenCalledWith(expect.objectContaining({
      operationId: 'op-1', generation: 2, identityId: 'user-1',
    }))
    expect(secondStore.complete).toHaveBeenCalledOnce()
    expect(recovered).toMatchObject({
      kind: 'COMPLETED', status: 201, body: { userId: 'user-1', accountState: 'PENDING_VERIFICATION' },
    })
  })

})
