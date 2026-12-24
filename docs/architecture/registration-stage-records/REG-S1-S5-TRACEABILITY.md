# REG-S1–REG-S5 Contract Traceability and Evidence Reconciliation

- Contract: `docs/architecture/AUTH-REGISTRATION-DIRECT-TO-W02-CONTRACT.md`
- Governing sequence: §16.20.1
- Audit baseline: main `be37286929e334d92111f218f3d0fe218ba2da43`
- Scope: source/PR/CI evidence reconciliation only; no production runtime or data changes.
- Rule: merged code and green historical CI are not, by themselves, proof of environment/runtime acceptance.

## Executive result

| Stage | Contract | Implementation evidence | Stage disposition | Main unresolved evidence |
|---|---|---|---|---|
| REG-S1 | §15.1 inventory | Partial inventory in #2649 and subsequent implementation PRs | IN_PROGRESS | Complete deployed caller, reader, schema, migration and registry crosswalk |
| REG-S2 | §15.2 W02 authority | #2649 and #2692; W02 coordinator, consent, recovery and PG18 tests | IN_PROGRESS pending consolidated verification | Same-branch full route/policy/concurrency/recovery traceability after S1 reconciliation |
| REG-S3 | §15.3, §16.19, §16.21 | W02 risk, Turnstile, resend-budget, client and adversarial code; user-confirmed production manual registration/mail acceptance | IN_PROGRESS | Automated deployed-boundary replay/concurrency/fault evidence; support/recovery ownership and exercise; independent security review; independent D1-01 remote-runner review; provider webhook operational evidence where required |
| REG-S4 | §15.4 | #2652 W01 thin proxy; #2653 UI token flow; user-confirmed W01→W02 registration and verification-email runtime acceptance | IN_PROGRESS | Complete deployed/external caller inventory; exact deployed build/source parity; end-to-end ingress concurrency and regression evidence |
| REG-S5 | §15.5 | #2692/#2693; 17 exact-head workflows successful | VERIFIED | No S5 blocker; historical outbox and Payload Users compatibility cleanup explicitly deferred to separately governed migration |

## Contract-to-code mapping

### REG-S1 — §15.1 baseline and ownership lock

| Requirement | Evidence | Status |
|---|---|---|
| Canonical public registration ingress | `workers/W01-payload/src/app/auth/register/route.ts` | IMPLEMENTED |
| Raw Better Auth signup and verification-send not public | `workers/W01-payload/src/app/api/auth/[...segments]/route.ts`; deny-by-default endpoint map | IMPLEMENTED |
| W02 terminal command | `workers/W02-identity/src/auth/registration-operation-route.ts` | IMPLEMENTED |
| W02 operation state and recovery | `workers/W02-identity/src/neon/registration-operation-command.ts`; `registration-operation-postgres.ts` | IMPLEMENTED |
| Content author identity | `workers/W03-content/src/index.ts`; W05 social principal-bound writes | IMPLEMENTED |
| Legacy Payload Users / historical outbox readers | `workers/W01-payload/src/collections/Users.ts`; historical outbox schema/store | RETAINED; reader inventory incomplete |
| All App/H5/Web/external callers | Historical route/PR evidence; no complete deployed caller ledger | NOT VERIFIED |
| Migration, retention and registry ownership crosswalk | PR #2649 and #2692 provide partial evidence; no complete current-main matrix | NOT VERIFIED |

REG-S1 is not complete merely because the target architecture is visible in code. The contract requires all routes, tables, migrations, bindings, writers, readers and tests to be mapped with exact paths and owners.

### REG-S2 — §15.2 W02 registration authority

| Requirement | Evidence | Status |
|---|---|---|
| Fenced registration operation command | #2649 merge `f1e8bc6737b57b88e0f2d4c6a50a453acc63020a`; W02 command route/store | IMPLEMENTED |
| Better Auth identity materialization and recovery | #2649 and #2692; command/prepare/route tests | IMPLEMENTED |
| Durable W02 consent evidence | W02 consent writer and recovery path; PG18 tests in #2692 evidence | IMPLEMENTED |
| Replay, lease fencing and uncertain-commit recovery | W02 command/PostgreSQL tests and #2692 exact-head checks | IMPLEMENTED |
| No registration-time W01 profile projection | #2692 merge `85ff8ee7fdfa56bbe8160c952953e139b84d3171` | VERIFIED as REG-S5 scope |
| Consolidated exact-head final acceptance | No final S1–S7 acceptance head yet | NOT VERIFIED |
| Durable identity journal survives lease expiry and new-owner takeover | PR #2701 exact head `d14036697e88f3ad5ca98f9264dd49732124124a`; merged `732fd5f0a331091a2c11cac1a5f8391f30fd6b19` | VERIFIED for disposable PostgreSQL 18 lease takeover; production recovery remains NOT VERIFIED |


REG-S2's core code is present. This record does not promote the entire stage to VERIFIED because the complete S1 inventory and consolidated exact-head acceptance are still outstanding.

### REG-S3 — §15.3, §16.19 and §16.21

Existing stage record: `REG-S3-ANTI-ABUSE.yaml`.

Code-side evidence already recorded includes W02 server-side Turnstile, registration risk decisions, trusted-IP/rate-limit integration, resend budgets, signed Resend suppression webhook, Web/native challenge integration, and adversarial tests. Local disposable PostgreSQL 18 rehearsals are recorded; they are not remote Neon or staging runtime proof.

Current release blockers remain:
- user-confirmed PASS: Turnstile public-key configuration and browser challenge; do not retain this as an open blocker unless a concrete regression is found;
- named support/recovery owner and exercised false-positive recovery remain open;
- independent security review;
- independent D1-01 remote-runner/schema review (the recorded source snapshot is verified, but the reviewer independence gate is not);
- provider webhook subscription/secret and operational alert/runbook evidence where required by the V1 gate.

No advanced device fingerprinting project is added as a new V1 blocker.

### REG-S4 — §15.4 W01 ingress

Existing stage record: `REG-S4-W01-INGRESS.yaml`.

- #2652 merged W01 registration as a bounded proxy to W02 through the existing service binding.
- #2653 merged accessible Turnstile token collection and forwarding from the registration UI.
- The user has confirmed PASS for browser registration through W01→W02 identity creation and real verification-email delivery, link completion, and resend. This user-confirmed manual evidence supersedes the earlier claim that W01→W02 runtime proof is wholly absent; it does not prove deployed concurrency, provider-fault recovery, external callers, or full regression.
- The exact-head tests in PR #2694 also exposed a stale pre-REG-S5 assertion in the existing W01 Better Auth boundary test; that assertion is being corrected in the active REG-S6 PR, not by changing runtime behavior.

