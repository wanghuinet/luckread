# Luckread current-main architecture baseline — 2026-12-01

Status: BASELINE SNAPSHOT / READ-ONLY / RELEASE NOT ADMITTED
Reviewed main SHA: `6fc012b9c28c12ef636ee95f52cb9ec7b3a95709`
Scope: current repository tree, worker README sources, app README, canonical Worker Master / Mapping and selected alignment inventories. This is a source/document reconciliation snapshot; it is not a runtime, production or local-test acceptance.

## Direction
The migration target remains Neon PostgreSQL on Cloudflare Workers. Historical D1 naming such as D1-01..D1-05 is retained as logical domain lineage in portions of the repository and must not be mistaken for Cloudflare D1 runtime bindings. No D1 restoration or production change is implied.

## Confirmed current-source/document observations
- App README describes a React Native / Expo client and Node 22.13+, Bun 1.1.x, SDK 58 baseline, CI checks and API base configuration; README alone does not establish device-level acceptance.
- W01 README and PAYLOAD-CLOUDFLARE-BASELINE.md state active Neon PostgreSQL runtime through Hyperdrive, R2 storage, and historical D1/SQLite migrations excluded from active Neon migration execution.
- W02 README states Better Auth owns credentials/session/email-verification flow, with production Neon PostgreSQL Hyperdrive; D1 migrations/config retained as historical source lineage.
- W03 README identifies content/article/media/translation authority at W03, with logical D1-02 lineage.
- W04 README describes a limited projection slice, not full feed/recommendation/search implementation.
- W05 README states production Neon runtime but also mixes legacy D1-03 terminology and compatibility/delegation descriptions; details require source/config verification.
- W06 README describes Neon runtime and legacy D1 lineage, but its prose contains a claim of a remaining D1 fallback in one boundary; this must be resolved against actual config/entrypoints.
- W07 README states subscription/commerce/payment/advertising ownership, with Neon migration direction, but the business capability completeness is not established by README.
- W08 README states Neon-backed creator/org store and CASL evaluator boundaries, with W02 remaining identity/role assignment authority.
- W09 README describes Neon schema/adapters and platform ownership; portions of the README still describe legacy D1-03 compatibility terminology and need current-source/config reconciliation.
- W10 README describes membership-renewal workflow boundary and explicit non-activation/acceptance gates; this is not a production workflow acceptance.
- W11 README describes growth/analytics/operations domain and derived-data boundary; runtime completeness is not inferred.
- W12 README describes scoped external-integration execution only; no capability completeness inferred.

## Document/inventory drift identified for follow-up
1. contracts/resource-budget/edge-first-worker-topology.json describes an older logical/physical W01-W13 topology and its required resource dimensions; it conflicts in naming/count/responsibilities with the active 12-Worker Master. Treat as historical/needs reconciliation, not current authority.
2. docs/02-FINAL-MAPPING-v1.0.md and docs/04-WORKER-MASTER-v1.0.md still freeze a 12 Worker / 5 D1-domain logical model. They must be reconciled with the Neon-only physical runtime terminology and verified actual bindings; the logical domain labels need not be renamed solely because Neon is the physical database.
3. The database-entity-persistence inventory contains an ENT-CREDENTIAL record marked PROPOSED / VERIFIED persistence and points to legacy D1 implementation paths and a D1 adapter, while current source/PR evidence records the credential runtime retirement and the Better Auth successor-parity audit as unresolved. This record is internally inconsistent and should be corrected only after successor parity is verified.
4. Current inventory status (e.g. DISCOVERED or NOT_GREEN) must not be promoted by documentation-only assertions. Code, route, schema, tests, and runtime evidence remain separate.

## Phase-1 scope and evidence limits
This snapshot does not claim exhaustive inspection of all 3,988 tree entries, all code, all bindings, all migrations, all CI, all PRs, nor any live Neon/Cloudflare state. No local checkout or tests were run. It identifies high-priority baseline drift to drive targeted verification and remediation.

