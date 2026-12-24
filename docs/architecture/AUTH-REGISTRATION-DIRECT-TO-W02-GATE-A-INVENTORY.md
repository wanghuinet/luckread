> **已被后续实现取代（2026-12-24 校正）**  
> 本 Gate A inventory 是旧架构的历史调研记录。文中“App 不是 direct-to-W02”“W01 同步编排/持久化”“W01 profile projection”“W02 prepare/recovery routes”“尚未有 W02 idempotency/consent”等判断不再描述当前 main。当前实现为 W01 bounded ingress → W02 `POST /internal/auth/registration/execute`；W02 独占身份、注册持久化、幂等、风险预算及 consent writer，W01 只关联 author ID。请以当前主合同及两阶段执行记录为准。保留本文件的历史审计轨迹，不将旧 Gate A checklist 作为当前执行清单。

---

# AUTH-REGISTRATION-DIRECT-TO-W02 — Gate A implementation inventory

- Contract: `AUTH-REGISTRATION-DIRECT-W02`
- Inventory status: `PARTIAL — source-path and control-owner baseline`
- Baseline: main after PR #2645 merge, commit `7bb68692a0a199ce89276fde6de1599effea0694`
- Scope: App registration client, W01 registration route and persistence, W02 Better Auth boundary and registration prepare/recovery.
- Safety: read-only source inspection. No database queries, DDL, data mutation, secret changes, Worker deployment, or production cutover.

## 1. Confirmed current request path

```
App register screen
  -> app/lib/auth-flow-api.ts registerWithEmail()
  -> apiRequest('/auth/register')
  -> W01 /auth/register
  -> W01 AUTH-001 reservation + lease/fencing
  -> W01 calls W02 internal registration prepare
  -> W02 Better Auth sign-up/email (or pending-identity recovery)
  -> W01 Payload users projection
  -> W01 Neon consent + registration envelope completion
  -> App receives 201 PENDING_VERIFICATION
  -> App requests verification through existing W01 verification route
```

The app is therefore not currently direct-to-W02. W01 remains a synchronous registration coordinator and a failed W01/Payload write can still prevent a successful registration response after W02 has created an identity.

## 2. Source-of-truth and current ownership

| Capability | Current owner/path | Observed behavior | Required target |
|---|---|---|---|
| Public registration DTO | W01 `workers/W01-payload/src/app/auth/register/route.ts` | Parses identityType/identity/credential/username/consent | W02 versioned LuckRead API |
| Client registration | `app/lib/auth-flow-api.ts` | Calls `/auth/register` and sends AUTH-001 idempotency header | W02 registration API |
| Email normalization | W01 route + app helper | Lowercase/trim | W02 canonical policy |
| Username policy | W01 route | 6–32 ASCII alphanumeric | W02 canonical policy |
| Password policy | W01 route + app helper | 15–128 Unicode code points | W02 canonical policy |
| Consent/policy admission | W01 route + PRIV004 policy artifacts | Checks purpose/version and active policy window | W02 admission; preserve exact policy and evidence |
| IP rate limiting | W01 `enforceAuthRateLimit` | Uses `AUTH_REGISTER_LIMITER` and cf-connecting-ip | W02 distributed limiter and abuse budgets |
| Payload fingerprint | W02 `registration-fingerprint.ts` | HMAC-SHA-256 keyed digest over canonical registration payload | W02 sole owner; no W01 duplicate implementation |
| Idempotency lease/fencing | W02 registration operation store | Neon `auth_registration_operations`, fenced durable state machine and replay response | W02 sole owner; W01 has no registration persistence |
| Identity creation | W02 `registration-prepare.ts` | Calls Better Auth `sign-up/email`; confirms identity in Neon | W02 public boundary invokes the same provider adapter |
| Pending identity recovery | W02 `registration-prepare.ts` + rollback store | Existing pending identity is resumed only after password proof and state checks | Preserve credential proof, fail-closed recovery, no duplicate identity |
| Payload profile | W01 registration route | Synchronous find/create by immutable `identityId`; mismatch/duplicate fails request | W01 async idempotent projection |
| Consent + completed response | W01 Neon persistence | Commits consent and envelope after Payload write | Durable W02-owned record/outbox or explicitly approved authoritative persistence |
| Email verification request | App `requestEmailVerification`; current W01 public API | Registration screen separately requests verification | W02 public versioned endpoint; retain generic responses and resend limits |

## 3. Existing W02 capabilities and gaps

Confirmed:
- W02 public catch-all `/api/auth/*` delegates to the Better Auth provider adapter.
- W02 registration prepare route `/internal/auth/registration/prepare` requires `X-LuckRead-Caller: W01` and transport version 1.0.
- W02 recovery route `/internal/auth/registration/recover-existing` is also W01-only.
- W02 has a Neon registration rollback store for identity lookup, confirmation, and narrowly guarded pending-identity rollback.
- W02 owns Better Auth user/account/session/verification identity records and current account-state authority.

Not yet demonstrated by the inspected source:
- A public W02 LuckRead registration endpoint with stable DTO/error contract.
- W02-owned AUTH-001 idempotency envelopes, HMAC key binding, leases/fencing, replay responses, or reservation recovery.
- W02-owned durable consent evidence and policy admission equivalent to W01 PRIV004.
- A durable W02 registration-to-W01 projection outbox and consumer/replay/reconciliation path.
- End-to-end proof that W01 unavailability cannot prevent identity creation.
- H5/Web caller inventory and production caller/deployment inventory.
- Exact migration/retention disposition for existing W01 AUTH-001 envelopes and registration fingerprint key.

These are explicit Gate A open items, not assumed absent from the entire repository. They must be searched and proven before Gate A is marked complete.

## 4. Safety and migration constraints

1. Do not remove or disable the W01 route until every supported caller and rollback version is inventoried and the W02 path has passed isolated rehearsal.
2. Do not dual-write identities or call Better Auth sign-up from both W01 and W02.
3. Do not copy raw passwords, verification tokens, session cookies, or credential material into an outbox or projection message.
4. Do not make W01 Payload availability part of the W02 identity transaction.
5. Preserve pending-identity recovery semantics, AUTH-013 activation rules, username reservation/redirect behavior, and immutable W02 identity IDs.
6. Keep Payload Core and Better Auth Core unchanged.
7. The empty legacy `auth_registration_envelopes` table is retired by W02 D1-01 order 860 after W02 orders 790–850. The old W01 fingerprint secret is no longer required. Preserve the applied order-760 migration history and `public.consents`; do not retain obsolete registration data or runtime code.
8. No production DDL, production Worker deployment, Cloudflare binding/resource mutation, or DNS change is authorized by this inventory.