### REG-S5 — §15.5 stable author-ID linkage

Existing stage record: `REG-S5-AUTHOR-ID-LINKAGE.yaml`.

- PR #2692 merged as `85ff8ee7fdfa56bbe8160c952953e139b84d3171`; tested head `59a27f1ade89a586479c85c17d9ff84545ae516c`.
- 17 workflows associated with the exact PR head completed successfully.
- W02 no longer constructs registration profile projection payloads or emits registration profile-projection events.
- W03/W05 use trusted W02 principal IDs for content/social authorship.
- Existing Payload Users mapping and historical outbox schema/data remain read-only/legacy compatibility and are not deleted by REG-S5.

REG-S5 remains VERIFIED. Its deferred compatibility cleanup is not an S5 defect.

## Contract metadata discrepancy

The current main contract file header still declares `Status: PROPOSED` and `Version: 1.0.0`, while its appended §16.20 protocol defines the v2.0.0 REG-S0–REG-S8 sequence and the current S3/S4/S1/S2 stage records identify contract version 2.0.0. This audit does not silently rewrite the contract's governance status or version. The contract owner must reconcile the canonical header/version and the corresponding stage-record metadata before final acceptance.

## Evidence limitations and next actions

1. Complete REG-S1 caller/reader/schema/migration/registry inventory from current source and any approved deployed evidence.
2. Reconcile REG-S2 exact tests, route, consent and recovery evidence against the completed S1 inventory; create no duplicate implementation.
3. Close only actual source/test defects found in the consolidated traceability pass.
4. Continue REG-S6 against the zero-legacy-data decision: W01 persistence/rehearsal source is already removed; do not import or replay old business data. Keep immutable schema migration history.
5. Execute REG-S7's full exact-head acceptance suite after S6.
6. Execute REG-S8 independent security review and non-waivable V1 release gates. Public registration remains closed until REG-S8 and separately authorized production cutover.

## Safety

This reconciliation authorizes repository documentation and non-production code/test corrections only. It does not authorize production DDL/DML, secret/configuration changes, Worker deployment, traffic cutover, DNS/WAF changes, legacy production route retirement, or public registration opening.


## Supplemental source-level caller and legacy endpoint inventory

Audited against main after PR #2694 and PR #2695 were merged. This is source-level evidence only; it does not prove the absence of external or deployed callers.

| Surface | Exact path | Current source finding | S1/S6 disposition |
|---|---|---|---|
| Canonical public ingress | `workers/W01-payload/src/app/auth/register/route.ts` | W01 forwards bounded registration requests to W02 `POST /internal/auth/registration/execute` through the existing `W02_AUTH` service binding. | ACTIVE canonical path |
| Terminal W02 command | `workers/W02-identity/src/index.ts`; `workers/W02-identity/src/auth/registration-operation-route.ts` | W02 routes `/internal/auth/registration/execute` to `handleRegistrationOperationRequest`; the handler validates W01 caller/version and invokes the fenced coordinator. | ACTIVE authority |
| Old prepare helper | `workers/W01-payload/src/auth/w02-session-client.ts` | Exports `prepareRegistrationIdentity`, which calls W02 `/internal/auth/registration/prepare`. Repository code search found the definition and test references, but no production invocation in the indexed default-branch results. | LEGACY helper; caller absence in repository is not deployed proof |
| Old recover helper | `workers/W01-payload/src/auth/w02-session-client.ts` | Exports `recoverExistingRegistrationIdentity`, which calls W02 `/internal/auth/registration/recover-existing`. Repository code search found the definition and tests, but no production invocation in indexed default-branch results. | LEGACY helper; retain pending full caller/deployment inventory |
| Old W02 endpoints | `workers/W02-identity/src/index.ts` | PR #2737 removes `/prepare`, `/recover-existing`, `/identity-confirmation`, and `/rollback`; canonical registration is W01 thin ingress to W02 `POST /internal/auth/registration/execute`. | SOURCE REMOVED; exact-head CI/deployment pending |
| Old W01 persistence module | `workers/W01-payload/src/auth/registration-persistence.ts` | Deleted with its isolated rehearsal; W01 ingress only forwards the bounded request to W02. | SOURCE REMOVED; W01 bundle deployment pending |
| Rehearsal dependency | `workers/W01-payload/scripts/neon/rehearse-auth001-registration-neon-postgres-runtime.mjs` | Deleted; canonical recovery and consent recovery are tested by W02-owned runtime rehearsals. | RETIRED |
| Workflow/migration references | `contracts/database/neon-d1-01-migration-manifest.v1.json`; `.github/workflows/neon-d1-01-migration-ledger.yml`; `.github/workflows/neon-w01-payload-postgres-runtime-rehearsal.yml`; `.github/workflows/neon-d1-01-full-local-rehearsal.yml` | Continue to reference the legacy module and its migrations/evidence. | Must be reconciled before deletion |
| Historical envelope/outbox | `auth_registration_envelopes`; `auth_registration_projection_outbox` | Production envelope table was read-only verified empty; outbox table absent. W02 order 860 now drops the envelope table after W02 schema prerequisites. | DROP MIGRATION ADDED; PRODUCTION APPLY PENDING |

### Evidence boundary

- Repository source search is evidence of references visible on the current default branch only.
- It does not prove H5/Web builds, old mobile binaries, external clients, deployed Worker versions, scheduled workflows, operator scripts or rollback tooling no longer call legacy endpoints.
- The old W02 routes must not be removed and the W01 persistence module must not be deleted until that deployed-caller inventory and reader/retention reconciliation are accepted.
- No production runtime, data, secret, binding, route or traffic was changed in this supplemental audit.


## Supplemental S1/S2 consent persistence ownership and semantic reconciliation

