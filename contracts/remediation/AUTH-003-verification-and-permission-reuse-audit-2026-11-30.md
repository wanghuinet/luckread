# AUTH-003 Boundary Audit — AUTH-005 Verification Reuse and Permission Catalog (2026-11-30)

Status: SOURCE-CONTRACT RECONCILIATION; runtime admission remains blocked.

## Additional source findings

- AUTH-005 already has a canonical contract for verification request, confirm and revoke operations. The contract references self-scoped `user.verification.manage` for request/revoke and token-bound verification for confirm.
- B01 identity capability reconciliation describes single-use, time-bounded, identity/channel/purpose-bound verification challenges, but its evidence is explicitly incomplete for API/event/persistence/runtime.
- AUTH-003 therefore must not build a parallel verification token authority or assume that the AUTH-005 contract itself proves a working verifier. AUTH-005 integration remains a prerequisite; its runtime, persistence and challenge-consumption concurrency evidence must be inspected and proven.
- AUTH-004 already references `user.credential.manage` for authenticated password change. This is evidence of contract use, not proof of W02 runtime permission enforcement or permission provisioning.
- Generic W02 `evaluateAuthorization` is a pure decision evaluator. It requires supplied checks and fails closed when checks are absent; it does not supply permission assignments or resolve them from a database.

## Decision for this stage

No route or credential write implementation is admitted yet. This stage does not silently choose W01 facade versus direct W02 public route. AUTH-003 route labels are public-authenticated and W02 is currently the session authority/runtime boundary; direct W02 routing is the most consistent candidate, but requires evidence of W02 public route CORS/rate-limiting/permission policy and explicit admission in a route contract. A W01 façade remains possible but is not justified by existing source.

## Next evidence/implementation gates

1. Inspect the canonical permission catalog, permission provisioning, assignment/evaluation stores and route policy wiring to prove the two AUTH-003 permission checks.
2. Inspect AUTH-005 runtime and tests to determine whether credential-bound verification can safely reuse its challenge service and atomic consumption.
3. Inspect AUTH-003 migration/schema uniqueness and existing username transition locks to define transactional cross-domain uniqueness without duplicate authorities.
4. Design and implement durable idempotency receipts only after the transaction/locking and schema boundary is admitted; W10 canonical JSON hashing is a reusable utility, not a durable receipt service.
5. Define rate-limit binding and explicit route/CORS behavior based on existing W02 policy.
6. Proceed with route/store implementation and test suite once these evidence gates are satisfied.

## Non-claims

No remote schema, runtime deployment, secrets, production credential CRUD, verification integration, migration execution or end-to-end security test is claimed.
