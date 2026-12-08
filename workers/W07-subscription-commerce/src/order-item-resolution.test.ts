/// <reference types="@cloudflare/workers-types" />

import { describe, expect, it } from 'vitest';
import { resolveCommerceOrderItems } from './order-item-resolution.js';
import { validateCreateCommerceOrderRequest } from './order-request-validation.js';
import { SubscriptionRuntimeError } from './subscription-runtime.js';
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js';

type PlanVersionFixture = {
  plan_version: number;
  name: string;
  tier: string;
  billing_interval: 'MONTHLY' | 'YEARLY';
  price_minor: number;
  price_mode?: 'FIXED' | 'FLEXIBLE';
  offer_kind?: 'STANDARD' | 'FOUNDING';
  founding_capacity?: number | null;
  currency: string;
  benefits_json: string;
  created_at: string;
};

type PlanFixture = {
  plan_id: string;
  owner_type: 'CREATOR' | 'COMMUNITY' | 'PLATFORM';
  owner_id: string;
  current_version: number;
  status: 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'RETIRED';
  visibility: 'PRIVATE' | 'PUBLIC';
  version: number;
  created_at: string;
  updated_at: string;
  versions: PlanVersionFixture[];
};

type CapturedQuery = { sql: string; values: unknown[] };

const at = '2026-10-27T10:00:00.000Z';
const planA = 'plan_' + 'a'.repeat(64);
const planB = 'plan_' + 'b'.repeat(64);

function fixture(
  planId: string,
  overrides: Partial<PlanFixture> = {},
): PlanFixture {
  const defaultVersion: PlanVersionFixture = {
    plan_version: 1,
    name: 'Creator membership',
    tier: 'basic',
    billing_interval: 'MONTHLY',
    price_minor: 1200,
    currency: 'USD',
    benefits_json: JSON.stringify(['Member posts']),
    created_at: at,
  };
  return {
    plan_id: planId,
    owner_type: 'CREATOR',
    owner_id: 'creator_123',
    current_version: 1,
    status: 'ACTIVE',
    visibility: 'PUBLIC',
    version: 1,
    created_at: at,
    updated_at: at,
    versions: [defaultVersion],
    ...overrides,
  };
}

function fakeDb(fixtures: PlanFixture[], readError?: Error) {
  const queries: CapturedQuery[] = [];
  const db: W07WebhookPostgresPool = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(
      sql: string,
      values: unknown[] = [],
    ) {
      queries.push({ sql, values });
      if (readError) throw readError;
      const requestedIds = Array.isArray(values[0]) ? values[0].map(String) : [];
      const results = fixtures
        .filter((plan) =>
          requestedIds.includes(plan.plan_id) &&
          plan.owner_type === 'CREATOR' &&
          plan.status === 'ACTIVE' &&
          plan.visibility === 'PUBLIC',
        )
        .flatMap((plan) => {
          const version = plan.versions.find((entry) => entry.plan_version === plan.current_version);
          if (!version) return [];
          return [{
            plan_id: plan.plan_id,
            owner_id: plan.owner_id,
            current_version: plan.current_version,
            status: plan.status,
            visibility: plan.visibility,
            version: plan.version,
            created_at: plan.created_at,
            updated_at: plan.updated_at,
            name: version.name,
            tier: version.tier,
            billing_interval: version.billing_interval,
            price_minor: version.price_minor,
            price_mode: version.price_mode ?? 'FIXED',
            offer_kind: version.offer_kind ?? 'STANDARD',
            founding_capacity: version.founding_capacity ?? null,
            currency: version.currency,
            benefits_json: version.benefits_json,
          }];
        });
      return { rows: results as Row[], rowCount: results.length };
    },
    async connect() {
      throw new Error('read-only offer resolver must not open a transaction');
    },
  };
  return { db, queries };
}

async function expectRuntimeError(
  action: () => Promise<unknown>,
  code: string,
  status: number,
) {
  await expect(action()).rejects.toMatchObject({ code, status });
}