| Concern | Current evidence | Gap / disposition |
|---|---|---|
| Logical entity | `ENT-CONSENT` in `contracts/entity/PRIV-002-consent-field-contract.v1.json` | Contracted entity; runtime and physical persistence verification remain separate |
| Physical table | `public.consents` created by W01 migration order 760 | Historical migration ownership is W01 |
| Current registration writer | `workers/W02-identity/src/neon/registration-consent-postgres.ts` | W02 writer inserts/reads the existing table in its own transaction |
| W02 command caller | `workers/W02-identity/src/auth/registration-operation-route.ts` | Calls the consent writer after Better Auth identity preparation within the fenced operation |
| Migration registry | `contracts/database/neon-d1-01-migration-manifest.v1.json` entry `D1-01-W01-AUTH-001-REGISTRATION-BATCH-0001`, order 760 | No explicit reviewed ownership-transfer/migration-stewardship record found in the current stage evidence |
| W02 operation schema | `workers/W02-identity/src/neon-postgres-migrations/0012_auth_registration_authority.sql`, manifest order 800 | W02-owned registration operation/outbox schema is separately registered |
| Consent transaction/recovery semantics | PRIV-002 persistence contract says same authoritative registration transaction; `AUTH-REGISTRATION-W02-TERMINAL-AUTHORITY-DECISION.md` §4 admits a durable recoverable state-machine fallback if shared Neon transaction cannot be proven | Current W02 consent writer uses its own transaction; coordinator tests preserve materialized identity for consent recovery. Verify fallback/reconciliation evidence; do not claim SQL atomicity |
| Identity journal ordering | `registration-operation-command.ts`; PR #2699 merge `9352b6d5e1d1c48ba71af6bc23321dd93b40f4f9` | W02 subject ID is journaled under the active fencing lease before the separate consent transaction; consent failure leaves a durable `IDENTITY_CREATED` recovery target; coordinator test and exact-head CI passed | VERIFIED_FOR_CODE_AND_COORDINATOR_TEST |
| Lost consent acknowledgement recovery | PR #2700 merge `02871133b32d3e02969e238b2c76bfc8f9c0667b`; `registration-operation-command.test.ts` | Coordinator test models a committed consent write whose acknowledgement is lost, then retries under generation 2 from `IDENTITY_CREATED`; it asserts the same journaled W02 subject is reused and completion follows successful idempotent consent retry; exact-head CI passed | VERIFIED_FOR_COORDINATOR_TEST |

**S1/S2 disposition:** The genuine unresolved issue is the logical-owner versus historical-migration-steward crosswalk for `public.consents`, plus verification that the W02 recovery model satisfies the already-admitted fallback in `AUTH-REGISTRATION-W02-TERMINAL-AUTHORITY-DECISION.md` §4. That decision explicitly permits a durable recoverable state machine if a shared Neon transaction cannot be proven; therefore this audit does not claim that separate transactions are automatically a contract violation. The current tests demonstrate identity preservation on consent failure, but a complete reconciliation/acceptance proof is still needed. Do not move/recreate the table, rewrite applied migration history, or delete W01 compatibility code.
### REG-S2 — exact 31-row production-prefix reconstruction and append-only PostgreSQL 18 resume (2026-12-22)

- PR #2724 merged as `e2dbc242132b4819a88131ecff2ae85867012e30`; exact tested source head `2f314825f3e7e877330fa43f999389a610fefacd`.
- Workflow run `50939350930` — **Neon D1-01 Full Local PostgreSQL 18 Rehearsal — success**; evidence artifact `17496683238`.
- First invocation of the official `scripts/neon/run-schema-migrations.mjs --local-only --stop-after-order=770` reconstructed the exact 31-entry prefix on disposable PostgreSQL 18.6. It recorded 31 rows and stopped at order 770 / `D1-01-W07-RENEWAL-CYCLE-APPLICATIONS-0015`.
- The same database was then passed to the official runner again without a stop flag or reset. The runner validated the existing prefix, did not replay it, appended orders 780, 790, 800, 810, 820, 830, 840 and 850, and finished with 39 verified ledger rows.
- Final combined schema verifier: 71 tables, 36 foreign keys, zero cross-owner foreign keys, zero business-table rows and exactly one Payload migration record. W02 registration-operation schema verification and risk-decision fencing runtime rehearsal passed.
- The `--stop-after-order` flag is local-only; unit tests reject it in remote mode, for malformed/duplicate values and for any order not present in the manifest. Remote-runner guard checks passed and the remote apply job was skipped.
- Scope boundary: this reconstructs the 31-row prefix from committed artifacts on a fresh disposable PostgreSQL 18 database. It is not a production branch clone or a live production migration; grants, production rollback, deployed Worker/App/H5/Web runtime, Turnstile and email provider behavior remain unverified.
- No Neon connection, production DDL/DML, data import, Worker deployment, secret/config mutation or traffic cutover occurred.
- Disposition: exact local prefix-resume behavior is verified; keep REG-S1/S2 IN_PROGRESS and remote apply blocked pending production grants/rollback, deployed runtime acceptance, independent review and explicit production authorization.

### REG-S1 — production D1-01 ledger prefix reconciled (2026-12-22)

- Read-only comparison of the production ledger against the current 39-entry manifest checksum artifact from workflow run `50932785280` found **31/31 exact artifact checksum matches**, **31/31 exact manifest-entry checksum matches**, **31/31 ordered ID/order matches**, and **31/31 owner/kind/database/runner metadata matches**. Missing rows, checksum drift, and order mismatches were all zero.
- Production is therefore an exact ordered manifest prefix through order 770; prefix drift is no longer an evidenced blocker. Orders 780 and 800–850 remain unapplied.
- The full local PostgreSQL 18 exact-manifest rehearsal is recorded in REG-S2. Neither that rehearsal nor this SELECT-only prefix check authorizes remote migration apply.
- No production DDL/DML, deployment, secret read or traffic change occurred.
### REG-S1/S2 — production consent schema and reader crosswalk (2026-12-22)

- Read-only production catalog inspection found `public.consents` has 16 columns and 14 indexes, with zero rows. Its only table constraint is the primary key; there are no CHECK, FK, additional UNIQUE constraints, non-internal triggers, RLS policies or dependent views. The catalog therefore proves physical shape/index presence, not database-enforced consent immutability, legal state transitions, subject referential integrity or retention enforcement.
- Current-main source references identify W02's `registration-consent-postgres.ts`, wired by W02 runtime and registration command, as the current registration writer. The old W01 `registration-persistence.ts` and its isolated rehearsal harness were subsequently removed by the merged REG-S6 source-retirement change; this earlier inventory statement is superseded. W08 only verifies table presence; media E2E uses it for synthetic-fixture cleanup.
- This is source-level inventory only. Deployed/external readers and rollback binaries remain unknown; no old helper or route is deleted.
- Ownership is split across layers: W02 current logical registration writer; W01 historical migration author/manifest owner at order 760; `neondb_owner` physical PostgreSQL owner; `luckread_runtime` shared DML role. Shared ACL does not prove logical ownership or migration stewardship transfer. No transfer is approved by this evidence PR.
- Next required work: reviewed ownership/lifecycle/rollback crosswalk; design and disposable PostgreSQL tests for DB-level consent semantic enforcement; retention/erasure workflow evidence; deployed/external reader inventory.
- Safety: SELECT-only catalog/count queries. No consent values, grants, schema, secrets, Worker deployment or production data were changed.
### REG-S2 — separate-process consent commit-acknowledgement recovery (2026-12-22)

