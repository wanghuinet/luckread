# Better Auth Official Plugin Adoption Contract

- Contract ID: AUTH-BETTER-AUTH-OFFICIAL-PLUGIN-ADOPTION
- Status: PROPOSED
- Version: 1.0.0
- Owner: W02 Identity
- Scope: `workers/W02-identity`, directly required W01 client integration, W02 PostgreSQL schema/migrations, tests, CI and deployment admission
- Baseline observed on 2026-12-26: `better-auth` and `auth` are pinned to `1.7.30` in `workers/W02-identity/package.json`.
- Authority: W02 remains the only identity authority. Better Auth remains the upstream implementation. LuckRead must not fork or modify Better Auth Core.

## 1. Purpose

Adopt useful Better Auth official plugins with the smallest possible LuckRead-owned code surface. Prefer official plugins, official APIs, generated schemas and supported migration paths over custom authentication implementations.

This is an AI-executable, sequential contract. An implementation agent must inspect the current `main`, this contract, the pinned package/lockfile, the exact installed package exports/types, existing runtime configuration, schema and tests before each phase. Do not infer support from the latest online documentation alone.

The contract authorizes repository implementation and PR creation within the scope below. It does not authorize production secret changes, remote database mutation, DNS changes, or Worker deployment. Those require their existing release controls.

## 2. Non-negotiable architecture

1. W02 is the sole authority for user identity, credentials, sessions, account state and lifecycle.
2. Do not create a second identity database, authentication service, password store, session authority or parallel account model.
3. Do not modify Better Auth Core, Payload CMS Core, or Better Auth package source.
4. Use the exact official plugin/API compatible with the pinned Better Auth version. If a desired plugin is absent or incompatible, first evaluate a minimal supported Better Auth version upgrade in a separate, isolated dependency PR. Do not recreate the plugin in LuckRead.
5. Keep LuckRead-specific policy as a thin adapter/hook only where the official plugin has no supported extension point or where existing security guarantees require it.
6. Do not remove custom security controls merely because a plugin has a similar name. Prove functional and security equivalence first.
7. Existing registration, email verification, password reset, MFA, account-state, rate-limit, audit and session-revocation behavior must remain regression-protected. They are not to be rewritten as part of plugin adoption.
8. No plugin is considered enabled merely because its package export exists or a dependency is installed. Runtime configuration, schema, tests and deployment readiness must all be proven.
9. Never add a second implementation of a capability already owned by Better Auth or an existing LuckRead authoritative service.
10. W01 remains a thin consumer/transport/content boundary. It must not become an identity authority.

## 3. Plugin adoption policy

### 3.1 Adopt in the initial core sequence

| Capability | Official capability to verify | Decision | Constraints |
|---|---|---|---|
| Passkey | Better Auth Passkey plugin and supported client APIs | Adopt first | Use official WebAuthn/passkey implementation; preserve account binding, origin/RP ID validation, challenge expiry and recovery protections. No custom WebAuthn protocol implementation. |
| Have I Been Pwned | Official password breach-check plugin, if exported by the pinned version | Adopt after compatibility proof | Integrate at the supported password validation point. Do not transmit plaintext passwords to LuckRead logs or custom telemetry. Preserve current password length/policy. |
| Admin | Official Admin plugin | Evaluate, do not blindly enable | It may provide admin roles/ban/impersonation primitives but does not replace LuckRead L0-L8 authorization, CASL/business permissions or audited operator workflows. Enable only after explicit role mapping and privilege-boundary tests. |
| Multi Session | Official Multi Session plugin | Adopt after session contract review | Use official session management; preserve W02 session revocation, account-state checks, device/session limits and existing session API semantics. Do not introduce a parallel session store. |
| OAuth 2.1 Provider | Official OAuth/OIDC provider capability (verify exact export/name in pinned package) | Strategic priority | W02 acts as the authorization server so first-party and approved third-party apps can sign in with LuckRead. Require authorization-code flow with PKCE, exact redirect URI matching, state/nonce, issuer/audience validation, token expiry/rotation/revocation, scopes and client registration controls. No implicit or password grant. |

### 3.2 Conditional capabilities

| Capability | Decision | Activation condition |
|---|---|---|
| Generic OAuth | Defer until provider list and account-linking policy are approved | Add selected upstream identity providers through the official plugin/API. Define verified-email policy, linking/unlinking, collision handling and account takeover protections. |
| Magic Link | Optional, defer | Product requirement exists and email deliverability/abuse controls are verified. Reuse current email provider and budget controls. |
| Email OTP | Optional, defer | Product requirement exists; avoid duplicating email verification and recovery flows. |
| Phone Number | Defer | Product requirement, SMS provider, spend limits, anti-SIM-swap/rate-limit controls and privacy policy are approved. |
| Organization | Enterprise phase | Multi-tenant product model, organization ownership, membership lifecycle and tenant isolation are designed. Do not use it as a substitute for current L0-L8 roles. |
| SSO | Enterprise phase | Customer-managed OIDC/SAML identity federation is required. Distinct from LuckRead acting as OAuth/OIDC provider. |
| SCIM | Enterprise phase | Organization lifecycle and enterprise provisioning are implemented first. |
| API Key | Open platform phase | Developer application registry, scopes, quotas, rotation, revocation and audit model are approved. |
| Device Authorization | Device ecosystem phase | A real constrained-input device use case exists; enforce short user codes, polling intervals and device approval UX. |
| MCP | Agent ecosystem phase | Explicit agent authorization, delegated scopes, consent, token audience and revocation are designed. |