## 5. Gate A completion checklist

- [x] Confirm App registration caller and request DTO.
- [x] Confirm W01 public registration route and core validation/security controls.
- [x] Confirm W01 AUTH-001 persistence and current ownership.
- [x] Confirm W02 internal registration prepare/recovery boundaries.
- [ ] Search all repository callers of W01 registration and verification routes (App, H5, Web, tests, external integrations).
- [ ] Inventory exact AUTH-001 tables, constraints, migration history, retention, and deployed-reader compatibility.
- [ ] Inventory PRIV004 consent policy artifacts, policy version source, consent evidence fields, and retention requirements.
- [ ] Inventory W01/W02 limiter bindings, Turnstile/challenge posture, and production secret names by presence only.
- [ ] Prove whether an existing W02 queue/outbox primitive can safely carry registration projection events.
- [ ] Map each remaining guarantee to a W02 implementation and named test before Gate B.

## 6. Required next implementation order

1. Complete the unchecked Gate A evidence items without changing runtime behavior.
2. Review and merge the governing direct-to-W02 contract.
3. Implement W02 public registration boundary, policy/consent, rate limiting, HMAC idempotency, lease/fencing and recovery.
4. Implement durable W02 projection intent and W01 idempotent consumer.
5. Add unit, Neon isolated integration, concurrency, fault-injection, and security regression tests.
6. Cut App/H5/Web over only after non-production rehearsal and separate deployment approval.
7. Retire W01 registration orchestration only after caller and rollback proof.


## 7. Additional repository-wide evidence pass (2026-12-19)

This pass used the GitHub repository tree and repository code-search results against the current main branch. It is source discovery, not a claim about deployed traffic.

### 7.1 Registration and verification callers

Confirmed source paths returned by repository search:

- Native App registration implementation: `app/lib/auth-flow-api.ts`; UI callers include `app/app/register.tsx`.
- Native App verification request callers include `app/app/verify-email.tsx` and `app/app/login.tsx`; shared implementation is `requestEmailVerification` in `app/lib/auth-flow-api.ts`.
- W01 registration handlers exist at `workers/W01-payload/src/app/auth/register/route.ts` and compatibility/API route `workers/W01-payload/src/app/api/v1/auth/register/route.ts` (the latter re-exports the former).
- W01 verification send handler exists at `workers/W01-payload/src/app/api/v1/auth/verification/send/route.ts`.
- W01 also has a Payload-hosted frontend registration page at `workers/W01-payload/src/app/(frontend)/register/page.tsx` and `RegisterForm.tsx`.

Repository code search returned 43 matches for `/auth/register`, including the above sources, tests, contracts, and historical docs. The search result set does not itself prove which H5/Web or external clients are actively deployed. No separate H5/Web production caller inventory or external integration registry was established in this pass. Keep the caller checklist open until runtime/domain routing and all supported client builds are reconciled.

### 7.2 AUTH-001 persistence and migration evidence

Confirmed source artifacts:

- Contract: `contracts/persistence/AUTH-001-registration-envelope-contract.v1.json` (version 1.1.0; status `CONTRACTED_PARTIAL`).
- Recovery contract: `contracts/persistence/AUTH-001-stale-reservation-recovery-contract.v1.json`.
- Canonical runtime writer: W02 registration operation store and W02 Consent writer. The former W01 writer was removed by REG-S6.
- Runtime route: `workers/W01-payload/src/app/auth/register/route.ts`.
- Initial Neon migration: `workers/W01-payload/src/neon-postgres-migrations-d1-01/0001_w01_auth001_registration_batch.sql`.
- Lease/fencing follow-up migration: `workers/W01-payload/src/neon-postgres-migrations-d1-01/0002_w01_auth001_stale_reservation_lease.sql`.
- Payload migration wrapper: `workers/W01-payload/src/migrations/20260928_020000_MIG_AUTH_001_REGISTRATION_BATCH_V1.ts`.
- Runtime rehearsal and tests: `workers/W01-payload/scripts/neon/rehearse-auth001-registration-neon-postgres-runtime.mjs`, `workers/W01-payload/tests/int/auth-register-v1-adapter.int.spec.ts`, and `workers/W01-payload/tests/int/auth-registration-idempotency.int.spec.ts`.

The contract specifies 24-hour envelope retention, HMAC-SHA-256 keyed payload fingerprinting for new writes, legacy unprefixed SHA-256 read compatibility until expiry, safe replay response commitment, and consent record linkage. The Neon persistence implementation uses a 90-second lease and fencing generation/token, with recovery claim/renewal behavior. The initial migration defines `auth_registration_envelopes` and `consents`; the follow-up lease migration adds stale-reservation fencing state. These remain W01-owned today.

Important boundary: repository source and migration history are not proof of the exact currently deployed schema/constraint state. The production D1-01 remote apply was previously not executed; the latest reviewed runner fix does not itself apply migrations. Do not mark deployed-reader compatibility or production ledger parity complete without fresh read-only evidence.

### 7.3 PRIV004 consent and retention evidence

Confirmed artifacts:

- Authority contract: `contracts/privacy/PRIV-004-retention-policy-authority.v1.json`.
- Approved development policy instance: `artifacts/mapping-0/priv004-approved-policy-instance-2026-09-27.json`.
- Registration policy admission implementation is referenced by `workers/W01-payload/src/app/auth/register/route.ts`; policy admission and production-readiness checks also exist under `scripts/priv004-policy-instance-admission.mjs` and `scripts/priv004-production-readiness.mjs`.

PRIV004 requires an authoritative policy record with policy ID/version and scope/effective-time resolution; runtime must accept only APPROVED or ACTIVE policy state, persist the selected policyVersion immutably, calculate retentionUntil server-side, and fail closed if no applicable approved policy exists. The discovered approved instance is explicitly a DEV temporary policy (`DEV-2026-09-28.1`) with a 730-day engineering test value, not a production legal-retention determination. Therefore it must not be promoted as production policy or copied as a production retention duration. The current W01 migration stores consent purpose, policy_version, legal_basis, retention_class, retention_until, source_authority and legal_hold_ref. W02 ownership/transaction semantics for this evidence remain to be designed and tested.

