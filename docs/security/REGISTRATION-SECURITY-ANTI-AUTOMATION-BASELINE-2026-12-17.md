> **历史基线 / 已被当前注册架构取代（2026-12-24 校正）**  
> 本文描述的 W01 registration envelope/persistence、W01 Payload profile projection、W01 → W02 `/prepare` RPC 以及旧版 Better Auth/Worker 版本均属于 2026-12-17 历史状态，不代表当前实现。当前以 W02 Better Auth 为唯一身份权威、W02 注册执行器为唯一注册流程 authority；W01 仅做受限入口转发并关联 author ID。当前安全控制、调用路径、运行版本及验收状态以 `AUTH-REGISTRATION-DIRECT-TO-W02-CONTRACT.md` 和 `REGISTRATION-TWO-PHASE-EXECUTION.md` 为准。本文保留为历史安全基线，不应作为当前实现或发布阻塞项的依据。

---

# Luckread Registration Security & Anti-Automation Hardening — Stage 0 Baseline

Date: 2026-12-17  
Repository: `wanghuinet/luckread`  
Baseline branch: `main`  
Inspected commit: `9bcd6b16874437f96d7996632b5420a5cfa42962`  
Status: `IN_PROGRESS` — read-only baseline; no production data, Worker configuration, WAF rules, secrets, or application code changed.

## 1. Executive result

The current registration architecture already has meaningful correctness controls:

- W02 / Better Auth is the authoritative identity, credential, account-state, and session owner.
- W01 Payload `users` is a profile projection keyed by the W02 identity ID.
- W01 uses an existing Neon registration envelope with a 24-hour idempotency window, payload hash, replay response, and reservation state.
- W01 makes one W02 Service Binding call to `POST /internal/auth/registration/prepare` per registration request.
- W02 only resumes an existing pending/unverified identity after matching email and username plus Better Auth password proof.
- W01 compensates only its own profile projection and registration reservation; it does not delete a W02 pending identity during ordinary W01 projection failure.
- Existing CI includes Security Hardening Gate and Logical Data Authority Gate.

The system is **not yet compliant with the full anti-automation contract**. The current implementation is principally IP-rate-limited; this audit found no source evidence for server-side Turnstile Siteverify, adaptive registration risk scoring, ASN/edge correlation, or distributed registration-abuse correlation. The live zone inspection also found no zone custom-firewall or rate-limit entrypoint ruleset and reports the zone WAF setting as off.

No conclusion of “secure against bots” or “production-ready registration protection” is justified at this stage.

## 2. Authoritative architecture and current flow

```text
APP / H5 / Web
    |
    | POST /auth/register + Idempotency-Key
    v
W01 Payload (public ingress / registration orchestration)
    |
    | 1. AUTH_REGISTER_LIMITER + AUTH_ORIGIN_GLOBAL_LIMITER
    | 2. request validation and canonical payload fingerprint
    | 3. Neon AUTH-001 reservation / replay / conflict handling
    |
    | exactly one W01 -> W02 Service Binding call
    v
W02 Identity (sole identity authority)
    |
    | Better Auth sign-up OR pending identity password proof
    | Neon identity confirmation and guarded rollback
    | returns immutable userId + accountState + resumed flag only
    v
W01 Payload
    |
    | guarded Payload profile projection
    | Neon consent + AUTH-001 completion transaction
    | safe compensation of W01-owned projection/reservation only
    v
201 { userId, accountState: PENDING_VERIFICATION }
```

Authority boundaries confirmed from the current `contracts/persistence/AUTH-001-registration-envelope-contract.v1.json`, W01 registration route, W01 Neon persistence adapter, W02 registration preparation service, and current W01/W02 deployment bindings:

- W02 Neon Better Auth Identity/Credential is authoritative.
- W01 Payload User is a profile projection.
- W01's registration envelope is the AUTH-001 replay/idempotency record; it is not a second identity store.
- W01 makes at most one W02 registration-preparation RPC.
- W02 owns its internal Better Auth sign-up/sign-in operations.
- A pending identity recovery must not change credentials, create a session, bypass verification, or delete/recreate the identity.

