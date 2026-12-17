# W05 Neon production cutover preflight — 2026-12-16

## Decision

**Status: BLOCKED — schema prerequisites verified; production binding cutover and runtime acceptance remain pending.**

This is a read-only preflight record for W05 (luckread-w05). It does not authorize or perform a Cloudflare production binding change, Worker deployment, traffic shift, push-delivery enablement, or legacy-resource deletion.

Source baseline: main commit e4c320f07fcb4acd57b40838d83b90ca7f371bd9.

## Verified Neon schema state

### D1-02 / Social

- Neon project: soft-brook-37988970; branch: br-damp-art-bip2swrt; database: luckreadpro.
- PostgreSQL: 18.7.
- Read-only connection as luckreadpro_runtime.
- 35 public base tables: 34 business tables plus neon_schema_migration_ledger.
- 12 migration ledger entries, including all eight W05 messaging migrations.
- All six messaging tables exist: social_conversations, social_conversation_memberships, social_messages, social_message_requests, social_message_request_audit, social_messaging_outbox.
- Runtime role has SELECT/INSERT/UPDATE/DELETE on all 35 public base tables.

### D1-03 / Governance

- Neon project: green-breeze-99154276; branch: br-holy-base-bik2d9ym; database: luckread_governance.
- PostgreSQL: 18.7.
- Read-only connection as luckread_governance_runtime.
- 28 public base tables: 27 business tables plus neon_schema_migration_ledger.
- notification_push_endpoints exists.
- The Governance runtime role has SELECT/INSERT/UPDATE/DELETE on notification_push_endpoints.
- Seven approved partial-schema migration ledger entries are present. This is not full D1-03 domain completion.

No business data import was performed as part of these schema releases.

## Intended W05 runtime configuration

The committed workers/W05-social/wrangler.jsonc declares:

| Binding | Hyperdrive ID | Target |
|---|---|---|
| HYPERDRIVE_NEON_SOCIAL | f178312bbb3d4c53ae54f7de1984dbb8 | luckreadpro / luckreadpro_runtime |
| HYPERDRIVE_NEON_GOVERNANCE | c631df6c907b4664ab7863dbb31e5314 | luckread_governance / luckread_governance_runtime |

Both Hyperdrives use the Neon pooler endpoint and have Hyperdrive caching disabled. The Worker source explicitly requires these two separate bindings; the Governance pool is used only for W09-owned push endpoint operations delegated to W05.

## Live Cloudflare production state

Read from Cloudflare on 2026-12-16:

- Current W05 deployment ID: ad4cee9f-eba0-4f10-ad08-28835f814b54.
- Current 100%-traffic version: cc1c649a-51bc-4614-9a99-7ecacdc8261e.
- Production still has legacy bindings:
  - HYPERDRIVE_D1_02 → c55183e1cc3446409c9c1075832c6615
  - HYPERDRIVE_D1_03 → 7c8831416c18494faee04b96aa551cb9
- Production variables already identify the driver as Neon, but the live binding names/IDs do not match the committed staged Wrangler configuration.
- The staged configuration keeps PUSH_DELIVERY_ENABLED=false; production push delivery must remain disabled until its separate operational acceptance.

**This mismatch is a hard deployment blocker.** Do not infer that Neon schema completion or a W05_DATABASE_DRIVER=neon variable means the Worker is already connected to the new Hyperdrives.

## Remaining acceptance gates

1. Review the exact merged-main W05 source and staged Wrangler configuration.
2. Run the complete W05 Social Runtime CI and PostgreSQL 18 messaging lifecycle/phase-one suites against the current main SHA.
3. Before any cutover, confirm the approved deployment workflow changes only the two W05 Hyperdrive bindings and preserves the existing Service Bindings, Durable Object, Workflow, rate-limit bindings, routes, and scheduled triggers.
4. After an explicitly authorized deployment, verify the live Worker version and exact Hyperdrive IDs via Cloudflare readback.
5. Run production-safe runtime/E2E checks for authenticated message send/receive, conversation membership fencing, read cursor, transactional outbox delivery/retry, and W01→W05 transport.
6. Run push endpoint registration/deletion authorization checks and internal recipient-scoped endpoint access checks. Keep external Expo push sending disabled until separately accepted.
7. Preserve all legacy D1 and Hyperdrive resources until W01–W11 migrations, deployments, and postflight checks are complete.

## Explicit non-actions

- No Cloudflare Worker configuration or production traffic was changed.
- No D1 resource or legacy Hyperdrive was deleted.
- No D1-03 domain expansion was applied beyond the seven authorized partial migrations.
- No push delivery was enabled.
- No business data was imported, cleared, or rewritten.


## Change-control and admission boundary

- Canonical feature: W05-NEON-D1-02-D1-03-CUTOVER-PREFLIGHT-EVIDENCE.
- Governing database contracts: `contracts/database/neon-d1-02-combined-schema.v1.json`, `contracts/database/neon-d1-02-migration-manifest.v1.json`, `contracts/database/neon-d1-03-shared-migration-manifest.v1.json`.
- Ownership boundary: `contracts/database/w05-governance-endpoint-delegation.v1.json` and `contracts/persistence/NOTIFY-002-W05-D1-03-PUSH-ENDPOINT-PERSISTENCE.v1.json`.
- This artifact is a read-only preflight snapshot, not production cutover authorization. D1-03 remains a partial schema domain; do not infer that the W05/W09 production cutover is ready from this evidence.
- No production writes, migrations, Worker deployment, binding changes, push delivery enablement, or legacy-resource deletion are authorized by this document or PR #2611.