- PR #2718 merged as `2ca9c4fd7195e4cd03fb8df6766e7df437bda963`; exact tested head `9483f6fd852eb646955ef46bae7cc4661ed84e32`; full local PostgreSQL 18 workflow `50935154928` succeeded.
- The first independent Node process created and journaled one synthetic W02 identity, then committed Consent in a real PostgreSQL transaction. The test client deliberately dropped the successful COMMIT acknowledgement after the server-side commit, and the process exited while the durable operation remained `IDENTITY_CREATED`.
- A second independent Node process took over the expired lease as generation 2, reused the exact journaled identity ID, retried the same Consent record idempotently, and completed the operation. Assertions: one user, one consent, stable identity ID, final `COMPLETED`, generation 2.
- This closes the disposable-PG18 process restart and post-server-COMMIT acknowledgement-loss test gap. It does not simulate network packet/socket loss and does not prove production runtime recovery or operational reconciliation.
- The test runs only in the full manifest rehearsal after W01 order 760 has created `public.consents`; the W02-only schema workflow safely reports SKIPPED for this scenario because it intentionally omits W01 historical schema.
- No Neon connection, production DDL/DML, Worker deployment, secret/config mutation or traffic cutover occurred.
### REG-S1/S2/S6 — consent logical authority and migration provenance decision (2026-12-22)

- Decision: `docs/architecture/AUTH-REGISTRATION-CONSENT-OWNERSHIP-DECISION.md` aligns the existing W02 registration contract with the historical database facts. W02 is the canonical logical writer for `ACCOUNT_REGISTRATION` consent; W01 remains the immutable author of historical migration order 760; future registration-consent schema changes are W02-owned append-only migrations.
- This does not transfer PostgreSQL object ownership (`neondb_owner`) or change the shared `luckread_runtime` DML ACL. Per-Worker database-principal isolation is not established.
- The old `AUTH-001-stale-reservation-recovery-contract.v1.json` is retained as historical compatibility evidence for the former W01 implementation and does not override the newer W02 registration contract.
- The decision does not claim the wider PRIV-002 withdrawal/legal-hold/retention/erasure lifecycle is implemented. Deployed/external readers, rollback clients, semantic DB enforcement and production runtime acceptance remain open.
- No historical migration rewrite, table move, grant, DDL/DML, secret/config change, deployment or traffic cutover occurred.
### REG-S1/S4/S6 — production public registration path traffic and 503 evidence (2026-12-22)

- Read-only Cloudflare GraphQL adaptive HTTP analytics for `luckread.com` show `api.luckread.com /v1/auth/register` with 30-day group counts of 20 status-204 and 10 status-503; the recent 7-day query showed 6 status-204 and 6 status-503. These are adaptive analytics counts, not guaranteed exact unsampled request totals. The query did not expose HTTP method or caller identity.
- The non-canonical `/api/v1/auth/register` path also had status-405 group counts across `luckread.com` (13), `api.luckread.com` (7), `www.luckread.com` (5), `mp.luckread.com` (4), and `sso.luckread.com` (2). These may be probes or clients using an incorrect path/method; no legitimacy conclusion is drawn.
- Cloudflare deployment metadata shows active W01 version 152 (created 2026-12-17) and W02 version 61 (created 2026-12-16), both predating W02 authority PR #2649 and W01 ingress PR #2652 merges on 2026-12-20. The merged repository source is therefore not deployed-source parity evidence.
- W01 observability settings are null and Logpush is false; W02 observability/log persistence is enabled. The account has no Log Explorer datasets and the zone Log Explorer API reports missing entitlement. No raw Worker logs, request bodies, query strings, cookies, IPs, user-agent strings or identity data were read.
- The 503 cause is unknown; current evidence cannot distinguish rate-limit binding failure, missing W02 service binding, upstream W02 response or another error branch. Preserve W01 ingress and rollback artifacts. Do not retire legacy paths or change production observability/configuration/deployment without explicit approval.
- No production Worker, database, binding, secret, configuration or traffic was changed.
### REG-S1/S2/S4/S6 — active production Worker bundle parity check (2026-12-22)

- Read-only Cloudflare Workers Versions API retrieval of active W01 version 152 (`f9ebe6e7-86a0-48e5-82e4-9ca7a7b35b00`) and W02 version 61 (`f8166b40-2838-423a-b078-8eca420ca116`), followed by in-memory marker scanning of their downloaded modules.
- W01 active bundle contains `W02_AUTH`, `/internal/auth/registration/prepare`, `auth_registration_envelopes`, and `AUTH_REGISTER_LIMITER`; it does not contain `/internal/auth/registration/execute`, `auth_registration_operations`, or the current `REGISTRATION_BODY_TOO_LARGE` marker.
- W02 active bundle contains `/internal/auth/registration/prepare`, `/internal/auth/registration/identity-confirmation`, `/internal/auth/registration/rollback`, and `prepareRegistrationIdentity`; it does not contain `/internal/auth/registration/execute`, `auth_registration_operations`, `auth_registration_risk_decisions`, or the current email/global registration budget table markers.
- The active versions were created 2026-12-17 and 2026-12-16; canonical W02 authority PR #2649 and W01 thin-ingress PR #2652 merged 2026-12-20. Production ledger remains at order 770, and orders 780/800–830 remain unapplied.
- This confirms that production still runs pre-cutover registration bundles. It is a marker-level bundle comparison, not a complete source-map or exact Git SHA proof; no bundle source was emitted. Combined with public path 503 samples, this blocks claims of production cutover or retirement of W01 legacy paths.
- No production deployment, database change, secret/config change, or traffic cutover occurred.


### REG-S4/S6 — AUTH-001 migration-780 compatibility bridge and rollback target (2026-12-22)

