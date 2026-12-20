# LuckRead Open Platform Implementation Contract v1.1

> Status: **REVIEWED CONTRACT / IMPLEMENTATION NOT YET AUTHORIZED**
>
> Supersedes: `docs/70-OPEN-PLATFORM-DEVELOPER-APPS-MINIAPPS-GAMES-CONTRACT-v1.0.md`
>
> Baseline reviewed: `main@db66cfa2f180ca335044a5526c9790fa220c2d7b` (2026-12-20)
>
> Scope: W01, W02, W03, W05, W06, W08, W10, W12 boundary, and all five database domains. W09/W11 are inspected only where their canonical D1-03/D1-05 ownership affects this contract.

## 1. Contract purpose and binding rules

LuckRead Open Platform exposes stable, permissioned APIs to third-party web apps, mobile apps, WeChat mini programs, HTML5 games, and approved integrations. It is an API and developer ecosystem, not a second social platform, identity provider, content store, commerce ledger, game backend, or unrestricted plugin runtime.

This contract is binding for implementation planning and acceptance. Code changes must follow the current repository contracts and source-of-truth ownership. A directory name, API route, SDK, or service binding does not create domain authority.

**Frozen platform constraints**

- Keep the existing 12-Worker topology and five logical database domains.
- Add **zero** Workers, databases, Queues, or Service Bindings.
- Reuse existing Service Bindings and existing Queue/Workflow infrastructure only where an actual compatible path exists.
- Do not modify Payload Core or bypass its supported extension points.
- Do not grant third parties direct D1/Neon, R2, Queue, Durable Object, Cache, Hyperdrive, or internal Worker access.
- APP/H5/PC and third-party clients enter through W01 public API contracts. Domain writes terminate at the authoritative Worker.
- W02 remains the only user/API-client identity and OAuth credential authority. W08 remains the existing CASL policy evaluator. No second identity or authorization system.
- No production DDL, production credential activation, production OAuth issuer activation, real billing, or production cutover is authorized by this document.

## 2. Source baseline and actual code review

### 2.1 Review method and limitations

The review inspected the recursive Git tree, canonical Worker Master, relevant Worker manifests/configurations, representative runtime/transport/authz files, test inventories, migration inventories, OpenAPI contracts, and current five-Neon-target audit artifacts at the baseline SHA above.

This is a **static source and contract review**. Tests were inventoried but were not executed in this review session. Runtime deployment, production secrets, live OAuth flows, and production database state were not changed. Counts below are repository-tree inventory counts, not test-pass claims.

Open PR at review time: **#2649**, head `aedaa7fd8ddc13fbb3ee4e56b693cb5288600616`, base `main` at the reviewed SHA. Its W02 registration work is not counted as merged main functionality in this review.

### 2.2 Worker findings

