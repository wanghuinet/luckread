import { SubscriptionRuntimeError, validatePrincipal, validateIdempotencyKey } from './subscription-runtime.js';
import type { W07WebhookPostgresClient, W07WebhookPostgresPool } from './payment-webhook-database-postgres.js';

export type FoundingReservationState = 'HELD' | 'COMMITTED' | 'RELEASED' | 'EXPIRED';
export type FoundingReservation = Readonly<{
  reservationId: string;
  planId: string;
  planVersion: number;
  subscriberId: string;
  orderReference: string | null;
  state: FoundingReservationState;
  expiresAt: string;
  replayed: boolean;
}>;

type ReservationRow = Record<string, unknown> & {
  reservation_id: string;
  plan_id: string;
  plan_version: number;
  subscriber_id: string;
  order_reference: string | null;
  state: FoundingReservationState;
  expires_at: string;
};

const MAX_RESERVATION_TTL_MS = 15 * 60 * 1000;
const toPublic = (row: ReservationRow, replayed = false): FoundingReservation => ({
  reservationId: row.reservation_id,
  planId: row.plan_id,
  planVersion: row.plan_version,
  subscriberId: row.subscriber_id,
  orderReference: row.order_reference,
  state: row.state,
  expiresAt: new Date(row.expires_at).toISOString(),
  replayed,
});

const withTransaction = async <T>(
  db: W07WebhookPostgresPool,
  work: (client: W07WebhookPostgresClient) => Promise<T>,
): Promise<T> => {
  const client = await db.connect();
  let began = false;
  try {
    await client.query('BEGIN');
    began = true;
    const result = await work(client);
    await client.query('COMMIT');
    began = false;
    return result;
  } catch (error) {
    if (began) await client.query('ROLLBACK').catch(() => undefined);
    if (error instanceof SubscriptionRuntimeError) throw error;
    throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503);
  } finally {
    client.release();
  }
};

const requirePlanId = (value: string): string => {
  const normalized = value.trim();
  if (!normalized || normalized.length > 256) throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400);
  return normalized;
};

const requireReservation = async (
  client: W07WebhookPostgresClient,
  reservationId: string,
): Promise<ReservationRow> => {
  const result = await client.query<ReservationRow>(
    'SELECT reservation_id, plan_id, plan_version, subscriber_id, order_reference, state, ' +
    "to_char(expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS expires_at " +
    'FROM membership_founding_reservations WHERE reservation_id = $1 FOR UPDATE',
    [reservationId],
  );
  const row = result.rows[0];
  if (!row) throw new SubscriptionRuntimeError('RESOURCE_NOT_FOUND', 404);
  return row;
};

/**
 * Holds the membership reservation row lock while a finance-side payment attempt
 * is durably created. Reconciliation takes the same lock before its final finance
 * read, so either the attempt exists before release is considered or release wins
 * and checkout is rejected. The databases remain separate; this is a short saga
 * serialization window, not a distributed transaction.
 */
export async function withActiveFoundingReservationLock<T>(
  db: W07WebhookPostgresPool,
  reservationId: string,
  orderReference: string,
  work: (reservationExpired: boolean) => Promise<T>,
  now = new Date(),
  allowExpiredReplay?: (value: T) => boolean,
): Promise<T> {
  const outcome = await withTransaction(db, async (client) => {
    const row = await requireReservation(client, reservationId);
    const expiresAt = Date.parse(row.expires_at);
    const reservationExpired = Number.isFinite(expiresAt) && expiresAt <= now.getTime();
    if (row.state !== 'HELD' || row.order_reference !== orderReference ||
        !Number.isFinite(now.getTime()) || !Number.isFinite(expiresAt) ||
        (reservationExpired && !allowExpiredReplay)) {
      throw new SubscriptionRuntimeError('INVALID_STATE', 409);
    }
    try {
      const value = await work(reservationExpired);
      if (reservationExpired && !allowExpiredReplay?.(value)) {
        throw new SubscriptionRuntimeError('INVALID_STATE', 409);
      }
      return { ok: true as const, value };
    } catch (error) {
      // No membership mutation was made. Commit only to release the row lock,
      // then propagate the finance error unchanged to its owning HTTP boundary.
      return { ok: false as const, error };
    }
  });
  if (!outcome.ok) throw outcome.error;
  return outcome.value;
}

/**
 * Holds one founding seat. Locking the parent plan row serializes all attempts
 * for that offer; the count is read from authoritative reservation rows, never
 * from cache or analytics. Capacity is checked across every plan version.
 */
