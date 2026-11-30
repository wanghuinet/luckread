# LuckRead Remediation Execution Record — AUTH-015 Lifecycle Integration (2026-11-30)

**Baseline:** `main` at `1a61ce5b561dc2d52c53ef5ab21225bc41d3d522`  
**Scope:** W02 account-deletion lifecycle integration only; contracts and selected W02 source reviewed.  
**Status:** Investigation and execution boundary record. No source-code fix or test execution claimed.

## Why this is the first remediation track

The audit ledger identifies account deletion as a cross-domain lifecycle risk: the request state, grace period/cancellation, session revocation, final deletion/anonymization, domain fan-out, retention/legal holds, credentials, push endpoints, creator/IP ownership, media, and recoverable operation tracking must be orchestrated rather than assumed.

The existing user-center lifecycle contract states that deletion must create durable operation state and an idempotency key, avoid blind synchronous deletion, assess legal/financial/rights/moderation/content obligations, and revoke sessions. These requirements are acceptance criteria, not proof of deployed implementation.

## Source evidence observed on main

- `workers/W02-identity/src/neon/auth015-account-lifecycle-postgres.ts` contains PostgreSQL lifecycle persistence adapters for requesting/cancelling deletion and related transitions. Its module comment explicitly describes it as test-only/provider-specific and not imported by the deployed W02 Worker; public request/cancel APIs, reauthentication, request idempotency, deletion execution, and downstream cleanup are outside this persistence slice.
- `workers/W02-identity/src/account/account-state-transition-store.ts` exposes a separate account-state transition-store interface. A transition command carries subject, target, destination state, reason, expected version, and optional correlation/causation identifiers.
- `workers/W02-identity/src/index.ts` is the deployed W02 entrypoint; the selected excerpts establish that account-state/publication infrastructure is present, but this record does not claim exhaustive routing review or AUTH-015 API integration coverage.
- `docs/72-USER-CENTER-PROFILE-SETTINGS-AND-ACCOUNT-LIFECYCLE-CONTRACT-v1.0.md` specifies durable deletion operation state/idempotency, security, lifecycle and acceptance gates. It remains a contract and not runtime proof.

## Work items — ordered admission gates

1. **Route and caller boundary:** enumerate request/cancel/status/execute/restore endpoints, derive subject only from authenticated session/internal trusted job identity, document W01↔W02 service-boundary protection, step-up authentication and CSRF policy.
2. **Durable operation model:** define operation ID, idempotency-key uniqueness and payload fingerprint, state/version, timestamps, cancellation deadline, requester/actor, correlation, retries, lease/claim and recovery ownership. State transitions must be explicit and CAS protected.
3. **Canonical lifecycle policy:** reconcile account-state values and transitions across W02, contracts, projections and consumers; avoid parallel authorities or conflicting state names.
4. **Grace-period enforcement:** verify the 15-day cooling-off and 30-day reactivation constants/policy in the persistence module against canonical contract and actual runtime; never accept client timestamps.
5. **Session/credential revocation:** cover sessions, identity credentials, push endpoints and dependent access tokens, with authoritative invalidation and acknowledgements.
6. **Cross-domain fan-out:** inventory required domain participants (Content, Social, Messaging, Media, Creator/IP/Org, Commerce/Wallet/Settlement, Notification, Analytics/Export, legal/moderation). Each participant must return durable acknowledgement or explicit retention/hold outcome; retries/DLQ/replay and partial failures must be observable.
7. **Data handling policy:** distinguish delete, anonymize, retain, tombstone, revoke, archive, and legal hold; media object physical deletion and cache invalidation must be separately evidenced.
8. **Restore/cancel boundary:** define eligibility, cancellation deadline, restore semantics, compensation and ownership continuity; prevent deleted or revoked identities from resurrecting through stale events.
9. **Verification:** unit, integration, negative, concurrency, idempotency, out-of-order/replay, timeout/unknown outcome, partial failure/compensation, reconciliation and cross-domain isolation tests. Record exact commands, results and SHA.
10. **Runtime acceptance:** only after CI/source gates, authorized disposable/local rehearsal and controlled runtime verification; production state is not queried or mutated by this branch.

## Finding preservation

Do not close or downgrade existing finding IDs based on this record. Keep AUTH-015, account credential/push/org/IP continuity, media lifecycle, outbox/replay, authorization, retention and settlement findings open until exact evidence is added to the ledger. This record is a remediation-stage tracker and must not duplicate finding IDs.

## Explicit non-claims

No source code changed in this record. No tests, build, live Neon, deployed routes, production data, Cloudflare cache/POP, providers or device/store verification were executed. No PR merged. This branch is based on current main and does not incorporate, revert or merge another engineer's changes.
