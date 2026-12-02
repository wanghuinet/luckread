import { SubscriptionRuntimeError } from './subscription-runtime.js'

export type MembershipMarketEligibility = Readonly<{
  eligible: boolean
  marketCode: string
  checkedAt: string
  checkoutRecheckRequired: true
  reasonCode?: 'MARKET_NOT_AVAILABLE'
}>

const PLAN_ID = /^plan_[a-f0-9]{64}$/
const MARKET_CODE = /^[A-Z]{2}(?:-[A-Z0-9]{1,8})?$/

/**
 * Read-only advisory preflight. The supplied resolver is the same W07 market
 * admission path used immediately before order pricing/persistence. A positive
 * result is never an order or payment authorization; checkout must re-resolve.
 */
export async function resolveMembershipMarketEligibility(input: Readonly<{
  planId: string
  marketCode: string
  selectedAmountMinor?: number
  resolveAdmission: (orderInput: unknown) => Promise<unknown>
  now?: () => string
}>): Promise<MembershipMarketEligibility> {
  if (!PLAN_ID.test(input.planId) || !MARKET_CODE.test(input.marketCode) ||
      (input.selectedAmountMinor !== undefined &&
        (!Number.isSafeInteger(input.selectedAmountMinor) || input.selectedAmountMinor < 1 || input.selectedAmountMinor > 2_147_483_647))) {
    throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
  }
  const checkedAt = (input.now ?? (() => new Date().toISOString()))()
  if (!Number.isFinite(Date.parse(checkedAt)) || new Date(checkedAt).toISOString() !== checkedAt) {
    throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
  }
  try {
    await input.resolveAdmission({
      items: [{ itemRef: input.planId, quantity: 1,
        ...(input.selectedAmountMinor === undefined ? {} : { selectedAmountMinor: input.selectedAmountMinor }) }],
    })
    return {
      eligible: true,
      marketCode: input.marketCode,
      checkedAt,
      checkoutRecheckRequired: true,
    }
  } catch (error) {
    if (error instanceof SubscriptionRuntimeError && error.status === 404) {
      return {
        eligible: false,
        marketCode: input.marketCode,
        checkedAt,
        checkoutRecheckRequired: true,
        reasonCode: 'MARKET_NOT_AVAILABLE',
      }
    }
    throw error
  }
}
