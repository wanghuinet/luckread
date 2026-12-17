# LuckRead Auth Provider Adapter Contract

- Contract ID: AUTH-PROVIDER-ADAPTER
- Status: PROPOSED
- Version: 1.0.0
- Owner: W02 Identity
- Scope: `workers/W02-identity`, W01 identity boundary, App/H5 auth clients, Neon schema tooling, CI and deployment validation
- Baseline target: Better Auth `1.7.8` to `1.7.30`
- Effective rule: This contract must be merged to `main` before the Better Auth runtime upgrade begins.

## 1. Purpose

Make Better Auth an implementation detail behind a LuckRead-owned identity provider boundary. Future Better Auth upgrades should normally be limited to the provider adapter, dependency/tooling pins, schema compatibility work when demonstrably required, and focused tests. A provider release must not trigger broad changes to W01 business logic, App/H5 features, or unrelated Workers.

This contract reduces upgrade coupling; it does not promise that every future upgrade is a one-file change. Breaking upstream behavior, schema changes, plugin changes, or runtime incompatibilities may require additional scoped work, which must be evidenced and documented.

## 2. Authority and non-negotiable boundaries

1. W02 Identity remains the single authority for identity credentials, authentication state, and sessions.
2. W01 remains responsible for business orchestration, profile projection, and its documented API boundary. W01 must not create a second identity authority or write Better Auth credential/session tables.
3. App, H5, and other consumers use LuckRead-owned, versioned identity APIs/contracts. They must not depend on Better Auth internal types, private methods, internal database adapters, or provider-specific response shapes.
4. Better Auth is consumed as an upstream package. Do not fork it or modify Better Auth Core.
5. Do not modify Payload CMS Core. Do not use Payload's legacy auth fields as a second credential store.
6. Neon remains the persistence authority for the current W02 production configuration. Preserve existing records and migration evidence. Never drop/recreate auth tables, reset the database, or rewrite applied migration history as part of an upgrade.
7. Keep the W01/W02 service boundary, identity identifiers, session semantics, account lifecycle, AUTH-001 registration idempotency, and AUTH-013 publication/activation guarantees stable unless a separately reviewed contract change explicitly authorizes otherwise.
8. No production schema mutation, secret rotation, Worker deployment, or production cutover is authorized by this contract alone.

## 3. Target architecture

The dependency direction is:

`App / H5 / Web -> LuckRead Identity API contract -> W01/W02 boundary -> W02 provider adapter -> Better Auth -> Neon`

W02 must expose a LuckRead-owned provider port for the operations actually used by the product. The port must use LuckRead-owned input/output types and stable error codes. The provider adapter is the only production module permitted to translate Better Auth-specific APIs, plugin types, errors, cookies, and persistence semantics into that port.

The provider port must cover only required capabilities, including as applicable:

- email/password sign-up and sign-in;
- email verification creation, resend, and consumption;
- password reset;
- session lookup, refresh, and revocation;
- sign-out;
- account lifecycle and credential operations already covered by approved AUTH contracts;
- MFA operations already implemented and contracted.

Do not introduce speculative abstractions for unused upstream features.

### 3.1 Import boundary

- Direct imports from `better-auth`, `better-auth/api`, `better-auth/crypto`, `better-auth/plugins`, and other Better Auth subpaths are confined to the provider adapter and narrowly scoped provider-compatibility tests/tooling.
- Domain services, registration orchestration, publication workers, W01 clients, and application clients must not import Better Auth packages.
- If the current implementation has direct imports outside the boundary, inventory them first and migrate them in small cohesive changes without changing behavior.
- Type-only imports from upstream packages are also considered coupling and must be hidden behind LuckRead-owned types except in the adapter.
- CI must enforce the import boundary with a deterministic source scan or lint rule, including aliases and relative imports.

### 3.2 Stable contracts

The LuckRead-owned port must define:
- stable request/response DTOs;
- stable error-code mapping (never leak raw provider error messages to clients);
- cookie/header forwarding rules for W01/W02;
- session and identity identifier semantics;
- explicit null/absence behavior;
- timeout and retry policy by operation;
- idempotency and concurrency expectations;
- audit-safe diagnostics with secrets, tokens, passwords, verification URLs, and personal data redacted.