### 7.4 Rate-limit, challenge, and queue bindings

- W01 `wrangler.neon.jsonc` declares `AUTH_REGISTER_LIMITER` (10 requests / 60 seconds) and `AUTH_ORIGIN_GLOBAL_LIMITER`; W01 route code calls the shared `enforceAuthRateLimit` helper.
- W01 `workers/W01-payload/src/auth/traffic-limit.ts` fails closed when required rate-limit context/bindings are unavailable.
- W02 `wrangler.neon.jsonc` declares `AUTH_SESSION_READ_LIMITER` and `AUTH_SESSION_WRITE_LIMITER`; it does not declare an AUTH_REGISTER_LIMITER equivalent in the inspected Neon config.
- W02 currently declares `AUTH013_QUEUE` and `AUTH013_PROJECTION_QUEUE`, both for account-state publication/projection. W02 source has durable AUTH-013 journal-backed publication behavior. These are not registration projection queues and must not be repurposed without a separate capacity, event-contract, consumer, DLQ, retry, and admission review.
- W02 README describes a durable session-logout audit outbox, but that is a different event domain and does not prove a reusable registration outbox.
- This source-only pass did not establish a W02 registration Turnstile/challenge verifier or registration abuse budget. It also did not inspect or expose secret values; no secret values were requested or read.

### 7.5 Updated Gate A disposition

The source inventory is materially expanded, but Gate A remains PARTIAL. The following are still open:

- Active H5/Web/external caller and deployed routing inventory.
- Exact production Neon AUTH-001 schema/constraint and migration-ledger parity, plus compatibility with every deployed W01 reader version.
- Complete PRIV004 production policy approval, consent evidence lifecycle, and retention disposition (the discovered approved instance is DEV-only).
- W02 registration-specific distributed rate limiting and bot/challenge posture.
- A registration-specific durable outbox design and proof of atomicity/recovery with W02 identity creation.
- A guarantee-to-implementation-and-test matrix covering every current W01 security and recovery guarantee.

No runtime code, database, deployment, binding, resource, DNS, or secret was changed in this evidence pass.

## 8. Contract and implementation parity review

The governing direct-to-W02 contract at main is still marked `PROPOSED` (version 1.0.0). It correctly requires Gate A parity before runtime changes and explicitly prohibits production cutover, data deletion, secret rotation, DDL, and deployment without separate approval. The current inventory PR must not be treated as approval or as a completed contract review.

Additional source-backed findings:

- W01's public Better Auth catch-all deliberately blocks direct `sign-up/email` and `send-verification-email` forwarding. Its comments explain that exposing these operations would bypass the W01 idempotency, consent, rate-limit, and Payload projection seams. Direct-to-W02 therefore needs a new LuckRead-owned endpoint; simply pointing the App at Better Auth's catch-all is unsafe.
- W02's internal prepare and recovery routes are W01-caller-only. They are useful implementation primitives, not a public registration API.
- W02 Better Auth configuration requires email verification and disables automatic sign-in after verification. Existing W01 flow and the W02 adapter must retain those semantics during migration.
- Existing W02 Better Auth lifecycle hooks include W02 account lifecycle work. They do not establish a durable registration-to-W01 Payload projection outbox.
- The current W01 registration route reads `REGISTRATION_FINGERPRINT_KEY_K1` from the Worker environment and fails closed if the value is absent or invalid. The source tree does not expose the deployed secret value or prove its presence in production. Secret presence must be checked only through an approved metadata/presence-only mechanism; never print or retrieve the value.
- The AUTH-001 main contract remains `CONTRACTED_PARTIAL`; it describes the split transaction as W02 identity preparation plus W01 Payload projection plus W01 Neon consent/envelope completion, with compensation and pending-identity recovery. It explicitly forbids W01 direct access to Better Auth tables.
- The stale-reservation recovery contract is `CONTRACTED_PENDING_IMPLEMENTATION` and specifies database-clock lease expiry, 90-second execution leases, monotonically increasing fencing generation, opaque fencing token, and database-side mutation fencing. The two migration files implement the lease columns, constraint, recovery index, and trigger. This confirms source/migration intent, not that the production database has applied them.
- The AUTH-001 schema has indexes for idempotency key, active key uniqueness, scope/endpoint, payload hash, state, expiry, and consent link. The DDL excerpt reviewed does not establish a complete set of row-state CHECK constraints for the base envelope table; inspect the full migration and current database metadata before claiming constraint parity.
- PRIV004 runtime currently selects a bundled production or development policy artifact based on runtime environment and checks policy status, environment, effective window, operation, purpose, and duration. The production artifact and its approval provenance still need an independent review; the development artifact is explicitly not a production retention authority.

### Updated disposition

Gate A source discovery is now stronger, but not closed. In particular, production schema application and production secret presence are runtime facts that cannot be proven from source files. No runtime behavior has been changed by this PR.


## 9. Public routing and client API contract cross-check — 2026-12-19

### 9.1 App registration and verification caller

Current main source confirms:

- `app/lib/auth-flow-api.ts` calls `POST /auth/register`, sends the AUTH-001 idempotency key, and includes the client-selected registration policy version in the consent DTO.
- The same module calls `POST /auth/verification/send` for verification email requests.
- The current public verification resend route is implemented under W01 `workers/W01-payload/src/app/api/v1/auth/verification/send/route.ts`; it applies the W01 `AUTH_REGISTER_LIMITER` keyed by client IP, then proxies Better Auth `/send-verification-email` to W02.
- The current W01 Better Auth catch-all explicitly blocks `sign-up/email` and `send-verification-email`. Directly changing the App base URL to the W02 Better Auth catch-all would therefore not implement the required LuckRead registration API and would bypass the current W01-owned controls if the block were simply removed.

### 9.2 Routing contract conflict requiring explicit reconciliation

The current `contracts/transport/public-worker-terminal-routing.v1.json` still declares the auth operation family as ingressWorker=W01 and terminalWorker=W01, with a note that W01 owns the admitted public authentication execution surface. The current `contracts/api/auth-operation-policy.v1.json` likewise describes registration commit authority as W01 Payload and W01's profile/consent/envelope commit.

This conflicts with the proposed direct-to-W02 registration architecture. Before runtime cutover, the routing and operation-policy contracts must be amended in a reviewed contract PR so that:

