# Entity → Persistence → Worker audit: AUTH-003 and inventory drift

Date: 2026-11-30
Repository ref: `remediation/dto-probe-ci-20261130`
Disposition: `NOT_GREEN`

## 1. Executed evidence

The latest GitHub Actions run at https://github.com/wanghuinet/luckread/actions/runs/46345418636 executed:
- DTO helper regression test: PASS
- Recursive OpenAPI schema inventory: PASS
- DTO/OpenAPI structural reconciliation: PASS (`STRUCTURAL_ONLY`)
- Entity/Persistence cross-inventory audit: PASS as a report generator, disposition `NOT_GREEN`

The audit output reports 19 catalog entities, 19 field-contract records, 16 implementation-evidence records, 13 persistence-inventory records and 6 feature-persistence mappings. The latest result reports complete row coverage: 19 catalog entities, 19 field-contract rows, 19 implementation-evidence rows and 19 persistence-inventory rows. The audit reports zero missing evidence rows, zero missing persistence rows, zero missing source paths and zero stale D1 adapter labels. Six previously omitted implementation-evidence rows and persistence rows were added as explicitly BLOCKED / NOT_VERIFIED rather than promoted.

## 2. Confirmed AUTH-003 source state

The current W02 configuration selects `W02_DATABASE_DRIVER=neon` and binds Hyperdrive. `workers/W02-identity/src/neon/runtime.ts` rejects any driver other than Neon and composes the current PostgreSQL stores. The W02 entrypoint obtains this runtime before dispatching routes.

The current tree contains:
- AUTH-003 Neon schema migration: `workers/W02-identity/src/neon-postgres-migrations/0003_auth_003_credentials.sql`
- Schema generator: `workers/W02-identity/scripts/neon/generate-auth003-credentials-postgres-migration.mjs`
- PostgreSQL schema verifier: `workers/W02-identity/scripts/neon/verify-auth003-credentials-postgres-schema.mjs`

The current tree does **not** contain the previously cited AUTH-003 runtime files:
- `workers/W02-identity/src/credentials/credential-add.ts`
- `workers/W02-identity/src/credentials/credential-list.ts`
- `workers/W02-identity/src/credentials/credential-lifecycle.ts`

The current W02 entrypoint/runtime composition also has no AUTH-003 credential Store adapter or List/Add/Replace/Remove route wiring. The current session list/revoke/logout implementation paths are present and have now been reconciled in the session evidence record. The old identity materializer path is still absent; the current tree contains registration rollback and email-verification activation code, not an evidenced replacement materializer. The API contract defines those four operations, while its `evidenceStatus` marks persistence, runtime, integration, security E2E and Mapping 0 as `MISSING`.

Therefore the historical D1 rehearsal links cannot be used as evidence that the current Neon W02 source implements or deploys AUTH-003 CRUD. This does not assert that Better Auth's core sign-in credential handling is absent; the gap is specifically the contracted AUTH-003 credential-management resource API and its identity/credential entity lifecycle.

## 3. Corrections made

- Downgraded `ENT-CREDENTIAL` implementation evidence from `IMPLEMENTED` to `BLOCKED`; removed nonexistent source paths from current implementation references.
- Downgraded `ENT-CREDENTIAL` persistence inventory from `VERIFIED` to `NOT_VERIFIED`.
- Downgraded `ENT-IDENTITY` implementation evidence to `BLOCKED` because its historical registration materializer path is absent from the current source tree; the Neon migration is schema-only.
- Replaced the deleted `ENT-SESSION` source path with the current W02 session list/revoke/logout handlers, stores and Neon adapters; retained a blocker for the unresolved W01/W02 physical session mapping.
- Reconciled the remaining W02/W05/W06/W07 adapter labels against their actual Neon Hyperdrive runtime files and Worker configs. This corrects technology labels only; it does not claim database data migration or runtime rollout.
- Replaced its stale D1 adapter claim with the current Neon schema-only baseline and explicit missing CRUD runtime statement.
- Updated the AUTH-003 PostgreSQL migration generator and generated SQL header. The old header incorrectly said production W02 remained on D1-01, which conflicts with the current Neon-only W02 runtime.
- Added a CI deterministic-generation check so generator output must match the committed migration.

No production migration was applied, no database rows were modified, no D1/Neon data was backfilled, and no runtime behavior was claimed as fixed.

## 4. Entity rows added with explicit blocked / unverified disposition

- `ENT-CONSENT`: no physical table or migration is authorized yet by PRIV-002; inventory records `NOT_VERIFIED` and no binding.
- `ENT-MFA-FACTOR`: W02 Better Auth factor stores and Neon candidate migrations are present; the AUTH-007 contract still carries D1-01 authority and Neon parity/readback remains unadmitted.
- `ENT-ORDER`, `ENT-ORDER-LINE`, `ENT-PAYMENT`: W07 Neon finance migration candidates and handler sources are referenced, but their persistence contracts record the D1-04 migration as not applied / remote runtime evidence outstanding.
- `ENT-SOCIAL-FOLLOW`: W05 Neon runtime and candidate schema are referenced; historical D1-02 migration execution is not proof of Neon schema deployment or current Neon runtime parity.
- `ENT-MODERATION-CASE`, `ENT-MODERATION-DECISION`: W06 handler and Neon database runtime sources are recorded, but schema/column mapping and runtime admission remain blocked.
- These rows make the inventory complete as a register, not complete as an implementation. The five remaining entity-level gates remain NOT_GREEN.

## 5. Latest cross-inventory status

- Entity catalog: 19 records; field contracts: 19.
- Implementation evidence: 19 records (8 CONTRACT_ONLY, 6 BLOCKED, 5 IMPLEMENTED).
- Persistence inventory: 19 records; 16 remain `NOT_VERIFIED`.
- Feature → Entity → Persistence registry: 6 records.
- Missing implementation-evidence rows: 0.
- Missing persistence-inventory rows: 0.
- Missing implementation source paths: 0.
- Stale D1 adapter labels: 0. This corrects adapter descriptions only; it does not prove all physical data has been migrated from D1 to Neon.
- `ENT-CONSENT` now has an explicit no-physical-binding row, because its contract does not authorize a table or migration.
- The six newly added entity records remain explicitly blocked or not verified. Full entity persistence and Mapping 0 disposition remains `NOT_GREEN`.

## 6. Remaining work / gate

1. Implement or explicitly defer AUTH-003 List/Add/Replace/Remove in W02 Neon runtime, with self-scope, authorization-before-mutation, idempotency, normalization, uniqueness race handling and safe last-login-method protection.
2. Resolve the 16 unverified persistence rows against actual Neon schema readback, applied migrations, current Worker runtime and data backfill evidence; do not equate schema candidate files with deployed schema.
3. Add current-source unit/integration tests and Neon schema/runtime rehearsals; retain exact commit provenance.
4. Reconcile `ENT-IDENTITY` production materialization before promoting `ENT-CREDENTIAL`.
5. Maintain explicit evidence rows for all entities; close blocked implementation gaps without inventing persistence mappings.
6. Reconcile each Worker's physical migration/backfill evidence against its current Neon runtime, including historical D1 domains and schema candidate migrations.
7. Keep entity catalog, persistence inventory, Feature Registry and Mapping 0 `NOT_GREEN` until all independent gates pass.

## 7. Non-goals of this change

This change does not implement AUTH-003 credential CRUD, alter Better Auth core, mutate Payload core, change production infrastructure, execute database migrations, or merge any PR.
