# AUTH-003 Runtime Dependency Audit (2026-11-30)

Status: BLOCKED FOR SAFE CRUD IMPLEMENTATION until the unresolved authority dependencies below are reconciled. This is a source-level audit, not runtime verification.

## Confirmed source facts

- W02 is Neon-only and its runtime composition currently exposes account-state, principal, registration rollback, roles, sessions, MFA, and username-change stores. No AUTH-003 credential CRUD store/handler is composed.
- Better Auth is the session authority. Existing `resolveBetterAuthPrincipal` resolves session then reconciles W02 account state/effective role, but it does not authorize credential mutation permissions for a credential CRUD route.
- AUTH-003 schema exists (`auth_identities`, `auth_credentials`) with composite unique(kind, normalized_value), unique(value_hash), identity FK, lifecycle fields and timestamps. This is schema evidence only.
- AUTH-003 public projection is explicitly limited to credentialId/kind/active. No credential material, normalized values, hash, or verification metadata may be projected.
- Credential hash authority contract specifies HMAC-SHA-256 and server-only `AUTH003_CREDENTIAL_HASH_KEY` with optional previous key. Missing active key must fail closed. Do not use PAYLOAD_SECRET.
- API contract defines list/add/replace/remove, self scope, permission names, idempotency, normalized uniqueness, generic conflict behavior and cursor ordering.
- Username change runtime exists, but it is not demonstrated to be the authoritative username credential reservation/ownership path. Do not assume it can safely be reused for credential CRUD.
- Existing email verification and activation flows are Better Auth-owned; no evidence yet proves that an AUTH-003 add/replace route can safely join those flows without bypassing verification.
- Contract does not currently provide a verified durable operation-receipt implementation suitable for credential mutations.

## Critical implementation dependencies to resolve before mutation route

1. **Permission authority:** establish how `user.credential.read` and `user.credential.manage` are evaluated in W02 and how route-level policy can use the authenticated principal without trusting caller-supplied IDs.
2. **Verification handoff:** establish an existing verifiable email/phone verification path and credential-bound challenge lifecycle; additions/replacements must not become verified on API assertion alone.
3. **Username policy:** establish canonical reservation, cooldown, reactivation, uniqueness and cross-domain reconciliation with username-change state.
4. **Hash/key semantics:** align `valueHash` HMAC derivation with schema's uniqueness behavior, key overlap, legacy records, and normalization. Hash uniqueness alone must not be misrepresented as kind/value uniqueness.
5. **Durable idempotency:** add or reuse a store with owner+operation+fingerprint-bound replay, response-loss recovery, mismatch rejection and retention semantics. Do not accept an in-memory receipt.
6. **Safe removal:** prove a transactional recovery-safe login path check and race control, including concurrent removal of the last usable credential.
7. **Stable cursor:** API contract's ordering uses createdAt DESC and credentialId DESC; implement a canonical opaque cursor and owner-scoped keyset pagination.

## Suggested implementation architecture

- Add isolated AUTH-003 handler + store port.
- PostgreSQL adapter operates on W02 Hyperdrive pool and authenticated identity row, using parameterized SQL and transactional locks for safety-sensitive writes.
- Add durable operation receipts in the same transactional authority, unless an existing approved facility is proven suitable.
- Route resolution must be explicit and precede catch-all route fallthrough; all operations derive owner only from the resolved session principal.
- Keep verified email/phone operations blocked until a credential-bound verification adapter is admitted; do not create a parallel verification authority.
- Keep credential projections strictly whitelisted.
- Use appropriate tests for permission denial, inactive accounts, cross-owner ID lookup, malformed payload, normalization, concurrent uniqueness, receipt replay/mismatch, recovery-safe deletion races, verification gating, cursor tampering, redaction, rate-limit failure, DB outage and route precedence.

## Admission criteria

- Source and focused unit tests; PostgreSQL integration tests including concurrent sessions and response-loss/replay.
- Existing W02 worker CI, schema generator/verifier and security/contract gates.
- Runtime/remote schema readback and deployed commit evidence tracked separately; source tests alone do not establish production parity.
- No production migration, secret configuration, credential backfill, deployment or provider enablement performed by this audit.

