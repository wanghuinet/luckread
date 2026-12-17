# AUTH-ACCOUNT-CENTER-OWNERSHIP-CONTRACT

Status: PROPOSED
Project: Luckread
Owner: W02 Identity
Related: AUTH-PROVIDER-ADAPTER-CONTRACT.md, AUTH-REGISTRATION-DIRECT-TO-W02-CONTRACT.md

## 1. Decision

W02, powered by Better Auth, is the single authoritative account and identity center for Luckread.

Payload CMS in W01 is a content-management system only. It MUST NOT be an independent account, credential, profile, session, identity, or account-lifecycle authority.

This is a target-state ownership contract. It does not authorize an immediate production cutover, destructive schema change, deletion of existing data, secret change, binding change, or deployment.

## 2. W02 / Better Auth responsibilities

W02 owns the complete account capability surface, including:

- Registration, sign-in, sign-out, credential verification, password change and reset.
- Email verification and supported phone / OTP verification workflows.
- Third-party identity providers, account linking and unlinking.
- User identity, canonical immutable user ID, username uniqueness and username changes.
- Core account profile: display name, avatar reference, biography, locale, timezone and other approved profile attributes.
- Private and sensitive profile data through W02-owned tables and APIs with field-level access controls; do not indiscriminately place sensitive data in Better Auth's core user row or session.
- Session issuance, refresh, revocation, device/session inventory and cross-device sign-out.
- MFA, passkeys, recovery codes, login risk controls, authentication rate limits and abuse controls.
- Account state and lifecycle: pending verification, active, suspended, restricted, deletion requested, deleted / tombstoned, restoration where policy permits.
- Account recovery, consent and account-security audit evidence.
- Account-level authorization primitives and identity claims. Domain-specific authorization decisions remain with the owning business service.

Better Auth core and plugins are used through the W02 Provider Adapter boundary. Luckread-specific behavior belongs in W02 adapters, plugins, hooks, services and W02-owned persistence—not patches to Better Auth Core.

## 3. Data placement rules

Use Better Auth's standard tables for its native identity/authentication records. Use W02-owned, versioned tables for extended account data that does not belong in core Better Auth models.

Suggested ownership domains (final schema must follow inventory and migration review):

- identity: Better Auth user, account, session, verification and MFA records.
- public profile: username, display name, biography, avatar reference, locale, timezone and profile visibility.
- private profile: contact and other restricted personal data, encrypted or minimized where appropriate.
- account lifecycle: state, state version, recovery/deletion workflow and audit references.
- consent: policy version, purpose, timestamp and evidence reference.
- account devices/security: device metadata and security events, avoiding unnecessary fingerprint collection.

Never store passwords, raw verification secrets, access tokens, refresh tokens, recovery codes or other credentials in Payload CMS. Do not duplicate credential/session state into other Workers or databases.

All business records reference the immutable W02 user ID. Social graph, content, commerce, finance, moderation and analytics remain in their domain-owned stores.

## 4. W01 / Payload CMS responsibilities

W01 and Payload CMS are responsible for content only, including:

- Articles, pages, media metadata and content taxonomies.
- Editorial workflows, drafts, revisions, publishing and content access workflows.
- Content relationships that reference the canonical W02 user ID as an external author/creator reference.
- Content-facing author presentation only as a read-through/cache/projection from W02, with explicit freshness and failure behavior.

W01 MUST NOT:
- Register users or verify credentials.
- Own passwords, authentication providers, sessions, MFA or recovery.
- Be the source of truth for username, display name, avatar, biography, locale, timezone, privacy settings or account state.
- Make authoritative account suspension, activation, deletion or recovery decisions.
- Maintain a second user profile that can diverge from W02.

The existing Payload `users` collection is transitional compatibility/projection only. It must become non-authoritative, read-only, and eventually be removed or reduced to a minimal external identity reference after all readers, writers, admin workflows, username redirects and content relationships have been migrated and verified. Do not drop it before the retirement gate.

## 5. Service access contract