- W01 may remain the public ingress/gateway if the deployment topology requires it, but it is not the registration terminal authority or synchronous execution dependency.
- W02 is the terminal registration authority and owns the identity commit, consent evidence, idempotency state, and durable projection intent.
- W01's only registration-domain responsibility after cutover is authenticated, asynchronous, idempotent Payload projection and reconciliation.
- App/H5/Web route mapping and service-binding topology are explicitly documented; no unsupported claim that a direct public W02 hostname already exists should be made.

### 9.3 API policy parity requirements

The current registration operation policy marks anti-abuse, state, integration, and security E2E evidence as MISSING, while declaring anti-abuse scopes IP, identity, device, endpoint, and global with ALLOW/THROTTLE/CHALLENGE/BLOCK actions. The current W01 runtime resend route demonstrates only an IP-keyed rate-limit call for that operation. The W02 Neon config inspected in this inventory has session read/write limiters, not a registration-specific limiter. These facts must be mapped into Gate B tests; do not infer complete anti-abuse coverage from the existence of session limiters or AUTH-013 queues.

### 9.4 H5/Web caller inventory limitation

The current source pass confirms the App client caller above and the W01 public route surface. Repository code search for the exact route and verification operation did not establish a complete active H5/Web caller list or deployed route configuration. A negative code-search result is not proof that no external caller exists. Gate A remains open until tracked H5/Web source roots, deployment manifests, DNS/route ownership, and external integration consumers are reconciled.

### 9.5 Updated Gate A disposition

Gate A remains PARTIAL. The routing-contract conflict is now an explicit blocker for contract approval, not a reason to modify runtime routing in this inventory PR. No production Neon query, DDL, Worker deployment, Cloudflare binding/resource mutation, DNS change, or secret read was performed in this pass.


## 10. Historical runtime evidence and version freshness cross-check — 2026-12-19

### 10.1 Historical W01 registration runtime evidence

Repository history contains prior controlled runtime evidence for the W01 registration endpoint:

- Change-control record `docs/change-control/CC-AUTH-004-WORKER-PBKDF2-CEILING-2026-09-28.md` records a deployed W01 `POST /auth/register` returning HTTP 503 with `AUTH001_NATIVE_VALIDATION_FAILURE` / `NotSupportedError` during a native password-hash runtime call. The record references remote E2E run `36426287424` and a runtime-tail artifact.
- Change-control record `docs/change-control/CC-1.6-MODERATION-NATIVE-L6-READINESS-2026-10-01.md` records a later request reaching `https://api.luckread.cn/auth/register` and returning HTTP 400 `IDEMPOTENCY_KEY_REQUIRED` because the controlled request omitted the required header.

These are historical observations against their recorded source revisions and deployment windows. They are not evidence of the current deployed W01/W02 source, current registration availability, or a current successful end-to-end registration. They also reinforce that external/runtime consumers may exist and must be reconciled before retiring the W01 route.

### 10.2 Production schema readiness evidence is not current database read-back

The repository's `docs/database/D1-01-RUNTIME-SCHEMA-READINESS-2026-12-18.md` records an earlier read-only catalog inspection in which:
- `public.auth_registration_envelopes.fencing_generation`, `fencing_token`, and `lease_expires_at` were absent;
- `public.auth_username_change_state.redirect_eligible` was absent.

PR #2645 corrected the shared schema runner's Better Auth identity-table classification but did not apply the pending D1-01 migrations. Therefore this document is historical schema evidence, not proof of the current production catalog after subsequent changes. Gate A must obtain fresh read-only production catalog and ledger evidence before asserting schema readiness or reader compatibility. No production query or DDL was performed in this inventory update.

### 10.3 Better Auth baseline freshness

The security baseline `docs/security/REGISTRATION-SECURITY-ANTI-AUTOMATION-BASELINE-2026-12-17.md` predates the merged Better Auth upgrade PR #2622. Its reported Better Auth version (1.7.8) is superseded by the later repository upgrade to 1.7.30. Any version-specific security or adapter claims in that baseline must be revalidated against the current lockfile and adapter implementation before Gate B admission. The old baseline remains historical evidence only.

### 10.4 Gate A disposition

The additional historical records do not close any runtime-dependent checklist item. Gate A remains **PARTIAL**. Specifically, the following cannot be truthfully marked complete from repository source alone:

- current deployed caller/routing and external integration reconciliation;
- fresh production AUTH-001 catalog and migration-ledger parity;
- current production secret-presence metadata;
- production PRIV004 policy approval and legal retention decision;
- W02 registration-specific abuse controls and registration projection durability proof.

No runtime code, production database, Worker deployment, Cloudflare binding/resource, DNS, or secret was changed.


## 11. PRIV-004 production authority correction and registration contract parity — 2026-12-19

This section corrects two over-broad statements in §7.3 and §10.4. The canonical production policy artifact and its admission records were fetched directly from current main and inspected in this pass.

### 11.1 Production policy instance is admitted

The production policy instance is **not DEV-only**:

- Canonical artifact: `artifacts/mapping-0/priv004-production-policy-instance-2026-09-27.json`.
- Policy: `PRIV-004-ACCOUNT-REGISTRATION-PROD`, version `PROD-2026-09-28.1`.
- Scope: `authRegister / ACCOUNT_REGISTRATION / PRODUCTION`.
- Status: `APPROVED`; effective from `2026-09-28T00:00:00Z`, no scheduled end.
- Rule: `DURATION / 63072000 seconds` (730 days).
- Approval reference: `ENG-DECISION-2026-09-28-PRIV004-PROD-730D`.
- Rollback version: `PRIV-004-ACCOUNT-REGISTRATION-PROD-PREVIOUS`.
- Usage explicitly says `productionUse=true` and `legalComplianceStatus=NOT_A_LEGAL_OR_COMPLIANCE_AUTHORITY`.

The development instance `DEV-2026-09-28.1` is separate and development-only. The production engineering policy admission is closed by `docs/change-control/CC-MAPPING-0-PRIV-004-POLICY-INSTANCE-ADMISSION-2026-09-27.md` and the production retention authority decision packet. Therefore §7.3's characterization of the discovered policy as DEV-only and §10.4's claim that production PRIV004 approval remains open are superseded by this correction.

Boundary: the 730-day value is an admitted internal engineering production policy, not a jurisdiction-specific legal opinion or statutory retention mandate. This closes the policy-instance authority gate; it does **not** prove the current deployed runtime selected the production artifact, that consent evidence is correctly persisted in production, or that AUTH-001 production schema/runtime evidence is complete.