- Read-only active W01 v152 bundle scan found none of the fencing markers `fencing_generation`, `fencing_token`, `lease_expires_at`, `setFencingContext` or `AUTH001_FENCING_REJECTED`. The active bundle still uses the old W01 envelope/prepare path.
- Migration order 780 adds non-null fencing requirements and a trigger that rejects W01 writes without transaction-local generation/token context. Therefore W01 v152 is not a safe rollback target after order 780.
- A source-level bridge candidate is PR #2649 merge commit `f1e8bc6737b57b88e0f2d4c6a50a453acc63020`, before thin-ingress PR #2652: W01 still uses the old route and W02 prepare/recovery endpoints, but W01 persistence already uses the new fencing columns/context; W02 has both `/execute` and legacy `/prepare`/`/recover-existing`.
- Candidate rollout: deploy W02 compatibility build; pause W01 registration; apply the reviewed 780–850 migration tail; deploy/test the W01 fencing-aware bridge; then switch W01 to thin ingress calling W02 `/execute`. If cutover fails, rollback only to the verified bridge, never v152.
- The bridge is a source candidate, not a built/staged/deployed artifact. Exact build, W01 PG18 fencing test, W02 legacy-route compatibility E2E, W01 thin-ingress E2E, secrets/config, Hyperdrive, branch protection, external callers and explicit production approval remain blockers.
- No production database, Worker, secret, configuration or traffic was changed; registration was not paused.


### REG-S3/S4 — current W01/W02 binding-name presence audit (2026-12-22)

- Read-only Cloudflare script-settings API returned names/types only; no secret values were read.
- W01 current settings include `AUTH_REGISTER_LIMITER`, `HYPERDRIVE` and `W02_AUTH`, but not `REGISTRATION_FINGERPRINT_KEY_K1`.
- W02 current settings include `AUTH_SESSION_WRITE_LIMITER`, `HYPERDRIVE`, `RESEND_API_KEY` and `AUTH_EMAIL_FROM`; absent names are `REGISTRATION_FINGERPRINT_KEY_K1`, `TURNSTILE_SECRET_KEY`, `RESEND_WEBHOOK_SECRET`, `REGISTRATION_GLOBAL_BUDGET_POLICY_VERSION`, `REGISTRATION_GLOBAL_BUDGET_PER_MINUTE`, `REGISTRATION_GLOBAL_BUDGET_PER_HOUR`, and `REGISTRATION_GLOBAL_BUDGET_PER_DAY`.
- W01 and W02 each require an independently generated value under the same `REGISTRATION_FINGERPRINT_KEY_K1` binding name. The W01 value must never be copied to W02. W02 uses its independent value for registration fingerprints and keyed registration/login abuse pseudonyms.
- W02 `RESEND_API_KEY` and `AUTH_EMAIL_FROM` are present, but the webhook signing secret is not. The public App/H5/Web Turnstile site keys are build-time client settings and are not established by a Worker settings query.
- These are current source deployment prerequisites; because active W01 v152/W02 v61 bundles predate the new implementation, the missing settings are not asserted to be the root cause of historical 503 samples.
- No secret values, request data or database credentials were read. No Worker setting, secret, deployment or production traffic was changed. REG-S3 remains BLOCKED and REG-S4 remains IN_PROGRESS.


### REG-S4 — fencing-aware compatibility bridge source and component-CI verification (2026-12-22)

- Candidate bridge source: PR #2649 merge commit `f1e8bc6737b57b88e0f2d4c6a50a453acc63020`; W01 legacy route and W02 legacy/new route coexist at this commit.
- Exact critical blob comparison against PR #2649 head `16d9ed378dc5e791d0300e5e2d1d5126b41d7be6` passed: W01 route `85e9bd8bf3e17474a9d0871664509045edbe70d9`, W01 fenced persistence `98f611c64c4238b0b842330a22b3f8b88b6f3629`, W02 index `4df678845402bb67ef916b26e013b386b91baf40`.
- W01 fencing component evidence: PR #2626 head `1914a866594d6aa413a2efa805345cd9d0951166`, W01 Payload PostgreSQL 18 Runtime Rehearsal run `49986420870` succeeded.
- W02 compatibility/authority component evidence: PR #2649 head `16d9ed378dc5e791d0300e5e2d1d5126b41d7be6`, full D1-01 PostgreSQL 18 run `50621754381` and W02 Better Auth Boundary CI run `50621754184` succeeded.
- This verifies source and component CI, not a built Cloudflare artifact or integrated staging W01→W02 E2E. The bridge remains un-deployed and must be built/staged with exact version IDs before it can be used as a production rollback target.
- Do not roll back to active W01 v152 after order 780; it lacks fencing markers. REG-S4 remains IN_PROGRESS and no production deployment is authorized.



## REG-S6 source retirement addendum — 2026-12-22

PR #2737 removes the four W02 legacy registration HTTP routes (`/prepare`, `/recover-existing`, `/identity-confirmation`, `/rollback`), W01 prepare/recovery client exports, and the two obsolete W02 route test files. The canonical W01 public ingress continues to forward registration requests to W02 `POST /internal/auth/registration/execute`. The W02 Better Auth identity materializer remains internal to the canonical command; it is not a legacy HTTP endpoint.

The W01 `registration-persistence.ts` module is still present only for the isolated historical AUTH-001 PostgreSQL rehearsal and D1-01 migration/source evidence. It is not invoked by the canonical W01 registration handler. It is not included in this deletion until the rehearsal and manifest dependencies are replaced. Historical applied migration artifacts remain immutable schema provenance; no old registration or consent business rows are imported.

The initial PR head exposed two CI issues: missing implementation-admission fields and stale D1-01 protected source blob pins. The PR body was amended with the admission record, and the two changed protected blob pins were refreshed. Exact-head CI rerun is pending; this addendum does not mark REG-S6 VERIFIED or authorize production deployment.


### REG-S6 — W01 registration runtime retirement (2026-12-22)

- Removed W01 `registration-persistence.ts`, its AUTH-001 PostgreSQL rehearsal script, and the W01-only registration fingerprint implementation/test/type declaration. W02 already owns canonical HMAC fingerprinting and registration persistence.
- Removed unapplied W01 D1-01 order 780 fencing migration from the manifest and deleted its SQL artifact. Historical applied order 760 remains unchanged and immutable.
- Added W02-owned D1-01 order 860 migration `0018_retire_legacy_w01_registration_envelopes.sql`, which drops the legacy envelope table and obsolete fencing function after W02 registration migrations 790–850. The migration is committed but not applied to production.
- Updated manifest count and W02 migration inventory, W01 readiness gates, W07/W08 schema verification, and W01 PostgreSQL 18 CI so W01 no longer needs legacy registration persistence or its fingerprint secret.
- This is source/CI cleanup only. No production migration, Worker deployment, secret/config mutation or traffic cutover occurred. REG-S6 remains blocked pending exact-head CI and production rollout acceptance.


