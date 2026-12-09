import { describe, expect, it, vi } from 'vitest'

import type { AuditEvent } from './audit-event.js'
import type { AuditEventStore } from './audit-event-store.js'

const { getAuditEventStore } = vi.hoisted(() => ({
  getAuditEventStore: vi.fn(),
}))

vi.mock('./neon/moderation-database-runtime.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./neon/moderation-database-runtime.js')>()),
  getW06AuditEventStore: getAuditEventStore,
}))

import worker from './index'

function createStore() {
  const rows = new Map<string, AuditEvent>()
  const findByEventId = vi.fn(async (eventId: string) => rows.get(eventId) ?? null)
  const append = vi.fn(async (event: AuditEvent) => {
    if (rows.has(event.eventId)) throw new Error('duplicate audit event')
    rows.set(event.eventId, event)
  })
  const store: AuditEventStore = { findByEventId, append }
  return { store, rows, findByEventId, append }
}

const env = {
  HYPERDRIVE_NEON_GOVERNANCE: {
    connectionString: 'postgresql://postgres:postgres@127.0.0.1:5432/luckread_governance',
  },
}

function request(body: unknown, requestId: string, layer = 'L3'): Request {
  return new Request('https://w06.internal/internal/audit-events/membership-plan-update-requested', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'X-LuckRead-Caller': 'W01',
      'X-LuckRead-Transport-Version': '1.0',
      'X-LuckRead-Principal-User-Id': 'creator_user_001',
      'X-LuckRead-Principal-Layer': layer,
      'X-LuckRead-Correlation-Id': 'membership-plan-update-audit',
      'X-LuckRead-Request-Id': requestId,
    },
    body: JSON.stringify(body),
  })
}

const planId = 'plan_' + 'a'.repeat(64)
const idempotencyKey = 'plan_update_0001'
const input = {
  eventId: 'evt_mpl_update_requested_' + planId + '_' + idempotencyKey,
  planId,
  creatorId: 'creator_001',
  expectedVersion: 2,
  idempotencyKey,
  name: 'Supporter',
  tier: 'supporter',
  billingInterval: 'MONTHLY',
  priceMode: 'FIXED',
  priceMinor: 500,
  minimumPriceMinor: null,
  suggestedPriceMinor: null,
  maximumPriceMinor: null,
  offerKind: 'STANDARD',
  foundingCapacity: null,
  currency: 'USD',
  benefits: ['Early access'],
}