## Phase-1 exit criteria
- Establish a reconciled, source-backed list of active Worker IDs/entrypoints, deployment configs, resource bindings and database access boundaries.
- Reconcile current README/contract/inventory contradictions without deleting historical lineage.
- Separate confirmed source state, contract state, runtime evidence and production acceptance.
- Freeze a short current architecture index with links to evidence and the next audit queue.
- No release or GREEN status until applicable gates are independently verified.

## Targeted deployment-config sample (read-only)

Selected active/config files were read from main:
- W01: `wrangler.neon.jsonc` selects `PAYLOAD_DATABASE_DRIVER=neon`, Hyperdrive, R2 assets, and service bindings. No D1 binding in the inspected file.
- W02: `wrangler.neon.jsonc` selects `W02_DATABASE_DRIVER=neon`, Hyperdrive, auth queues and cron; no D1 binding in the inspected file.
- W03: `wrangler.jsonc` selects Neon via `W03_CONTENT_READ_DRIVER=neon` and Hyperdrive.
- W04: inspected `wrangler.jsonc` shows service bindings, KV projection, queue consumer; this slice is projection infrastructure and README says business feed/search capabilities are not implemented here.
- W05: `wrangler.jsonc` has separate Hyperdrive bindings for social and governance, services, workflow/DO/cron configuration, and push delivery disabled by default.
- W06: `wrangler.neon.jsonc` uses the governance Hyperdrive binding, queue consumer, service binding and cron. This selected config contains no D1 binding; legacy fallback claims need entrypoint/config-selection verification.
- W07: `wrangler.neon.jsonc` uses finance and membership Hyperdrive bindings; renewal remains disabled by config.
- W08: `wrangler.jsonc` selects Neon and Hyperdrive, with W02 service binding.
- W10: `wrangler.jsonc` defines W07 service binding and renewal workflow, with activation disabled by var.
- W11: `wrangler.jsonc` selects Neon Hyperdrive; analytics ingest is disabled by var.

This config sample does not verify the deployed config actually selected, deployed Worker state, secret values, remote DB connection, live data, or any production operation. W09 has a migration/config exception requiring separate scoped review.

## High-priority database-contract inconsistency discovered in W02

- The W02 README and current Better Auth source/entrypoint establish Neon/PostgreSQL as the active runtime path and select `W02_DATABASE_DRIVER=neon` in `wrangler.neon.jsonc`.
- Yet selected generated PostgreSQL migration comments (`0001_role_assignments.sql` and `0003_auth_003_credentials.sql`) state “production W02 remains on D1-01” and label the files as baseline-only.
- The credential verifier targets PostgreSQL 18 and allows database target `luckread_schema` or `luckread`, with the latter described as D1-01 Neon; the verifier is not itself proof of production schema application.
- These are documentation/provenance comments and target naming contradictions, not evidence that a Cloudflare D1 runtime is active. Resolve source authority, migration admission, deployment configuration and actual Neon schema evidence before declaring W02 migration completeness.
- This contradiction is a high-priority Phase 1/Phase 2 blocker because it can cause future agents to misinterpret whether the PostgreSQL migrations are production schema authority or only rehearsal.

## W06/W09 boundary contradiction: README comparison

- W06 README explicitly states the production W06 runtime is PostgreSQL-native and no D1 compatibility bridge/fallback remains; both `wrangler.jsonc` and `wrangler.neon.jsonc` selected configs expose the Neon governance Hyperdrive binding and no D1 binding.
- W09 README still says W06 retains a D1 fallback and refers to a PostgreSQL compatibility bridge, which conflicts with W06's current README and selected W06 runtime configs. This is confirmed document drift; source code tracing is still required before modifying either authority.
- W09's `wrangler.d1-03-migrations.jsonc` is explicitly migration-only for the historic `secondary` D1 database; it is not a Worker deployment config. Its presence alone does not imply an active Worker runtime uses D1.
- W09 README and generated schema artifacts retain historical D1-03 naming for domain lineage. Do not globally rename this terminology; distinguish logical lineage from physical runtime and admitted schema authority.

