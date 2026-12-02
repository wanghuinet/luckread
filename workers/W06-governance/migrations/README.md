# W06 D1-03 schema sources

The files in this directory are legacy Cloudflare D1 migrations and SQLite schema sources. They remain the current runtime compatibility source while Neon schema bootstrap is staged.

## Existing schema ownership

- 0001_audit_event.sql is the legacy Cloudflare D1 implementation used by the current W06 compatibility path. AuditEvent is now owned by W09 in D1-03; do not create a second W06 PostgreSQL AuditEvent table.
- 0002_moderation_queue_foundation.sql is the admitted W06 source for moderation cases, decisions, decision idempotency, transaction guard and enforcement outbox.
- 0003_moderation_report_v1.sql is the admitted W06 source for reports and report idempotency.
- Canonical moderation persistence contract: contracts/persistence/MODERATION-QUEUE-FOUNDATION-persistence.v1.json.
- Canonical D1-03 Worker owner partition: contracts/transport/d1-03-entity-owner-boundary.v1.json.

## PostgreSQL 18 translation

The staged W06-owned PostgreSQL artifact is generated from the admitted sources and contracts:

- Schema contract: contracts/database/neon-d1-03-w06-moderation-schema.v1.json
- Generator: workers/W06-governance/scripts/neon/generate-d1-03-w06-postgres-migration.mjs
- Template: workers/W06-governance/scripts/neon/templates/d1-03-w06-moderation-postgres.sql
- Generated migration: workers/W06-governance/src/neon-postgres-migrations/0001_w06_d1_03_moderation_schema.sql
- Disposable PG18 rehearsal: .github/workflows/neon-d1-03-w06-moderation-postgres-rehearsal.yml

The admitted slice contains 7 tables, 11 explicit indexes, 0 triggers and 0 foreign keys. Timestamp columns use PostgreSQL TIMESTAMPTZ; report evidence references use JSONB with the existing JSON-array invariant; response payloads remain TEXT because the source has no JSON validity constraint. Opaque user/content identifiers remain non-FK values.

Appeal is intentionally excluded. The Report/Appeal API contract describes appeal behavior, but docs/63-MODERATION-APPEALS-SYSTEM-CONTRACT-v1.0.md currently marks implementation pending and the admitted migrations contain no Appeal persistence table. Do not invent one until a dedicated persistence contract and source migration are admitted.

Do not execute this SQLite/D1 migration against Neon PostgreSQL. The legacy Cloudflare D1 migrations remain source-only for Neon generation. The local rehearsal uses a disposable PostgreSQL 18.6 service only. No remote Neon connection, Cloudflare D1 mutation, business-data import, Worker runtime/binding change, or production cutover is authorized by this schema source.

## Jurisdiction policy review source (PG18 rehearsal passed; shared manifest admitted)

- D1/SQLite source: `0005_jurisdiction_policy_review_v1.sql`
- PostgreSQL 18 target artifact: `workers/W06-governance/src/neon-postgres-migrations/0003_w06_jurisdiction_policy_review.sql`
- Schema contract: `contracts/database/neon-d1-03-w06-jurisdiction-policy-review-schema.v1.json`
- Disposable PG18 rehearsal verifier: `workers/W06-governance/scripts/neon/verify-jurisdiction-policy-review-schema-rehearsal.mjs`

This slice is W06-owned governance metadata only. W07 remains authoritative for policy content and immutable jurisdiction policy versions; W06 records review references, evidence classes and append-only decisions. Approval requires distinct legal-review, tax-review and provider-capability evidence references in the runtime. A reference is not proof that an authority or provider capability has been independently verified. The dedicated disposable PostgreSQL 18.6 rehearsal passed on 2026-12-01 (workflow run 46692548187): 3 tables, 3 explicit indexes, 5 constraint indexes, 2 append-only triggers, 1 trigger function, 0 foreign keys and 0 business rows; UPDATE and DELETE were rejected and the fixture transaction left 0 rows after rollback. The artifact, source migration, verifier and workflow blobs were compared with current main and are identical. The slice is now included as `d1-03-w06-jurisdiction-policy-review-v1` in the D1-03 shared migration manifest and is pending the combined shared-runner PostgreSQL 18.6 rehearsal and independent-review CI on the admitting change. Its separate disposable PG18.6 rehearsal has already passed. Manifest inclusion authorizes only local schema rehearsal: no remote Neon DDL, business-data import, runtime cutover or production market activation is authorized.


## W06 independent provider capability review

- D1/SQLite source lineage: `0006_provider_capability_review_v1.sql`
- PostgreSQL 18 target artifact: `src/neon-postgres-migrations/0004_w06_provider_capability_review.sql`
- Schema contract: `contracts/database/neon-d1-03-w06-provider-capability-review-schema.v1.json`
- Disposable PostgreSQL 18.6 verifier: `scripts/neon/verify-provider-capability-review-schema-rehearsal.mjs`
- W06 is the independent decision authority for tax calculation, tax invoicing and payment-processing provider capability evidence. Decisions are append-only and expire or revoke independently of W07 policy content.
- W07 persists exact market-scoped provider references in immutable policy snapshots, verifies decisions before policy draft persistence, and re-verifies the exact decision tuple during each order admission.
- Multiple review cycles for the same provider/capability/market/reference tuple are permitted under distinct request IDs. The latest terminal decision (APPROVED, REJECTED or REVOKED) governs; a later NEEDS_INFORMATION request does not invalidate a still-current approval, and expiry/revocation always fails closed.
- This migration is local rehearsal only. Remote Neon DDL, provider production activation, real payments and production market launch remain blocked pending separate release approvals and real provider/legal/tax evidence.
