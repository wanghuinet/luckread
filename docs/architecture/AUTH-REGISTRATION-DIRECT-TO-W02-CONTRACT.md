# LuckRead Direct-to-W02 Registration Contract

- Contract ID: AUTH-REGISTRATION-DIRECT-W02
- Status: ACTIVE
- Version: 2.0.1
- Owner: W02 Identity
- Consumers: App, H5, Web; W01 Payload content with stable W02 author-ID references
- Related contracts: AUTH-PROVIDER-ADAPTER, AUTH-001, AUTH-013
- Scope: registration request routing, identity creation, anti-abuse, idempotency, consent evidence, stable author-ID linkage, recovery, CI and deployment admission
- Effective rule: This contract must be reviewed and merged before implementation. It does not authorize production cutover, secret deletion, database mutation, or Worker deployment.

## 1. Decision

LuckRead registration is W02-owned. W02 is the only identity, credential, consent, idempotency, and account-lifecycle authority. W01 remains a thin public ingress/transport adapter for supported App/H5 browser clients; it does not create identities, persist registration state, or act as a synchronous identity authority.

Current supported request path:

```
App / Expo Web / W01 H5
      |
      v
W01 public ingress (bounded adapter)
  - public browser-compatible request gate
  - edge IP/origin controls
  - request bounds and safe forwarding
      |
      | W02_AUTH Service Binding
      v
W02 registration command
  - Turnstile Siteverify / risk and abuse controls
  - validation, consent and policy checks
  - idempotency, replay and concurrency arbitration
  - Better Auth identity materialization
  - durable registration operation state
      |
      +----> email verification and account lifecycle (W02)
      |
      +----> W01 content stores immutable author_user_id only
             (public profile reads remain W02-owned)
```

The canonical registration operation is W02 `POST /internal/auth/registration/execute`, reached through the existing W01 `W02_AUTH` binding. The internal W02 route is not a public client endpoint. Clients use the LuckRead-owned W01 versioned ingress and stable DTOs; they must not call Better Auth internals or W02 internal routes directly. W01 must remain thin and must not become an identity/consent/idempotency authority.

## 2. Non-negotiable authority boundaries

1. W02 remains the sole authority for credentials, identity IDs, email verification, account state, sessions, and identity lifecycle.
2. Better Auth remains the sole identity provider implementation behind the LuckRead provider adapter. Do not fork or modify Better Auth Core.
3. Payload CMS remains a content system, not an account/profile authority. Existing read-only compatibility mappings may remain only while their separate readers are migrated; do not use Payload auth as a second credential store.
4. W01 content may reference the immutable W02 user ID as author. Registration does not emit a W02→W01 profile event or create a W01 user record.
5. App/H5/Web use only the LuckRead-owned W02 registration contract and stable DTOs.
6. W01 author IDs must come from authenticated W02 identity context; public author display data is resolved through W02's public-profile API or a separately approved non-authoritative cache.
7. No account may become ACTIVE, gain authenticated privileges, or publish gated content merely because an identity or Payload projection row exists. Existing AUTH-013 activation guarantees remain authoritative.
8. No production data deletion, table reset, migration-history rewrite, secret rotation, DNS change, Worker deployment, or production cutover is authorized by this contract.

## 3. Responsibilities

### 3.1 W02 — registration authority

W02 owns and enforces:

- email/password and username input validation, canonicalization, and uniqueness;
- password policy equivalent to the current approved policy (15–128 Unicode code points; do not weaken it);
- approved registration policy and consent-purpose/version validation;
- email verification issuance, resend limits, token expiry, single-use consumption, and activation;
- abuse controls, rate limits, request budgets, and any approved bot/risk verification;
- idempotency, replay protection, concurrent duplicate handling, reservation recovery, and terminal outcome semantics;
- identity creation and base-role materialization;
- durable registration operation outcome and replay response;
- safe diagnostics and security/audit evidence.

W02 must not depend on W01 being available to commit a valid identity. A W01 outage must not create an ambiguous or duplicated identity; registration completion does not wait for a W01 profile projection.

### 3.2 W01 — content and author-ID reference

W01 owns Payload content workflows and content metadata. For content authorship it stores the immutable W02 `author_user_id`; it does not need a registration-time user-profile projection.

- Derive the author ID from the authenticated W02 principal at the content write boundary; reject unauthorized client-selected IDs.
- Keep existing read-only Payload Users compatibility mappings only where current media/legacy relationship readers still require them; those mappings remain non-authoritative and are retired under their own migration gate, not recreated by registration.
- Resolve current public author display fields from W02's public-profile API, using bounded batch reads. Any cache must be minimal, rebuildable and explicitly non-authoritative.
- Never copy passwords, credentials, sessions, verification tokens, consent, or private account state into W01 content or author records.

## 4. Required W02 registration API behavior

The route must be versioned and documented independently of Better Auth's `/sign-up/email` internal route. It must:

- enforce POST, JSON content type, body size limits, origin/CSRF policy, and TLS-only production origins;
- accept a client-generated idempotency key with strict length/character bounds;
- bind the idempotency record to a keyed digest of the canonical request; never store raw passwords or raw credential payloads in the idempotency table;
- return the original safe terminal response for a matching replay;
- reject reuse of the same key with a different payload;
- serialize or safely arbitrate concurrent attempts for the same canonical email/username;
- use generic public errors where needed to prevent account enumeration;
- avoid logging email, username, password, verification URL/token, cookies, authorization headers, or raw request bodies;
- return a pending-verification response and never establish a signed-in session before the existing verification policy allows it;
- ensure a mail delivery failure is recoverable and does not create a permanently inaccessible identity;
- preserve the existing account activation rules in AUTH-013.

The current W01 API's exact validation and consent requirements must be inventoried and carried forward. No rule may be silently dropped during the move.

### 4.1 Versioned email verification completion and ingress compatibility

- Better Auth's raw `/api/auth/verify-email` endpoint is internal to W02 and MUST NOT be exposed through W01's generic Better Auth proxy.
- W02 MUST rewrite the generated one-time verification URL to `GET /api/v1/auth/verification/complete?token=...`. W01 validates one token, applies its registration IP limiter, and forwards only that token to W02 through the existing `W02_AUTH` Service Binding.
- The completion route MUST use a fixed LuckRead callback URL, reject external redirect origins, omit browser cookies/Authorization, and never log or persist the verification token. W02 remains the sole authority for token expiry, single-use consumption, email verification and AUTH-013 activation.
- The supported App, Expo Web, and W01 H5 browser registration/resend flows MUST use `REGISTRATION_INGRESS_MODE=public`. These clients do not possess and MUST NOT receive the operator-only `REGISTRATION_INTERNAL_TEST_TOKEN`.
- `internal` mode is reserved for a separately controlled operator test client that can securely supply `X-LuckRead-Internal-Registration-Token`. It is not a compatible setting for the ordinary browser registration or resend surfaces. Switching a live browser-facing W01 ingress to `internal` without a separately reviewed client transition will return the concealed `NOT_FOUND` response and break registration/resend.
- Missing or invalid ingress mode MUST fail closed. The internal token remains an optional operator-only binding for a deliberately isolated internal test path; its presence MUST NOT be a production deploy prerequisite for the public browser flow, and its value MUST never appear in browser bundles, source files, workflow logs, or this contract.
- The W01 `public` ingress gate only permits the supported browser request to reach the bounded W02 registration command. It MUST NOT bypass W02 Turnstile Siteverify, registration/rate/global budgets, idempotency, consent validation, email-send budgets, or Better Auth lifecycle checks.
- Deployment preflight MUST assert that the checked-in production configuration uses `public` mode for the supported browser flow and that the W01→W02 service binding and required W02 security controls are present. Secret checks are presence-only; secret values MUST NOT be read or emitted.

## 5. Anti-abuse and idempotency requirements

Before W01 is removed from the synchronous path, W02 must have production-ready equivalents for all controls currently applied by W01, including:

- distributed rate limiting by a privacy-safe combination of IP/network signal, canonical identifier digest, and global budget;
- adaptive challenge integration only where explicitly approved, with server-side verification;
- bounded email-send budgets and resend cooldowns;
- request size, password hashing, and concurrency budgets suitable for Workers;
- durable idempotency state with lease/fencing or an equivalent concurrency-safe state machine;
- replay prevention and recovery after timeout/unknown commit outcomes;
- abuse telemetry with no sensitive payloads.

A process-local Map, isolate memory, client-only validation, or an in-memory lock is not an acceptable production control. Do not add a second identity database or a second auth provider.

## 6. Registration durability and author-ID consistency

W02 registration durability is provided by its fenced idempotency operation, identity recovery, and durable consent evidence. A profile-projection event is not part of the registration commit contract.

Required guarantees:

- a matching idempotency replay returns the original safe terminal response;
- a different request under the same key is rejected;
- identity materialization is bound to the reserved W02 identity and current fencing lease;
- a materialized identity remains recoverable after consent/provider/transport failure;
- registration does not depend on W01 availability or a Payload Users row;
- W01 content author IDs are immutable W02 IDs derived from the authenticated principal;
- public author data is resolved from W02; any transitional Payload mapping is read-only, non-authoritative and separately governed.

The historical `auth_registration_projection_outbox` schema/data are retained for compatibility until deployed-reader and operational dependencies are reviewed. REG-S5 does not drop tables or delete historical rows.

## 7. Migration plan — no big-bang bypass

Implementation must proceed in these gates:

### Gate A — inventory and parity

- Trace the entire current W01 registration flow and every caller.
- Inventory current W01 validation, PRIV004 policy admission, consent/audit persistence, idempotency envelope, fingerprint/HMAC handling, leases/fencing, compensation, W02 calls, Payload writes, and verification resend.
- Map every existing guarantee to a W02 implementation and named test.
- Identify any external consumers of W01 registration endpoints.
- Document current DB tables, constraints, retention, and applied migrations; no schema changes yet.

### Gate B — W02 capability implementation

- Implement the W02-owned public registration boundary and all missing controls.
- Implement durable idempotency, identity recovery and consent evidence; do not implement a registration profile-projection outbox consumer.
- Move policy/consent evidence into a clearly owned durable W02 registration record or another explicitly approved authoritative store; do not silently drop evidence or create a duplicate source of truth.
- Preserve AUTH-013 email verification and account activation semantics.
- Add focused unit, integration, concurrency, fault-injection, and security tests.

### Gate C — shadow/rehearsal

- Exercise the new W02 flow in non-production using dedicated test identities.
- Verify duplicate submissions, same-key/different-payload rejection, concurrent email/username collisions, W02 restart, W01 outage independence, lost response, mail failure, and author-ID authorization. No registration projection replay/reconciliation is required.
- Compare outcomes with the current W01 flow. Do not create duplicate real-user accounts in production for shadow testing.
- Prove no password, token, or personal data leaks to logs or content metadata.

### Gate D — controlled client cutover

- Cut App/H5/Web over only after Gate A–C pass and a separate deployment approval.
- Keep a documented rollback route that does not create two concurrent identity authorities.
- Do not dual-write identities through W01 and W02.
- Maintain compatibility for already-created W01 idempotency envelopes until their retention/recovery obligations expire.
- Observe registration success, verification delivery, duplicate rejection, abuse controls, and W02 public-author resolution before removing the old route.

### Gate E — W01 retirement from registration

- Remove only W01's public registration orchestration after caller inventory proves no supported client depends on it.
- Retain existing W01 read-only compatibility mappings and unrelated business routes only until their separately governed readers are migrated; do not make them a registration dependency.
- Remove W01's independently generated legacy registration fingerprint secret and W01 persistence code only after no deployed version or rollback path requires them, and after retention obligations are satisfied. Do not reuse or remove W02's separately generated `REGISTRATION_FINGERPRINT_KEY_K1`, which remains required by W02 registration fingerprints and registration/login abuse pseudonyms.
- Update runbooks, workflows, alerts, API docs, and deployment configuration.
- Do not delete shared Hyperdrive bindings, databases, tables, or unrelated W01 resources.

## 8. Better Auth and Payload compatibility

- Use the existing LuckRead provider adapter boundary from AUTH-PROVIDER-ADAPTER.
- Direct Better Auth imports remain confined to the W02 adapter and narrowly scoped compatibility tests.
- W02 owns registration lifecycle hooks and stable LuckRead error mapping.
- Do not implement a second sign-up path beside Better Auth.
- W01 content author references use W02-issued immutable subject IDs; public profile fields remain W02-owned.
- Do not modify Payload Core or Better Auth Core.

## 9. Required tests and release gates

CI must fail closed unless the following pass:

1. Password policy parity, Unicode code-point boundaries, email/username normalization, and validation.
2. Consent purpose/version and approved policy admission.
3. Idempotent replay returns the same safe result; key/payload mismatch is rejected.
4. Concurrent duplicate email and username attempts produce one identity and one canonical outcome.
5. Timeout after identity commit is recovered without duplicate identity creation.
6. Rate limit, abuse budget, resend cooldown, and challenge verification are enforced at W02.
7. Verification token expiry, binding, single-use/replay prevention, and AUTH-013 activation remain correct.
8. Email send failure is recoverable and does not strand an inaccessible account.
9. W01 content records only the immutable W02 `author_user_id`; it does not own or mirror user profiles.
10. Author identity is validated at the W02 boundary when content is created or ownership changes; W01 never accepts a client-selected arbitrary author ID.
11. Public author display data is read from W02's public-profile boundary or a separately approved rebuildable cache; W01 profile copies are non-authoritative and not required for registration.
12. No secrets, passwords, tokens, verification links, or raw PII are copied into content records or ordinary logs.
13. Existing App/H5 clients remain compatible during the approved transition.
14. Existing sessions, identities, registration envelopes, and migration history remain intact.
15. Production config/secret validation is presence-only; secret values must never be printed or transmitted.

## 10. Current production blocker and disposition

The earlier statement that W01's active registration route requires its own `REGISTRATION_FINGERPRINT_KEY_K1` is superseded. Current W01 source is a bounded ingress adapter that forwards registration to W02; W01 does not compute the authoritative registration fingerprint or persist registration identity/consent/idempotency state. W02 owns the canonical fingerprint and durable operation state.

Read-only runtime evidence on 2026-12-24 confirms:
- W01 `REGISTRATION_INGRESS_MODE=public` and its `W02_AUTH` binding targets `luckread-w02`.
- W01 is 100% on active version `6676fb4f-c77b-4214-b855-a54086d94343`; W02 is 100% on active version `2a1e7cf7-67e9-453b-a942-7b629166701f`.
- The required W01 and W02 bindings are present; secret values were not read or exposed.
- The user has confirmed successful browser Turnstile, W02 identity creation, real verification-email delivery, verification-link completion, and resend.

This removes the old W01 fingerprint-key blocker as a current registration-path diagnosis. It does not close remaining automated concurrency/fault, external/deployed-caller inventory, full regression, independent security review, or rollback-evidence gates. Do not bypass W01, change the public ingress mode, or make any production mutation as part of this source/documentation reconciliation.

## 11. Explicit exclusions

This contract does not authorize:

- production client cutover or Worker deployment;
- deletion/rotation of `REGISTRATION_FINGERPRINT_KEY_K1` or any other secret;
- production Neon schema changes, data cleanup, or migration execution;
- changes to Better Auth Core or Payload CMS Core;
- disabling rate limits, consent, verification, idempotency, or audit controls;
- changing AUTH-013 account activation semantics;
- changing Hyperdrive, D1, Neon projects, databases, or bindings;
- live payment, membership, or renewal operations.

### 11.1 Separate production schema authorization — 2026-12-22

A separate explicit user authorization has been granted for the D1-01 production Neon registration schema prefix only. This is not production cutover authorization.

