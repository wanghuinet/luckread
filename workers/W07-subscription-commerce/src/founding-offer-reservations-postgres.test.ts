import { describe, expect, it } from 'vitest';
import type {
  W07WebhookPostgresClient,
  W07WebhookPostgresPool,
  W07WebhookPostgresQueryResult,
} from './payment-webhook-database-postgres.js';
import {
  attachFoundingReservationOrder,
  commitFoundingReservationAfterVerifiedPayment,
  commitFoundingReservationForVerifiedPayment,
  getFoundingReservationIdForOrder,
  releaseFoundingReservationForUnpaidPayment,
  reconcileExpiredFoundingReservations,
  reserveFoundingOfferCapacity,
  withActiveFoundingReservationLock,
} from './founding-offer-reservations-postgres.js';

type Row = Record<string, unknown>;
class FakeClient implements W07WebhookPostgresClient {
  readonly statements: Array<{ sql: string; values: unknown[] }> = [];
  constructor(private readonly answer: (sql: string, values: unknown[]) => Row[]) {}
  async query<T extends Row = Row>(sql: string, values: unknown[] = []): Promise<W07WebhookPostgresQueryResult<T>> {
    this.statements.push({ sql, values });
    const rows = this.answer(sql, values) as T[];
    return { rows, rowCount: rows.length };
  }
  release(): void {}
}
const poolFor = (client: FakeClient): W07WebhookPostgresPool => ({
  async query<T extends Row = Row>(): Promise<W07WebhookPostgresQueryResult<T>> {
    throw new Error('unexpected pool query; transaction client required');
  },
  async connect() { return client; },
});
const heldRow = {
  reservation_id: 'fres_0123456789abcdef0123456789abcdef',
  plan_id: 'plan_founder',
  plan_version: 1,
  subscriber_id: 'subscriber_1',
  order_reference: null,
  state: 'HELD',
  expires_at: '2026-11-29T12:15:00.000Z',
};
const paidHeldRow = { ...heldRow, order_reference: 'ord_paid' };

