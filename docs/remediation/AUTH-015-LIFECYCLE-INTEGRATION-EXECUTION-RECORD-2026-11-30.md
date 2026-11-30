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

## Additional source/contract reconciliation (main SHA above)

- The lifecycle adapter defines request, cancel, advance-to-pending, completion, deleted-account reactivation and reactivation completion transitions, with row locking/version checks and AUTH-013 journal persistence in the same transaction. Session rows are deleted when transition targets are in the adapter's invalidation set. This does not establish deployed API wiring or downstream cleanup.
- The adapter policy includes a 15-day cancellation/advance window and a 30-day reactivation window, and requires a global effective role granting `user.reactivate`. The canonical state enum in `src/account/account-state-transition.ts` includes `RESTORED` and `REACTIVATED`, whereas the selected adapter uses `REACTIVATED` then `ACTIVE`; reconcile the complete state machine before wiring.
- `contracts/api/user-account-operation-policy.v1.json` explicitly records `requestAccountDeletion` and `cancelAccountDeletion` as MISSING, with idempotency, reauthentication, grace-period, cancellation-window, audit, retention, anti-abuse, integration and security-E2E evidence required. The generic `transitionAccountState` operation is CONTRACTED_PARTIAL and not a substitute for the deletion workflow.
- Runtime composition in `workers/W02-identity/src/neon/runtime.ts` currently composes the account-state transition store and other W02 stores; the selected composition does not show an AUTH-015 lifecycle store being wired into deployed runtime. This is source-excerpt evidence, not a full import/route graph assertion.

### Concrete gap to resolve before implementation

The existing PostgreSQL lifecycle adapter is a test-only persistence slice, not a complete workflow. Wiring it directly to a public route would be unsafe/incomplete because durable idempotency receipts, reauthentication/step-up, authorization admission, deletion operation orchestration and fan-out acknowledgement/recovery remain contract requirements. The next code stage must first resolve the state machine, API/DTO, operation-receipt and outbox ownership, and store/runtime composition without duplicating AUTH-013 journal or existing transition authority.


## Formal implementation-admission correction (2026-11-30)

**This workstream is not implementation-authorized.** Repository canonical reconciliation on main explicitly states:
- AUTH-015 `BLOCKED_NOT_GREEN`, `implementationAuthorized: false`;
- B01 `NOT_GREEN`, AUTH-015 `apiRefs`, `workerRefs`, `testRefs`, and `evidenceRefs` remain empty;
- the deletion-request and restoration OpenAPI candidates are discovery-only and must not be promoted;
- request/cancel API policy entries are MISSING;
- no implementation, Worker, Queue, binding, persistence schema or feature API promotion is admitted by the reconciliation.

Canonical decision documents reviewed:
- `contracts/alignment/mapping-batches/AUTH-015-real-evidence-reconciliation.v1.md`
- `docs/change-control/CC-MAPPING-0-AUTH-015-SELF-DELETION-AUTHORIZATION-RECONCILIATION-2026-11-06.md`
- `docs/change-control/CC-MAPPING-0-AUTH-015-W08-W10-DELETION-EXECUTION-OWNERSHIP-RECONCILIATION-2026-11-06.md`

The earlier sections of this record are source-gap reconnaissance only; references to potential implementation stages are not an admission or authorization to implement. Correct next step is contract admission/reconciliation, not code implementation. Do not modify runtime source, API/OpenAPI bindings, entity/field catalogs, Worker refs, D1/Queue/bindings or migrations until the canonical authorization is formally changed through the required repository process. The exact main SHA reviewed is `1a61ce5b561dc2d52c53ef5ab21225bc41d3d522`.

This correction supersedes any implication in the earlier record that AUTH-015 implementation could begin immediately.