Authorized scope:
- Target: existing Neon project `tiny-leaf-24641486`, production branch `br-weathered-bonus-azcmei70`, database `luckread`, PostgreSQL 18.
- Apply the exact append-only D1-01 manifest prefix through order 830: order 790 (W02 username-redirect prerequisite), then orders 800, 810, 820 and 830 (W02 registration authority, risk decisions, email-verification send budgets and global registration budgets).
- Keep orders 840 (DeveloperApp registry), 850 (login account spray budget) and 860 (legacy W01 envelope table retirement) unapplied by this authorization.
- No business data import, backfill, replay, truncation, deletion, Payload migration replay, migration-ledger rewrite, Worker deployment, Cloudflare binding/secret mutation, DNS change or traffic cutover is authorized.
- The existing shared migration runner must validate the exact ordered ledger prefix, artifact and manifest checksums, PostgreSQL 18 target, TLS verify-full/channel binding, advisory lock, per-migration DDL+ledger transaction and postflight checks.
- The remote workflow remains main-only, manually dispatched, protected by the `auth-mfa-rollout` environment and its independent reviewer admission. A green PR does not execute production DDL.
- The global ledger contract remains `remoteApplyReady: false`; only the reviewed D1-01 registration prefix may be released. Production cutover remains `productionCutoverAuthorized: false`.

The authorization does not waive any runner, environment, CI, schema, or runtime safety gate. If the exact registration prefix cannot be applied as a contiguous manifest prefix, stop and obtain a reviewed migration-plan amendment rather than skipping or reordering ledger entries.

### 11.2 Superseding production schema-only authorization — 2026-12-22

The product owner subsequently approved the expanded D1-01 production schema-only prefix through order 850 after the earlier order-830-only authorization in §11.1. This section supersedes only the migration-prefix boundary in §11.1; all other safety restrictions remain in force.

Authorized scope:
- Apply the exact contiguous, append-only D1-01 manifest prefix through order 850, including order 840 (W02 DeveloperApp registry) and order 850 (W02 login account spray budget), with all earlier prerequisite entries in manifest order.
- Explicitly exclude order 860 (legacy W01 registration envelope retirement). Preserve the existing `auth_registration_envelopes` table and its two existing rows.
- Keep the operation schema-only: no business-data DML, import, replay, backfill, truncation, deletion, migration-ledger rewrite, Worker deployment, Cloudflare binding/secret mutation, DNS change, or traffic cutover.
- Preserve existing Better Auth user/account and RBAC rows, and preserve the existing registration envelope rows. Read-only preflight/postflight counts must prove no count decreases.
- The shared runner must require the exact remote stop order 850; it must reject other remote stop orders, including 860.
- Retain main-only manual workflow dispatch, exact target confirmation, protected `auth-mfa-rollout` environment admission, immutable source SHA, TLS verify-full/channel binding, advisory lock, exact manifest/checksum/prefix validation, per-migration DDL+ledger transactions, and read-only postflight.

Admission record: Canonical feature/capability ID `REG-SCHEMA-POSTFLIGHT-W02-CORE-READONLY`; Admission outcome: FIX; Canonical implementation owner: the existing shared D1-01 migration runner. Main SHA inspected: `d5bc0e3c8d6d40fe710cb0cda05ae2e461a89e1a`; Existing implementation found: the workflow requested order 850 while the runner stopped at 830; Open or recently merged PRs reviewed: #2756, #2752, #2746 and #2745; Exact intended source paths: `scripts/neon/run-schema-migrations.mjs`, `scripts/neon/run-schema-migrations.test.mjs`, `docs/architecture/AUTH-REGISTRATION-DIRECT-TO-W02-CONTRACT.md`, `contracts/database/neon-d1-01-remote-runner-review.v1.json`; Tests and validators added/updated: runner boundary regression, source-pin validation and PostgreSQL 18 rehearsals. The change repairs the stale remote prefix guard and does not introduce a parallel migration executor.

This approval does not authorize production Worker deployment or public registration cutover. A green PR or successful local rehearsal does not itself execute production DDL; the protected production workflow must be dispatched separately after the corrected runner is merged and all current-head gates pass.

## 12. Completion criteria

Status values: `OPEN`, `IN_PROGRESS`, `BLOCKED`, `FIXED`, `VERIFIED`, `CLOSED`.

The direct-to-W02 registration migration is accepted only when:

- Gate A inventory and parity matrix are complete;
- Gate B W02 registration implementation and identity/consent recovery are merged;
- all required tests and CI gates pass;
- Gate C fault-injection/rehearsal evidence is attached;
- Gate D has explicit production cutover approval and rollback evidence;
- Gate E retires only obsolete W01 registration orchestration; W01 content retains stable author IDs and existing content readers remain compatible;
- post-cutover production verification proves registration, email verification, account activation, session behavior, abuse controls, and author-ID resolution for content display.

Acceptance outcomes: `ACCEPTED`, `ACCEPTED_WITH_RISKS`, or `REJECTED`. Never claim production readiness from a green unit-test suite alone.


## Current implementation admission — PR #2633

- Current main inspected: `ef1e56581b77bc5a2e0f26048ab076ec544258c0`.
- W02 owns canonical Better Auth identity and the submitted public/self-profile read/write APIs.
- W01 retains rate-limited compatibility endpoints and transitional content/redirect integration; it no longer reads or writes Payload Users for self-profile GET/PATCH.
- Mention resolution and opaque profile identity validation now call W02 through the existing service binding.
- Exact-path overlap with merged PRs #2626 and #2622 in `workers/W02-identity/src/index.ts` was reviewed; branch implementation was rebased onto current main and preserves their registration recovery and provider changes.
- CI is running against the current PR head. No production schema, secrets, Worker deployment, or runtime cutover is included.


## 13. Fail-closed runtime admission conditions

The W02 route and operation-policy entries describe the target owner only. They are not evidence of deployed routing or a runtime capability. Runtime admission is DENIED until every condition below is independently evidenced:

1. **Public ingress:** a dedicated W02 hostname/route, TLS, origin restrictions, WAF policy and deployment configuration are reviewed and explicitly approved. Until then, W02 has no admitted public registration ingress.
2. **Durable registration state:** W02-owned idempotency, request-fingerprint versioning, database-clock lease/fencing, unique identity arbitration and unknown-commit recovery are implemented and tested against the actual Neon adapter. Existing W01 AUTH-001 rows are not reused or dual-written by W02.
3. **Verification delivery:** the implementation identifies and proves the existing admitted delivery path, including producer/consumer identity, retry limits, deduplication, dead-letter/recovery and delivery-failure behavior. No new Queue, Worker, database or Service Binding is permitted by this contract; existing AUTH-013 queues must not be repurposed without a separate compatibility and capacity admission.
4. **Anti-abuse:** W02 registration-specific distributed limits, global budgets, resend cooldown and any approved server-side challenge verification are implemented and tested. Session read/write limiters do not satisfy this condition.
5. **Author linkage:** W01 stores only the stable W02 user ID on content records. Registration does not create, update or synchronize a W01 user/profile record. Author IDs are sourced from authenticated W02 identity context, and public display data is read through W02's public-profile boundary or a separately approved rebuildable cache.
6. **Compatibility and cutover:** all App/H5/Web/external callers are inventoried; one active identity-creation authority is guaranteed per request; rollback cannot cause dual writes or duplicate identity creation; old W01 envelopes remain recoverable until retention and rollback obligations expire.
7. **Evidence:** concurrency, partial-failure, mail retry, author-ID authorization, anti-abuse, security and legacy-path tests pass on the exact implementation SHA. Green contract CI alone does not satisfy runtime admission.

Until all seven conditions are met, the operation remains non-deployable and clients must remain on the separately governed existing route. This is a fail-closed restriction, not a temporary bypass permission.


## 14. Mandatory mature-project reuse bill of materials

This section is part of the implementation contract, not optional research guidance. Every engineer and every implementation agent working on AUTH-REGISTRATION-DIRECT-W02 MUST use this section as the source of truth. A task is not complete merely because a capability was independently reimplemented or described in documentation.

### 14.1 Required reuse decisions