| Worker | Main source evidence | Inventory | Open Platform finding |
|---|---|---:|---|
| W01 | `workers/W01-payload/src/app/api/v1/`, `content/w03-content-client.ts`, `wrangler.jsonc`, `contracts/openapi/v1/openapi.yaml` | 623 files / 181 test files / 19 migration or schema artifacts | Existing public API ingress, Next/Payload runtime, canonical `/v1` OpenAPI contract and domain Service Bindings. It already has W02, W03, W05, W06, W07, W08 and W11 bindings. No W10 or W12 binding. No developer-app API surface was found in the inspected public route inventory. **Reuse as gateway and developer console host; do not make it the OAuth or domain-data owner.** |
| W02 | `workers/W02-identity/src/auth/better-auth.ts`, `src/auth/identity-provider.ts`, `src/authz/authorization-decision.ts`, `src/index.ts` | 189 files / 41 test files / 30 migration/schema artifacts | Better Auth 1.7.30, PostgreSQL runtime, session/MFA/registration and authorization subject model already includes `API_CLIENT`. Current Better Auth config imports bearer and two-factor plugins; OAuth Provider plugin is not currently installed or wired. **Correct owner for OAuth 2.1/OIDC, API client identity, credentials, grants, consent and revocation.** |
| W03 | `workers/W03-content/src/index.ts`, `content-runtime.ts`, `wrangler.jsonc` | 108 files / 43 test files / 20 migration/schema artifacts | Content authority, PostgreSQL stores, versioning, access modes and W07 entitlement checks exist. W01 delegates content operations to W03. **Expose only approved content DTOs and operations through W01; never let an app query W03 storage directly.** |
| W05 | `workers/W05-social/src/index.ts`, `follow-runtime.ts`, messaging/outbox modules and `wrangler.jsonc` | 262 files / 89 test files / 25 migration/schema artifacts | Mature existing social graph, interactions, messaging, notifications, PostgreSQL stores, outbox and delivery workflows. D1-02 is its primary business domain; its D1-03 access is explicitly narrow and delegated. **Expose selected social operations through W01; do not create a second social API or broaden W05 D1-03 writes.** |
| W06 | `workers/W06-governance/src/index.ts`, `audit-event.ts`, moderation and review stores | 79 files / 24 test files / 16 migration/schema artifacts | Governance, moderation and review execution exists. W06 constructs audit events and consumes existing events; canonical AuditEvent persistence is W09-owned, not a new W06-owned database. **Use W06 for app trust/review decisions and security/audit policy; route append-only audit persistence through the existing W09-owned boundary.** |
| W08 | `workers/W08-creator/src/authz/casl-policy.ts`, `src/neon/runtime.ts`, `src/index.ts` | 46 files / 15 test files / 7 migration/schema artifacts | CASL 7.1.1 is already integrated; Organization/OrgMembership and scoped role layers exist, with W02 Service Binding for role authority. **Reuse existing CASL and organization membership to authorize developer-team management; do not add OpenFGA or a parallel RBAC engine.** |
| W10 | `workers/W10-async/src/index.ts`, `membership-renewal-workflow.ts`, `event-envelope.ts`, `retry-policy.ts`, `wrangler.jsonc` | 31 files / 10 test files / 2 migration/schema artifacts | Existing Workflow orchestration, event-envelope validation, retry classification and idempotency primitives exist. Its current Service Binding is W07; its current Workflow is membership renewal. It has no W12 binding and no generic webhook-delivery implementation. **Reuse orchestration/retry primitives only; do not claim webhook delivery is operational until a valid existing invocation path is proven.** |
| W12 | `workers/W12-external-developer-integration/README.md` | 1 file / no source tests / no migration / no Worker config found | Canonical responsibility is External Developer / Integration Execution, Primary Task is None, and there is no default business D1 authority. The directory is a responsibility placeholder, not a working integration runtime. No W01→W12 or W10→W12 Service Binding is present in the inspected configs. **Implementation is missing; runtime activation is blocked by the frozen transport constraint.** |

### 2.3 Cross-cutting code findings

1. W01 is already the public API ingress and has an OpenAPI 3.1.0 contract. The existing OpenAPI reconciliation checker is explicitly preliminary: it does not prove runtime wiring, DTO/entity alignment, authorization behavior, or acceptance evidence. New Open Platform operations must enter the canonical OpenAPI inventory and pass semantic/runtime checks, not be added as undocumented routes.
2. W02 is already the only identity authority and exposes `API_CLIENT` as an authorization subject type. Better Auth OAuth Provider is a compatible reuse candidate, not an installed dependency. Compatibility with the pinned Better Auth 1.7.30 version, generated schema, Cloudflare runtime and current session/MFA hooks must be proven before adoption.
3. W08 already supplies the policy engine. Token scopes and CASL resource decisions are separate checks: OAuth scope does not replace resource ownership, organization membership, account-state, entitlement, moderation, or business-state checks.
4. W06's audit-event constructor is not the AuditEvent persistence owner. W09's README and D1-03 schema artifacts define W09 as the canonical AuditEvent/NotificationPushEndpoint owner. Do not create a second audit store in W06 or W12.
5. W10's event envelope and retry policy are useful primitives, but its current deployment configuration does not prove a general outbound integration path.
6. W12 has no source code or deployment configuration at this baseline. A README is not an implementation, and physical shell provisioning is not feature delivery.

## 3. Five database-domain review and ownership

The latest committed read-only target audit available in the repository is observed **2026-12-18**. It is evidence about those observed Neon targets, not a fresh live query performed by this contract commit.

