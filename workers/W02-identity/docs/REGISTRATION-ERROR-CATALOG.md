# W02 Registration Error Catalog

- Contract: `AUTH-REGISTRATION-DIRECT-W02`
- Owner: W02 Identity
- Status: HISTORICAL SOURCE-TRACED CATALOG — not current runtime or REG-S7 acceptance evidence; revalidate every public mapping against the current W02 route before reuse.
- Historical reviewed source base: `5effd432d052383315a6d153039e7b6d06ceae6a` (2026-12-23)
- Normative response format: RFC 9457 Problem Details for HTTP APIs.
- Compatibility: the current registration endpoint still emits the legacy `{ "error": { "code", "message" } }` envelope in several paths. This catalog records observed codes; it does **not** claim that every path has already migrated to `application/problem+json`.

## 1. Goals and invariants

1. Every public registration failure has a stable, documented, machine-readable `code`.
2. HTTP status is semantically correct and equals the RFC 9457 `status` member.
3. Client copy is localized independently of the stable code.
4. W02 owns all current public identity-domain and transport outcomes. W01 no longer provides public identity/email ingress; historical W01 edge codes below are retained only to explain old diagnostic records.
5. Better Auth codes are translated at the W02 provider adapter boundary; clients must not depend on raw Better Auth messages or undocumented upstream codes.
6. Never expose raw exception text, SQL/database details, table/constraint names, internal hostnames, secrets, tokens, Turnstile response bodies, cookies, credentials, or risk-engine internals.
7. Include a non-secret `requestId`/correlation identifier where available. It must not contain identity data.
8. Retry guidance is conveyed with `Retry-After` when applicable. Clients must not blindly retry non-idempotent operations with a new key.

## 2. RFC 9457 response contract

Target response media type: `application/problem+json`.

Required/common members:

| Member | Meaning |
|---|---|
| `type` | Stable problem-type URI, e.g. `https://luckread.com/problems/registration/validation-failed` |
| `title` | Stable short summary; localizable |
| `status` | Same HTTP status as the actual response |
| `detail` | Safe, user-actionable occurrence detail; omit when not safe |
| `instance` | Request/occurrence URI or opaque occurrence reference |
| `code` | LuckRead stable machine code (extension member) |
| `requestId` | Opaque support correlation ID (extension member, if available) |
| `retryable` | Boolean hint (extension member; never overrides HTTP semantics) |

Validation errors may add an `errors` array with safe field pointers. Do not echo submitted values.

Example (illustrative target shape; not a claim that all current routes already emit it):

```json
{
  "type": "https://luckread.com/problems/registration/validation-failed",
  "title": "Registration details are invalid",
  "status": 400,
  "detail": "Check the highlighted fields and try again.",
  "instance": "/api/v1/auth/register",
  "code": "VALIDATION_FAILED",
  "requestId": "opaque-request-id",
  "retryable": false,
  "errors": [{ "pointer": "#/username", "code": "USERNAME_INVALID" }]
}
```

## 3. Observed W02 registration codes

The following codes are present in the W02 registration operation route at the reviewed source base. The descriptions below are the canonical support interpretation, not raw implementation messages.