### 11.2 Current AUTH-001 ownership and policy contract facts

Current main source confirms the AUTH-001 registration-envelope contract is version 1.1.0 and remains `CONTRACTED_PARTIAL`. It explicitly defines the envelope as a W01-local record, 24-hour retention, HMAC-SHA-256 keyed fingerprint for new writes, bounded legacy SHA-256 read compatibility, replay commitment, and consent linkage. The stale-reservation contract remains `CONTRACTED_PENDING_IMPLEMENTATION` and specifies 90-second database-clock leases, fencing generation/token, and database-side write fencing. This is a contract and source-state finding, not proof that the production Neon schema has the corresponding columns/triggers or that every deployed W01 reader is compatible.

The current `contracts/api/auth-operation-policy.v1.json` still assigns `authRegister` commit authority to `W01_PAYLOAD`, with completion after W01 profile/consent/envelope commit. The current `contracts/transport/public-worker-terminal-routing.v1.json` still assigns the auth family terminal authority to W01. These are explicit contract conflicts with the target W02-only registration authority and must be changed in the reviewed architecture-contract phase before runtime refactoring.

### 11.3 Current W01/W02 configuration evidence

The checked-in W01 Wrangler configuration contains an `AUTH_REGISTER_LIMITER` declaration and a W02 service binding. The checked-in W02 Wrangler configuration contains session read/write limiters and AUTH-013 account-state queues, but no registration-specific limiter declaration in that file. AUTH-013 queues are account-state publication/projection primitives; no source evidence reviewed here authorizes treating them as registration-profile projection queues. This is repository configuration evidence only, not a live Cloudflare binding or secret-presence check.

No secret values were read. No production database query, DDL, Worker deployment, binding/resource mutation, or DNS change was performed.

### 11.4 Corrected Gate A disposition

The following item is now **closed at the policy-authority artifact level**: production PRIV-004 engineering policy instance approval/provenance. The following remain open:

- active H5/Web/external callers and deployed route/domain reconciliation;
- fresh read-only production Neon AUTH-001 schema, constraint, trigger and migration-ledger parity, plus deployed W01 reader compatibility;
- production secret-presence metadata for the required fingerprint key, without reading its value;
- proof that the running W01 runtime selects the admitted production PRIV-004 instance and persists the required consent evidence correctly;
- W02 registration-specific abuse/rate-limit/challenge controls;
- W02-owned durable registration idempotency/recovery and registration-to-W01 projection intent, consumer, replay and reconciliation;
- a guarantee-to-code-to-test matrix and isolated end-to-end fault/concurrency evidence.

Gate A remains **PARTIAL**. The correction narrows the open PRIV-004 item; it does not authorize runtime changes or production cutover.


## 12. Cloudflare deployed topology and production-config reconciliation — 2026-12-19

A read-only Cloudflare API architecture inspection was performed for the deployed Workers. This is deployment configuration evidence, not request traffic or proof of which client currently calls registration.

### 12.1 W01 and W02 deployed versions

- W01 `luckread-w01-payload`: deployment `a0cd6d53-ce99-4a80-9f12-8dd006c85c45`, created 2026-12-17, one version at 100% traffic.
- W02 `luckread-w02`: deployment `3a4ec473-e8f5-41c9-bf56-39061a9b7cc6`, created 2026-12-16, one version at 100% traffic.
- W01 has the public custom domains observed in Cloudflare configuration, including `api.luckread.com`, `luckread.com`, `www.luckread.com`, `sso.luckread.com`, `mp.luckread.com`, `img.luckread.com`, and `video.luckread.com`.
- W02 has no enabled custom-domain or workers.dev public entry in the returned topology. Its discovered incoming service bindings are from W01 and W08. This supports treating W02 as an internal service boundary today; it does not establish observed request traffic.
- W01's discovered outgoing service binding to W02 is `W02_AUTH`.
- Cloudflare route discovery for both Workers reports partial coverage due to a row limit. The domain/binding snapshot is not a complete route inventory.

### 12.2 Hyperdrive configuration reconciliation

The first comparison of generic `workers/W02-identity/wrangler.jsonc` with the deployed binding appeared inconsistent. The production Neon configuration resolves that discrepancy:

- `workers/W01-payload/wrangler.neon.jsonc` uses Hyperdrive ID `f30f4ca1127042208ae7108722c1f531`.
- `workers/W02-identity/wrangler.neon.jsonc` also uses Hyperdrive ID `f30f4ca1127042208ae7108722c1f531`.
- Cloudflare's deployed topology reports the same ID for W01 and W02.
- The generic W02 `wrangler.jsonc` contains a different ID `0c53a1bb9bc0484bac146e8ae2d3158b`; it is not the production Neon config and must not be used to infer deployed production wiring.

Therefore the initial apparent production Hyperdrive mismatch is **resolved by selecting the production Neon config**. No Hyperdrive resource needs to be changed based on this finding. This pass does not inspect connection credentials or alter any Hyperdrive resource.

### 12.3 What this does and does not prove

The deployed topology confirms W01 is the externally routed ingress and W02 is reached through service bindings, not that App/H5/Web registration requests are actively reaching a particular route. Cloudflare topology is configuration, not observed traffic. Route coverage is partial, and external integrations remain unproven. A direct-to-W02 architecture therefore needs an explicit W01 ingress-to-W02 terminal contract (or a separately approved public routing design); it must not assume W02 already has a public registration hostname.

No production Worker deployment, Hyperdrive mutation, binding change, DNS change, secret read, or database query/DDL was performed.


## 13. Fresh production Neon AUTH-001 schema and D1-01 ledger read-back — 2026-12-19

A fresh read-only catalog and ledger inspection was performed against Neon project `tiny-leaf-24641486`, branch `br-weathered-bonus-azcmei70`, database `luckread` (PostgreSQL 18.7). No row contents, credentials, or secret values were read.

### 13.1 Current AUTH-001 schema facts

- `public.auth_registration_envelopes` exists.
- The current table has 13 columns. It does **not** contain `fencing_generation`, `fencing_token`, or `lease_expires_at`.
- The current table has the primary key and expected lookup indexes (active_key unique index, idempotency key, scope/endpoint, payload hash, state, expiry, consent link).
- The current catalog returned no CHECK, UNIQUE, or FOREIGN KEY constraints beyond the primary key for this table.
- No non-internal trigger is currently attached to `auth_registration_envelopes`.
- `public.consents` exists and has the expected consent evidence columns, including policy_version, retention_class, retention_until and source_authority.
- Current row counts: `auth_registration_envelopes=0`; `consents=0`.