Historical September change-control notes describe earlier writer-boundary proposals. For current implementation, use the later admitted AUTH-001 envelope JSON and the current eventual-consistency/single-W02-RPC reconciliation, not superseded historical assumptions.

## 3. Baseline evidence

### GitHub

- Latest main commit: `9bcd6b16874437f96d7996632b5420a5cfa42962`.
- Only open PR at inspection: #2611, W05 Neon cutover evidence documentation; unrelated to registration security.
- PR #2619 merged at the inspected main commit; it consolidated the Payload auth strategy onto the existing W02 principal client and added five boundary tests.
- Latest Security Hardening Gate: run #49940755032, conclusion `success`.
- Latest Logical Data Authority Gate: run #49940755030, conclusion `success`.
- W01 Payload deploy workflow: run #49941112342, conclusion `success`.
- These CI/deploy outcomes do not establish Turnstile, WAF, bot detection, or real-user registration acceptance.

### Current package versions

- Better Auth: `1.7.8` in `workers/W02-identity/package.json`.
- `@better-auth/utils`: `0.5.0`.
- Payload: `3.90.2` in W01.
- No Better Auth or Payload core modification is proposed.

### Registration rate limit

The current W01 registration route calls `enforceAuthRateLimit(request, 'AUTH_REGISTER_LIMITER', ['ip:' + clientIp])` before parsing the request body.

Current deployed W01 bindings were confirmed through the Cloudflare Worker configuration view. Repository `wrangler.neon.jsonc` declares:

- `AUTH_REGISTER_LIMITER`: 10 requests / 60 seconds per key.
- `AUTH_ORIGIN_GLOBAL_LIMITER`: 3,000 requests / 60 seconds per origin-wide key.

The limiter helper optionally applies the global bucket when the binding exists and requires the endpoint limiter. The deployed W01 Worker currently has both bindings. The registration call site supplies only the `cf-connecting-ip` key; it does not currently pass email, device, session, ASN, or behavioral correlation signals.

### Live Cloudflare zone snapshot

Read-only Cloudflare API inspection for `luckread.com` at 2026-12-17:

- Zone status: active.
- Plan: Free Website.
- `security_level`: `medium`.
- `browser_check`: `on`.
- `waf`: `off`.
- Zone rulesets include Cloudflare managed normalization, managed response firewall, and Cloudflare Managed Free Ruleset.
- No `http_request_firewall_custom` entrypoint ruleset was found.
- No `http_ratelimit` entrypoint ruleset was found.
- The legacy zone `/firewall/rate_limits` API returned HTTP 410 and directs users to the Rulesets API; it must not be used for new implementation.
- Bot Management setting lookup is not available as a zone setting in this account/plan response. Do not infer an Enterprise bot score capability.

This is a snapshot of effective configuration discovery, not traffic telemetry. The managed ruleset's presence does not override the explicit `waf=off` setting; the effective managed-rule behavior must be confirmed before enabling or changing anything.

### Live Worker deployment snapshot

- W01 `luckread-w01-payload`: deployed version 100%; Worker logs and traces reported disabled by the deployment inspection.
- W02 `luckread-w02`: deployed version 100%; Worker logs enabled, traces disabled.
- W01 -> W02 Service Binding is present in production.
- W01 and W02 live Hyperdrive binding resolves to the existing D1-01 Neon Hyperdrive ID `f30f4ca1127042208ae7108722c1f531`.
- W02's production `wrangler.neon.jsonc` matches that live Hyperdrive ID. Its generic `wrangler.jsonc` contains a different legacy ID `0c53a1bb9bc0484bac146e8ae2d3158b`; this config divergence must be reconciled with deployment workflow selection and CI, without changing the live binding blindly.

### Neon production database snapshot (read-only)

The connected Neon project `tiny-leaf-24641486`, default branch `production`, database `luckread` was inspected through read-only schema/catalog queries. No row-level identity data was returned and no writes were executed.

Observed registration-related schema:

