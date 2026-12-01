# AUTH-003 Permission / Verification Reuse Gate — Updated Source Review (2026-11-30)

## Findings from source review

- The canonical permission catalog `contracts/authz/permissions.json` exists and is the source for permission + scope authorization. The W08 documented evaluator consumes trusted W02-resolved role assignment context. It is not a standalone W02 identity credential authorization API.
- AUTH-005 is a separate contract surface; the inspected W02 challenge-verification file concerns Better Auth MFA challenge records, not email/phone verification challenges. These are different purposes and must not be conflated.
- W02 has a durable MFA audit receipt subsystem and PostgreSQL receipt reconciliation. It is event/audit delivery receipt lifecycle, not necessarily a request mutation idempotency receipt; do not reuse it as a credential CRUD idempotency mechanism without adapting its transactional semantics and owner/fingerprint invariants.
- W02 entrypoint has internal identity/session/MFA routes and Better Auth public handler. No credential-management route was established in the inspected source.

## Required corrective caution

Earlier audit notes mentioned AUTH-005 challenge reuse as a potential dependency. This review narrows that claim: the inspected MFA challenge verification and MFA audit receipt implementations do not demonstrate an AUTH-005 email/phone verification challenge adapter. AUTH-003 verification must bind to the AUTH-005 channel/purpose and credential value and must not use MFA challenge records.

## Admission gates remaining

1. Read canonical catalog entries for credential read/manage and determine enforcement layer and provisioned permissions; catalog presence alone is insufficient.
2. Route-boundary policy including CORS, authentication, limiter and scope must be admitted.
3. AUTH-005 runtime service for credential value, channel and purpose, challenge atomic consumption, verified-at persistence and expiry/revoke must be proven or implemented.
4. Credential mutations need an independent durable operation-receipt table/adapter with owner+operation+fingerprint, response replay and transaction/concurrency semantics. MFA audit receipt code is not assumed equivalent.
5. Enforce transactionally username/credential uniqueness, last recovery path safety, redaction, cursor pagination and replacement/removal semantics.

No source code implementation, remote migration, production configuration, deployment or runtime test is claimed in this audit.
