# AUTH-W02-EMAIL-OWNERSHIP stage evidence

- Contract: [AUTH-W02-EMAIL-OWNERSHIP](../AUTH-W02-EMAIL-OWNERSHIP-AND-W01-RETIREMENT-CONTRACT.md)
- Contract version: 1.0.0
- Inventory baseline: `main` at `8be1dd0b555a054438b57aae49a443f6e49c918c`
- Audit date: 2026-12-25
- Stage: E0 — Repository and runtime inventory
- Status: VERIFIED (repository-source inventory only; no runtime/provider-dashboard assertion)

## E0 stage record

```yaml
stage_id: E0-REPOSITORY-INVENTORY
contract_id: AUTH-W02-EMAIL-OWNERSHIP
contract_version: "1.0.0"
status: VERIFIED
branch: "main + feat/w02-public-registration-ingress (existing implementation branch)"
base_sha: "8be1dd0b555a054438b57aae49a443f6e49c918c"
head_sha: "6e84b6df376b3fd48dcdb89b25f806303bc9f561"
evidence_commit_sha: "3b8017a5d96ab052db151b21f02beebc34098f1f"
changed_paths:
  - "docs/architecture/AUTH-W02-EMAIL-OWNERSHIP-AND-W01-RETIREMENT-CONTRACT.md"
  - "docs/architecture/evidence/AUTH-W02-EMAIL-OWNERSHIP-STAGES.md"
callsite_inventory: "This file, sections W01/W02/App/H5 and topology findings"
better_auth_version: "1.7.30"
reuse_decisions:
  - "USE_NATIVE: Better Auth emailVerification.sendVerificationEmail lifecycle callback"
  - "USE_NATIVE: Better Auth emailAndPassword.sendResetPassword lifecycle callback"
  - "ADAPT_IN_W02: W02 Resend provider adapter, callback URL shaping, resend budget and webhook verification"
  - "NOT_APPLICABLE: no active email-change flow/configuration found in this source inventory"
tests:
  - command: "GitHub code search plus direct source/config fetch at the recorded main SHA"
    result: "PASS"
    evidence: "File paths and blob SHAs listed below"
  - command: "Automated runtime/provider delivery tests"
    result: "NOT_RUN"
    evidence: "No code changed in E0; runtime behavior belongs to E4"
acceptance:
  - requirement: "Repository account-email callsites and ownership mapped"
    result: "PASS"
    evidence: "W01/W02/App/H5 inventory below"
  - requirement: "Each active account-email operation assigned a W02 destination"
    result: "PASS"
    evidence: "Ownership map below"
  - requirement: "External provider dashboard and deployed-client claims are evidence-bounded"
    result: "PASS"
    evidence: "Unknowns explicitly listed; no external/runtime claim made"
  - requirement: "No source/runtime mutation in E0"
    result: "PASS"
    evidence: "Documentation-only change"
blockers:
  - "PR #2830 source implementation is present on feat/w02-public-registration-ingress, but its W01 Homepage E2E workflow run failed on audited head 6e84b6df376b3fd48dcdb89b25f806303bc9f561; merge admission must inspect exact current required checks."
  - "Production sso.luckread.com route ownership remains unchanged in checked-in Wrangler configs: W01 still declares the custom domain and W02 has no route. PR #2830 explicitly excludes Cloudflare route/deployment changes."
  - "The active Resend webhook destination configured in the provider dashboard is not represented in repository source and remains unverified."
next_stage: "E1-W02-CAPABILITY"
verified_by: "Repository source cross-check: GitHub search results independently matched against direct file reads and deployment configuration"
verified_at: "2026-12-25T07:43:05.319Z"
```

## 1. W02 identity and email implementation

### 1.1 Better Auth version and native lifecycle hooks

- `workers/W02-identity/package.json` pins `better-auth: 1.7.30` (file blob `738a03e0373770f532646b2b1d5959777302483d`).
- `workers/W02-identity/src/auth/better-auth.ts` configures native `emailAndPassword.sendResetPassword` and `emailVerification.sendVerificationEmail` callbacks (blob `c0a6620e72be90812c2fe987c7b03e51c6a1058f`).
- Email verification is required; automatic sign-in after verification is disabled; sign-up/sign-in auto-send are disabled. The current registration flow explicitly requests verification after W02 identity creation.
- Password reset is dispatched by Better Auth's native `sendResetPassword` callback.
- No active email-change verification route or callback was found in the inspected current source. Treat it as not currently enabled, not as an existing duplicate implementation.

