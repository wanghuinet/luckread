# Evidence v1 Expired Artifact Review — Batch 02

- Review date: 2026-12-06
- Registry: `contracts/evidence/mapping-0-evidence-registry.v1.json`
- Scope: 21 v1 evidence records across 13 Actions runs classified `ARTIFACT_NOT_FOUND` by the external provenance metadata audit.
- Method: inspect registered claims/statuses, run/job checkout SHA, job output, deployment references, artifact upload digests, retention and current artifact availability.
- Safety: read-only historical review; no reruns, deployments, D1 writes, registry changes or evidence promotions.

## Summary

All 13 jobs completed successfully and their job checkout SHA matched the source SHA recorded in the associated v1 evidence records. Each referenced artifact had been successfully uploaded at run time, but none is currently retrievable through the Actions artifact API.

Retention:
- 2 runs used 14-day retention.
- 11 runs used 30-day retention.
- All retention windows elapsed by this review date.

This batch contains mixed evidence quality: source-level test results, local D1 runtime probes, remote D1 probes, deployed remote HTTP E2E, production runtime cache/media checks, and a live MFA security run. They are not interchangeable. The report does not broaden any registered claim or change any status.

## 1. AUTH-013 W02 runtime source verification

- Evidence: `EVD-AUTH013-RUNTIME-SOURCE-LOCAL-001`
- Run/job: [36431940464](https://github.com/wanghuinet/luckread/actions/runs/36431940464) / `108960049151`
- Registered and actual checkout SHA: `0af2fcb66b6bb54ace065b7debe5559a80a285a4`
- Result: success; 2 test files and 23 tests passed; TypeScript check passed
- Artifact: `10973254137`, 1,017 bytes; SHA-256 `5c154a9322abc0d3aa7afd078d81d5646b978ce55392cc3f2320e8a39b6bb8d9`
- Retention: 14 days; currently unavailable

The registry describes exact-source W02 typecheck and AUTH-013 account-state/publication-journal tests: atomic state+journal writes, stale If-Match rejection, rollback, canonical permission/approval enforcement, lifecycle preconditions, session invalidation side effect and trusted-principal authorization.

**Disposition:** preserve `CREATED`. This is source-level test evidence only. It does not prove public W01 HTTP E2E or production deployment.

## 2. AUTH-004 remote HTTP E2E — three records

- Evidence IDs:
  - `EVD-AUTH004-B12-REMOTE-HTTP-E2E-001`
  - `EVD-AUTH004-B12-PROTECTED-ACCOUNT-ENUMERATION-001`
  - `EVD-AUTH004-B12-SESSION-LIFECYCLE-REMOTE-001`
- Run/job: [36455724050](https://github.com/wanghuinet/luckread/actions/runs/36455724050) / `109041444298`
- Registered and actual checkout SHA: `7104cc3d4e29ef62f1ae59d9ed5fcca770a12f0e`
- Deployment run: `36455540585`, deployment head SHA matches
- W01 endpoint: `https://luckread-w01-payload.wanghui-79b.workers.dev`
- Result: job success; remote migration precondition passed; remote E2E script executed
- Artifact: `10984999026`, 5 files, 12,042 bytes; SHA-256 `cd7578a21af534567f4372c1bd44658391832a5dd3b1fddc3616198a75218b10`
- Retention: 30 days; currently unavailable

The job log confirms the exact deployed source, deployment run identity, remote W01 log tail, and execution of `scripts/auth-004-remote-e2e.mjs`. It does not print the complete assertion result payload; the registry note and expired archive contain the detailed claims.

The registry records that the remote probe covered:
- existing-account and missing-account reset requests with indistinguishable 202/no-body behavior;
- password change retaining the current session while revoking the other pre-change session;
- reset invalidating the pre-reset session and creating exactly one native reset session;
- replay and expired reset-token rejection.

**Disposition:** preserve all three existing `VERIFIED` statuses and their inherited tested-deployment scope. The exact source/deployment linkage is confirmed; full response-level revalidation is blocked by the expired archive.

## 3. AUTH-013 remote lifecycle transition matrix

- Evidence: `EVD-AUTH013-LIFECYCLE-MATRIX-REMOTE-001`
- Run/job: [37208063552](https://github.com/wanghuinet/luckread/actions/runs/37208063552) / `111453344052`
- Registered and actual checkout SHA: `9a16b10abb3795c7d4bffd21ec98ca26ede66174`
- Result: job success; `AUTH_013_LIFECYCLE_MATRIX=PASS`
- Artifact: `11305782085`, 2,492 bytes; SHA-256 `51bf511c19f1bd7ddcda6f9b1933706dec591956d7488663c2064efd1f5b43ac`
- Retention: 14 days; currently unavailable

The job log prints a structured PASS result and the final matrix marker. The registry says all 26 canonical account-state transitions passed target-state, account_state_version increment, exactly-once `auth_013_publication_journal`, canonical `identity.account_state_changed` event and contracted session-revocation assertions. The negative ACTIVE→BANNED case without required approval was rejected with FORBIDDEN and state/version remained unchanged. Registry note says synthetic users, sessions and journal rows were deleted and cleanup verification passed.

**Scope limit:** this closes the remote 26-transition matrix sub-gate only. It does not close deletion/recovery precondition semantics, feature-wide HTTP/security convergence, or cache/deindex/feed/search convergence.

**Disposition:** preserve existing `VERIFIED`; archive unavailable, and no new execution is claimed.

## 4. AUTH-002 remote runtime attempt 3 — five records

- Evidence IDs:
  - `EVD-AUTH002-B28-GATE1-SCHEMA-REMOTE-003`
  - `EVD-AUTH002-B29-SESSION-RUNTIME-REMOTE-003`
  - `EVD-AUTH002-B30-SECURITY-NEGATIVE-REMOTE-003`
  - `EVD-AUTH002-B31-CONCURRENCY-REMOTE-003`
  - `EVD-AUTH002-B32-EXTENSION-CORRELATION-REMOTE-003`
- Run/job: [37116825115](https://github.com/wanghuinet/luckread/actions/runs/37116825115) / `111187995592`, attempt 3
- Registered and actual checkout SHA: `13c51931519bab7f1e824c856dafc2915f0fcb3d`
- Deployment run: `37116708028`; deployment head SHA matches
- W01 endpoint: `https://api.luckread.cn`
- Result: job success; `AUTH-002_RUNTIME_EVIDENCE_VALIDATION_PASS`
- Primary artifact: `11272196967`, 6,996 bytes; SHA-256 `cf792011d07186bf6d6c5f9757f96a40173b3785c5b9661e3960205b6c66abf7`
- Additional diagnostic artifact: `11272202032`, 679 bytes; SHA-256 `dce1bb9f042c126f54154cf4b876bac9cc962a5f76261b556139a462cdcf3ec1`
- Retention: 30 days for both; currently unavailable

The log prints `gate1Accepted=true`, `negativeCasesPassed=true`, and `concurrencyCasesPassed=true`, followed by the runtime evidence validator PASS marker. The registry records:
- Gate-1 remote schema/migration history, users/users_sessions/auth_session_state and required indexes/extensions;
- native Payload login/session creation, validation, idempotent second logout and post-logout denial;
- refresh predecessor replay, wrong-device, revocation precedence, expired session, missing extension state, wrong-user binding and stale tokenVersion/access-tokenVersion denial;
- four concurrent refreshes with exactly one successful successor and three denials; idempotent concurrent logout;
- native session identity correlated with extension lookup identity and mismatch fail-closed behavior.

**Disposition:** preserve all five `CREATED` statuses. The job log confirms the deployment linkage and aggregate validator booleans, but the detailed per-case payload is in the expired artifacts. The records were intentionally left CREATED because the registry had a later testedCommitSha anchor; no freshness inheritance is asserted.

## 5. CONTENT-007 public list cache runtime

- Evidence: `EVD-CONTENT007-PUBLIC-LIST-CACHE-RUNTIME-001`
- Run/job: [37196089360](https://github.com/wanghuinet/luckread/actions/runs/37196089360) / `111418160080`
- Registered and actual test-source SHA: `0f0f7d52d8246f45413d5479e5c324365f7efcc5`
- Deployment run: `37195981263`
- Result: job success; four evidence JSON files generated and uploaded
- Artifact: `11300637536`, 1,351 bytes; SHA-256 `7fe3dc926e93b4eb954819b5f707241a971c8bee73056e83c68b2bb0efd83b22`
- Retention: 30 days; currently unavailable

The log shows the workflow generated `cache-list-miss.json`, `cache-list-hit.json`, `cache-list-auth-bypass.json`, and `cache-list-after-mutation.json`, each marked PASS in the generated files. The registry describes anonymous filtered-list MISS then HIT, authenticated shared-cache bypass, publish→unpublish mutation invalidation, filtered-list MISS after mutation and fixture disappearance.

**Disposition:** preserve existing `VERIFIED` and cache-specific scope. The log proves the evidence files were generated and uploaded, but the actual JSON result bodies are not printed; no payload-level revalidation is claimed.

## 6. MEDIA-001 owner-scoped metadata runtime

- Evidence: `EVD-MEDIA001-OWNER-SCOPE-RUNTIME-001`
- Run/job: [37196089353](https://github.com/wanghuinet/luckread/actions/runs/37196089353) / `111418160040`
- Registered and actual test-source SHA: `0f0f7d52d8246f45413d5479e5c324365f7efcc5`
- Deployment run: `37195981263`
- W01 endpoint: `https://api.luckread.com`
- Result: job success; media upload and fixture cleanup PASS
- Artifact: `11301086936`, 839 bytes; SHA-256 `e0e418fc0f9660d7ae8c661a4012e31efc2d7bcd1050081222dc9c1fc05a61ef`
- Retention: 30 days; currently unavailable

The log prints the created synthetic media document (including ownerUserId and projected metadata) and `Media fixture cleanup PASS`; the cleanup check asserts both synthetic user and media counts return to zero. The registry claims owner-read, private no-store, no shared-cache header, ownerUserId exclusion, projected fields only, non-owner 404 and anonymous 403.

**Disposition:** preserve existing `VERIFIED` and the owner-scoped metadata boundary only. The full response/cache assertion file is expired and unavailable.

## 7. AUTH-010 local session list/revoke probes — four records

- Evidence IDs:
  - `EVD-AUTH010-B11-SESSION-LIST-REVOKE-LOCAL-001` — `SUPERSEDED`
  - `EVD-AUTH010-B12-SESSION-LIST-REVOKE-LOCAL-002` — `SUPERSEDED`
  - `EVD-AUTH010-B13-SESSION-LIST-REVOKE-LOCAL-003` — `SUPERSEDED`
  - `EVD-AUTH010-B14-SESSION-LIST-REVOKE-LOCAL-004` — `CREATED`

| Run | Job | Tested SHA | Artifact ID | ZIP SHA-256 |
|---|---:|---|---:|---|
| [38048910613](https://github.com/wanghuinet/luckread/actions/runs/38048910613) | 114203910147 | `51ec6ed8ae8e2bedd0b18fb208135515b801ba5b` | 11668427770 | `4fb629155adcb22ba917af6d204c0e120b7b08a0e3e093f10810bba4df3c6dd8` |
| [38053836745](https://github.com/wanghuinet/luckread/actions/runs/38053836745) | 114218167305 | `c695fa30c3ef41b6341dbf0f0ec31b7082427f02` | 11670892479 | `c32ddf0dd2bc540c8f0e09fb78c7755febee4e8c3d1ed050484f4edc97dabc54` |
| [38057216280](https://github.com/wanghuinet/luckread/actions/runs/38057216280) | 114228042055 | `d5859f25b99eaf264ee44ca5f082b9781463ef99` | 11671963305 | `f46985d277684ed01c0d8d8d10940c24668aabcfa480fe5af62343b0a1572101` |
| [38058806887](https://github.com/wanghuinet/luckread/actions/runs/38058806887) | 114232662574 | `fc70945471ee1630d65ac64cfe730527370ca3e5` | 11672366415 | `37061347613b8060b5849a165bec514e3c10a4d84f85a407e4cac60c4298dd9b` |

All four job logs print full `status=PASS` JSON. They confirm controlled local D1 scope, profile read, login cookie authenticating the session API, 50-item bound, cursor continuation (50 + 6), stable current-session marker, secret-field exclusion, no-store, malformed cursor rejection, cross-account list isolation, cross-account revoke no-op, owned revoke removing native session, repeated revoke idempotency and synthetic identity/session cleanup. Each result reports `secretsCaptured=false`.

All four artifacts used 30-day retention and are unavailable now.

**Disposition:** preserve the three original `SUPERSEDED` statuses and the fourth `CREATED` status. Do not revive superseded evidence or promote B14. These are local D1 probes, not remote/deployed behavior.

## 8. AUTH-007 MFA live security E2E

- Evidence: `EVD-AUTH007-MFA-LIVE-SECURITY-E2E-20261025-001`
- Run/job: [40157067122](https://github.com/wanghuinet/luckread/actions/runs/40157067122) / `121060602451`
- Registered and actual checkout SHA: `afae8f8947a4b2b7aa3358c5f359eb7577ba7b31`
- Result: job success; `25/25` checks passed; `cleanup=not_needed`
- Artifact: `12585720278`, 1,591 bytes; SHA-256 `080afc8c02758f0f880f5eaebd860e5a7814909c21213d969c9b99ab1d47799a`
- Retention: 30 days; currently unavailable
- Registered `validUntil`: 2026-11-24T03:09:37Z (expired)

The log prints individual successful assertions for invalid TOTP rejection without mutation, password login requiring a TOTP challenge, valid TOTP completing sign-in without JSON token leakage, consumed challenge rejection, TOTP step replay rejection, one-time recovery-code success/reuse rejection, password plus fresh TOTP required for disable, old-session revocation, login after disable and final read-back clearing factor state. Summary is 25/25 PASS.

**Scope limits:** the registry explicitly excludes challenge expiry, cross-account probes, concurrent replay races, abuse/lockout thresholds, recovery-code rotation, production audit-outbox/Queue/W06/DLQ delivery, entity canonical admission and global Mapping 0. AUTH-007 remains blocked and no L8 grant is authorized. The evidence validity window has expired.

**Disposition:** preserve `VERIFIED` as the historical test result, but treat it as stale for current admission. Do not infer present-day MFA readiness or authorize L8 from this record.

## 9. AUTH-001 and AUTH-010 combined local runtime — four records

- Run [42069246867](https://github.com/wanghuinet/luckread/actions/runs/42069246867), job `127392195252`
  - Tested SHA: `1e31e4a51e49dee207947ff87a128fdccb56233c`
  - Artifact `13435476606`, 6,943 bytes; SHA-256 `94a7910494561ea7f128231f323566c51469d4c09a22ef2a3109f62cf986616a`
  - Evidence: `EVD-AUTH001-REGISTRATION-RUNTIME-LOCAL-003` and `EVD-AUTH010-B15-SESSION-LIST-REVOKE-LOCAL-005)
- Run [42070183019](https://github.com/wanghuinet/luckread/actions/runs/42070183019), job `127395670457`
  - Tested SHA: `7777da399e4224c1a4d095ba508e2d33d9fba80c`
  - Artifact `13436460882`, 6,946 bytes; SHA-256 `f88cc875ae7a4db9376d4fae0373770c84e08a01ed60953b2928dc60c45216d0`
  - Evidence: `EVD-AUTH001-REGISTRATION-RUNTIME-LOCAL-004` and `EVD-AUTH010-B16-SESSION-LIST-REVOKE-LOCAL-006`

Both artifacts used 30-day retention and are unavailable now. The job logs print full AUTH-010 result JSON and successful local runtime output. AUTH-010 assertions include profile read, login cookie authenticating session API, 50-item bound and cursor continuation (50 + 6), stable current-session marker, secret-field exclusion, no-store, malformed cursor rejection, cross-account list isolation, cross-account revoke no-op, owned revoke removing native session, repeated revoke idempotency and synthetic cleanup. Environment is controlled local D1 with W01 OpenNext and W02 Worker; no remote D1 read-back or production Worker deployment is claimed.

The AUTH-001 registry notes describe successful registration, W01 profile projection bound to Better Auth identityId, no Payload-native password hash/salt in the projection, no legacy Payload session, response digest commitment, idempotent replay/key conflict, forced downstream rollback and duplicate identity/idempotency concurrency. The job log shows test files and six tests passed; it does not claim a production deployment.

**Disposition:** preserve all four existing `CREATED` statuses. They remain pending current tested-commit and canonical admission review; AUTH-010 remains `BLOCKED_NOT_GREEN`. Local test success does not establish remote or production behavior.

## Batch outcome

| Run | Records | Scope | Retention | Current artifact |
|---|---:|---|---:|---|
| 36431940464 | 1 | Source-level W02 typecheck/tests | 14 days | Unavailable |
| 36455724050 | 3 | Deployed remote AUTH-004 HTTP E2E | 30 days | Unavailable |
| 37208063552 | 1 | Remote D1 26-transition matrix | 14 days | Unavailable |
| 37116825115 | 5 | Remote W01/D1 AUTH-002 runtime attempt 3 | 30 days | Unavailable |
| 37196089360 | 1 | Deployed public-list cache runtime | 30 days | Unavailable |
| 37196089353 | 1 | Deployed media owner-scope runtime | 30 days | Unavailable |
| 38048910613 | 1 | Local AUTH-010 list/revoke | 30 days | Unavailable |
| 38053836745 | 1 | Local AUTH-010 list/revoke | 30 days | Unavailable |
| 38057216280 | 1 | Local AUTH-010 list/revoke | 30 days | Unavailable |
| 38058806887 | 1 | Local AUTH-010 list/revoke | 30 days | Unavailable |
| 40157067122 | 1 | Live AUTH-007 MFA security E2E | 30 days | Unavailable |
| 42069246867 | 2 | Local AUTH-001 registration + AUTH-010 list/revoke | 30 days | Unavailable |
| 42070183019 | 2 | Local AUTH-001 registration + AUTH-010 list/revoke | 30 days | Unavailable |

1. Preserve all 21 original v1 records and statuses unchanged.
2. Do not collapse source-level, local D1, remote D1, deployed Worker and live API evidence into a single generic PASS category.
3. Keep superseded AUTH-010 B11-B13 superseded; do not revive them. Keep B14 and the later B15/B16 records CREATED.
4. AUTH-007 MFA's 25/25 historical result is now outside its registered validity window; AUTH-007 remains blocked and no L8 grant is authorized.
5. Two artifacts in this batch used 14-day retention and 11 used 30 days. All 13 runs' referenced artifacts are unavailable now.
6. The first expired-artifact batch reviewed 16 records; this batch reviews 21 more. Four of the original 41 unavailable artifact references remain for the final batch.
7. No v2 evidence is promoted. This is historical log/provenance review, not a new test execution or signed attestation.

