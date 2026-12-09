import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { Pool } from 'pg'
import { createPaidGroupSeatPool } from '../../src/group-seat-pool-postgres.ts'
import {
  assignPaidGroupSeat,
  reclaimPaidGroupSeat,
  transferPaidGroupSeat,
} from '../../src/group-seat-assignment-postgres.ts'
import { reconcilePaidGroupSeatPoolFinancialTerminal } from '../../src/group-seat-pool-financial-reconciliation-postgres.ts'

const connectionString = process.env.W07_GROUP_SEAT_POSTGRES_DATABASE_URL
if (!connectionString) throw new Error('W07_GROUP_SEAT_POSTGRES_DATABASE_URL is required')
const target = new URL(connectionString)
if (!new Set(['127.0.0.1', 'localhost']).has(target.hostname) || target.port !== '5432' ||
    target.pathname !== '/luckread_group_seat') {
  throw new Error('Refusing W07 group-seat rehearsal outside disposable local luckread_group_seat PostgreSQL')
}

const schema = 'phase6_group_seat_' + randomUUID().replaceAll('-', '').slice(0, 12)
const admin = new Pool({ connectionString, max: 1 })
const pool = new Pool({ connectionString, options: '-c search_path=' + schema + ',public', max: 8 })
const marker = randomUUID().replaceAll('-', '').slice(0, 18)
const now = '2026-12-09T00:00:00.000Z'
const planId = 'plan_' + 'a'.repeat(64)
const creatorId = 'creator-phase6-' + marker
const workspaceId = 'org-phase6-' + marker
const purchaserId = 'buyer-phase6-' + marker
const orderId = 'order-phase6-' + marker
const orderLineId = 'line-phase6-' + marker
const paymentId = 'pay_' + marker.padEnd(26, 'p').slice(0, 26)
const poolId = 'gsp_phase6_' + marker
const assert = (condition: unknown, message: string) => { if (!condition) throw new Error(message) }