### Neon production branch protection — deferred platform enhancement (2026-12-22)

- **Decision:** Neon native production-branch protection is deferred to a later LuckRead product/platform release. It is not a blocking prerequisite for the current registration-system closeout or the current D1-01 runtime cutover sequence.
- **Reason:** The current Neon plan rejects branch-protection updates with HTTP 422 because the feature is not included in the plan. Do not upgrade the Neon plan solely to unblock this feature in the current release.
- **Current-release compensating controls remain mandatory:** exact migration-manifest/ledger reconciliation; reviewed append-only migration SQL and checksums; pre/post schema verification; backup/restore readiness; exact source SHA and CI admission; controlled workflow dispatch/environment approval; staged runtime and end-to-end postflight; explicit production authorization for each production mutation/deployment/cutover.
- **Scope boundary:** This deferral applies only to Neon native branch protection. It does not waive GitHub main-branch protection, required CI checks, workflow/environment approvals, migration review, or any registration-stage acceptance gate.
- **Future work:** Reassess Neon plan eligibility and enable native production-branch protection in a later release; add automated verification that the intended production branch is protected before any destructive or high-risk schema operation once the feature is available.
- **Current status:** Deferred by product decision; no Neon plan change, production schema mutation, Worker deployment, or traffic change was performed as part of this decision.

### Zero-legacy-data launch readback — 2026-12-22

- Product decision: no migration/import/backfill/replay of old D1 users, Payload users, profiles, sessions, registration envelopes, idempotency records, outbox payloads, or old business records into the new registration system.
- Read-only production Neon counts on branch `br-weathered-bonus-azcmei70`, database `luckread`: `public.users=0`, `public.auth_registration_envelopes=0`, `public.consents=0`, `public.neon_schema_migration_ledger=31`, `public.payload_migrations=1`.
- There are no old users, registration envelope rows, or Consent business rows to migrate or delete. The 31 D1-01 ledger rows and one Payload migration record are schema provenance and must remain immutable.
- New acceptance uses only a fresh empty schema and newly generated synthetic identities. Each test owns and cleans up its rows. No production export or old fixture may be loaded.
- D1-01 order 860 is a schema-only retirement migration for the obsolete empty W01 envelope table/function; it is not an old-business-data migration. Apply only after exact manifest/ledger and dependency preflight, through the approved workflow.
- This readback was SELECT-only. No production data, schema, secrets, bindings, Workers, or traffic were changed.


## Current-main superseding reconciliation — 2026-12-23

This section supersedes earlier dated source/deployment snapshots above where they conflict. Earlier snapshots remain immutable audit history, not current-state instructions.

- PR #2737 is merged: the W02 HTTP routes `/prepare`, `/recover-existing`, `/identity-confirmation`, and `/rollback` are removed from current source. The W01 prepare/recovery client exports are also removed. The remaining W02 `prepareRegistrationIdentity` symbol is the private Better Auth identity materializer called by the canonical W02 `/execute` coordinator; it is not a legacy W01 helper or HTTP endpoint.
- W01 `registration-persistence.ts`, its isolated rehearsal, and W01-only fingerprint implementation were removed from current source. W01's active registration ingress is a bounded proxy to W02 `POST /internal/auth/registration/execute`; W01 stores/derives no registration identity or consent state.
- PR #2759 is merged at `1504d9f120b3e848bbae54a1f0566938fb27a58a`. It refreshes the D1-01 current-target audit snapshot through order 850. The production Neon D1-01 prefix through order 850 has 38 ledger rows and 38 matching prefix rows; order 860 remains deferred. The protected schema apply for prefix 850 succeeded (workflow run `51124198818`; postflight artifact `17575406418`).
- The later W02 deployment attempt (run `51135913855`) stopped before Worker deployment because a static schema-readiness snapshot was stale. PR #2759 corrected that snapshot; this was an evidence-file blocker, not missing production schema. No Worker deployment or public traffic switch occurred in either run.
- Current release flow is controlled deployment and manual acceptance first. W01 remains `REGISTRATION_INGRESS_MODE=internal`; only after internal registration, email verification/resend, duplicate/idempotency, anti-abuse/rate-limit and failure-path tests pass may the separately controlled public-mode deployment proceed. Do not open public registration before that acceptance.
- The W01 internal test secret `REGISTRATION_INTERNAL_TEST_TOKEN` is still an operator-side prerequisite. It must be provisioned as a Cloudflare secret and never committed, logged, or pasted into chat. The source deployment preflight must continue to fail closed until it is present.
- Do not apply order 860 or delete historical Neon tables/rows as part of source cleanup. Do not import, replay, backfill, migrate, or build compatibility for old business data. Preserve immutable schema-ledger and migration provenance.

**Current disposition:** source-level legacy registration implementation and obsolete HTTP routes are retired; historical docs remain as dated evidence. Deployment and manual runtime acceptance are NOT VERIFIED. Public registration remains closed.


## Controlled W01/W02 production deployment readback — 2026-12-23

- W02 deployment workflow: https://github.com/wanghuinet/luckread/actions/runs/51156951654 — success; deployed source SHA `1504d9f120b3e848bbae54a1f0566938fb27a58a`; active version `d4c1e2c5-096e-4915-b39c-fb133b2d1718`.
- W01 deployment workflow: https://github.com/wanghuinet/luckread/actions/runs/51157355566 — success; same deployed source SHA; active version `7de65dbf-785a-4eb6-b2a9-249f8152de6e`.
- Both deployment logs passed the exact D1-01 runtime schema prefix-850 gate (38 expected migration rows; order 860 explicitly deferred) and deployed the Workers successfully.
- Read-only Cloudflare settings verification confirms W01 `REGISTRATION_INGRESS_MODE=internal`, W01→W02_AUTH Service Binding, matching W01/W02 registration limiter namespace and limits, and the required secret names. Secret values were not read or exposed.
- W01 deployment output explicitly reports the registration ingress mode as `internal`. Public registration remains closed.
- This is exact-source deployment/configuration evidence, not proof of a successful live registration or email delivery. REG-S7 manual runtime acceptance remains NOT VERIFIED; REG-S8 remains OPEN.
- No production DDL/DML, historical business-data import/replay/backfill/migration, compatibility layer, order-860 application, or historical table deletion was performed.


