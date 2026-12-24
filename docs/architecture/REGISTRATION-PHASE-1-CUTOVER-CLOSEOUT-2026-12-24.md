# LuckRead Registration Phase 1 — Cutover Closeout

- Repository: `wanghuinet/luckread`
- Date: 2026-12-24
- Governing contract: `docs/architecture/AUTH-REGISTRATION-DIRECT-TO-W02-CONTRACT.md`
- Closeout scope: retirement of the former W01 registration writer/orchestrator, migration of registration ownership to W02/Better Auth, supported first-party App/Expo Web/H5 ingress, and safe operational disposition.
- This record does not authorize any production configuration, secret, database, Worker, DNS, WAF, route, or traffic mutation.

## Decision

**PHASE 1 — CLOSED for the supported first-party registration surfaces.**

The old W01 registration mechanism is retired from the active request path; W02/Better Auth is the only identity and registration authority; W01 is a bounded ingress adapter and content-side immutable author-ID boundary. The currently deployed W01 and W02 versions are on the canonical path, and the user-confirmed manual registration/email flow passed.

This closeout does not claim that every unknown third-party integration or every installed historical App binary has been enumerated. It establishes that the retired W02 endpoints are no longer routed, W02 is not publicly exposed, first-party source callers use the supported W01 ingress, and W08's observed W02 use is session-principal authorization rather than registration. Unknown callers cannot restore the old writer or create a second identity authority; any discovered caller of a retired internal endpoint will fail closed and must migrate.

## 1. Ownership and retirement evidence