- `auth_registration_envelopes`: `id` primary key, `active_key` unique index, lookup indexes for idempotency key/scope/endpoint/state/expiry, and a payload-hash index.
- `auth_identities`: unique normalized email, username, and user ID indexes.
- `auth_credentials`: unique credential-kind/normalized-value and value-hash indexes; FK to `auth_identities`.
- Better Auth `user`, `account`, `session`, and `verification` tables are present.
- W01 Payload `users` has unique `identity_id`, `username`, and `email` indexes.
- `consents` has primary key and lookup indexes for actor, owner, resource, purpose, state, policy version and retention.

Aggregate row counts at inspection (no email, username, user ID, password, token or other row values retrieved):

| Table | Rows | Additional aggregate |
|---|---:|---|
| Better Auth `user` | 1 | 1 pending-verification, 0 email-verified |
| Better Auth `account` | 1 | 1 credential/password row |
| Better Auth `session` | 0 | — |
| Better Auth `verification` | 0 | — |
| W01 Payload `users` | 0 | 0 rows with legacy hash/salt or reset token |
| `auth_registration_envelopes` | 0 | — |
| `auth_identities` | 0 | — |
| `auth_credentials` | 0 | — |
| `consents` | 0 | — |
| `role_assignments` | 1 | — |

The single W02 Better Auth pending/unverified user has no W01 Payload profile, no registration envelope and no session. W02's current registration recovery store looks up Better Auth's `user` table and only resumes after matching email/username plus Better Auth password proof. This shape is compatible with the admitted recovery path, but the observed row's provenance and whether it is an intentional bootstrap/test identity have not yet been established. **Do not delete, reset, verify, or otherwise mutate this record during the audit.** Add a controlled synthetic-account recovery test and separately reconcile the record's provenance through authorized operational evidence.

The W01 Payload `users` schema still contains legacy Payload auth columns such as `hash`, `salt`, and reset-token fields, but the table currently has zero rows and aggregate checks found zero populated legacy password/reset-token fields. The schema residue is not proof that plaintext or password hashes are currently being written; continue enforcing the existing no-Payload-credential contract and verify on each registration test.

### Email verification and resend baseline

- W02 Better Auth explicitly sets `requireEmailVerification: true`, disables automatic sign-in, and sets verification token expiry to one hour.
- Automatic send-on-sign-up and send-on-sign-in are disabled. W01 commits the profile and registration envelope before calling the public verification resend flow.
- W01 `/api/v1/auth/verification/send` applies the same `AUTH_REGISTER_LIMITER` IP bucket (10/minute) before parsing the email, strips the browser cookie, proxies through W02, and normalizes expected no-op responses to HTTP 202 to reduce account enumeration.
- The visible W01 resend route and W02 Resend adapter do not implement a separate per-normalized-email cooldown, source/email correlation quota, or explicit provider budget ledger. Better Auth's installed-version built-in throttling still requires verification against 1.7.8 behavior and must not be assumed absent.
- W02 sends through Resend synchronously with a 10-second timeout, safe provider diagnostics, and no explicit durable retry/backoff or budget enforcement in the inspected adapter. A failed send does not itself delete the W02 identity, but durable delivery recovery and spending controls remain unproven.

## 4. Findings register

