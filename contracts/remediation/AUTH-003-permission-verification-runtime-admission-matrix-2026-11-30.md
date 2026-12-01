# AUTH-003 Permission and Verification Runtime Admission Matrix

Date: 2026-11-30. Source-level findings only.

| Dependency | Existing evidence | What it does not prove | Gate |
|---|---|---|---|
| Credential permission names | AUTH-003 contract and AUTH-004 password-change contract reference `user.credential.manage`; AUTH-003 list references `user.credential.read` | W02 route-time grant evaluation, permission provisioning, per-operation self-scope enforcement | Inspect catalog, assignments, and W02 route evaluator; admission test required |
| AUTH-005 | Verification API contract (request/confirm/revoke), token-bound confirmation | Runtime challenge handler, atomic single-use, identity/channel/purpose binding, integration with credential rows | No credentials marked verified through API assertions; require verified service interface |
| W08 permission engine | W08 contract describes trusted W02-resolved role context and catalog evaluator | W02 identity route can safely invoke W08 or that W08 applies to identity lifecycle permissions | Do not add a cross-worker dependency without explicit contract |
| Idempotency | W10 canonical JSON/hash helper | Receipt persistence, mutation atomicity, replay, key ownership and response reconstruction | AUTH-003 durable transactional receipt schema/adapter |
| Username | W02 username-change transactional store cross-checks auth_credentials uniqueness and reservations | A reusable credential CRUD lifecycle, replacement semantics, verification integration, safe concurrent removal | Treat username-change as separate lifecycle until proven reusable |

## Implementation recommendation (not authorization)

The least-surprising boundary is W02 session authority and W02 Neon transaction, with direct session-authenticated route only after public route policy, CORS and rate limits are contracted and tested. Keep permission decision source explicitly resolved; do not infer from account layer or caller header alone. W01 transport is not a substitute for session-derived principal.

A separate W08 permission call is not presently admitted by the source evidence: W08 is described as evaluating trusted role context, while W02 identity owns credential lifecycle. Cross-worker dependency must be explicit and failure-closed.

## Required test matrix

- read and mutation permissions independently denied/allowed;
- principal resolved from Better Auth session; body/query IDs ignored;
- ACTIVE account and permission failures fail closed;
- token-bound verification adapter only, single-use and race-tested;
- concurrent uniqueness across credential and username change;
- operation receipt transactional replay/mismatch/recovery;
- last-login-path removal protected under concurrency;
- credential redaction in logs, errors and DTO;
- route CORS, rate-limit missing binding and route precedence fail closed.

No production operation, remote evidence, migration, deployment, or secret setup is claimed.