Next source verification must inspect W06 AuditEvent adapter call paths, W09 schema owner admission, W05 delegation and database target/role evidence before accepting or changing the architecture contract.

## W06/W09 source-level cross-check

- W06 `audit-event-store-postgres.ts` imports and enforces W09's `assertW09AuditEventStatement` guard before constructing the PostgreSQL audit-event store. W06 store uses native PostgreSQL SELECT/INSERT statements on `audit_events`.
- W09's adapter implementation itself is an append-only SQL policy guard, but its header comment describes a D1 compatibility translator/fallback and is inconsistent with W06 current README/source. This is stale provenance text requiring correction after confirming guard tests and current CI admission.
- W05's `notification-push-endpoint-access-store-postgres.ts` performs scoped SQL against the W09-owned `notification_push_endpoints` table (recipient listing, endpoint ownership lookup, conditional token clearing); this aligns with a narrowly scoped delegation, not schema ownership.
- W09 owner reconciliation remains partial: `AuditEvent` and `NotificationPushEndpoint` have admitted schema sources; `PlatformRuntime`, `ReconciliationOperation`, and `RecoveryOperation` remain explicitly non-admitted. Do not fabricate physical tables to resolve logical ownership.
- W06/W09/W05 selected source/config cross-check is evidence from repository files only. Rehearsal workflow status and remote Neon schema/roles still require Phase 2 verification.

## W06/W09 schema-contract status conflict

- W06/W09 README and selected Wrangler configs describe PostgreSQL/Neon Hyperdrive production runtime.
- The selected W06/W09 PostgreSQL schema contracts still encode `existingProductionAuthority: Cloudflare D1` and `stagedSchemaTarget: Neon PostgreSQL`, with cutover authorization false. This status conflicts with runtime README/config descriptions and cannot be reconciled by README interpretation alone.
- W06 schema contract additionally describes AuditEvent as continuing the D1 compatibility path in this slice; this conflicts with W06 current README and PostgreSQL audit store source, which describe native PostgreSQL stores and no D1 compatibility bridge. Treat contract status and ownership narrative as stale or unresolved until actual current runtime/CI evidence is reconciled.
- PostgreSQL 18 rehearsal workflow files demonstrate disposable local rehearsal design. Their presence and contract status text alone do not establish live production schema application, remote DB role grants, current deployed revision, or data cutover.
- This is a release-blocking evidence/contract reconciliation item for the applicable database domains: resolve current production authority, admitted migration state, and deployment evidence. Do not run remote DDL or change production without explicit authorization.

## Phase 2 migration ledger / contract review (W02/W06/W09)

### W02 migration ledger
- W02 schema contract describes a fourteen-table baseline (five Better Auth core + nine admitted custom tables) and explicitly defers the L8 bootstrap migration 0011 pending change-control authority. This is a contract-level scope; it does not prove the schema currently exists remotely.
- The ten migration files 0001-0010 collectively describe the admitted custom baseline. 0011 is deliberately outside that ledger.
- All ten migration file headers in 0001-0003 still describe PostgreSQL as a schema-only staged baseline and production as D1-01. Headers in 0004-0010 use more granular staged/contracted wording, including AUTH-007 not-green gates. This further confirms wording and status divergence across the migration set.
- Migration files include PostgreSQL-specific structures (constraints, triggers, JSON checks, TIMESTAMPTZ, functions, GiST-related constraints). Their correctness requires migration rehearsal/catalog assertions; comments and file existence are insufficient.

### W06/W09 schema scope
- W06 moderation contract admits seven tables and defers Appeal; its AuditEvent scope narrative still describes D1 compatibility.
- W09 platform contract admits only two tables (AuditEvent and NotificationPushEndpoint), while its owner reconciliation explicitly defers PlatformRuntime, ReconciliationOperation and RecoveryOperation pending field/persistence/source migration admission.
- These contracts explicitly state production cutover authorization false and rehearsal-only schema evidence. Do not infer migration to production or run remote DDL.