| ID | Severity | Status | Finding | Required treatment |
|---|---|---|---|---|
| REGSEC-001 | P1 | OPEN | No server-side Turnstile Siteverify implementation was found in current source search. | Add server validation, action/hostname binding, expiry/replay controls, explicit outage policy, and tests. |
| REGSEC-002 | P1 | OPEN | Live zone reports `waf=off`; no custom firewall or HTTP rate-limit entrypoint ruleset was found. | Design endpoint-specific WAF/rate rules, observe first, canary, rollback; never switch on broad rules without impact analysis. |
| REGSEC-003 | P1 | OPEN | Registration application limiter is keyed only by source IP plus an origin-wide bucket. | Add layered risk signals and account/email/device/session/request correlation where privacy-safe; retain IP as one signal only. |
| REGSEC-004 | P1 | OPEN | No evidence found for adaptive LOW/MEDIUM/HIGH/CRITICAL registration risk decision, reason codes, policy version, or challenge escalation. | Introduce an explainable risk-decision interface and deterministic tests. |
| REGSEC-005 | P2 | OPEN | W01 production Worker logs are disabled while W02 logs are enabled; no complete registration-abuse event/metrics evidence was found. | Define privacy-safe security events, metrics, retention and alerting; do not log passwords, cookies, tokens, raw secrets or unnecessary identifiers. |
| REGSEC-006 | P2 | OPEN | Existing 10/min per-IP registration threshold may affect shared NAT, campus, VPN, public Wi-Fi and accessibility users; no false-positive measurement was found. | Measure legitimate cohort impact and introduce recovery/challenge paths before tightening thresholds. |
| REGSEC-007 | P2 | OPEN | W02 generic and production Wrangler configs have different Hyperdrive IDs. | Establish the exact deployment config and add drift checks; preserve the verified live production binding. |
| REGSEC-008 | P2 | OPEN | Current AUTH-001 schema contract is marked `CONTRACTED_PARTIAL`; operational evidence and full anti-abuse acceptance must be distinguished from contract existence. | Reconcile contract status only with exact-SHA schema/runtime/test evidence; do not relabel by assumption. |
| REGSEC-009 | P2 | OPEN | Registration fingerprint is an unkeyed SHA-256 over normalized registration JSON including the password; stored payload hash may permit offline candidate checking if the envelope table is exposed. | Security review the existing AUTH-001 fingerprint requirement and evaluate a compatible keyed fingerprint design; do not change canonical semantics without contract revision. |
| REGSEC-010 | P1 | VERIFYING | Neon production contains one pending/unverified W02 Better Auth user with one credential account and one role assignment, but no W01 profile, AUTH-001 envelope, session or verification row. Its provenance is not yet established. | Preserve the record. Verify whether it is an intentional bootstrap/test identity; test credential-proven recovery with synthetic accounts and reconcile the real row only through an authorized non-destructive procedure. |
| REGSEC-011 | P2 | OPEN | The public verification resend route is protected by the shared per-IP registration limiter but has no explicit per-email cooldown/quota in the inspected W01/W02 adapter path. | Verify Better Auth 1.7.8 built-in limits, then add email-hash and source correlation quotas without exposing whether an address exists. |
| REGSEC-012 | P2 | OPEN | Resend delivery is synchronous with a 10-second timeout; the inspected adapter has no durable retry/backoff or explicit provider budget ledger. | Reuse existing persistence/queue primitives only if required; add bounded retry, deduplication and budget enforcement without adding a duplicate queue/store. |

No production data or configuration was modified while recording these findings.

## 5. Existing correctness controls and remaining verification

### Existing controls observed in source

- W01 requires `Idempotency-Key`, normalizes request fields, computes a canonical payload hash and response digest, reserves before W02 preparation, replays completed requests, rejects key/payload mismatch, and handles in-progress requests.
- Neon reservation uses a transaction and unique active-key constraint.
- W01 performs one W02 preparation call with a bounded timeout.
- W02 checks the authoritative identity store before Better Auth sign-up.
- Existing pending identity recovery requires email/username match, pending state, unverified email and Better Auth password proof.
- W02 returns only identity metadata; it does not return password, credential hash, verification token or session.
- W01 checks for an existing profile projection before creating another profile.
- W01 completes consent and registration envelope in a Neon transaction.
- W01 failure compensation is scoped to W01-owned state.

### Evidence still required

- Re-run exact-current-SHA PostgreSQL 18 registration runtime rehearsal and concurrency/failure matrix.
- Verify same-email different-idempotency-key races against Neon unique constraints under concurrent requests.
- Verify W01 timeout after W02 commit, W01 profile-write failure, W01 completion transaction failure, and recovery on retry.
- Inspect complete registration route tests and W02 registration preparation/rollback tests, including their CI job links and artifact provenance.
- Confirm the production Better Auth email verification configuration and mail-send limits.
- Confirm whether W01 log disabling is intentional and provide a secure observability path.
- Verify WAF/rate-limit effective rules and plan capabilities before proposing changes.
- Measure legitimate shared-IP registration impact.

## 6. Open-source reuse assessment