describe('W06 direct AuditEvent HTTP persistence', () => {
  it('persists a native immutable AuditEvent through the Store without a D1 facade', async () => {
    const fake = createStore()
    getAuditEventStore.mockReturnValue(fake.store)

    const response = await worker.fetch(request(input, 'req_plan_update_first'), env as never)

    expect(response.status).toBe(201)
    await expect(response.json()).resolves.toMatchObject({
      eventId: input.eventId,
      action: 'membership.plan.update_requested',
      targetType: 'MembershipPlan',
      targetId: planId,
      replayed: false,
    })
    expect(fake.findByEventId).toHaveBeenCalledWith(input.eventId)
    expect(fake.append).toHaveBeenCalledOnce()
    expect(fake.rows.get(input.eventId)).toMatchObject({
      actor: { actorId: 'creator_user_001', actorType: 'user', layer: 'L3' },
      action: 'membership.plan.update_requested',
      targetType: 'MembershipPlan',
      targetId: planId,
      before: { creatorId: 'creator_001', expectedVersion: 2 },
      after: {
        creatorId: 'creator_001',
        expectedVersion: 2,
        idempotencyKey,
        name: 'Supporter',
        tier: 'supporter',
        billingInterval: 'MONTHLY',
        priceMode: 'FIXED',
        priceMinor: 500,
        minimumPriceMinor: null,
        suggestedPriceMinor: null,
        maximumPriceMinor: null,
        offerKind: 'STANDARD',
        foundingCapacity: null,
        currency: 'USD',
        benefits: ['Early access'],
      },
    })
  })

  it('confirms a semantic request replay and rejects conflicting business facts', async () => {
    const fake = createStore()
    getAuditEventStore.mockReturnValue(fake.store)

    const first = await worker.fetch(request(input, 'req_plan_update_first'), env as never)
    const replay = await worker.fetch(request(input, 'req_plan_update_retry'), env as never)

    expect(first.status).toBe(201)
    expect(replay.status).toBe(200)
    await expect(replay.json()).resolves.toMatchObject({
      eventId: input.eventId,
      action: 'membership.plan.update_requested',
      replayed: true,
    })
    expect(fake.append).toHaveBeenCalledOnce()

    const conflict = await worker.fetch(
      request({ ...input, priceMinor: 900 }, 'req_plan_update_conflict'),
      env as never,
    )
    expect(conflict.status).toBe(409)
    await expect(conflict.json()).resolves.toEqual({ error: 'AUDIT_EVENT_CONFLICT' })
    expect(fake.append).toHaveBeenCalledOnce()
  })

  it('uses the Store for generic immutable commerce audit writes, replay and conflict responses', async () => {
    const fake = createStore()
    getAuditEventStore.mockReturnValue(fake.store)
    const orderId = 'ord_1234567890'
    const body = {
      eventId: 'evt_order_created_' + orderId,
      orderId,
      occurredAt: '2026-11-19T00:00:00.000Z',
      status: 'CREATED',
      version: 1,
      currency: 'USD',
      subtotalMinor: 1200,
      discountMinor: 100,
      taxMinor: 88,
      totalMinor: 1188,
    }
    const orderRequest = (payload: unknown, requestId: string) => new Request(
      'https://w06.internal/internal/audit-events/commerce-order-created',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'X-LuckRead-Caller': 'W01',
          'X-LuckRead-Transport-Version': '1.0',
          'X-LuckRead-Principal-User-Id': 'buyer_user_001',
          'X-LuckRead-Principal-Layer': 'L2',
          'X-LuckRead-Correlation-Id': 'order-audit-correlation',
          'X-LuckRead-Request-Id': requestId,
        },
        body: JSON.stringify(payload),
      },
    )

    const first = await worker.fetch(orderRequest(body, 'req_order_audit_first'), env as never)
    const replay = await worker.fetch(orderRequest(body, 'req_order_audit_replay'), env as never)

    expect(first.status).toBe(201)
    expect(replay.status).toBe(200)
    await expect(replay.json()).resolves.toMatchObject({ eventId: body.eventId, replayed: true })
    expect(fake.append).toHaveBeenCalledOnce()
    expect(fake.rows.get(body.eventId)).toMatchObject({
      actor: { actorId: 'buyer_user_001', actorType: 'user', layer: 'L2' },
      action: 'commerce.order.created',
      targetType: 'Order',
      targetId: orderId,
      before: {},
      after: {
        status: 'CREATED',
        version: 1,
        currency: 'USD',
        subtotalMinor: 1200,
        discountMinor: 100,
        taxMinor: 88,
        totalMinor: 1188,
      },
    })

    const conflict = await worker.fetch(
      orderRequest({ ...body, currency: 'EUR' }, 'req_order_audit_conflict'),
      env as never,
    )
    expect(conflict.status).toBe(409)
    await expect(conflict.json()).resolves.toEqual({ error: 'AUDIT_EVENT_CONFLICT' })
    expect(fake.append).toHaveBeenCalledOnce()
  })

  it('writes the direct AUTH-013 audit endpoint through the native Store', async () => {
    const fake = createStore()
    getAuditEventStore.mockReturnValue(fake.store)
    const response = await worker.fetch(
      new Request('https://w06.internal/internal/audit-events/account-state-changed', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          eventId: 'evt-auth-013-http',
          requestId: 'req_auth_013_http',
          traceId: 'trace-auth-013-http',
          actor: { actorId: 'admin-1', actorType: 'admin', layer: 'L7' },
          userId: 'user-001',
          beforeState: 'PENDING_VERIFICATION',
          beforeVersion: 1,
          afterState: 'ACTIVE',
          afterVersion: 2,
          occurredAt: '2026-09-24T08:30:00.000Z',
          reason: 'verification completed',
        }),
      }),
      env as never,
    )

    expect(response.status).toBe(201)
    expect(fake.append).toHaveBeenCalledOnce()
    expect(fake.findByEventId).not.toHaveBeenCalled()
    expect(fake.rows.get('evt-auth-013-http')).toMatchObject({
      action: 'identity.account_state_changed',
      targetType: 'User',
      targetId: 'user-001',
      after: { account_state: 'ACTIVE', account_state_version: 2 },
    })
  })

  it('rejects invalid transport and payload before Store access', async () => {
    const fake = createStore()
    getAuditEventStore.mockReturnValue(fake.store)

    const denied = await worker.fetch(request(input, 'req_plan_update_l1', 'L1'), env as never)
    expect(denied.status).toBe(403)

    const invalid = await worker.fetch(
      request({ ...input, priceMinor: -1 }, 'req_plan_update_invalid'),
      env as never,
    )
    expect(invalid.status).toBe(400)
    expect(fake.findByEventId).not.toHaveBeenCalled()
    expect(fake.append).not.toHaveBeenCalled()
  })

  it('fails closed and confirms an identical concurrent insert winner', async () => {
    const failingStore: AuditEventStore = {
      async findByEventId() { return null },
      async append() { throw new Error('sensitive PostgreSQL error') },
    }
    getAuditEventStore.mockReturnValue(failingStore)
    const failed = await worker.fetch(request(input, 'req_plan_update_failed'), env as never)
    expect(failed.status).toBe(503)
    await expect(failed.json()).resolves.toEqual({ error: 'AUDIT_EVENT_PERSISTENCE_FAILED' })

    const winner: AuditEvent = {
      eventId: input.eventId,
      requestId: 'req_plan_update_winner',
      traceId: 'membership-plan-update-audit',
      actor: { actorId: 'creator_user_001', actorType: 'user', layer: 'L3' },
      action: 'membership.plan.update_requested',
      targetType: 'MembershipPlan',
      targetId: planId,
      before: { creatorId: 'creator_001', expectedVersion: 2 },
      after: {
        creatorId: 'creator_001',
        expectedVersion: 2,
        idempotencyKey,
        name: 'Supporter',
        tier: 'supporter',
        billingInterval: 'MONTHLY',
        priceMode: 'FIXED',
        priceMinor: 500,
        minimumPriceMinor: null,
        suggestedPriceMinor: null,
        maximumPriceMinor: null,
        offerKind: 'STANDARD',
        foundingCapacity: null,
        currency: 'USD',
        benefits: ['Early access'],
      },
      occurredAt: '2026-11-19T00:00:00.000Z',
    }
    const racedStore: AuditEventStore = {
      findByEventId: vi.fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(winner),
      async append() { throw new Error('unique event_id conflict') },
    }
    getAuditEventStore.mockReturnValue(racedStore)
    const raced = await worker.fetch(request(input, 'req_plan_update_raced'), env as never)
    expect(raced.status).toBe(200)
    await expect(raced.json()).resolves.toMatchObject({ eventId: input.eventId, replayed: true })
  })

  it('persists and replays a W07-requested platform complimentary Grant audit before issuance', async () => {
    const fake = createStore()
    getAuditEventStore.mockReturnValue(fake.store)
    const body = {
      eventId: 'evt_admin_complimentary_001',
      grantId: 'grt_admin_complimentary_001',
      beneficiaryId: 'member_001',
      creatorId: 'creator_001',
      sourceId: 'admin_complimentary_001',
      entitlementKey: 'creator.membership',
      resourceScopeType: 'CREATOR',
      resourceScopeId: 'creator_001',
      expiresAt: '2026-12-10T00:00:00.000Z',
      reason: 'time-limited customer support compensation',
      idempotencyKey: 'admin_grant_0001',
    }
    const makeRequest = (payload: unknown, requestId: string) => new Request(
      'https://w06.internal/internal/audit-events/admin-complimentary-grant-requested',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'X-LuckRead-Caller': 'W07',
          'X-LuckRead-Transport-Version': '1.0',
          'X-LuckRead-Principal-User-Id': 'platform_admin_1',
          'X-LuckRead-Principal-Layer': 'L7',
          'X-LuckRead-Correlation-Id': 'corr_admin_grant',
          'X-LuckRead-Request-Id': requestId,
          'Idempotency-Key': 'admin_grant_0001',
        },
        body: JSON.stringify(payload),
      },
    )
    const first = await worker.fetch(makeRequest(body, 'req_admin_grant_first'), env as never)
    expect(first.status).toBe(201)
    const firstResult = await first.json() as { eventId: string; occurredAt: string; correlationId: string; replayed: boolean }
    expect(firstResult).toMatchObject({ eventId: body.eventId, correlationId: 'corr_admin_grant', replayed: false })
    expect(fake.rows.get(body.eventId)).toMatchObject({
      actor: { actorId: 'platform_admin_1', actorType: 'admin', layer: 'L7' },
      action: 'membership.entitlement.admin_complimentary.requested',
      targetType: 'EntitlementGrant',
      targetId: body.grantId,
      reason: body.reason,
      after: {
        beneficiaryId: body.beneficiaryId,
        creatorId: body.creatorId,
        sourceId: body.sourceId,
        entitlementKey: body.entitlementKey,
        resourceScopeType: 'CREATOR',
        resourceScopeId: body.creatorId,
        expiresAt: body.expiresAt,
        reason: body.reason,
        idempotencyKey: body.idempotencyKey,
      },
    })
    const replay = await worker.fetch(makeRequest(body, 'req_admin_grant_replay'), env as never)
    expect(replay.status).toBe(200)
    await expect(replay.json()).resolves.toMatchObject({
      eventId: body.eventId,
      occurredAt: firstResult.occurredAt,
      correlationId: firstResult.correlationId,
      replayed: true,
    })
    expect(fake.append).toHaveBeenCalledOnce()

    const conflict = await worker.fetch(makeRequest({ ...body, reason: 'different reason' }, 'req_admin_grant_conflict'), env as never)
    expect(conflict.status).toBe(409)
    expect(fake.append).toHaveBeenCalledOnce()
  })

  it('accepts a buyer-scoped coupon reservation audit over authenticated W07 transport', async () => {
    const fake = createStore()
    getAuditEventStore.mockReturnValue(fake.store)
    const couponId = 'cpc_' + 'a'.repeat(32)
    const reservationId = 'cpr_' + 'b'.repeat(32)
    const body = {
      eventId: 'evt_coupon_reserved_' + reservationId,
      targetType: 'CouponReservation',
      targetId: reservationId,
      couponId,
      couponVersion: 3,
      operation: 'RESERVED',
      issuerType: 'CREATOR',
      productType: 'MEMBERSHIP_PLAN',
      scopeRef: 'plan_' + 'c'.repeat(64),
      currency: 'USD',
      discountMethod: 'PERCENT_BPS',
      discountValue: 1500,
      subtotalMinor: 2000,
      discountMinor: 300,
      marketCode: 'US-CA',
      orderId: null,
      occurredAt: '2026-12-06T00:00:00.000Z',
    }
    const makeRequest = (requestId: string) => new Request(
      'https://w06.internal/internal/audit-events/coupon-operation',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'X-LuckRead-Caller': 'W07',
          'X-LuckRead-Transport-Version': '1.0',
          'X-LuckRead-Principal-User-Id': 'buyer_001',
          'X-LuckRead-Principal-Layer': 'L2',
          'X-LuckRead-Correlation-Id': 'corr_coupon_reserved',
          'X-LuckRead-Request-Id': requestId,
        },
        body: JSON.stringify(body),
      },
    )
    const first = await worker.fetch(makeRequest('req_coupon_reserved_first'), env as never)
    expect(first.status).toBe(201)
    await expect(first.json()).resolves.toMatchObject({ eventId: body.eventId, replayed: false })
    expect(fake.rows.get(body.eventId)).toMatchObject({
      actor: { actorId: 'buyer_001', actorType: 'user', layer: 'L2' },
      action: 'coupon.reservation.reserve_requested',
      targetType: 'CouponReservation',
      targetId: reservationId,
      after: { couponId, couponVersion: 3, operation: 'RESERVED', subtotalMinor: 2000, discountMinor: 300 },
    })
    const replay = await worker.fetch(makeRequest('req_coupon_reserved_replay'), env as never)
    expect(replay.status).toBe(200)
    await expect(replay.json()).resolves.toMatchObject({ eventId: body.eventId, replayed: true })
    expect(fake.append).toHaveBeenCalledOnce()
  })

  it('records W07 coupon no-restore evidence with a system actor', async () => {
    const fake = createStore()
    getAuditEventStore.mockReturnValue(fake.store)
    const couponId = 'cpc_' + 'd'.repeat(32)
    const reservationId = 'cpr_' + 'e'.repeat(32)
    const body = {
      eventId: 'evt_coupon_refund_no_restore_' + reservationId,
      targetType: 'CouponReservation',
      targetId: reservationId,
      couponId,
      couponVersion: 1,
      operation: 'REFUND_NO_RESTORE',
      issuerType: 'CREATOR',
      productType: 'MEMBERSHIP_PLAN',
      scopeRef: 'plan_' + 'f'.repeat(64),
      currency: 'USD',
      discountMethod: 'FIXED_AMOUNT',
      discountValue: 200,
      subtotalMinor: 2000,
      discountMinor: 200,
      marketCode: 'US-CA',
      orderId: 'ord_coupon_refund_001',
      occurredAt: '2026-12-06T00:00:00.000Z',
    }
    const response = await worker.fetch(new Request(
      'https://w06.internal/internal/audit-events/coupon-operation',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'X-LuckRead-Caller': 'W07',
          'X-LuckRead-Transport-Version': '1.0',
          'X-LuckRead-Principal-User-Id': 'W07_SYSTEM',
          'X-LuckRead-Principal-Layer': 'L7',
          'X-LuckRead-Correlation-Id': 'corr_coupon_refund_system',
          'X-LuckRead-Request-Id': 'req_coupon_refund_system',
        },
        body: JSON.stringify(body),
      },
    ), env as never)
    expect(response.status).toBe(201)
    expect(fake.rows.get(body.eventId)).toMatchObject({
      actor: { actorId: 'W07_SYSTEM', actorType: 'system', layer: 'L7' },
      action: 'coupon.reservation.refund_no_restore',
      targetType: 'CouponReservation',
      targetId: reservationId,
    })
  })

})