### 3.3 Keep existing implementation; do not duplicate

- Captcha: retain the existing LuckRead Turnstile Siteverify flow. Do not add the Better Auth Captcha plugin unless an evidence-based migration proves it can replace the current flow without weakening registration/login abuse controls. No parallel CAPTCHA checks.
- Username: retain the existing thin wrapper around the official Username plugin only for LuckRead-specific constraints. Remove wrapper logic only when tests prove it is redundant.
- Two Factor: retain the official Better Auth Two Factor plugin and LuckRead-specific replay prevention, account-state checks, durable audit receipts and recovery safeguards. Do not replace the plugin or delete these guarantees.
- Bearer: retain only where required by existing internal service/API contracts; do not introduce another token authority.
- Email/password, email verification and password reset: keep the currently working Better Auth implementation and existing mail provider integration. Plugin adoption must not reopen or rewrite the completed registration flow.

## 4. Required execution sequence

Each phase is one coherent implementation PR (or a tightly coupled pair only when dependency/schema generation requires it). Complete and verify a phase before starting the next. Do not bundle unrelated plugins into one oversized PR.

### Phase 0 — Compatibility and baseline lock

1. Read the latest protected `main`, this contract, W02 Better Auth configuration, package manifest, lockfile, generated schema config, PostgreSQL migrations, runtime composition and tests.
2. Confirm exact plugin exports, server/client APIs, peer dependencies, migration requirements and documented configuration against the installed `1.7.30` package itself.
3. Record official docs and package-source evidence, separating current-doc claims from pinned-version proof.
4. Inventory existing custom code that overlaps each candidate plugin; classify KEEP / THIN ADAPTER / REPLACE / DEFER.
5. Capture baseline test commands and current CI status.
6. Produce a compatibility matrix. Do not change runtime behavior in this phase.

**Exit criteria:** all candidate decisions are evidence-backed; unsupported capabilities are explicitly deferred or assigned a separately reviewed official-version upgrade path.

### Phase 1 — Passkey

1. Enable only the official Passkey plugin supported by the pinned version (or first complete a separate version-upgrade PR if required).
2. Add only the official client integration required by current app/web platforms.
3. Configure RP ID, allowed origins, challenge storage/expiry and credential lifecycle using supported configuration.
4. Generate/inspect the Better Auth schema using the pinned CLI; add the smallest required PostgreSQL migration through the existing W02 migration workflow.
5. Add tests for enrollment, assertion, invalid origin, expired/replayed challenge, duplicate credential, credential removal, session issuance, suspended/pending account denial and account recovery.
6. Preserve email/password login as fallback. Do not require passkeys for existing users.

**Exit criteria:** official plugin path is active and tested; no custom WebAuthn protocol code; schema rehearsal and all required CI pass.

### Phase 2 — Password breach protection

1. Enable the official Have I Been Pwned plugin only if present and supported in the pinned version.
2. Confirm the plugin's actual query/privacy behavior, timeout/failure semantics and supported password-validation integration.
3. Ensure fail-open/fail-closed behavior is an explicit security decision; do not silently weaken password creation or change flows.
4. Add tests for known compromised password, clean password, provider/network failure, rate limits and log redaction.
5. Preserve existing password length and strength policy.

**Exit criteria:** official implementation is used without custom breach-database code or plaintext password logging.

### Phase 3 — Session capability consolidation

1. Review the official Multi Session plugin against W02's current session APIs, revocation stores, account-state hooks and W01 session client.
2. Adopt official capability only where it removes duplicate code without losing existing invariants.
3. Keep one authoritative session store and one W02 session authority.
4. Test concurrent sessions, per-device listing, session revoke, logout, password reset revocation, account suspension, expiry and stale-client behavior.
5. Delete redundant custom code only after replacement tests prove parity and references are removed.

**Exit criteria:** one session authority, official implementation for supported features, all existing revocation and account-state guarantees preserved.

### Phase 4 — OAuth 2.1 / OIDC Provider for first-party apps