export async function reserveFoundingOfferCapacity(
  db: W07WebhookPostgresPool,
  input: Readonly<{
    planId: string;
    planVersion: number;
    subscriberId: string;
    idempotencyKey: string;
    now?: Date;
    ttlMs?: number;
  }>,
): Promise<FoundingReservation> {
  const planId = requirePlanId(input.planId);
  const subscriberId = validatePrincipal(input.subscriberId);
  const idempotencyKey = validateIdempotencyKey(input.idempotencyKey);
  const now = input.now ?? new Date();
  const ttlMs = input.ttlMs ?? MAX_RESERVATION_TTL_MS;
  if (!Number.isSafeInteger(input.planVersion) || input.planVersion < 1 ||
      !(now instanceof Date) || !Number.isFinite(now.getTime()) ||
      !Number.isSafeInteger(ttlMs) || ttlMs < 30_000 || ttlMs > MAX_RESERVATION_TTL_MS) {
    throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400);
  }
  const expiresAt = new Date(now.getTime() + ttlMs).toISOString();

  return withTransaction(db, async (client) => {
    // Serialize the subscriber/idempotency identity across plans before any
    // seat mutation, so a key cannot race into two distinct plan reservations.
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
      [subscriberId + ':' + idempotencyKey],
    );
    const planLock = await client.query<{ plan_id: string }>(
      'SELECT plan_id FROM membership_plans WHERE plan_id = $1 FOR UPDATE',
      [planId],
    );
    if (!planLock.rows[0]) throw new SubscriptionRuntimeError('RESOURCE_NOT_FOUND', 404);

    const existing = await client.query<ReservationRow>(
      'SELECT reservation_id, plan_id, plan_version, subscriber_id, order_reference, state, ' +
      "to_char(expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS expires_at " +
      'FROM membership_founding_reservations WHERE subscriber_id = $1 AND idempotency_key = $2 FOR UPDATE',
      [subscriberId, idempotencyKey],
    );
    if (existing.rows[0]) {
      const row = existing.rows[0];
      if (row.plan_id !== planId || row.plan_version !== input.planVersion) {
        throw new SubscriptionRuntimeError('IDEMPOTENCY_KEY_REUSE_CONFLICT', 409);
      }
      // An expired or terminal reservation may only be observed through the
      // original order-idempotency replay path. A fresh order attempt must not
      // attach a new finance order to a stale founding seat.
      if (row.state !== 'HELD' || !Number.isFinite(Date.parse(row.expires_at)) ||
          Date.parse(row.expires_at) <= now.getTime()) {
        throw new SubscriptionRuntimeError('INVALID_STATE', 409);
      }
      return toPublic(row, true);
    }

    const offer = await client.query<Record<string, unknown> & {
      current_version: number; offer_kind: string; founding_capacity: number | null;
      min_capacity: number | null; max_capacity: number | null;
    }>(
      'SELECT p.current_version, v.offer_kind, v.founding_capacity, ' +
      '(SELECT MIN(founding_capacity) FROM membership_plan_versions WHERE plan_id = p.plan_id AND offer_kind = \'FOUNDING\') AS min_capacity, ' +
      '(SELECT MAX(founding_capacity) FROM membership_plan_versions WHERE plan_id = p.plan_id AND offer_kind = \'FOUNDING\') AS max_capacity ' +
      'FROM membership_plans p INNER JOIN membership_plan_versions v ' +
      'ON v.plan_id = p.plan_id AND v.plan_version = $2 WHERE p.plan_id = $1 FOR UPDATE OF p',
      [planId, input.planVersion],
    );
    const offerRow = offer.rows[0];
    if (!offerRow || offerRow.current_version !== input.planVersion || offerRow.offer_kind !== 'FOUNDING' ||
        !Number.isSafeInteger(offerRow.founding_capacity) || (offerRow.founding_capacity as number) < 1 ||
        offerRow.min_capacity !== offerRow.max_capacity) {
      throw new SubscriptionRuntimeError('INVALID_STATE', 409);
    }

    // Expiry alone does not release a seat: a provider success may be confirmed
    // before expiry but its signed webhook can arrive later. A separate reconciler
    // releases only holds proven unpaid by the finance authority.
    const usage = await client.query<{ occupied: number }>(
      "SELECT COUNT(*)::integer AS occupied FROM membership_founding_reservations " +
      "WHERE plan_id = $1 AND state IN ('HELD', 'COMMITTED')",
      [planId],
    );
    if ((usage.rows[0]?.occupied ?? 0) >= (offerRow.founding_capacity as number)) {
      throw new SubscriptionRuntimeError('FOUNDING_CAPACITY_EXHAUSTED', 409);
    }

    const reservationId = 'fres_' + crypto.randomUUID().replaceAll('-', '');
    const inserted = await client.query<ReservationRow>(
      'INSERT INTO membership_founding_reservations ' +
      '(reservation_id, plan_id, plan_version, subscriber_id, idempotency_key, state, expires_at, created_at, updated_at) ' +
      "VALUES ($1, $2, $3, $4, $5, 'HELD', $6, $7, $7) " +
      'RETURNING reservation_id, plan_id, plan_version, subscriber_id, order_reference, state, ' +
      "to_char(expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS expires_at",
      [reservationId, planId, input.planVersion, subscriberId, idempotencyKey, expiresAt, now.toISOString()],
    );
    const row = inserted.rows[0];
    if (!row) throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503);
    return toPublic(row);
  });
}