These observations establish that the production AUTH-001 envelope schema has not yet reached the stale-reservation lease/fencing shape required by the current recovery contract. An empty table does not make the missing fencing columns or trigger safe to ignore; new registrations would still need the intended current schema and runtime compatibility.

### 13.2 Current D1-01 migration ledger

The current `public.neon_schema_migration_ledger` contains 31 D1-01 rows. The highest recorded migration order is 770. Orders 780 and 790 are absent:

- 780: W01 registration lease fencing.
- 790: W02 username redirect eligibility.

The separate Payload `public.payload_migrations` table contains one baseline record; it is not the shared D1-01 ledger and must not be used as a substitute for the 31-row ledger above.

### 13.3 Gate disposition and safety

This read-back closes the uncertainty about whether production already has the lease/fencing columns: **it does not**. The previously authorized D1-01 remote apply attempt did not apply these migrations; PR #2645 fixed the runner's Better Auth identity-table classification, but no subsequent production apply was performed in this pass.

The next production-schema step must remain narrowly scoped to a reviewed, exact 780/790 migration apply using the existing admission workflow and owner-approved source SHA. This inventory update does not itself authorize or execute that apply. Before any apply, re-check the current main SHA, exact manifest, ledger, expected object delta, and protected-environment approvals. Do not alter or delete existing tables/rows.

No DDL, DML, migration, Worker deployment, binding/resource change, DNS change, or secret read was performed in this read-back.


## 14. Routing authority correction — 2026-12-20 (PR #2649)

The routing conflict described in §9.2 and §11.2 is corrected on the AUTH-REGISTRATION-DIRECT-W02 implementation branch:

- `contracts/transport/public-worker-terminal-routing.v1.json`: `authRegistration` now declares W01 as the existing public ingress and W02 as the terminal registration authority, using the already-existing `W02_AUTH` Service Binding.
- `contracts/api/auth-operation-policy.v1.json`: `authRegister` now explicitly records W01 ingress, W02 terminal authority, W02-only business ownership, no W01 synchronous identity/consent writes, and authenticated asynchronous W01 profile projection only after durable W02 completion.
- No direct public W02 hostname is assumed. No new Worker, Service Binding, Queue, database, DNS route or Cloudflare resource is introduced.
- These are reviewed-branch contract changes only. They do not assert that W02 runtime routing, consent ownership transfer, anti-abuse, Outbox delivery or client cutover is implemented.

Evidence:
- PR #2649 branch `feat/w02-registration-operation-command`
- Routing contract commit: `f1f2ef1c3d29ccdac9d4392aab029466f7363d4b`
- Auth operation policy commit: `fd8353df8bda2703a9af9acfd086da6a9dba1b4f`
- Both JSON files parse successfully after the change.

Updated disposition: the source-contract routing mismatch is **RESOLVED ON THIS PR BRANCH**. Gate 15.1 remains PARTIAL until consent-table ownership, active callers, deployed-reader/schema compatibility and runtime binding behavior are reconciled. Runtime admission remains blocked.

## 15. W02 registration-operation runtime wiring audit — 2026-12-20

This follow-up inspects the exact PR #2649 branch source. It is source evidence only; it does not claim runtime or production schema admission.

### 15.1 Confirmed implementation artifacts

- `workers/W02-identity/src/neon/registration-operation-command.ts` contains the fenced command coordinator for reservation, Better Auth identity materialization/recovery, consent callback, durable projection intent and completion replay.
- `workers/W02-identity/src/neon/registration-operation-postgres.ts` contains the PostgreSQL operation/outbox store, including reservation, lease renewal, identity-created transition, completion, projection claim/ack/retry/dead-letter/replay methods.
- `workers/W02-identity/src/neon/runtime.ts` constructs `registrationOperationStore` on the W02 PostgreSQL runtime.
- Unit tests exist in `registration-operation-command.test.ts` and `registration-operation-postgres.test.ts`; these test the coordinator/store in isolation.

### 15.2 Confirmed blocking gaps

- `workers/W02-identity/src/index.ts` imports neither `executeRegistrationOperation` nor a registration-operation request handler. The live registration routes remain the W01-only `/internal/auth/registration/prepare`, `/recover-existing`, `/identity-confirmation` and `/rollback` endpoints. The coordinator is therefore not reachable through a W02 registration command route.
- The W02 migration directory currently lists migrations `0001` through `0013`, but no migration creates `auth_registration_operations` or `auth_registration_projection_outbox`. The PostgreSQL store references both tables. No migration or isolated PostgreSQL schema rehearsal for these tables is present in this branch inventory.
- W02 `package.json` has no registration-operation migration generation/verification/runtime rehearsal scripts.
- W01 `/auth/register` still owns the public request orchestration, W01 AUTH-001 reservation and consent completion, synchronous Payload profile creation, and the final 201 response. It calls the W02 prepare/recovery endpoints rather than the W02 operation coordinator.
- The W01 route does not yet forward a completed W02 registration command and there is no verified authenticated W01 outbox consumer/ack/retry/reconciliation path in the inspected runtime.

### 15.3 Evidence and disposition

- Inspected branch: `feat/w02-registration-operation-command`.
- Inspected head at start of this pass: `8f12ee31cb5766bbfa3db69ff67b9ff8a0632559`.
- Source paths: `workers/W02-identity/src/index.ts`, `workers/W02-identity/src/neon/runtime.ts`, `workers/W02-identity/src/neon/registration-operation-command.ts`, `workers/W02-identity/src/neon/registration-operation-postgres.ts`, `workers/W02-identity/migrations/`, `workers/W01-payload/src/app/auth/register/route.ts`.
- Existing unit tests are not evidence of route wiring, migration existence, end-to-end behavior, or production schema.
- Gate 15.1 remains **PARTIAL**. Gate 15.2 remains **PARTIAL / NOT RUNTIME-WIRED**. Gate 15.5 remains **PARTIAL / NO VERIFIED CONSUMER**. No legacy W01 behavior is retired.
- Next implementation slice: add the missing W02 migration + reproducible schema verification/rehearsal, then wire a W02-only command route to the existing coordinator with validated policy/consent/rate-limit/fingerprint inputs and route-level tests. Do not expose raw credentials in operation state/outbox. Do not switch W01 callers until the command path and projection consumer are proven.
- No production DDL/DML, migration execution, secrets read/change, Cloudflare binding mutation, deployment, DNS/WAF change or traffic cutover was performed.
## 16. Correction — W02 registration migration artifact is present (2026-12-20)