The port must not expose Better Auth's internal database adapter, internal context, hook context, plugin-specific records, or raw ORM objects.

## 4. Dependency and tooling governance

The current repository baseline found during contract preparation:
- W02 runtime dependency `better-auth` is pinned to `1.7.8`.
- W02 development CLI package `auth` is pinned to `1.7.8`.
- W02 `.github/workflows/w02-better-auth-validation.yml`, `.github/workflows/w02-deploy.yml`, `.github/workflows/neon-d1-01-w02-better-auth-schema.yml`, and schema/migration admission code contain exact-version assertions or historical references to `1.7.8`.
- The repository's migration inventory records the original Better Auth 1.7.8 schema migration as historical evidence.

Upgrade rules:
1. Runtime package, CLI package, lockfile resolution, schema generator, and test runtime must use a deliberately selected compatible version set. Do not assume package version alignment proves schema compatibility.
2. Pin exact versions. No floating ranges, unreviewed automatic upgrades, or CI installation commands that silently rewrite dependency state.
3. Use the repository's actual W02 lockfile/package-manager convention after verifying it. Do not create a second lockfile.
4. Replace stale *current-state assertions* with the approved target version, while preserving immutable historical migration IDs, checksums, and applied-prefix evidence.
5. Keep an explicit current provider version manifest or equivalent single source of truth so workflow scripts do not duplicate version literals. CI must verify all package manifests, lockfiles, CLI/runtime versions, and deployment checks against it.
6. Any new upstream package or plugin must have a documented reason, compatibility evidence, license review where relevant, and a pinned version.

## 5. Upgrade workflow

Every Better Auth upgrade must follow this sequence:

1. **Baseline** — record main SHA, current package and lockfile versions, enabled plugins, all direct upstream imports, W02/W01 routes, database adapter, Worker runtime, and relevant open PRs.
2. **Release analysis** — review official changelog and migration notes from the current version through the target. Classify each item as applicable, not applicable with evidence, or requiring investigation.
3. **Compatibility diff** — identify API/type changes, hook behavior changes, plugin changes, cookie/session behavior, database schema/index changes, CLI behavior, and Cloudflare Workers runtime changes.
4. **Adapter-only implementation** — update the provider adapter and dependency/tooling pins first. Do not mix registration redesign or unrelated feature work into this phase.
5. **Schema admission** — generate schema from the canonical configuration, compare against the current schema and applied migration history, and produce a reviewed diff. Add a forward-only migration only when the diff proves it is necessary. Never regenerate or rewrite historical applied migration artifacts in place.
6. **Automated validation** — run adapter contract tests, provider integration tests, W02 unit/integration tests, W01 boundary tests, schema checks, Worker runtime tests, and App/H5 compatibility tests.
7. **Review and merge** — publish a focused PR with exact before/after versions, affected files, changelog evidence, schema diff, test evidence, rollback strategy, and residual risks.
8. **Release gate** — deployment is a separate controlled action. A green PR does not itself authorize production database changes or deployment.
9. **Post-release verification** — verify registration, sign-in, email verification, password reset, session refresh/revocation, sign-out, MFA (if enabled), and W01/W02 projection consistency using approved non-destructive test accounts.

For future routine patch/minor upgrades, repeat this workflow. If an upstream breaking change requires broader adaptation, open a separately scoped contract change rather than silently expanding the PR.

## 6. Compatibility and regression gates

Required automated checks:

- Provider-port contract tests, including every supported operation and stable error mapping.
- Import-boundary test proving no unauthorized direct Better Auth imports.
- Registration correctness: idempotency, duplicate/concurrent requests, reservation recovery, compensation, and AUTH-001 invariants.
- Email verification: token binding, expiry, replay prevention, concurrent consumption, resend limits, provider send failure, and AUTH-013 activation/publication behavior.
- Session behavior: create, read, refresh, cookie forwarding, logout, single-session revoke, revoke-all, expiry, and cache/secondary-storage consistency where configured.
- MFA behavior and audit receipt invariants for enabled plugins.
- W01/W02 API boundary tests for headers, cookies, status codes, timeouts, retries, and error normalization.
- Neon schema generation/check and migration admission; verify no historical migration prefix or checksum changed.
- Cloudflare Workers compatibility: module initialization, cold start, isolate reuse, concurrent requests, and Neon connection/pool behavior.
- App/H5 contract compatibility against the LuckRead-owned API, without importing provider SDK internals.
- Dependency integrity: exact runtime/CLI versions, lockfile reproducibility, no duplicate incompatible provider versions.
- Security regression tests for secret/token/password/verification-link redaction.