/** Find the founding reservation identity embedded in a customer-owned finance order. */
export async function getFoundingReservationIdForOrder(
  financeDb: W07WebhookPostgresPool,
  customerIdInput: string,
  orderReference: string,
): Promise<string | null> {
  const customerId = validatePrincipal(customerIdInput);
  const orderId = requirePlanId(orderReference);
  const result = await financeDb.query<{ offer_kind: string | null; reservation_id: string | null }>(
    "SELECT ol.item_snapshot_json::jsonb ->> 'offerKind' AS offer_kind, " +
    "ol.item_snapshot_json::jsonb ->> 'foundingReservationId' AS reservation_id " +
    "FROM orders o INNER JOIN order_lines ol ON ol.order_id = o.order_id " +
    "AND ol.item_type = 'MEMBERSHIP_PLAN' WHERE o.order_id = $1 AND o.customer_id = $2 LIMIT 1",
    [orderId, customerId],
  );
  const row = result.rows[0];
  if (!row) return null;
  if (row.offer_kind !== null && row.offer_kind !== 'STANDARD' && row.offer_kind !== 'FOUNDING') {
    throw new SubscriptionRuntimeError('INTEGRITY_VIOLATION', 500);
  }
  if (row.offer_kind === 'FOUNDING') {
    if (typeof row.reservation_id !== 'string' || !/^fres_[a-f0-9]{32}$/.test(row.reservation_id)) {
      throw new SubscriptionRuntimeError('INVALID_STATE', 409);
    }
    return row.reservation_id;
  }
  if (row.reservation_id !== null) throw new SubscriptionRuntimeError('INTEGRITY_VIOLATION', 500);
  return null;
}

/** Payment intent is denied after the founding hold expires or is released. */
export async function isFoundingReservationActiveForOrder(
  membershipDb: W07WebhookPostgresPool,
  financeDb: W07WebhookPostgresPool,
  reservationId: string,
  orderReference: string,
  now = new Date(),
): Promise<boolean> {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400);
  }
  const reservation = await membershipDb.query<{ reservation_id: string; expires_at: string }>(
    "SELECT reservation_id, expires_at::text AS expires_at FROM membership_founding_reservations " +
    "WHERE reservation_id = $1 AND order_reference = $2 AND state = 'HELD' LIMIT 1",
    [requirePlanId(reservationId), requirePlanId(orderReference)],
  );
  const row = reservation.rows[0];
  if (!row) return false;
  if (Date.parse(row.expires_at) > now.getTime()) return true;
  // A previously created nonterminal payment attempt may be retried after the
  // reservation TTL; no new payment attempt is allowed after expiry.
  const payments = await financeDb.query<{ status: string }>(
    "SELECT status FROM payments WHERE order_id = $1 AND provider = 'hyperswitch' ORDER BY created_at DESC LIMIT 10",
    [orderReference],
  );
  return payments.rows.some((payment) =>
    !['succeeded', 'failed', 'cancelled', 'cancelled_post_capture', 'expired'].includes(payment.status),
  );
}

/** Resolve a pending reservation during order-create retries without consuming another seat. */
export async function getFoundingReservationByIdempotency(
  db: W07WebhookPostgresPool,
  subscriberIdInput: string,
  idempotencyKeyInput: string,
): Promise<FoundingReservation | null> {
  const subscriberId = validatePrincipal(subscriberIdInput);
  const idempotencyKey = validateIdempotencyKey(idempotencyKeyInput);
  const result = await db.query<ReservationRow>(
    'SELECT reservation_id, plan_id, plan_version, subscriber_id, order_reference, state, ' +
    "to_char(expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS expires_at " +
    'FROM membership_founding_reservations WHERE subscriber_id = $1 AND idempotency_key = $2 LIMIT 1',
    [subscriberId, idempotencyKey],
  );
  const row = result.rows[0];
  return row ? toPublic(row, true) : null;
}

