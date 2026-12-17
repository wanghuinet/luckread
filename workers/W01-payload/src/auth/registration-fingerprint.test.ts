import { describe, expect, it } from 'vitest'

import {
  createRegistrationPayloadFingerprints,
  matchesRegistrationPayloadHash,
} from './registration-fingerprint.js'

const secret = 'a'.repeat(64)
const payload = {
  identityType: 'email',
  identity: 'person@example.test',
  credential: 'correct-horse-battery-staple',
  username: 'person123',
  consent: { purpose: 'ACCOUNT_REGISTRATION', policyVersion: '2026-01' },
}

describe('AUTH-001 keyed registration payload fingerprint', () => {
  it('canonicalizes object key order and produces a stable versioned HMAC', async () => {
    const first = await createRegistrationPayloadFingerprints(payload, secret)
    const reordered = await createRegistrationPayloadFingerprints({
      consent: payload.consent,
      username: payload.username,
      credential: payload.credential,
      identity: payload.identity,
      identityType: payload.identityType,
    }, secret)

    expect(first).toEqual(reordered)
    expect(first.current).toMatch(/^hmac-sha256:k1:[a-f0-9]{64}$/)
  })

  it('does not permit a database-only reader to verify password candidates', async () => {
    const first = await createRegistrationPayloadFingerprints(payload, secret)
    const otherKey = await createRegistrationPayloadFingerprints(payload, 'b'.repeat(64))

    expect(first.current).not.toBe(first.legacy)
    expect(first.current).not.toBe(otherKey.current)
    expect(first.current).not.toContain(payload.credential)
  })

  it('accepts existing legacy hashes only for compatibility comparison', async () => {
    const fingerprints = await createRegistrationPayloadFingerprints(payload, secret)

    expect(matchesRegistrationPayloadHash(fingerprints.current, fingerprints)).toBe(true)
    expect(matchesRegistrationPayloadHash(fingerprints.legacy, fingerprints)).toBe(true)
    expect(matchesRegistrationPayloadHash('sha256:' + fingerprints.legacy, fingerprints)).toBe(false)
    expect(matchesRegistrationPayloadHash('not-a-fingerprint', fingerprints)).toBe(false)
  })

  it('rejects missing or undersized secrets', async () => {
    await expect(createRegistrationPayloadFingerprints(payload, '')).rejects.toThrow('AUTH001_FINGERPRINT_SECRET_INVALID')
    await expect(createRegistrationPayloadFingerprints(payload, 'short')).rejects.toThrow('AUTH001_FINGERPRINT_SECRET_INVALID')
  })
})
