import { describe, expect, it } from 'vitest'
import { createRegistrationPayloadFingerprints, matchesRegistrationPayloadHash } from './registration-fingerprint.js'

describe('W02 registration fingerprint', () => {
  it('matches the existing AUTH-001 HMAC wire format and canonicalizes object key order', async () => {
    const secret = 's'.repeat(64)
    const first = await createRegistrationPayloadFingerprints({ identity: 'a@example.com', credential: 'secret-value', username: 'user123' }, secret)
    const second = await createRegistrationPayloadFingerprints({ username: 'user123', credential: 'secret-value', identity: 'a@example.com' }, secret)
    expect(first).toEqual(second)
    expect(first.current).toMatch(/^hmac-sha256:k1:[a-f0-9]{64}$/)
    expect(matchesRegistrationPayloadHash(first.current, second)).toBe(true)
    expect(first.current).not.toContain('secret-value')
    expect(first.legacy).toMatch(/^[a-f0-9]{64}$/)
  })

  it('separates environments by HMAC key and preserves legacy comparison compatibility', async () => {
    const payload = { identity: 'a@example.com', credential: 'secret-value' }
    const first = await createRegistrationPayloadFingerprints(payload, 'a'.repeat(64))
    const other = await createRegistrationPayloadFingerprints(payload, 'b'.repeat(64))
    expect(matchesRegistrationPayloadHash(first.current, other)).toBe(false)
    expect(matchesRegistrationPayloadHash(first.legacy, other)).toBe(true)
  })

  it('rejects weak keys and malformed fingerprints', async () => {
    await expect(createRegistrationPayloadFingerprints({}, 'short')).rejects.toThrow('AUTH001_FINGERPRINT_SECRET_INVALID')
    const fingerprints = await createRegistrationPayloadFingerprints({}, 's'.repeat(64))
    expect(matchesRegistrationPayloadHash('sha256:invalid', fingerprints)).toBe(false)
  })
})