/** Attach the D1-04 order reference after order creation; no cross-DB FK/transaction. */
export async function attachFoundingReservationOrder(
  db: W07WebhookPostgresPool,
  reservationId: string,
  orderReference: string,
  now = new Date(),
): Promise<FoundingReservation> {
  const orderId = requirePlanId(orderReference);
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400);
  }
  return withTransaction(db, async (client) => {
    const row = await requireReservation(client, reservationId);
    if (row.state !== 'HELD' || !Number.isFinite(Date.parse(row.expires_at)) ||
        Date.parse(row.expires_at) <= now.getTime()) {
      throw new SubscriptionRuntimeError('INVALID_STATE', 409);
    }
    if (row.order_reference && row.order_reference !== orderId) {
      throw new SubscriptionRuntimeError('IDEMPOTENCY_KEY_REUSE_CONFLICT', 409);
    }
    const updated = await client.query<ReservationRow>(
      'UPDATE membership_founding_reservations SET order_reference = $2, updated_at = NOW() ' +
      'WHERE reservation_id = $1 AND state = \'HELD\' AND expires_at > $3 ' +
      'AND (order_reference IS NULL OR order_reference = $2) ' +
      'RETURNING reservation_id, plan_id, plan_version, subscriber_id, order_reference, state, ' +
      "to_char(expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\\\"T\\\"HH24:MI:SS.MS\\\"Z\\\"') AS expires_at",
      [reservationId, orderId, now.toISOString()],
    );
    const next = updated.rows[0];
    if (!next) throw new SubscriptionRuntimeError('INVALID_STATE', 409);
    return toPublic(next);
  });
}

/** Called only after W07 has verified the provider payment event/signature. */
export async function commitFoundingReservationAfterVerifiedPayment(
  db: W07WebhookPostgresPool,
  reservationId: string,
  verifiedPaymentEventId: string,
  now = new Date(),
  verifiedPaidAt = now,
): Promise<FoundingReservation> {
  const eventId = requirePlanId(verifiedPaymentEventId);
  if (!(now instanceof Date) || !Number.isFinite(now.getTime()) ||
      !(verifiedPaidAt instanceof Date) || !Number.isFinite(verifiedPaidAt.getTime())) {
    throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400);
  }
  return withTransaction(db, async (client) => {
    const row = await requireReservation(client, reservationId);
    if (row.state === 'COMMITTED') {
      const priorEvent = await client.query<{ provider_event_reference: string }>(
        'SELECT provider_event_reference FROM membership_founding_reservation_payment_events WHERE reservation_id = $1',
        [reservationId],
      );
      if (priorEvent.rows[0]?.provider_event_reference !== eventId) {
        throw new SubscriptionRuntimeError('IDEMPOTENCY_KEY_REUSE_CONFLICT', 409);
      }
      return toPublic(row, true);
    }
    // Webhook delivery can be delayed. Seat eligibility is determined by the
    // finance-authoritative payment confirmation time, not webhook arrival time.
    if (row.state !== 'HELD' || !row.order_reference ||
        Date.parse(row.expires_at) <= verifiedPaidAt.getTime()) {
      throw new SubscriptionRuntimeError('INVALID_STATE', 409);
    }
    const updated = await client.query<ReservationRow>(
      "UPDATE membership_founding_reservations SET state = 'COMMITTED', committed_at = $2, updated_at = $2 " +
      "WHERE reservation_id = $1 AND state = 'HELD' AND expires_at > $3 " +
      'RETURNING reservation_id, plan_id, plan_version, subscriber_id, order_reference, state, ' +
      "to_char(expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS expires_at",
      [reservationId, now.toISOString(), verifiedPaidAt.toISOString()],
    );
    const next = updated.rows[0];
    if (!next) throw new SubscriptionRuntimeError('INVALID_STATE', 409);
    await client.query(
      'INSERT INTO membership_founding_reservation_payment_events (reservation_id, provider_event_reference, created_at) ' +
      'VALUES ($1, $2, $3) ON CONFLICT (reservation_id) DO NOTHING',
      [reservationId, eventId, now.toISOString()],
    );
    return toPublic(next);
  });
}

