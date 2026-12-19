# AUTH-REGISTRATION-DIRECT-TO-W02 — Gate A implementation inventory

- Contract: `AUTH-REGISTRATION-DIRECT-W02`
- Inventory status: `PARTIAL — source-path and control-owner baseline`
- Baseline: main after PR #2645 merge, commit `7bb68692a0a199ce89276fde6de1599effea0694`
- Scope: App registration client, W01 registration route and persistence, W02 Better Auth boundary and registration prepare/recovery.
- Safety: read-only source inspection. No database queries, DDL, data mutation, secret changes, Worker deployment, or production cutover.

## 1. Confirmed current request path

```
App register screen
  -> app/lib/auth-flow-api.ts registerWithEmail()
  -> apiRequest('/auth/register')
  -> W01 /auth/register
  -> W01 AUTH-001 reservation + lease/fencing
  -> W01 calls W02 internal registration prepare
  -> W02 Better Auth sign-up/email (or pending-identity recovery)
  -> W01 Payload users projection
  -> W01 Neon consent + registration envelope completion
  -> App receives 201 PENDING_VERIFICATION
  -> App requests verification through existing W01 verification route
```

The app is therefore not currently direct-to-W02. W01 remains a synchronous registration coordinator and a failed W01/Payload write can still prevent a successful registration response after W02 has created an identity.

## 2. Source-of-truth and current ownership

| Capability | Current owner/path | Observed behavior | Required target |
|---|---|---|---|
| Public registration DTO | W01 `workers/W01-payload/src/app/auth/register/route.ts` | Parses identityType/identity/credential/username/consent | W02 versioned LuckRead API |
| Client registration | `app/lib/auth-flow-api.ts` | Calls `/auth/register` and sends AUTH-001 idempotency header | W02 registration API |
| Email normalization | W01 route + app helper | Lowercase/trim | W02 canonical policy |
| Username policy | W01 route | 6–32 ASCII alphanumeric | W02 canonical policy |
| Password policy | W01 route + app helper | 15–128 Unicode code points | W02 canonical policy |
| Consent/policy admission | W01 route + PRIV004 policy artifacts | Checks purpose/version and active policy window | W02 admission; preserve exact policy and evidence |
| IP rate limiting | W01 `enforceAuthRateLimit` | Uses `AUTH_REGISTER_LIMITER` and cf-connecting-ip | W02 distributed limiter and abuse budgets |
| Payload fingerprint | W01 `registration-fingerprint.ts` | HMAC-SHA-256 keyed digest over canonical registration payload | W02-owned keyed digest; no raw password persisted |
| Idempotency lease/fencing | W01 `registration-persistence.ts` | Neon `auth_registration_envelopes`, 90-second lease, fencing generation/token, 24-hour retention | W02-owned durable state machine, no process-local lock |
| Identity creation | W02 `registration-prepare.ts` | Calls Better Auth `sign-up/email`; confirms identity in Neon | W02 public boundary invokes the same provider adapter |
| Pending identity recovery | W02 `registration-prepare.ts` + rollback store | Existing pending identity is resumed only after password proof and state checks | Preserve credential proof, fail-closed recovery, no duplicate identity |
| Payload profile | W01 registration route | Synchronous find/create by immutable `identityId`; mismatch/duplicate fails request | W01 async idempotent projection |
| Consent + completed response | W01 Neon persistence | Commits consent and envelope after Payload write | Durable W02-owned record/outbox or explicitly approved authoritative persistence |
| Email verification request | App `requestEmailVerification`; current W01 public API | Registration screen separately requests verification | W02 public versioned endpoint; retain generic responses and resend limits |

## 3. Existing W02 capabilities and gaps

Confirmed:
- W02 public catch-all `/api/auth/*` delegates to the Better Auth provider adapter.
- W02 registration prepare route `/internal/auth/registration/prepare` requires `X-LuckRead-Caller: W01` and transport version 1.0.
- W02 recovery route `/internal/auth/registration/recover-existing` is also W01-only.
- W02 has a Neon registration rollback store for identity lookup, confirmation, and narrowly guarded pending-identity rollback.
- W02 owns Better Auth user/account/session/verification identity records and current account-state authority.

Not yet demonstrated by the inspected source:
- A public W02 LuckRead registration endpoint with stable DTO/error contract.
- W02-owned AUTH-001 idempotency envelopes, HMAC key binding, leases/fencing, replay responses, or reservation recovery.
- W02-owned durable consent evidence and policy admission equivalent to W01 PRIV004.
- A durable W02 registration-to-W01 projection outbox and consumer/replay/reconciliation path.
- End-to-end proof that W01 unavailability cannot prevent identity creation.
- H5/Web caller inventory and production caller/deployment inventory.
- Exact migration/retention disposition for existing W01 AUTH-001 envelopes and registration fingerprint key.

These are explicit Gate A open items, not assumed absent from the entire repository. They must be searched and proven before Gate A is marked complete.

## 4. Safety and migration constraints

1. Do not remove or disable the W01 route until every supported caller and rollback version is inventoried and the W02 path has passed isolated rehearsal.
2. Do not dual-write identities or call Better Auth sign-up from both W01 and W02.
3. Do not copy raw passwords, verification tokens, session cookies, or credential material into an outbox or projection message.
4. Do not make W01 Payload availability part of the W02 identity transaction.
5. Preserve pending-identity recovery semantics, AUTH-013 activation rules, username reservation/redirect behavior, and immutable W02 identity IDs.
6. Keep Payload Core and Better Auth Core unchanged.
7. Do not delete old AUTH-001 envelopes, secrets, database objects, or production resources as part of code implementation. Retirement needs a separately evidenced retention and rollback gate.
8. No production DDL, production Worker deployment, Cloudflare binding/resource mutation, or DNS change is authorized by this inventory.

## 5. Gate A completion checklist

- [x] Confirm App registration caller and request DTO.
- [x] Confirm W01 public registration route and core validation/security controls.
- [x] Confirm W01 AUTH-001 persistence and current ownership.
- [x] Confirm W02 internal registration prepare/recovery boundaries.
- [ ] Search all repository callers of W01 registration and verification routes (App, H5, Web, tests, external integrations).
- [ ] Inventory exact AUTH-001 tables, constraints, migration history, retention, and deployed-reader compatibility.
- [ ] Inventory PRIV004 consent policy artifacts, policy version source, consent evidence fields, and retention requirements.
- [ ] Inventory W01/W02 limiter bindings, Turnstile/challenge posture, and production secret names by presence only.
- [ ] Prove whether an existing W02 queue/outbox primitive can safely carry registration projection events.
- [ ] Map each remaining guarantee to a W02 implementation and named test before Gate B.

## 6. Required next implementation order

1. Complete the unchecked Gate A evidence items without changing runtime behavior.
2. Review and merge the governing direct-to-W02 contract.
3. Implement W02 public registration boundary, policy/consent, rate limiting, HMAC idempotency, lease/fencing and recovery.
4. Implement durable W02 projection intent and W01 idempotent consumer.
5. Add unit, Neon isolated integration, concurrency, fault-injection, and security regression tests.
6. Cut App/H5/Web over only after non-production rehearsal and separate deployment approval.
7. Retire W01 registration orchestration only after caller and rollback proof.

