# W07 Membership Neon PostgreSQL Schema

This directory contains the generated PostgreSQL 18 schema translation for W07's membership database. Its nine D1-01 migration files are retained as historical schema-source provenance, not as a runtime D1 dependency.

## Authority and boundaries

- The membership database (`luckread`; historical source domain D1-01) is authoritative for MembershipPlan, Subscription lifecycle and entitlement references.
- W07 owns the subscription workflow; W02 remains authoritative for account identity and access.
- The finance database (`luckread_finance`; historical source domain D1-04) owns orders, payments, refunds, mandates and financial facts. The order_id in paid plan-change attempt metadata is an opaque reference only.
- Subscriber and creator IDs remain opaque identifiers. Only the two source-defined plan-version foreign keys are created.
- No active-subscription uniqueness constraint is invented; the applicable policy remains DECISION_REQUIRED.
- No existing business rows are imported or seeded.
- W07 runtime code/config now uses Neon through `HYPERDRIVE_MEMBERSHIP_DB` and native PostgreSQL Stores. The historical D1 source migrations remain inputs to deterministic schema generation; their names do not denote a live D1 binding. This README does not prove a production Worker deployment or remote schema-apply event.

## Source and conversion

The baseline generator reads the eight canonical D1-01 migration files (0001 through 0008), the Subscription entity/persistence contracts and the five-domain bootstrap/source-inventory contracts. Incremental migration 0009 has its own deterministic source/template generator and is registered separately in the migration manifest. It validates their authority and key invariants before copying the reviewed PostgreSQL template into src/neon-postgres-migrations/0001_w07_d1_01_membership_schema.sql.

SQLite ISO-8601 timestamp TEXT fields are mapped to PostgreSQL TIMESTAMPTZ. benefits_json remains TEXT; PostgreSQL JSONB is used only to check that its contents form a JSON array. SQLite typeof, GLOB, RAISE(ABORT) and trigger syntax are replaced with PostgreSQL types, regular-expression checks and PL/pgSQL trigger functions.

The combined 0001 + 0002 schema preserves:
- all 20 Subscription columns, including version, trial timestamps and the PAUSE-A remaining-period snapshot;
- immutable MembershipPlan versions and forward-only current-version changes;
- immutable RevenueCat product identity with only a one-way retirement transition;
- idempotent plan-change attempt and scheduled-change keys;
- single pending upgrade/scheduled-change rows per subscription;
- one lifetime trial per non-null subscriber/creator pair and write-once trial-window/conversion timestamps.

A separate `0002_w07_subscription_lifecycle.sql` migration adds the pause snapshot (`pause_started_at`, `pause_period_end_snapshot`, `pause_remaining_seconds`), subscriber-scoped idempotency receipts for CANCEL/PAUSE/RESUME, and append-only lifecycle audit events. It is generated from `scripts/neon/templates/w07-subscription-lifecycle-postgres.sql`; the historical `0001` artifact is unchanged.

## Verification and apply gate

The GitHub Actions workflow .github/workflows/neon-d1-01-w07-membership-schema.yml generates this DDL and applies migrations 0001 through 0009 only to a disposable PostgreSQL 18 CI service. The baseline SQL verifier and the trial-consent verifier run synthetic inserts and negative probes inside transactions, roll everything back, and verify the relevant constraints, indexes and append-only triggers.

The generated SQL and disposable PostgreSQL rehearsal verify the schema shape locally; they are not evidence of a remote Neon DDL operation. Read the bootstrap/ledger contracts and deployment evidence for actual remote schema and Worker rollout status. This source file does not authorize remote DDL or production cutover.

W07 now has native PostgreSQL runtime Stores and the Neon membership binding. Keep schema-generation inputs separate from runtime code; do not reintroduce D1 adapters or fallback paths. Any production deployment or authority change remains a separately evidenced release action.


## Single-article ArticleOffer catalogue (Phase 4)

W07 D1-01 migration `0008_w07_single_article_offers.sql` owns the creator ArticleOffer aggregate, immutable ArticleOfferVersion snapshots, idempotency receipts and append-only offer audit. It stores opaque W03 content/version and W06 rights-decision references only; it creates no cross-domain foreign keys and contains no D1-04 order/payment tables.

The migration is generated from `scripts/neon/templates/w07-single-article-offers-postgres.sql` by `scripts/neon/generate-w07-single-article-offers-postgres-migration.mjs` and is registered as `D1-01-W07-SINGLE-ARTICLE-OFFERS-0008`. The W07 PostgreSQL 18 workflow applies it only to its disposable CI database and runs `scripts/neon/verify-w07-single-article-offers-postgres-schema.sql`, which verifies the schema, local-only references, immutable version/audit triggers, positive price constraints and idempotency uniqueness, then rolls back synthetic rows.

This schema is not remote Neon apply evidence and does not implement ArticleOffer HTTP/runtime behavior or authorize article-sale order creation. Those remain separately gated.

## Trial terms and explicit conversion consent (Phase 5A)

W07 D1-01 migration `0009_w07_trial_consent_snapshots.sql` adds immutable `membership_trial_consent_snapshots` and `membership_trial_consent_acceptances`. The terms snapshot binds the authenticated subscriber, creator, immutable plan version, configured trial period, exact trial window, pre-tax plan amount, currency, billing interval, first-charge timestamp, tax disclosure and cancellation method. Its hash and five-minute presentation expiry are server-generated.

The acceptance record is append-only and stores the exact consent/hash, deterministic intended subscription ID, deterministic W06 audit event ID, accepted timestamp, request ID, correlation ID and a hashed idempotency key. W07 requires the matching plan version and explicit `acceptAutoConversion=true` before starting the existing FREE_TRIAL Grant lifecycle. The existing renewal CAS also requires that the acceptance is bound to the exact trial subscription; legacy trial rows without consent cannot silently auto-convert. W06 receives the consent ID, hash, acceptance ID and acceptance timestamp in the durable `subscription.trial_started` audit record.

The PostgreSQL template is `scripts/neon/templates/w07-trial-consent-postgres.sql`; generate the checked-in artifact with `node scripts/neon/generate-w07-trial-consent-migration.mjs`. The disposable PostgreSQL 18 workflow applies 0009 and runs `scripts/neon/verify-w07-trial-consent-postgres.sql` to prove the terms and acceptance rows reject UPDATE and DELETE. This does not apply the migration to remote Neon or authorize a production rollout. The displayed plan amount is explicitly pre-tax; applicable taxes are calculated at charge time using the verified billing jurisdiction.



## D1-01 W07 coupon definitions and reservation saga (migration 0010)

- Source: `migrations/0010_coupon_definitions_reservations.sql`.
- PostgreSQL template: `scripts/neon/templates/w07-coupons-postgres.sql`.
- Generator: `node scripts/neon/generate-w07-coupons-postgres-migration.mjs`.
- Generated artifact: `src/neon-postgres-migrations/0010_w07_coupons.sql`.
- Manifest: `contracts/database/neon-d1-01-migration-manifest.v1.json`, order 590.
- Owns immutable coupon definition versions, one-way code digests, capacity/per-buyer counters, immutable commercial reservation snapshots, guarded reservation transitions and append-only W07 operation receipts that reference W06 audit event IDs; W06 remains the audit authority.
- Reservation transitions must be implemented with transactionally locked counters and version checks. Cross-database order/payment association remains a recoverable saga; this migration does not authorize production DDL or payment activity.
- No plaintext coupon code is persisted. D1-04 remains the financial order/payment/refund authority.