## Superseding production registration ingress readback — 2026-12-24

This section supersedes the 2026-12-23 controlled-deployment snapshot above wherever it states that the current W01 production ingress is `internal` or that public browser registration is closed solely because an internal operator token is required. The older deployment snapshot remains immutable historical evidence for the earlier deployment state.

- Read-only Cloudflare runtime settings now report W01 `REGISTRATION_INGRESS_MODE=public`.
- W01 is 100% on version `6676fb4f-c77b-4214-b855-a54086d94343`, deployment `8efe60ff-acf3-47e9-81ba-b01aaf86f8d6`, created 2026-12-24T12:37:34Z.
- W01 `W02_AUTH` binding targets `luckread-w02`; the W01 operator-token secret binding remains present but is not required by normal browser clients in public mode.
- W02 is 100% on version `2a1e7cf7-67e9-453b-a942-7b629166701f`, deployment `e320a58e-e26c-4253-93a5-3ba788921f34`.
- The user confirmed PASS for Turnstile public-key/browser challenge, browser registration and W02 identity creation, and real verification-email delivery/link completion/resend. These are user-confirmed manual tests, not a substitute for automated failure-path and exact-release regression evidence.
- The checked-in W01 production Wrangler configuration and deployment preflight both require `public` mode. Ordinary App/H5 browser clients do not carry the operator-only internal token; changing the deployed mode to `internal` would block those supported clients.
- Public W01 ingress is only the edge admission mode. W02 remains authoritative for Turnstile Siteverify, rate/global budgets, idempotency, consent, email delivery and Better Auth lifecycle.
- No production configuration, secret, Worker, deployment, traffic, DNS, or database mutation was performed as part of this readback.

**Current disposition:** retain the deployed public browser ingress unchanged. Do not report the internal token as a prerequisite for ordinary browser registration. Continue the remaining external/deployed caller inventory, automated concurrency/fault evidence, full regression and rollback proof before declaring the old-mechanism ownership-cutover phase complete or authorizing the V1 security release.


## Current-main source reconciliation — 2026-12-24 (supersedes conflicting earlier source snapshots)

Audited against exact default-branch commit `14543226ba9c5c0d8bef8b2f90f8f387752356fb` after PR #2808. This section supersedes earlier statements in this file wherever they conflict with the current-main source. Historical entries remain immutable evidence of what was true at their recorded date.

### W01 legacy helper exports

- Current `workers/W01-payload/src/auth/w02-session-client.ts` was fetched from `main` and contains **none** of `prepareRegistrationIdentity`, `recoverExistingRegistrationIdentity`, `/internal/auth/registration/prepare`, or `/internal/auth/registration/recover-existing`.
- The W01 module continues to provide the shared W02 Service Binding client used by unrelated authentication/account operations. It must not be deleted as a whole.
- Earlier rows in this traceability file that describe those W01 helper exports as still present are stale and superseded by this exact-main check.
- W02's private `prepareRegistrationIdentity` implementation remains in `workers/W02-identity/src/auth/registration-prepare.ts`, called by the canonical `POST /internal/auth/registration/execute` coordinator. This is an internal Better Auth identity materializer, not a retired W01 helper or a legacy HTTP route.

### Consent ownership crosswalk

- The current decision `docs/architecture/AUTH-REGISTRATION-CONSENT-OWNERSHIP-DECISION.md` explicitly assigns W02 sole logical authority/writer for registration consent and W02 forward migration stewardship for future registration-consent schema changes.
- W01's D1-01 order 760 remains immutable historical migration provenance; it is not current runtime ownership. Physical PostgreSQL ownership remains `neondb_owner`, while the shared `luckread_runtime` principal does not enforce per-Worker isolation.
- Therefore the earlier statement that logical owner versus migration-steward assignment has no decision is superseded. The **decision is documented**; operational database-principal isolation, deployed/external reader inventory, and lifecycle/retention enforcement remain separate unverified controls. Keep `public.consents`; do not recreate, move, or delete it.

### W02 durable recovery and concurrency evidence boundary

- The current W02 PostgreSQL runtime rehearsal is `workers/W02-identity/scripts/neon/registration-risk-decision-postgres-runtime-rehearsal.ts`, with process restart coverage in `registration-recovery-process-postgres-runtime-rehearsal.ts`.
- The rehearsal implements real PostgreSQL 12-way concurrent reservation races:
  - same idempotency key + same fingerprint: exactly one ACQUIRED and eleven IN_PROGRESS, with one durable operation row;
  - same idempotency key + different fingerprints: exactly one ACQUIRED and eleven KEY_CONFLICT, with one durable operation row.
- It also exercises concurrent global-budget contention, concurrent retry after a durable Turnstile DENY, stale lease fencing, immutable risk-decision history, identity journal recovery, and a separate-process consent COMMIT acknowledgement-loss recovery.
- Therefore it is incorrect to state that same-key/same-fingerprint and same-key/different-fingerprint concurrency tests are absent. Those cases are implemented in the rehearsal source.
- Remaining unproven cases are narrower: same email with different idempotency keys racing through the complete Better Auth HTTP identity-creation flow; simultaneous public W01 ingress requests carried end-to-end through W02 (rather than reservation-store-only races); real external provider/Turnstile/network fault injection at the deployed Worker boundary; and exact-current-head execution evidence for the PostgreSQL rehearsal. The rehearsal is restricted to disposable local PostgreSQL and is not production Neon/network proof.
- The unit test `registration-operation-postgres.test.ts` additionally tests the lost ON CONFLICT insert race by re-reading the authoritative row and returning KEY_CONFLICT for a different fingerprint; that mocked test is supplementary to, not a replacement for, the real PostgreSQL rehearsal.

### Current disposition

- Source ownership cutover: W01 registration persistence and obsolete W02 HTTP routes are retired; W01 is the bounded ingress adapter; W02/Better Auth is the sole registration identity authority.
- REG-S5 stable author-ID linkage remains VERIFIED; do not reopen it because historical compatibility schemas or unrelated W01 auth-client exports remain.
- REG-S1/S2 ownership and recovery evidence is **partially verified**, not globally complete: the consent ownership decision exists, but deployed/external readers and database-principal isolation remain open, and the listed concurrency/fault gaps remain.
- This source reconciliation does not prove the currently active Worker versions correspond to this exact source SHA. The prior deployment snapshot in the two-phase execution record is dated 2026-12-24 and must not be treated as current deployment evidence without a fresh read-only version/source-parity check.
- No production config, secret, binding, database, Worker, deployment, DNS, or traffic mutation is authorized or performed by this reconciliation.


