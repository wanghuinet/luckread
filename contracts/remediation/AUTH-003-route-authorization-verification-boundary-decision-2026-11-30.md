# AUTH-003 Route / Authorization / Verification Boundary Decision (2026-11-30)

Status: DESIGN DECISION PROPOSED; runtime remains NOT VERIFIED. This decision is a narrow design admission, not production authorization.

## Boundary
- Canonical public-authenticated self-service route family is W02 Identity: GET/POST `/auth/credentials`, PUT/DELETE `/auth/credentials/{credentialId}`.
- Better Auth session is the sole user authentication authority; resolve the principal server-side. Owner is always that principal. Ignore/reject userId/owner fields in input.
- W01 may call these endpoints only through an explicitly contracted service delegation, not as credential authority. No delegation path is admitted by this decision.
- Route-level CORS, rate limiting, permission assignment/evaluation and principal/account-state resolution remain mandatory gates. If absent/unbound, endpoint must not be exposed.

## Permission enforcement gate
- GET requires `user.credential.read` scoped to self.
- Mutations require `user.credential.manage` scoped to self.
- Do not infer permission from layer/role alone or caller-provided headers. Existing pure evaluator is not a permission-assignment provider.
- Implementation must identify a concrete authoritative permission resolution path and tests before enabling routes. Missing authority denies.

## Verification gate
- Email/phone additions and replacements are pending/unusable until a credential-value, channel, purpose-bound AUTH-005 verification operation has been proven integrated, with atomic single-use consumption and verified state persisted transactionally.
- No MFA records, MFA challenge flow, user assertions, or request flags may satisfy credential verification.
- Username changes/credential uniqueness must coordinate with the existing username-change authority and reservation logic; no parallel namespace is allowed. If transactional coordination cannot be established, username mutation is disabled.

## Mutations and recovery safety
- Durable receipt is separate from MFA audit receipts; idempotency keys bind principal, operation, canonical request fingerprint, and reconstructable response. Same key/different payload conflicts. Receipt and mutation must be atomic.
- Concurrency-safe removal/replace must ensure the account retains an eligible login/recovery path. Account state ACTIVE, authorization, rate limit, and transaction checks are fail-closed.
- DTO is limited to contract-authorized fields. No normalized values, hash, token, verification metadata, secrets, or raw values in logs/errors.
- Use parameterized SQL, bounded pagination, deterministic ordering, generic uniqueness conflicts and race-safe database constraints.

## Required admission tests before runtime route can be enabled
1. Session-derived owner; foreign IDs/body/query/header spoofing rejected.
2. Read/manage permission independently denied and allowed; missing permission authority denied.
3. ACTIVE state, CORS and rate-limit bindings; fail-closed behavior for missing bindings.
4. AUTH-005 channel/purpose/value binding, expiry, single-use and concurrency; pending credentials not login eligible.
5. Uniqueness races across credential and username lifecycle.
6. Idempotency replay, fingerprint mismatch, crash/rollback and concurrent requests.
7. Concurrent last-login-path removal/replacement denial.
8. Cursor bounds/order, DTO allowlist, secret redaction.
9. Route precedence and public exposure check.

## Release boundaries
No remote migration execution, secret provisioning, production enablement, deployment, real credential mutations or end-to-end production test are admitted. These gates must be independently evidenced and remain blocked until their implementation and test evidence is reviewed.