A broader source-path check found that §15.2's W02 schema artifact is stored under `workers/W02-identity/src/neon-postgres-migrations/`, not `workers/W02-identity/migrations/`. The earlier §15.2 audit wording that said no migration exists was too broad and is superseded by this correction.

Confirmed on this PR branch:
- `workers/W02-identity/src/neon-postgres-migrations/0012_auth_registration_authority.sql` creates `auth_registration_operations` and `auth_registration_projection_outbox`, including uniqueness, state checks, foreign keys, and claim/lease indexes.
- `contracts/persistence/AUTH-W02-registration-runtime.v1.json` describes the W02 operation/outbox ownership and delivery boundary.
- `contracts/database/neon-d1-01-migration-manifest.v1.json` contains order 800, migration ID `D1-01-W02-0012_AUTH_REGISTRATION_AUTHORITY`, with the SQL artifact and Store source paths.
- The W02 package manifest currently has no dedicated generator, schema verifier or runtime rehearsal command for this migration family; this is still an evidence/tooling gap.
- The runtime route gap remains confirmed: W02 `src/index.ts` does not invoke `executeRegistrationOperation`; the W01 route still owns the synchronous registration orchestration.

Revised disposition: migration DDL and manifest entry are PRESENT; migration generation/verification/rehearsal tooling is NOT VERIFIED; W02 command route wiring is NOT RUNTIME-WIRED. The source-path omission is corrected here. Gate 15.1 remains PARTIAL and Gate 15.2 remains PARTIAL.

## 17. W02 registration schema verifier added — 2026-12-20

The implementation branch now contains a read-only schema verifier for migration 0012:

- Script: `workers/W02-identity/scripts/neon/verify-registration-operation-postgres-schema.mjs`.
- Command: `pnpm --dir workers/W02-identity neon:registration-operation:verify`.
- The verifier requires the explicitly selected `W02_SCHEMA_DATABASE_URL` and the repository's existing expected-database guard.
- It checks PostgreSQL 18, exact columns for both registration tables, required indexes, the three foreign-key relationships, and the four CHECK constraints on each table.
- It performs catalog reads only. It does not insert/update/delete rows, execute DDL, or mutate the schema.
- Initial verifier commit: `266d91ced7a3d003983c8d156f799c0fa6e11fee`; foreign-key target assertions were hardened in follow-up commit `432395830be42a8f1337246639a187d26cc4ec38`.

This closes the source-level absence of a dedicated schema-verification command. It does **not** prove that the command has passed against an isolated disposable PostgreSQL 18 database; no database URL was supplied or used in this pass. It also does not generate migration 0012 or rehearse runtime behavior.

The route/ownership gaps in §15.2 remain open: W02 does not yet invoke the registration coordinator, W01 still owns the current public orchestration and consent completion, and no authenticated W01 projection consumer is verified. Gate A and runtime admission remain PARTIAL.

## 18. W02 registration consent persistence slice — 2026-12-20

A W02-owned PostgreSQL registration-consent writer has now been added as a reusable runtime component:

- `workers/W02-identity/src/neon/registration-consent-postgres.ts` writes the existing `consents` table using the established PRIV-002 field semantics: actor/owner/resource bound to the Better Auth user ID, resource type `User`, purpose `ACCOUNT_REGISTRATION`, state `GRANTED`, legal basis `CONSENT`, and retention class `LEGAL_AUDIT`.
- The writer uses an idempotent insert keyed by the caller-provided consent record UUID, then reads the row under `FOR UPDATE` and verifies every immutable binding. A conflicting existing record fails closed.
- The writer accepts only server-resolved `policyVersion`, `retentionUntil`, and `sourceAuthority`. It does not admit client policy data or calculate retention. The future W02 route must perform PRIV-004 approved-policy admission and deterministic retention calculation before invoking it.
- `workers/W02-identity/src/neon/runtime.ts` now exposes `registrationConsentWriter` alongside the operation store.
- `workers/W02-identity/src/neon/registration-consent-postgres.test.ts` adds isolated tests for invalid-input rejection, exact persisted-field reconciliation, and conflicting identity binding.

Commits:
- Writer: `296450a2722eef79bd2a05ff8df24d45f3620341`.
- Tests: `1a08a8a53530ba09e5b167d0899036f758bd1813`.
- Runtime composition: `4ebeb62f0c33803473d873cbd3bb4ce25e149e9b`.

Boundaries and remaining blockers:
- This is a W02-owned persistence component, not yet a live consent route or coordinator callback. No route currently invokes it.
- It does not replace the W01 consent writer or establish consent-table production ownership/cutover. W01 remains unchanged until the full W02 route, projection and rollback gates pass.
- PRIV-004 policy artifacts and runtime environment selection still need to be reused at the W02 boundary and verified. No policy approval is inferred from the existence of this writer.
- Tests have been authored but have not been executed in this pass; no exact-SHA CI result is claimed.
- No database URL, production schema, secret, Cloudflare binding, deployment, migration or live traffic was accessed or changed.

Gate disposition: W02 now has a dedicated consent persistence implementation available in runtime composition, so the previous source-level statement that no W02 consent writer existed is superseded. Gate 15.2 remains PARTIAL / NOT RUNTIME-WIRED until the W02 route validates the request, admits the current policy, supplies a server-generated consent record ID, invokes the Better Auth identity adapter and coordinator, and passes route/E2E/concurrency/fault tests.
### 18.1 Newly confirmed fingerprint-key ownership blocker

- The current W01 route reads `REGISTRATION_FINGERPRINT_KEY_K1` from the W01 Worker environment. The current fingerprint contract and operations guide also define the binding as W01-only.
- The W02 operation store rejects fingerprints that do not match `hmac-sha256:k1:<64 lowercase hex>`, but W02 has no evidenced equivalent key binding or W02-side HMAC computation in this implementation.
- Therefore the W02 consent writer is not sufficient to make the W02 command route safe. The route must not trust a caller-supplied HMAC fingerprint as authoritative unless the service boundary and key custody are explicitly redesigned and verified.
- Required next source work: move/reuse the canonical fingerprint algorithm in W02, add a W02 environment type for the key, test canonicalization/key separation/constant-time comparison, and update the key-operations/ownership contract. This is code-only until the operator separately approves provisioning the W02 secret. Do not read, copy, print, rotate, or configure production secret values.
- The existing source audit records that production presence of the W01 key was not proven and the W01 route fails closed when the key is missing/invalid. This remains a deployment blocker, not permission to provision or mutate secrets.