| Capability | Required upstream project / source | Pin / license | Contractual use and boundary |
|---|---|---|---|
| Identity provider and account lifecycle | Better Auth, through the existing LuckRead W02 provider adapter | Use the exact version already pinned by the current repository lockfile; the inspected baseline had been upgraded to 1.7.30. Re-check the lockfile before implementation; do not copy/fork core. | KEEP and reuse. W02 remains the only identity/credential authority. Do not create a parallel sign-up implementation. |
| Browser/device fingerprint risk evidence | [Mokto/openfingerprint](https://github.com/Mokto/openfingerprint) | Reviewed candidate commit: `035a4b59321cd93f2e126d46d0ae68ba3d2b3de7`; MIT. Revalidate upstream commit, package contents and license before vendoring. | REQUIRED TO EVALUATE, NOT REQUIRED TO ADOPT. The SDK can be assessed for browser-side signal collection, but its authoritative verdict path depends on the separate Rust API; do not deploy that API, Redis, or any additional service. No SDK integration is admitted until privacy purpose/notice, data minimization, spoofability, browser coverage and W02-compatible server-side verification are proven. Fingerprint is probabilistic, low-confidence evidence, never sole proof of identity or an automatic permanent block. |
| Proof-of-work / challenge protocol | [WebDecoy/FCaptcha](https://github.com/WebDecoy/FCaptcha) | Reviewed candidate commit: `9b1a93db5ccf9aeb0f1beb277a53339675ce18bd`; MIT. Revalidate upstream commit, package contents and license before vendoring. | REQUIRED TO EVALUATE, NOT REQUIRED TO ADOPT. Reuse protocol/test ideas only unless a Workers-native implementation is proven without a separately deployed FCaptcha server. The upstream server currently requires a Go/Python/Node runtime or container deployment; do not add that service. Any source port requires file-level provenance, cryptographic review, bounded CPU/memory cost, accessibility and replay/failure tests. |
| Managed bot challenge | [Cloudflare Turnstile](https://developers.cloudflare.com/turnstile/) | Cloudflare service; not an OSS dependency. | USE ONLY if the required site/secret configuration is already present and approved. W02 must perform server-side Siteverify and bind the result to the intended registration action/hostname. Never assume configuration exists; never change production secrets/configuration under this contract. |
| Edge rate limiting | Cloudflare Workers Rate Limiting API / existing repository bindings | Cloudflare platform API; reuse existing bindings only. | KEEP/CONSOLIDATE existing rate-limit capability. Add registration-specific scopes and budgets only within existing approved bindings and topology. Do not describe the API as a strict globally consistent quota; do not add a Worker, database, Queue, or Service Binding. |
| Risk-event / rule / case-management design reference | [tirrenotechnologies/tirreno](https://github.com/tirrenotechnologies/tirreno) | Reviewed reference commit: `3fe61404cf14a8c025f3a2aa49e01415801c9b49`; AGPL-3.0. | PATTERN-ONLY. Study event taxonomy, rule evaluation and analyst case workflow. Do not copy, vendor, link, or derive LuckRead code from AGPL source without a separate legal approval. Do not deploy its service stack. |

### 14.2 Explicitly rejected or unverified candidates

- `trytrench/trench`, reviewed commit `b6050f6e83de586b3c79a728ff6b320935cab378`, AGPL-3.0 and previously assessed as under-development/stale: REJECT; do not add as a dependency.
- ThreatLib: previously referenced repository URL returned 404: REJECT/REMOVE; do not treat it as an available dependency.
- Synapse Shield, FPScanner and Guardpost: NOT VERIFIED. They are not approved implementation dependencies. Reconsider only with a live repository, reproducible build, license review, maintenance/security evidence and a demonstrated Workers-compatible module.
- No other candidate may silently replace a required item. Any substitution requires a reviewed contract change recording why the listed project cannot meet the requirement, its license, pinned commit, security review and migration impact.

### 14.3 Mandatory integration procedure

For every required project, implementation must record all of the following in the PR description or a linked, versioned evidence file:

1. Exact upstream URL, commit/tag, license and date checked.
2. Exact files/packages/functions reused, copied, adapted or deliberately excluded.
3. LuckRead destination paths and the W02 runtime call sites.
4. Workers compatibility evidence; no hidden dependency on Node-only APIs, Rust services, Redis, external databases or unapproved infrastructure.
5. Security adaptations, data minimization, privacy/retention behavior and failure mode.
6. Tests proving the integrated behavior, including adversarial and replay cases where applicable.
7. Dependency/license inventory and attribution notices for any copied or vendored code.

A project marked REQUIRED candidate is not VERIFIED until actual code is integrated and tests execute against that code. A README, architecture note, mock, wrapper that does not invoke the reused implementation, or a list of dependencies does not count as reuse completion. If a project is unsuitable after hands-on compatibility review, record concrete evidence and propose the smallest safe alternative; do not silently omit it.

### 14.4 End-to-end anti-automation behavior

The integrated system must combine independent signals rather than trusting a single fingerprint or challenge:

- existing edge rate limits and bounded global/request/email budgets;
- privacy-safe IP/network and canonical-identifier signals;
- optional device/browser fingerprint evidence with explicit confidence and retention limits;
- server-verified, action-bound challenge results when configured;
- durable W02 risk decision and idempotency state;
- safe telemetry and auditable allow/throttle/challenge/deny outcomes.

Risk decisions must fail closed for missing or invalid mandatory security controls, but must not permanently deny a legitimate user solely because a probabilistic fingerprint is absent, shared, spoofed or changed. Do not expose internal risk thresholds or raw fingerprint material to clients or logs.

### 14.5 Contract continuity and anti-regression rule — mandatory for every round

To prevent implementation from losing earlier requirements or repeating work in a loop, every implementation PR/update MUST carry a compact contract traceability table with these columns:

`Contract requirement | Reused project/module | LuckRead implementation path | Test/evidence | Status | Remaining blocker`

Rules:

- The full requirements in Sections 1–14 remain in force for every round; a later task never supersedes earlier requirements unless a reviewed contract revision explicitly says so.
- Before editing, the implementer must read this complete contract and the current `main` baseline, then inspect the active PR branch and existing implementation to avoid duplicate work.
- Every requirement is tracked as `VERIFIED`, `PARTIAL`, `MISSING`, `BLOCKED` or `NOT VERIFIED`. A status must cite exact code paths, test names and the tested commit SHA; no status may be inferred from prose or a green unrelated CI check.
- Every continuation must resume from the outstanding rows in this traceability table, preserve completed rows, and implement the largest coherent remaining vertical slice. Do not restart planning, reopen VERIFIED work without contradictory evidence, or create repetitive documentation-only rounds.
- Before marking a project or capability complete, prove its actual runtime integration and tests. Before retiring W01 registration code, all earlier requirements, parity checks, migration/reader compatibility, author-ID authorization and registration fault-recovery requirements must be VERIFIED.
- The PR summary must state: current `main` SHA, PR head SHA, requirements completed in this round, requirements still open, reused upstream commits, executed test commands/results, and any environment-only evidence not available.
- A failed check must be fixed on the same coherent implementation branch where possible; do not create a new fragment PR solely to restate or relabel the same unfinished work.
- No production deployment, production DDL/DML, secret/configuration mutation, DNS/WAF change or client cutover is authorized by this continuity rule. Those remain subject to separate explicit approval.

### 14.6 Completion gate for project reuse

AUTH-REGISTRATION-DIRECT-W02 cannot be marked implementation-complete until:

- Better Auth remains the sole identity provider and its current pinned adapter path is tested;
- OpenFingerprint-compatible signal collection is integrated or a concrete incompatibility and approved alternative are evidenced;
- FCaptcha challenge protocol is integrated or a concrete incompatibility and approved alternative are evidenced;
- Turnstile is either verified and integrated using already-approved configuration, or explicitly marked `NOT CONFIGURED / NOT ENABLED` without blocking unrelated local tests;
- existing Workers Rate Limiting bindings enforce registration-specific limits and budgets, with exact runtime evidence;
- Tirreno remains pattern-only unless separate AGPL approval is granted;
- all code-reuse, security, license and traceability evidence is attached to the same implementation PR;
- all earlier Sections 1–13 completion and fail-closed runtime admission conditions remain satisfied.

This section does not assert that any candidate has already been integrated, does not grant production configuration permission, and does not weaken the existing deployment/cutover gates.


## 15. Binding implementation sequence and execution plan

This is the mandatory ordered work plan for completing AUTH-REGISTRATION-DIRECT-W02. It is part of the contract and must remain in the same governing PR as the implementation. Engineers must execute the sequence below in order, keep one coherent implementation branch, and update the evidence/status for each gate. Do not treat this plan as a suggestion or replace it with a newly invented checklist.

### 15.1 Baseline and ownership lock — prerequisite

**Work**
1. Re-read Sections 1–15 and inspect the exact current `main` SHA, all open AUTH-related PRs, branch head/base/diff/reviews/checks.
2. Inventory the real W01 public registration route and every caller of the legacy prepare/recover/confirm/rollback endpoints.
3. Inventory W02 Better Auth materializer, operation coordinator/store, consent/policy artifacts, migrations, existing W01↔W02 Service Binding/authentication, current Queue bindings, and the profile projection writer/consumer.
4. Reconcile the entity/persistence registry and migration ownership against executable code. Identify deployed-reader compatibility and historical data shape before proposing any ownership move.
5. Produce the traceability rows required by §14.5 in the implementation PR description; this is an engineering evidence artifact, not a documentation-only completion.

**Exit gate**
- Every relevant route, table, migration, writer, reader, binding and test has an exact repository path and owner.
- No unknown production schema/data assumption is used.
- No already-VERIFIED implementation is recreated.
- Status: VERIFIED only with exact source/test/SHA evidence.

### 15.2 W02 registration command becomes the only registration authority

**Work**
1. Wire the existing `executeRegistrationOperation` coordinator into a real W02 internal registration command route in `workers/W02-identity/src/index.ts`; do not create a second identity-creation path.
2. Reuse the existing Better Auth identity provider/materializer and the pinned lockfile version. The route must enforce the existing internal W01 caller/transport boundary, strict method/path/body validation, bounded input, safe error mapping and no-store responses.
3. Make the coordinator's callbacks real implementations: identity prepare/recovery must be bound to the operation's reserved identity; consent callback must call the W02-owned durable consent writer. Do not build a W01 profile projection payload.
4. Ensure the command is idempotent across duplicate requests, concurrent reservations, lost acknowledgements, partial failures, lease expiry, recovery and replay. Preserve materialized identities for fenced recovery; never compensate by deleting an identity after an uncertain commit.
5. Validate the active PRIV-004 policy artifact by environment, policy ID/version, effective interval and retention class. Do not substitute DEV policy for PROD or infer legal authority from engineering policy.
6. Resolve fingerprinting/key material using an explicit W02 runtime secret contract. Never reuse W01 secrets implicitly, commit secrets, or make production secret changes.

**Exit gate**
- W02 route integration tests prove success, invalid caller, invalid payload, policy mismatch/expiry, duplicate/replay, concurrent reservation, identity substitution rejection, lease fencing, consent failure recovery and lost-ack recovery.
- Better Auth is the only identity creator; no W01 route can create or prepare an identity after cutover.
- W02 consent evidence is durably persisted under an explicitly approved ownership model; registry/migration/schema evidence agrees.
- No production DDL, secret/configuration change or deployment is performed by this gate.

### 15.3 Anti-automation controls integrated at W02 ingress

**Work**
1. Reuse existing Cloudflare Workers Rate Limiting bindings and define registration-specific request, canonical-identifier and network budgets; document their consistency limits accurately.
2. Integrate Workers-compatible OpenFingerprint client signal collection from the pinned MIT candidate only after validating package contents, APIs, dependencies and license. Store only minimized, purpose-limited risk evidence; never trust it as identity proof.
3. Integrate FCaptcha-compatible challenge issuance and verification from the pinned MIT candidate: short TTL, nonce uniqueness, one-time consumption, registration action/hostname binding, expiry and replay rejection. Adapt storage to existing approved W02 persistence/topology; no new service or database.
4. Integrate Turnstile server-side Siteverify only if approved configuration already exists. If unavailable, explicitly record NOT CONFIGURED / NOT ENABLED and retain the contract's mandatory controls; do not invent credentials or weaken admission.
5. Build a combined risk decision from rate limits, challenge result, privacy-safe network/identifier signals and optional fingerprint evidence. Define bounded outcomes (allow, challenge, throttle, deny), audit reason codes and privacy retention.
6. Use Tirreno only as a design reference; no AGPL code or derivative code.

**Exit gate**
- Tests cover automated bursts, distributed identifier reuse, shared devices/NAT, missing/spoofed fingerprint, challenge expiry/replay/action mismatch, invalid Siteverify, limiter unavailability and false-positive recovery.
- Risk thresholds and raw fingerprint data are not exposed to clients or ordinary logs.
- Every upstream reuse item has code-path, license and test evidence; otherwise it remains PARTIAL/NOT VERIFIED.

### 15.4 W01 becomes a thin ingress/proxy; preserve compatibility until proven

**Work**
1. Change the existing W01 registration route to validate the public request contract and forward it to the new W02 command through the already-existing authorized W01→W02 binding.
2. Forward the idempotency key and correlation/request context without logging credentials or fingerprint secrets. Preserve established public response/error semantics or document and test a deliberate compatible mapping.
3. Remove W01 identity preparation/recovery, registration decision, consent persistence and registration-envelope completion from the active route only after W02 end-to-end tests pass.
4. Keep W01 limited to ingress/transport. It may retain separately governed read-only compatibility mappings, but registration must not create or synchronize a W01 user profile. Do not create a direct client-to-W02 or client-to-database path.

**Exit gate**
- W01 route integration/E2E tests prove W02 is the only identity and consent authority.
- All legacy callers are migrated or explicitly blocked with evidence; no shadow path remains reachable.
- Rollback behavior is safe and does not reactivate dual authority.
- Legacy code is retained until this gate passes; then remove only the proven obsolete W01 registration code and its exclusively-owned persistence artifacts.

### 15.5 Stable W02 author-ID linkage — no registration-time user-profile projection

**Work**
1. W02 Better Auth remains the sole source of the immutable user ID and all account/profile authority.
2. Content-facing ownership/author references store only the immutable W02 user ID (`owner_user_id` / `author_user_id` as appropriate). W01 must not create a second user/account authority or copy email, credentials, sessions, verification state, consent, roles or full profile records.
3. Content creation and ownership changes derive the author ID from authenticated W02 context. Reject client-supplied author IDs unless they are independently matched to the authenticated principal and authorized by the content policy.
4. Public author display fields are read from the existing W02 public-profile API. A cache is permitted only where a demonstrated performance/availability need exists; it must be minimal, rebuildable, explicitly non-authoritative and never required to complete registration.
5. Existing `auth_registration_projection_outbox` schema/data and any historical projection records are retained as legacy compatibility evidence until a separately reviewed migration proves there are no deployed readers or operational dependencies. This stage does not drop tables, delete rows or execute production DDL.
6. Remove the registration-time profile payload construction and outbox write from the W02 registration coordinator. Registration completes after W02 identity and required consent evidence are durable; it does not wait for W01.

**Exit gate**
- W02 registration command and tests prove no W01 profile projection payload is constructed or persisted.
- W03/W05 authoritative content and social write paths derive owner/author IDs from the authenticated W02 principal and prevent client-controlled identity substitution; W01 forwards or consumes those immutable IDs.
- Existing public author reads resolve through W02's public-profile boundary or an explicitly approved non-authoritative cache.
- No registration, verification, consent, idempotency, risk decision or anti-abuse guarantee is weakened.
- Legacy outbox schema/data is not destructively changed in this stage; any later removal requires reader/deployment evidence and separate migration approval.

### 15.6 Ownership, migration and legacy retirement

**Work**
1. Reconcile W02/W01 migration history, constraints, data retention and reader compatibility. Treat consent as legally/audit-sensitive evidence; preserve policy version, purpose, basis, resource owner, retention class and server-calculated retention deadline.
2. Update the entity/persistence registry only to reflect verified executable ownership; do not create speculative registries or unrelated governance work.
3. Prepare additive, reversible migration/rehearsal changes only after schema and deployed-reader evidence is available. Production execution requires separate explicit approval.
4. Remove W01 registration identity/consent writers and obsolete routes only after §§15.2–15.5 pass on the same tested branch.
5. Retain W01 public ingress and content author-ID references; do not create or require an asynchronous profile projection consumer.

**Exit gate**
- Exactly one registration/identity/consent authority exists: W02.
- W01 is public ingress/proxy plus content management with stable W02 author-ID references; any existing Payload Users mapping remains read-only transitional compatibility, never an account/profile authority.
- Registry, migrations, constraints, deployed-reader compatibility and runtime code agree.
- No legacy route, writer, rollback path or recovery routine can recreate dual authority.

### 15.7 Full acceptance and release admission

**Work**
1. Run targeted unit, integration, PostgreSQL migration rehearsal, Worker boundary, security, concurrency, fault-injection and Playwright/E2E tests against the exact final PR head SHA.
2. Run all required repository CI checks; fix failures on the same coherent branch.
3. Attach a final traceability matrix covering every contract section and every reuse candidate, with code paths, test names, exact SHA and honest status.
4. Verify no unapproved Worker/DB/Queue/Service Binding, D1 business fallback, production secret/configuration change or direct client database access was introduced.
5. Present the exact production-only prerequisites and evidence gaps separately. Production DDL, deployment, traffic cutover, DNS/WAF/secret changes remain blocked until separately approved.

**Final acceptance gate**
- Every mandatory requirement in Sections 1–15 is VERIFIED or explicitly classified as an environment-only BLOCKED item with evidence and an approved non-production test substitute.
- No mandatory runtime capability remains MISSING, PARTIAL or NOT VERIFIED.
- All required CI checks are green on the exact PR head SHA; no blocking review remains.
- Only after user approval may a user-created PR be merged. Merge does not authorize production deployment or cutover.

### 15.8 Continuation protocol — no reset, no loop

At every continuation, the implementer must:
1. Read this complete contract and the latest traceability matrix.
2. Inspect current `main`, the same active PR, its head SHA, changed files and exact-SHA checks.
3. Select the earliest incomplete gate in §§15.1–15.7 and implement its largest coherent executable slice.
4. Preserve all previously verified work and update only statuses affected by new evidence.
5. Run the narrowest relevant tests immediately, then broader CI when the slice is integrated.
6. Continue to the next dependent slice without asking the user to restate the contract. Pause only for explicit permission boundaries (production mutation/deployment/cutover, secret/config changes, or merge authorization).

No phase may be declared complete from a plan, checklist, passing unrelated workflow, or green docs-only check. The implementation must prove the behavior in code and tests.

## 16. Global platform-grade registration contract upgrade (v2.0.0)

### 16.1 Objective and benchmark boundary

This contract is upgraded to define a globally usable, abuse-resistant, privacy-preserving registration system using publicly documented capabilities of mature platforms (including X, TikTok and Google) as design references. It does not claim access to or reproduce any competitor's private implementation, risk models, thresholds, source code or internal service topology.

The objective is not feature-count parity. LuckRead must provide equivalent classes of user-facing registration assurance: accessible signup, reliable verification, proportionate risk challenges, account uniqueness, safe recovery from interrupted operations, transparent consent, privacy controls, operational observability and independently verifiable release evidence.

The current delivery remains **Registration Stage B (R1–R8)**. Account lifecycle Stage B2 and broader platform governance stages are architectural follow-ons; they must not be represented as implemented and must not block Stage B once its own acceptance criteria are met.

### 16.2 Scope, ownership and architecture invariants

1. W02 + the configured Better Auth integration remain the sole identity and registration authority. Better Auth is used through the existing LuckRead adapter; no second identity provider, credential store or signup path is permitted.
2. W01 may remain the existing public ingress/proxy and read-only Payload compatibility layer. It does not receive a registration-time profile projection event and must not make registration risk decisions, create identities, write credentials, decide consent, or own registration idempotency.
3. Neon remains the existing authoritative persistence platform. Reuse existing tables, migrations, Cloudflare bindings, queues and service bindings only after source/schema/runtime compatibility is proven.
4. No new Worker, database, Redis, Queue, Service Binding, hosted fraud platform, cron pipeline or independent identity service is authorized by this contract.
5. Do not modify Better Auth Core or Payload CMS Core. Do not weaken AUTH-013 activation, password policy, consent, idempotency, rate-limit or audit guarantees.
6. All clients consume a LuckRead-owned versioned API and stable error/response DTOs; clients never call Better Auth internal endpoints as a public contract.
7. Registration must remain usable without requiring optional future account features such as MFA, Passkey, phone login or social login.

### 16.3 Registration experience and identity-input policy

The Stage B registration contract MUST specify and test:

- Email normalization rules, internationalized-domain handling, canonical comparison, verification ownership and duplicate-account behavior. Do not silently apply provider-specific transformations such as stripping dots or plus tags.
- Username canonicalization, reserved/system names, Unicode policy, confusable and mixed-script handling, prohibited impersonation patterns, deterministic availability checks and race-safe uniqueness. Preserve immutable internal user IDs independently of mutable handles.
- Name, username and password input bounds using Unicode-aware definitions; reject malformed encodings and ambiguous normalization. Keep the approved 15–128 Unicode code-point password policy unless a separately reviewed security decision changes it.
- Clear field-level errors, keyboard/screen-reader support, focus order, accessible challenge alternatives, mobile-friendly flows, localization-ready messages and no avoidable loss of entered data on retry.
- Enumeration-resistant public behavior: response bodies, status codes, timing and resend flows must not reveal whether an email or username belongs to an existing account beyond the minimum necessary UX disclosure.
- A stable pending-verification state. A newly created identity must not receive authenticated privileges or become ACTIVE merely because the signup request succeeded or a projection row exists.
- No requirement to collect phone number, contacts, precise location, biometric data or device fingerprint by default.

### 16.4 Authentication method extensibility (future-compatible, not current implementation scope)

The architecture must leave a safe extension point for email/password, verified phone, Apple/Google/OIDC and other approved providers, while Stage B implements only the methods explicitly enabled in the current product decision.

Before any additional method is enabled, its own admission checklist MUST cover:
- Provider issuer/audience/nonce/state/PKCE/signature validation as applicable; redirect URI allowlists and callback replay protection.
- Account-linking rules that prevent email-claim collisions and account takeover; verified-email semantics must be provider-specific and explicit.
- Stable internal subject IDs, provider subject uniqueness, unlink/recovery safeguards and audit events.
- Phone/SMS country eligibility, number recycling, SIM-swap and SMS pumping budgets if phone verification is introduced.
- Provider outage, rate limit, revoked consent, changed email and callback retry behavior.
- UX, localization, privacy notice, consent purpose and data-retention changes.

A provider button, SDK dependency or Better Auth plugin being present is not evidence that the method is configured, safe or accepted.

### 16.5 Adaptive anti-automation and abuse-resistance requirements

The system MUST implement server-enforced, layered controls proportionate to observed risk, with an auditable policy version:

1. Edge/network budgets using already-approved Cloudflare rate-limiting capabilities, with documented key dimensions, consistency limitations, burst/window semantics and fail-open/fail-closed behavior.
2. W02 application budgets by canonical identifier digest, idempotency key, network signal, challenge attempt, email destination and global cost. Never use raw credentials or unkeyed personal identifiers as limiter keys.
3. Server-side challenge verification for any enabled challenge: secret handling, hostname/action binding, expiry, single-use/replay protection, timeout, provider outage, response validation and test coverage.
4. Risk signals such as velocity, disposable-email intelligence, automation/tamper signals and network reputation are low-confidence inputs with provenance, purpose, retention and confidence documented. No single weak signal may permanently block a legitimate user.
5. Step-up challenges are triggered by a documented risk policy. Provide accessible alternatives and a recovery/appeal route; do not silently require camera, face scan or biometric liveness for ordinary signup.
6. Liveness/biometric checks, if ever considered, require separate privacy/legal review, necessity/proportionality assessment, explicit user notice, alternative route, vendor/data-flow review and separate approval. They are not authorized as a Stage B default.
7. Defend credential stuffing, automated account creation, email bombing, SMS pumping (if later enabled), referral/invite abuse and challenge farming through explicit budgets, telemetry and adversarial tests.
8. Abuse policy must prevent attacker-controlled risk signals from creating permanent denial of service. Define cooldowns, challenge retry limits, human review/appeal, false-positive monitoring and policy rollback.

### 16.6 Email verification and delivery assurance

The contract MUST define verification token entropy, purpose binding, account binding, expiry, single-use consumption, replay behavior, resend cooldown, destination budgets, anti-enumeration and secure invalidation. Tokens and verification URLs must never appear in logs, analytics, traces, support exports or projection events.

Email delivery must have a documented provider adapter and operational evidence for:
- accepted, deferred, bounced, complained, suppressed and permanently failed delivery outcomes where the provider exposes them;
- idempotent send intent, bounded retries, deduplication and no unbounded retry loops;
- sender-domain authentication (SPF, DKIM, DMARC) and safe link/domain configuration as deployment prerequisites;
- provider outage, delayed delivery, invalid destination, bounce/complaint and suppression-list behavior;
- resend abuse budgets, cost limits, alerting and recovery without creating duplicate identities.

Provider delivery acceptance is not proof of inbox delivery. Tests and dashboards must distinguish enqueue, provider acceptance, delivery/bounce feedback and user verification completion.

### 16.7 Privacy, consent and data governance

Every collected field and risk signal MUST have a documented purpose, lawful-basis/consent determination where applicable, data owner, access role, retention class, deletion/rectification path and audit requirement.

Required controls:
- Data minimization and purpose limitation; no hidden enrichment or unrelated cross-site tracking for signup.
- Versioned, locale-aware, purpose-specific consent records with timestamp, policy version, source/client, withdrawal/change semantics and durable audit history. Do not bundle optional marketing consent with necessary service terms.
- Retention limits for IP/network metadata, device/automation signals, email delivery metadata, idempotency fingerprints and challenge evidence; automatic expiry/deletion must be testable.
- Secrets, passwords, hashes, verification/reset tokens, session tokens, challenge secrets and provider credentials must not enter logs, analytics, outbox payloads or support tools.
- Least-privilege access, access audit, redaction, incident response and breach containment for registration data.
- Regional privacy/legal applicability review before launch in each market, including GDPR/UK GDPR, applicable US state privacy laws (including CCPA/CPRA where applicable), and child-safety/age rules applicable to the product and jurisdiction.
- No claim of global legal compliance based solely on a contract checklist. Legal applicability and operational implementation require jurisdiction-specific review and evidence.

### 16.8 Age, child safety and regional policy

Before enabling registration in a country/region, the product owner MUST record the supported territory, minimum age rule, age-assurance approach, parental/guardian requirements if applicable, restricted features, notice/consent requirements, data retention and escalation path.

The system must not collect a full date of birth or identity document by default if a less intrusive method is sufficient. Age gates must be server-enforced and resistant to trivial client bypass. Where age cannot be reliably established, the policy must define a safe, proportionate outcome and an appeal/correction path.

For Stage B, implement only the age/territory rules already approved for LuckRead's initial launch markets; do not invent universal thresholds or claim COPPA/GDPR compliance without legal review. Market expansion is blocked until the relevant policy and operational controls are approved.

### 16.9 Reliability, capacity and disaster recovery

Registration is a critical identity write path. The release package MUST define measurable SLI/SLOs and error budgets for:
- registration API availability and latency (separately for normal and challenged requests);
- identity-creation success and duplicate-prevention correctness;
- verification-send enqueue/provider acceptance and verification completion;
- idempotency replay correctness and unknown-commit recovery;
- W02 public-author lookup failures and transitional legacy author-reference lookup health;
- challenge-provider availability and fallback behavior.

Numerical targets must be proposed from product expectations, measured against representative load and approved before production admission; do not invent competitor parity or present unmeasured targets as achieved.

Required exercises include Neon connection/pool exhaustion, transient database errors, timeout after commit, Worker restart, provider/mail outage, duplicate/out-of-order events, queue delay, W01 unavailability, region/network degradation, rate-limit backend behavior and restoration/reconciliation. Define RTO/RPO for registration state and evidence, and prove restore/replay procedures in non-production.

### 16.10 Threat model and security verification

Maintain a registration-specific threat model with assets, trust boundaries, attacker capabilities, abuse cases, mitigations, residual risks and test evidence. At minimum cover:
- account enumeration, username/email squatting, Unicode/confusable impersonation;
- credential stuffing, password spraying, brute force, weak/reused/compromised passwords;
- idempotency replay, key reuse with altered payload, concurrent races, lease expiry/fencing and unknown commit outcomes;
- verification token theft/replay, email bombing, mailbox takeover and malicious redirects;
- challenge bypass, automation evasion, proxy rotation, distributed abuse and false positives;
- CSRF, origin abuse, request smuggling/oversize payloads, injection, SSRF where relevant, secret leakage and supply-chain compromise;
- unauthorized author-ID substitution and content ownership escalation;
- privacy leakage through logs, analytics, support tooling, URLs and third-party providers.

Map applicable OWASP ASVS and OWASP API Security Top 10 controls to contract IDs, executable tests or documented manual checks. Record exceptions with owner, rationale, compensating control and expiry; no blanket "OWASP compliant" claim is permitted.

### 16.11 Observability, incident response and abuse operations

Use privacy-minimized, structured telemetry with correlation IDs and policy/version identifiers. Dashboards and alerts MUST cover registration outcomes, validation failures, challenge pass/fail/provider outage, rate-limit actions, mail pipeline states, idempotency conflicts, Neon errors, operation lease recovery, legacy author-reference lookup failures and W02 public-profile resolution failures.

Define runbooks for:
- registration outage and safe degraded mode;
- email provider incident and resend suppression;
- challenge provider incident and risk-policy fallback;
- suspected automated signup campaign;
- account enumeration or credential-stuffing campaign;
- data leakage/secret exposure;
- false-positive surge and appeal backlog;
- recovery/reconciliation after partial commit.

Every automated restriction must have a reason category, policy version, expiry/review rule and safe user-facing explanation. Security telemetry access and operator actions must be auditable.

### 16.12 Supply-chain and mature-project reuse governance

Reuse-first order remains binding:
1. existing LuckRead implementation and approved bindings;
2. capability already supported by the pinned Better Auth version/configuration;
3. already-approved Cloudflare capability;
4. small maintained permissively licensed library;
5. narrowly reviewed source port;
6. minimal LuckRead-specific code.

For each dependency or source port, record exact version/commit, license, maintenance signal, transitive dependencies, Worker/runtime compatibility, security advisories, data flow, bundle/runtime cost, tests and rollback plan. No dependency is admitted because it appears in research. Pin versions, run dependency/license/security checks and document update ownership.

### 16.13 Release acceptance, evidence and non-regression

The Stage B acceptance matrix MUST link each R1–R8 requirement and each applicable §16 control to:
- unique requirement ID and severity;
- implementation file/route/configuration;
- data schema/migration and owner where applicable;
- named automated test, integration/E2E/fault-injection test or justified manual check;
- exact commit SHA and CI run/check;
- expected and observed result;
- evidence artifact and reviewer;
- status: OPEN, IN_PROGRESS, BLOCKED, FIXED, VERIFIED or CLOSED.

Stage B cannot be accepted while any mandatory registration control is MISSING, PARTIAL or NOT VERIFIED. A green docs-only workflow, unit-only suite, dependency presence, contract statement or static route declaration is not runtime proof.

The exact final PR head must pass all required repository checks, security/dependency scans, Worker tests, Neon/PostgreSQL integration tests, concurrency tests, fault-injection tests and App/H5/Web registration E2E. No skipped/neutral/cancelled required check may be treated as green. No test bypass, weakened assertion, mock-only substitution or unrelated passing workflow may satisfy a gate.

Production readiness remains a separate decision requiring exact-SHA evidence, risk acceptance, deployment/cutover approval and rollback rehearsal. Merging a contract or implementation PR does not authorize production migration, secret/configuration changes, deployment or traffic cutover.

### 16.14 Explicit phase boundary

**Stage B — current registration delivery (must complete now):**
- R1 email registration, email canonicalization and username normalization/uniqueness;
- R2 password policy, strength and safe handling;
- R3 email verification, expiry, resend and recovery;
- R4 Better Auth identity and Neon persistence consistency;
- R5 idempotency, concurrency, lease/fencing and unknown-commit recovery;
- R6 edge/application abuse budgets, approved challenge verification and email abuse protection;
- R7 consent evidence, audit and durable event/projection intent;
- R8 App/H5/Web E2E, fault injection, observability and final security acceptance.

**Stage B2 — later account lifecycle (planned, not a Stage B blocker):**
MFA/2FA, Passkeys, OAuth linking/unlinking, password reset/change hardening beyond the signup path, phone enrollment, session/device management, account recovery, username changes and account deletion/export.

**Stage C — later global identity and compliance expansion:**
Additional signup providers, phone/SMS signup, regionalization, jurisdiction-specific age/consent/privacy operations and localized policy rollout.

**Stage D — later advanced risk and platform operations:**
Advanced risk models, human review tooling, liveness/biometric options subject to separate approval, abuse intelligence sharing, large-scale multi-region resilience and advanced incident operations.

No Stage B2/C/D capability is to be falsely marked implemented, pulled into the current implementation branch without need, or used to delay Stage B once its own mandatory gates pass. Conversely, Stage B must not be declared globally launch-ready in a territory whose legal, age, privacy, delivery or operational prerequisites have not been approved.

### 16.15 Approval and change control

This v2.0 contract upgrade is a planning and implementation requirement, not production authorization. Any change to identity authority, persistence topology, new infrastructure, production DDL, secrets, DNS/WAF, provider activation, data collection, biometric processing, deployment or traffic cutover requires the relevant independent review and explicit approval.

Contract owner must keep a decision log for accepted risks, deferred features, market restrictions, dependency admission and exceptions. Changes must preserve backward compatibility and must not silently reduce previously accepted security guarantees.



### 16.16 GitHub mature-project reuse audit — 2026-12-20

This subsection records a targeted, repository-and-upstream inspection. It is a dependency admission decision, not a claim that a candidate has been integrated. Repository metadata, README/runtime requirements and the LuckRead W02 package manifest were inspected on 2026-12-20. Re-check upstream commit, release, license and advisories at implementation time; repository stars and recent pushes are signals, not proof of security or production maturity.

#### 16.16.1 Current LuckRead baseline that must not be replaced

- W02 package manifest pins `better-auth@1.7.30`, `@better-auth/utils@0.5.0` and `pg@8.20.0`; it does not declare Drizzle ORM.
- Better Auth remains the only identity provider. Existing W02 Better Auth schema/migration governance and direct PostgreSQL integration remain authoritative.
- The root LuckRead manifest already contains `@moderation-api/unicode-spoofing@0.4.0`; repository code uses it in W03 publish preflight. Its presence in the root manifest does not prove that the isolated W02 Worker bundle can import it.
- Existing W02 registration operation store/coordinator and existing outbox/persistence contracts must be inspected before introducing any library. A library must not create a parallel idempotency table, transaction boundary, event bus, or identity authority.
- No candidate admission authorizes new Worker/Service Binding, Redis, Queue, broker, database, container, hosted risk service, production migration, secret/configuration change or deployment.

#### 16.16.2 Candidate decision matrix

| Capability / upstream | Observed upstream evidence | LuckRead compatibility finding | Decision |
|---|---|---|---|
| Better Auth core — [better-auth/better-auth](https://github.com/better-auth/better-auth) | Already pinned in W02 at 1.7.30; existing provider/schema contracts and tests are in repository. | Directly matches the required identity authority and already integrated. Use the installed capabilities before writing custom lifecycle code. | **ADOPT — already in use.** Do not fork or add another auth system. |
| Better Auth username plugin (same pinned upstream) | Source at tag `v1.7.30` provides configurable username validator, normalization, min/max lengths, display username handling, immutable username option and unique username schema field. Default normalization is lowercase and default validation is ASCII alphanumeric/underscore/dot. | W02's current `buildLuckReadAuth` imports `bearer` and `twoFactor`; the inspected file does not currently import the username plugin. The plugin can remove custom endpoint/validation work, but its schema fields and defaults must be reconciled with LuckRead's existing username, Unicode normalization, reservation and migration contracts. | **HIGH-PRIORITY ADAPT_CANDIDATE.** Evaluate against existing schema before enabling. Supply LuckRead's own validator/normalizer; do not accept the default ASCII-only policy or assume plugin schema generation is migration-free. |
| Better Auth CAPTCHA plugin (same pinned upstream) | Source at tag `v1.7.30` includes a built-in CAPTCHA plugin with Cloudflare Turnstile provider, server-side Siteverify, optional expected action and allowed-hostname checks, and endpoint matching. | This may eliminate a custom Turnstile verification adapter in W02. It still requires an already-approved secret/configuration, correct endpoint coverage, request/action/hostname binding, and tests. It does not replace rate limits or adaptive risk policy. | **HIGH-PRIORITY ADAPT_CANDIDATE.** Prefer this official plugin over custom Siteverify code if it matches W02's endpoint contract and existing config. No secret/binding changes or production activation are authorized. |
| Better Auth email OTP plugin (same pinned upstream) | Source at tag `v1.7.30` includes email OTP issue/check/verify flows and configurable delivery hooks/rate limits. | LuckRead already has a Better Auth email-verification callback, Resend delivery integration, token lifecycle and activation persistence. Switching to OTP would change UX, token semantics and recovery paths without a demonstrated gap. | **NOT_NEEDED_FOR_STAGE_B.** Keep current email-link verification unless a product decision explicitly changes the verification method. Reuse only if a concrete missing capability is demonstrated. |
| Cloudflare adapter examples — [zpg6/better-auth-cloudflare](https://github.com/zpg6/better-auth-cloudflare) | MIT; repository metadata showed 602 stars and latest push 2026-10-12. README documents Workers/Hono examples, Hyperdrive and PostgreSQL through Drizzle ORM, with optional KV/R2 and CLI provisioning. | Relevant Worker integration reference, but its primary Postgres path is Drizzle-based while W02 currently uses `pg` directly. CLI may provision or migrate Cloudflare resources; do not run it. Replacing the current driver/ORM or changing topology is outside scope. | **REFERENCE_ONLY.** Inspect only isolated Hono/Worker request-context and adapter patterns; no package adoption until a minimal proof demonstrates compatibility with the existing W02 `pg` transaction/session model without new infrastructure. |
| Authentication starter — [rounverr/tba](https://github.com/rounverr/tba) | MIT; repository created 2026-11-24, 1 star at audit time; Astro/React/Hono/Better Auth/Drizzle template. | New low-adoption starter, duplicates the existing LuckRead app and W02 integration, and is not evidence of a mature registration runtime. | **REJECT_AS_RUNTIME / REFERENCE_ONLY** for isolated UI or Hono examples. Do not import its auth or database architecture. |
| Browser risk SDK/API — [Mokto/openfingerprint](https://github.com/Mokto/openfingerprint) | MIT; repository metadata showed 7 stars and latest push 2026-12-16. README describes a zero-runtime-dependency TypeScript SDK plus separate Rust API. SDK posts evidence to `/v1/identify`; server-side verdict requires `/v1/check`. API architecture uses Redis for cached registry/identification state and optional PostgreSQL visitor reconciliation. | Browser SDK alone does not provide an authoritative W02 risk verdict. Full path needs a separate Rust service and Redis, prohibited by current topology; signals are pseudonymous and probabilistic and require privacy review. | **NOT_ADMITTED.** SDK-only collection may be reconsidered only after purpose/notice, consent/legal review, minimization, false-positive evaluation and a W02-compatible server-side design are proven without new infrastructure. Never hard-block solely on fingerprint. |
| Bot challenge — [WebDecoy/FCaptcha](https://github.com/WebDecoy/FCaptcha) | MIT; repository metadata showed 319 stars and latest push 2026-12-19. README includes Better Auth and Hono examples, replay/failure and accessibility tests, but the product is a separately hosted/self-hosted service; self-host instructions use Docker and upstream server implementations list Go/Python/Node runtimes. | Stronger research candidate than a toy CAPTCHA, but not a Cloudflare Worker library. Its Better Auth example still verifies against an FCaptcha server. Running its server would add an unapproved service. | **PATTERN_ONLY.** Reuse evaluation criteria, token/siteverify contract ideas and test cases. No separate FCaptcha service and no copied cryptographic implementation without file-level review and Worker resource/security tests. |
| Unicode spoofing — [moderation-api/unicode-spoofing](https://github.com/moderation-api/unicode-spoofing) | MIT; zero runtime dependencies; dual ESM/CommonJS; README documents UTS #39 confusable skeleton, mixed-script, invisible and combining-mark signals. Repository metadata showed 6 stars and latest push 2026-10-01. LuckRead root already pins 0.4.0 and W03 uses it. | The most immediately reusable non-auth library found. It detects spoofing signals; it is not a canonical username uniqueness algorithm and must not silently rewrite handles. W02 package isolation/bundle compatibility is not yet proven. | **ADAPT_CANDIDATE.** Reuse the existing pinned dependency and W03-tested behavior only after confirming W02 bundling/runtime, test coverage and a conservative policy. Keep canonicalization, database uniqueness and reservation rules separate. No new dependency version or migration without review. |
| Atomic lifecycle / idempotency / audit / outbox — [jajego/interlock](https://github.com/jajego/interlock) | Apache-2.0; README explicitly labels the npm `next` line Alpha. PostgreSQL driver requires `pg`, ESM and Node.js 22.14+; Interlock owns the top-level transaction and requires Read Committed. | W02 already has a purpose-built operation coordinator/store and uses `pg`; Interlock's transaction ownership and driver assumptions could conflict with the existing transaction and fencing contract. | **PATTERN_ONLY; NO PACKAGE ADOPTION.** Compare its CAS, append-only history and idempotency conformance ideas against current W02 tests. Do not add its migration or create a second transaction owner. |
| PostgreSQL outbox/inbox — [Zehelein/pg-transactional-outbox](https://github.com/Zehelein/pg-transactional-outbox) | MIT; TypeScript library with PostgreSQL integration tests; README examples use external brokers such as RabbitMQ; development toolchain requires Node.js 24. | The library expects a listener/broker delivery architecture not admitted by this contract. W02 already has an outbox persistence direction; importing a second dispatcher would duplicate delivery semantics. | **PATTERN_ONLY.** Reuse test cases and delivery invariants only if they strengthen the existing W02 outbox/consumer. No broker, listener service or second outbox schema. |
| HTTP idempotency — [nestarc/idempotency](https://github.com/nestarc/idempotency) | MIT; current README describes v1.2.0, NestJS 10/11/12, Express/Fastify, PostgreSQL `pg` and optional Redis adapters. It documents replay, request-fingerprint mismatch and processing leases. | W02 is a Hono/Cloudflare Worker and does not run NestJS. Its storage adapter and transaction assumptions are not drop-in compatible; its own documentation does not claim exactly-once business effects across arbitrary DB transactions. | **PATTERN_ONLY / NO PACKAGE ADOPTION.** Reuse protocol edge cases and conformance tests, not decorators, Nest runtime or storage tables. |

#### 16.16.3 Required implementation consequences

1. **Do not add a new identity framework.** Keep Better Auth 1.7.30 as pinned by the W02 manifest. Before implementing custom username validation or Turnstile verification, evaluate the official v1.7.30 username and CAPTCHA plugins; they are part of the already-pinned dependency, not a new external service. Version changes remain governed by the Better Auth version contract and migration admission.
2. **Do not add better-auth-cloudflare or TBA as runtime dependencies now.** The former is a useful adapter reference but its Drizzle-first setup does not match the current W02 direct-`pg` implementation; the latter is a low-adoption starter and duplicates the existing product.
3. **Use the existing Unicode spoofing dependency as a narrow secondary signal candidate.** Before use in W02, add a focused compatibility proof for ESM/bundling, Workers execution, representative Unicode cases and safe policy outcomes. Detection must not become an undocumented username rewrite. Canonical username equality and uniqueness remain W02/Neon-owned.
4. **Do not make OpenFingerprint or FCaptcha a mandatory runtime dependency.** Both require separate service/API capabilities for their full authoritative paths. Under the no-new-infrastructure rule, they remain evaluation/pattern sources unless a Worker-native, privacy-reviewed and independently tested alternative is proven.
5. **Do not adopt Interlock, pg-transactional-outbox or nestarc/idempotency wholesale.** W02 owns its current registration transaction, idempotency, fencing and outbox protocol. Compare upstream conformance cases and port only narrowly scoped, license-reviewed tests or algorithms where they close a demonstrated gap.
6. **Prioritize existing platform capabilities before OSS:** Better Auth email verification; current W02 rate-limit/runtime bindings; existing Cloudflare Turnstile only if already configured and approved; existing Neon constraints/transactions; current mail provider. Verify the actual deployed/configured capability before marking it available.
7. Every future adoption decision must add a row to the dependency/provenance ledger with exact upstream commit or release, license, files/functions reused, destination path, runtime proof, security/privacy review, tests, rollback and owner. A README review or repository star count is not implementation evidence.

#### 16.16.4 Net result and remaining bespoke surface

The audit identifies one existing dependency with a plausible narrow reuse path for Unicode spoof detection and one high-value existing platform (Better Auth) already adopted. Cloudflare adapter examples and the other projects reduce research and test-design effort, but none is currently approved as a drop-in replacement for W02's registration operation coordinator, transactional consent handling, registration-specific risk policy, or W02 author-ID linkage and public-profile resolution.

The following remain LuckRead-specific until an upstream component is proven compatible with the existing authority and persistence boundaries: registration command DTO/route, AUTH-001 idempotency and fencing integration, consent purpose/version admission and durable write, adaptive abuse policy composition, email-provider delivery/suppression integration, and authenticated author-ID linkage/authorization. Keep these implementations minimal and test against existing contracts; do not create generic frameworks for their own sake.

This audit is not runtime integration evidence, does not change production configuration, and does not authorize new infrastructure, schema changes, deployments or cutover.


### 16.17 Better Auth official plugin capability inventory and LuckRead adoption policy — 2026-12-20

This inventory is pinned to the Better Auth upstream tag `v1.7.30` (upstream commit `a2f7093025adb15689206910923ccbf8850c2d26`) and compared with the current official plugin catalog. The W02 package remains pinned to `better-auth@1.7.30`. A feature listed in current documentation but absent from that exact tag is NOT available to W02 until a separately reviewed version upgrade. "Use all features" means adopt every capability with a real LuckRead use case and safe compatibility; it does not mean blindly install every plugin.

#### 16.17.1 Existing activation verified in W02 source

- `bearer()` is already imported and enabled in `workers/W02-identity/src/auth/better-auth.ts`.
- `twoFactor(...)` is already imported and enabled, with TOTP, encrypted backup codes, no trusted-device bypass, and W02-specific replay/audit controls.
- Core email/password signup, required email verification, password reset delivery, session persistence, user additional fields, and PostgreSQL integration are configured in the same W02 auth builder.
- Username is currently a custom Better Auth `user.additionalFields.username` field, NOT the official Username plugin.
- CAPTCHA is not enabled in the inspected W02 plugin array.
- The manifest pins `better-auth@1.7.30`, `@better-auth/utils@0.5.0`, and `pg@8.20.0`; no Drizzle adapter is declared.

#### 16.17.2 Official plugins present in the exact v1.7.30 source tree

The upstream `packages/better-auth/src/plugins` directory at the pinned tag contains: Access, Additional Fields, Admin, Anonymous, Bearer, CAPTCHA, Custom Session, Device Authorization, Email OTP, Generic OAuth, Have I Been Pwned, JWT, Last Login Method, Magic Link, Multi Session, OAuth Popup, OAuth Proxy, One Tap, One-Time Token, Open API, Organization, Phone Number, Sign In With Ethereum (SIWE), Test Utils, Two Factor, and Username.

The v1.7.30 monorepo also contains separate packages for Passkey, SSO, SCIM, OAuth Provider, MCP, CIMD, API Key, i18n, Stripe and supporting adapters. These are not all imports from `better-auth/plugins`; use their exact package and version only after checking the pinned tag's package exports and peer/runtime requirements.

#### 16.17.3 Adoption matrix

| Capability | LuckRead disposition | Reason / required guard |
|---|---|---|
| Username | **ADAPT — Stage B priority** | Replace duplicated custom username behavior only after comparing the official plugin's fields, validators, normalization and schema with current Neon username/handle reservations, Unicode policy and existing migrations. Preserve LuckRead's Unicode policy; never silently rewrite public handles. |
| CAPTCHA | **ADAPT — Stage B priority** | Prefer official Cloudflare Turnstile Siteverify over a bespoke verifier if the pinned plugin's endpoint coverage, action/hostname validation, secret binding and Worker behavior pass tests. Keep W02 rate limits and risk policy; CAPTCHA is not the whole anti-abuse system. |
| Have I Been Pwned | **ADAPT — Stage B security candidate** | Evaluate password breach checking for signup and password change/reset. Verify k-anonymity/privacy behavior, network dependency, timeout/fail-open policy, latency, rate limits and Worker compatibility. Never log or transmit raw passwords to a third party. |
| i18n | **ADAPT — Stage B UX candidate** | Use official localized Better Auth error messages where supported; keep LuckRead App/H5/Web copy and locale negotiation in clients. No duplicate error translation layer. |
| Last Login Method | **ADAPT — Stage B2 candidate** | Useful for account security UX and recovery hints. Verify schema footprint, privacy and whether it duplicates existing auth-method audit records before enablement. |
| Passkey | **ADAPT — Stage B2 priority** | Official separate package; add WebAuthn/passkey enrollment and sign-in after browser, iOS/Android, origin/RP-ID, recovery, account-linking and Neon schema tests. Keep password/email fallback and prevent account takeover through unsafe linking. |
| Magic Link | **DEFER / OPTIONAL** | This is passwordless sign-in, not the same as current email-address verification. Evaluate only as a separate login method; do not replace the existing email verification lifecycle or enable it without abuse and session tests. |
| Email OTP | **NOT NEEDED by default** | Existing email-link verification and Resend delivery already serve signup verification. Add only if product UX specifically requires OTP; avoid parallel token systems. |
| Phone Number | **DEFER — Stage C** | Requires SMS provider, cost controls, phone ownership verification, regional availability, SIM-swap and anti-enumeration controls. No SMS provider or phone signup activation is implied. |
| Generic OAuth / One Tap / OAuth Popup | **ADAPT — Stage C** | Use for explicitly selected external providers, including Google/Apple where supported. Enforce verified-email and account-linking rules, state/PKCE/nonce, callback allowlists and provider outage recovery. Do not enable implicit signup or unsafe email-only account linking. |
| Multi Session | **EVALUATE — Stage B2** | Adds concurrent account/session switching semantics, not a substitute for normal multi-device sessions. Enable only if App UX requires multiple simultaneous accounts in one browser/client; test revocation and isolation. |
| Admin | **DO NOT ENABLE GLOBALLY** | W02/LuckRead already has an explicit role/permission system and L8 account-management direction. Plugin admin roles must not bypass the platform's permission source, operator MFA, audit or separation of duties. Re-evaluate only as a tightly scoped adapter if it can map to existing authority. |
| Organization | **DEFER — enterprise phase** | Useful for company workspaces, teams and membership, but LuckRead's creator/MCN/merchant/game-company relationships and business verification are domain models, not automatically Better Auth organizations. Use only for real tenant/workspace membership and map roles explicitly. |
| SSO / SCIM | **DEFER — enterprise phase** | Strong enterprise capabilities, but SCIM requires native interactive DB transaction support and its own provisioning ownership; prove direct-`pg` Worker compatibility before any adoption. SSO provider registration must be admin-controlled, domain-verified and audited. |
| API Key | **ADAPT — developer platform phase** | Potentially useful for approved creator/merchant/developer APIs. Requires scoped keys, one-time secret display, hashing, rotation, revocation, quotas, audit and server-side authorization. Never treat API keys as user sessions or expose broad keys to the mobile app. |
| JWT | **EVALUATE — service integration only** | Use only where an external service genuinely needs verifiable JWTs and key rotation/JWKS. Do not replace W02's existing session authority or issue long-lived bearer credentials unnecessarily. |
| Bearer | **ADOPT — already enabled** | Existing plugin is active. Audit endpoint scopes, token lifetime, revocation and leakage protections; bearer tokens are not a reason to bypass session or permission checks. |
| One-Time Token | **ADAPT — targeted flows** | Candidate for narrowly scoped, expiring, single-use actions (e.g. secure handoff) only when it does not duplicate current verification/reset tokens. Require purpose binding, audience, expiry and replay tests. |
| OAuth Provider / MCP / CIMD / Device Authorization | **DEFER — platform ecosystem** | Useful if LuckRead intentionally becomes an identity provider for third-party apps, MCP clients or limited-input devices. Requires client registration/consent, scopes, redirect URI governance, token revocation and threat modeling; not required for signup. |
| Agent Auth New | **NOT IN v1.7.30 INVENTORY; FUTURE REVIEW** | Present in the current official catalog, but not evidenced in the pinned v1.7.30 plugin tree. Do not import or claim support without a reviewed Better Auth version upgrade and agent-identity threat model. |
| Anonymous | **NOT ENABLED by default** | Guest sessions can complicate account conversion, abuse, consent and identity uniqueness. Only adopt if LuckRead introduces an explicit guest product flow with safe account claiming. |
| SIWE / Ethereum | **EXCLUDE unless product requirement** | Wallet authentication is not a general substitute for email/social identity; it introduces wallet ownership and recovery semantics not currently required. |
| Custom Session / Access / Additional Fields | **USE SELECTIVELY** | Core session and additional fields already exist. Do not layer duplicate session payloads, permission engines or user profile fields; use only where a measured gap exists. |
| Open API / Test Utils | **ADOPT for developer/test tooling only** | Generate/validate API documentation and strengthen integration/E2E tests; never expose test utilities or generated debug surfaces in production. |
| Stripe / other payment plugins / Dub | **EXCLUDE from identity scope** | LuckRead already has W07 subscription/entitlement and payment domain boundaries. Do not duplicate billing, subscriptions, entitlements or attribution inside the identity provider. |

#### 16.17.4 Execution order and acceptance

1. **Stage B — current registration/security closure:** evaluate and, if compatible, integrate official Username and CAPTCHA; evaluate Have I Been Pwned without leaking passwords; adopt i18n only where it removes duplicated Better Auth error mapping. Every change must include schema diff review, Worker bundle proof, route coverage, security/fault tests and exact-head CI.
2. **Stage B2 — account security/lifecycle:** Passkey, Last Login Method, optional Multi Session and carefully scoped One-Time Token; complete recovery, revocation, account-linking and cross-device tests.
3. **Stage C — global identity methods:** Google/Apple and selected Generic OAuth providers, then phone only after an SMS provider and regional policy are approved.
4. **Enterprise phase:** Organization only for workspace tenancy; SSO/SCIM only after transaction and provisioning ownership proof.
5. **Platform ecosystem phase:** API Key, OAuth Provider, MCP, CIMD, Device Authorization and JWT only for documented external integration use cases.

For every adopted plugin, record exact package/version, source tag, schema/migration diff, endpoints added, Worker compatibility, client support, secret/config dependencies, data processed, abuse cases, tests, rollback and owner. No plugin may create a second identity authority or bypass W02. Plugin activation is not authorized to execute production migrations, alter secrets/bindings, deploy or cut over traffic.

**Acceptance principle:** every relevant Better Auth capability must be either (a) enabled and verified, (b) explicitly adapted with a tracked implementation gate, or (c) explicitly deferred/excluded with a product/architecture reason. "All plugins installed" is not a valid goal; complete, secure use of all applicable capabilities is.


### 16.18 First-party Central Identity Provider — sso.luckread.com — 2026-12-20

#### 16.18.1 Product decision

LuckRead's account platform SHALL evolve into one first-party identity provider for the LuckRead family of applications. The canonical public identity origin is proposed as https://sso.luckread.com. This is a logical product/domain target, not evidence that DNS, certificates, Worker custom domains or production routing are already configured.

The central identity service is the only identity authority for first-party apps. Existing W02 Identity + Better Auth remains the authority and should serve this origin through the existing approved Worker/service topology where technically possible. Do not create a second Better Auth instance, duplicate user database, new identity Worker, new broker or new session authority merely to obtain the SSO hostname. Any unavoidable infrastructure change requires a separate architecture and cost review.

First-party apps (including LuckRead and GlobeApps/BrightGlobe, and future approved products) become registered OAuth/OIDC clients of this central identity provider. App-specific profile, social graph, content, subscriptions, entitlements, business roles and application data remain owned by their respective domain services. A shared identity does not mean shared application authorization.

#### 16.18.2 Critical Better Auth plugin distinction

At the exact pinned Better Auth v1.7.30 source tag:

- The official @better-auth/oauth-provider@1.7.30 package exists under packages/oauth-provider, is MIT-licensed, and is the relevant first-party capability to let other apps authenticate users against LuckRead. Its upstream source exports oauthProvider, authorization-server metadata, OpenID configuration metadata, device authorization and resource-server helpers.
- The official @better-auth/sso@1.7.30 package also exists, but its SSO plugin is primarily a Service Provider (SP): it connects a Better Auth application to an external customer's OIDC/SAML identity provider. It is not the mechanism that makes LuckRead the IdP for its own apps.
- Generic OAuth and social providers authenticate LuckRead users against an external provider; they do not make LuckRead the central IdP.
- Therefore, the first-party multi-app SSO design MUST evaluate @better-auth/oauth-provider first. The SSO package is reserved for a later enterprise feature where a company customer wants its own Okta, Microsoft Entra ID, Google Workspace or SAML/OIDC provider.

The existence of the upstream package at v1.7.30 is verified; compatibility with LuckRead's Cloudflare Worker/Hono runtime, direct pg adapter, W02 route topology and schema is NOT yet runtime-verified. No package is admitted to W02 until a disposable-database schema rehearsal, Worker bundle proof, protocol conformance tests and threat review pass.

#### 16.18.3 First-party SSO topology

~~~text
                 https://sso.luckread.com
          W02 Identity + Better Auth (single IdP)
             canonical account + central session
                         |
               OAuth 2.1 / OpenID Connect
                         |
          +--------------+------------------+
          |              |                  |
      LuckRead App   GlobeApps App     Future approved Apps
      OIDC client    OIDC client       OIDC client
          |              |                  |
    local app session  local app session  local app session
          |              |                  |
    app profile/data  app profile/data   app profile/data
~~~

Browser SSO sequence:
1. App redirects the user to the central authorization endpoint with a registered client_id, exact redirect_uri, state, nonce, PKCE challenge and least-privilege scopes.
2. The central identity origin authenticates the user using its own first-party session cookie. The cookie is host-only to sso.luckread.com; do not share cookies across sibling app domains.
3. If central session is valid, the user sees only the necessary consent/account-selection step and returns to the exact registered redirect URI with a one-time authorization code.
4. The app backend exchanges the code with PKCE/token endpoint validation and creates its own app session. Native/mobile public clients MUST use Authorization Code + PKCE and MUST NOT embed a client secret.
5. The app receives only the stable subject and explicitly approved claims/scopes. It does not receive the central Better Auth session cookie or raw central session token.

#### 16.18.4 Client registration and protocol security requirements

- Only platform-controlled first-party app clients may be registered by default. No public/dynamic client registration in the first release.
- Maintain a client registry with owner, app/environment, client type (confidential/public), exact redirect URIs, allowed post-logout URIs, allowed scopes, token audience, status, created/rotated credentials and audit history.
- Exact-match redirect URI allowlist; reject wildcards, open redirects, arbitrary callback URLs and unregistered localhost/production callback combinations. Development loopback exceptions must be explicit and isolated.
- Authorization Code flow only for interactive app sign-in; require PKCE S256, state and OIDC nonce. Do not use implicit flow or password grant.
- Validate issuer, audience, signature, expiry, nonce, state, code one-time use, PKCE verifier, client binding and redirect URI at the appropriate protocol boundary.
- Confidential web backends authenticate with securely stored client credentials or a supported stronger client authentication method. Native/mobile/SPA clients are public clients and use PKCE; never ship client secrets in apps.
- Issue short-lived access tokens with narrow scopes and explicit audience. Refresh tokens, if needed, MUST rotate, be replay-detected, revocable and stored securely by clients. No broad, long-lived bearer token for ordinary app sessions.
- Stable OIDC subject is the central user ID (sub); it is immutable and non-reassignable. Do not use email, username or display name as the cross-app primary key. Email and profile claims are released only when requested and allowed.
- Central user disablement, credential reset, account recovery and security events must be authoritative. Define revocation behavior for access/refresh tokens and app sessions, including back-channel logout where supported and app-side session revalidation for high-risk events.
- Consent is first-party and purpose/scope specific. Apps cannot silently request broad profile/email/offline access. Provide a central authorized-apps view, revoke-client grants and clear consent versioning.
- Protect authorization, token, userinfo, JWKS and metadata endpoints with rate limits, abuse monitoring, protocol-specific audit and key rotation. Never log authorization codes, access tokens, refresh tokens, secrets, passwords or full sensitive claims.
- Maintain separate development/staging/production issuer and clients. Do not reuse production client credentials in preview environments.
- Support account selection when multiple central identities exist in a browser; do not assume every sibling app uses the same person.
- Single logout is not automatic across every app. Define central logout, OIDC RP-initiated logout and supported back-channel logout; test delayed/offline clients and local session expiry. Do not promise instantaneous global logout without a verified revocation mechanism.

#### 16.18.5 Data and authorization boundaries

- Better Auth/W02 owns canonical identity, authentication credentials, central sessions, verified email/phone evidence, linked external identities, central account status and central security events.
- Each app owns its own profile extensions, app-specific roles, creator/merchant/company relationships, follows, content, subscription/entitlement and business data.
- The OIDC sub is the stable cross-app join key. Each app may maintain a minimal local principal/profile projection keyed by sub, but it must not become another credential or identity authority.
- A role or entitlement from one app must not automatically grant access in another app. Use app-specific audiences/scopes and server-side authorization checks.
- Payload CMS remains content-only. It may consume a minimal, authenticated author/profile projection; it must not own central passwords, sessions, or account linking.

#### 16.18.6 Rollout phases and gates

**Phase S0 — design and compatibility proof (no production changes):**
- Inspect exact v1.7.30 @better-auth/oauth-provider API, schema, metadata routes, token storage, client registration model, revocation/logout behavior and Worker compatibility.
- Confirm whether one existing W02 auth instance can serve sso.luckread.com without duplicate Worker or database authority.
- Build protocol threat model and disposable Neon schema/bundle tests. Decide issuer and subject semantics before any app integration.

**Phase S1 — first-party OIDC pilot:**
- Register LuckRead and one additional first-party app as separate clients.
- Implement authorization code + PKCE, exact redirects, state/nonce, consent, JWKS/metadata discovery, code replay prevention, token validation, app-local sessions and central session reuse.
- Prove login from a clean browser, login reuse across apps, logout/revocation, expired session, disabled account, compromised refresh token, callback tampering and client isolation.

**Phase S2 — family-wide rollout:**
- Add all approved first-party apps through the client registry; migrate each app from local credential authority to central login without losing app-owned profiles or entitlements.
- Retire old app-specific password/session authorities only after account mapping, rollback, data reconciliation and E2E gates pass.

**Phase S3 — enterprise federation:**
- Add @better-auth/sso (OIDC/SAML Service Provider) for customer-owned enterprise identity providers only when there is a real enterprise requirement. Add SCIM only after provisioning ownership and transactional compatibility are proven.

Acceptance requires exact-head green CI, OIDC conformance and negative security tests, disposable PostgreSQL migration proof, Cloudflare Worker bundle/runtime proof, browser + native app E2E, logout/revocation evidence, client registry audit, incident/rollback runbooks and privacy review. No production DNS, certificate, custom-domain, Worker binding, secret, schema migration, deployment or traffic cutover is authorized by this contract update.

#### 16.18.7 Decision

**ADOPT AS THE TARGET ARCHITECTURE:** one central first-party identity provider at sso.luckread.com, backed by the existing W02 + Better Auth identity authority, using the official @better-auth/oauth-provider as the primary protocol implementation after compatibility proof. Keep app-local sessions and app-owned business authorization. Treat the similarly named Better Auth SSO plugin as an enterprise SP integration, not as the first-party IdP.

### 16.19 V1 Platform-Grade Security Release Gate — Mandatory, Non-Waivable

**Decision date: 2026-12-20.** The first public LuckRead release MUST meet the security and operational acceptance gates below before registration is opened to the public. This is a measurable risk-reduction, prevention, detection, containment and recovery standard. It is not a guarantee that attacks or automated signups can never occur; no internet-facing service can honestly make that guarantee.

This section supersedes any earlier wording that could be read as allowing the first public release to bypass security acceptance merely because the R1–R8 feature path works. A working signup flow is not a secure launch.

#### 16.19.1 Release-blocking scope

The following are V1 launch requirements, not optional post-launch enhancements:

1. **Identity and credential authority:** W02 + the existing Better Auth instance remain the sole identity, credential, verification and session authority. Enforce server-side validation, safe password handling, verified-email policy, session lifecycle and revocation. No W01/Payload identity or credential authority.
2. **Username and identity integrity:** canonicalization and uniqueness are enforced consistently at the application and Neon constraint layers; Unicode confusables, spoofing, reserved names, case collisions and concurrent claims have explicit tested outcomes. Do not silently rewrite an existing public handle.
3. **Layered anti-automation:** Cloudflare edge protections and W02 server-side controls must work together. Verify applicable WAF/bot controls, route-specific rate limits/budgets, Turnstile server-side Siteverify (including expected action and hostname/origin validation), and risk-based challenge policy. A client-only CAPTCHA check is never sufficient. CAPTCHA must not be the only defense.
4. **Abuse budgets:** independently bound signup attempts by appropriate combinations of source/network, normalized account identifier, device/session evidence where privacy-approved, and delivery destination. Prevent attackers from evading limits by rotating only one dimension. Define safe limits, cooldowns, escalation and recovery; do not disclose account existence through responses.
5. **Email abuse and deliverability:** enforce verification-send and resend budgets, token expiry and one-time use, replay prevention, idempotency and resend cooldowns. Handle provider timeouts, retries, bounces, complaints and suppression. Verify sender-domain authentication (SPF, DKIM, DMARC), provider quotas and alerting. Do not allow registration to become an email-bombing relay.
6. **Neon integrity and recovery:** unique constraints and transaction boundaries must prevent duplicate identities and partial completion under concurrency. Prove idempotent retry/replay, partial-failure recovery, connection/provider outage behavior, backup availability and a documented restore/rollback drill. Do not introduce a second persistence authority or new infrastructure without a separately approved design.
7. **Consent, privacy and data minimization:** record the required consent evidence and policy version; minimize collected and retained signals; define retention/deletion access, regional privacy/legal applicability and age/child-safety launch requirements for the markets actually enabled. Do not collect invasive fingerprinting or biometric/liveness data by default.
8. **Monitoring and response:** emit structured, privacy-safe security events and metrics for registration failures, challenge outcomes, rate-limit actions, email abuse, suspicious velocity, replay, provider errors and account recovery. Provide actionable alerts, dashboards, named operational ownership, incident severity/escalation, containment steps and an incident runbook. Logs must never contain passwords, verification tokens, session tokens, OAuth codes, secrets or unnecessary sensitive data.
9. **Client and API coverage:** App, H5 and Web registration/verification flows must pass end-to-end tests against the same W02 authority. Verify consistent error semantics, safe retries, accessibility/localization and no client-side bypass of server policy.
10. **Environment and release safety:** staging and production must have separate origins/configuration/credentials and verified secret/binding presence. Review Cloudflare security configuration, Neon migration state, email configuration, backup/restore readiness and rollback procedure before opening public registration. Use a staged rollout and explicit stop/rollback criteria where the deployment mechanism supports it.

#### 16.19.2 Mandatory adversarial and resilience test suite

The exact release candidate SHA MUST pass automated tests and retain reviewable evidence for at least:

- Bulk automated signup, distributed signup velocity and single-source signup bursts.
- Username/email enumeration, case/Unicode/confusable collisions and reserved-name abuse.
- Email bombing, resend flooding, destination rotation, invalid/bounced/complaint destinations and provider quota exhaustion.
- Turnstile missing, invalid, expired, replayed, wrong-action, wrong-hostname, timeout and provider-unavailable cases.
- Rate-limit boundary, reset-window, concurrent-request and multi-dimensional budget evasion cases.
- Duplicate submission, idempotency-key collision/reuse, concurrent same-email/same-handle claims and transaction rollback.
- Verification token expiry, reuse, replay, cross-account substitution and out-of-order callbacks.
- Password spraying/credential-stuffing protections at applicable authentication endpoints; signup defenses must not be misrepresented as a substitute for login defenses.
- W02, Neon, email provider and Cloudflare dependency timeout/outage/failure injection, retry storms and recovery.
- W01 ingress outage or retry, authenticated W01→W02 transport failure, author-ID resolution failure and registration replay without duplicate identity creation.
- Session fixation, unauthorized session reuse, revoked/disabled account behavior and recovery-path abuse.
- False-positive challenge and rate-limit cases, including legitimate-user recovery and accessible challenge completion.

Tests must assert both rejection of abusive behavior and preservation of legitimate-user completion. A test report without executable test coverage or source evidence is insufficient.

#### 16.19.3 Security review and vulnerability thresholds

- An independent security review of the registration threat model, implementation diff, configuration, data flows and test evidence is mandatory before public launch.
- There MUST be zero unresolved Critical or High severity security findings in the release scope. Medium findings require documented risk acceptance, owner and remediation deadline; findings affecting identity integrity, account takeover, mass abuse or privacy cannot be downgraded merely to meet a date.
- Run dependency and supply-chain checks, secret scanning, static analysis and relevant dynamic/API security tests on the exact release candidate. Review newly added dependencies, licenses, transitive dependencies and Worker bundle/runtime compatibility.
- Every finding must have an owner, severity, reproducible evidence, remediation or explicit accepted disposition, and retest evidence. “Fixed” is not “verified”.
- Security evidence must be retained as CI artifacts or versioned review records and tied to the exact commit SHA. Green contract/documentation checks alone do not satisfy this gate.

#### 16.19.4 False-positive, accessibility and recovery safeguards

A W02 risk decision recorded before identity materialization MAY release the active lease immediately only for an explicitly retryable challenge rejection: outcome `DENY` with reason `TURNSTILE_CHALLENGE_REJECTED` or `CHALLENGE_MISSING_OR_INVALID_SIZE`. The retry MUST reuse the same idempotency scope/key and canonical request fingerprint, acquire a strictly higher fenced lease generation, and use a fresh challenge token (therefore a distinct Turnstile Siteverify idempotency key). The prior risk decision remains append-only and immutable. Global registration quota denials, infrastructure `INDETERMINATE` outcomes (including Siteverify unavailability), a prior `ALLOW`, or an identity-materialization outcome that may be ambiguous MUST NOT release the active lease early; retain the reservation lease/recovery fence so quota backoff and potentially created identities cannot be bypassed concurrently. Non-retryable risk responses MUST provide a `Retry-After` that is not shorter than the retained lease. This behavior MUST be verified against PostgreSQL concurrency, stale-lease and retry-backoff tests.

Security controls MUST be proportionate and server-enforced without indiscriminately blocking legitimate users. Define challenge escalation, cooldowns, safe retry behavior and a support/recovery path for users incorrectly challenged or rate-limited. Challenge pages and errors must be accessible and localized. Do not reveal whether an email or username is registered. Do not use invasive device fingerprinting, biometrics or liveness checks unless a separate privacy, legal, security and product approval explicitly admits them.

#### 16.19.5 Explicit V1 versus later-phase boundary

The following remain separate later-phase capabilities unless the product explicitly expands the V1 launch scope: family-wide OIDC/SSO rollout at sso.luckread.com, third-party OAuth provider signup, phone/SMS signup, passkeys as a required login method, enterprise SAML/SCIM, advanced device intelligence and centralized fraud-scoring services. Their deferral MUST NOT defer baseline V1 controls such as email verification, secure sessions, rate limiting, Turnstile/risk controls, anti-enumeration, email-abuse prevention, account recovery safety, monitoring or incident response.

The official Better Auth Username and CAPTCHA plugin evaluations in §16.17 remain Stage B priorities. Adopt them only if exact-version schema, Cloudflare Worker/Hono compatibility, endpoint coverage, action/hostname checks and test evidence pass. Have I Been Pwned password-breach checking is a candidate, not a hard dependency: it may be enabled only after privacy-preserving k-anonymity behavior, timeout policy, latency and fail-safe semantics are verified. No third-party service outage may silently disable all registration protections. OpenFingerprint and FCaptcha remain evaluation/pattern references only and are NOT V1 runtime prerequisites.

#### 16.19.6 Non-waivable admission checklist and authority

Public registration MUST remain closed until every item below is marked VERIFIED against the exact release candidate SHA:

- [ ] R1–R8 implementation and acceptance complete; W02 sole identity authority proven.
- [ ] Edge WAF/bot/rate-limit controls and W02 rate/risk/Turnstile enforcement verified in the target environment.
- [ ] Email verification, resend, suppression, bounce/complaint and provider quota controls verified.
- [ ] Neon uniqueness, transaction, idempotency, concurrency, backup and restore/rollback evidence accepted.
- [ ] App/H5/Web end-to-end and adversarial/fault-injection suites pass.
- [ ] Security telemetry, actionable alerts, operational owner and incident runbooks are exercised.
- [ ] Staging/production separation, secret/configuration review and release rollback criteria are verified.
- [ ] Independent security review completed; zero unresolved Critical/High findings.
- [ ] Evidence artifacts are retained and reference the exact release SHA.
- [ ] Product/legal/privacy/age-safety requirements for enabled launch markets are reviewed and accepted.

The release owner MUST record each gate as OPEN / IN_PROGRESS / BLOCKED / FIXED / VERIFIED / CLOSED, with evidence links and reviewer. Only VERIFIED evidence can satisfy a gate. No single engineer, CI green badge, contract admission result or schedule pressure may waive these requirements. If any gate regresses or monitoring indicates uncontrolled abuse, pause or roll back public registration using the documented procedure.

This contract section authorizes **no** production migration execution, production secret/configuration mutation, WAF/rate-limit/DNS change, deployment, public registration opening, traffic cutover or production data mutation. Those actions require their own explicit authorization and environment-specific review.

### 16.20 AI-agent sequential execution contract and machine-readable stage protocol — 2026-12-20

**Normative status:** This section is binding on every human or AI agent implementing this contract. It converts the prose plan in §15 and the V1 security gate in §16.19 into one deterministic execution protocol. If prose elsewhere conflicts with this execution order or its safety rules, the stricter security/authority rule wins; this section does not weaken any requirement in §§1–16.19.

#### 16.20.1 Single source of truth and execution order

The agent MUST read the complete current contract, PR description, current branch/head SHA, changed-file diff, relevant source and tests before making a change. It MUST continue from the earliest incomplete stage below; it MUST NOT restart completed work, create duplicate implementations, skip a blocked prerequisite, or create a parallel competing plan.

The binding order is:

| Sequence | Stage ID | Governing section | Required outcome |
|---:|---|---|---|
| 0 | REG-S0-ADMISSION | §§1–16.20 | Verify repository, branch, PR, exact head, current checks, existing implementation and authorization boundaries. No code assumption from stale summaries. |
| 1 | REG-S1-INVENTORY | §15.1 | Complete route/schema/migration/binding/caller/reader/ownership inventory; resolve discrepancies with source evidence. |
| 2 | REG-S2-W02-AUTHORITY | §15.2 | W02 registration command is the single terminal registration authority and uses the existing Better Auth identity lifecycle. |
| 3 | REG-S3-ANTI-ABUSE | §§15.3, 16.17, 16.19 | Implement and prove server-side abuse budgets, Turnstile/risk controls, email-abuse controls and plugin reuse decisions. |
| 4 | REG-S4-W01-INGRESS | §15.4 | W01 is only a compatible public ingress/proxy; no W01 identity, credential, consent or session authority. |
| 5 | REG-S5-AUTHOR-ID-LINKAGE | §15.5 | W01 content stores authenticated immutable W02 author IDs; no registration-time profile projection. |
| 6 | REG-S6-OWNERSHIP-CUTOVER | §15.6 | Reconcile ownership and retire legacy registration only after verified replacement parity and authorized cutover. |
| 7 | REG-S7-TECHNICAL-ACCEPTANCE | §15.7 | Exact-head CI, unit/integration/E2E, concurrency, adversarial, resilience, migration and runtime evidence pass. |
| 8 | REG-S8-V1-SECURITY-RELEASE | §16.19 | Independent security review and every non-waivable V1 release gate VERIFIED before public registration can open. |

The sequence is a dependency order, not a requirement to perform unsafe production operations. Stages 0–5 and applicable portions of 7 can be implemented and tested without production changes. Stage 6 production cutover/legacy retirement and any production mutation remain separately authorization-gated. Stage 8 is a release admission decision, not permission to deploy or open registration.

#### 16.20.2 Required stage record

Every stage MUST have a versioned, reviewable record in the PR or repository. The record MUST contain these fields (use the exact keys where a machine-readable YAML/JSON record is created):

```yaml
stage_id: REG-S0-ADMISSION
contract_version: "2.0.0"
contract_section: "16.20"
status: OPEN # OPEN | IN_PROGRESS | BLOCKED | FIXED | VERIFIED | CLOSED
branch: "feat/w02-registration-operation-command"
base_sha: "<exact-base-sha>"
head_sha: "<exact-tested-head-sha>"
owner: "<responsible-agent-or-human>"
preconditions:
  - "<verifiable prerequisite>"
changes:
  - path: "<repository-relative-path>"
    purpose: "<single responsibility>"
reuse:
  - project: "<exact upstream project or existing LuckRead component>"
    version_or_commit: "<pinned version/commit>"
    license: "<license>"
    disposition: "ADOPT | ADAPT | REFERENCE_ONLY | REJECT | NOT_NEEDED"
tests:
  - command: "<reproducible command>"
    result: "PASS | FAIL | NOT_RUN"
    evidence: "<CI run, artifact, or source path>"
acceptance:
  - requirement: "<binary and testable condition>"
    result: "PASS | FAIL | NOT_VERIFIED"
    evidence: "<exact evidence>"
security_review:
  findings: []
blockers: []
rollback:
  procedure: "<safe revert/recovery procedure>"
next_stage: "REG-S1-INVENTORY"
verified_by: "<reviewer or independent check>"
verified_at: "<UTC timestamp>"
```

Placeholders are schema examples, not claims of completion. Never fabricate SHA values, test results, evidence links, reviewers or timestamps. If a value is not known, leave it explicitly unresolved; do not mark the stage VERIFIED.

#### 16.20.3 Mandatory stage state machine

Only the following transitions are valid:

- OPEN → IN_PROGRESS when all prerequisites are checked and work starts.
- IN_PROGRESS → BLOCKED when a prerequisite, permission, external dependency or safety condition prevents safe continuation.
- IN_PROGRESS → FIXED when implementation changes are complete but acceptance evidence is not yet complete.
- FIXED → VERIFIED only after every stage acceptance item passes against the exact current head SHA and evidence is retained.
- VERIFIED → CLOSED only after required review/approval and downstream handoff conditions are satisfied.
- BLOCKED → IN_PROGRESS only after the blocker is resolved and rechecked.

A failed test, changed head SHA, changed contract, changed dependency, changed runtime/configuration or new security finding invalidates affected verification. The stage MUST return to IN_PROGRESS or BLOCKED and be retested. FIXED is never equivalent to VERIFIED. A green documentation/admission check is never proof of runtime behavior.

#### 16.20.4 Agent execution loop — no unnecessary pauses

For each earliest incomplete stage, the agent MUST execute this loop:

1. **Read:** fetch current PR, branch/head/base SHA, contract, diff, source callers, schemas/migrations, tests and relevant workflow definitions.
2. **Reconcile:** compare actual repository state with the stage record; identify already-completed work and contradictions. Do not duplicate existing functionality.
3. **Plan:** define the largest coherent implementation slice for this stage, its exact files, reuse candidates, acceptance tests and rollback. Do not fragment a stage into a chain of tiny PRs.
4. **Implement:** make the smallest complete change that satisfies the whole stage while preserving all architecture invariants and compatibility requirements.
5. **Verify:** run focused tests, type checks, lint/build and all relevant repository CI. Add adversarial, integration and E2E tests required by the stage; inspect actual results.
6. **Review:** inspect the final diff for security regressions, secret leakage, scope creep, duplicated authority, dependency/license problems and unintended production effects.
7. **Record:** update the stage record with exact SHA, commands, outcomes, evidence, unresolved findings and next stage.
8. **Advance:** automatically continue to the next stage only if the current stage is VERIFIED and no authorization boundary is crossed. Do not ask the user to repeat “continue” for ordinary repository inspection, coding, tests or documentation work that is already authorized.

If a blocker requires a permission, external decision, unavailable credential, production approval or a genuinely ambiguous product/security decision, mark BLOCKED, explain the precise missing item and continue only with independent work that does not depend on it. Never bypass a blocker to preserve momentum.

#### 16.20.5 Acceptance must be executable and evidence-based

Every requirement intended to be machine-checked MUST map to at least one executable test, static validator, CI check, configuration assertion or reproducible inspection procedure. Every manual security/release requirement MUST map to an explicit reviewer, checklist, evidence artifact and decision. The stage record MUST link each acceptance item to its evidence.

Tests MUST run against the exact head SHA recorded in the stage record. After any code or contract update, refresh the head SHA and rerun affected checks. Do not infer check status from a previous commit or a previous conversation. Required checks must be successful; cancelled, skipped, pending, neutral, missing or stale results are not green.

#### 16.20.6 Reuse-first implementation rule

Before introducing code or a dependency, search in this order: (1) existing LuckRead implementation and bindings, (2) already-installed Better Auth v1.7.30 core/plugins and existing W02 adapters, (3) already-approved Cloudflare capabilities, (4) mature maintained upstream projects with compatible license/runtime, (5) minimal custom code only where a proven gap remains.

For each candidate, record exact repository URL, pinned release/commit, license, maintenance/compatibility evidence, exact API used, target files, test evidence and decision. Do not add a dependency merely because it exists. Do not adopt a project that requires prohibited new infrastructure or creates a second authority. Rejected and reference-only candidates MUST remain non-runtime dependencies.

#### 16.20.7 Hard safety boundaries and approval gates

The agent MAY inspect repository state, edit code/docs/tests on the authorized feature branch, run local/CI tests, and update the PR description/stage evidence within granted repository permissions.

The agent MUST NOT, without separate explicit authorization for the specific action and environment: apply production migrations or DDL/DML; alter or delete production data/resources; read or expose production secrets; change production bindings, WAF, rate limits, DNS, domains or provider settings; deploy Workers or clients; switch traffic; retire the legacy production route; or open public registration.

A PR merge is permitted only when the user has authorized merge, the PR is not Draft, required review/branch rules are satisfied, and every required check for the exact head is successful. If merge authorization is absent, stop before merge even if all checks are green. No force-push, branch-protection bypass, check skipping or artificial green status is permitted.

#### 16.20.8 Completion and handoff rules

The registration engineering task is complete only when REG-S1 through REG-S7 are VERIFIED/CLOSED with evidence, all required code and tests are present, the PR is eligible for merge, and the user-authorized merge has completed. Public launch is a separate decision and additionally requires REG-S8 and every §16.19 gate VERIFIED for the exact release candidate.

At the end of a work round, report only: completed stage IDs and evidence, current exact SHA, required-check status, unresolved blockers, next stage, and any action that needs separate authorization. Never describe a partial implementation as “registration complete”, “secure”, “production-ready” or “all green”.

The stage protocol does not authorize a handoff to another engineer or agent unless the user explicitly requests it. It also does not require handing work away: continue independently within available permissions and stop only at a real blocker or an approval boundary.


## 16.21 REG-S3 email verification resend budget — mandatory V1 control

The existing Better Auth `send-verification-email` endpoint remains the only identity/email delivery authority. W02 MUST enforce the resend budget before invoking the Better Auth email provider callback. W01 remains a thin public ingress and continues to apply its existing IP/origin edge controls; it MUST NOT create or verify identity state.

V1 initial per-normalized-email attempt policy:

- Minimum cooldown: **60 seconds** between accepted send attempts.
- Maximum: **5 accepted attempts in any active one-hour window**.
- Maximum: **10 accepted attempts in any active one-day window**.
- Apply an additional W02 keyed per-email edge budget through the existing `AUTH_SESSION_WRITE_LIMITER`; the HMAC key MUST use the existing `REGISTRATION_FINGERPRINT_KEY_K1`. Do not store or expose the raw email in rate-limit keys.
- Persist only the HMAC email pseudonym, policy version, counters and database timestamps in the existing W02 Neon database. Never persist raw email, IP, device evidence, challenge token, password or provider secret in the budget table.
- The budget update MUST be one atomic conditional PostgreSQL upsert so concurrent resend attempts cannot bypass cooldown or hourly/daily caps.
- Exhausted budgets MUST return the same generic accepted response as a normal verification request (HTTP 202) so the caller cannot infer whether the target email exists or has exhausted its budget.
- Missing HMAC secret, limiter failure or PostgreSQL budget-store failure MUST fail closed; the system MUST NOT send an email when it cannot enforce the budget.
- The existing W02 scheduled tick MUST delete inactive HMAC budget rows after **30 days**. Cleanup failure MUST be observable but MUST NOT stop unrelated scheduled identity publication work.
- Policy version: `email-verification-send-2026-12-20.v1`. Any threshold, keying, storage or retention change requires a versioned contract/policy update and renewed tests.

The per-email policy is an initial V1 safety budget, not a claim of globally strict quota enforcement. Existing W01 IP/origin controls remain complementary; the shared Cloudflare rate-limit binding MUST NOT be described as a globally consistent counter.

Required evidence: unit tests for keyed privacy, exhausted edge budget, malformed request handling, atomic cooldown/hour/day SQL and 30-day cleanup; PostgreSQL 18 runtime rehearsal proving first attempt allowed, immediate resend denied, policy version persisted, and raw email absent; W01/W02 integration evidence that the existing Better Auth route is intercepted before email delivery. This control is REG-S3 and MUST be VERIFIED on the exact release SHA before public registration is opened.

## 18. Product decision — zero-legacy-data launch and clean-system acceptance (2026-12-22)

This section supersedes any earlier registration-specific requirement to preserve, migrate, import, replay, backfill, or test against old account/business/registration data.

1. **No legacy business-data migration:** do not migrate/import old D1 users, Payload users, profiles, sessions, registration envelopes, idempotency records, outbox payloads, or historical business records into the new registration system.
2. **No legacy-data acceptance fixtures:** registration acceptance must create fresh synthetic identities and records in an isolated disposable environment. Do not seed tests from production exports, historical accounts, old registration payloads, or legacy fixtures. Clean up every test-created row after the test.
3. **No legacy registration compatibility path:** new registration accepts only the current W02 HMAC fingerprint format. Unkeyed legacy SHA-256 digest matching is removed. No old W01 registration envelope replay or recovery is part of the launch contract.
4. **Retire old registration storage:** W01 registration persistence and its test/rehearsal harness remain retired. W02 D1-01 order 860 is the forward schema cleanup for the obsolete empty W01 envelope table and fencing function. Before any production apply, perform a read-only row-count and dependency check; if unexpected business rows exist, stop and report them rather than migrating them. If the table is empty and all gates pass, apply only the reviewed cleanup migration through the approved workflow.
5. **No historical schema rewrite:** applied migration files, checksums, and the append-only D1-01 ledger are immutable provenance and are not business data migrations. Keep them so a clean database can be rebuilt deterministically. Do not delete or rewrite applied migration history.
6. **Consent/legal evidence:** retain the current consent schema and approved W02 writer. Do not import old consent rows. Any existing production consent rows must be counted and classified read-only first; delete only records proven to be synthetic test data and not subject to legal hold or retention duties, through a separately reviewed and authorized cleanup.
7. **Clean-system test gate:** prove the new system from a fresh database/schema build with no imported business rows: schema apply, W02 Better Auth identity creation, email verification, Turnstile Siteverify, W01-to-W02 author-ID association, rate limits/global budgets, idempotency, retry/recovery, consent creation, webhook verification, and Web/H5/iOS/Android E2E. Tests must use new random test identities and verify no duplicate identity/consent/operation rows.
8. **Production gate remains:** this decision does not authorize production DDL/DML, secret/config changes, Worker deployment, or traffic cutover. REG-S3/S4 acceptance and all stage gates remain mandatory. Neon native branch protection remains deferred per the recorded platform decision.


### 11.3 Superseding order-860 retirement authorization — 2026-12-24

This section supersedes the order-860 exclusion and preservation requirement in §11.2 and any earlier order-860 retention statement. **For this exact migration only, this is the separate explicit authorization for production DDL and deletion of the two qualifying legacy envelope rows**; it supersedes §11.2's general no-production-DDL/DML statement solely for order 860. All unrelated production safety boundaries remain in force.

The product owner explicitly approved the W02-owned D1-01 order-860 retirement migration after read-only inspection found exactly two legacy `public.auth_registration_envelopes` rows, both in `IN_PROGRESS` state and expired by database time. The approved operation is narrowly limited to:

- the exact D1-01 manifest migration `D1-01-W02-0018_RETIRE_LEGACY_W01_REGISTRATION_ENVELOPES` at order 860;
- retiring `public.auth_registration_envelopes` and `public.auth001_guard_registration_envelope_fencing()` using the committed migration artifact;
- removal of the two inspected expired envelope rows solely as the consequence of dropping that obsolete table.

Mandatory pre-apply conditions:

1. The protected D1-01 Runner must re-check the production target, PostgreSQL 18, exact contiguous manifest prefix through order 855, and the exact order-860 artifact/checksums.
2. Immediately before applying order 860, a read-only database-time preflight must prove the envelope table exists and contains exactly two rows, every row has `state='IN_PROGRESS'`, and every row has `expires_at <= NOW()`. It must emit aggregate evidence only, never row identifiers or payloads.
3. Any count other than two, any non-IN_PROGRESS state, any unexpired row, missing required column, unresolved dependency, stale target evidence, or failed prerequisite MUST stop the run before DDL. Do not use CASCADE or ad-hoc SQL.
4. The migration must execute only through the protected main-only manual D1-01 workflow and shared Runner, with independent reviewer admission, full TLS verification, advisory lock, runner-owned DDL+ledger transaction, and read-only postflight proving order 860 is recorded and the retired table/function are absent.
5. Better Auth `user`, `account`, `session`, `verification`, role-assignment, consent, registration-operation, risk-decision, budget, outbox, and all other tables/rows remain outside this authorization and must be preserved.

This approval does not authorize Worker deployment, secret/binding changes, DNS changes, public-registration cutover, user/account deletion, any other table cleanup, migration-ledger rewriting, or execution of any migration other than the exact contiguous prefix ending at order 860. If any Runner guard cannot prove the conditions above, stop and return the evidence; do not bypass the guard.


## 16.22 Superseding W01 browser-ingress policy and runtime readback — 2026-12-24

This section supersedes the conflicting internal-mode instructions in §4.1 and any earlier controlled-test wording that would require an ordinary App/H5 browser request to carry an operator token.

- Current production W01 runtime readback on 2026-12-24 reports `REGISTRATION_INGRESS_MODE=public`, with the W01 `W02_AUTH` Service Binding targeting `luckread-w02`. The active W01 deployment is 100% on version `6676fb4f-c77b-4214-b855-a54086d94343` (deployment `8efe60ff-acf3-47e9-81ba-b01aaf86f8d6`, created 2026-12-24T12:37:34Z). The current W02 deployment is 100% on version `2a1e7cf7-67e9-453b-a942-7b629166701f` (deployment `e320a58e-e26c-4253-93a5-3ba788921f34`).
- The W01 runtime retains an operator-token secret binding, but its presence is not a requirement for normal public browser requests. Do not expose, rotate, delete, or otherwise mutate it as part of this reconciliation.
- The user has manually confirmed PASS for (1) Turnstile public-key configuration and browser challenge, (2) browser registration request and W02 identity creation, and (3) real verification-email delivery, verification-link completion, and resend. Preserve these as user-confirmed manual runtime evidence; do not ask the user to repeat them.
- These observations establish the current ingress mode and the three reported manual test outcomes. They do not independently prove every anti-abuse failure mode, all deployed client versions, or external caller inventory; those remain separate V1 evidence gates.
- The term `public` here describes the W01 edge ingress mode required by supported browser clients. It is not, by itself, a waiver of V1 security gates or a separate product-launch/traffic-expansion authorization. No production setting, secret, Worker, route, traffic allocation, database, or DNS change is authorized by this documentation amendment.


## 16.23 Final W02 identity and email ingress ownership — 2026-12-25

**This section is the controlling product-architecture decision and supersedes every earlier clause in this contract that describes W01 as a required public identity, registration, verification, resend, login, or email ingress; requires retention of W01 identity/email compatibility routes; or preserves W01 registration state solely for an unlaunched legacy deployment.**

LuckRead has never been launched. There are no legacy production users or business records that require migration or backward-compatibility routing. Current repository callers are source-code dependencies to be changed in the same cutover, not a reason to preserve the old W01 architecture.

### Authority boundary

- W02 is the only public and terminal authority for LuckRead identity operations: registration orchestration, login, logout, session operations, password/account recovery, email verification issue/resend/completion, identity lifecycle, and all transactional/security email delivery.
- Better Auth remains the identity provider implementation inside W02. LuckRead-specific validation, consent, abuse controls, idempotency, recovery and stable DTOs remain W02-owned wrappers; clients must not bypass these by calling raw Better Auth signup endpoints.
- Resend API calls, email templates, delivery budgets, idempotency, webhook ingestion, delivery state, retries and provider-failure handling belong exclusively to W02.
- W01 is content-only. It owns Payload/content workflows and may associate content with the immutable W02 author ID obtained from authenticated identity context. It must not expose, proxy, orchestrate, rate-limit, store, retry or observe identity/email operations as an application service.
- W03 remains content-only and must not implement identity or email behavior.
- App, H5 and Web identity requests use the W02 identity origin (target hostname: `https://sso.luckread.com`) directly. Content requests continue to use their designated content APIs.

### W01 retirement requirements

The W01 retirement scope includes, without limitation:

- Dedicated registration, login, verification-send/resend and verification-completion routes that forward to W02.
- Generic Better Auth proxy exceptions/deny rules and W01 auth adapter code that exist only to support those routes.
- W01-specific auth/email rate-limit bindings and route-level limiters that become redundant after equivalent W02 enforcement is verified.
- W01 email/registration ingress gates, proxy diagnostics, email-specific tests, fixtures, route maps and stale operational documentation.
- W01 environment bindings or secrets used exclusively by retired email/identity proxy code, but only after repository-wide reference checks and deployment configuration review prove they are unused.

Do not remove W01 content APIs, authenticated author-ID enforcement, or unrelated W02 internal service-boundary protections. Do not remove a shared secret/binding merely because its name contains AUTH; prove its complete reference set first.

### Required cutover order

1. Implement and test the complete LuckRead-owned public identity API in W02, reusing the existing Better Auth adapter and W02 registration/email primitives. Include registration, login/session response semantics, resend, verification completion, fixed redirect policy, CORS/trusted origins, CSRF/cookie policy, request bounds, distributed abuse limits and safe diagnostics.
2. Establish and validate W02's public custom-domain route for `sso.luckread.com` through the approved Cloudflare deployment/configuration workflow. Verify that the hostname terminates at W02, not W01. This is an infrastructure change and requires its own production change-control approval.
3. Move every first-party App/H5/Web identity caller to the W02 origin and versioned LuckRead-owned DTOs. Do not route identity calls through `api.luckread.com` or a W01 Service Binding.
4. Run focused tests for registration idempotency/concurrency/recovery, email delivery/resend budgets, verification single-use/expiry/completion, cookie/session behavior, CORS/CSRF, rate limits, and absence of W01 identity/email network calls.
5. Remove the W01 identity/email routes, adapters, tests, bindings and configuration that are now unreachable. Remove obsolete compatibility branches rather than retaining a dormant second ingress.
6. Verify W01 contains no application email provider integration, verification sender, resend handler, identity lifecycle route, or W02 auth proxy. Verify W02 contains the sole provider integration and public identity surface.
7. Deploy only through protected workflows after required CI and production approvals. Verify real registration, email delivery, resend, verification completion, login and session behavior against the deployed W02 hostname before declaring the cutover complete.

### Non-goals and prohibitions

- No legacy user, session, profile, registration-envelope or business-data migration is required or authorized by this decision; LuckRead has not launched.
- Do not preserve W01 routes for hypothetical old clients or old production deployments.
- Do not dual-route, dual-write, or silently fall back from W02 to W01.
- Do not expose Better Auth's raw internal registration endpoint as a substitute for the LuckRead W02 API.
- Do not delete W01 secrets/configuration or change DNS, custom domains, Worker routes, traffic, bindings, provider settings or production deployments without the applicable explicit production change approval.
- A code PR that prepares W02 and retires W01 callers is not evidence that the production hostname has been cut over. Code readiness and production cutover must be reported separately.

### Completion evidence

The work is complete only when all first-party identity callers target W02, W02 owns the entire email lifecycle, W01 has no identity/email ingress or provider implementation, focused CI is green, the W02 public hostname is verified, and deployed end-to-end registration/email/verification/login checks pass. A documentation-only change or a W01-to-W02 proxy is not completion.
## 16.24 W02 public identity surface implementation record — 2026-12-25

This section records source implementation progress under §16.23; it does not authorize or claim production hostname cutover.

The W02 source now implements the direct SSO route families below:

- Registration, login, verification resend and verification completion:
  - POST /v1/auth/register
  - POST /v1/auth/login
  - POST /v1/auth/verification/send
  - GET /v1/auth/verification/complete
  - POST /webhooks/resend (signed provider callback; W02 validates Svix signature)
- Password lifecycle:
  - POST /v1/auth/password/reset/request
  - POST /v1/auth/password/reset/confirm
  - POST /v1/auth/password/change
- Session and principal:
  - GET /v1/auth/session
  - POST /v1/auth/logout
  - GET /v1/auth/sessions
  - DELETE /v1/auth/sessions/{sessionId}
  - GET /v1/auth/principal
- Self-profile: GET/PATCH /v1/users/me (authenticated W02-owned profile fields with ETag concurrency guards).
- MFA:
  - GET /v1/auth/mfa/status
  - POST /v1/auth/mfa/enrollment
  - POST /v1/auth/mfa/enrollment/confirm
  - POST /v1/auth/mfa/challenge/verify
  - POST /v1/auth/mfa/disable
  - POST /v1/auth/mfa/recovery-codes/rotate

App and H5 source callers have been moved to the fixed https://sso.luckread.com origin for the operations inventoried in this implementation round. W02 adapters reuse the existing Better Auth identity authority and W02-owned lifecycle stores; browser Origin/CORS checks, bounded DTO parsing, no-store responses, safe DTO projection, and W02 rate-limit controls are applied at the public ingress.

Source-level W01 retirement in this PR now removes the W01 app auth route tree, versioned auth API route tree, generic Better Auth catch-all proxy, Resend webhook proxy/route, registration-ingress gate, operator registration smoke client, W01 auth limiter helper, self-profile GET/PATCH adapters, and their route-specific tests. The W01-to-W02 client is reduced to internal content/business transport plus authenticated principal resolution and separately contracted account-state delegation; it no longer proxies Better Auth or sends verification email. W01 self-profile GET/PATCH adapters are also removed in favor of W02 /v1/users/me. The W01 username-change route remains only as a cross-worker W03 username-redirect workflow; W02 remains the final username state and mutation authority. Exact-head CI and disposable PostgreSQL 18 rehearsal remain mandatory, and repository-wide reference checks must still prove no hidden first-party W01 identity/email callsites or exclusive source dependencies remain. The W01 Wrangler custom-domain route for sso.luckread.com, Cloudflare rate-limit bindings, externally configured operator secret and Resend provider webhook URL are intentionally unchanged. The SSO hostname still requires a separately approved production route cutover, and the Resend webhook provider URL must be separately switched to the W02 SSO webhook endpoint before direct delivery is active. No production DNS/Worker route, binding, secret, deployment or traffic allocation is changed by this source PR.

### W02-owned registration edge controls

The registration deployment preflight and checked-in W01 Wrangler profiles must not require `REGISTRATION_INGRESS_MODE` or any W01 `AUTH_*` rate-limit binding. W02's `AUTH_REGISTRATION_LIMITER` and its approved Neon-backed global registration budget are the sole registration edge and global-budget controls. W01 retains only content/public-write rate limits and the internal W02 Service Binding needed to resolve authenticated content principals; removing W01's obsolete source declarations does not mutate deployed Cloudflare bindings or authorize deployment.