describe('PAY-002 single-article offer resolution', () => {
  const offerId = 'aof_' + 'd'.repeat(64);
  const finance = fakeDb([]);
  const articleRow = {
    offer_id: offerId, content_id: 'content_article_01', creator_id: 'creator_123',
    current_version: 3, status: 'ACTIVE', offer_version: 3, content_version: '12',
    price_minor: 1200, currency: 'USD', territory_codes_json: '["SG","US"]',
    rights_decision_id: 'rights_decision_01', rights_decision_version: 4,
    price_decision_ref: null,
  };
  const articleDb = (row: Record<string, unknown> | null, readError?: Error) => {
    const queries: CapturedQuery[] = [];
    const db: W07WebhookPostgresPool = {
      async query<Row extends Record<string, unknown> = Record<string, unknown>>(sql: string, values: unknown[] = []) {
        queries.push({ sql, values });
        if (readError) throw readError;
        if (!sql.includes('FROM article_offers o JOIN article_offer_versions v')) throw new Error('unexpected article resolver query');
        return { rows: row ? [{ ...row }] as Row[] : [], rowCount: row ? 1 : 0 };
      },
      async connect() { throw new Error('article offer resolution is read-only'); },
    };
    return { db, queries };
  };

  it('resolves the exact active article offer into an immutable creator-seller order snapshot', async () => {
    const { db, queries } = articleDb(articleRow);
    const result = await resolveCommerceOrderItems(db, finance.db, {
      items: [{ itemRef: offerId, quantity: 1 }],
    }, 'SG');
    expect(result.currency).toBe('USD');
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      itemType: 'SINGLE_ARTICLE', itemRef: offerId, itemVersion: '3',
      quantity: 1, unitAmountMinor: 1200, currency: 'USD',
    });
    expect(JSON.parse(result.items[0]!.itemSnapshotJson)).toEqual({
      offerId, offerVersion: 3, contentId: 'content_article_01', contentVersion: '12',
      creatorId: 'creator_123', sellerRole: 'CREATOR', sellerId: 'creator_123',
      entitlementKey: 'content.purchase', sourceType: 'SINGLE_CONTENT_PURCHASE',
      priceMinor: 1200, currency: 'USD', territoryCodes: ['SG', 'US'],
      rightsDecisionId: 'rights_decision_01', rightsDecisionVersion: 4, priceDecisionRef: null,
    });
    expect(queries).toHaveLength(1);
    expect(finance.queries).toHaveLength(0);
    expect(queries[0]!.values).toEqual([offerId]);
    expect(queries[0]!.sql).toContain("o.status='ACTIVE'");
  });

  it('rejects article offers outside the buyer market and missing current rights evidence', async () => {
    for (const row of [
      articleRow,
      { ...articleRow, rights_decision_id: null, rights_decision_version: null },
      { ...articleRow, offer_version: 2 },
    ]) {
      const { db } = articleDb(row);
      await expectRuntimeError(
        () => resolveCommerceOrderItems(db, finance.db, { items: [{ itemRef: offerId, quantity: 1 }] }, 'GB'),
        'RESOURCE_NOT_FOUND', 404,
      );
    }
    const { db } = articleDb({ ...articleRow, rights_decision_id: null, rights_decision_version: null });
    await expectRuntimeError(
      () => resolveCommerceOrderItems(db, finance.db, { items: [{ itemRef: offerId, quantity: 1 }] }, 'SG'),
      'RESOURCE_NOT_FOUND', 404,
    );
  });

  it('admits a country-level rights territory for its buyer sub-markets', async () => {
    const { db } = articleDb({ ...articleRow, territory_codes_json: '["US"]' });
    const result = await resolveCommerceOrderItems(db, finance.db, {
      items: [{ itemRef: offerId, quantity: 1 }],
    }, 'US-CA');
    expect(result.items[0]).toMatchObject({ itemType: 'SINGLE_ARTICLE', itemRef: offerId });
  });

  it('admits a WORLDWIDE rights territory for any catalog buyer market', async () => {
    const { db } = articleDb({ ...articleRow, territory_codes_json: '["WORLDWIDE"]' });
    const result = await resolveCommerceOrderItems(db, finance.db, {
      items: [{ itemRef: offerId, quantity: 1 }],
    }, 'NZ');
    const snapshot = JSON.parse(result.items[0]!.itemSnapshotJson) as Record<string, unknown>;
    expect(snapshot.territoryCodes).toEqual(['WORLDWIDE']);
  });

  it('fails closed when the buyer market is invalid or the article database read fails', async () => {
    const { db, queries } = articleDb(articleRow);
    await expectRuntimeError(
      () => resolveCommerceOrderItems(db, finance.db, { items: [{ itemRef: offerId, quantity: 1 }] }, 'ZZ'),
      'VALIDATION_FAILED', 400,
    );
    expect(queries).toHaveLength(0);
    const broken = articleDb(null, new Error('private database detail')).db;
    await expectRuntimeError(
      () => resolveCommerceOrderItems(broken, finance.db, { items: [{ itemRef: offerId, quantity: 1 }] }, 'SG'),
      'SERVICE_UNAVAILABLE', 503,
    );
  });
});