| Project / control | Current assessment | Decision |
|---|---|---|
| Better Auth 1.7.8 | Already used as the W02 identity runtime; use the exact installed-version API and tests. | DIRECT_REUSE |
| Cloudflare Turnstile | Not found in current registration source; official Siteverify integration remains to be implemented. | ADAPTED_REUSE |
| Cloudflare WAF / Rulesets | Existing Cloudflare zone and Worker rate-limit bindings are present; custom registration rules are not evidenced. | ADAPTED_REUSE |
| Hono Idempotency | AUTH-001 already owns the registration envelope and Neon reservation semantics. Avoid a second store or generic idempotency system. | PATTERN_ONLY |
| Payload Better Auth integration projects | LuckRead already has a custom W01 projection adapter and W02 principal boundary; do not replace it with another identity authority. | PATTERN_ONLY |
| PostgreSQL Transactional Outbox | Existing W02 publication journals/queues and scheduled recovery exist; registration-specific outbox is not justified without a proven gap. | PATTERN_ONLY |
| OWASP ASVS / API Security / Automated Threats | Use as control and test mapping sources; convert applicable controls into executable tests. | PATTERN_ONLY |

The reuse decisions above are preliminary architecture decisions. Before copying any external source code, record exact version/commit, license, file/algorithm, compatibility, modifications and security review. No third-party source code was copied in this baseline.

## 7. Stage plan and admission gates

1. **Stage 0 — Baseline audit:** `IN_PROGRESS`. Complete contract/PR/test/evidence reconciliation and publish the final defect register.
2. **Stage 1 — Registration correctness:** preserve AUTH-001 and current W01/W02 authority; close race, recovery, fingerprint and compensation gaps with executable tests.
3. **Stage 2 — Edge anti-automation:** establish WAF/ruleset capability, endpoint-specific rules, observation mode, canary and rollback.
4. **Stage 3 — Adaptive risk + Turnstile:** server-side Siteverify, action binding, replay protection, risk tiers and fail-closed outage behavior.
5. **Stage 4 — Email and account abuse:** email/IP/source quotas, mail budget, backoff, enumeration protection and new-account limits.
6. **Stage 5 — Attack/failure simulation:** synthetic accounts in isolated test environments only.
7. **Stage 6 — Independent security closeout:** second-pass review, production evidence, unresolved-risk decision and final ACCEPTED / ACCEPTED_WITH_RISKS / REJECTED outcome.

## 8. Safety constraints

- No production data deletion, reset, or destructive migration.
- No new identity authority, generic idempotency platform, Worker, D1, KV or Redis store without a proven gap and contract admission.
- No direct W01 writes to W02 identity/credential/session tables.
- No Payload CMS core or Better Auth core modifications.
- No blanket CAPTCHA requirement for all users.
- No permanent ban based only on IP, ASN, VPN, device or geography.
- No production attack simulation.
- No claim of completion based only on green CI or successful deployment.

## 9. Source references

- Current AUTH-001 envelope: `contracts/persistence/AUTH-001-registration-envelope-contract.v1.json`
- W01 registration route: `workers/W01-payload/src/app/auth/register/route.ts`
- W01 registration persistence: `workers/W01-payload/src/auth/registration-persistence.ts`
- W01 W02 client: `workers/W01-payload/src/auth/w02-session-client.ts`
- W01 rate limiting: `workers/W01-payload/src/auth/traffic-limit.ts`
- W02 registration preparation: `workers/W02-identity/src/auth/registration-prepare.ts`
- W02 route tests: `workers/W02-identity/src/auth/registration-prepare-route.test.ts`
- W02 service tests: `workers/W02-identity/src/auth/registration-prepare.test.ts`
- W01 AUTH-001 integration tests: `workers/W01-payload/tests/int/auth-registration-idempotency.int.spec.ts`
- Neon production branch schema inspected read-only: project `tiny-leaf-24641486`, branch `production`, database `luckread`.
- W01 production Wrangler config: `workers/W01-payload/wrangler.neon.jsonc`
- W02 production Wrangler config: `workers/W02-identity/wrangler.neon.jsonc`
- Open-source provenance ledger: `docs/OPEN-SOURCE-CODE-PROVENANCE-AND-REUSE-LEDGER-v1.0.md`