try {
  await admin.query('CREATE SCHEMA ' + schema)
  for (const migration of [
    '0001_w07_d1_01_membership_schema.sql',
    '0005_w07_d1_01_entitlement_grants.sql',
    '0012_w07_group_seat_pools.sql',
    '0013_w07_group_seat_transfer_event.sql',
  ]) {
    const sql = await readFile(resolve(process.cwd(), 'workers/W07-subscription-commerce/src/neon-postgres-migrations', migration), 'utf8')
    await pool.query(sql)
  }

  const purchase = await createPaidGroupSeatPool(pool, {
    poolId, orderId, orderLineId, groupWorkspaceId: workspaceId, purchaserUserId: purchaserId,
    creatorId, planId, planVersion: 2, billingInterval: 'MONTHLY', seatCount: 2,
    currency: 'USD', unitAmountMinor: 1200, paymentId,
    effectiveAt: '2026-12-01T00:00:00.000Z', expiresAt: '2027-01-01T00:00:00.000Z', now,
  })
  assert(purchase.created && purchase.seatCount === 2, 'paid purchase did not create exactly two slots')

  const assignment = (membershipId: string, beneficiaryUserId: string) => assignPaidGroupSeat(pool, {
    groupWorkspaceId: workspaceId, membershipId, beneficiaryUserId, actorUserId: purchaserId,
    idempotencyKey: 'assign:' + membershipId, correlationId: 'phase6:' + membershipId, now,
  })
  const attempts = await Promise.allSettled([
    assignment('membership-a-' + marker, 'beneficiary-a-' + marker),
    assignment('membership-b-' + marker, 'beneficiary-b-' + marker),
    assignment('membership-c-' + marker, 'beneficiary-c-' + marker),
  ])
  const assigned = attempts.filter((item): item is PromiseFulfilledResult<Awaited<ReturnType<typeof assignment>>> => item.status === 'fulfilled')
  const rejected = attempts.filter(item => item.status === 'rejected')
  assert(assigned.length === 2 && rejected.length === 1, 'concurrent allocation oversold or failed to fill the two-seat pool')
  assert((rejected[0] as PromiseRejectedResult).reason?.code === 'CONFLICT', 'excess seat allocation did not fail closed')
  const activeSlots = await pool.query(
    "SELECT seat_id,w08_membership_id,beneficiary_user_id,entitlement_grant_id FROM group_seat_slots WHERE pool_id=$1 AND state='ASSIGNED' ORDER BY seat_id",
    [poolId],
  )
  assert(activeSlots.rows.length === 2, 'pool does not contain exactly two assigned seats')
  assert(new Set(activeSlots.rows.map(row => row.w08_membership_id)).size === 2, 'one W08 membership received multiple seats')
  assert(new Set(activeSlots.rows.map(row => row.beneficiary_user_id)).size === 2, 'one beneficiary received multiple seats')
  assert(activeSlots.rows.every(row => row.entitlement_grant_id), 'an assigned seat has no entitlement grant')

  const firstMembership = String(activeSlots.rows[0].w08_membership_id)
  const secondMembership = String(activeSlots.rows[1].w08_membership_id)
  const firstBeneficiary = String(activeSlots.rows[0].beneficiary_user_id)
  const transferredMembership = 'membership-transfer-' + marker
  const transferredBeneficiary = 'beneficiary-transfer-' + marker
  const transfer = await transferPaidGroupSeat(pool, {
    groupWorkspaceId: workspaceId, fromMembershipId: firstMembership,
    toMembershipId: transferredMembership, toBeneficiaryUserId: transferredBeneficiary,
    actorUserId: purchaserId, idempotencyKey: 'transfer:' + marker,
    correlationId: 'phase6:transfer:' + marker, now,
  })
  assert(transfer.transferred && !transfer.replayed, 'paid seat transfer did not commit')
  const transferReplay = await transferPaidGroupSeat(pool, {
    groupWorkspaceId: workspaceId, fromMembershipId: firstMembership,
    toMembershipId: transferredMembership, toBeneficiaryUserId: transferredBeneficiary,
    actorUserId: purchaserId, idempotencyKey: 'transfer:' + marker,
    correlationId: 'phase6:transfer-replay:' + marker, now,
  })
  assert(transferReplay.transferred && transferReplay.replayed && transferReplay.toGrantId === transfer.toGrantId,
    'seat transfer replay did not return the original grant')

  const reclaim = await reclaimPaidGroupSeat(pool, {
    groupWorkspaceId: workspaceId, membershipId: secondMembership, actorUserId: purchaserId,
    idempotencyKey: 'reclaim:' + marker, correlationId: 'phase6:reclaim:' + marker, now,
  })
  assert(reclaim.reclaimed && !reclaim.replayed, 'member removal did not reclaim the assigned paid seat')
  const reclaimedReplay = await reclaimPaidGroupSeat(pool, {
    groupWorkspaceId: workspaceId, membershipId: secondMembership, actorUserId: purchaserId,
    idempotencyKey: 'reclaim:' + marker, correlationId: 'phase6:reclaim-replay:' + marker, now,
  })
  assert(!reclaimedReplay.reclaimed && reclaimedReplay.replayed, 'seat reclaim retry was not an idempotent no-op')

  const refundInput = {
    orderId, orderLineId, paymentId, groupWorkspaceId: workspaceId, purchaserUserId: purchaserId,
    creatorId, planId, planVersion: 2, billingInterval: 'MONTHLY' as const, seatCount: 2,
    currency: 'USD', unitAmountMinor: 1200, lineSubtotalMinor: 2400,
    terminal: 'REFUND' as const, financialEventId: 'ref_' + marker.padEnd(26, 'r').slice(0, 26), now,
  }
  const refund = await reconcilePaidGroupSeatPoolFinancialTerminal(pool, refundInput)
  assert(refund.outcome === 'APPLIED' && refund.seatCount === 2, 'verified refund did not close the full seat pool')
  const refundReplay = await reconcilePaidGroupSeatPoolFinancialTerminal(pool, refundInput)
  assert(refundReplay.outcome === 'ALREADY_APPLIED', 'refund replay was not idempotent')
  const finalState = await pool.query(
    "SELECT p.state AS pool_state,count(*) FILTER (WHERE s.state='REVOKED')::int AS revoked_slots,count(*) FILTER (WHERE s.state='ASSIGNED')::int AS assigned_slots FROM group_seat_pools p JOIN group_seat_slots s ON s.pool_id=p.pool_id WHERE p.pool_id=$1 GROUP BY p.state",
    [poolId],
  )
  const grantStates = await pool.query(
    "SELECT status,count(*)::int AS count FROM membership_entitlement_grants WHERE owner_id=$1 AND source_type='GROUP_SEAT' GROUP BY status",
    [creatorId],
  )
  const grantCounts = Object.fromEntries(grantStates.rows.map(row => [row.status, row.count]))
  assert(finalState.rows.length === 1 && finalState.rows[0].pool_state === 'REFUNDED' &&
    finalState.rows[0].revoked_slots === 2 && finalState.rows[0].assigned_slots === 0 &&
    grantCounts.REFUNDED === 1 && grantCounts.REVOKED === 2,
    'refund did not revoke every seat while preserving the prior reclaimed grant history')
  assert(firstBeneficiary !== transferredBeneficiary, 'transfer did not change the seat beneficiary')

  process.stdout.write(JSON.stringify({
    status: 'PASS',
    rehearsal: 'W07_GROUP_SEAT_POSTGRES_RUNTIME',
    postgres: 'disposable-local-postgresql',
    purchase: true,
    concurrentNoOversell: true,
    uniqueMembershipAndBeneficiaryAssignment: true,
    transferAndIdempotentReplay: true,
    reclaimAndIdempotentReplay: true,
    refundAndIdempotentReplay: true,
    exactGrantRevocation: true,
    productionMutationPerformed: false,
  }, null, 2) + '\\n')
} finally {
  await pool.end()
  await admin.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE').catch(() => undefined)
  await admin.end()
}
