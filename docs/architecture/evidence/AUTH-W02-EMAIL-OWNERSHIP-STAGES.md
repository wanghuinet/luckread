# AUTH-W02-EMAIL-OWNERSHIP stage evidence

- Contract: [AUTH-W02-EMAIL-OWNERSHIP](../AUTH-W02-EMAIL-OWNERSHIP-AND-W01-RETIREMENT-CONTRACT.md)
- Contract version: 1.1.0
- Evidence updated: 2026-12-25
- Latest documentation reconciliation base: `ea4f8c1c07a944f41833246ae8533a3dc4ad1e39` (PR #2835).
- Product baseline: LuckRead has never launched; no legacy production account/business data migration is required.
- Current main baseline: `ea4f8c1c07a944f41833246ae8533a3dc4ad1e39` (PR #2835 merge commit).
- This record distinguishes merged source evidence from production runtime evidence.

## Stage summary

| Stage | Status | Evidence / remaining gate |
|---|---|---|
| E0 — repository inventory | VERIFIED (source inventory only) | This record's inventory below; no claim about external provider dashboard or deployed clients |
| E1 — W02 email capability | FIXED, not VERIFIED | W02 callback/adapter/idempotency code is merged and CI-tested; actionable provider alert destination and recovery drill remain unevidenced |
| E2 — caller and route ownership | VERIFIED for source implementation only | PR #2830 merged; App/H5 callers use W02 SSO source boundary. Cloudflare public route and Resend dashboard cutover remain separate runtime work |
| E3 — W01 email retirement | VERIFIED for account-email source retirement | PR #2830 removed W01 account-email proxies; documented non-email exceptions remain |
| E4 — end-to-end / operational | OPEN | Requires non-production provider integration, actual receipt and failure/recovery evidence; production evidence is separate |
| E5 — documentation closure | IN_PROGRESS | PR #2835 merged the superseded-proposal disposition, historical W01 ingress classification and W01 source regression guard. This follow-up reconciles stale operational/error-catalog statements and records existing W02 provider/webhook failure-matrix coverage. Full E5 cannot close until E0–E4 are verified and all architecture references are consistent |

## 1. E0 — repository source inventory

E0 is VERIFIED for source inventory only. The original inventory baseline was `8be1dd0b555a054438b57aae49a443f6e49c918c`; later implementation evidence is reconciled against merged main `72879de2fb134adddbce6ffcf2397ec0d49be800`.

- W02 package pins Better Auth `1.7.30` in the implementation baseline.
- W02 Better Auth config uses native `emailVerification.sendVerificationEmail` and `emailAndPassword.sendResetPassword` callbacks.
- W02 owns the Resend adapter, verification-send budget, scheduled registration reminders and signed Resend webhook handler.
- The Resend webhook handler verifies Svix signatures, bounds payloads and emits privacy-safe telemetry. It is not evidence of a durable per-message delivery ledger or an actionable alert destination.
- App/H5 identity callers were moved to the W02 SSO origin in PR #2830.
- W01 account-email send/reset/verification/webhook proxy source was removed in PR #2830.
- External Resend dashboard destination, production Cloudflare route ownership, deployed clients and live provider credentials are not established by repository source. Do not infer them.

## 2. E1 — W02 capability implementation

**Status: FIXED, not VERIFIED.**

Merged implementation:
- PR [#2830](https://github.com/wanghuinet/luckread/pull/2830), merge commit `72879de2fb134adddbce6ffcf2397ec0d49be800`.
- W02 uses one Resend adapter for Better Auth verification and password-reset callbacks.
- `deriveAuthEmailIdempotencyKey` derives a deterministic SHA-256 fingerprint from lifecycle purpose, normalized recipient and lifecycle URL. Raw recipient/token-bearing URL is not used as the provider idempotency key or logged.
- Focused tests cover determinism, purpose separation and absence of raw recipient/token material.
- Existing W02 scheduled reminder dispatcher and bounded retry/budget behavior are reused; no second queue/database/provider SDK was added.
- Better Auth native callbacks are used; no Better Auth Core fork or modification.

Verification:
- PR #2830 final head `f8796cf895b3aae831898f1896c8b551daec7cdc`.
- All 30 final check runs completed: 23 success, 7 conditionally skipped, 0 failures.
- Relevant passing checks included W02 public identity/email route tests, Better Auth boundary, W02 package validation, W02 email-link tests, safe exception tests and CI workflow validation.
- Merge commit on main: `72879de2fb134adddbce6ffcf2397ec0d49be800`.

Remaining E1 verification gate:
- Repository evidence does not establish an actionable provider bounce/complaint/failure alert destination or a tested operator recovery drill.
- Read-only Cloudflare account inspection on 2026-12-25 found only default image-resizing and billing-budget notification policies, no account notification webhook destination, and no Workers Observability issue automation. No W02-specific actionable alert policy was present in the inspected account state.
- Resend dashboard settings and the active Resend webhook URL were not inspected or changed.
- Added `docs/operations/W02-ACCOUNT-EMAIL-DELIVERY-RUNBOOK.md` with safe event taxonomy, PAGE/TICKET/INFO triage, recovery rules and explicit alerting acceptance gates. The runbook is not evidence that alert delivery is configured.
- Therefore do not mark E1 VERIFIED until an approved alert channel and recovery drill are evidenced. Do not add a new alert service or durable ledger without first proving a requirement/gap and selecting the smallest approved implementation.

## 3. E2 — caller and route ownership

**Status: VERIFIED for source implementation only; production routing remains separate.**

PR #2830 moved App/H5 public identity callers to `https://sso.luckread.com` and added direct W02 identity handlers for registration, login, verification send/completion, password recovery/change, sessions and MFA. Credentialed CORS behavior and direct route tests are included.

The merge did not perform production routing:
- Checked-in W01 Wrangler configuration still contains the `sso.luckread.com` custom-domain route.
- W02 Wrangler configuration does not yet declare the public custom-domain route.
- No Cloudflare route transfer, DNS change, Worker deployment, binding/secret mutation or traffic cutover was performed.
- The active Resend webhook URL in the external dashboard remains unknown and was not changed.

The next runtime cutover must be a separately controlled stage with preflight, deployment ordering, route ownership verification, webhook target verification and post-cutover smoke tests. Do not conflate source-level caller migration with live route ownership.

## 4. E3 — W01 account-email source retirement

**Status: VERIFIED for account-email source retirement in PR #2830.**

PR #2830 removed W01's public Better Auth/email proxy paths, including verification-send, password-reset, verification-completion adapter, Resend webhook proxy, generic Better Auth proxy and self-profile proxy paths. W01 auth-only rate-limit/config bindings and W01 registration-ingress config were removed. The deployment readiness guard now checks W02-owned registration controls.

Explicit remaining non-email exceptions:
- W01 username-change coordination remains for W03 username redirect eligibility and W01 public-profile cache invalidation. W02 remains the final username state/mutation authority. This is not an email path.
- W01 retains its internal W02 service binding for content-principal resolution. This is not an email path.
- Do not describe W01 as having no identity-adjacent code whatsoever; describe it as retired from account-email delivery/proxy ownership, with the two non-email exceptions above.

No production secret deletion or binding mutation was performed.

## 5. E4 — end-to-end / operational evidence

**Status: OPEN.**

Not yet evidenced in this record:
- a configured W02-specific alert destination with named human owner and successful test notification;
- a non-production provider integration run proving a single registration creates exactly one delivered verification message;
- actual inbox receipt confirmed by the user;
- verification token single-use/expiry behavior against the deployed non-production route;
- concurrent resend budget behavior in a live provider integration;
- provider rejection/timeout/rate-limit/outage recovery drill;
- actionable bounce/complaint/failure alert delivery and operator acknowledgement.

Automated CI is not proof of provider delivery or inbox receipt. A provider API acceptance event is not proof of inbox delivery. Production route/provider dashboard state is a separate evidence class.

## 6. E5 — documentation and guard closure

**Status: IN_PROGRESS.**

The registration contract's §16.23 is the controlling final W02 identity/email ownership decision and explicitly supersedes earlier W01 public identity/email ingress and compatibility clauses. The App API transport maps `identityAuthority: true` requests to the fixed `https://sso.luckread.com/v1` origin. The W02 Worker implements the versioned registration, verification, resend and password-reset routes. Earlier historical clauses remain in the long registration contract but are subordinate to §16.23; future cleanup should consolidate them without weakening the controlling decision.

This stage adds `docs/operations/W02-ACCOUNT-EMAIL-DELIVERY-RUNBOOK.md`, documenting safe operational events, triage, recovery, and the missing alerting evidence. PR #2835 additionally marks the original W02 terminal-authority proposal as superseded, classifies old W01 ingress codes as historical-only, and adds a W01 runtime-source regression guard in the existing boundary integration suite.

Repository-wide targeted reference reconciliation found and corrected two stale statements in the W02 error catalog: a 2026-12-24 section still described W01 as the current public registration/resend proxy, and a verification-token note still referred to W01 forwarding. Both are historical-only after PR #2830. The current source path is App/H5 → W02.

Existing W02 source tests already cover provider acceptance, safe logs, idempotency, malformed idempotency keys, provider rejection (including 429/500/503), non-JSON failures, timeout, network failure, missing credentials, signed delivery/suppression webhooks, signature rejection, payload bounds, and telemetry-only webhook redelivery. These are deterministic mocked tests; they are not live Resend, mailbox, alert-channel or operator-recovery evidence.

Remaining:
- reconcile any additional active ownership diagrams, environment inventories and runbooks with W02-only email ownership; historical incident records may retain old topology only when clearly labeled;
- configure and test a W02-specific actionable alert destination with an accountable owner in a separately controlled account-configuration stage;
- complete non-production Resend delivery, inbox receipt, failure/recovery and alert acknowledgement evidence for E1/E4;
- close E5 only after E0–E4 are VERIFIED and no contradictory active architecture statement remains.

## 7. Release boundary

No production Worker deployment, Cloudflare route/DNS/binding/secret change, Resend dashboard change, Neon remote DDL/DML, or public-registration opening is evidenced or authorized by the PR #2830 source merge or this documentation PR.

## 8. Non-production environment readiness inspection — 2026-12-25

Read-only Cloudflare and Neon inspection after PR #2837 established the following:

### Cloudflare

- The account's Worker script inventory contains `luckread-w02` but no `luckread-w02-staging` or other LuckRead W02 staging script.
- The active `luckread-w02` deployment is Worker version 80, serving 100% of that script's traffic. Its binding metadata explicitly sets `CLOUDFLARE_ENV=production`; this is production and must not be used for test sends or failure injection.
- Version 80 has presence-only bindings for `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`, `TURNSTILE_SECRET_KEY`, the registration fingerprint key and global registration budget settings. Secret values were not read.
- Version metadata did not expose a `workers/commit_sha` annotation, so this inspection does not prove the exact Git source SHA of the deployed bundle.
- The W02 script has Observability/log persistence enabled, but no W02 alert destination or human acknowledgement evidence was found.
- The six listed Hyperdrive configurations include the production identity connection used by `luckread-w02`; none targets the separate `luckread-registration-staging` project.

### Neon

- A separate Neon project `luckread-registration-staging` exists.
- It contains one default branch named `staging`, one database named `luckread_staging`, and one role named `luckread_staging`.
- A read-only table inventory returned no application tables or views outside system schemas. No row contents were queried.
- No Cloudflare Hyperdrive connection currently targets this staging project.

### Deployment workflow

- The checked-in `.github/workflows/w02-deploy.yml` is a production-only workflow: it requires the production Wrangler config, hard-checks `CLOUDFLARE_ENV=production` and the production Hyperdrive ID, and deploys `luckread-w02`.
- No dedicated W02 staging deployment workflow/configuration was found in the current workflow inventory.

### E4 consequence

A Neon staging database exists, but it is not yet a usable end-to-end W02 staging environment. Before any live provider test, a separately isolated staging Worker and Hyperdrive connection must be provisioned, with dedicated non-production database credentials, Resend API/webhook credentials, Turnstile secret and sender configuration. Do not copy production secrets or route test traffic through production. The Resend dashboard webhook must target the staging W02 endpoint for the rehearsal and be kept distinct from production.

This inspection made no changes to Cloudflare, Neon, DNS, routes, secrets, deployments, provider dashboards or database contents.
