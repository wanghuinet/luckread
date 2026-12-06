import { describe, expect, it } from 'vitest'
import { handleCouponManagementRequest } from './coupon-http-runtime.js'

const env = {} as never

describe('Phase 5B W07 coupon management transport boundary', () => {
  it('does not route unrelated commerce requests', async () => {
    const response = await handleCouponManagementRequest(
      new Request('https://w07.internal/commerce/orders', { method: 'POST' }),
      'buyer_1',
      env,
    )
    expect(response).toBeNull()
  })

  it('rejects direct callers that are not W01', async () => {
    await expect(handleCouponManagementRequest(
      new Request('https://w07.internal/commerce/coupons', { method: 'POST' }),
      'creator_1',
      env,
    )).rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 })
  })

  it('requires L3 or higher before reaching the membership database', async () => {
    await expect(handleCouponManagementRequest(
      new Request('https://w07.internal/commerce/coupons', {
        method: 'POST',
        headers: {
          'X-LuckRead-Caller': 'W01',
          'X-LuckRead-Principal-Layer': 'L2',
          'X-LuckRead-Verified-Creator-Id': 'creator_1',
        },
      }),
      'creator_1',
      env,
    )).rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 })
  })

  it('binds creator coupon writes to the authenticated creator identity', async () => {
    await expect(handleCouponManagementRequest(
      new Request('https://w07.internal/commerce/coupons', {
        method: 'POST',
        headers: {
          'X-LuckRead-Caller': 'W01',
          'X-LuckRead-Principal-Layer': 'L3',
          'X-LuckRead-Verified-Creator-Id': 'creator_2',
        },
        body: JSON.stringify({
          couponId: 'cpc_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
          definition: { issuerType: 'CREATOR', issuerId: 'creator_1', creatorId: 'creator_1' },
          w06AuditEventId: 'evt_coupon_test',
        }),
      }),
      'creator_1',
      env,
    )).rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 })
  })
})