describe('founding offer capacity reservation', () => {
  it('serializes by parent plan before checking authoritative reservation usage', async () => {
    const client = new FakeClient((sql) => {
      if (sql.includes('SELECT plan_id FROM membership_plans')) return [{ plan_id: 'plan_founder' }];
      if (sql.includes('FROM membership_founding_reservations WHERE subscriber_id')) return [];
      if (sql.includes('SELECT p.current_version')) return [{
        current_version: 1, offer_kind: 'FOUNDING', founding_capacity: 1, min_capacity: 1, max_capacity: 1,
      }];
      if (sql.includes('COUNT(*)::integer AS occupied')) return [{ occupied: 0 }];
      if (sql.includes('INSERT INTO membership_founding_reservations')) return [heldRow];
      return [];
    });
    const result = await reserveFoundingOfferCapacity(poolFor(client), {
      planId: 'plan_founder', planVersion: 1, subscriberId: 'subscriber_1',
      idempotencyKey: 'reserve-1', now: new Date('2026-11-29T12:00:00.000Z'),
    });
    const lockIndex = client.statements.findIndex((entry) => entry.sql.includes('SELECT plan_id FROM membership_plans'));
    const countIndex = client.statements.findIndex((entry) => entry.sql.includes('COUNT(*)::integer AS occupied'));
    expect(lockIndex).toBeGreaterThanOrEqual(0);
    expect(countIndex).toBeGreaterThan(lockIndex);
    expect(result.state).toBe('HELD');
    expect(result.replayed).toBe(false);
    expect(client.statements.some((entry) => entry.sql === 'COMMIT')).toBe(true);
  });

  it('rejects a reservation when committed seats plus live holds reach capacity', async () => {
    const client = new FakeClient((sql) => {
      if (sql.includes('SELECT plan_id FROM membership_plans')) return [{ plan_id: 'plan_founder' }];
      if (sql.includes('WHERE subscriber_id = $1 AND idempotency_key = $2')) return [];
      if (sql.includes('SELECT p.current_version')) return [{
        current_version: 1, offer_kind: 'FOUNDING', founding_capacity: 1, min_capacity: 1, max_capacity: 1,
      }];
      if (sql.includes('COUNT(*)::integer AS occupied')) return [{ occupied: 1 }];
      return [];
    });
    await expect(reserveFoundingOfferCapacity(poolFor(client), {
      planId: 'plan_founder', planVersion: 1, subscriberId: 'subscriber_2',
      idempotencyKey: 'reserve-2', now: new Date('2026-11-29T12:00:00.000Z'),
    })).rejects.toMatchObject({ code: 'FOUNDING_CAPACITY_EXHAUSTED', status: 409 });
    expect(client.statements.some((entry) => entry.sql.includes('INSERT INTO membership_founding_reservations'))).toBe(false);
    expect(client.statements.some((entry) => entry.sql === 'ROLLBACK')).toBe(true);
  });

  it('replays the same idempotency identity without consuming another seat', async () => {
    const client = new FakeClient((sql) => {
      if (sql.includes('SELECT plan_id FROM membership_plans')) return [{ plan_id: 'plan_founder' }];
      if (sql.includes('WHERE subscriber_id = $1 AND idempotency_key = $2')) return [heldRow];
      return [];
    });
    const result = await reserveFoundingOfferCapacity(poolFor(client), {
      planId: 'plan_founder', planVersion: 1, subscriberId: 'subscriber_1',
      idempotencyKey: 'reserve-1', now: new Date('2026-11-29T12:00:00.000Z'),
    });
    expect(result.replayed).toBe(true);
    expect(client.statements.some((entry) => entry.sql.includes('COUNT(*)::integer AS occupied'))).toBe(false);
  });


  it('rejects stale or terminal reservation idempotency before a fresh order can be written', async () => {
    const staleRows = [
      { ...heldRow, expires_at: '2026-11-29T11:59:59.000Z' },
      { ...heldRow, state: 'RELEASED' as const },
      { ...heldRow, state: 'EXPIRED' as const },
      { ...heldRow, state: 'COMMITTED' as const },
    ];
    for (const staleRow of staleRows) {
      const client = new FakeClient((sql) => {
        if (sql.includes('SELECT plan_id FROM membership_plans')) return [{ plan_id: 'plan_founder' }];
        if (sql.includes('WHERE subscriber_id = $1 AND idempotency_key = $2')) return [staleRow];
        return [];
      });
      await expect(reserveFoundingOfferCapacity(poolFor(client), {
        planId: 'plan_founder', planVersion: 1, subscriberId: 'subscriber_1',
        idempotencyKey: 'reserve-1', now: new Date('2026-11-29T12:00:00.000Z'),
      })).rejects.toMatchObject({ code: 'INVALID_STATE', status: 409 });
      expect(client.statements.some((entry) => entry.sql.includes('INSERT INTO membership_founding_reservations'))).toBe(false);
      expect(client.statements.some((entry) => entry.sql.includes('COUNT(*)::integer AS occupied'))).toBe(false);
    }
  });

  it('commits a seat using finance payment time even when webhook delivery is delayed', async () => {
    const committed = { ...paidHeldRow, state: 'COMMITTED' };
    const client = new FakeClient((sql) => {
      if (sql.includes('FROM membership_founding_reservations WHERE reservation_id')) return [paidHeldRow];
      if (sql.includes("UPDATE membership_founding_reservations SET state = 'COMMITTED'")) return [committed];
      return [];
    });
    const result = await commitFoundingReservationAfterVerifiedPayment(
      poolFor(client),
      heldRow.reservation_id,
      'evt_payment_succeeded_1',
      new Date('2026-11-29T12:30:00.000Z'),
      new Date('2026-11-29T12:10:00.000Z'),
    );
    const update = client.statements.find((entry) => entry.sql.includes("UPDATE membership_founding_reservations SET state = 'COMMITTED'"));
    expect(result.state).toBe('COMMITTED');
    expect(update?.sql).toContain('expires_at > $3');
    expect(update?.values[1]).toBe('2026-11-29T12:30:00.000Z');
    expect(update?.values[2]).toBe('2026-11-29T12:10:00.000Z');
    expect(client.statements.some((entry) => entry.sql === 'COMMIT')).toBe(true);
  });

  it('commits only the reservation referenced by the finance-confirmed paid order snapshot', async () => {
    const committed = { ...paidHeldRow, state: 'COMMITTED' };
    const client = new FakeClient((sql) => {
      if (sql.includes('FROM membership_founding_reservations WHERE reservation_id')) return [paidHeldRow];
      if (sql.includes("UPDATE membership_founding_reservations SET state = 'COMMITTED'")) return [committed];
      return [];
    });
    const membershipDb = {
      async query<T extends Row = Row>(sql: string) {
        expect(sql).toContain('reservation_id = $1 AND order_reference = $2');
        return { rows: [{ reservation_id: heldRow.reservation_id, plan_id: 'plan_founder', plan_version: 1, subscriber_id: 'subscriber_1', order_reference: 'ord_paid', state: 'HELD' }] as T[], rowCount: 1 };
      },
      async connect() { return client; },
    } as unknown as W07WebhookPostgresPool;
    const financeDb = {
      async query<T extends Row = Row>(sql: string) {
        expect(sql).toContain("item_snapshot_json::jsonb ->> 'foundingReservationId'");
        return { rows: [{
          order_id: 'ord_paid', customer_id: 'subscriber_1',
          confirmed_at: '2026-11-29T12:10:00.000Z', order_currency: 'USD', order_total_minor: '500',
          payment_amount_minor: '500', payment_currency: 'USD', item_ref: 'plan_founder', item_version: '1',
          quantity: '1', unit_amount_minor: '500', line_total_minor: '500', order_line_count: '1',
          offer_kind: 'FOUNDING', reservation_id: heldRow.reservation_id,
          snapshot_plan_id: 'plan_founder', snapshot_plan_version: '1', snapshot_currency: 'USD',
          price_mode: 'FIXED', price_minor: '500', selected_amount_minor: null,
          minimum_price_minor: null, maximum_price_minor: null, founding_capacity: '10',
        }] as T[], rowCount: 1 };
      },
      async connect() { throw new Error('finance transaction is not required'); },
    } as unknown as W07WebhookPostgresPool;
    const result = await commitFoundingReservationForVerifiedPayment(
      membershipDb, financeDb, 'pay_' + 'f'.repeat(26), 'merchant_test', 'evt_payment_succeeded_3',
      new Date('2026-11-29T12:30:00.000Z'),
    );
    const update = client.statements.find((entry) => entry.sql.includes("UPDATE membership_founding_reservations SET state = 'COMMITTED'"));
    expect(result?.state).toBe('COMMITTED');
    expect(update?.values[2]).toBe('2026-11-29T12:10:00.000Z');
  });

  it('does not require a founding-seat reservation for a single-line paid article order', async () => {
    const financeDb = {
      async query<T extends Row = Row>(sql: string) {
        expect(sql).toContain('LEFT JOIN order_lines ol');
        expect(sql).toContain("AND ol.item_type = 'MEMBERSHIP_PLAN'");
        return { rows: [{
          order_id: 'ord_article_01', customer_id: 'buyer_1',
          confirmed_at: '2026-11-29T12:10:00.000Z', order_currency: 'USD',
          order_total_minor: '1200', payment_amount_minor: '1200', payment_currency: 'USD',
          item_ref: null, item_version: null, quantity: null, unit_amount_minor: null,
          line_total_minor: null, offer_kind: null, reservation_id: null,
          snapshot_plan_id: null, snapshot_plan_version: null, snapshot_currency: null,
          price_mode: null, price_minor: null, selected_amount_minor: null,
          minimum_price_minor: null, maximum_price_minor: null, founding_capacity: null,
          order_line_count: '1',
        }] as T[], rowCount: 1 };
      },
      async connect() { throw new Error('single-article path does not access reservation rows'); },
    } as unknown as W07WebhookPostgresPool;
    await expect(commitFoundingReservationForVerifiedPayment(
      {} as W07WebhookPostgresPool, financeDb, 'pay_' + 'f'.repeat(26),
      'merchant_test', 'evt_payment_succeeded_article',
      new Date('2026-11-29T12:30:00.000Z'),
    )).resolves.toBeNull();
  });

  it('rejects a payment confirmed after the reservation expired', async () => {
    const client = new FakeClient((sql) => {
      if (sql.includes('FROM membership_founding_reservations WHERE reservation_id')) return [heldRow];
      return [];
    });
    await expect(commitFoundingReservationAfterVerifiedPayment(
      poolFor(client),
      heldRow.reservation_id,
      'evt_payment_succeeded_2',
      new Date('2026-11-29T12:30:00.000Z'),
      new Date('2026-11-29T12:16:00.000Z'),
    )).rejects.toMatchObject({ code: 'INVALID_STATE', status: 409 });
    expect(client.statements.some((entry) => entry.sql.includes("UPDATE membership_founding_reservations SET state = 'COMMITTED'"))).toBe(false);
    expect(client.statements.some((entry) => entry.sql === 'ROLLBACK')).toBe(true);
  });

  it('fails closed when an immutable order snapshot contains an unknown offer kind', async () => {
    const financeDb = {
      async query<T extends Row = Row>() {
        return { rows: [{ offer_kind: 'FOUNDING_PLUS', reservation_id: null }] as T[], rowCount: 1 };
      },
      async connect() { throw new Error('read-only snapshot lookup'); },
    } as unknown as W07WebhookPostgresPool;
    await expect(getFoundingReservationIdForOrder(
      financeDb, 'subscriber_1', 'ord_snapshot_unknown',
    )).rejects.toMatchObject({ code: 'INTEGRITY_VIOLATION', status: 500 });
  });

  it('releases an expired unpaid order after finance confirms there is no payment attempt', async () => {
    const client = new FakeClient((sql) => {
      if (sql.includes('FROM membership_founding_reservations WHERE reservation_id')) return [{ ...heldRow, order_reference: 'ord_abandoned' }];
      if (sql.includes("UPDATE membership_founding_reservations SET state = 'EXPIRED'")) return [{ ...heldRow, state: 'EXPIRED' }];
      return [];
    });
    const membershipDb = {
      async query<T extends Row = Row>(sql: string) {
        expect(sql).toContain("expires_at <= $1::timestamptz - INTERVAL '5 minutes'");
        return { rows: [{ reservation_id: heldRow.reservation_id, order_reference: 'ord_abandoned' }] as T[], rowCount: 1 };
      },
      async connect() { return client; },
    } as unknown as W07WebhookPostgresPool;
    const financeDb = {
      async query<T extends Row = Row>() {
        return { rows: [{ order_status: 'CREATED', payment_count: 0, all_terminal_unpaid: null }] as T[], rowCount: 1 };
      },
      async connect() { throw new Error('finance transaction is not required'); },
    } as unknown as W07WebhookPostgresPool;
    const result = await reconcileExpiredFoundingReservations(
      membershipDb, financeDb, new Date('2026-11-29T12:30:00.000Z'),
    );
    expect(result).toEqual({ scanned: 1, released: 1, retained: 0 });
    expect(client.statements.some((entry) => entry.sql.includes("UPDATE membership_founding_reservations SET state = 'EXPIRED'"))).toBe(true);
  });



  it('recovers an order created before the reservation-to-order link was attached', async () => {
    const membershipDb = {
      async query<T extends Row = Row>() {
        return { rows: [{ reservation_id: heldRow.reservation_id, order_reference: null }] as T[], rowCount: 1 };
      },
      async connect() { throw new Error('no release transaction expected'); },
    } as unknown as W07WebhookPostgresPool;
    let financeQueries = 0;
    const financeDb = {
      async query<T extends Row = Row>(sql: string) {
        financeQueries += 1;
        if (sql.includes('item_snapshot_json')) {
          expect(sql).toContain("->> 'foundingReservationId'");
          return { rows: [{ order_id: 'ord_saga_recovered' }] as T[], rowCount: 1 };
        }
        return { rows: [{ order_status: 'CANCELLED', payment_count: 1, all_terminal_unpaid: false }] as T[], rowCount: 1 };
      },
      async connect() { throw new Error('finance transaction is not required'); },
    } as unknown as W07WebhookPostgresPool;
    const result = await reconcileExpiredFoundingReservations(
      membershipDb, financeDb, new Date('2026-11-29T12:30:00.000Z'),
    );
    expect(result).toEqual({ scanned: 1, released: 0, retained: 1 });
    expect(financeQueries).toBe(2);
  });

  it('retains an unattached founding hold when no finance order is visible yet', async () => {
    const membershipDb = {
      async query<T extends Row = Row>() {
        return { rows: [{ reservation_id: heldRow.reservation_id, order_reference: null }] as T[], rowCount: 1 };
      },
      async connect() { throw new Error('no release transaction expected'); },
    } as unknown as W07WebhookPostgresPool;
    const financeDb = {
      async query<T extends Row = Row>() {
        return { rows: [], rowCount: 0 };
      },
      async connect() { throw new Error('finance transaction is not required'); },
    } as unknown as W07WebhookPostgresPool;
    const result = await reconcileExpiredFoundingReservations(
      membershipDb, financeDb, new Date('2026-11-29T12:30:00.000Z'),
    );
    expect(result).toEqual({ scanned: 1, released: 0, retained: 1 });
  });

  it('retains a cancelled or failed order when finance still has a succeeded or nonterminal payment attempt', async () => {
    const membershipDb = {
      async query<T extends Row = Row>() {
        return { rows: [{ reservation_id: heldRow.reservation_id, order_reference: 'ord_cancelled_with_payment' }] as T[], rowCount: 1 };
      },
      async connect() { throw new Error('no release transaction expected'); },
    } as unknown as W07WebhookPostgresPool;
    const financeDb = {
      async query<T extends Row = Row>() {
        return { rows: [{ order_status: 'CANCELLED', payment_count: 1, all_terminal_unpaid: false }] as T[], rowCount: 1 };
      },
      async connect() { throw new Error('finance transaction is not required'); },
    } as unknown as W07WebhookPostgresPool;
    const result = await reconcileExpiredFoundingReservations(
      membershipDb, financeDb, new Date('2026-11-29T12:30:00.000Z'),
    );
    expect(result).toEqual({ scanned: 1, released: 0, retained: 1 });
  });

  it('retains an expired founding hold when its finance order cannot be found', async () => {
    const membershipDb = {
      async query<T extends Row = Row>() {
        return { rows: [{ reservation_id: heldRow.reservation_id, order_reference: 'ord_missing' }] as T[], rowCount: 1 };
      },
      async connect() { throw new Error('no release transaction expected'); },
    } as unknown as W07WebhookPostgresPool;
    const financeDb = {
      async query<T extends Row = Row>() {
        return { rows: [], rowCount: 0 };
      },
      async connect() { throw new Error('finance transaction is not required'); },
    } as unknown as W07WebhookPostgresPool;
    const result = await reconcileExpiredFoundingReservations(
      membershipDb, financeDb, new Date('2026-11-29T12:30:00.000Z'),
    );
    expect(result).toEqual({ scanned: 1, released: 0, retained: 1 });
  });

  it('retains an expired founding hold while any finance payment remains nonterminal or succeeded', async () => {
    const membershipDb = {
      async query<T extends Row = Row>() {
        return { rows: [{ reservation_id: heldRow.reservation_id, order_reference: 'ord_processing' }] as T[], rowCount: 1 };
      },
      async connect() { throw new Error('no release transaction expected'); },
    } as unknown as W07WebhookPostgresPool;
    const financeDb = {
      async query<T extends Row = Row>() {
        return { rows: [{ order_status: 'PENDING_PAYMENT', payment_count: 1, all_terminal_unpaid: false }] as T[], rowCount: 1 };
      },
      async connect() { throw new Error('finance transaction is not required'); },
    } as unknown as W07WebhookPostgresPool;
    const result = await reconcileExpiredFoundingReservations(
      membershipDb, financeDb, new Date('2026-11-29T12:30:00.000Z'),
    );
    expect(result).toEqual({ scanned: 1, released: 0, retained: 1 });
  });

  it('releases a held seat only after the finance database confirms a terminal unpaid payment', async () => {
    const released = { ...heldRow, state: 'RELEASED' };
    const client = new FakeClient((sql) => {
      if (sql.includes('FROM membership_founding_reservations WHERE reservation_id')) return [{ ...heldRow, order_reference: 'ord_failed' }];
      if (sql.includes("UPDATE membership_founding_reservations SET state = 'RELEASED'")) return [released];
      return [];
    });
    const membershipDb = {
      async query<T extends Row = Row>(sql: string) {
        if (sql.includes('WHERE order_reference = $1')) return { rows: [{ reservation_id: heldRow.reservation_id }] as T[], rowCount: 1 };
        throw new Error('unexpected membership read');
      },
      async connect() { return client; },
    } as unknown as W07WebhookPostgresPool;
    const financeDb = {
      async query<T extends Row = Row>(sql: string) {
        expect(sql).toContain("status IN ('failed', 'cancelled', 'expired')");
        return { rows: [{ order_id: 'ord_failed' }] as T[], rowCount: 1 };
      },
      async connect() { throw new Error('finance transaction is not required'); },
    } as unknown as W07WebhookPostgresPool;
    const result = await releaseFoundingReservationForUnpaidPayment(
      membershipDb, financeDb, 'pay_' + 'e'.repeat(26), 'merchant_test',
    );
    expect(result?.state).toBe('RELEASED');
    expect(client.statements.some((entry) => entry.sql.includes("UPDATE membership_founding_reservations SET state = 'RELEASED'"))).toBe(true);
  });

  it('does not release a founding hold when another payment attempt for the same order is active or succeeded', async () => {
    let membershipReads = 0;
    const membershipDb = {
      async query<T extends Row = Row>() {
        membershipReads += 1;
        return { rows: [{ reservation_id: heldRow.reservation_id }] as T[], rowCount: 1 };
      },
      async connect() { throw new Error('no membership transaction expected'); },
    } as unknown as W07WebhookPostgresPool;
    const financeDb = {
      async query<T extends Row = Row>(sql: string) {
        expect(sql).toContain('NOT EXISTS (SELECT 1 FROM payments other');
        expect(sql).toContain("other.status NOT IN ('failed', 'cancelled', 'expired')");
        // The target attempt failed, but another attempt is still processing;
        // the finance guard therefore returns no releasable order.
        return { rows: [] as T[], rowCount: 0 };
      },
      async connect() { throw new Error('no finance transaction expected'); },
    } as unknown as W07WebhookPostgresPool;
    const result = await releaseFoundingReservationForUnpaidPayment(
      membershipDb, financeDb, 'pay_' + 'e'.repeat(26), 'merchant_test',
    );
    expect(result).toBeNull();
    expect(membershipReads).toBe(0);
  });

  it('fails closed when plan versions disagree on the founding capacity', async () => {
    const client = new FakeClient((sql) => {
      if (sql.includes('SELECT plan_id FROM membership_plans')) return [{ plan_id: 'plan_founder' }];
      if (sql.includes('WHERE subscriber_id = $1 AND idempotency_key = $2')) return [];
      if (sql.includes('SELECT p.current_version')) return [{
        current_version: 1, offer_kind: 'FOUNDING', founding_capacity: 5, min_capacity: 5, max_capacity: 8,
      }];
      return [];
    });
    await expect(reserveFoundingOfferCapacity(poolFor(client), {
      planId: 'plan_founder', planVersion: 1, subscriberId: 'subscriber_1',
      idempotencyKey: 'reserve-3',
    })).rejects.toMatchObject({ code: 'INVALID_STATE', status: 409 });
    expect(client.statements.some((entry) => entry.sql.includes('INSERT INTO membership_founding_reservations'))).toBe(false);
  });

  it('attaches a founding reservation to the same finance order idempotently', async () => {
    const attached = { ...heldRow, order_reference: 'ord_founding_1' };
    const client = new FakeClient((sql) => {
      if (sql.includes('FROM membership_founding_reservations WHERE reservation_id')) return [heldRow];
      if (sql.includes('UPDATE membership_founding_reservations SET order_reference')) return [attached];
      return [];
    });
    const result = await attachFoundingReservationOrder(poolFor(client), heldRow.reservation_id, 'ord_founding_1', new Date('2026-11-29T12:00:00.000Z'));
    expect(result.orderReference).toBe('ord_founding_1');
    expect(result.state).toBe('HELD');
    expect(client.statements.some((entry) => entry.sql.includes(
      'order_reference IS NULL OR order_reference = $2',
    ))).toBe(true);
    expect(client.statements.some((entry) => entry.sql === 'COMMIT')).toBe(true);
  });

  it('rejects attaching one founding reservation to a different finance order', async () => {
    const alreadyAttached = { ...heldRow, order_reference: 'ord_original' };
    const client = new FakeClient((sql) => {
      if (sql.includes('FROM membership_founding_reservations WHERE reservation_id')) return [alreadyAttached];
      return [];
    });
    await expect(
      attachFoundingReservationOrder(poolFor(client), heldRow.reservation_id, 'ord_replayed_different', new Date('2026-11-29T12:00:00.000Z')),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSE_CONFLICT', status: 409 });
    expect(client.statements.some((entry) => entry.sql.includes('UPDATE membership_founding_reservations'))).toBe(false);
    expect(client.statements.some((entry) => entry.sql === 'ROLLBACK')).toBe(true);
  });

  it('does not attach a terminal founding reservation to a finance order', async () => {
    const committed = { ...heldRow, state: 'COMMITTED' };
    const client = new FakeClient((sql) => {
      if (sql.includes('FROM membership_founding_reservations WHERE reservation_id')) return [committed];
      return [];
    });
    await expect(
      attachFoundingReservationOrder(poolFor(client), heldRow.reservation_id, 'ord_late', new Date('2026-11-29T12:00:00.000Z')),
    ).rejects.toMatchObject({ code: 'INVALID_STATE', status: 409 });
    expect(client.statements.some((entry) => entry.sql.includes('UPDATE membership_founding_reservations'))).toBe(false);
    expect(client.statements.some((entry) => entry.sql === 'ROLLBACK')).toBe(true);
  });

  it('rejects an attachment when the hold expires between the locked read and conditional update', async () => {
    const client = new FakeClient((sql) => {
      if (sql.includes('FROM membership_founding_reservations WHERE reservation_id')) return [heldRow];
      if (sql.includes('UPDATE membership_founding_reservations SET order_reference')) return [];
      return [];
    });
    await expect(
      attachFoundingReservationOrder(
        poolFor(client),
        heldRow.reservation_id,
        'ord_expiry_race',
        new Date('2026-11-29T12:14:59.999Z'),
      ),
    ).rejects.toMatchObject({ code: 'INVALID_STATE', status: 409 });
    const update = client.statements.find((entry) =>
      entry.sql.includes('UPDATE membership_founding_reservations SET order_reference'));
    expect(update?.sql).toContain("state = 'HELD' AND expires_at > $3");
    expect(update?.values).toEqual([
      heldRow.reservation_id,
      'ord_expiry_race',
      '2026-11-29T12:14:59.999Z',
    ]);
    expect(client.statements.some((entry) => entry.sql === 'ROLLBACK')).toBe(true);
    expect(client.statements.some((entry) => entry.sql === 'COMMIT')).toBe(false);
  });

  it('rejects attaching an expired founding hold even when reconciliation has not run yet', async () => {
    const client = new FakeClient((sql) => {
      if (sql.includes('FROM membership_founding_reservations WHERE reservation_id')) return [heldRow];
      return [];
    });
    await expect(
      attachFoundingReservationOrder(poolFor(client), heldRow.reservation_id, 'ord_after_expiry', new Date('2026-11-29T12:16:00.000Z')),
    ).rejects.toMatchObject({ code: 'INVALID_STATE', status: 409 });
    expect(client.statements.some((entry) => entry.sql.includes('UPDATE membership_founding_reservations'))).toBe(false);
    expect(client.statements.some((entry) => entry.sql === 'ROLLBACK')).toBe(true);
  });
  it('holds the reservation row lock while a finance payment attempt is persisted', async () => {
    const client = new FakeClient((sql) => {
      if (sql.includes('FROM membership_founding_reservations WHERE reservation_id')) {
        return [{ ...paidHeldRow, expires_at: '2099-11-29T12:15:00.000Z' }];
      }
      return [];
    });
    let callbackRan = false;
    const result = await withActiveFoundingReservationLock(
      poolFor(client),
      heldRow.reservation_id,
      'ord_paid',
      async () => {
        callbackRan = true;
        expect(client.statements.some((entry) =>
          entry.sql.includes('FROM membership_founding_reservations WHERE reservation_id') &&
          entry.sql.includes('FOR UPDATE'),
        )).toBe(true);
        return 'attempt-persisted';
      },
      new Date('2026-11-29T12:00:00.000Z'),
    );
    expect(result).toBe('attempt-persisted');
    expect(callbackRan).toBe(true);
    expect(client.statements.at(-1)?.sql).toBe('COMMIT');
  });

  it('allows an expired hold only when the locked callback replays an existing finance attempt', async () => {
    const expiredAt = new Date('2026-11-29T10:16:00.000Z');
    const client = new FakeClient((sql) => {
      if (sql.includes('FROM membership_founding_reservations WHERE reservation_id')) {
        return [{ ...paidHeldRow, expires_at: '2026-11-29T10:15:00.000Z' }];
      }
      return [];
    });
    const replayed = await withActiveFoundingReservationLock(
      poolFor(client),
      heldRow.reservation_id,
      'ord_paid',
      async (reservationExpired) => {
        expect(reservationExpired).toBe(true);
        return { replayed: true };
      },
      expiredAt,
      (result) => result.replayed === true,
    );
    expect(replayed).toEqual({ replayed: true });
    expect(client.statements.at(-1)?.sql).toBe('COMMIT');

    const rejectedClient = new FakeClient((sql) => {
      if (sql.includes('FROM membership_founding_reservations WHERE reservation_id')) {
        return [{ ...paidHeldRow, expires_at: '2026-11-29T10:15:00.000Z' }];
      }
      return [];
    });
    await expect(withActiveFoundingReservationLock(
      poolFor(rejectedClient),
      heldRow.reservation_id,
      'ord_paid',
      async (reservationExpired) => {
        expect(reservationExpired).toBe(true);
        return { replayed: false };
      },
      expiredAt,
      (result) => result.replayed === true,
    )).rejects.toMatchObject({ code: 'INVALID_STATE', status: 409 });
    expect(rejectedClient.statements.at(-1)?.sql).toBe('COMMIT');
  });

  it('rechecks finance attempts under the reservation lock before expiring an unpaid-looking hold', async () => {
    const client = new FakeClient((sql) => {
      if (sql.includes('FROM membership_founding_reservations WHERE reservation_id')) {
        return [{ ...heldRow, order_reference: 'ord_race' }];
      }
      return [];
    });
    const membershipDb = {
      async query<T extends Row = Row>() {
        return { rows: [{ reservation_id: heldRow.reservation_id, order_reference: 'ord_race' }] as T[], rowCount: 1 };
      },
      async connect() { return client; },
    } as unknown as W07WebhookPostgresPool;
    let financeReads = 0;
    const financeDb = {
      async query<T extends Row = Row>() {
        financeReads += 1;
        return { rows: [financeReads === 1
          ? { order_status: 'CREATED', payment_count: 0, all_terminal_unpaid: null }
          : { order_status: 'PENDING_PAYMENT', payment_count: 1, all_terminal_unpaid: false }] as T[], rowCount: 1 };
      },
      async connect() { throw new Error('finance transaction is not required'); },
    } as unknown as W07WebhookPostgresPool;
    const result = await reconcileExpiredFoundingReservations(
      membershipDb, financeDb, new Date('2026-11-29T12:30:00.000Z'),
    );
    expect(result).toEqual({ scanned: 1, released: 0, retained: 1 });
    expect(financeReads).toBe(2);
    const lockIndex = client.statements.findIndex((entry) =>
      entry.sql.includes('FROM membership_founding_reservations WHERE reservation_id') && entry.sql.includes('FOR UPDATE'));
    expect(lockIndex).toBeGreaterThanOrEqual(0);
    expect(client.statements.at(-1)?.sql).toBe('COMMIT');
  });

  it('rechecks terminal unpaid status under the reservation lock before releasing after a retry starts', async () => {
    const client = new FakeClient((sql) => {
      if (sql.includes('FROM membership_founding_reservations WHERE reservation_id')) {
        return [{ ...heldRow, order_reference: 'ord_retry_race' }];
      }
      return [];
    });
    const membershipDb = {
      async query<T extends Row = Row>() {
        return { rows: [{ reservation_id: heldRow.reservation_id }] as T[], rowCount: 1 };
      },
      async connect() { return client; },
    } as unknown as W07WebhookPostgresPool;
    let financeReads = 0;
    const financeDb = {
      async query<T extends Row = Row>(sql: string) {
        financeReads += 1;
        expect(sql).toContain('NOT EXISTS (SELECT 1 FROM payments other');
        // Initial read sees terminal failure; a retry appears before the lock.
        // The locked finance recheck must prevent releasing the founding seat.
        return { rows: (financeReads === 1 ? [{ order_id: 'ord_retry_race' }] : []) as T[], rowCount: financeReads === 1 ? 1 : 0 };
      },
      async connect() { throw new Error('finance transaction is not required'); },
    } as unknown as W07WebhookPostgresPool;
    const result = await releaseFoundingReservationForUnpaidPayment(
      membershipDb, financeDb, 'pay_' + 'e'.repeat(26), 'merchant_test',
    );
    expect(result).toBeNull();
    expect(financeReads).toBe(2);
    expect(client.statements.some((entry) => entry.sql.includes('FOR UPDATE'))).toBe(true);
    expect(client.statements.some((entry) => entry.sql.includes("SET state = 'RELEASED'"))).toBe(false);
    expect(client.statements.at(-1)?.sql).toBe('COMMIT');
  });

});