### 1.2 W02 provider adapter and email policy

- `workers/W02-identity/src/auth/resend-email.ts` implements a single W02 Resend adapter via HTTPS `fetch`, not a separate provider SDK (blob `61caeada4fb479a9e805f1e527f780c435d2f748`).
- Adapter purposes currently include `email_verification`, `password_reset`, and `registration_reminder`.
- The adapter logs provider acceptance/failure using safe diagnostics and a provider message ID where available. Its own documentation correctly distinguishes provider acceptance from inbox delivery.
- The adapter applies a 10-second request timeout and accepts an optional provider idempotency key. The verification and password-reset callbacks currently do not pass one.
- `workers/W02-identity/src/auth/email-verification-send-budget.ts` and `email-verification-send-budget-gate.ts` enforce the W02 verification-send budget before Better Auth reaches the provider callback.
- `workers/W02-identity/src/auth/unverified-registration-lifecycle-reminders.ts` sends scheduled registration reminders through the same W02 adapter and its budget controls.
- `workers/W02-identity/src/auth/resend-webhook.ts` verifies Svix signatures, bounds payloads and emits privacy-safe delivery/suppression telemetry. The inspected handler does not persist a durable per-message delivery ledger or itself implement a retry queue.

### 1.3 W02 runtime boundary/config

- `workers/W02-identity/src/index.ts` exposes Better Auth at `/api/auth/*`, gates `POST /api/auth/send-verification-email` with W02 budget enforcement, and accepts Resend webhook events only on the internal W02 hostname in the current source (blob `23bd407dea4fbf87cf874ba04d716741ac185597`).
- `workers/W02-identity/src/auth/identity-provider-contract.ts` declares `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`, and `AUTH_EMAIL_FROM` as W02 environment fields (blob `ab2c4477e630f3d28646732b61d5f7aee6a7bb09`).
- `workers/W02-identity/wrangler.jsonc` and `wrangler.neon.jsonc` define W02 runtime settings and Hyperdrive, but neither checked-in file declares a public route; `workers_dev` is false. Secret values are not stored in these files.
- Current checked-in source proves the intended W02 ownership, not that provider credentials/webhook secrets are currently present in the Cloudflare environment. E4 must use a fresh presence-only runtime check and must never read secret values.

## 2. W01 account-email routes and provider proxy inventory

W01 has no Resend SDK/provider client in `workers/W01-payload/package.json` (blob available from the E0 repository fetch); the provider send implementation is already in W02. W01 nevertheless still owns public ingress/proxy code for account-email operations:

| W01 source | Current behavior | Required W02 destination |
|---|---|---|
| `src/app/api/v1/auth/verification/send/route.ts` (blob `c6485cb5b02bcaba3e3f4341124e993a934d673e`) | Public resend route; applies W01 ingress gate and IP limiter, bounds/normalizes request, strips browser cookie/operator token, proxies Better Auth `/send-verification-email`, normalizes privacy no-op to 202 | W02 public verification-send boundary; W02 budget remains final control |
| `src/app/auth/password/reset/request/route.ts` (blob `3906d10dc6fa418d6c3044b334afd3621190a56d`) and v1 re-export `src/app/api/v1/auth/password/reset/request/route.ts` (blob `577f7464e5f6e2942cd05cfb34f61fc845dad8b9`) | W01 rate-limits/validates and proxies Better Auth `/request-password-reset` | W02 public password-reset request boundary |
| `src/app/api/webhooks/resend/route.ts` (blob `7c2e1230f7b675409cb6c75bdfbb8c70e51211ab`) plus `src/auth/resend-webhook-proxy.ts` (blob `ae123692837cc971bf135053ab203d593f24a75f`) | W01 bounds and forwards raw signed Resend webhook to `luckread-w02.internal/webhooks/resend` | Direct provider webhook endpoint on W02; provider dashboard destination must be verified before switching |
| `src/app/api/v1/auth/verification/complete/route.ts` (blob `1630b683416e720abc3742ef69c558c5057a3ffb`) | Does not send email; validates a one-time token and forwards verification completion to W02 | W02 public verification completion boundary if all account routes are removed from W01; retain only until a safe direct W02 route exists |