### Phase 2 priority queue (source-only, before any remote access)
1. Reconcile W02 schema-contract title/target/status/ownership wording against current Worker runtime configs, current canonical migration ledger and release/cutover evidence. Keep L8 0011 deferred.
2. Reconcile W06 AuditEvent owner/compatibility narrative and schema admission contract against current native PostgreSQL store and W09 guard.
3. Reconcile W09 contract and owner ledger so admitted/deferred entities are explicit, without generating missing tables from logical ownership.
4. Verify all schema generation scripts deterministic and migration ordering; inspect trigger/constraint/index semantics, rollback and repeat-run safety on disposable PostgreSQL only.
5. Confirm actual Neon project/branch and deployed database identity before any live catalog inspection. No Neon project was positively identified as Luckread in this review; a visible Neon project list entry was not matched to Luckread and was not accessed.

Evidence limitation: this phase reviewed repository contract JSON and selected SQL headers/source only. It did not inspect a confirmed Luckread Neon project, remote schema, role grants, deployment state or business data.

## Phase 2 follow-up: migration generator inspection

A targeted inspection of nine W02 PostgreSQL migration generator entrypoints (role assignments, AUTH-003, AUTH-013, AUTH-015, AUTH-010, AUTH-007 factor lifecycle, username-change state, AUTH-007 publication journal, AUTH-007 operation receipts) confirms these scripts reference explicit contract/source files and output fixed numbered SQL artifacts. Several scripts also visibly include validation/assertion logic in their entrypoints. This is encouraging source structure, but inspection of entrypoint excerpts alone does not establish deterministic generation, full contract validation, safe reruns, or successful tests.

### Newly scoped verification tasks
- Execute generators in an isolated checkout/rehearsal environment and compare generated output against checked-in artifacts (byte-for-byte or documented normalization).
- Review each generator in full for contract drift checks, output side effects, and fail-closed behavior.
- Test SQL replay/idempotency and failure/rollback behavior in disposable PostgreSQL 18; particularly conditional DDL, triggers, extension setup, and cross-migration dependencies.
- Confirm that migration 0011 is excluded from every shared ledger, verifier and deployment workflow unless separately approved.
- Do not treat static script inspection as validation results. No generator or database test was executed in this turn.

## Phase 2: SQL/runtime alignment findings from full selected migrations

### Findings (source-level, not runtime-verified)

**Finding DB-A1 — MFA receipt boolean representation is deliberately integer-coded.** `0010_auth_007_mfa_operation_receipts.sql` stores `is_challenge` as INTEGER with a 0/1 CHECK; the PostgreSQL store and verifier also explicitly map booleans to 0/1 and numeric comparison. This appears internally aligned in the selected SQL/store/verifier, so do not convert it to BOOLEAN without checking the contract and all adapters. It remains a compatibility-sensitive choice.

**Finding DB-A2 — Username normalization boundary needs consistency proof.** Migration `0008` syncs `auth_identities.username_normalized` using `lower(NEW.username)` and the literal normalization version `unicode-nfc-casefold-v1`, and reservation guards compare `lower(NEW.username)` with stored normalized names. The code advertises a Unicode normalization/casefold version but this selected trigger path uses PostgreSQL lower() alone. This is a source-level concern requiring cross-check against application normalization, generated SQL and edge-case rehearsal (Unicode casefold/NFC); do not label it a proven exploit or change it without a deterministic strategy.

**Finding DB-A3 — Username prior-name reservation guard concurrency needs rehearsal.** The `BEFORE INSERT/UPDATE` trigger checks an existing reservation with `EXISTS`, while the migration does not visibly add a unique/exclusion constraint over active reservation name+expiry. Concurrent writers could race past a plain predicate check under default isolation. The username application path uses a user-row lock, but it is not evident from this selected trigger alone that cross-user reservation claims serialize. Confirm whether additional source/store locking or constraints address this; test two-user simultaneous claims.