/** Bounded expiry reconciliation; never releases an order with a succeeded or nonterminal payment. */
export async function reconcileExpiredFoundingReservations(
  membershipDb: W07WebhookPostgresPool,
  financeDb: W07WebhookPostgresPool,
  now = new Date(),
  limit = 100,
): Promise<Readonly<{ scanned: number; released: number; retained: number }>> {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime()) ||
      !Number.isSafeInteger(limit) || limit < 1 || limit > 500) {
    throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400);
  }
  const candidates = await membershipDb.query<{ reservation_id: string; order_reference: string | null }>(
    "SELECT reservation_id, order_reference FROM membership_founding_reservations " +
    "WHERE state = 'HELD' AND expires_at <= $1::timestamptz - INTERVAL '5 minutes' ORDER BY expires_at, reservation_id LIMIT $2",
    [now.toISOString(), limit],
  );
  let released = 0;
  let retained = 0;
  for (const candidate of candidates.rows) {
    // Fast reads avoid opening a transaction for clearly non-releasable holds.
    // They are hints only: the authoritative finance decision is repeated after
    // the membership row lock is acquired.
    let orderReference = candidate.order_reference;
    if (!orderReference) {
      const recovered = await financeDb.query<{ order_id: string }>(
        "SELECT o.order_id FROM orders o INNER JOIN order_lines ol ON ol.order_id = o.order_id " +
        "AND ol.item_type = 'MEMBERSHIP_PLAN' " +
        "WHERE ol.item_snapshot_json::jsonb ->> 'foundingReservationId' = $1 LIMIT 1",
        [candidate.reservation_id],
      );
      orderReference = recovered.rows[0]?.order_id ?? null;
    }
    if (!orderReference) {
      retained += 1;
      continue;
    }
    const preliminary = await financeDb.query<{
      order_status: string; payment_count: number; all_terminal_unpaid: boolean | null;
    }>(
      "SELECT o.status AS order_status, COUNT(p.payment_id)::integer AS payment_count, " +
      "BOOL_AND(COALESCE(p.status IN ('failed', 'cancelled', 'expired'), false)) " +
      "FILTER (WHERE p.payment_id IS NOT NULL) AS all_terminal_unpaid " +
      "FROM orders o LEFT JOIN payments p ON p.order_id = o.order_id AND p.provider = 'hyperswitch' " +
      "WHERE o.order_id = $1 GROUP BY o.status",
      [orderReference],
    );
    const preliminaryOrder = preliminary.rows[0];
    const prelimTerminal = Boolean(preliminaryOrder && preliminaryOrder.payment_count > 0 && preliminaryOrder.all_terminal_unpaid === true);
    const prelimNoAttempt = Boolean(preliminaryOrder && preliminaryOrder.payment_count === 0 &&
      ['CREATED', 'PENDING_PAYMENT', 'CANCELLED', 'FAILED'].includes(preliminaryOrder.order_status));
    if (!prelimTerminal && !prelimNoAttempt) {
      retained += 1;
      continue;
    }

    const didRelease = await withTransaction(membershipDb, async (client) => {
      const locked = await requireReservation(client, candidate.reservation_id);
      if (locked.state !== 'HELD' || Date.parse(locked.expires_at) > now.getTime() - 5 * 60 * 1000) return false;
      let lockedOrderReference = locked.order_reference;
      if (!lockedOrderReference) {
        const recovered = await financeDb.query<{ order_id: string }>(
          "SELECT o.order_id FROM orders o INNER JOIN order_lines ol ON ol.order_id = o.order_id " +
          "AND ol.item_type = 'MEMBERSHIP_PLAN' " +
          "WHERE ol.item_snapshot_json::jsonb ->> 'foundingReservationId' = $1 LIMIT 1",
          [candidate.reservation_id],
        );
        lockedOrderReference = recovered.rows[0]?.order_id ?? null;
      }
      if (!lockedOrderReference || lockedOrderReference !== orderReference) return false;
      // Critical: re-read D1-04 only after taking the same D1-01 row lock held
      // during payment-attempt creation. This closes the stale-read release race.
      const finance = await financeDb.query<{
        order_status: string; payment_count: number; all_terminal_unpaid: boolean | null;
      }>(
        "SELECT o.status AS order_status, COUNT(p.payment_id)::integer AS payment_count, " +
        "BOOL_AND(COALESCE(p.status IN ('failed', 'cancelled', 'expired'), false)) " +
        "FILTER (WHERE p.payment_id IS NOT NULL) AS all_terminal_unpaid " +
        "FROM orders o LEFT JOIN payments p ON p.order_id = o.order_id AND p.provider = 'hyperswitch' " +
        "WHERE o.order_id = $1 GROUP BY o.status",
        [lockedOrderReference],
      );
      const order = finance.rows[0];
      const terminalUnpaid = Boolean(order && order.payment_count > 0 && order.all_terminal_unpaid === true);
      const noPaymentAttempt = Boolean(order && order.payment_count === 0 &&
        ['CREATED', 'PENDING_PAYMENT', 'CANCELLED', 'FAILED'].includes(order.order_status));
      if (!terminalUnpaid && !noPaymentAttempt) return false;
      const updated = await client.query<ReservationRow>(
        "UPDATE membership_founding_reservations SET state = 'EXPIRED', released_at = NOW(), updated_at = NOW(), release_reason = 'HOLD_EXPIRED' " +
        "WHERE reservation_id = $1 AND state = 'HELD' RETURNING reservation_id, plan_id, plan_version, subscriber_id, order_reference, state, expires_at::text AS expires_at",
        [candidate.reservation_id],
      );
      return Boolean(updated.rows[0]);
    });
    if (didRelease) released += 1;
    else retained += 1;
  }
  return { scanned: candidates.rows.length, released, retained };
}