The generic W01 Better Auth catch-all explicitly denies raw sign-up, verification-send, password-reset and reset-password endpoints. It is not an alternative supported mail path.

## 3. App and H5 callers

- Native App / Expo Web shared source: `app/lib/auth-flow-api.ts` (blob `999055283001ec1d66941af200efad8e24875f4a`) exposes `requestEmailVerification()` and `requestPasswordRecovery()`; the current API client resolves the existing W01 public ingress paths. Repository architecture records map registration/resend calls to W01.
- W01 H5 registration: `src/app/(frontend)/register/RegisterForm.tsx` (blob `0b6068a2d8c6ed40661a90f638c28ad6b064d74b`) creates the W02-owned registration through the W01 ingress, then separately calls W01 `/api/v1/auth/verification/send`.
- W01 H5 login: `src/app/(frontend)/login/LoginForm.tsx` (blob `f8d055ec7aa9d0c483275414a13fbfe3b7d4e3d3`) calls the W01 resend route when the account is unverified.
- W01 H5 verification page: `src/app/(frontend)/verify-email/VerifyEmailForm.tsx` (blob `806b090ab6ea02f459057f819a81ffce840459b7`) calls the same resend route.
- W01 H5 password recovery UI: `src/app/(frontend)/forgot-password/page.tsx` calls the versioned W01 password-reset request route. Reset UI is client presentation; the actual reset email is sent by W02.
- These frontend pages/components are UI callers, not provider delivery implementations. Their requests must be retargeted to the W02-owned public auth boundary in E2.

Repository-wide searches found no W03+ or other Worker importing W01 email-send code or the W01 resend endpoint directly. No external deployed-client inventory is inferred from this source-only result.

## 4. Routing/topology conflict — E2 prerequisite

The repository's current topology conflicts with the desired end state:

- `contracts/transport/public-worker-terminal-routing.v1.json` (blob `44a3b769dae31604ba06e98aed76b3b559b096a6`) currently defines W01 as the public ingress for auth/registration paths and W02 as the terminal registration authority.
- `workers/W01-payload/wrangler.jsonc` (blob `cb0ce2478f756edc15ab33fb699730f281d5a53e`) currently assigns public custom domains including `luckread.com`, `api.luckread.com`, and `sso.luckread.com` to W01, and defines the W02 service binding.
- W02's checked-in Wrangler configs have `workers_dev: false` and no public `routes` declaration. W02 currently serves these requests through its private Service Binding.
- Therefore, simply deleting W01 resend/password-reset/webhook routes would break current App/H5 flows or provider webhook delivery. E2 must first design and test a direct public W02 auth ingress and callback/CORS/cookie policy. `sso.luckread.com` is only a candidate hostname because it is currently routed to W01; this inventory does not approve reassigning it.
- The public Resend webhook destination configured in the external Resend dashboard is not available in repository source and remains unknown. Do not assume it currently points to W01 or change it without a read-only check and separate approval.
- The existing W01 ingress mode, W01 service binding and any public domain/routing changes must not be mutated during E0.

## 5. Current ownership matrix

| Operation | Current delivery/authority | Current public path | Target |
|---|---|---|---|
| Registration verification send | W02 Better Auth callback + W02 Resend adapter | W01 resend proxy | W02 public boundary |
| Verification resend | W02 Better Auth callback + W02 budget + W02 Resend adapter | W01 resend proxy | W02 public boundary |
| Password reset send | W02 Better Auth callback + W02 Resend adapter | W01 password-reset proxy | W02 public boundary |
| Registration reminder | W02 scheduled lifecycle dispatcher + W02 adapter | W02 Cron/internal | W02 (already correct) |
| Resend delivery/suppression webhook | W02 signature verifier/telemetry | W01 raw webhook proxy | W02 public webhook endpoint |
| Verification completion | W02 Better Auth token consumption | W01 bounded token adapter | W02 public boundary |
| Email change | No active source path/config found | None found | Not applicable until separately enabled |