Gate 15.2 remains PARTIAL / NOT RUNTIME-WIRED. The W02 consent persistence slice is complete at source level, but the command route still lacks an authoritative W02 fingerprint-key path, PRIV-004 policy resolver, anti-abuse admission, and authenticated W01 projection delivery.
### 18.2 W02 fingerprint algorithm parity slice

- Added `workers/W02-identity/src/auth/registration-fingerprint.ts`, preserving the existing AUTH-001 canonical JSON + HMAC-SHA-256 wire format (`hmac-sha256:k1:`), legacy SHA-256 comparison compatibility, and constant-time string comparison.
- Added `workers/W02-identity/src/auth/registration-fingerprint.test.ts` for canonical key ordering, HMAC format, key separation, legacy comparison, weak-key rejection and malformed fingerprint rejection.
- Added optional `REGISTRATION_FINGERPRINT_KEY_K1` to the W02 identity-provider environment contract. This is a type-level declaration only; no secret was read, copied, provisioned or configured.
- Commits: algorithm `c177cde3be071ce0844b405fba0c529233fde5f2`; tests `e4e125d43e63632eb378b5cad693d59c5c0995f1`; W02 environment contract `2b4f7718799213a68ac8a8cf47b3b41739dff2ce`.
- The algorithm has not yet been runtime-wired to the W02 command route, and exact-SHA test execution is pending CI. The key's production provisioning and any W01-to-W02 key custody transition remain separately controlled operator actions.

### 18.3 REG-S2 W02 command-route implementation (source-complete; exact-SHA verification pending)

- Added `workers/W02-identity/src/auth/registration-operation-route.ts` and wired `POST /internal/auth/registration/execute` in `workers/W02-identity/src/index.ts`. The endpoint is restricted to the existing W01 Service Binding hostname, caller marker and transport version.
- The route validates the public registration DTO, idempotency key and active environment-specific PRIV-004 policy before persistence. It computes the AUTH-001 HMAC fingerprint inside W02 using the W02-only environment key and fails closed when the key is not bound.
- The route invokes the existing Better Auth identity materializer through `prepareRegistrationIdentity`, the fenced operation coordinator, the W02 consent writer, and the allowlisted durable profile-projection intent. It does not persist raw credentials.
- Registration consent uses the operation UUID as a deterministic consent-record UUID. The operation store now returns its immutable database-created timestamp so consent retention is calculated consistently across recovery attempts; this prevents retry-time clock drift from producing conflicting duplicate consent evidence.
- Added W02 route tests for successful execution, internal caller/hostname rejection, malformed DTO, stale policy, missing fingerprint key, replay, idempotency conflict and consent failure recovery. Added the route test to W02 runtime CI.
- W01 remains on its existing legacy route; no public caller cutover, W01 writer removal, production migration, secret provisioning or deployment is included. W02 key binding remains an operator-controlled prerequisite. The new route is not yet production-admitted.
- Status: IMPLEMENTED / awaiting exact-head CI and integration evidence. REG-S2 must not be marked VERIFIED until CI and required runtime tests pass.


## REG-S5 architecture amendment — 2026-12-21

The earlier inventory rows above describe the original profile-projection proposal and remain historical evidence; they are superseded for the registration flow by the amended §15.5 contract.

- W02 Better Auth remains the sole identity and profile authority.
- W02 registration completion requires durable identity, consent and idempotency state; it no longer requires a registration profile-projection outbox write.
- W01 content authorship uses the immutable W02 user ID as `author_user_id`; author display fields are read from W02's public-profile API.
- The current W01 Payload `Users` collection is still a read-only transitional compatibility mapping. Existing media-owner and legacy numeric relationship readers must be migrated under their own contract before that collection can be removed or reduced. This REG-S5 change does not delete it.
- The existing `auth_registration_projection_outbox` schema and historical rows are retained. No production DDL/DML or deployed-reader assumption is authorized.
- The registration coordinator no longer constructs `projectionPayload` or calls `recordIdentityCreated`; exact-head tests and CI remain the acceptance evidence.



## 14. REG-S6 current-source retirement update — 2026-12-22

The earlier Gate-A inventory sections describe the former W01 AUTH-001 split implementation and are historical evidence, not current runtime architecture. Current source after PR #2737 and the REG-S6 retirement PR has one registration authority: W01 is a bounded ingress that forwards to W02 `POST /internal/auth/registration/execute`; W02 owns identity creation, request fingerprinting, idempotency, recovery and registration Consent. W01's persistence module, duplicate fingerprint code, recovery rehearsal and unapplied order-780 fencing migration are removed. The applied order-760 migration remains immutable. W02 order 860 drops the empty legacy envelope table after the W02 schema suffix; it is committed but not applied to production. `public.consents` is retained for the new system. No old registration data is migrated or retained for compatibility.

## Zero-legacy-data launch correction — 2026-12-22

The later REG-S6 product decision supersedes historical Gate A references to legacy registration-envelope replay, old W01 persistence compatibility, or migration of old account data.

- Do not import or migrate old D1 users, Payload users, profiles, sessions, registration envelopes, idempotency records, outbox payloads, or consent rows into the new registration system.
- W01 registration persistence and its isolated historical rehearsal harness have been removed. The historical source paths above are provenance only, not active runtime/test requirements.
- W02 registration fingerprint matching is HMAC-SHA256 `k1` only; unkeyed legacy SHA-256 comparison is removed.
- Production read-only row counts on 2026-12-22: `public.users=0`, `public.auth_registration_envelopes=0`, `public.consents=0`, `public.neon_schema_migration_ledger=31`, `public.payload_migrations=1`.
- Keep applied migration artifacts and append-only ledgers as schema provenance. D1-01 order 860 is a schema cleanup for an empty obsolete table, not a business-data migration.
- Acceptance must run on a fresh schema with newly generated synthetic identities and no imported business rows. Do not use production exports or historical account fixtures.
- The readback was SELECT-only; no production mutation or deployment occurred.
