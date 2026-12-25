# LuckRead W02 Email Ownership & W01 Email Retirement Contract

- Contract ID: AUTH-W02-EMAIL-OWNERSHIP
- Status: ACTIVE
- Version: 1.0.0
- Owner: W02 Identity
- Repository: `wanghuinet/luckread`
- Execution mode: sequential, evidence-driven AI execution
- Scope: application-owned account/identity email delivery and complete retirement of W01 email business logic
- Related contract: `docs/architecture/AUTH-REGISTRATION-DIRECT-TO-W02-CONTRACT.md`
- Product baseline: LuckRead has not launched; there is no legacy production business or user dataset to migrate or preserve.
- Effective rule: this contract governs email ownership only. It does not authorize production deployment, secret/config mutation, database mutation, DNS changes, public-registration opening, or traffic cutover.

## 1. Objective and final architecture

W02 is the sole owner of identity and account-lifecycle email behavior. Better Auth is the identity lifecycle implementation; W02 supplies the LuckRead integration, provider configuration, policy enforcement, observability and operational boundaries.

W01 is a content service. W01 MUST NOT send, queue, template, schedule, retry, proxy, orchestrate, or otherwise own account/identity email. W01 may retain unrelated content notifications only if repository evidence proves they are not account/identity mail and the product owner explicitly accepts them as out of scope; do not silently preserve an account-email path under a renamed abstraction.

Target flow:

```
App / H5 / Web
    |
    v
W02 identity boundary
    |
    +--> Better Auth lifecycle callbacks / supported plugins
    |
    +--> W02-owned email adapter
             |
             +--> approved email provider
             +--> delivery outcomes / safe telemetry / alerts

W01 --> content and author_user_id only
```

Where a browser-facing registration ingress or transport adapter is still required, it MUST remain transport-only: no email provider credentials, email templates, delivery logic, retry queues, email persistence, or account-email policy. Prefer direct W02 ownership and avoid introducing a new proxy or service solely to preserve historical topology.

## 2. Non-negotiable architecture rules

1. W02 is the only LuckRead Worker allowed to own account/identity email delivery.
2. Better Auth native lifecycle hooks and maintained official plugins MUST be reused where they satisfy requirements.
3. Do not fork or modify Better Auth Core or Payload CMS Core.
4. Do not rebuild a Better Auth feature in LuckRead without a documented, tested gap.
5. W01 MUST contain no account-email provider client, sender, template, queue, retry mechanism, mail-specific route, or mail-specific secret/config binding after retirement.
6. W01 MUST NOT be used as a hidden email proxy or a second email authority.
7. No second email microservice, queue platform, database, or identity provider may be introduced for this work.
8. Keep the existing approved email provider unless evidence demonstrates it cannot meet requirements and a separate decision approves replacement.
9. LuckRead has no legacy production business or account data to migrate. Do not design migration, dual-write, legacy-client compatibility, or historical-data preservation work without concrete current-source/runtime evidence.
10. Never print, fetch for display, commit, or include secret values in logs, tests, documentation, PRs, or evidence. Presence checks only.
11. Preserve required registration security controls, email verification semantics, activation policy, resend budgets, anti-enumeration behavior and account recovery.
12. A code removal is not complete until all imports, callers, bindings, workflows, tests, docs and deployment references are reconciled.

## 3. Responsibility matrix

| Capability | Authoritative owner | Notes |
|---|---|---|
| Registration identity creation | W02 / Better Auth | No W01 identity creation |
| Verification email generation and sending | W02 | Better Auth lifecycle callback via W02 adapter |
| Verification token lifecycle | Better Auth through W02 | W02 owns LuckRead policy and route integration |
| Verification resend and budgets | W02 | Enforce before provider invocation |
| Password-reset email | W02 | Native Better Auth flow where supported |
| Email-change verification | W02 | Native Better Auth flow where supported |
| Security/account notification email | W02 | Account-related notices only |
| Provider credentials and configuration | W02 deployment | No W01 copies |
| Templates and localization | W02 | Reuse shared W02 template system if present |
| Delivery failure/retry/telemetry | W02 | No W01 queue or proxy |
| Content notifications unrelated to accounts | Explicitly scoped separately | Must not become a back door for account mail |
| Content and author ID association | W01 | Immutable W02 author ID only |