## Read-only Cloudflare deployment parity audit — 2026-12-24

The active production Worker versions and the source commits recorded by their successful deployment workflows were checked read-only. No deployment or binding/secret mutation was performed.

| Worker | Active version | Active traffic | Version created (UTC) | Successful deployment workflow source SHA |
|---|---:|---:|---|---|
| `luckread-w01-payload` | `162` / `6676fb4f-c77b-4214-b855-a54086d94343` | 100% | 2026-12-24 12:37:34 | `9077ddd8e654510e2403d72b3b7843c570bf63c2` (run `51585944172`) |
| `luckread-w02` | `77` / `2a1e7cf7-67e9-453b-a942-7b629166701f` | 100% | 2026-12-24 02:18:16 | `54a280cd9a863a2f5d61e3d69966342b5a471d38` (run `51490039020`) |

### Parity disposition

- W02's deployed source SHA is 16 commits behind the current main source lineage audited at `354d62631eb84cc3760d81e862b3e53372b12f9f`. The intervening commits include W02 registration rollback ownership hardening (#2808) and other W02 source changes. Therefore the active W02 Worker is **not at current-main source parity**.
- The deployment diff confirms a material registration guard gap: current main's `registration-rollback-postgres.ts` additionally requires `email_verified = FALSE` before compensation deletion; the deployed source predates this #2808 change. Do not claim the new verified-email rollback protection is active in production until W02 is separately deployed and read-only postflight confirms the new version.
- W01's deployed source SHA is also an earlier main ancestor. The intervening commit range contains no W01 Worker source-file changes in the GitHub compare result, so no W01 runtime-code drift was identified in that range. This does not independently prove byte-for-byte bundle parity.
- The active W01 version still exposes legacy secret binding names `REGISTRATION_FINGERPRINT_KEY_K1` and `REGISTRATION_INTERNAL_TEST_TOKEN` in its binding inventory. Secret values were not read. Their presence is not proof they are used by the current W01 registration route; do not remove or rotate them without separate authorization.
- W01 active version reports `REGISTRATION_INGRESS_MODE=public`; W02 active version reports its required registration limiter, fingerprint key, Turnstile secret, email provider secret, Neon Hyperdrive binding and global registration budget variables as present. Secret values were not read.
- The successful W02 deployment run #51490039020 checked out exact source SHA `54a280cd9a863a2f5d61e3d69966342b5a471d38` and recorded deployed version `2a1e7cf7-67e9-453b-a942-7b629166701f`; the successful W01 deployment run #51585944172 checked out exact source SHA `9077ddd8e654510e2403d72b3b7843c570bf63c2` and recorded deployed version `6676fb4f-c77b-4214-b855-a54086d94343`.
- This is a **deployment parity blocker**, not authorization to deploy. The owner must separately authorize the W02 production deployment and any later legacy-secret cleanup/rotation. Until then, do not claim the latest registration compensation protections are live in production.



## Current-main superseding production runtime reconciliation — 2026-12-24

This addendum supersedes earlier REG-S3/REG-S4 blocker statements and the immediately preceding deployment-parity snapshot wherever they conflict. Historical records remain immutable audit history.

### User-confirmed manual runtime acceptance
- PASS: Turnstile public-key configuration and browser challenge.
- PASS: browser registration request traverses W01 and creates the W02 identity.
- PASS: real verification email delivery, verification-link completion, and resend.
- These three test groups were manually performed and confirmed by the user. Do not ask for repetition absent a concrete regression. They are not a substitute for automated replay/concurrency/fault tests or independent security review.

### W02 production deployment parity — latest verified state
- W02 deployment workflow run [51600302785](https://github.com/wanghuinet/luckread/actions/runs/51600302785) succeeded from protected main source SHA `9284d723f4db61ae02c8645e3d50fb11cf3116bd`.
- Cloudflare reports `luckread-w02` version 78, ID `c0d1b735-548c-4b17-8167-5ef64ba9551a`, receiving 100% traffic.
- This deployed source includes PR #2808's compensation rollback ownership guard, including the `email_verified = FALSE` condition. The earlier statement that production W02 version 77 lacked this guard is superseded.
- The W02 deployment did not change W01, DNS, WAF, secrets, bindings, or other Worker traffic.
- Cloudflare Workers Observability issue-summary read returned `activeIssues=0` and `activeOccurrences=0`. This is only an issue-summary signal; it is not proof of zero request errors or successful request-level smoke/fault tests.
- Do not claim that real-account rollback, deployed provider/Turnstile/network fault injection, or full W01→W02 ingress concurrency has been verified.
- A current-main read of `workers/W02-identity/src/index.ts` found the canonical `POST /internal/auth/registration/execute` Service-Binding route but no dedicated public health/readiness route. Do not probe the internal execute route directly over the public network or invent a `/health` URL as a smoke test; request-level production acceptance requires an approved, non-destructive probe through the supported W01 ingress or an explicitly designed internal test harness.

### Updated stage disposition
- REG-S3: user-confirmed manual challenge and email lifecycle acceptance is PASS. Stage remains IN_PROGRESS pending automated deployed-boundary replay/concurrency/fault evidence, named support/recovery ownership and exercise, independent security review, independent D1-01 remote-runner review, and applicable provider-webhook operational evidence.
- REG-S4: user-confirmed manual W01→W02 registration and email acceptance is PASS. Stage remains IN_PROGRESS pending complete deployed/external caller inventory, exact deployed build/source parity, ingress concurrency, and full regression evidence.
- REG-S5: remains VERIFIED; do not reopen.
- REG-S1/S2: remain partially verified. Deployed/external readers and database-principal isolation remain open; consent table ownership decision is already documented.
- Phase 1 ownership cutover is not declared complete until its caller inventory, exact deployed parity, regression and rollback evidence are reconciled. Phase 2 V1 security release remains separate and requires independent security review and an explicit release decision.

No production configuration, secret, database, Worker, deployment, DNS, WAF, or traffic mutation is authorized or performed by this documentation reconciliation.
