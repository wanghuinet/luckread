import { describe, expect, it, vi } from 'vitest'
import { SubscriptionRuntimeError } from './subscription-runtime.js'
import { resolveMembershipMarketEligibility } from './market-eligibility-runtime.js'

const planId = 'plan_' + 'a'.repeat(64)
const now = '2026-12-02T22:00:00.000Z'

describe('W07 read-only membership market eligibility', () => {
  it('uses the authoritative admission resolver without creating an order', async () => {
    const resolveAdmission = vi.fn(async () => ({ admissionId: 'admission_private' }))
    await expect(resolveMembershipMarketEligibility({
      planId, marketCode: 'SG', resolveAdmission, now: () => now,
    })).resolves.toEqual({
      eligible: true,
      marketCode: 'SG',
      checkedAt: now,
      checkoutRecheckRequired: true,
    })
    expect(resolveAdmission).toHaveBeenCalledWith({
      items: [{ itemRef: planId, quantity: 1 }],
    })
  })

  it('passes a validated flexible-plan amount only as an offer-resolution input', async () => {
    const resolveAdmission = vi.fn(async () => ({ admissionId: 'admission_private' }))
    await resolveMembershipMarketEligibility({
      planId, marketCode: 'SG', selectedAmountMinor: 1250,
      resolveAdmission, now: () => now,
    })
    expect(resolveAdmission).toHaveBeenCalledWith({
      items: [{ itemRef: planId, quantity: 1, selectedAmountMinor: 1250 }],
    })
  })

  it('returns a safe unavailable result when the offer or exact market is not admitted', async () => {
    const resolveAdmission = vi.fn(async () => {
      throw new SubscriptionRuntimeError('RESOURCE_NOT_FOUND', 404)
    })
    await expect(resolveMembershipMarketEligibility({
      planId, marketCode: 'US-CA', resolveAdmission, now: () => now,
    })).resolves.toEqual({
      eligible: false,
      marketCode: 'US-CA',
      checkedAt: now,
      checkoutRecheckRequired: true,
      reasonCode: 'MARKET_NOT_AVAILABLE',
    })
  })

  it('rejects invalid flexible amounts before admission lookup', async () => {
    const resolveAdmission = vi.fn()
    await expect(resolveMembershipMarketEligibility({
      planId, marketCode: 'SG', selectedAmountMinor: 0,
      resolveAdmission, now: () => now,
    })).rejects.toThrow('VALIDATION_FAILED')
    expect(resolveAdmission).not.toHaveBeenCalled()
  })

  it('fails closed when the W06 or database admission verifier is unavailable', async () => {
    const resolveAdmission = vi.fn(async () => {
      throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
    })
    await expect(resolveMembershipMarketEligibility({
      planId, marketCode: 'SG', resolveAdmission, now: () => now,
    })).rejects.toThrow('SERVICE_UNAVAILABLE')
  })

  it('rejects malformed plan and market references before invoking admission', async () => {
    const resolveAdmission = vi.fn()
    await expect(resolveMembershipMarketEligibility({
      planId: 'not-a-plan', marketCode: 'SG', resolveAdmission, now: () => now,
    })).rejects.toThrow('VALIDATION_FAILED')
    await expect(resolveMembershipMarketEligibility({
      planId, marketCode: 'sg', resolveAdmission, now: () => now,
    })).rejects.toThrow('VALIDATION_FAILED')
    expect(resolveAdmission).not.toHaveBeenCalled()
  })
})