| Domain | Current target / canonical owners | Evidence status in main | Open Platform rule |
|---|---|---|---|
| D1-01 | `luckread`; W01, W02, W07, W08 | 64 public base tables; migration ledger 31 rows. Audit status: `READ_ONLY_CURRENT_TARGET_AUDIT_BLOCKED_D1_01_TWO_UNAPPLIED_MANIFEST_MIGRATIONS`. Missing manifest entries: W02 username redirect eligibility and W01 AUTH-001 stale-reservation lease fencing. Schema is present; runtime cutover remains pending. | **W02 owns DeveloperApp/API_CLIENT/OAuth state here.** Add schema only after local PostgreSQL 18 rehearsal and migration-manifest reconciliation. Do not apply production DDL or use this as permission to cut over. |
| D1-02 | `luckreadpro`; W03 and W05 | 35 public base tables; migration ledger 12 rows; current-target audit reports no missing manifest migrations. Combined W03/W05 PostgreSQL schema contract is remote-schema-applied; runtime cutover remains pending. | No Open Platform registry tables. Content stays W03-owned and social stays W05-owned. Cross-domain IDs remain opaque; no cross-domain foreign keys. |
| D1-03 | `luckread_governance`; W06, W09, W10, W11 | Current-target audit reports 28 tables and 7 ledger rows; the bootstrap contract still labels the current target partial and D1-03 domain cutover blocked. W10 execution schema is source-admitted/local-rehearsal evidence, while runtime binding is not admitted. | W06 review/audit decision logic, W09 AuditEvent/platform persistence, W10 execution metadata, W11 analytics retain their separate ownership. Do not place DeveloperApp/OAuth source-of-truth here or assume webhook dispatch is ready. |
| D1-04 | `luckread_finance`; W07 | 30 public base tables; migration ledger 12 rows; schema-only remote apply evidence exists; runtime cutover remains pending. | No Open Platform payment ledger, wallet, billing or entitlement duplication. Any future paid API plan must call the W07 commerce authority under a separate approved contract. |
| D1-05 | `allluck`; W11 | Current target is empty: 0 public base tables and 0 migration ledger rows. Analytics schema remains deferred and remote schema application is false. | Usage analytics is a derived, non-authoritative feature. Do not block OAuth/API availability on D1-05; do not store authoritative quotas or app state here. |

### 3.1 Domain decisions

- Developer App and OAuth client identity are security identities. Their canonical persistence belongs to W02/D1-01, not W12, W01, W06, or a new database.
- Developer teams reuse existing W08 Organization/OrgMembership and W02 role-assignment authority. Do not create a parallel developer organization/member table unless a reviewed entity gap proves unavoidable.
- App review outcomes are decided through W06 governance controls; app lifecycle state remains on the W02-owned DeveloperApp/OAuth-client record. Audit facts flow through the existing W06→W09 append-only AuditEvent path.
- Content and social API requests remain in W03/D1-02 and W05/D1-02 respectively.
- W10 owns only execution metadata and orchestration. It never owns the domain mutation performed by W02/W03/W05/W06.
- W11/D1-05 receives derived usage events only after its ingestion/runtime admission is proven.
- No D1-03 or D1-05 schema change is authorized by this contract. Any required migration must be separately source-admitted and locally rehearsed before a production decision.

## 4. Mature project reuse plan

Reuse is preferred over rebuilding. Reuse is bounded to the stated component; no project below may replace a canonical LuckRead Worker or create a second source of truth.