1. Verify the exact official provider plugin/API and protocol support in the pinned version. If unavailable, prepare a separate minimal Better Auth version upgrade; do not write a custom OAuth server.
2. Make W02 the issuer/authorization server. Use a dedicated public origin such as `https://sso.luckread.com` only after DNS, TLS, runtime routing and deployment configuration are reviewed.
3. Register first-party clients explicitly. Store client metadata/secrets safely; public native clients must use PKCE and must not embed client secrets.
4. Require Authorization Code + PKCE (S256); exact redirect URI matching; state and nonce validation; issuer/audience checks; narrow scopes; short-lived access tokens; refresh-token rotation/reuse detection where supported; revocation and logout semantics.
5. Do not enable implicit grant, resource-owner password grant, wildcard redirects or arbitrary dynamic client registration.
6. Add a minimal relying-party integration example and integration tests for one first-party app. Other apps must consume OIDC metadata/discovery and standard endpoints, not W02 private routes.
7. Keep LuckRead identity IDs stable. Never create duplicate accounts when a user signs into another app.

**Exit criteria:** a separate test client completes OIDC login through W02; token validation, PKCE, redirect restrictions, consent/scopes, revocation and account-state enforcement pass. No custom protocol implementation.

### Phase 5 — Admin plugin boundary

1. Map official Admin plugin primitives to existing LuckRead operator roles and L0-L8 model.
2. Explicitly deny privilege escalation between Better Auth admin flags and business authorization.
3. Disable or restrict impersonation unless a separately approved audited workflow exists.
4. Enable only the required official features; add audit and authorization tests.
5. If there is no safe one-to-one mapping, leave the plugin disabled and document the reason.

**Exit criteria:** official Admin capability cannot bypass LuckRead authorization or audit requirements.

### Phase 6 — Optional and enterprise capabilities

Implement Generic OAuth, Magic Link, Email OTP, Phone Number, Organization, SSO, SCIM, API Key, Device Authorization and MCP only when their activation conditions in section 3.2 are met. Each capability requires its own small contract amendment/phase, version compatibility proof, threat model, schema review and tests. No speculative installation.

## 5. Dependency upgrade policy

1. Keep `better-auth` and `auth` CLI versions aligned and pinned to the same approved version.
2. Never use a floating range such as `latest`, `*` or an unpinned dependency.
3. If an official plugin requires a newer version, create a separate dependency-upgrade PR first. Include changelog/release-note review, API/type changes, generated schema diff, migration plan, regression tests and rollback notes.
4. Do not combine a major/minor dependency upgrade with multiple plugin activations.
5. Upgrade only to a version that supports the required plugin and the current runtime; do not upgrade merely to chase the newest release.
6. Commit lockfile changes and prove clean install, schema generation/check and all affected tests.

## 6. AI execution protocol

At the start of every phase, the agent MUST:

1. Read the latest `main` SHA and confirm the contract is present and active.
2. Inspect current implementation and all callers before editing.
3. Search for existing official APIs, wrappers, custom routes, migrations and tests.
4. Produce a short evidence-based change map: files to change, files to remove, migration impact, security invariants and exact tests.
5. Implement the phase end-to-end; do not stop at a plan or checklist.
6. Run focused tests, package typecheck/lint, Better Auth schema check/generation, PostgreSQL migration rehearsal and relevant full CI.
7. Review the final diff for duplicated logic, dead code, secrets, unsafe defaults and unrelated changes.
8. Open a PR with evidence, changed files, test results, migration notes and explicit non-goals.
9. Wait for all required CI checks to pass before merge. Merge only the phase PR; then re-read latest `main` before proceeding.

If a required official capability cannot be verified, stop that capability, document the blocker and continue only with independent safe work. Never fabricate support or substitute a home-grown implementation.

## 7. Global regression and security gates

Every phase must preserve and test, where relevant:

- sign-up, email verification, resend verification, sign-in, password reset and email delivery;
- MFA enrollment, TOTP, backup codes, replay rejection and durable audit receipts;
- username uniqueness and canonicalization;
- account pending/active/suspended/blocked state enforcement;
- session issuance, expiry, revocation and password-reset revocation;
- registration/login abuse controls, Turnstile and rate limits;
- W01 author-ID-only linkage and W02 identity authority;
- no credentials, tokens, secrets, plaintext passwords or personal data in logs;
- no unapproved production DB mutation, secret changes or deployment.

A passing unit test alone is not sufficient for VERIFIED. Required schema, runtime rehearsal, integration tests and CI evidence must be recorded.

## 8. Completion evidence

For each phase, record:

- merged PR and merge commit SHA;
- Better Auth version and exact official plugin/API exports used;
- official documentation and pinned-package evidence;
- migration/schema generation and PostgreSQL rehearsal results;
- tests and CI run links;
- custom code removed and why removal is safe;
- custom code retained and the invariant it protects;
- deployment/configuration steps still outstanding;
- rollback procedure and known limitations.

## 9. Explicit non-goals

- Rewriting or reopening the completed registration and email-verification system.
- Replacing the current email provider.
- Replacing Turnstile with a second CAPTCHA mechanism.
- Building a custom OAuth/OIDC authorization server.
- Building a custom WebAuthn/passkey protocol implementation.
- Replacing LuckRead L0-L8 permissions with Better Auth Admin.
- Enabling enterprise SSO/SCIM before enterprise organization requirements exist.
- Installing every Better Auth plugin simply because it exists.
- Production deployment or remote schema mutation as an implicit consequence of merging code.