- Clients authenticate against W02's versioned public account API / Better Auth endpoints.
- Workers validate W02-issued credentials or call authenticated internal W02 APIs; they must not query another service's private identity tables directly.
- W02 exposes least-privilege APIs for public profile reads, authenticated self-service updates, restricted private profile operations, account state and lifecycle operations.
- Public profile responses must be allow-listed and must never expose private profile fields, security metadata, credentials or internal account state details.
- Internal service calls require authenticated service identity, audience/scope checks, request correlation and bounded timeouts.
- Cache only explicitly public profile fields; define invalidation/version behavior. Never cache credentials, sessions, private profile fields or mutable authorization decisions as public data.
- Domain services remain responsible for their own permissions and business invariants.

## 6. Migration requirements

Migration is incremental and must not cause account lockout, identity duplication, username collisions, lost profile data or broken content attribution.

Gate A — inventory:
- Enumerate every account/profile field, table, API, route, Worker, Payload hook, admin UI, scheduled job and client that reads or writes account data.
- Classify each field as identity/auth, public profile, private profile, consent/audit, or domain-owned data.
- Identify canonical source, all writers/readers, retention and access policy.

Gate B — W02 capability parity:
- Implement missing W02 APIs, persistence, validation, authorization, rate limits, audit, idempotency and recovery.
- Implement durable outbox/projection only where a downstream content integration genuinely needs it.
- Add contract and integration tests before moving any production traffic.

Gate C — data migration and reconciliation:
- Backfill Payload-owned profile fields into W02 using immutable identity IDs.
- Resolve duplicate usernames and orphaned identities deterministically; never silently overwrite conflicts.
- Verify row counts, field-level hashes or equivalent reconciliation evidence, nullability, uniqueness and referential integrity.
- Preserve username redirect history and its eligibility rules in an explicitly owned service; Payload must not remain the authority for account username changes.
- Keep rollback/replay evidence and idempotent migration tooling.

Gate D — controlled cutover:
- Move clients and Workers to W02 APIs in staged cohorts.
- Make W02 the sole writer first; legacy Payload data becomes read-only compatibility.
- Monitor auth success, profile consistency, latency, errors, rate limits and reconciliation drift.
- Define rollback that does not re-enable competing writers or split identity authority.

Gate E — retirement:
- Prove there are no remaining account writes or authoritative reads in W01/Payload.
- Migrate or replace all username redirect, account admin, profile and lifecycle dependencies.
- Remove obsolete routes, hooks, fields, tests, secrets and bindings only after dependency and production verification.
- Remove the transitional Payload users projection only after content attribution and operational tooling are proven independent of it.

## 7. Mandatory acceptance tests

- Registration, email verification, sign-in/out, password reset/change and session revocation.
- MFA enrollment, verification, replay rejection, recovery and account-state enforcement.
- Username uniqueness, concurrent updates, rename history, redirect eligibility and replay safety.
- Public/private profile field authorization and PII non-disclosure.
- Account suspension, restriction, deletion request, recovery and lifecycle transitions.
- Cross-Worker identity validation and service-to-service authorization.
- W01 unavailable: authentication and account self-service continue through W02; content workflows fail independently and safely.
- W02 unavailable: dependent services fail closed without creating local identity/session authorities.
- Idempotent profile migration, conflict handling, reconciliation, retry and rollback.
- No credential, token, private profile or sensitive audit data in logs, analytics, Payload or public caches.
- No duplicate user identities and no split-brain writers during staged cutover.

## 8. Non-goals and protected boundaries

- Do not modify Better Auth Core or Payload CMS Core.
- Do not move social graph, content, commerce, payment, finance or analytics business data into Better Auth.
- Do not use the Better Auth user table as a dumping ground for all personal or business data.
- Do not perform destructive production migration or delete legacy records before all gates pass.
- Do not change Cloudflare/Neon resources, secrets, production bindings or deployment configuration as part of this documentation contract.
- Membership renewal remains disabled unless separately authorized.

## 9. Completion definition

The target state is achieved only when W02/Better Auth is the sole account authority, every account capability and profile field has a documented W02 owner/API, all consumers use the canonical W02 identity, Payload CMS is limited to content, reconciliation is clean, and the legacy W01 account implementation is retired without regression.

Documentation approval alone does not constitute implementation or production readiness.