/** Releases only unpaid HELD reservations. A committed seat is never implicitly restored. */
export async function releaseUnpaidFoundingReservation(
  db: W07WebhookPostgresPool,
  reservationId: string,
  reason: 'ORDER_CREATE_FAILED' | 'PAYMENT_FAILED' | 'HOLD_EXPIRED',
): Promise<FoundingReservation> {
  return withTransaction(db, async (client) => {
    const row = await requireReservation(client, reservationId);
    if (row.state === 'RELEASED' || row.state === 'EXPIRED') return toPublic(row, true);
    if (row.state === 'COMMITTED') throw new SubscriptionRuntimeError('INVALID_STATE', 409);
    const nextState = reason === 'HOLD_EXPIRED' ? 'EXPIRED' : 'RELEASED';
    const updated = await client.query<ReservationRow>(
      'UPDATE membership_founding_reservations SET state = $2, released_at = NOW(), updated_at = NOW(), release_reason = $3 ' +
      "WHERE reservation_id = $1 AND state = 'HELD' " +
      'RETURNING reservation_id, plan_id, plan_version, subscriber_id, order_reference, state, ' +
      "to_char(expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS expires_at",
      [reservationId, nextState, reason],
    );
    const next = updated.rows[0];
    if (!next) throw new SubscriptionRuntimeError('CONFLICT', 409);
    return toPublic(next);
  });
}


/** Release a founding hold after the finance authority records a terminal unpaid provider outcome. */
export async function releaseFoundingReservationForUnpaidPayment(
  membershipDb: W07WebhookPostgresPool,
  financeDb: W07WebhookPostgresPool,
  paymentId: string,
  merchantId: string,
): Promise<FoundingReservation | null> {
  if (!/^pay_[A-Za-z0-9]{26}$/.test(paymentId) || !merchantId || merchantId.length > 256) {
    throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400);
  }
  const paymentOrder = await financeDb.query<{ order_id: string }>(
    "SELECT p.order_id FROM payments p WHERE p.payment_id = $1 AND p.merchant_id = $2 " +
    "AND p.provider = 'hyperswitch' AND p.status IN ('failed', 'cancelled', 'expired') " +
    "AND NOT EXISTS (SELECT 1 FROM payments other WHERE other.order_id = p.order_id " +
    "AND other.provider = 'hyperswitch' AND (other.status IS NULL OR " +
    "other.status NOT IN ('failed', 'cancelled', 'expired'))) LIMIT 1",
    [paymentId, merchantId],
  );
  const orderId = paymentOrder.rows[0]?.order_id;
  if (!orderId) return null;
  const reservationLookup = await membershipDb.query<{ reservation_id: string }>(
    'SELECT reservation_id FROM membership_founding_reservations WHERE order_reference = $1 LIMIT 1',
    [orderId],
  );
  const reservationId = reservationLookup.rows[0]?.reservation_id;
  if (!reservationId) return null;

  return withTransaction(membershipDb, async (client) => {
    const row = await requireReservation(client, reservationId);
    if (row.order_reference !== orderId) throw new SubscriptionRuntimeError('INTEGRITY_VIOLATION', 500);
    if (row.state === 'RELEASED' || row.state === 'EXPIRED') return toPublic(row, true);
    if (row.state === 'COMMITTED') throw new SubscriptionRuntimeError('INVALID_STATE', 409);
    // Recheck terminal payment status while holding the reservation lock also
    // used by checkout attempt creation. This prevents a concurrent retry from
    // being created after a stale webhook read but before the seat is released.
    const terminalPayment = await financeDb.query<{ order_id: string }>(
      "SELECT p.order_id FROM payments p WHERE p.payment_id = $1 AND p.merchant_id = $2 " +
      "AND p.provider = 'hyperswitch' AND p.status IN ('failed', 'cancelled', 'expired') " +
      "AND NOT EXISTS (SELECT 1 FROM payments other WHERE other.order_id = p.order_id " +
      "AND other.provider = 'hyperswitch' AND (other.status IS NULL OR " +
      "other.status NOT IN ('failed', 'cancelled', 'expired'))) LIMIT 1",
      [paymentId, merchantId],
    );
    if (terminalPayment.rows[0]?.order_id !== orderId) return null;
    const updated = await client.query<ReservationRow>(
      "UPDATE membership_founding_reservations SET state = 'RELEASED', released_at = NOW(), updated_at = NOW(), release_reason = 'PAYMENT_FAILED' " +
      "WHERE reservation_id = $1 AND state = 'HELD' RETURNING reservation_id, plan_id, plan_version, subscriber_id, order_reference, state, expires_at::text AS expires_at",
      [reservationId],
    );
    const next = updated.rows[0];
    if (!next) throw new SubscriptionRuntimeError('CONFLICT', 409);
    return toPublic(next);
  });
}