## 4. Better Auth reuse-first decision

Before implementation, inspect the exact installed Better Auth version, configured plugins, W02 adapter and current email provider callback. Produce a capability matrix for:

- sign-up verification email;
- verification resend;
- password reset;
- email change verification;
- session/security notification hooks where currently required;
- callback URL construction and verification completion;
- provider errors and retry semantics;
- rate limiting and resend budget interception.

For each capability record one disposition:

- `USE_NATIVE`: supported by the installed official Better Auth core/plugin and configured in W02;
- `ADAPT_IN_W02`: Better Auth exposes the lifecycle hook, but LuckRead needs a thin provider/policy adapter;
- `KEEP_CUSTOM_GAP`: a concrete product/security requirement is not provided; implement the smallest W02-only extension and explain why;
- `REMOVE_DUPLICATE`: current LuckRead code duplicates Better Auth behavior;
- `NOT_APPLICABLE`: no current product requirement.

Do not assume a feature exists merely because it exists in another Better Auth release. Verify against the pinned installed version and official documentation/source. Do not upgrade Better Auth as a side effect unless a separately reviewed compatibility change is necessary.

## 5. AI execution protocol

The agent is the implementation owner, not merely a planner. It MUST work on the earliest incomplete stage and continue through all independent work without asking the user to repeat “continue”.

For every stage:

1. Read current `main`, open PRs, this contract, the related registration contract, W01/W02 source, package manifests, environment bindings, deployment workflows, tests and recent CI.
2. Record exact base SHA and current worktree/branch state. Do not assume a prior conversation's SHA or CI result is current.
3. Search all repository references to email providers, senders, templates, mail routes, callbacks, queue/retry code, secrets, environment variables, bindings, tests and docs.
4. Map each callsite to an owner and classify it as account email, unrelated content notification, dead code, test-only, or deployment-only.
5. Check Better Auth reuse before writing custom code.
6. Implement the largest coherent slice for the stage; avoid chains of tiny PRs and repeated tests.
7. Add or update focused tests, then run relevant typecheck/lint/build/test suites and repository CI.
8. Review the final diff for duplicated authority, dead code, secret leakage, policy regressions, scope creep and accidental production effects.
9. Update the stage evidence record with exact branch, base/head SHA, changed paths, commands, results, CI links, unresolved blockers and next stage.
10. Advance automatically only when the stage is VERIFIED. A changed head SHA invalidates evidence tied to the previous head.

Do not mark a stage VERIFIED based on code inspection alone where runtime/provider behavior is required. Use `OPEN`, `IN_PROGRESS`, `BLOCKED`, `FIXED`, `VERIFIED`, `CLOSED`. `FIXED` is not `VERIFIED`.

## 6. Sequential implementation stages

### E0 — Repository and runtime inventory

**Goal:** establish the actual current email topology before changing code.

Required work:
- inspect all W01 and W02 email-related source, package dependencies, routes, callbacks, provider adapters, templates, scheduled tasks, queues, retry paths and telemetry;
- search all Workers and App/H5/Web for calls into W01 email endpoints or W01 email exports;
- inspect Wrangler configs, environment schemas, GitHub Actions, deployment scripts and secret-name references (presence/config names only);
- identify the currently configured provider and the exact Better Auth version;
- classify every finding as active, unused, test-only, docs-only or externally referenced with evidence;
- identify the minimum W02 implementation required to own each active account-email use case.

Acceptance:
- complete path/caller inventory with repository paths and symbols;
- every account-email callsite has a named W02 destination;
- no unsupported claim about deployed callers or external consumers;
- no source/runtime mutation performed in this stage.

### E1 — W02 email capability completion

**Goal:** make W02 independently capable of every required account-email operation before deleting W01 code.

