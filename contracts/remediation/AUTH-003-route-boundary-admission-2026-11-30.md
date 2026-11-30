# AUTH-003 Public Route Admission and Boundary Analysis

Status: BLOCKED / DESIGN ADMISSION REQUIRED. Source inspection at the reconciliation SHA `6df3af75a62702f0f46f9db42d235ed25b595b04`.

## Routing evidence
W02 `src/index.ts` currently routes Better Auth at `/api/auth...`, and separately admits internal caller routes including principal, username state/change, session list/revoke/logout, MFA, and role authorization. There is no admitted `/auth/credentials` route family in the inspected entrypoint.

The existing username change endpoint is explicitly internal W01 transport (`X-LuckRead-Caller: W01`, transport version header) rather than a public self-service API. The AUTH-003 contract, however, labels its operations `public_authenticated`. This creates a boundary decision: expose W02 directly to the public app with its own session/CORS/rate-limit/authorization policy, or introduce a W01 facade that delegates to a W02 internal operation under authenticated service transport. The latter must not turn W01 into a credential data authority or allow userId from caller payload to determine ownership.

## Admission questions that cannot be inferred
- Whether AUTH-003 endpoints are intended to be public W02 routes or W01 delegated routes.
- Which permission assignment/authorization service currently provides user.credential.read/manage and whether these permissions are provisioned.
- Whether a trusted credential-verification operation already exists for email/phone/username additions and replacement.
- Whether an approved persistent operation-receipt schema/service can be reused or a migration is needed.
- Which API rate-limit bindings and policy should govern these mutations independently from existing username change limiters.

## Safe next implementation increment
Before CRUD writes, admit the route boundary and permission authority, then implement the store and route in that admitted boundary. Do not add a public endpoint that is effectively a mutation bypass or assume internal W01 headers constitute user authentication. Preserve the session-derived owner. Explicitly block unverified email/phone operations until trusted verification handoff exists.

## Evidence
- `workers/W02-identity/src/index.ts`: current routes and Better Auth catch-all.
- `workers/W02-identity/src/auth/username-change.ts`: principal/account-state authentication, caller transport checks, rate limits, and username policy.
- `workers/W02-identity/src/neon/username-change-postgres.ts`: transactional username transition and existing AUTH-003 uniqueness cross-checks.
- `contracts/api/AUTH-003-credential-management-contract.v1.json`: public authenticated route labels and mutation contract.
- `contracts/security/AUTH-003-credential-hash-key-authority.v1.json`: HMAC authority.
