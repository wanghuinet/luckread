# LuckRead W02 Email Ownership & W01 Email Retirement Contract

- Contract ID: AUTH-W02-EMAIL-OWNERSHIP
- Version: 1.1.0
- Status: ACTIVE
- Owner: W02 Identity
- Repository: `wanghuinet/luckread`
- Related contract: `docs/architecture/AUTH-REGISTRATION-DIRECT-TO-W02-CONTRACT.md`
- Execution: sequential, evidence-driven, implementation-first
- Product baseline: LuckRead has never launched; there is no legacy production business or account data to migrate or preserve.

## 1. Objective and final ownership

W02 is the sole owner of account identity and account-lifecycle email behavior. Better Auth is the identity lifecycle implementation. W02 owns LuckRead integration, provider configuration, policy enforcement, safe telemetry and operational recovery.

W01 is a content service. For the account-email boundary, W01 must not send, queue, template, schedule, retry, proxy, orchestrate, or otherwise own account/identity email. W01 content may associate an immutable W02 author ID. Do not preserve legacy email compatibility or migration paths: LuckRead has not launched.

Target:

```
App / H5 / Web -> W02 identity boundary -> Better Auth lifecycle
                                      -> W02 email adapter -> approved provider
W01 -> content and immutable author_user_id association
```

Any remaining W01 identity-related orchestration must be explicitly documented as a temporary, non-email exception with a removal criterion. It must never become an email proxy or authority.

## 2. Non-negotiable rules

1. W02 is the only Worker allowed to own account/identity email delivery.
2. Reuse the installed Better Auth native lifecycle hooks and supported plugins wherever they meet requirements.
3. Do not fork or modify Better Auth Core or Payload CMS Core.
4. Do not rebuild Better Auth behavior without a documented, tested product/security gap.
5. Do not add another email microservice, queue platform, database, identity provider or provider SDK for this work.
6. Keep the approved provider unless evidence demonstrates a requirement it cannot meet and a separate decision approves replacement.
7. Do not design legacy migration, dual-write, legacy-client compatibility or historical-data preservation without concrete current-source/runtime evidence.
8. Never expose secret values, tokens, verification URLs, passwords, raw request bodies or PII in logs, tests, docs, PRs or evidence. Presence-only checks.
9. Preserve verification semantics, activation policy, resend budgets, anti-enumeration and account recovery.
10. Code removal is incomplete until callers, imports, dependencies, bindings, workflows, tests, docs and deployment references are reconciled.
11. Production deployment, DNS/routes, bindings, secrets, provider dashboard, database mutation and public registration opening are separate controlled operations; this contract does not authorize them.

## 3. Responsibility matrix

| Capability | Owner | Rule |
|---|---|---|
| Registration identity creation and lifecycle | W02 / Better Auth | No W01 identity authority |
| Verification email and token lifecycle | W02 / Better Auth | W02 provider adapter |
| Verification resend and budgets | W02 | Enforce before provider call |
| Password-reset email | W02 / Better Auth | Native callback where supported |
| Email-change verification | W02 only if product-enabled | Do not invent an unused flow |
| Account/security email | W02 | Account-related mail only |
| Provider credentials/configuration | W02 deployment | No W01 copies |
| Templates/localization | W02 | Reuse existing W02 system |
| Delivery failure, retry, telemetry, alerting | W02 | Bounded and actionable |
| Unrelated content notifications | Separately scoped owner | Never a disguised account-email path |
| Content and author association | W01 | Immutable W02 author ID |

## 4. Better Auth reuse-first protocol

Before adding or changing code, inspect the exact installed Better Auth version, configured plugins, W02 adapter and callbacks. Record each required capability as one of:

- `USE_NATIVE`: supported by the installed official version and configured in W02.
- `ADAPT_IN_W02`: Better Auth exposes a lifecycle hook; W02 supplies only the thin provider/policy adapter.
- `KEEP_CUSTOM_GAP`: a concrete requirement is missing; implement the smallest W02-only extension and explain why.
- `REMOVE_DUPLICATE`: LuckRead code duplicates native behavior.
- `NOT_APPLICABLE`: no current product requirement.

Do not infer support from another release or upgrade Better Auth as a side effect. Verify against the pinned dependency and official source/docs.

## 5. AI execution protocol

The agent is the implementation owner, not merely a planner. Continue from the earliest incomplete stage without asking the user to repeat “continue”.

For each stage:

1. Read current `main`, open PRs, this contract, the registration contract, W01/W02 source, package manifests, bindings, deployment workflows, tests and recent CI.
2. Record exact base/head SHA. Previous SHA or CI evidence is invalid after the head changes.
3. Search repository references to providers, senders, templates, routes, callbacks, retries, secrets, env vars, bindings, tests, docs and deploy scripts.
4. Map each finding to account email, unrelated content notification, dead code, test-only, docs-only or external/runtime.
5. Check Better Auth reuse before implementing custom behavior.
6. Implement one largest coherent stage; avoid micro-PR chains and repeated identical tests.
7. Run focused tests, typecheck/lint/build as relevant, then repository CI.
8. Review for duplicate authority, dead code, leakage, policy regressions, scope creep and production side effects.
9. Update the evidence record with exact SHA, changed paths, commands, results, CI links, blockers and next stage.
10. Advance only when acceptance is evidenced. A code fix is `FIXED`, not automatically `VERIFIED`.