## 6. E0 disposition and next stage

E0 is VERIFIED for the repository-source inventory. No application source, runtime setting, secret, binding, database, DNS, provider dashboard or deployment was changed.

E1 must first reconcile the existing W02 email adapter/callback/budget/webhook implementation and the W02 direct SSO handlers already present in PR #2830. Reuse those changes; do not duplicate public routes or W01 deletions. E1 must close only proven gaps around durable delivery/recovery/idempotency and operational alerting. Do not implement email-change capability without an approved product requirement.

E2 must verify PR #2830's source-level App/H5 retargeting and W01 retirement, then record the separately gated production route/provider-dashboard cutover prerequisites. Those production mutations are not authorized by this contract.


## 7. Existing implementation PR reconciliation — PR #2830

The E0 requirement to inspect open PRs found an existing implementation that substantially overlaps E2/E3:

- Open PR: [#2830 — move public identity lifecycle to W02 and retire W01 proxies](https://github.com/wanghuinet/luckread/pull/2830).
- Matching implementation branch: `feat/w02-public-registration-ingress`, audited head `6e84b6df376b3fd48dcdb89b25f806303bc9f561`; it is based on the same main baseline `8be1dd0b555a054438b57aae49a443f6e49c918c`.
- Branch source adds W02 direct SSO handlers for registration, verification send/completion, password recovery, password change, login, session and MFA; it changes App/H5 callers to `https://sso.luckread.com`.
- Branch source removes W01 verification-send, password-reset, verification-completion, Resend-webhook proxy, generic Better Auth proxy and other W01 auth route files. This is the implementation to review/reuse; do not create duplicate route implementations or another W01 retirement PR.
- The branch's `contracts/transport/public-worker-terminal-routing.v1.json` v1.2.2 assigns identity/email public ingress and terminal ownership to W02 on `sso.luckread.com`.
- **Source/runtime boundary:** the branch leaves `workers/W01-payload/wrangler.neon.jsonc` with `sso.luckread.com` in W01's routes and `workers/W02-identity/wrangler.neon.jsonc` without a public route. PR #2830 states Cloudflare custom-domain/Worker route, bindings, secrets, deployment and traffic changes are excluded. Therefore the source architecture is implemented in the PR branch but the public SSO hostname has not been switched by that PR.
- The branch's workflow run set for the audited head includes successful W02 Better Auth Boundary CI, W01 Better Auth Boundary Verification, API Contract CI, App API live HTTP smoke evidence and other checks, but `W01 Homepage E2E` run `51724583664` concluded `failure`. Do not treat PR #2830 as merge-ready until the exact current head's required checks are reconciled and green.
- The Resend webhook handler is already W02-owned and signature-verifies events. The PR removes W01's webhook proxy source, but the external Resend dashboard target and later public route activation remain separate runtime checks.

E0 disposition is unchanged: repository-source inventory is VERIFIED. E1/E2/E3 must reconcile with PR #2830 first and reuse its code; do not duplicate its public W02 handlers or W01 route deletions. The remaining route reassignment and provider-dashboard changes are separately gated production operations.


## 8. E1 — W02 email capability reconciliation (implementation in progress)

- Stage: E1 — W02 email capability completion
- Status: FIXED (implementation change committed; verification and operational alert gate remain open)
- Governing implementation PR: [#2830](https://github.com/wanghuinet/luckread/pull/2830)
- Implementation branch: `feat/w02-public-registration-ingress`
- E1 implementation commit (latest change): `cb6c02fd95b6f4f0b959e91c7cd34629b2b7aa9e`
- Changed paths:
  - `workers/W02-identity/src/auth/resend-email.ts`
  - `workers/W02-identity/src/auth/resend-email.test.ts`
  - `workers/W02-identity/src/auth/better-auth.ts`

### Reuse decisions

| Capability | Decision | Evidence / disposition |
|---|---|---|
| Signup verification email | USE_NATIVE + ADAPT_IN_W02 | Better Auth `emailVerification.sendVerificationEmail` callback calls the single W02 Resend adapter. |
| Verification resend | USE_NATIVE + ADAPT_IN_W02 | W02 public verification-send adapter and pre-provider resend budget in PR #2830; no W01 sender required. |
| Password reset email | USE_NATIVE + ADAPT_IN_W02 | Better Auth `emailAndPassword.sendResetPassword` callback calls the same W02 Resend adapter. |
| Email change verification | NOT_APPLICABLE | No active product route/callback was found; do not invent an unused flow. |
| Registration reminders | KEEP_EXISTING_W02 | Existing W02 scheduled dispatcher has durable action claims, bounded retries, recipient budget and stable provider idempotency keys. |
| Provider delivery/suppression events | ADAPT_IN_W02 | Svix signature, timestamp, payload bounds and privacy-safe telemetry are implemented. Handler acknowledges verified events but does not persist a durable message ledger or configure alert destinations. |

### E1 code change

- Added `deriveAuthEmailIdempotencyKey` to the shared W02 Resend adapter. It derives a deterministic SHA-256 fingerprint from the lifecycle purpose, normalized recipient and exact token-bearing lifecycle URL; the raw recipient and token-bearing URL are not sent as the provider key or logged.
- Better Auth verification and password-reset callbacks now pass this deterministic key to the existing Resend adapter. Replays of the same callback/token use the same provider key; a newly issued lifecycle token produces a different key.
- Added a focused test for determinism, purpose separation and absence of raw recipient/token material.
- Existing scheduled reminder delivery/retry code is reused; no second queue, database, microservice, provider SDK or Better Auth fork was introduced.

### Verification and remaining E1 gates

- Exact latest implementation commit: `cb6c02fd95b6f4f0b959e91c7cd34629b2b7aa9e`.
- PR #2830 Actions were observed queued for this exact head at evidence capture; no green result is claimed. The W02 Better Auth Boundary CI run is `51750135858`; the full PR check set is still pending.
- No local test command was executed in this connector-only pass. The new focused test is committed for CI execution.
- The current webhook handler emits privacy-safe event telemetry only. Repository search did not establish an actionable notification destination, alert rule, durable provider-event ledger, or tested operator recovery notification. Provider dashboard configuration is external and was not inspected or changed.
- Therefore E1 is `FIXED`, not `VERIFIED`. Required remaining acceptance: exact-head W02/package and required PR CI green; demonstrate bounded retry/recovery behavior for callback failures; establish and exercise actionable provider failure/bounce/complaint alerting using the approved operational channel; record provider webhook configuration evidence without exposing secret values.
- No production route, secret, provider dashboard, DNS, binding, database, deployment or traffic mutation was performed.
- Next stage remains E1 verification; do not advance to E2 until E1 is VERIFIED.


### E1 follow-up — exact-head CI defect correction

- The first E1 test commit exposed a malformed regular-expression literal in the new idempotency-key assertion. The failure was confirmed from the W02 Boundary CI and W02 TypeScript-check logs; it was a test-source syntax defect, not a runtime sender failure.
- Corrected the assertion to test the stable prefix and the 64-character hexadecimal digest separately.
- Correction commit: `d6f943734d091a59ae25ebc5432bbd508a2497ba`.
- On this corrected head, a fresh PR workflow set was created. At evidence capture, W02 Better Auth Package Validation and W02 Better Auth Boundary CI were queued; the full repository CI set was not yet complete. No green result is claimed.
- The earlier W01 Homepage E2E failure was a missing `luckread-social-post-card` in a public-profile responsive test. It is outside the W02 email implementation scope, but remains a PR-level failure to resolve or explicitly disposition before PR #2830 can be merged under its stated all-required-checks-green rule.
- Provider webhook behavior remains intentionally telemetry-only: signed event intake is acknowledged and safe event metadata is logged; it is not a durable delivery ledger or an actionable alert. E1 cannot be VERIFIED until an operational alert destination and recovery drill are evidenced. No notification integration, external provider console, secret, or production resource was changed in this follow-up.
