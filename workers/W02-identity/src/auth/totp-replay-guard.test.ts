import { describe, expect, it } from 'vitest'
import { createProviderTotp } from './provider/better-auth-otp.js'
import { matchTotpTimeStep } from './totp-replay-guard.js'
import { getMfaFactorLockoutState } from './mfa-factor-state-store.js'

const SECRET = 'luckread-totp-test-secret'
const NOW = Date.parse('2026-10-24T12:00:00.000Z')
const STEP = Math.floor(NOW / 30_000)

describe('TOTP time-step matching', () => {
  it('identifies the exact current accepted step', async () => {
    const code = await createProviderTotp(SECRET, 6, 30).hotp(STEP)
    await expect(matchTotpTimeStep(SECRET, code, NOW)).resolves.toEqual({
      kind: 'matched',
      timeStep: STEP,
    })
  })

  it('identifies an adjacent-window code and returns its actual step', async () => {
    const code = await createProviderTotp(SECRET, 6, 30).hotp(STEP - 1)
    await expect(matchTotpTimeStep(SECRET, code, NOW)).resolves.toEqual({
      kind: 'matched',
      timeStep: STEP - 1,
    })
  })

  it('rejects invalid code shapes and values', async () => {
    await expect(matchTotpTimeStep(SECRET, '000000', NOW)).resolves.toEqual({ kind: 'invalid' })
    await expect(matchTotpTimeStep(SECRET, ' 12345', NOW)).resolves.toEqual({ kind: 'invalid' })
  })
})

describe('MFA factor lockout guard', () => {
  const now = Date.parse('2026-10-24T12:00:00.000Z')

  it('treats a missing or expired lockout as unlocked', () => {
    expect(getMfaFactorLockoutState(null, now)).toBe('UNLOCKED')
    expect(getMfaFactorLockoutState('2026-10-24T11:59:59.000Z', now)).toBe('UNLOCKED')
  })

  it('treats a future lockout as locked', () => {
    expect(getMfaFactorLockoutState('2026-10-24T12:00:01.000Z', now)).toBe('LOCKED')
    expect(getMfaFactorLockoutState(new Date('2026-10-24T12:00:01.000Z'), now)).toBe('LOCKED')
  })

  it('fails closed on invalid lockout timestamps or clocks', () => {
    expect(getMfaFactorLockoutState('not-a-timestamp', now)).toBe('INVALID')
    expect(getMfaFactorLockoutState(new Date(Number.NaN), now)).toBe('INVALID')
    expect(getMfaFactorLockoutState(null, Number.NaN)).toBe('INVALID')
  })
})