Allowed states: `OPEN`, `IN_PROGRESS`, `BLOCKED`, `FIXED`, `VERIFIED`, `CLOSED`.

## 6. Sequential stages

### E0 — Repository and runtime inventory

Inspect W01/W02 email source, dependencies, callbacks, adapters, templates, scheduled jobs, queues/retries, telemetry, App/H5 callers, Wrangler configs, environment schemas, workflows and deployment scripts. Identify provider and exact Better Auth version. Distinguish source evidence from external dashboard/deployed runtime evidence.

Acceptance:
- complete source/caller/route/config inventory;
- each active account-email callsite has a W02 destination;
- unknown external/runtime facts are explicitly marked unknown;
- no runtime/source mutation is required for inventory.

### E1 — W02 email capability completion

Make W02 independently capable of required account email operations before removing any remaining W01 email behavior. Reuse Better Auth callbacks, the single W02 provider adapter, existing resend budgets and existing reminder dispatcher. Verify callback URL/token handling, anti-enumeration, bounded timeout/retry/idempotency, safe telemetry and operational alert/recovery behavior. Do not add a second queue or ledger unless an evidence-backed gap requires it.

Acceptance:
- one W02 implementation per required email use case;
- provider credentials are configured only for W02;
- focused tests prove callback, budget, failure, idempotency and safe logging behavior;
- actionable alert destination and recovery drill are evidenced;
- no email operation depends on W01.

### E2 — Caller and public route ownership

Move App/H5/Web account lifecycle callers to the W02-owned SSO boundary. Confirm registration verification, resend, password reset and any enabled email-change flow. Remove W01 account-email proxy paths; do not create a replacement W01 proxy.

Acceptance:
- static call graph contains no active account-email path through W01;
- W02 direct public route behavior, CORS/cookies/callback origin and integration tests are verified;
- no dual send or duplicate provider invocation;
- production hostname/provider dashboard state is tracked separately and is not inferred from source.

### E3 — W01 account-email retirement

Remove remaining W01 account-email routes/proxies, provider clients, templates, queues/retries, mail-only dependencies/config, bindings, tests and docs only after consumers are proven absent. Keep unrelated content notification functionality only when separately identified and explicitly out of scope.

Acceptance:
- repository-wide search finds no W01 account-email implementation or active references;
- W01 build/tests pass without mail-only dependencies/config;
- no account-email credential binding remains in checked-in W01 config;
- all removed symbols and references are reconciled.

### E4 — End-to-end and operational verification

Verify in non-production first:
- registration produces exactly one verification message;
- link origin is fixed, token is single-use and expiry-bound;
- resend cooldown/budgets hold under concurrent requests;
- generic responses prevent account enumeration;
- password reset works where enabled;
- provider timeout/rejection/rate-limit/outage does not cause duplicate sends or stranded accounts;
- retries are bounded; alerts are actionable; recovery is exercised;
- no sensitive values appear in logs.

Record evidence categories separately: automated CI, non-production provider integration, user-confirmed real-mail receipt, and production deployment/runtime. Never claim one category proves another.

Acceptance:
- exact-head required CI green;
- provider delivery and failure/recovery evidence recorded;
- independent security review has no unresolved critical/high findings;
- production remains unchanged unless separately authorized.

### E5 — Documentation and architecture closure

Update registration contract, ownership docs, diagrams, API/env inventories, runbooks and CI guards. Record any remaining non-email W01 identity orchestration exception and its retirement criterion. Record exact verified SHA.

Acceptance:
- no contradictory active architecture statement;
- W02 sole account-email owner;
- W01 has no account-email path and uses W02 author IDs for content;
- regression guard is in required CI;
- E0–E4 are VERIFIED before final closure.

## 7. Evidence record

Maintain `docs/architecture/evidence/AUTH-W02-EMAIL-OWNERSHIP-STAGES.md`. Each stage records exact branch/base/head SHA, changed paths, installed Better Auth version, reuse decisions, reproducible tests, CI links, acceptance results, blockers and next stage. Never fabricate SHA, test result, runtime observation, reviewer or timestamp.

## 8. Merge and release safety

Repository inspection, feature-branch source/docs/tests, CI and PR operations are allowed within the user's established repository permissions.

This contract does not authorize:
- production Worker deployment or traffic changes;
- production secret read/delete/rotation/replacement;
- production binding/environment/provider-dashboard changes;
- production database schema/data mutation;
- DNS/domain/custom route changes;
- opening public registration;
- changes to activation, verification, consent, anti-abuse or resend policy.

Merge only when the PR is not draft, branch/review requirements are satisfied, and every required check for the exact latest head is successful. Never bypass checks or infer green status from an earlier SHA.

## 9. Definition of done

This contract closes only when E0–E5 are VERIFIED/CLOSED with evidence, W02 is the sole account-email owner, installed Better Auth capabilities are reused, W01 has no account-email code/dependency/config/active callsite, non-production lifecycle and recovery checks pass, and docs/CI enforce the boundary.

A source merge is not production cutover. Do not claim deployment, live email receipt, public route ownership or provider-dashboard configuration without corresponding runtime evidence.