| Stable code | HTTP | Meaning / user action | Retry |
|---|---:|---|---|
| `VALIDATION_FAILED` | 400 | Request JSON or registration fields do not satisfy the registration contract. Correct the form. | No, until corrected |
| `IDEMPOTENCY_KEY_REQUIRED` | 400 | Missing or invalid idempotency key at the W02 boundary. Client/integration fault. | After client fix |
| `FORBIDDEN` | 403 | Request did not arrive through the authorized W01-to-W02 service boundary. | No |
| `INVALID_ORIGIN` | 403 | Request origin is not trusted. | No; investigate origin configuration |
| `CHALLENGE_REQUIRED` | 403 | Turnstile/risk challenge is required or not accepted. Complete a fresh challenge. | Yes, with fresh challenge |
| `REQUEST_TOO_LARGE` | 413 | Registration body exceeds the enforced size limit. | No; reduce request |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | Registration endpoint requires JSON. | No; correct client |
| `REGISTRATION_IN_PROGRESS` | 409 | Same operation is still being processed. Wait and query/retry with the same idempotency key. | Yes; `Retry-After: 1` |
| `USERNAME_TAKEN` | 409 | Username is unavailable. Choose another username. | No; change username |
| `REGISTRATION_UNAVAILABLE` | 409 | Registration identity conflict that is not safe to disclose more specifically. | No automatic retry |
| `REGISTRATION_OPERATION_CONFLICT` | 409 | Durable registration operation is fenced/conflicted. Preserve the same operation key and escalate if persistent. | Conditional |
| `CONSENT_CONFLICT` | 409 | Consent evidence conflicts with an existing immutable operation. Do not silently overwrite. | No automatic retry |
| `IDEMPOTENCY_KEY_EXPIRED` | 409 | The idempotency key has expired and cannot be reused. Start a new user-initiated attempt only after confirming the prior outcome. | Conditional |
| `CONSENT_POLICY_VERSION_INVALID` | 422 | Submitted consent policy version is not the currently admitted version. Refresh policy/terms and resubmit. | After refresh |
| `IDEMPOTENCY_KEY_REUSE_CONFLICT` | 422 | Same idempotency key was reused with a different payload. Use the original payload or start a new deliberate operation. | No blind retry |
| `RATE_LIMITED` | 429 | Per-identity/IP/global registration budget is exhausted. Wait for `Retry-After`. | Yes, after delay |
| `SERVICE_UNAVAILABLE` | 503 | Registration protection, persistence, or an upstream dependency is temporarily unavailable. | Yes, bounded backoff |
| `REGISTRATION_POLICY_UNAVAILABLE` | 503 | Runtime registration policy is missing, invalid, or not currently admissible. Operator action required. | No client retry |
| `REGISTRATION_FINGERPRINT_UNAVAILABLE` | 503 | Required registration fingerprint key/configuration is unavailable or invalid. Operator action required. | No client retry |

### Notes on existing implementation mappings

- `RegistrationPrepareError.INVALID_INPUT` maps to `VALIDATION_FAILED` (400).
- `RegistrationPrepareError.INVALID_ORIGIN` maps to `INVALID_ORIGIN` (403).
- `RegistrationPrepareError.USERNAME_TAKEN` maps to `USERNAME_TAKEN` (409).
- Generic identity conflict maps to `REGISTRATION_UNAVAILABLE` (409).
- Registration operation-store `FENCED` maps to `REGISTRATION_OPERATION_CONFLICT` (409); other store failures map to `SERVICE_UNAVAILABLE` (503).
- Consent-store `CONFLICT` maps to `CONSENT_CONFLICT` (409); other store failures map to `SERVICE_UNAVAILABLE` (503).
- Risk guard limited/challenge/unavailable maps to `RATE_LIMITED` (429), `CHALLENGE_REQUIRED` (403), and `SERVICE_UNAVAILABLE` (503).
- Raw Better Auth provider errors must be normalized by the W02 provider adapter. For example, the currently handled upstream username conflict `USERNAME_IS_ALREADY_TAKEN` becomes LuckRead's `USERNAME_TAKEN`. Do not expose the upstream string to clients.

## 4. Retired W01 ingress and transport codes — historical only

The following entries describe the former W01 registration proxy architecture. They are retained only to interpret old logs and historical incident records; they are **not** current supported public API outcomes and must not be used as a reason to restore W01 auth/email ingress.

| Historical code | HTTP | Historical meaning |
|---|---:|---|
| `NOT_FOUND` | 404 | Former W01 registration ingress gate concealed a disabled/internal-only route. |
| `SERVICE_UNAVAILABLE` | 503 | Former W01 proxy/transport could not complete the W02 call. |
| `RATE_LIMITED` | 429 | Former W01 ingress limiter rejected a request before W02 execution. |
| `VALIDATION_FAILED` | 400/422 | Former W01 request adapter rejected malformed input before forwarding. |