Required work:
- configure Better Auth's supported email callbacks/plugins through W02;
- centralize the provider adapter and sender identity in W02;
- centralize templates and locale handling in W02 where required;
- preserve verification URL/token security and fixed callback-origin rules;
- enforce resend cooldowns and hourly/daily budgets before provider invocation;
- preserve generic anti-enumeration responses;
- make delivery failure observable and recoverable without stranding a pending account;
- define bounded retry/idempotency behavior using existing approved infrastructure;
- add safe provider outcome telemetry and actionable failure/recovery alerts;
- remove duplicate W02 implementations only after the canonical path is proven.

Acceptance:
- each required email use case maps to one W02-owned implementation;
- provider secrets exist only in W02 deployment configuration;
- tests prove callback invocation, policy interception, failure behavior, retry limits and no sensitive-data logging;
- no email operation depends on W01 availability.

### E2 — Caller and route ownership switch

**Goal:** move every active account-email caller to W02 and eliminate W01 from the account-email execution path.

Required work:
- update App/H5/Web and Worker callers to the W02-owned interface or Better Auth lifecycle entrypoint supported by the architecture;
- where W01 remains a browser ingress for non-email registration transport, it may forward the registration command only; W02 itself must create and send the verification email;
- remove W01 mail proxy calls from active code;
- verify verification resend, password reset and email-change flows route to W02;
- remove any W01-originated mail dispatch from registration or account lifecycle code;
- update API contracts and client types to the final stable behavior.

Acceptance:
- static call graph shows no active account-email call path through W01;
- integration tests prove the W02 path sends the intended email;
- W01 outage does not prevent W02 from delivering account emails;
- no dual-send or duplicate provider invocation is possible.

### E3 — W01 email business retirement

**Goal:** remove W01's account-email implementation completely.

Remove, where confirmed by E0/E2 evidence:
- email provider SDK/client and W01-only mail dependencies;
- sender/service modules and provider adapters;
- account-email templates and locale assets;
- email sending, resend, verification and password-reset routes/proxies;
- mail-specific queue, scheduled retry, persistence and delivery-status logic;
- mail-only environment variables, secrets bindings and service bindings;
- mail-specific tests, fixtures, mocks and unused utilities;
- stale documentation, workflow steps and deployment configuration.

Rules:
- do not delete shared infrastructure or bindings until all consumers are proven absent;
- do not remove unrelated content notifications without a separate scope decision;
- do not preserve dead code as a compatibility shim;
- do not add a new W01-to-W02 email proxy;
- no production secret deletion or deployment mutation is included in this stage.

Acceptance:
- repository-wide search finds no W01 account-email implementation or active references;
- W01 build/test succeeds without mail-only dependencies/configuration;
- W02 build/test succeeds with the canonical mail adapter;
- no account-email secret or provider credential is bound to W01 in checked-in deployment configuration;
- all removed symbols and dependencies are covered by the diff and test evidence.

### E4 — End-to-end verification and operational readiness

**Goal:** verify the complete W02-only email lifecycle and document operational recovery.

Required tests:
- new registration triggers exactly one verification email;
- verification link is valid, fixed-origin, single-use and expiry-bound;
- resend cooldown and hourly/daily limits hold under concurrent requests;
- generic responses prevent account enumeration;
- password reset and email-change verification work where enabled;
- provider timeout, rejection, rate limiting and temporary outage do not create duplicate sends or inaccessible accounts;
- retries are bounded and observable;
- recovery/alert path is documented and tested;
- W01 contains no account-email path;
- no credentials, tokens, verification URLs, passwords or raw request bodies appear in logs.

Evidence must distinguish:
- automated CI evidence;
- non-production provider integration evidence;
- manual user-confirmed real-mail evidence;
- production deployment/runtime evidence (only when separately authorized).

Acceptance:
- all required checks pass against the exact head SHA;
- email delivery and recovery evidence is recorded;
- independent security review has no unresolved critical/high findings;
- no production mutation is performed by this contract.

### E5 — Documentation and final architecture closure

**Goal:** make repository documentation, runbooks and architecture records agree with the implemented system.