CI must fail closed when a required test, schema artifact, lockfile, version manifest, or boundary check is missing.

## 7. Database and migration safety

- Existing Neon data is preserved.
- No destructive DDL, table recreation, data truncation, or reset is allowed.
- First compare generated schema with the current checked-in schema and a non-production rehearsal database.
- Distinguish upstream-generated core/plugin schema from W02-owned custom tables and migration history.
- Preserve already-applied migration IDs, order, checksums, and provenance. Append a new migration for a real schema change; do not rewrite the 1.7.8 historical migration to make it appear as a later version.
- Any production migration requires its own explicit authorization, backup/recovery plan, compatibility review, and postflight evidence.

## 8. Rollback and failure handling

- Dependency rollback must restore the previous exact package and lockfile state.
- Adapter changes must remain isolated enough to revert without reverting unrelated business changes.
- Database changes must be forward/backward compatible where feasible; if not, provide an explicit recovery plan before admission.
- Do not claim rollback safety for irreversible schema changes without tested evidence.
- A failed upgrade must not invalidate existing sessions, alter user credentials, delete pending identities, or corrupt registration envelopes.
- Do not expose provider internals or sensitive diagnostic data in client responses or logs.

## 9. Scope for the initial 1.7.8 -> 1.7.30 upgrade

The initial upgrade is a compatibility and isolation phase, not the registration-system redesign.

It must specifically investigate:
- Better Auth 1.7.21 verification-email hook behavior: do not rely on throwing from `sendVerificationEmail` to reject sign-up; use the supported pre-create validation hook if rejection is required.
- Better Auth 1.7.22 Cloudflare Workers verification-value consumption and initialization/cold-start behavior.
- Better Auth 1.7.29 nullable verification adapter return values and all custom callers/hooks that may assume a non-null result.
- Better Auth 1.7.30 verification/OTP behavior when secondary storage is configured, and any enabled plugin behavior.
- Session revocation/cache consistency fixes across the intervening releases.
- Runtime and CLI schema output differences, including index names, defaults, nullable columns, and plugin tables.
- Compatibility of `@better-auth/utils` and any other direct Better Auth companion dependency with the target version.
- Whether App uses `@better-auth/expo` or other Better Auth client packages; verify actual manifests before changing anything.

The target version must be re-confirmed against the official release at implementation time. Do not assume 1.7.30 remains the latest or that a later release is automatically safe.

## 10. Explicit exclusions

This contract does not authorize:
- registration anti-automation implementation (WAF, Turnstile, adaptive risk scoring, mail budgets);
- a redesign of the AUTH-001 registration state machine;
- modification of Better Auth Core or Payload CMS Core;
- changes to unrelated Workers or products;
- production Neon schema mutation or data cleanup;
- production Worker deployment, DNS, secrets, or Cloudflare security-rule changes.

Registration security refactoring begins only after the provider upgrade has passed its own compatibility gates and this contract's implementation baseline is merged.

## 11. Completion criteria

Status values: `OPEN`, `IN_PROGRESS`, `BLOCKED`, `FIXED`, `VERIFIED`, `CLOSED`.

The initial adapter architecture is accepted only when:
- the contract is merged to main;
- the actual Better Auth import inventory and dependency graph are recorded;
- the provider port and adapter boundary are implemented and enforced by CI;
- target-version runtime/CLI/lockfile pins are consistent;
- schema differences are reviewed and historical migration evidence remains unchanged;
- all required compatibility and regression gates pass;
- the focused upgrade PR is reviewed and merged;
- production release remains separately gated.

Acceptance outcomes: `ACCEPTED`, `ACCEPTED_WITH_RISKS`, or `REJECTED`. Never claim zero vulnerabilities or universal future compatibility.