| Project | License / current status | Reuse in LuckRead | Explicit non-use |
|---|---|---|---|
| [Better Auth](https://github.com/better-auth/better-auth) + [OAuth 2.1 Provider plugin](https://better-auth.com/docs/plugins/oauth-provider) | Better Auth repository is MIT. W02 currently pins Better Auth 1.7.30; `@better-auth/oauth-provider` is not yet installed. | Preferred OAuth 2.1/OIDC implementation inside W02: authorization code + PKCE S256, client credentials where policy allows, refresh rotation, consent, client management, revocation/introspection and discovery metadata. Pin a compatible plugin version and generate/rehearse its schema before adoption. | Do not deploy ORY Hydra or another identity authority. Do not enable anonymous dynamic client registration by default. |
| [CASL](https://github.com/stalniy/casl) | Already installed in W08 as `@casl/ability 7.1.1`. | Reuse current W08 policy evaluator, organization scope and role-layer resolution. Extend existing policy contracts only for explicitly admitted Open Platform actions. | No OpenFGA duplicate, no app-side authorization, no scope-only authorization. |
| [Hey API](https://github.com/hey-api/hey-api) | MIT. | Generate TypeScript SDK clients, DTO types and validators from the admitted OpenAPI contract. Generate core, web, mini-program and game adapters from one versioned source where the target runtime supports them. | Do not hand-maintain several divergent API clients or generate SDKs from undocumented runtime routes. |
| [Scalar](https://github.com/scalar/scalar) | MIT. | Developer-facing interactive API reference rendered from the canonical OpenAPI documents. | Do not introduce a separate documentation backend or expose internal Worker endpoints. |
| [Svix Webhooks](https://github.com/svix/svix-webhooks) | MIT repository. | Reuse its documented delivery semantics, signing/verification conventions, idempotency, retry and observability design; use its compatible client utilities only after dependency/API/license review. | Do not deploy the standalone Svix server: it would introduce a separate service and infrastructure outside the frozen topology. |
| [Taro](https://github.com/NervJS/taro) | MIT. | Preferred client-side cross-platform adapter for WeChat mini programs and other supported mini-program targets. Taro clients call LuckRead public APIs only. | Taro is not an API gateway, auth server, app registry or sandbox security boundary. |
| [Playgama Bridge](https://github.com/Playgama/bridge) | LGPL-3.0-or-later. | Optional HTML5 game platform adapter after a separate license/compliance check; keep it isolated as a replaceable client adapter. | Not a mandatory core dependency; do not copy or statically merge its source into proprietary server code without legal review. |

**Rejected duplication candidates:** Backstage as a second developer portal platform, Gravitee as a second API gateway/management plane, ORY Hydra as a second OAuth authority, OpenFGA as a second authorization engine, Nakama as a second player/game backend, and a self-hosted Svix service. W01/W02/W08/W10 already provide the appropriate ownership boundaries or are the intended extension points.

## 5. Module boundaries and implementation responsibilities

| Module | Primary owner | Responsibilities | Must not own |
|---|---|---|---|
| Developer Console and public API | W01 | Developer UI; public `/v1/developer/*` routes; stable DTOs; API versioning; request validation; gateway-level app quota/rate-limit enforcement; proxy to authoritative Workers through existing bindings. | OAuth token issuance, client secrets, app database writes, content/social/commerce truth, direct DB access. |
| Developer/App identity and OAuth | W02 | Developer user/API_CLIENT identity; OAuth clients; grants, consent, tokens, refresh rotation, introspection/revocation; app/environment metadata persistence; app lifecycle state. | Payload users/media, content/social data, review/audit decision policy, public domain API gateway. |
| Content API adapter/authority | W03 | Content DTOs, content ownership/access checks, published content reads and authorized writes. | Developer client registry, OAuth token issuance, social graph. |
| Social API adapter/authority | W05 | Follow, like, comment, repost, messaging and notification operations under the existing social contracts. | App credentials, OAuth scopes, W09 D1-03 general state. |
| Trust, review and audit decision | W06 | App submission review, security/privacy/content-policy review, approve/reject/suspend/revoke decision workflow, abuse escalation and audit-event construction. Persist audit facts through the existing W09-owned append-only path. | OAuth client persistence, app registry source of truth, new audit store, app credentials. |
| Organization and authorization | W08 + W02 | W08 checks Organization/OrgMembership and CASL resource/action policies; W02 remains role-assignment and identity authority. | OAuth client/token persistence, duplicate developer-team membership tables, a second policy engine. |
| Async orchestration | W10 | Existing Workflow/job orchestration, retries, deduplication, event-envelope validation and delivery state where the approved runtime path exists. | Domain business mutations, policy decisions, app registry, credentials or independent Queue infrastructure. |
| External integration adapter | W12 | Provider-neutral adapter contracts, outbound request hardening, webhook payload adaptation and provider-specific integration modules after transport admission. | Identity, OAuth, app registry, domain persistence, unrestricted network access, default DB access. |

### 5.1 W12 runtime gate — explicit blocker

At the reviewed main SHA, W12 contains only a README and no `wrangler.jsonc`, entrypoint, source module, tests, migrations or W01/W10 Service Binding. W01's current config does not bind W10 or W12; W10's current config binds W07 only.

Therefore:

1. W12 source-level adapter contracts and isolated tests may be implemented in its canonical directory.
2. No production webhook dispatcher or external integration may be marked operational until an invocation path using **already-approved** infrastructure is demonstrated end-to-end.
3. No hidden fetch to internal Worker hostnames, public-route loopback, new Queue, new Service Binding or new Worker is permitted as a workaround.
4. If no valid existing path can invoke W12, the implementation must stop at `BLOCKED / NOT DEPLOYABLE` and submit a narrowly scoped architecture change-control request. This contract itself does not authorize that change.

## 6. Public API and OAuth interface contract

### 6.1 Canonical public API

Base URL: `https://api.luckread.com/v1`.

All external app calls enter W01. Public responses use the existing canonical error envelope, request ID, opaque cursor pagination, idempotency conventions and cache authorization invariants. Internal `/internal/*` routes are never exposed as public APIs.

Initial developer operations:

| Method and path | Purpose | Authentication / authorization | Owner |
|---|---|---|---|
| `POST /developer/apps` | Create a DRAFT app | W02 user session; W08 organization membership if an organization is selected | W01 ingress → W02 |
| `GET /developer/apps` | List apps owned by caller/authorized organization | W02 principal + W08 scope check | W01 → W02 |
| `GET /developer/apps/{appId}` | Read app metadata and lifecycle | Owner/team role | W01 → W02 |
| `PATCH /developer/apps/{appId}` | Update editable metadata and requested scopes | Owner/team role; optimistic concurrency | W01 → W02 |
| `POST /developer/apps/{appId}/submit` | Submit app for review | Owner/team role; idempotency key | W01 → W02, W06 review |
| `POST /developer/apps/{appId}/suspend` | Owner-requested emergency suspension | Owner/team role; audited | W01 → W02, W06 audit |
| `POST /developer/apps/{appId}/credentials/rotate` | Rotate a confidential client credential | Owner/team role + recent re-authentication/MFA where required | W01 → W02 |
| `GET /developer/apps/{appId}/usage` | Read derived usage once W11 ingestion is admitted | Owner/team role | W01 → W11; initially may return `NOT_READY` |
| `GET /openapi.json` | Download admitted public API contract | Public | W01 |
| `GET /developer/docs` | Scalar API reference | Public | W01 |

The following webhook management operations are contract-defined but **not enabled** until §5.1 transport and secret-delivery gates pass:

- `POST /developer/apps/{appId}/webhooks`
- `PATCH /developer/apps/{appId}/webhooks/{endpointId}`
- `DELETE /developer/apps/{appId}/webhooks/{endpointId}`
- `GET /developer/apps/{appId}/webhooks/{endpointId}/deliveries`
- `POST /developer/apps/{appId}/webhooks/{endpointId}/rotate-secret`

### 6.2 OAuth 2.1 / OIDC

Canonical issuer host: `https://sso.luckread.com`; the exact issuer path and discovery URLs must be pinned by W02 integration tests against the configured Better Auth base path before publication.

Required standards and behavior:

- Authorization Code grant with PKCE S256 for user-delegated browser, native, mini-program and game clients.
- Client Credentials grant only for approved confidential server-to-server apps and a restricted machine scope set.
- Rotating refresh tokens; revocation and introspection.
- Exact redirect URI matching; HTTPS in production; loopback exceptions only for native local development under explicit policy.
- Resource/audience binding; tokens are not accepted by a different API audience.
- Short access-token lifetime, bounded refresh-token lifetime, revocation propagation and no token values in logs.
- Public clients receive no client secret and must use PKCE.
- Confidential client secrets are shown once, stored only in protected form, rotatable and immediately revocable.
- User consent is recorded per user/client/scope set. Scope expansion requires renewed consent.
- Implicit and resource-owner-password grants are prohibited.
- Dynamic client registration is disabled for anonymous callers. Initial release uses authenticated developer app creation and reviewed client registration.
- OpenID scopes and profile claims are minimized; private profile, moderation, financial, risk and messaging data are not exposed by default.

Initial scope vocabulary (every scope must map to a real API operation and policy entry):

- `user.profile.read`
- `content.read`, `content.write`
- `media.read`, `media.upload`
- `social.read`, `social.write`
- `notifications.read`
- `creator.read`, `creator.write`
- `organization.read`, `organization.manage`
- `analytics.read`

Commerce/payment write scopes are excluded from the initial public grant set. Read-only commerce scope requires a separate W07 operation admission. No wildcard `admin`, `all`, `root` or implicit privileged scope.

### 6.3 Authorization pipeline

For every request, the effective decision is the intersection of:

1. valid W02-issued identity/client token and account state;
2. audience and client status;
3. requested and approved OAuth scopes;
4. W08 CASL action/resource decision and developer organization membership where applicable;
5. owning Worker resource ownership, visibility and business-state checks;
6. W06 moderation/trust restrictions and W07 entitlement/commerce restrictions where relevant.

An OAuth scope is a coarse API capability, not proof of resource ownership. A valid token never bypasses W03/W05/W07 domain authorization. Missing or unavailable authorization evidence fails closed.

## 7. Data model and persistence ownership

The following are logical contract entities. They are not permission to execute migrations or production DDL.

### 7.1 W02 / D1-01 entities

| Entity | Minimum fields / constraints | Owner |
|---|---|---|
| `DeveloperApp` | `app_id` immutable ID; `owner_user_id`; optional existing `organization_id`; `name`; `description`; `app_type` (web/server/native/miniapp/game); `status`; `privacy_policy_url`; `terms_url`; `support_url`; `requested_scopes`; `approved_scopes`; `created_at`; `updated_at`; `version`. | W02 |
| `DeveloperAppEnvironment` | `environment_id`; `app_id`; `environment` (development/staging/production); `client_id`; exact `redirect_uris`; `allowed_origins`; `status`; creation/rotation timestamps. Unique app+environment. | W02 |
| `OAuthClient`, `OAuthConsent`, token/grant records | Use the Better Auth OAuth Provider's native schema and lifecycle; do not create parallel OAuth tables. Store only supported secret hashes/secure forms and revocation metadata. | W02 |
| `DeveloperAppRelease` | `release_id`; `app_id`; semantic `version`; `manifest_digest`; opaque `artifact_ref`; `status`; review and publication timestamps. No executable code is run inside a privileged Worker. | W02 metadata; W06 decision |
| `DeveloperCredentialRotation` | Credential identifier, key version/fingerprint, actor, reason, created/revoked timestamps. Never persist plaintext secret or token. | W02 |

Developer ownership links to existing W02 users and, where applicable, W08 Organization/OrgMembership. Do not duplicate users, organization membership, or role assignments.

### 7.2 Other domains

- **D1-02:** no DeveloperApp, OAuth, webhook registry or API quota tables. W03 and W05 retain their existing content/social entities and opaque external references.
- **D1-03:** W06 creates governance decisions and audit events; W09 remains AuditEvent persistence owner; W10 owns Job/Retry/DLQ/ExecutionInbox/ExecutionOutbox metadata; W11 owns analytics. No new D1-03 tables are admitted in this contract.
- **D1-04:** no app billing, wallet, order, payment or ledger tables. Any future commercial API plan must use W07's existing commerce/financial authority.
- **D1-05:** derived API usage aggregates only. D1-05 is currently empty/deferred; analytics availability must not gate core API authorization or cause authoritative quota decisions.

### 7.3 Webhook data model — proposed, gated

After §5.1 passes, add an admitted model for endpoint URL, app/environment owner, subscribed event types, schema versions, status, secret reference/key version, created/rotated timestamps and delivery policy. Delivery attempts reference W10 job IDs and immutable event IDs. Secret material must be envelope-encrypted, never logged, never returned after creation and never shared with ordinary app metadata reads.

No webhook secret storage or delivery migration is authorized until the W02/W10/W12 secret and invocation path is demonstrated. Do not store webhook secrets as plaintext in W10 job payloads, event envelopes, D1-03, logs or analytics.

## 8. Webhook and event contract

Delivery semantics, once enabled:

- At-least-once delivery; consumer idempotency is mandatory.
- Stable event ID, event type, schema version, producer, resource reference, occurred-at, published-at, correlation/causation IDs and attempt metadata.
- Signed requests with a documented timestamp and replay window; constant-time signature verification in official SDKs.
- HTTPS only; strict URL/port policy; block loopback, link-local, private, metadata and reserved address ranges; revalidate DNS at connection time and prevent DNS rebinding/redirect bypass.
- Bounded connect/read timeouts, bounded exponential backoff with jitter, retry budget, terminal failure state and auditable manual replay.
- Payload minimization: no credentials, session tokens, private messages, raw moderation signals, payment instruments or unnecessary personal data.
- Event schema evolution is additive within a major version; breaking changes require a new event schema version.
- Webhook delivery failure cannot roll back or mutate the source domain transaction.

Candidate event types: `app.approved`, `app.suspended`, `app.revoked`, `app.release.published`, `developer.credential.rotated`, and explicitly approved content/social events. Events are notifications, never grants of authority.

## 9. Mini-program, mini-app and game integration

- Mini programs and games are clients of the same public API and OAuth contract; they are not privileged platform runtimes.
- Taro is the preferred MIT-licensed cross-platform mini-program client framework. Platform-specific WeChat/TikTok/other platform capabilities remain subject to each platform's own review, SDK, privacy, payment and distribution policies.
- HTML5 games may use the optional Playgama Bridge adapter after LGPL compliance review. Unity, Godot, Cocos Creator and other engines integrate through a thin `@luckread/game-sdk` adapter generated from the same OpenAPI contract.
- Suggested generated packages: `@luckread/core-sdk`, `@luckread/web-sdk`, `@luckread/wechat-sdk`, `@luckread/game-sdk`. These are proposed package names, not existing artifacts.
- SDKs expose authentication helpers, typed APIs, cursor pagination, canonical errors, idempotency helpers and webhook verification where enabled. They never expose database, Worker, Payload or Cloudflare bindings.
- Mini-app code executes in the client/platform sandbox with strict capability declarations, origin isolation, CSP and user-consent rules. LuckRead does not execute arbitrary third-party JavaScript with platform privileges.
- Game state, inventory, scores and game economy remain developer-owned. LuckRead identity/social/content APIs do not become a game database or a second commerce ledger.

## 10. Rate limits, quotas and analytics

- Reuse W01's existing rate-limit bindings. Derive per-app keys only after W02 validates the client identity; never trust a caller-supplied app ID.
- Distinguish abuse-protection rate limits from contractual usage quotas. Return canonical 429/429-like quota errors with retry guidance and request ID.
- Quota dimensions may include requests, writes, media upload volume and webhook delivery volume. Initial release uses conservative platform protection limits; commercial metering is not activated.
- W01 emits minimal usage facts; W11 owns derived analytics. W11/D1-05 must pass its own schema/runtime admission before durable analytics is promised.
- Usage records are not financial facts. Any future invoice/billing candidate must be reconciled through W07 and the approved ledger authority.

## 11. Test plan and evidence requirements

Every module must add tests next to the existing source and run the focused suite plus repository CI. A passing unit test alone does not prove a deployable integration.

### W01
- Route contract tests for all developer endpoints, canonical error envelope, request IDs, pagination and idempotency.
- Gateway tests for audience, scope, rate limit, no-store/private cache behavior, token failure and downstream timeout.
- Prove requests route only through existing Service Bindings; assert no direct DB access and no undocumented internal endpoint exposure.
- OpenAPI semantic validation and route↔operationId↔policy↔DTO closure.

### W02
- OAuth conformance tests: authorization code, PKCE S256, exact redirect URI, client authentication, client credentials restrictions, refresh rotation/reuse detection, consent, revocation, introspection, audience, expiry and discovery metadata.
- Public vs confidential client tests; secret rotation/revocation and redaction tests.
- Better Auth plugin compatibility test against pinned version, schema generation diff, local PostgreSQL 18 migration/rehearsal, rollback guard and existing session/MFA/registration regression.
- Tenant/app ownership tests; client cannot read or mutate another developer's app.

### W03 / W05
- Verify app tokens can call only approved public DTO routes and scopes.
- Cross-user/organization/resource isolation, blocked/muted/visibility/access-mode/entitlement checks.
- No leakage of internal rows, moderation fields, private messages, storage paths or raw persistence errors.
- Idempotency, pagination, rate limiting and downstream timeout tests.

### W06 / W08
- App review lifecycle and permission matrix; only authorized reviewers can approve/reject/suspend.
- Immutable audit construction, actor attribution, reason, correlation ID and W09 append-only persistence integration.
- Organization membership, role-layer and CASL policy tests; explicit deny precedence; suspended developer/app behavior.
- Verify no new policy engine or duplicate role table is introduced.

### W10 / W12
- Event envelope schema/version validation, idempotency and duplicate delivery.
- Transient/permanent/poison classification, bounded retries, jitter, DLQ/terminal behavior and replay authorization.
- SSRF/DNS rebinding/private-address/redirect tests, TLS enforcement, timeout and payload-size limits.
- Prove a real approved invocation path without a new Worker/DB/Queue/Service Binding. If this cannot pass, webhook delivery remains BLOCKED and disabled.

### SDK / mini-program / game
- Generate SDKs from the canonical OpenAPI spec in CI and fail on uncommitted generated drift.
- Compile/typecheck and consumer contract tests for web, WeChat mini-program and game adapters.
- Verify PKCE and secure storage behavior on supported client runtimes; no client secret in browser/mini-program/game bundles.
- Verify sandbox/capability restrictions and platform-specific build compatibility.

### Release acceptance

A capability is `VERIFIED` only when all applicable evidence exists on the exact candidate SHA:

1. source implementation in the canonical Worker/module;
2. schema and migration manifest reconciliation, local PostgreSQL 18 rehearsal where persistence changes;
3. unit, integration and negative-security tests passing;
4. OpenAPI operation, DTO, authorization scope and runtime route alignment;
5. cross-Worker contract tests using the actual configured bindings;
6. no new Worker, DB, Queue, Service Binding or Payload Core modification;
7. security review for OAuth, SSRF, secret handling, tenant isolation and data minimization;
8. CI green on the exact PR head SHA, no blocking review threads;
9. evidence records with exact commit, workflow run, test command and artifact references;
10. explicit release admission before production credentials, production DDL or cutover.

Use only these statuses: `VERIFIED`, `PARTIAL`, `MISSING`, `BLOCKED`, `NOT VERIFIED`. Do not label a module complete because its README, schema proposal or physical Worker shell exists.

## 12. Delivery order and dependency gates

This is one integrated Open Platform delivery, not a set of independent competing implementations:

1. **Contract and compatibility gate:** freeze public DTO/OpenAPI operations, scopes, owner mapping and Better Auth OAuth plugin compatibility.
2. **Developer identity and app registry:** W02/D1-01; reuse W08 organization membership; local schema rehearsal only.
3. **Gateway and domain APIs:** W01 plus W03/W05 adapters; enforce W02 tokens and W08 policy.
4. **Review and audit:** W06 decisions, existing W09 append-only audit persistence.
5. **SDK and developer console:** Hey API generation and Scalar docs; Taro/game adapters remain thin clients.
6. **Webhook/integration activation:** W10/W12 only after the existing invocation and secret-delivery path is proven. If no permitted path exists, keep this capability disabled and raise a narrow change-control decision rather than inventing infrastructure.
7. **Final acceptance:** exact-SHA tests, security evidence, CI, release admission.

No step may reopen or duplicate existing W02/W03/W05/W06/W08 functionality that is already `VERIFIED`; adapt through their established interfaces.

## 13. Explicit non-goals and prohibited shortcuts

- No new Worker (including W13), database, Queue, Service Binding or standalone gateway/auth/webhook service.
- No second OAuth provider, identity store, authorization engine, social backend, game backend, wallet or ledger.
- No third-party direct database, R2, Payload, internal Worker, Queue, Durable Object or cache access.
- No arbitrary server-side plugin execution or untrusted game code execution in privileged runtime.
- No public anonymous dynamic client registration at launch.
- No automatic enabling of commerce/payment scopes, developer billing, payouts or production financial behavior.
- No production DDL or data import from this contract.
- No claim that W12 is implemented until source, tests, deployment path and evidence exist.

## 14. Contract acceptance state at reviewed main

| Area | State | Reason |
|---|---|---|
| W01 gateway and public API foundation | PARTIAL | Existing public API/OpenAPI/gateway; no developer-app endpoints found in inspected routes. |
| W02 identity foundation | PARTIAL | Better Auth 1.7.30 and API_CLIENT subject exist; OAuth Provider plugin not installed/configured. |
| W03 content authority | VERIFIED FOR EXISTING DOMAIN / NOT VERIFIED FOR OPEN PLATFORM ADAPTER | Existing content owner and tests exist; third-party scope adapter not yet admitted. |
| W05 social authority | VERIFIED FOR EXISTING DOMAIN / NOT VERIFIED FOR OPEN PLATFORM ADAPTER | Existing social owner and tests exist; third-party scope adapter not yet admitted. |
| W06 review/audit execution | PARTIAL | Governance/review/audit event construction exists; Open Platform review workflow not implemented. |
| W08 authorization | VERIFIED FOR EXISTING CASL FOUNDATION / PARTIAL FOR OPEN PLATFORM | CASL and organization roles exist; developer-app action matrix not admitted. |
| W10 async execution | PARTIAL | Workflow/event/retry foundation exists; generic webhook dispatch is absent. |
| W12 external integration | MISSING | README-only directory; no source, tests, migration, Worker config or invocation path. |
| D1-01 | BLOCKED | Two unapplied manifest migrations remain in the latest committed read-only audit; runtime cutover pending. |
| D1-02 | PARTIAL | Schema target present and ledger reconciled; runtime cutover pending. |
| D1-03 | BLOCKED | Current target/bootstrap evidence is partial; runtime admission/cutover not complete. |
| D1-04 | PARTIAL | Schema-only target applied; runtime cutover pending. |
| D1-05 | BLOCKED | Empty/deferred analytics target; not a prerequisite for API auth. |
| Production OAuth/webhooks | NOT AUTHORIZED | Requires implementation, exact-SHA evidence and explicit release admission. |

**Final rule:** This v1.1 contract authorizes source-level implementation planning and test development within existing boundaries. It does not authorize production schema changes, new infrastructure, public credential activation, or production release.