**Finding DB-A4 — MFA lifecycle triggers mutate user and session rows.** Migration 0007 installs edge-triggered MFA enable/disable triggers that write enrollment metadata and delete sessions. Confirm the official Better Auth update path, user-row trigger recursion safety, rollback behavior, and session deletion consistency in isolated PostgreSQL tests. Static reading suggests the metadata UPDATE does not update `two_factor_enabled`, avoiding direct recursive edge trigger activation, but no execution evidence exists.

**Finding DB-A5 — Verifiers are target-sensitive and must only run against an isolated empty rehearsal database.** The selected MFA receipts verifier explicitly requires PostgreSQL 18 and an empty table before probes; username-state verifier checks empty baseline data. Treat these as fixture/rehearsal scripts, not production-health checks. Before execution, confirm connection target, branch, emptiness, isolation and cleanup/transaction behavior. No verifier was executed here.

### Proposed Phase 2 remediation/rehearsal gates
- Unicode normalization parity test matrix for NFC/NFD, casefold expansion, non-ASCII identifiers and concurrent prior-name reservation claims across two distinct user IDs.
- MFA enable/disable transition tests with pre-existing sessions, nested trigger updates, transaction rollback, and repeated same-state updates.
- Verify append-only/outbox journal semantics and receipt idempotency against application store tests and PostgreSQL 18 disposable fixtures.
- Validate extension privilege requirement and exclusion-constraint behavior for `role_assignments` in the actual least-privileged migration role, in disposable PostgreSQL.
- Confirm all verifier scripts have explicit cleanup/rollback and fail safely when the baseline is not empty.

No live database writes, DDL, generator execution or rehearsal test was performed.

## Phase 2: Verifier and generator behavior review

### DB-A6 — Username verifier is sequential, not a concurrency proof
The selected username PostgreSQL verifier requires PostgreSQL 18, checks the target database and empty user/identity/state baseline, runs synthetic inserts/guards in a transaction, then rolls back and verifies the tables remain empty. Its demonstrated probes cover active reservation blocking and expiry/reuse sequentially; this does not establish safety under concurrent cross-user claims, Unicode normalization equivalence, isolation anomalies, or runtime API parity. Treat the verifier PASS report (if actually executed) as narrow schema-rehearsal evidence only.

### DB-A7 — MFA receipt verifier has explicit rollback and negative probes
The selected receipt verifier checks target/version and baseline emptiness, performs synthetic receipt lifecycle/constraint probes including malformed JSON and invalid values, then rolls back and verifies the table is empty. It is a disposable baseline verifier and should never be pointed at a non-empty/live DB. No execution evidence was obtained during this audit.

### DB-A8 — Generator validation is source-token cross-checking, not compiler/runtime validation
The inspected receipt generator checks selected tokens and vocabulary against migration/runtime/reconciler/contracts, then writes generated SQL to a fixed path. This is useful drift detection but token-presence validation cannot prove SQL syntax, semantic equivalence, deterministic output under differing environments, safe reruns, or runtime behavior. Output path side effects and reproducibility still need disposable execution and hash/diff tests.

### DB-A9 — Username verifier demonstrates intended trigger coverage but no concurrency/Unicode probes
The verifier's synthetic lifecycle probes exercise reservation blocking, expired reservation reuse, username projection synchronization and integrity constraints within a rollback transaction. Its source does not visibly include simultaneous writers or Unicode normalization test vectors. The generator emits the same lower(username) projection/reservation logic seen in migration 0008, so DB-A2/DB-A3 remain open rather than resolved.

### Phase 2 evidence and next gate
The selected generator/verifier source inspection narrows test design but cannot be promoted to runtime GREEN. The immediate acceptance gate is a safe PostgreSQL 18 disposable environment with controlled connection target and baseline, executing the generators twice and comparing output hashes, running verifier/rehearsal suites, and collecting concurrent/Unicode tests. No execution, production access, deployment, or database write occurred in this turn.
