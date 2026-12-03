import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createAdminComplimentaryGrant, AdminComplimentaryGrantError } from './admin-complimentary-grant-runtime.js'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'

const { createGrant } = vi.hoisted(() => ({ createGrant: vi.fn() }))
vi.mock('./entitlement-grant-postgres.js', () => ({ createEntitlementGrant: createGrant }))

const pool = {} as W07WebhookPostgresPool
const input = {
  pool, actorId: 'platform_admin_1', actorLayer: 'L7' as const,
  beneficiaryId: 'member_001', creatorId: 'creator_001',
  entitlementKey: 'creator.membership', expiresAt: '2026-12-10T00:00:00.000Z',
  reason: 'time-limited customer support compensation', idempotencyKey: 'admin_grant_0001',
  correlationId: 'corr_admin_grant', requestId: 'req_admin_grant', now: '2026-12-04T00:00:00.000Z',
}

describe('W07 admin complimentary Grant orchestration', () => {
  beforeEach(() => createGrant.mockReset())
  it('requires a durable W06 audit acknowledgement before creating the Grant', async () => {
    createGrant.mockResolvedValue({ grantId: 'grt_admin_complimentary_test', status: 'ACTIVE' })
    let auditRequest: Request | undefined
    const w06 = { fetch: vi.fn(async (request: Request) => {
      auditRequest = request
      const body = await request.json() as { eventId: string }
      return Response.json({ eventId: body.eventId, occurredAt: '2026-12-04T00:00:01.000Z', correlationId: 'corr_admin_grant', replayed: false }, { status: 201 })
    }) }
    await createAdminComplimentaryGrant({ ...input, w06 })
    expect(auditRequest?.url).toContain('/internal/audit-events/admin-complimentary-grant-requested')
    expect(auditRequest?.headers.get('X-LuckRead-Caller')).toBe('W07')
    expect(auditRequest?.headers.get('X-LuckRead-Principal-User-Id')).toBe(input.actorId)
    expect(createGrant).toHaveBeenCalledOnce()
    expect(createGrant.mock.calls[0]?.[1]).toMatchObject({
      sourceType: 'ADMIN_COMPLIMENTARY', sourceId: expect.stringMatching(/^admin_complimentary_/),
      beneficiaryId: input.beneficiaryId, ownerType: 'CREATOR', ownerId: input.creatorId,
      resourceScopeType: 'CREATOR', resourceScopeId: input.creatorId,
      effectiveAt: '2026-12-04T00:00:01.000Z', expiresAt: input.expiresAt, status: 'ACTIVE',
      grantedByActorId: input.actorId, w06AuditEventId: expect.stringMatching(/^evt_admin_complimentary_/),
    })
  })

  it('reuses the durable W06 event time and deterministic Grant identity on replay', async () => {
    createGrant.mockResolvedValue({ grantId: 'grt_admin_complimentary_test', status: 'ACTIVE' })
    const w06 = { fetch: vi.fn(async (request: Request) => {
      const body = await request.json() as { eventId: string }
      return Response.json({ eventId: body.eventId, occurredAt: '2026-12-04T00:00:01.000Z', correlationId: 'corr_admin_grant', replayed: true }, { status: 200 })
    }) }
    await createAdminComplimentaryGrant({ ...input, w06 })
    await createAdminComplimentaryGrant({ ...input, now: '2026-12-04T00:05:00.000Z', w06 })
    expect(createGrant).toHaveBeenCalledTimes(2)
    expect(createGrant.mock.calls[0]?.[1]).toEqual(createGrant.mock.calls[1]?.[1])
  })

  it('rejects a changed request that reuses the same administrator idempotency key', async () => {
    const w06 = { fetch: vi.fn(async () => new Response(JSON.stringify({ error: 'AUDIT_EVENT_CONFLICT' }), { status: 409 })) }
    await expect(createAdminComplimentaryGrant({ ...input, reason: 'changed business facts', w06 }))
      .rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' })
    expect(createGrant).not.toHaveBeenCalled()
  })

  it('fails closed when W06 audit is unavailable or expiry is not finite and future', async () => {
    createGrant.mockClear()
    await expect(createAdminComplimentaryGrant({ ...input, w06: undefined })).rejects.toBeInstanceOf(AdminComplimentaryGrantError)
    const w06 = { fetch: vi.fn(async () => new Response('unavailable', { status: 503 })) }
    await expect(createAdminComplimentaryGrant({ ...input, w06 })).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' })
    await expect(createAdminComplimentaryGrant({ ...input, expiresAt: '2026-12-03T00:00:00.000Z', w06 })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
    expect(createGrant).not.toHaveBeenCalled()
  })
})