/** Commit the reservation associated with an already verified and durably applied paid order. */
export async function commitFoundingReservationForPaidOrder(
  db: W07WebhookPostgresPool,
  orderReference: string,
  verifiedPaymentEventId: string,
  now = new Date(),
  verifiedPaidAt = now,
): Promise<FoundingReservation | null> {
  const orderId = requirePlanId(orderReference);
  const selected = await db.query<{ reservation_id: string }>(
    "SELECT reservation_id FROM membership_founding_reservations WHERE order_reference = $1 LIMIT 1",
    [orderId],
  );
  const reservationId = selected.rows[0]?.reservation_id;
  if (!reservationId) return null;
  return commitFoundingReservationAfterVerifiedPayment(db, reservationId, verifiedPaymentEventId, now, verifiedPaidAt);
}


/**
 * Resolve the paid order from the finance authority, then commit its membership-DB
 * reservation. The databases intentionally remain separate; the webhook retry is
 * the saga recovery mechanism if the second step is interrupted.
 */
export async function commitFoundingReservationForVerifiedPayment(
  membershipDb: W07WebhookPostgresPool,
  financeDb: W07WebhookPostgresPool,
  paymentId: string,
  merchantId: string,
  verifiedPaymentEventId: string,
  now = new Date(),
): Promise<FoundingReservation | null> {
  if (!/^pay_[A-Za-z0-9]{26}$/.test(paymentId) || !merchantId || merchantId.length > 256) {
    throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400);
  }
  const paidOrder = await financeDb.query<{
    order_id: string; customer_id: string; confirmed_at: string; order_currency: string;
    order_total_minor: string | number; payment_amount_minor: string | number; payment_currency: string;
    item_ref: string; item_version: string; quantity: string | number;
    unit_amount_minor: string | number; line_total_minor: string | number;
    offer_kind: string | null; reservation_id: string | null; snapshot_plan_id: string | null;
    snapshot_plan_version: string | null; snapshot_currency: string | null;
    price_mode: string | null; price_minor: string | null; selected_amount_minor: string | null;
    minimum_price_minor: string | null; maximum_price_minor: string | null;
    founding_capacity: string | null; order_line_count: string | number;
  }>(
    "SELECT p.order_id, p.customer_id, o.confirmed_at::text AS confirmed_at, " +
    "o.currency AS order_currency, o.total_minor::text AS order_total_minor, " +
    "p.amount_minor::text AS payment_amount_minor, p.currency AS payment_currency, " +
    "ol.item_ref, ol.item_version, ol.quantity::text AS quantity, " +
    "ol.unit_amount_minor::text AS unit_amount_minor, ol.line_total_minor::text AS line_total_minor, " +
    "ol.item_snapshot_json::jsonb ->> 'offerKind' AS offer_kind, " +
    "ol.item_snapshot_json::jsonb ->> 'foundingReservationId' AS reservation_id, " +
    "ol.item_snapshot_json::jsonb ->> 'planId' AS snapshot_plan_id, " +
    "ol.item_snapshot_json::jsonb ->> 'planVersion' AS snapshot_plan_version, " +
    "ol.item_snapshot_json::jsonb ->> 'currency' AS snapshot_currency, " +
    "ol.item_snapshot_json::jsonb ->> 'priceMode' AS price_mode, " +
    "ol.item_snapshot_json::jsonb ->> 'priceMinor' AS price_minor, " +
    "ol.item_snapshot_json::jsonb ->> 'selectedAmountMinor' AS selected_amount_minor, " +
    "ol.item_snapshot_json::jsonb ->> 'minimumPriceMinor' AS minimum_price_minor, " +
    "ol.item_snapshot_json::jsonb ->> 'maximumPriceMinor' AS maximum_price_minor, " +
    "ol.item_snapshot_json::jsonb ->> 'foundingCapacity' AS founding_capacity, " +
    "(SELECT COUNT(*) FROM order_lines all_lines WHERE all_lines.order_id = o.order_id)::text AS order_line_count " +
    "FROM payments p INNER JOIN orders o ON o.order_id = p.order_id " +
    "AND o.customer_id = p.customer_id LEFT JOIN order_lines ol ON ol.order_id = o.order_id " +
    "AND ol.item_type = 'MEMBERSHIP_PLAN' WHERE p.payment_id = $1 AND p.merchant_id = $2 " +
    "AND p.provider = 'hyperswitch' AND p.status = 'succeeded' AND o.status IN ('CONFIRMED', 'COMPLETED') " +
    "ORDER BY ol.order_line_id LIMIT 1",
    [paymentId, merchantId],
  );
  const order = paidOrder.rows[0];
  const asSafeMinor = (value: string | number): number => {
    const parsed = typeof value === 'number' ? value : Number(value);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : -1;
  };
  if (!order?.order_id || !order.confirmed_at || !Number.isFinite(Date.parse(order.confirmed_at)) ||
      !order.customer_id || !/^[A-Z]{3}$/.test(order.order_currency) ||
      order.payment_currency !== order.order_currency ||
      asSafeMinor(order.payment_amount_minor) < 1 ||
      asSafeMinor(order.payment_amount_minor) !== asSafeMinor(order.order_total_minor)) {
    throw new SubscriptionRuntimeError('INVALID_STATE', 409);
  }
  // Single-article purchases have no membership founding-seat reservation.
  // Keep the signed-payment gate and require a single immutable order line,
  // but do not reject a valid CONTENT line merely because the membership-only
  // LEFT JOIN has no matching plan line.
  if (order.item_ref === null) {
    if (asSafeMinor(order.order_line_count) !== 1) {
      throw new SubscriptionRuntimeError('INVALID_STATE', 409);
    }
    return null;
  }
  if (order.item_ref !== order.snapshot_plan_id || order.item_version !== order.snapshot_plan_version ||
      asSafeMinor(order.quantity) !== 1 || asSafeMinor(order.unit_amount_minor) < 1 ||
      asSafeMinor(order.unit_amount_minor) !== asSafeMinor(order.line_total_minor) ||
      asSafeMinor(order.order_line_count) !== 1 ||
      order.snapshot_currency !== order.order_currency) {
    throw new SubscriptionRuntimeError('INVALID_STATE', 409);
  }
  if (order.offer_kind !== null && order.offer_kind !== 'STANDARD' && order.offer_kind !== 'FOUNDING') {
    throw new SubscriptionRuntimeError('INTEGRITY_VIOLATION', 500);
  }
  if (order.offer_kind !== 'FOUNDING') {
    if (order.reservation_id !== null) throw new SubscriptionRuntimeError('INTEGRITY_VIOLATION', 500);
    return null;
  }
  if (typeof order.reservation_id !== 'string' || !/^fres_[a-f0-9]{32}$/.test(order.reservation_id) ||
      order.price_mode === null || !order.price_mode ||
      asSafeMinor(order.founding_capacity ?? '') < 1 ||
      (order.price_mode === 'FIXED'
        ? asSafeMinor(order.price_minor ?? '') < 1 || asSafeMinor(order.price_minor ?? '') !== asSafeMinor(order.unit_amount_minor)
        : order.price_mode === 'FLEXIBLE'
          ? order.price_minor !== null ||
            asSafeMinor(order.selected_amount_minor ?? '') !== asSafeMinor(order.unit_amount_minor) ||
            asSafeMinor(order.selected_amount_minor ?? '') < asSafeMinor(order.minimum_price_minor ?? '') ||
            asSafeMinor(order.selected_amount_minor ?? '') > asSafeMinor(order.maximum_price_minor ?? '')
          : true)) {
    throw new SubscriptionRuntimeError('INVALID_STATE', 409);
  }
  const linked = await membershipDb.query<{
    reservation_id: string; plan_id: string; plan_version: number; subscriber_id: string;
    order_reference: string | null; state: FoundingReservationState;
  }>(
    'SELECT reservation_id, plan_id, plan_version, subscriber_id, order_reference, state ' +
    'FROM membership_founding_reservations WHERE reservation_id = $1 AND order_reference = $2 LIMIT 1',
    [order.reservation_id, order.order_id],
  );
  const reservation = linked.rows[0];
  if (!reservation || reservation.plan_id !== order.item_ref ||
      reservation.plan_version !== Number(order.item_version) ||
      reservation.subscriber_id !== order.customer_id ||
      reservation.order_reference !== order.order_id ||
      (reservation.state !== 'HELD' && reservation.state !== 'COMMITTED')) {
    throw new SubscriptionRuntimeError('INVALID_STATE', 409);
  }
  return commitFoundingReservationAfterVerifiedPayment(
    membershipDb, order.reservation_id, verifiedPaymentEventId, now, new Date(order.confirmed_at),
  );
}
