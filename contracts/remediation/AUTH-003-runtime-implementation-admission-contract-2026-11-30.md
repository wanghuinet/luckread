# AUTH-003 Runtime Implementation Admission Contract (2026-11-30)

Status: IMPLEMENTATION_PLAN / NOT GREEN. This contract is scoped to W02 Identity and credential lifecycle; it does not admit production credential-management operations.

## Verified gap

- W02 entrypoint composes existing Neon runtime stores and Better Auth handlers, but no AUTH-003 credential-management route/store is wired.
- AUTH-003 schema migration exists for auth_identities and auth_credentials; generator and schema verifier do not constitute runtime implementation.
- Canonical API contract specifies list/add/replace/remove, self scope, permissions, idempotency, normalized uniqueness, generic conflict responses, and credential-safe projection.
- Better Auth remains the authentication/session authority. Do not modify Better Auth core or Payload core.

## Non-negotiable implementation boundary

- Only session-derived principal/user ID may determine owner. Request body, query, headers or credential ID must never select another user.
- Fail closed if session, account-state, authorization, rate limiting or persistence authority is unavailable.
- Authenticate and check ACTIVE account state and permission before mutation.
- Never log, return or persist plaintext submitted credential values beyond the minimum required to normalize and write. Never return normalized values, hashes, verification material, or direct internal IDs.
- Database uniqueness is authoritative for kind + normalized_value; race losers return a generic conflict, without account existence disclosure.
- Idempotency-Key is mandatory for add/replace/remove. Replay behavior must be bound to owner + operation + canonical fingerprint; differing payloads for same key must conflict. Do not claim idempotency until durable storage/replay behavior exists.
- Remove must preserve a recovery-safe login path. If removal would leave the account without an eligible login credential, deny mutation.
- Email/phone additions or replacements must not become verified by assertion or API mutation. Existing trusted verification flow must be integrated or operation must remain blocked until verification is completed. Username rules/reservation policy must reuse existing authority rather than invent a parallel namespace.
- Use contract-approved normalization: username/email trim + NFC + casefold; email must not receive provider-specific transformations. Phone requires validated E.164 parsing; do not approximate E.164 with a regex.
- All SQL values parameterized. Mutations use transactional semantics and concurrency-safe uniqueness.
- DTO projection strictly follows contract: credentialId, kind, active only.

## Required runtime operations

1. GET /auth/credentials: authenticated self only; cursor/limit per contract; stable createdAt DESC, credentialId DESC; bounded page size; no values or verification data.
2. POST /auth/credentials: require Idempotency-Key, exact request schema, normalization, eligibility and persistence uniqueness. For kinds requiring verification, no ACTIVE verified login authority until verification workflow completes.
3. PUT /auth/credentials/{credentialId}: require Idempotency-Key; credential ID is opaque lookup key scoped to authenticated owner; kind immutable; value replacement only after validation and required verification.
4. DELETE /auth/credentials/{credentialId}: require Idempotency-Key; scoped ownership; recovery safety guard; lifecycle handling.

## Implementation and validation plan

- Review permission source, rate limit binding, username reservation/cooldown, email/phone verification and recovery rules before coding; identify their authoritative store/handler.
- Add isolated store port and PostgreSQL adapter, transaction/locking strategy, durable idempotency receipt if existing shared facility is not suitable.
- Wire handler, runtime store and entrypoint with explicit route precedence and no bypass.
- Tests: unauthenticated; inactive account; cross-account; malformed inputs; normalization; race conflict; idempotency replay/mismatch; verification required/not complete; recovery-safe remove; projection redaction; pagination; persistence outage fail-closed; logs redaction; route wiring.
- Run focused W02 tests and all existing W02 gates, migration generator/checks, contract admission and security gates.
- Verify Neon schema/readback, remote runtime and deployed-commit parity separately; source tests alone cannot close those evidence requirements.

## Evidence semantics

The current phase is blocked until source implementation and tests exist. Schema-only or structural probes are not implementation proof. Production rollout, provider verification, account backfill, migration execution, and deployment are outside this PR and require separate authorization/evidence.