describe('W06 Group Workspace operation audit intent', () => {
  it('persists and confirms exact idempotent request intent through the canonical AuditEvent store', async () => {
    const fake = createStore()
    getAuditEventStore.mockReturnValue(fake.store)
    const body = {
      eventId: 'evt_group_workspace_operation_requested_' + 'a'.repeat(64),
      operation: 'WORKSPACE_CREATE',
      organizationId: null,
      invitationId: null,
      membershipId: null,
      targetMembershipId: null,
      inviteeSubjectId: null,
      invitationTokenDigest: null,
      expectedVersion: null,
      role: null,
      idempotencyKey: 'a'.repeat(64),
    }
    const createRequest = (requestId: string) => new Request(
      'https://w06.internal/internal/audit-events/group-workspace-operation-requested',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'X-LuckRead-Caller': 'W01',
          'X-LuckRead-Transport-Version': '1.0',
          'X-LuckRead-Principal-User-Id': 'workspace_owner_001',
          'X-LuckRead-Principal-Layer': 'L2',
          'X-LuckRead-Correlation-Id': 'group-workspace-audit',
          'X-LuckRead-Request-Id': requestId,
        },
        body: JSON.stringify(body),
      },
    )
    const first = await worker.fetch(createRequest('req_group_workspace_first'), env as never)
    expect(first.status).toBe(201)
    expect(fake.rows.get(body.eventId)).toMatchObject({
      actor: { actorId: 'workspace_owner_001', actorType: 'user', layer: 'L2' },
      action: 'organization.group_workspace.create_requested',
      targetType: 'GroupWorkspaceOperationRequest',
      targetId: body.eventId,
      after: { operation: 'WORKSPACE_CREATE', idempotencyKey: 'a'.repeat(64), invitationTokenDigest: null, membershipId: null, expectedVersion: null },
    })
    const replay = await worker.fetch(createRequest('req_group_workspace_retry'), env as never)
    expect(replay.status).toBe(200)
    expect(fake.append).toHaveBeenCalledOnce()
  })

  it('persists a version-bound Group Workspace member-role change intent', async () => {
    const fake = createStore()
    getAuditEventStore.mockReturnValue(fake.store)
    const body = {
      eventId: 'evt_group_workspace_operation_requested_' + 'b'.repeat(64),
      operation: 'MEMBER_ROLE_CHANGE',
      organizationId: 'org_team_001',
      invitationId: null,
      membershipId: 'mem_member_001',
      targetMembershipId: null,
      inviteeSubjectId: null,
      invitationTokenDigest: null,
      expectedVersion: 4,
      role: 'admin',
      idempotencyKey: 'c'.repeat(64),
    }
    const response = await worker.fetch(new Request('https://w06.internal/internal/audit-events/group-workspace-operation-requested', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-LuckRead-Caller': 'W01',
        'X-LuckRead-Transport-Version': '1.0',
        'X-LuckRead-Principal-User-Id': 'workspace_owner_001',
        'X-LuckRead-Principal-Layer': 'L2',
        'X-LuckRead-Correlation-Id': 'group-workspace-member-audit',
        'X-LuckRead-Request-Id': 'req_group_workspace_member_role_change',
      },
      body: JSON.stringify(body),
    }), env as never)
    expect(response.status).toBe(201)
    expect(fake.rows.get(body.eventId)).toMatchObject({
      action: 'organization.member.role_change_requested',
      targetType: 'GroupWorkspaceOperationRequest',
      after: {
        operation: 'MEMBER_ROLE_CHANGE',
        organizationId: 'org_team_001',
        membershipId: 'mem_member_001',
        expectedVersion: 4,
        role: 'admin',
      },
    })
  })

  it('persists a version-bound Group Workspace paid seat assignment intent', async () => {
    const fake = createStore()
    getAuditEventStore.mockReturnValue(fake.store)
    const body = {
      eventId: 'evt_group_workspace_operation_requested_' + 'd'.repeat(64),
      operation: 'MEMBER_SEAT_ASSIGN',
      organizationId: 'org_team_001',
      invitationId: null,
      membershipId: 'mem_member_001',
      targetMembershipId: null,
      inviteeSubjectId: null,
      invitationTokenDigest: null,
      expectedVersion: 3,
      role: null,
      idempotencyKey: 'e'.repeat(64),
    }
    const response = await worker.fetch(new Request('https://w06.internal/internal/audit-events/group-workspace-operation-requested', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-LuckRead-Caller': 'W01',
        'X-LuckRead-Transport-Version': '1.0',
        'X-LuckRead-Principal-User-Id': 'workspace_owner_001',
        'X-LuckRead-Principal-Layer': 'L2',
        'X-LuckRead-Correlation-Id': 'group-workspace-seat-audit',
        'X-LuckRead-Request-Id': 'req_group_workspace_seat_assign',
      },
      body: JSON.stringify(body),
    }), env as never)
    expect(response.status).toBe(201)
    expect(fake.rows.get(body.eventId)).toMatchObject({
      action: 'organization.member.seat_assign_requested',
      targetType: 'GroupWorkspaceOperationRequest',
      after: { operation: 'MEMBER_SEAT_ASSIGN', organizationId: 'org_team_001',
        membershipId: 'mem_member_001', expectedVersion: 3, role: null },
    })
  })


  it('persists a version-bound Group Workspace seat transfer intent with both memberships', async () => {
    const fake = createStore()
    getAuditEventStore.mockReturnValue(fake.store)
    const body = {
      eventId: 'evt_group_workspace_operation_requested_' + 'f'.repeat(64),
      operation: 'MEMBER_SEAT_TRANSFER',
      organizationId: 'org_team_001',
      invitationId: null,
      membershipId: 'mem_source_001',
      targetMembershipId: 'mem_target_001',
      inviteeSubjectId: null,
      invitationTokenDigest: null,
      expectedVersion: 3,
      role: null,
      idempotencyKey: 'a'.repeat(64),
    }
    const response = await worker.fetch(new Request('https://w06.internal/internal/audit-events/group-workspace-operation-requested', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-LuckRead-Caller': 'W01',
        'X-LuckRead-Transport-Version': '1.0',
        'X-LuckRead-Principal-User-Id': 'workspace_owner_001',
        'X-LuckRead-Principal-Layer': 'L2',
        'X-LuckRead-Correlation-Id': 'group-workspace-seat-transfer-audit',
        'X-LuckRead-Request-Id': 'req_group_workspace_seat_transfer',
      },
      body: JSON.stringify(body),
    }), env as never)
    expect(response.status).toBe(201)
    expect(fake.rows.get(body.eventId)).toMatchObject({
      action: 'organization.member.seat_transfer_requested',
      targetType: 'GroupWorkspaceOperationRequest',
      after: {
        operation: 'MEMBER_SEAT_TRANSFER',
        organizationId: 'org_team_001',
        membershipId: 'mem_source_001',
        targetMembershipId: 'mem_target_001',
        expectedVersion: 3,
      },
    })
  })

  it('rejects caller-forged event and operation fields before persistence', async () => {
    const fake = createStore()
    getAuditEventStore.mockReturnValue(fake.store)
    const requestValue = new Request('https://w06.internal/internal/audit-events/group-workspace-operation-requested', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-LuckRead-Caller': 'W01',
        'X-LuckRead-Transport-Version': '1.0',
        'X-LuckRead-Principal-User-Id': 'workspace_owner_001',
        'X-LuckRead-Principal-Layer': 'L2',
        'X-LuckRead-Correlation-Id': 'group-workspace-invalid-audit',
        'X-LuckRead-Request-Id': 'req_group_workspace_invalid_audit',
      },
      body: JSON.stringify({ eventId: 'bad', operation: 'PAYMENT', arbitrary: true }),
    })
    const response = await worker.fetch(requestValue, env as never)
    expect(response.status).toBe(400)
    expect(fake.append).not.toHaveBeenCalled()
  })
})