describe('PAY-002 read-only membership offer resolution', () => {
  it('resolves the authoritative current price/version with one Neon read', async () => {
    const a = fixture(planA, {
      current_version: 2,
      versions: [
        { plan_version: 1, name: 'Old', tier: 'basic', billing_interval: 'MONTHLY', price_minor: 100, currency: 'USD', benefits_json: '[]', created_at: at },
        { plan_version: 2, name: 'Current A', tier: 'plus', billing_interval: 'YEARLY', price_minor: 4900, currency: 'USD', benefits_json: JSON.stringify(['Archive']), created_at: at },
      ],
    });
    const { db, queries } = fakeDb([a]);

    const result = await resolveCommerceOrderItems(db, db, {
      items: [{ itemRef: planA, quantity: 1 }],
    });

    expect(result.currency).toBe('USD');
    expect(result.items.map((item) => [item.itemRef, item.itemVersion, item.unitAmountMinor])).toEqual([
      [planA, '2', 4900],
    ]);
    expect(JSON.parse(result.items[0]!.itemSnapshotJson)).toMatchObject({
      planId: planA,
      planVersion: 2,
      creatorId: 'creator_123',
      name: 'Current A',
      priceMinor: 4900,
      currency: 'USD',
    });
    expect(queries).toHaveLength(1);
    expect(queries[0]!.sql).toContain('v.plan_version = p.current_version');
    expect(queries[0]!.sql).toContain("p.owner_type = 'CREATOR'");
    expect(queries[0]!.sql).toContain("p.status = 'ACTIVE'");
    expect(queries[0]!.sql).toContain("p.visibility = 'PUBLIC'");
    expect(queries[0]!.values).toEqual([[planA]]);
  });

  it('includes founding offer kind and immutable capacity in the order snapshot', async () => {
    const base = fixture(planA);
    const founding = fixture(planA, {
      versions: [{
        ...base.versions[0]!,
        offer_kind: 'FOUNDING',
        founding_capacity: 10,
      }],
    });
    const { db } = fakeDb([founding]);
    const result = await resolveCommerceOrderItems(db, db, {
      items: [{ itemRef: planA, quantity: 1 }],
    });
    expect(JSON.parse(result.items[0]!.itemSnapshotJson)).toMatchObject({
      planId: planA,
      planVersion: 1,
      priceMode: 'FIXED',
      offerKind: 'FOUNDING',
      foundingCapacity: 10,
    });
  });

  it('normalizes PostgreSQL/schema read failures without exposing database details', async () => {
    const internalError = new Error('no such table: membership_plans; secret SQL fragment');
    const { db } = fakeDb([fixture(planA)], internalError);

    await expectRuntimeError(
      () => resolveCommerceOrderItems(db, db, { items: [{ itemRef: planA, quantity: 1 }] }),
      'SERVICE_UNAVAILABLE',
      503,
    ).then(() => undefined);
  });

  it('returns resource-not-found for unknown, draft, private or retired offers', async () => {
    for (const unavailable of [
      [],
      [fixture(planA, { status: 'DRAFT', visibility: 'PRIVATE' })],
      [fixture(planA, { status: 'ACTIVE', visibility: 'PRIVATE' })],
      [fixture(planA, { status: 'RETIRED', visibility: 'PUBLIC' })],
      [fixture(planA, { owner_type: 'COMMUNITY' })],
      [fixture(planA, { versions: [] })],
    ]) {
      const { db } = fakeDb(unavailable);
      await expectRuntimeError(
        () => resolveCommerceOrderItems(db, db, { items: [{ itemRef: planA, quantity: 1 }] }),
        'RESOURCE_NOT_FOUND',
        404,
      );
    }
  });

  it('fails closed on unsupported item families before reading Neon', async () => {
    const { db, queries } = fakeDb([fixture(planA)]);
    await expectRuntimeError(
      () => resolveCommerceOrderItems(db, db, { items: [{ itemRef: 'content_article_123', quantity: 1 }] }),
      'RESOURCE_NOT_FOUND',
      404,
    );
    expect(queries).toHaveLength(0);
  });

  it('rejects membership quantities other than one before reading Neon', async () => {
    const { db, queries } = fakeDb([fixture(planA)]);
    await expectRuntimeError(
      () => resolveCommerceOrderItems(db, db, { items: [{ itemRef: planA, quantity: 2 }] }),
      'VALIDATION_FAILED',
      400,
    );
    expect(queries).toHaveLength(0);
  });

  it('resolves an authorized Group Workspace multi-seat purchase as one immutable membership order line', async () => {
    const groupWorkspaceId = 'org_group_01';
    const { db, queries } = fakeDb([fixture(planA)]);
    const result = await resolveCommerceOrderItems(db, db, {
      items: [{ itemRef: planA, quantity: 4, groupWorkspaceId }],
    }, 'SG');
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      itemType: 'MEMBERSHIP_PLAN', itemRef: planA, itemVersion: '1',
      quantity: 4, unitAmountMinor: 1200, currency: 'USD',
    });
    expect(JSON.parse(result.items[0]!.itemSnapshotJson)).toMatchObject({
      planId: planA,
      groupSeatPurchase: { version: 1, groupWorkspaceId, seatCount: 4 },
    });
    expect(queries).toHaveLength(1);
  });

  it('rejects group purchases above the 500-seat pool limit before reading Neon', async () => {
    const { db, queries } = fakeDb([fixture(planA)]);
    await expectRuntimeError(
      () => resolveCommerceOrderItems(db, db, {
        items: [{ itemRef: planA, quantity: 501, groupWorkspaceId: 'org_group_01' }],
      }),
      'VALIDATION_FAILED', 400,
    );
    expect(queries).toHaveLength(0);
  });

  it('rejects multi-plan orders before charging because Beta fulfills one subscription per order', async () => {
    const { db, queries } = fakeDb([fixture(planA), fixture(planB)]);
    await expectRuntimeError(
      () => resolveCommerceOrderItems(db, db, {
        items: [{ itemRef: planA, quantity: 1 }, { itemRef: planB, quantity: 1 }],
      }),
      'VALIDATION_FAILED',
      400,
    );
    expect(queries).toHaveLength(0);
  });

  it('rejects a membership plus non-membership line before D1 reads because Beta fulfillment only supports a single-line order', async () => {
    const { db, queries } = fakeDb([fixture(planA)]);
    await expectRuntimeError(
      () => resolveCommerceOrderItems(db, db, {
        items: [
          { itemRef: planA, quantity: 1 },
          { itemRef: 'content_post_123', quantity: 1 },
        ],
      }),
      'VALIDATION_FAILED',
      400,
    );
    expect(queries).toHaveLength(0);
  });

  it('rejects client-supplied price, currency and unknown fields before reading Neon', async () => {
    const { db, queries } = fakeDb([fixture(planA)]);
    await expectRuntimeError(
      () => resolveCommerceOrderItems(db, db, {
        customerId: 'attacker',
        totalMinor: 1,
        items: [{ itemRef: planA, quantity: 1, unitAmountMinor: 1 }],
      }),
      'VALIDATION_FAILED',
      400,
    );
    expect(queries).toHaveLength(0);
  });

  it('maps malformed persisted offer metadata to an integrity failure', async () => {
    const bad = fixture(planA, {
      versions: [{
        plan_version: 1,
        name: 'Creator membership',
        tier: 'basic',
        billing_interval: 'MONTHLY',
        price_minor: 1200,
        currency: 'USD',
        benefits_json: '{"not":"an array"}',
        created_at: at,
      }],
    });
    const { db } = fakeDb([bad]);
    await expectRuntimeError(
      () => resolveCommerceOrderItems(db, db, { items: [{ itemRef: planA, quantity: 1 }] }),
      'INTEGRITY_VIOLATION',
      500,
    );
  });

  it('rejects zero-priced offers on the paid checkout path because no positive payment can be confirmed', async () => {
    const free = fixture(planA, {
      versions: [{
        plan_version: 1,
        name: 'Free tier',
        tier: 'basic',
        billing_interval: 'MONTHLY',
        price_minor: 0,
        currency: 'USD',
        benefits_json: '[]',
        created_at: at,
      }],
    });
    const { db, queries } = fakeDb([free]);
    await expectRuntimeError(
      () => resolveCommerceOrderItems(db, db, { items: [{ itemRef: planA, quantity: 1 }] }),
      'VALIDATION_FAILED',
      400,
    );
    expect(queries).toHaveLength(1);
  });
  it('rejects mixed-currency items rather than silently converting or aggregating them', async () => {
    const eur = fixture(planB, {
      versions: [{
        plan_version: 1,
        name: 'Euro membership',
        tier: 'basic',
        billing_interval: 'MONTHLY',
        price_minor: 900,
        currency: 'EUR',
        benefits_json: '[]',
        created_at: at,
      }],
    });
    const { db } = fakeDb([fixture(planA), eur]);
    await expectRuntimeError(
      () => resolveCommerceOrderItems(db, db, {
        items: [{ itemRef: planA, quantity: 1 }, { itemRef: planB, quantity: 1 }],
      }),
      'VALIDATION_FAILED',
      400,
    );
  });
});


describe('Group Workspace seat checkout request validation', () => {
  const planId = 'plan_' + 'a'.repeat(64);

  it('accepts a bounded workspace-scoped membership seat purchase', () => {
    expect(validateCreateCommerceOrderRequest({
      items: [{ itemRef: planId, quantity: 50, groupWorkspaceId: 'org_group_01' }],
    })).toEqual({
      ok: true,
      value: { items: [{ itemRef: planId, quantity: 50, groupWorkspaceId: 'org_group_01' }] },
    });
  });

  it('rejects malformed workspace identifiers before any plan lookup', () => {
    for (const groupWorkspaceId of ['', ' org_group_01', 'org/group/01', 'org group', 'x'.repeat(129)]) {
      expect(validateCreateCommerceOrderRequest({
        items: [{ itemRef: planId, quantity: 3, groupWorkspaceId }],
      })).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED', field: 'items[0].groupWorkspaceId' } });
    }
  });

  it('keeps the personal membership purchase shape unchanged', () => {
    expect(validateCreateCommerceOrderRequest({
      items: [{ itemRef: planId, quantity: 1 }],
    })).toEqual({
      ok: true,
      value: { items: [{ itemRef: planId, quantity: 1 }] },
    });
  });
});
