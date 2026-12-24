# LuckRead Registration — Two-Phase Execution

- Repository: `wanghuinet/luckread`
- Governing implementation: `docs/architecture/AUTH-REGISTRATION-DIRECT-TO-W02-CONTRACT.md`
- This document simplifies project tracking to two user-facing phases. It does not waive any security, compatibility, evidence, or authorization requirement in the governing contract.
- This document does not itself authorize production configuration, secret, database, Worker deployment, DNS, or traffic changes; each requires separate explicit authorization.

## Phase 1 — Retire the legacy registration mechanism and complete ownership cutover

**Goal:** W02 / Better Auth is the only identity and registration authority. W01 remains a bounded ingress adapter and content-side immutable author-ID boundary only.

### Already established in current source / production evidence

- W01 registration persistence and its old registration orchestration are removed from the current request path; the current W01 registration route is a bounded proxy to W02 `POST /internal/auth/registration/execute` over the existing `W02_AUTH` Service Binding.
- W02 legacy HTTP routes `/internal/auth/registration/prepare`, `/recover-existing`, `/identity-confirmation`, and `/rollback` were retired by merged PR #2737 (merge commit `d737ea630c43bcae236cd8e5333d11a87fc3fd6d`). The internal identity materializer used by the canonical W02 command is not a legacy public route and remains.
- W01's public registration route does not create identity, persist registration envelopes, or write Payload user records.
- D1-01 order 860 was applied successfully on 2026-12-24 by workflow run [51575743388](https://github.com/wanghuinet/luckread/actions/runs/51575743388); production read-only postflight confirmed the legacy `auth_registration_envelopes` table is absent. The historical order-760 migration record remains immutable.
- The canonical W01 thin-ingress and Turnstile UI changes were merged in PRs #2652 and #2653.

### Final acceptance disposition — 2026-12-24

**Phase 1 is CLOSED for the supported first-party registration surfaces.** The retired W01 writer and old W02 HTTP routes are absent from the active path; W02/Better Auth is the sole authority; current W01/W02 production versions and Service Binding are verified; the user's three manual registration/email test groups passed; and a fail-closed rollback/incident procedure is recorded.

The external third-party and historical installed-client inventory cannot be proven exhaustively from repository source or Worker configuration. The retired W02 routes are no longer wired and W02 has no public custom-domain or workers.dev registration exposure; W01's supported public paths remain bounded adapters to the canonical W02 command. Any later-discovered caller of a retired internal route fails closed and must migrate. This limitation is documented, not misrepresented as a zero-caller proof.

The local PostgreSQL 18 process-restart rehearsal and concurrency tests are reused as existing evidence. Production-equivalent fault injection, request-level monitoring, independent security review and exercised incident drills belong to Phase 2 — V1 security release; they do not reopen the source/ownership cutover.

See `docs/architecture/REGISTRATION-PHASE-1-CUTOVER-CLOSEOUT-2026-12-24.md` for exact caller paths, production deployment IDs/source SHAs, test evidence and rollback procedure.

**Phase 1 completion rule:** the canonical W02 authority is deployed; old W01/W02 registration writers/routes are retired; supported first-party callers use W01's bounded ingress; the legacy envelope table is absent; manual runtime acceptance is passed; and a fail-closed recovery plan forbids restoring a second authority. Phase 1 is CLOSED. Phase 2 remains independently gated.

## Phase 2 — V1 security release

**Goal:** independently establish that the registration system is safe for the intended public launch.

Required release evidence:

- Independent security review with findings dispositioned.
- Server-side Turnstile verification, distributed rate limits, global budgets, email-send budgets, idempotency, replay protection, and account-enumeration protections.
- End-to-end tests for registration, login, verification, resend, activation, account lifecycle, duplicate/concurrent requests, provider failures, retries, and recovery.
- Abuse, fault-injection, privacy/log-redaction, and authorization-boundary tests.
- Full regression of existing App/H5/Web and Worker functionality.
- Monitoring, alerting, support diagnostics, rollback procedure, and final release admission.
- Exact release commit and required CI checks green.

**Phase 2 completion rule:** all release gates are verified on the exact release candidate. Public registration is enabled only after a separate explicit release decision. A deployed `public` setting by itself is not proof of V1 security acceptance.

## Non-negotiable engineering rule

Every change must preserve all currently working project functionality. No phase is complete if a new security control or ownership change breaks registration, login, verification email, account lifecycle, content author identity, or unrelated existing features. Prefer backward-compatible, narrowly scoped changes; inspect callers and dependencies first; test both new and existing flows; keep rollback available. If compatibility cannot be proven, stop before changing production behavior.

## Reporting format

User-facing progress reports contain only:

1. **Phase 1 — Retire legacy registration and complete ownership cutover**
2. **Phase 2 — V1 security release**

The historical REG-S0–REG-S8 labels may remain as internal traceability references, but they are not independent user-facing phases or a reason to restart planning. They must not be used to waive any required acceptance evidence.


## Runtime compatibility finding — do not switch W01 to internal mode blindly

Source review of the current main commit `9077ddd8e654510e2403d72b3b7843c570bf63c2` established:

- `workers/W01-payload/src/auth/registration-ingress-gate.ts` allows ordinary browser requests in `public` mode. In `internal` mode it requires the operator-only `x-luckread-internal-registration-token` header and returns `NOT_FOUND` when it is absent.
- The current App caller in `app/lib/auth-flow-api.ts` sends the normal registration DTO, idempotency key and Turnstile token; it does not send the internal operator token. The W01 resend route likewise expects the browser flow and does not get an operator token from the App.
- Therefore, changing the active browser-facing W01 ingress from `public` to `internal` without a separately designed and authorized client-compatible transition would break registration and verification-email resend. Do not make that change as a cleanup or as a presumed contract correction.
- The deployment preflight `scripts/auth/verify-registration-runtime-deploy-readiness.mjs` explicitly requires W01 production ingress mode `public`; `workers/W01-payload/wrangler.neon.jsonc` also sets it to `public`. Historical records describing `internal` mode are controlled-test or stale policy evidence and must be reconciled without disabling the live browser flow.
- The W01 ingress gate's `public` mode only opens the W01 edge path. It does not bypass W02 validation, Turnstile verification, rate limits, global budgets, idempotency, or email-send budgets.

> **Historical snapshot notice (superseded 2026-12-24):** The blocker and caller notes in this historical section below describe pre-closeout observations. Use the Phase 1 final acceptance disposition above and the dedicated cutover closeout record as current status. Production fault-injection and independent V1 security acceptance remain Phase 2 work.

### Historical pre-closeout runtime observations

- The earlier source/stage record that the UI public Turnstile key was missing is superseded by the user's subsequent manual confirmation that public-key configuration and browser challenge passed. Reconcile the stale historical blocker record; do not continue reporting it as currently blocking.
- The user has also confirmed successful manual W01 → W02 registration/identity creation and real verification-email delivery, link completion, and resend. Retain this as accepted manual runtime evidence. Automated replay/concurrency/fault-recovery evidence, deployed build/version traceability, and independent regression evidence remain separate outstanding gates.
- The App source callers are identifiable: `app/app/register.tsx`, `app/app/verify-email.tsx`, `app/app/login.tsx` via `app/lib/auth-flow-api.ts`. This is not a complete H5/Web/external deployed-client inventory; deployed build versions and external callers remain unknown.

**Safety disposition:** Keep the current production ingress mode unchanged. The three manual test groups above are accepted as user-confirmed PASS; no secret, site key, Worker configuration, deployment, traffic, or database change is authorized by this source reconciliation. Continue with the remaining automated compatibility, external-caller inventory, regression, and rollback evidence.


## Caller inventory — repository evidence

The default-branch source at `9077ddd8e654510e2403d72b3b7843c570bf63c2` exposes two first-party browser/client surfaces, both using the same canonical W01 ingress:

| Surface | Caller | Registration request | Verification resend | Disposition |
|---|---|---|---|---|
| Expo app (native + Expo Web shared source) | `app/app/register.tsx` via `app/lib/auth-flow-api.ts#registerWithEmail` | `POST /auth/register` with idempotency key and Turnstile token | `POST /auth/verification/send` via `requestEmailVerification` | Source path confirmed; deployed native/Web build provenance still not established |
| W01 website H5 | `workers/W01-payload/src/app/(frontend)/register/RegisterForm.tsx` at `/register` | `POST /api/v1/auth/register` with idempotency key and Turnstile token | `POST /api/v1/auth/verification/send` | Source path confirmed; user has manually confirmed the registration and mail flows pass |

Both registration endpoints resolve to `workers/W01-payload/src/app/auth/register/route.ts`, which forwards the bounded request to W02 `POST /internal/auth/registration/execute`. Both resend paths reach W01's dedicated verification-send route; W02 owns the email-send budget and Better Auth provider call. Email completion uses W01 `GET /api/v1/auth/verification/complete` and W02's private Better Auth verification handler.

The W01 generic Better Auth catch-all has an empty public endpoint allowlist and explicitly rejects raw `sign-up/email` and `send-verification-email`; this prevents a second browser registration/resend authority through the generic proxy.

Repository search did not identify a separate independent H5 application or another active production caller for the retired W02 prepare/recover-existing HTTP routes. This is a **repository-source finding only**, not proof about external integrations, old installed app versions, cached web bundles, third-party clients, or clients outside the indexed repository. Those remain an external/deployed caller evidence gap. The older Gate-A inventory and historical stage YAML contain pre-cutover flow descriptions; treat them as historical snapshots, not current route truth.

### Regression scope derived from the caller inventory

- App shared API tests: `app/tests/auth-flow-api.test.mjs`.
- W01 ingress and resend boundary tests: `workers/W01-payload/tests/int/auth-registration-legacy-route-boundary.int.spec.ts`, `workers/W01-payload/tests/int/auth-registration-idempotency.int.spec.ts`, `workers/W01-payload/tests/int/auth-verification-resend.int.spec.ts`.
- W02 registration authority tests: `workers/W02-identity/src/auth/registration-operation-route.test.ts`, `workers/W02-identity/src/neon/registration-operation-postgres.test.ts`, `workers/W02-identity/src/neon/registration-consent-postgres.test.ts`, `workers/W02-identity/src/neon/registration-global-budget-postgres.test.ts`, and `workers/W02-identity/src/auth/registration-fingerprint.test.ts`. The exact resend-budget unit-test filename was not confirmed in this inventory; locate it before defining the exact test command.
- Website `RegisterForm` currently creates a fresh `crypto.randomUUID()` idempotency key per submit. The W01 route validates the key and W02 owns durable idempotency. Do not change this client behavior as part of inventory-only work; any retry-semantics change needs its own compatibility tests.

**Caller inventory disposition:** first-party App/Expo Web and W01 website H5 source callers are identified. Deployed build provenance and external/legacy client inventory remain OPEN. No caller was redirected, disabled, or removed in this documentation-only update.


## Registration regression test inventory — verified test files

The following test files and test names were confirmed by reading the current default-branch source (base `9077ddd8e654510e2403d72b3b7843c570bf63c2`). This is a test-inventory result, not a claim that these tests were executed in this work session.

| Boundary | Test file | Existing coverage confirmed |
|---|---|---|
| W01 ingress mode | `workers/W01-payload/tests/int/registration-ingress-gate.int.spec.ts` | absent/disabled fail-closed; internal token; public mode explicit; both registration and resend share gate; production Wrangler public-mode assertion |
| W01 registration adapter | `workers/W01-payload/tests/int/auth-registration-idempotency.int.spec.ts` | one W02 command path; no W01 identity/consent/idempotency persistence/Payload user writes; safe header allowlist; body/key/content-type limits; W02 response preservation |
| W01 legacy boundary | `workers/W01-payload/tests/int/auth-registration-legacy-route-boundary.int.spec.ts` | raw Better Auth signup/resend closed; registration only via W01 ingress proxy |
| W01 resend ingress | `workers/W01-payload/tests/int/auth-verification-resend.int.spec.ts` | W02 binding, cookie/internal-token stripping, account-enumeration privacy, malformed/oversized body rejection, upstream failure handling |
| W01 ↔ W02 auth boundary | `workers/W01-payload/tests/int/auth-better-auth-boundary.int.spec.ts` | direct signup blocked; email verification path; login/session DTO and cookie/Bearer compatibility, logout/session regression |
| W02 registration command | `workers/W02-identity/src/auth/registration-operation-route.test.ts` | fenced command, post-commit recovery, rate/global budgets, Turnstile success/failure/unavailable, internal caller/origin, DTO and policy validation, idempotent replay, same-key/different-payload conflict |
| W02 operation persistence | `workers/W02-identity/src/neon/registration-operation-postgres.test.ts` | HMAC-only fingerprint, lease fencing, projection outbox claims/retry/dead-letter/replay, concurrent insert conflict re-read, expired-key rejection and failed-operation recovery |
| W02 abuse budgets | `workers/W02-identity/src/neon/registration-global-budget-postgres.test.ts` | minute/hour/day counters in one transaction and budget rejection/failure paths |
| W02 resend policy | `workers/W02-identity/src/auth/email-verification-send-budget.test.ts` and `workers/W02-identity/src/neon/email-verification-send-budget-postgres.test.ts` | per-email/IP edge budgets, durable cooldown/hour/day caps, generic exhausted response, fail-closed secret/limiter/IP/database behavior, atomic SQL and retention cleanup |
| W02 fingerprint | `workers/W02-identity/src/auth/registration-fingerprint.test.ts` | canonical HMAC wire format, object-key canonicalization and payload matching |

> **Historical test-gap snapshot (superseded 2026-12-24):** Concurrency and source-boundary evidence was subsequently added in PRs #2808, #2809 and #2813. Use the dedicated Phase 1 closeout record for current evidence. Production-equivalent infrastructure fault injection and V1 release acceptance remain Phase 2 requirements.

### Historical evidence-gap snapshot

1. These are predominantly unit/integration boundary tests. The repository also contains a real PostgreSQL process-restart recovery rehearsal: `workers/W02-identity/scripts/neon/registration-recovery-process-postgres-runtime-rehearsal.ts`, invoked by `registration-risk-decision-postgres-runtime-rehearsal.ts`. It injects loss of the client COMMIT acknowledgement after PostgreSQL has committed consent, exits the first Node process, starts a second process, recovers the same journaled W02 identity under the next lease generation, and asserts exactly one consent row and one identity. This is stronger than a unit mock, but it is a controlled local PostgreSQL rehearsal—not a production Neon/network fault injection. The inspected artifacts still do not establish a true simultaneous same-idempotency-key/same-fingerprint registration race, a same-key/different-payload concurrent conflict race, a same-email/different-key unique-identity race, or a production-equivalent W01→W02 concurrent request test.
2. No exact CI run against PR #2804's latest documentation commit was present at the time of inspection. Do not label the regression suite green until the exact PR HEAD required workflows finish successfully.
3. The local PostgreSQL 18 process-restart rehearsal covers one important ambiguous-commit recovery case (server-side COMMIT succeeded, client acknowledgement lost, process restarted, identity and consent recovered exactly once). It does not cover actual network/socket loss, production Neon restart/failover, or independent runtime fault injection for Resend outage/retry, Turnstile outage, and rate-limiter outage. Existing unit tests cover selected fail-closed branches, not every live infrastructure failure.
4. User-confirmed manual registration, identity creation, email delivery, verification completion and resend PASS remain valid manual evidence; they do not replace automated concurrency/fault evidence.
5. Before cutover, run the repository-defined W01 integration suite, W02 Vitest suite, App `test:auth-flow`, and the existing login/session/lifecycle regression suites using the repository's pinned Node/pnpm/Bun toolchain. Record exact commands, commit SHA, run URL, and results. Do not run production database rehearsal or change production config as a side effect of this documentation step.


### CI trigger-path observation

The workflow definitions were inspected:

- `.github/workflows/w02-better-auth-validation.yml` runs W02 registration, persistence, resend-budget, App auth API and Worker dry-run validation only when its listed source/package/contract paths change. A docs-only update to this governance file does **not** match its `pull_request.paths`.
- `.github/workflows/w01-auth-me-import-verification.yml` runs W01 typecheck, auth-boundary integration tests and production build when its listed W01 source/test/API-contract paths change. A docs-only update does **not** match its `pull_request.paths`.

Accordingly, the absence of W01/W02 check runs on this documentation-only PR is explained by the workflow path filters; it is not a passing test result and not evidence of a workflow failure. The implementation/regression PR must include the relevant source/test changes so these workflows actually run against that exact HEAD. Do not add unrelated source edits merely to force CI on a documentation-only change.


## Production ingress readback — 2026-12-24

A read-only Cloudflare API check on 2026-12-24 confirms the deployed W01 setting is `REGISTRATION_INGRESS_MODE=public`. W01's `W02_AUTH` service binding targets `luckread-w02`. The earlier W02 version-77 observation below is historical and has been superseded by the current deployment provenance recorded in the next subsection.

The W01 operator-token secret binding remains present, but it is not required by ordinary browser clients in public mode. Do not switch production to internal mode: the supported App/H5 browser callers do not send that token, so such a change would break registration and resend. The current W01 public ingress still forwards through W02 and does not bypass W02's anti-abuse, Turnstile, rate/global budget, idempotency, consent, or email-send controls.

The three manual runtime test groups listed above remain user-confirmed PASS. This readback is configuration/deployment evidence, not a new live registration test. No production mutation or deployment was performed for this reconciliation.


This 2026-12-24 ingress-policy reconciliation changes documentation and transport-contract metadata only; it does not modify application or Worker runtime source.


### Exact production deployment provenance — 2026-12-24 14:53 UTC

Cloudflare's read-only version and deployment APIs, cross-checked against successful GitHub deployment workflows, establish the current production mapping:

| Worker | Active Cloudflare version | Deployment ID | 100% traffic since | GitHub deployment workflow | Exact source SHA |
|---|---|---|---|---|---|
| `luckread-w01-payload` | `6676fb4f-c77b-4214-b855-a54086d94343` (version 162) | `8efe60ff-acf3-47e9-81ba-b01aaf86f8d6` | 2026-12-24 12:37:34 UTC | [W01 Payload Application Deploy #51585944172](https://github.com/wanghuinet/luckread/actions/runs/51585944172) | `9077ddd8e654510e2403d72b3b7843c570bf63c2` |
| `luckread-w02` | `c0d1b735-548c-4b17-8167-5ef64ba9551a` (version 78) | `b45d5ceb-aef9-4a13-97e2-cef1e72a7797` | 2026-12-24 14:03:08 UTC | [W02 Identity Authorization Deploy #51600302785](https://github.com/wanghuinet/luckread/actions/runs/51600302785) | `9284d723f4db61ae02c8645e3d50fb11cf3116bd` |

Both deployment workflows checked out their exact source SHA from protected `main`; W01's 23 deployment job steps and W02's 16 deployment steps completed successfully. The W01 provenance artifact explicitly records `deploymentScope=W01_ONLY`, Neon runtime, no production D1 bindings, and no database mutation. The W02 workflow deployed W02 only. The current repository `main` is `18a2e3f9ff512990fc66dd55952d9e6f4db17e38`; commits after the two deployed source SHAs in this registration closeout batch are documentation and focused test changes, not production runtime code changes.

The read-only Cloudflare Worker architecture readback confirms the W01 `W02_AUTH` outgoing Service Binding and corresponding W02 incoming binding are present. This establishes deployed configuration and source provenance; it does **not** establish request-level production smoke, successful request rates, or live fault-injection/recovery behavior. No production setting, traffic, secret, database, or Worker was changed by this evidence update.


## 2026-12-24 — W02 production deployment evidence

- GitHub Actions run [51600302785](https://github.com/wanghuinet/luckread/actions/runs/51600302785) — `W02 Identity Authorization Deploy` — completed with conclusion `success`.
- The workflow checked out the protected-main source commit `9284d723f4db61ae02c8645e3d50fb11cf3116bd`, passed all 16 deployment steps, and Wrangler reported: `Uploaded luckread-w02`; `Current Version ID: c0d1b735-548c-4b17-8167-5ef64ba9551a`.
- Cloudflare read-only deployment/version inspection confirmed W02 version **78** (`c0d1b735-548c-4b17-8167-5ef64ba9551a`) is the latest deployment and receives **100%** of W02 traffic. Previous version 77 is no longer assigned traffic.
- The deployed source contains the PR #2808 rollback ownership guard: exact email and username match, `PENDING_VERIFICATION`, `email_verified = false`, and no active session are required before deletion. A session row prevents rollback.
- Cloudflare Workers Observability issue summary for service `luckread-w02` returned zero active issues and zero active occurrences at inspection time. This is only an issue-summary signal; it is not proof of zero request errors or full runtime health.
- **Not claimed as verified:** a production request-level smoke test through W01→W02 after this deployment; production fault injection; full live registration replay/concurrency; or a real-account rollback test. Do not create or delete real user identities to prove rollback.
- **Disposition:** W02 deployment and traffic promotion are VERIFIED. Post-deployment request-level runtime/regression acceptance remains OPEN and must use non-destructive checks or isolated synthetic identities.

### Post-deployment route-surface inspection — 2026-12-24

- Exact current-main source inspected: `workers/W02-identity/src/index.ts` and `workers/W02-identity/src/auth/registration-operation-route.ts`.
- The W02 Worker fetch router contains no `/health` or `/ready` route. No guessed health URL is used as a production acceptance test.
- The only registration execution dispatch found is `POST /internal/auth/registration/execute`; the handler independently requires hostname `luckread-w02.internal`, `X-LuckRead-Caller: W01`, and `X-LuckRead-Transport-Version: 1.0` before validating the request or touching registration persistence.
- This endpoint is intended for the existing W01 `W02_AUTH` Service Binding. A direct public request is not a valid substitute for the W01→W02 path and is expected to fail the hostname/caller boundary.
- Existing `registration-operation-route.test.ts` coverage includes rejection of non-W01 callers and non-internal hostnames, malformed DTOs, idempotent replay, Turnstile denial/unavailability, global-budget exhaustion/unavailability, and no identity materialization on rejected risk outcomes.
- These source/unit-test findings do **not** establish post-deployment production request success, Worker-to-Worker transport health, production Neon availability, or end-to-end concurrency/fault-recovery acceptance. No production mutation or synthetic/real identity was created by this inspection.
- **Next safe acceptance path:** use a separately approved, non-destructive W01→W02 diagnostic that exercises only an existing read-only capability, or a disposable isolated environment for full registration/fault-injection rehearsals. Do not expose the internal execute route or weaken its caller/hostname checks merely to create a public probe.


## Phase 2 production privacy-control deployment evidence — 2026-12-24

The W01 and W02 query-string redaction configuration changes are now deployed and verified in production. This closes the specific token-bearing URL log-redaction deployment follow-up; it does not close the independent security review or the remaining V1 release gates.

| Worker | Source SHA | Active version ID | Traffic | Workflow | Readback |
|---|---|---|---:|---|---|
| `luckread-w01-payload` | `357a629dd31fa416aa4d861f99ba105b7ef261a6` | `a4e234e5-98d2-44db-922f-94bf7bda59f2` | 100% | [#51633762114](https://github.com/wanghuinet/luckread/actions/runs/51633762114) | `observability.enabled=true`, `logs.enabled=true`, `redact_query_string=true`, `traces.enabled=false` |
| `luckread-w02` | `357a629dd31fa416aa4d861f99ba105b7ef261a6` | `370b7404-1884-4306-acca-5ba04ee6eb2c` | 100% | [#51634745300](https://github.com/wanghuinet/luckread/actions/runs/51634745300) | `observability.enabled=true`, `logs.enabled=true`, `redact_query_string=true`, `traces.enabled=false` |

Both deployment workflows completed successfully on the same protected-main source SHA. W02 postflight emitted `W02_QUERY_STRING_REDACTION=VERIFIED; SECRET_VALUES_READ=false`; W01 postflight emitted `W01_QUERY_STRING_REDACTION=VERIFIED`. A separate read-only Cloudflare settings/deployment readback confirmed the active version IDs, 100% traffic, and the redaction settings for both Workers. No secret values were read. No database, secret, binding, DNS, WAF, or traffic configuration was changed by this evidence update.

**Disposition:** token-bearing verification/reset query strings are covered by production Worker query-string redaction on both ingress and identity Workers. This is a configuration control, not proof that no historical token was ever logged, and not a substitute for application-level token-safe logging, retention review, request-level monitoring, or the independent V1 security review.

## V1 security release — Cloudflare edge posture audit (2026-12-25)

Read-only production audit of the active `luckread.com` zone (Cloudflare zone `cb75f1af0ea241b60c44f69827e2b3a9`; Free Website plan):

- Zone status is active and the configured security level is `medium`.
- The Cloudflare Managed Free Ruleset is present at version `95`, and the managed L7 DDoS ruleset is present at version `3600`. Cloudflare's baseline DDoS protection and managed Free rules must not be described as globally disabled.
- No zone entrypoint ruleset was returned for `http_request_firewall_custom` or `http_ratelimit`; the rulesets inventory also contains no zone custom ruleset. Therefore no custom WAF rule or zone rate-limiting rule was observed at audit time.
- Bot Fight Mode is `false`; AI bot protection is disabled. This is a recorded configuration fact, not a recommendation to enable a blanket bot challenge.
- The absence of custom/rate-limit entrypoints does not mean the managed Free ruleset or Cloudflare DDoS protections are off. The W02 registration command and W01/W02 rate-limit bindings remain the primary application-specific controls.

Cloudflare plan capabilities were checked against the current official documentation: Free supports up to five custom rules and one rate-limiting rule; Free rate limiting counts by IP and has fewer expression fields than paid plans. Any future rule must be narrowly scoped to registration paths and evaluated for shared-NAT false positives before mitigation. Do not apply a site-wide challenge or IP block as a substitute for W02 Turnstile, distributed budgets, and durable email controls.

Evidence sources:
- Cloudflare WAF plan/features: https://developers.cloudflare.com/waf/
- Cloudflare custom-rule limits: https://developers.cloudflare.com/waf/custom-rules/
- Cloudflare rate-limit characteristics and Free-plan limits: https://developers.cloudflare.com/waf/rate-limiting-rules/

This audit is read-only. It did not create rules, change Bot Fight Mode, alter DNS, or change production traffic. The edge-rule implementation decision remains open under Phase 2.
