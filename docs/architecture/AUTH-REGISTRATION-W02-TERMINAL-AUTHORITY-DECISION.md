# AUTH-REGISTRATION-W02 — Registration terminal-authority decision

- Feature: `AUTH-REGISTRATION-DIRECT-W02`
- Decision version: 1.2.0 (historical record)
- Status: SUPERSEDED — the approved, implemented authority is recorded in §12 and `AUTH-W02-EMAIL-OWNERSHIP-AND-W01-RETIREMENT-CONTRACT.md` §16.23–16.24
- Historical baseline: `ff3522b11a9ba91799fca94b319a14a2cdb68a38` (PR #2646 merged)
- Historical scope: registration and registration-verification request authority only
- Current rule: W02 owns all public identity and account-email ingress; W01 is content-side only, with explicitly retained non-email internal coordination
- Non-authorization: no production DDL, secret changes, Cloudflare resource/binding mutation, DNS change, Worker deployment, or client cutover.

## Historical proposal (superseded)

The sections below preserve the original Gate A/B proposal and its contemporaneous blockers for audit history. They are not current implementation instructions. The controlling current decision is §12, followed by the merged source implementation recorded in the AUTH-W02 email-ownership contract and stage evidence.

## 1. Original decision requested

Make W02 Identity + Better Auth the sole public and terminal authority for registration and registration verification. App, H5 and Web will call a LuckRead-owned, versioned W02 registration API. W02 will validate the request, enforce consent and anti-abuse policy, own durable idempotency/recovery, create the Better Auth identity, and persist durable intent to project the profile.

W01 Payload is not called synchronously during registration. It is only an asynchronous consumer/projection owner for the Payload profile. A W01 outage must not prevent W02 from committing a valid identity and registration evidence.

The API remains a LuckRead DTO and stable error contract. Clients must not call Better Auth's internal `/sign-up/email` endpoint directly.

## 2. Routing decision

The machine-readable routing contract now proposes a separate `authRegistration` family:

- Paths: `POST /auth/register` and `POST /auth/verification/send`.
- Ingress: W02.
- Terminal authority: W02.
- Consumers: App, H5, Web.
- W01: no synchronous registration call, no identity creation, no consent/envelope commit, no registration response gate.
- W01 receives only authenticated, versioned, allowlisted, idempotent profile-projection events.

Cloudflare's current read-only topology has W01 public domains and W02 service-binding-only exposure. A dedicated W02 public hostname/route is not currently established. The routing contract deliberately records that as a deployment prerequisite rather than inventing an existing hostname. Domain choice, DNS, W02 public route, WAF/rate limits, origin policy and deployment need separate change-control and owner approval.

Existing App callers currently use W01. They must not be switched until W02 public exposure and the new API have passed isolated rehearsal and a separate cutover approval.

## 3. W02 authority and required durable state

W02 owns:

1. Canonical email/username/password validation and normalization, preserving current approved password limits and username rules.
2. Production PRIV-004 policy selection and consent-purpose/version admission; server-calculated retention; immutable consent evidence.
3. Distributed anti-abuse controls: IP/network, canonical identity digest, device/risk signal where lawfully available, endpoint and global budgets; ALLOW/THROTTLE/CHALLENGE/BLOCK; server-side challenge verification when required.
4. Durable idempotency and replay protection, keyed request fingerprint, same-key/different-payload rejection, concurrency arbitration, database-clock lease and fencing, unknown-commit reconciliation and pending-identity recovery.
5. Better Auth identity creation and verification lifecycle. No password or raw credential payload is persisted in idempotency/outbox records.
6. A durable registration outcome and durable profile-projection intent. The projection intent must survive W02 isolate restart and W01 outage.
7. Safe audit evidence and operational metrics.

The W02 idempotency and projection records must be W02-owned. The current W01 `auth_registration_envelopes` contract remains a legacy W01 contract for the old route until its retirement gate. It must not be dual-written by the new W02 path. Existing W01 envelopes, HMAC key and rollback compatibility must be preserved until their retention and rollback obligations are proven complete.

## 4. Projection consistency

The identity commit and projection intent must be coordinated:

- Prefer one Neon transaction if the Better Auth adapter lifecycle can prove it participates in the same transaction.
- If that is not possible, implement a durable, recoverable state machine and reconciliation process. Do not claim atomicity without transaction evidence.
- Projection events contain only immutable W02 subject ID, schema/version, event ID, approved public profile fields and integrity metadata. Never include password, password hash, session token, cookie, verification token, provider-private fields or raw credential DTO.
- W01 verifies the W02 issuer and event authenticity, validates the allowlist, and upserts by immutable identity ID.
- Duplicate/out-of-order deliveries are safe. Acknowledge only after the Payload projection is durable. Retry transient failures; quarantine poison events for audited replay.
- Reconciliation repairs missing Payload projections without creating, activating, deleting or mutating W02 identities.
- The transport (existing queue, scheduled outbox poller, or another admitted primitive) is intentionally not selected by this decision. Existing AUTH-013 account-state queues must not be repurposed without a separate compatibility/capacity proof. No new queue or Cloudflare resource is authorized here.

## 5. Legacy and compatibility boundary

- The old W01 `/auth/register` route remains in place during implementation and rehearsal; it is not removed or disabled by this PR.
- There must be exactly one active identity-creation authority per request. Do not dual-write identities through W01 and W02.
- No client switches to W02 until the W02 public endpoint, anti-abuse, idempotency, consent evidence, verification flow, projection durability and all required tests pass.
- After cutover, W01 may retain Payload profile projection and unrelated content/business routes. It must not own credentials, sessions, identity lifecycle or registration consent/idempotency state.
- Existing `@username` mentions, Payload content ownership and immutable identity references remain compatible. This decision does not rewrite Payload content or Payload Core.
- The W01 envelope/fingerprint secret may be retired only after every supported caller, deployed rollback version, outstanding envelope and retention obligation has been reconciled.

## 6. Required Gate B contract and implementation work

Before runtime code is admitted, create a W02-owned persistence contract and migration design covering:

- request key scope, keyed fingerprint version and secret lifecycle;
- state machine and safe replay response;
- database-clock lease/fencing and stale-owner rejection;
- identity-commit unknown-outcome recovery without duplicate identity;
- consent record schema, policy-version binding, retention and audit evidence;
- durable projection outbox state, delivery/retry/dead-letter/replay/reconciliation;
- W02-to-W01 service identity, signature, event schema and allowlist;
- no raw password/token/credential persistence;
- forward-only D1-01 migration and disposable PostgreSQL 18 rehearsal.

The existing W01 AUTH-001 lease migration (order 780) and W02 username redirect migration (order 790) are separate, previously reviewed D1-01 items. This decision neither applies nor cancels them. Any production schema apply must follow its exact reviewed manifest and protected-environment approval; no new W02 registration schema is included in that authorization.

## 7. Acceptance evidence

Gate B cannot close without named automated tests for:

1. Input and password-policy parity, Unicode boundaries, email and username normalization.
2. Production PRIV-004 policy admission and consent evidence immutability.
3. Same-key replay; same-key/different-payload rejection; expired lease recovery.
4. Concurrent same-email and same-username submissions create at most one identity.
5. W02 restart, timeout after identity commit, unknown Neon COMMIT and safe recovery.
6. W02 rate limits, global budget, resend cooldown and challenge verification.
7. Verification expiry, single-use token semantics, resend behavior and AUTH-013 activation.
8. W01 unavailable during registration; later projection convergence.
9. Duplicate/out-of-order projection, poison event, bounded retry, dead-letter and authorized replay.
10. Reconciliation repairs projection without identity mutation or activation.
11. No credential, password, token, cookie or raw PII in logs or projection events.
12. Existing W01 route remains safe during rehearsal and rollback without dual identity writes.
13. App/H5/Web contract compatibility and deployed caller inventory.
14. Production configuration checks report only secret presence/metadata, never secret values.

## 8. Current blockers confirmed by Gate A

- Production AUTH-001 currently lacks `fencing_generation`, `fencing_token`, and `lease_expires_at`; no non-internal fencing trigger was found. D1-01 orders 780/790 are absent from the 31-row ledger (highest order 770).
- W02 has no established public hostname/route in the inspected Cloudflare topology.
- W02 registration-specific anti-abuse limiter is not established in the checked-in W02 Wrangler config.
- A W02 registration idempotency/outbox/consumer implementation has not been proven.
- Active H5/Web/external caller reconciliation remains incomplete.
- Production runtime selection of the admitted PRIV-004 policy and production consent persistence still require evidence.

These blockers prohibit client cutover; they do not invalidate the target authority decision.

## 9. Explicit non-authorizations

This decision does not authorize production DDL/DML, any migration apply, secret creation/rotation/deletion, Worker deployment, custom-domain or DNS changes, Cloudflare WAF/rate-limit/binding/queue/KV changes, disabling W01 registration, or changing App/H5/Web production API base URLs.


## 10. Scope boundary for other account endpoints

This PR changes the terminal route for registration and the registration verification-send operation only. It does not silently rewrite login, logout, password reset/change, refresh, session management, MFA, username change, or account-state routes. Those operations remain subject to their existing operation-specific contracts and must be reconciled against the same W02/Better Auth authority decision in a separate account-route inventory before any broader routing cutover. W01 may remain a public gateway for already-admitted legacy paths, but it must not become an identity or credential authority. This scope limitation is intentional and prevents an unverified route-wide cutover.


## 11. Formal review disposition and fail-closed admission

The formal review of PR #2647 identified that this change is a contract-only architecture proposal, not a runtime migration. The following interpretation is binding:

- The authRegister W02 commit-authority field and W02 route entry define the **target authority**, not the currently deployed authority.
- The operation remains CONTRACTED_PARTIAL; state, antiAbuse, integration, and securityE2E evidence remain missing until runtime implementation and tests demonstrate them. No evidence field may be promoted merely because contract CI passes.
- Public W02 ingress is unavailable until a dedicated hostname/route, TLS/origin policy, WAF and deployment admission are approved. No App/H5/Web caller may cut over before that.
- Durable idempotency/fencing, consent persistence, verification delivery, registration-specific anti-abuse and asynchronous projection outbox are hard prerequisites. Failure or absence of any prerequisite means deny deployment and preserve the existing route; never fall back to an unverified alternate identity writer.
- Verification delivery must reuse an already-admitted transport only after producer/consumer, binding, retry, deduplication, dead-letter and recovery behavior are proven. No new Queue, Worker, database or Service Binding is authorized. Existing AUTH-013 queue resources are not implicitly available for registration.
- W01 legacy registration and W02 target registration must never dual-write. During rehearsal, use isolated test identities and non-production resources. Rollback must route a request to exactly one authority and must not replay a committed identity through the other authority.
- A follow-up implementation PR must carry the executable W02 runtime and focused tests for concurrent duplicate registration, same-key payload mismatch, timeout/unknown commit recovery, verification delivery failure/retry, projection outbox replay/reconciliation, W01 outage, anti-abuse and legacy cutover/rollback safety. It must reuse existing admitted infrastructure and pass the governing contract's Gate B/C evidence.
- No production DDL/DML, secret change, DNS/route/WAF/binding/queue/KV mutation, Worker deployment, or client cutover is authorized by this decision or PR #2647.

Accordingly, PR #2647 remains **CONTRACT-ONLY / NON-DEPLOYABLE**. The follow-up runtime implementation is a separate admission and review unit; this contract must not be represented as proof that registration has already moved from W01 to W02.


## 12. Superseding decision: W02 owns all public identity and email ingress (2026-12-25)

**Status: APPROVED PRODUCT ARCHITECTURE / IMPLEMENTATION AND PRODUCTION CUTOVER REQUIRED.** This section supersedes conflicting scope limitations and compatibility-retention clauses in §§1–10 above.

LuckRead has never launched. No legacy production user, session, profile, registration-envelope or business-data migration is required. Current W01 callers are source dependencies to be migrated, not a compatibility obligation.

- W02 is the sole public and terminal authority for all identity lifecycle operations and all email delivery: registration, login, logout, sessions, recovery, verification issue/resend/completion, Resend sending/webhooks, budgets, idempotency, retry and delivery state.
- W01 is content-only. It must not provide a public auth/email ingress, forward identity/email requests to W02, own auth rate limits, or contain an email provider integration. It may use authenticated immutable W02 author IDs for content authorship.
- W03 is content-only and has no identity/email ownership.
- App/H5/Web call W02 directly at the designated identity origin, with `sso.luckread.com` as the target public hostname. No identity fallback through W01 is permitted.
- W02 must expose LuckRead-owned, versioned API contracts and retain the current LuckRead registration protections. Raw Better Auth signup internals are not a replacement for the registration command.
- W01's dedicated auth/email routes, proxy adapters, ingress gates, route-specific tests and auth-only bindings/configuration are to be removed after W02 API readiness and caller migration are proven. Shared or unrelated auth boundary code must be retained only where it protects content APIs or internal service calls.
- The W02 public hostname/custom-domain route must be established and verified through the approved Cloudflare workflow before client cutover. This document does not authorize DNS, custom-domain, Worker route, binding, traffic, secret, provider or production deployment changes.
- No legacy compatibility period or data migration is a prerequisite. Do not keep W01 email/auth proxies for hypothetical old clients.
- Completion requires repository-wide proof that first-party auth callers target W02, W01 contains no email/auth ingress or provider integration, W02 alone sends email, focused CI passes, and production end-to-end registration, delivery, resend, verification and login pass through the W02 hostname.

The decision is not complete merely because W02 already contains the Resend adapter: public ingress ownership and all client routes must also be moved. It is also not complete merely because W01 routes have been deleted: W02 public APIs and the hostname must be live and verified first.