Required work:
- update the registration contract where its W01 email wording conflicts with this contract;
- update W02/W01 service ownership docs, diagrams, API docs, environment variable inventory, runbooks and CI ownership checks;
- add a regression guard that prevents W01 account-email dependencies from returning;
- record final file/dependency removal and the exact verified head SHA;
- list any remaining unrelated email functionality explicitly and explain its owner.

Acceptance:
- no contradictory active architecture statement remains;
- W02 is documented as the sole account-email owner;
- W01 is documented as content-only for this boundary, with author ID association;
- the regression guard is part of required CI;
- all E0–E4 stages are VERIFIED before final closure.

## 7. Stage evidence record

Maintain `docs/architecture/evidence/AUTH-W02-EMAIL-OWNERSHIP-STAGES.md` or an equivalent versioned repository artifact.

Use this record shape for each stage:

```yaml
stage_id: E0-REPOSITORY-INVENTORY
contract_id: AUTH-W02-EMAIL-OWNERSHIP
contract_version: "1.0.0"
status: OPEN
branch: "<branch>"
base_sha: "<exact-base-sha>"
head_sha: "<exact-tested-head-sha>"
changed_paths: []
callsite_inventory: "<repository path or evidence link>"
better_auth_version: "<exact installed version>"
reuse_decisions: []
tests:
  - command: "<reproducible command>"
    result: "NOT_RUN"
    evidence: "<CI link or artifact>"
acceptance:
  - requirement: "<binary condition>"
    result: "NOT_VERIFIED"
    evidence: "<exact evidence>"
blockers: []
next_stage: "E1-W02-CAPABILITY"
verified_by: null
verified_at: null
```

Never fabricate SHA values, test results, runtime observations, evidence links, reviewers or timestamps. If unknown, leave unresolved.

## 8. Change and release safety

This contract authorizes repository inspection, feature-branch source/documentation/test changes, local tests and CI, and PR creation/update within the user's established repository permissions.

It does NOT authorize:
- production Worker deployment or traffic changes;
- production secret deletion, rotation, reading or replacement;
- production environment/binding/provider setting mutation;
- production database schema/data changes;
- DNS/domain changes;
- opening public registration;
- changing account activation, verification, consent, anti-abuse or resend policy;
- modifying Better Auth Core or Payload CMS Core.

A PR may be merged only when the user-authorized merge policy applies, the PR is not draft, required review/branch rules are satisfied and every required check for the exact head SHA is successful. Never bypass branch protection, skip checks or manufacture green status.

## 9. Definition of done

This contract is complete only when:
- E0–E5 are VERIFIED/CLOSED with evidence;
- W02 is the only account-email owner;
- Better Auth native functionality is reused wherever supported by the installed version;
- W01 has no account-email implementation, dependency, route, secret binding or active callsite;
- all account-email flows pass required tests and non-production provider verification;
- documentation and CI enforce the final boundary;
- the implementation PR is eligible for merge and merged under the authorized repository workflow.

At each work-round handoff report only: completed stage(s), exact head SHA, changed paths, tests/CI evidence, unresolved blockers and next stage. Do not claim production readiness or successful deployment without corresponding separately authorized runtime evidence.


## 10. E0 repository inventory status

E0 is recorded as `VERIFIED` for repository-source inventory only. The source-backed caller/route/provider/topology map and PR #2830 reconciliation are maintained in `docs/architecture/evidence/AUTH-W02-EMAIL-OWNERSHIP-STAGES.md`. W02 already owns Better Auth email callbacks, the Resend adapter, resend budget enforcement and signature-verified webhook handling. PR #2830 contains the direct W02 SSO source implementation and W01 auth/email proxy retirement; reuse it rather than duplicating the work. Its source branch does not switch the production `sso.luckread.com` route: W01 still owns that route in checked-in Wrangler config, W02 has no public route, and PR #2830 excludes production routing/deployment. The exact-head workflow set also contains a failed W01 Homepage E2E run, so PR #2830 is not declared merge-ready. E0 does not authorize production route, provider-dashboard, secret, binding or deployment changes.