As of the merged W02 authority migration (PR #2830), first-party App/H5 identity requests target W02 directly and the W01 public registration, verification, password, session, profile and Resend proxy routes have been removed from source. W01 is content-side only. Do not interpret the old 2026-12-24 `REGISTRATION_INGRESS_MODE=public` observation as current desired architecture or as a current release prerequisite. Production SSO route ownership and deployment remain a separate runtime cutover gate.

## 5. Email verification and resend

Email verification is part of the registration lifecycle, but its errors must be cataloged from the actual W02 send/consume routes and provider adapter before declaring this section complete. In particular, preserve distinctions between:
- invalid/expired/already-consumed verification token;
- resend cooldown or rate budget exhaustion;
- provider rejection or timeout;
- verification persistence failure;
- account activation / AUTH-013 journal failure.

Do not infer inbox delivery from an accepted HTTP response or provider API request. A real mailbox confirmation remains a separate production acceptance step.

## 6. Codes that must not be invented or falsely promised

The following strings appeared in earlier troubleshooting discussions but are **not** established here as guaranteed W02 response codes unless the current route emits them:
- `EMAIL_ALREADY_EXISTS`
- `TURNSTILE_FAILED`
- `INTERNAL_ERROR`

Duplicate-email outcomes must be mapped based on the actual W02/Better Auth response and privacy policy. Do not reveal whether an email is registered where doing so would enable account enumeration; prefer a generic identity conflict where required.

## 7. Client and support behavior

- Clients branch on `code`, never on localized `message` text.
- Unknown codes fall back to a generic safe error and preserve `requestId` for support.
- Show the user only a safe message and opaque error/request ID; never show stack traces or provider/database details.
- For a report, ask the user for: exact code, approximate time with timezone, page/platform, and request ID if shown. Never ask for passwords, verification links, Turnstile tokens, cookies, or internal test tokens.
- Support maps `requestId` to protected server logs. Logs must be redacted and access-controlled.

## 8. Required implementation follow-up before REG-S7

This document is a source-backed initial catalog, not a claim that error handling is fully standardized. Before marking the error-code work complete:

1. Enumerate every W02 registration, verification-send, verification-consume, and resend response path.
2. Add one shared W02 problem-response builder and stable problem-type registry.
3. Normalize Better Auth/provider, Neon/store, Turnstile, and W02 internal exceptions at the W02 boundary.
4. Preserve existing stable codes where clients already depend on them; version any breaking semantic change.
5. Keep W01 out of the public identity/email path. Add/retain regression coverage that fails if W01 auth/email proxy routes or provider integrations return.
6. Align Web, H5, and Expo clients to the same code catalog and localized message mapping.
7. Add contract tests asserting code, HTTP status, content type, redaction, retry headers, and unknown-code fallback.
8. Add tests proving no secrets, credentials, raw email, SQL errors, provider bodies, or internal hostnames appear in public errors.
9. Verify same-HEAD CI and production controlled flow. Documentation alone does not make REG-S7 or REG-S8 VERIFIED.

## 9. References

- RFC 9457 — Problem Details for HTTP APIs: https://www.rfc-editor.org/rfc/rfc9457.html
- Better Auth error reference: https://better-auth.com/docs/reference/errors
- Better Auth client error handling and `$ERROR_CODES`: https://better-auth.com/docs/concepts/client#handling-errors

## 10. Change record

- 2026-12-23: Initial source-backed catalog created against main `5effd432d052383315a6d153039e7b6d06ceae6a`. The catalog deliberately distinguishes observed W02 codes, historical W01 ingress codes, and verification codes requiring further source tracing.
- 2026-12-25: PR #2835 retired the historical W01 ingress disposition from current guidance; direct W02 public identity ownership is authoritative. Section 13 is explicitly historical and prior W01-forwarding/manual-runtime statements are not current W02 deployment evidence.


## 11. Source-traced email resend behavior (2026-12-23)

The W02 `handleEmailVerificationSendBudgetGate` currently has these observable outcomes:

- If the resend budget is exhausted, it returns HTTP `202` with an empty body and `cache-control: no-store`. This is intentional non-enumerating behavior; it does **not** currently expose a distinct `RATE_LIMITED` code to the client.
- If budget enforcement itself fails, it returns HTTP `503` with `{ error: { code: 'SERVICE_UNAVAILABLE' } }`.
- If the budget allows the request, W02 forwards it to Better Auth.
- The Resend adapter logs safe diagnostic codes such as `AUTH_EMAIL_DELIVERY_UNCONFIGURED`, `_TIMEOUT`, `_NETWORK_FAILURE`, `_REJECTED`, and `_ACCEPTED`, together with an opaque delivery attempt ID. These are **server-side diagnostic codes**, not confirmed public API response codes.
- Provider acceptance (`_ACCEPTED`) does not prove inbox delivery. Provider rejection/network failures are thrown into Better Auth's callback path; the exact client-visible mapping must be verified with route-level tests before documenting a public code.

Therefore support must not tell a user that a resend cooldown will necessarily show `RATE_LIMITED`; current behavior can deliberately return an empty `202`. The public API error contract for resend and token consumption remains a follow-up implementation/test task.


## 12. Source-traced verification-link and delivery diagnostics (2026-12-23)

### Verification-link construction

- `buildEmailVerificationCompletionUrl` only accepts the canonical LuckRead origin and Better Auth `/api/auth/verify-email` path.
- Malformed/untrusted source URLs throw internal sentinel errors `EMAIL_VERIFICATION_URL_INVALID`; malformed, duplicate, missing, too-short, too-long, or invalid-character tokens throw `EMAIL_VERIFICATION_TOKEN_INVALID`.
- These are internal adapter exceptions during email-link construction, **not yet proven public HTTP error codes**. They must be normalized at the W02 API boundary if they can escape a request path. Never expose the token or generated verification URL in logs or error responses.
- The user-facing completion route is `/api/v1/auth/verification/complete`; the raw Better Auth verification endpoint is not intended to be the public client entry point.

### Resend provider diagnostic namespace

The Resend adapter emits server-side diagnostics using one of these prefixes:

- `AUTH_EMAIL_DELIVERY` for email verification;
- `AUTH_PASSWORD_RESET_DELIVERY` for password reset.

Suffixes currently emitted are `_UNCONFIGURED`, `_TIMEOUT`, `_NETWORK_FAILURE`, `_REJECTED`, and `_ACCEPTED`. Each event includes an opaque `deliveryAttemptId`; it does not log recipient, message body, verification URL, or credentials. These values are operator diagnostics only and must not be shown to the user as public error codes without a separately tested mapping.

### Verification token consumption

The current W02 route delegates token consumption to Better Auth through its identity-provider handler. This source review did not establish a LuckRead-owned stable public code/status mapping for invalid, expired, or already-consumed tokens. Until contract tests pin the actual Better Auth response on the direct W02 route, clients must use a safe generic verification failure message and report the opaque request/correlation ID if available. Do not invent `TOKEN_EXPIRED`, `TOKEN_INVALID`, or `TOKEN_ALREADY_USED` as guaranteed public codes yet.


## 13. Historical W01 ingress disposition — superseded by PR #2830

This section records the pre-migration W01 proxy arrangement and the 2026-12-24 read-only observation that its deployed ingress mode was `public`. It is **historical only** and is not current architecture or a release prerequisite.

After PR #2830, first-party App/H5 identity requests target W02 directly. W01 no longer forwards public registration, verification, password, session, profile or Resend webhook requests through `W02_AUTH`; that binding remains only for internal content-principal resolution. The W01 operator token and `REGISTRATION_INGRESS_MODE` are not part of the current public identity flow.

Earlier manual acceptance statements recorded here describe the prior runtime topology and must not be reused as proof of the current W02 direct-route deployment, current provider dashboard, inbox receipt, or current non-production failure/recovery acceptance. The latest source and operational evidence is tracked in `docs/architecture/evidence/AUTH-W02-EMAIL-OWNERSHIP-STAGES.md`.