- W01 `registration-persistence.ts`, its old orchestration/rehearsal and duplicate W01 fingerprint implementation are absent from current main source. The current W01 registration handler forwards a bounded request to W02 `POST /internal/auth/registration/execute` using the existing `W02_AUTH` Service Binding.
- W02's old HTTP routes `/internal/auth/registration/prepare`, `/recover-existing`, `/identity-confirmation`, and `/rollback` were retired by merged PR #2737 (merge commit `d737ea630c43bcae236cd8e5333d11a87fc3fd6d`). The canonical W02 execute route is the only registration command route in the current W02 router.
- The private W02 `prepareRegistrationIdentity` helper remains an internal Better Auth identity materializer used by the canonical execute coordinator. It is not an old W01 helper or an HTTP route.
- Current W01 `w02-session-client.ts` no longer exports `prepareRegistrationIdentity` or `recoverExistingRegistrationIdentity`; the file remains because it serves unrelated session, principal and MFA operations.
- W01 does not create an identity, persist registration envelopes, write a Payload user/profile projection, or own consent/idempotency state. W01 content uses the immutable W02 author user ID.
- D1-01 order 860 was applied by workflow [#51575743388](https://github.com/wanghuinet/luckread/actions/runs/51575743388); production read-only postflight confirmed `auth_registration_envelopes` is absent. Historical order 760 remains immutable; `public.consents` is retained and is currently written by W02.
- PRs #2806, #2808, #2809, #2810, #2813, #2814 and #2815 record the authority boundary, W02 compensating rollback ownership guard, concurrency evidence, source retirement inventory, W01→W02 transport boundary test, legacy inventory reconciliation, and current deployment provenance.

## 2. First-party caller inventory and compatibility

| Client surface | Current source caller | Public request path | Authority |
|---|---|---|---|
| Native App / Expo Web shared source | `app/app/register.tsx` → `app/lib/auth-flow-api.ts#registerWithEmail` | `POST /auth/register`; resend `POST /auth/verification/send` | W01 ingress → W02 execute |
| LuckRead website H5 | `workers/W01-payload/src/app/(frontend)/register/RegisterForm.tsx` | `POST /api/v1/auth/register`; resend `POST /api/v1/auth/verification/send` | W01 versioned adapter → W02 execute |
| Verification completion | App/H5 versioned callback | `GET /api/v1/auth/verification/complete` | W01 token-bounded adapter → W02 single-use verification |

The H5 compatibility route `workers/W01-payload/src/app/api/v1/auth/register/route.ts` re-exports the canonical W01 handler; it is not a second registration implementation. Raw Better Auth signup and verification-send endpoints remain blocked by W01's generic auth proxy.

Read-only Cloudflare architecture discovery confirms W01's outgoing `W02_AUTH` binding and W02's incoming W01 binding. W02 has no enabled workers.dev exposure or custom-domain registration endpoint. W08 also has a W02 binding, but the inspected W08 authorization handler uses W02 `/internal/auth/principal` to resolve sessions; repository search did not identify a W08 registration call or any current source call to the retired W02 registration routes.

**Inventory limitation:** repository source and deployed Worker topology cannot identify every external API consumer, cached web asset or historical native App build. Cloudflare configuration does not reveal caller identity. This is recorded as an observability limitation, not a reason to keep the old registration writer or old internal routes alive. The supported first-party source callers use the canonical ingress; W01's existing public paths remain compatible adapters. Do not invent an external-caller “zero” claim.

## 3. Production deployment and ingress evidence

Read-only Cloudflare version/deployment readback and successful protected GitHub deployment workflows establish:

| Worker | Active version | Traffic | Deployment ID | Source SHA | Workflow |
|---|---|---:|---|---|---|
| `luckread-w01-payload` | 162 / `6676fb4f-c77b-4214-b855-a54086d94343` | 100% | `8efe60ff-acf3-47e9-81ba-b01aaf86f8d6` | `9077ddd8e654510e2403d72b3b7843c570bf63c2` | [#51585944172](https://github.com/wanghuinet/luckread/actions/runs/51585944172) |
| `luckread-w02` | 78 / `c0d1b735-548c-4b17-8167-5ef64ba9551a` | 100% | `b45d5ceb-aef9-4a13-97e2-cef1e72a7797` | `9284d723f4db61ae02c8645e3d50fb11cf3116bd` | [#51600302785](https://github.com/wanghuinet/luckread/actions/runs/51600302785) |

- W01 production `REGISTRATION_INGRESS_MODE=public` matches `wrangler.neon.jsonc`, deploy preflight and supported App/H5 browser clients. Do not change it to `internal`: normal clients do not possess the operator-only token, and that would break registration and resend.
- W01's version 162 and W02's version 78 are the active versions at 100% traffic. Both deployment workflows succeeded on their exact protected-main source SHAs (23 W01 deploy steps and 16 W02 deploy steps).
- The current main after PR #2815 is `909b5798cc940a61c8ee19257effcdd2851a1932`; changes after the deployed runtime source SHAs in this closeout batch are documentation and focused tests, not new production Worker runtime code.
- The user's three manual acceptance groups remain PASS: Turnstile public-key/challenge, W01→W02 identity creation, and real verification email delivery/link completion/resend. They are not repeated here.

## 4. Test and regression evidence reused

No duplicate test campaign was run for this closeout. Existing exact evidence is reused:

- PR #2808: 16 required workflow runs succeeded, including the disposable PostgreSQL 18 registration risk-decision/fencing rehearsal.
- PR #2809: recorded 12-way same-key/same-fingerprint and same-key/different-fingerprint contention, with exactly one acquired operation and one durable operation row per race.
- PR #2813: five focused W01→W02 Service Binding runtime-boundary tests passed; exact PR head had 10 required checks green.
- PR #2814: source inventory reconciliation; both relevant triggered workflows succeeded (Lightweight admission and disposable PostgreSQL 18 schema rehearsal).
- Main Foundation checks after PR #2813/#2814 completed successfully; PR #2815's deployment-provenance documentation admission check succeeded before merge.

The PostgreSQL 18 process-restart rehearsal covers a lost client COMMIT acknowledgement after server commit and recovery in a second process. It is a disposable local PostgreSQL rehearsal, not a production Neon/network fault injection. Cloudflare's issue-summary signal is not request-level zero-error evidence. No production fault injection or synthetic identity mutation was performed for this closeout.

## 5. Safe rollback and incident disposition

**No production rollback was executed.** The old W01 writer, old W02 routes and legacy envelope table must never be restored as a fallback.

1. Keep W01 public ingress and the single W01→W02 execute authority. If the W02 binding or registration protection is unavailable, fail closed with the bounded service error; do not fall back to direct Better Auth signup or a W01 identity writer.
2. Do not restore D1-01 order 760, recreate `auth_registration_envelopes`, restore the old W01 fingerprint secret, or reintroduce W02 `prepare`/`recover-existing`/`identity-confirmation`/`rollback` HTTP routes.
3. Do not select a previous Cloudflare version merely because it is adjacent in version numbering. W02 version 77 predates the currently deployed W02 rollback-ownership guard from PR #2808; W01 version 161 has no source-SHA compatibility evidence in this closeout. Neither is approved as an automatic rollback target.
4. For a future incident, first preserve evidence and fail closed. Any recovery deployment must use the protected W01/W02 deployment workflows and an exact reviewed source SHA that preserves the canonical W02 execute route, Better Auth ownership, current schema compatibility, W02 compensation ownership guard, and single-writer invariant. Deploy W02 before a W01 version that depends on it. Obtain explicit production authorization before deployment, configuration, secret, schema, DNS, WAF or traffic changes.
5. After an authorized recovery, verify the active Worker versions/bindings, run the approved non-destructive smoke and existing regression suite, and record exact deployment/run IDs. This step is an incident procedure, not an action performed by this closeout.

This is a fail-closed recovery plan; it does not claim a prior legacy version is safe or that a production rollback drill has been performed.

## 6. Boundary between Phase 1 and Phase 2

Phase 1 is closed for the supported first-party registration surfaces because the old runtime writer/routes are retired, W02 ownership is active, current production W01/W02 versions are verified, the user-confirmed registration flow passed, and the rollback procedure explicitly forbids restoring a second authority.

The following are **Phase 2 — V1 security release** evidence, not reasons to reopen the completed source/ownership cutover:

- independent security review and exact release admission;
- production-equivalent provider/Turnstile/limiter/network fault injection and request-level observability;
- full native App/Web deployed build provenance and any externally managed integration inventory that is not visible in this repository;
- operational alert routing, support ownership and exercised incident/rollback drills;
- final abuse, privacy/log-redaction, account lifecycle and full App/H5/Worker regression acceptance on the exact V1 release candidate.

Public W01 ingress being configured as `public` is not itself V1 release approval. Phase 2 remains separate and must be completed before declaring V1 security release ready.

## Safety invariants

- Better Auth owns its identity-creation transaction; W02 owns LuckRead-specific compensation and strict ownership protection for failures after identity creation.
- W01 remains a thin ingress and content-side author-ID boundary only.
- No old D1 users/profiles/sessions/envelopes/outbox data are imported or backfilled.
- No Payload CMS Core or Better Auth Core changes.
- No production resources, bindings, secrets, schemas, traffic, DNS or WAF were changed by this closeout.
