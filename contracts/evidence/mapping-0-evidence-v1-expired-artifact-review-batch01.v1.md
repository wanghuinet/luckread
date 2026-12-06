# Evidence v1 Expired Artifact Review — Batch 01

- Review date: 2026-12-06
- Registry: `contracts/evidence/mapping-0-evidence-registry.v1.json`
- Scope: 16 records across nine Actions runs classified `ARTIFACT_NOT_FOUND` by the external provenance metadata audit.
- Method: compare registry source SHA with run head/job checkout; inspect job logs, explicit assertion output, upload digests, retention settings and current artifact API availability.
- Safety: read-only historical review. No reruns, deployments, D1 writes, registry changes or evidence promotions.

## Summary

All nine runs completed successfully and their run-level head SHA matched the SHA registered for their associated evidence records. The job logs confirm that each referenced archive was uploaded successfully at the time of the run. The current Actions artifact API returns no retained artifacts for these run IDs.

Retention was not uniform:
- Three early artifacts used 14-day retention.
- Six later artifacts used 30-day retention.
- All retention windows had elapsed by this review date.

The job logs vary in evidentiary strength. Some preserve full result JSON or remote schema output; others expose the test harness and successful job outcome but not the actual result payload. Those distinctions are recorded below. A successful workflow is not automatically a substitute for an unavailable artifact payload.

## 1. AUTH-002 post-migration D1 capture — two records

- Evidence IDs:
  - `EVD-AUTH002-B20-ENT-USER-PROFILE-MIGRATION-REMOTE-001`
  - `EVD-AUTH002-B21-ENT-USER-PROFILE-SCHEMA-REMOTE-001`
- Run/job: [36210439729](https://github.com/wanghuinet/luckread/actions/runs/36210439729) / `108315624259`
- Registered and actual checkout SHA: `1e49e88b986d1191940f858472afe9decb594592`
- Run conclusion: success
- Artifact: `10895128130`; 9 files, 5,622 bytes
- ZIP SHA-256: `4e9603452087e0c29d87c2c8d574cdfde3b328039ba96e33d0cefe18da8dd261`
- Retention: 14 days
- Current artifact API: unavailable

The job log prints the full remote D1 catalog/schema capture. It shows 13 tables, the `users` table and expected profile columns (`username`, `display_name`, `bio`, `avatar`, `locale`, `timezone`), `users_username_idx`, `auth_session_state`, and other Payload/W01 schema objects. Read-only query metadata reports `changed_db=false` and `rows_written=0`; the capture output reports `usernameIndexPresent=true`. The job ends with `AUTH-002_POST_MIGRATION_EVIDENCE_VALIDATION=PASS`.

**Migration boundary:** the registry note identifies the separate migration-execution run [36210226491](https://github.com/wanghuinet/luckread/actions/runs/36210226491) as blocked before mutation because the target migration was already present remotely. This post-migration evidence run is a read-only capture; it did not execute that migration. The log's catalog output supports the table/schema portion of the claim. The specific migration-row assertion is contained in the expired evidence bundle, not fully printed in the retained log.

**Disposition:** both records remain `CREATED`. The job log provides strong read-only schema support, but the missing artifact prevents complete independent inspection of the migration-history payload and its embedded provenance.

## 2. AUTH-013 persistence schema capture — one record

- Evidence ID: `EVD-AUTH013-PERSISTENCE-SCHEMA-REMOTE-001`
- Run/job: [36213786102](https://github.com/wanghuinet/luckread/actions/runs/36213786102) / `108325574816`
- Registered and actual checkout SHA: `b66f6e57c852095983d571ad9d8e39fbfc2b8d70`
- Run conclusion: success
- Artifact: `10895984205`; 8 files, 4,535 bytes
- ZIP SHA-256: `ed92b1e49742a2ae75984bbd0212f07a2106adc4e3d6c58bce1f564811a9c1d9`
- Retention: 14 days
- Current artifact API: unavailable

The job log prints `AUTH_013_SCHEMA_CAPTURE=PASS_READ_ONLY` and a structured result:
- `usersCount=0`
- `account_state`: TEXT, NOT NULL, default `PENDING_VERIFICATION`
- `account_state_version`: INTEGER, NOT NULL, default `1`
- migration names include `20250929_111647`, `20260921_003203_MIG_AUTH_002_SESSION_V1`, and `20260925_111503_MIG_ENT_USER_PROFILE_V1`

The job's captured schema/index queries are read-only. The actual result JSON is preserved in the Actions job log.

**Disposition:** preserve the existing `VERIFIED` status and inherited unchanged-scope note. The log retains the main schema and migration-name output, but the eight-file archive itself cannot be re-inspected.

## 3. AUTH-002 Gate-1 schema capture — one record

- Evidence ID: `EVD-AUTH002-B22-GATE1-SCHEMA-REMOTE-001`
- Run/job: [36217784262](https://github.com/wanghuinet/luckread/actions/runs/36217784262) / `108337108231`
- Registered and actual checkout SHA: `5c3b7830b146f8bd998a0fab52bb1fb6ddeb0f55`
- Run conclusion: success
- Artifact: `10898185990`; 12 files, 9,646 bytes
- ZIP SHA-256: `6bfa8b3516d66936951fb3b490c70a8dc910e0129199a6910f6a4f4b48d918c5`
- Retention: 14 days
- Current artifact API: unavailable

The log confirms `AUTH-002_SCHEMA_EVIDENCE_VALIDATION_PASS`. Its validator reports successful Gate-1 artifact completeness, controlled-environment binding, database identity, Actions provenance, command success, users physical schema, present `auth_session_state` schema and indexes, secret exclusion, embedded-session FK prohibition, and evidence hashes. It explicitly says this does not promote AUTH-002 or infer native session semantics.

**Unresolved discrepancy:** earlier in the same job, the `payload_migrations` table-presence probe produced a nonzero result and the generated status was `TABLE_ABSENT`; the workflow then removed `migration-table-presence.json` before uploading the remaining evidence directory. The final validator's success message does not explicitly resolve that probe. The v1 registry note says `payload_migrations` is queryable and lists three migration records, but that specific claim cannot be confirmed from the retained job log and the artifact is expired.

**Disposition:** preserve the existing `VERIFIED` status without broadening it. Treat the `payload_migrations` history sub-claim as unresolved until its original artifact or an independent contemporaneous source is recovered. Do not reinterpret the final Gate-1 validator pass as proof of the disputed migration-history result.

## 4. AUTH-003 credential-add runtime — three records

- Evidence IDs:
  - `EVD-AUTH003-B16-RUNTIME-PERSISTENCE-REMOTE-001`
  - `EVD-AUTH003-B17-SECURITY-NEGATIVE-REMOTE-001`
  - `EVD-AUTH003-B18-CONCURRENCY-REMOTE-001`
- Run/jobs: [36299334577](https://github.com/wanghuinet/luckread/actions/runs/36299334577), unit `108563948996`, runtime `108563979953`
- Registered and actual runtime checkout SHA: `419bb7fd887af0c30412bead50f8196ec6446bb7`
- Runtime conclusion: success
- Artifact: `10924573167`; 3 files, 1,969 bytes
- ZIP SHA-256: `5ee09ed921ec8d1c1805e2db20c73a54a6be6c37a6a0ca4ddb3bf29f7ce353b5`
- Retention: 30 days
- Current artifact API: unavailable

The job runs a local Wrangler development worker with `--remote` against controlled D1-01 (`luckread`, UUID `2f80471e-3756-49f9-8db1-7707a433ad64`). Its test harness defines assertions for:
- public projection only and idempotent replay;
- different reuse of an idempotency key returning conflict;
- one winner/one loser for concurrent normalized-email attempts;
- normalized owner count exactly one;
- cross-account mutation denial before mutation;
- no protected `value`, `normalizedValue`, or `valueHash` in public projection.

The result payload itself is stored in the expired artifact; the job log prints the harness source and successful job/upload but does not print the complete returned result JSON. The registry notes say no production Worker deployment occurred and synthetic fixtures were cleaned.

**Disposition:** preserve all three existing `VERIFIED` statuses and their original scopes. The log proves the exact source, controlled D1 target, harness assertions and successful run, but cannot independently verify the archived runtime response values.

## 5. AUTH-003 credential-list runtime — one record

- Evidence ID: `EVD-AUTH003-B19-LIST-RUNTIME-REMOTE-001`
- Run/jobs: [36307891924](https://github.com/wanghuinet/luckread/actions/runs/36307891924), unit `108588000272`, runtime `108588037542`
- Registered and actual runtime checkout SHA: `8a649ff602daaa0d4143324a52bcfa6c7443af6c`
- Runtime conclusion: success
- Artifact: `10927373190`; 3 files, 2,159 bytes
- ZIP SHA-256: `3be328033f2bb13474c1beddfd8c85d2f5e496028afd0bb3875fbb552bad7850`
- Retention: 30 days
- Current artifact API: unavailable

The job runs a local Wrangler development worker with remote D1-01 and defines checks for canonical public projection, deterministic `createdAt/credentialId DESC` ordering, cursor continuation and terminal `hasMore=false`, self-scope isolation, malformed/endpoint-bound cursor rejection, max-limit enforcement, and request-trace propagation. The complete runtime response payload is not printed in the job log; it was included in the expired artifact. The registry says production Worker deployment was false and synthetic cleanup completed.

**Disposition:** preserve existing `VERIFIED`. The exact source and harness are visible in the log, but payload-level results cannot be independently rechecked.

## 6. AUTH-003 credential lifecycle runtime — three records

- Evidence IDs:
  - `EVD-AUTH003-B20-LIFECYCLE-RUNTIME-REMOTE-001`
  - `EVD-AUTH003-B21-LIFECYCLE-SECURITY-REMOTE-001`
  - `EVD-AUTH003-B22-LIFECYCLE-CONCURRENCY-REMOTE-001`
- Run/jobs: [36308120758](https://github.com/wanghuinet/luckread/actions/runs/36308120758), unit `108588642249`, runtime `108588706303`
- Registered and actual runtime checkout SHA: `c96b39569c7505ade615b15e63d87f5afb8066cc`
- Runtime conclusion: success
- Artifact: `10928266844`; 3 files, 1,954 bytes
- ZIP SHA-256: `a31d07cdf6ad9008e36faf410980e06f136aefc6e929aa18ba51ce50851ea56a`
- Retention: 30 days
- Current artifact API: unavailable

The harness covers Replace/Remove lifecycle behavior: cross-account denial, public projection only, normalized-value persistence, generic uniqueness conflict, idempotent Replace replay, Remove 204/no body, inactive persistence, harmless Remove replay, only-active removal block, and concurrent Remove with exactly one winner and one conflict. The log shows the single-winner assertion and successful run, but does not print the complete returned result JSON. The registry notes say synthetic rows were cleaned and no production Worker deployment occurred.

**Disposition:** preserve all three existing `VERIFIED` statuses. The archived result payload is unavailable; the code and successful run log alone are not a substitute for re-inspecting it.

## 7. AUTH-001 registration local runtime — three records

- Evidence IDs:
  - `EVD-AUTH001-REGISTRATION-RUNTIME-LOCAL-001`
  - `EVD-AUTH001-REGISTRATION-SECURITY-LOCAL-001`
  - `EVD-AUTH001-REGISTRATION-CONCURRENCY-LOCAL-001`
- Run/job: [36372326548](https://github.com/wanghuinet/luckread/actions/runs/36372326548) / `108771054689`
- Registered and actual checkout SHA: `b357ebe74f480f00c72f8fb0606226348570c105`
- Result: job success; full result JSON printed with `status=PASS`
- Environment: `CONTROLLED_LOCAL_D1_OPENNEXT_WORKER`
- Artifact: `10950235069`; 3 files, 3,507 bytes
- ZIP SHA-256: `033dac0f020fc58668d581861f3036ad4aeb9367ebdbef29ff0bfd8675310dc9`
- Retention: 30 days
- Current artifact API: unavailable

The job log itself prints the result JSON. Assertions are true for successful registration, exactly one User and one Consent, `PENDING_VERIFICATION` version 1, native hash/salt persistence, no plaintext password persistence, response digest matching the admitted commitment, original response on replay, canonical idempotency-key conflict, forced later-statement rollback, duplicate-identity concurrency single winner, and no downstream W02 mutation. The environment is local OpenNext/D1, not a production Worker deployment.

**Disposition:** preserve all three existing `VERIFIED` statuses and their local-only scope. The log contains the substantive result; the three-file ZIP is unavailable.

## 8. AUTH-001 registration migration execution — one record

- Evidence ID: `EVD-AUTH001-REGISTRATION-MIGRATION-REMOTE-001`
- Run/job: [36379124829](https://github.com/wanghuinet/luckread/actions/runs/36379124829) / `108790999719`
- Registered and actual checkout SHA: `b6eab1eae17a825103c0a3b3a6c80daf570e8ff3`
- Result: job success
- Target: `20260928_020000_MIG_AUTH_001_REGISTRATION_BATCH_V1`
- Artifact: `10952236480`; 14 files, 11,547 bytes
- ZIP SHA-256: `f896e02b45a70861918d76c993aa6ae034341c195aca3786d6df7b0323f87daa`
- Retention: 30 days
- Current artifact API: unavailable

This was an actual controlled remote D1-01 migration execution, unlike the read-only captures above. The log shows the explicit confirmation variable, exact checkout, `pnpm exec payload migrate`, and:
- `Migrating: 20260928_020000_MIG_AUTH_001_REGISTRATION_BATCH_V1`
- `Migrated: 20260928_020000_MIG_AUTH_001_REGISTRATION_BATCH_V1 (5001ms)`

The post-migration evidence records exact `auth_registration_envelopes` and `consents` column sets, required indexes, unchanged Users row count and unchanged Users schema. Registry notes say the migration was applied exactly once, no application fixtures were created, and no production Worker was deployed.

**Disposition:** preserve existing `VERIFIED` status. The retained job log directly supports that the migration was applied; the expired 14-file bundle prevents independent review of every post-migration payload file.

## 9. AUTH-001 registration local runtime after policy split — one record

- Evidence ID: `EVD-AUTH001-REGISTRATION-RUNTIME-LOCAL-ENV-POLICY-SPLIT-001`
- Run/job: [36386908500](https://github.com/wanghuinet/luckread/actions/runs/36386908500) / `108814085328`
- Registered and actual checkout SHA: `dd803fb465bf91e9bd8e22ecd34798cdaec42359`
- Result: job success; full result JSON printed with `status=PASS`
- Environment: `CONTROLLED_LOCAL_D1_OPENNEXT_WORKER`
- Artifact: `10954444469`; 3 files, 3,503 bytes
- ZIP SHA-256: `c7bfc953c93abc83ec66d4bc289f8c2970a1dc536d38282fa3a30b4818d6fe39`
- Retention: 30 days
- Current artifact API: unavailable

The job log prints the same core local registration assertions: one User and Consent, pending verification version 1, native hash/salt and no plaintext password, response digest commitment, replay and key-reuse conflict, rollback, duplicate identity concurrency single winner, and no downstream W02 mutation. The registry records this as a controlled development runtime after DEV/PROD PRIV-004 policy separation; production deployment was false.

**Disposition:** preserve existing `VERIFIED` and inherited development-scope note. The job log retains the substantive result; the ZIP is unavailable.

## Batch outcome

| Run | Records | Run SHA matches registry | Job result visibility | Retention | Artifact now available |
|---|---:|---|---|---:|---|
| 36210439729 | 2 | Yes | Full remote catalog/schema output; migration row payload partial | 14 days | No |
| 36213786102 | 1 | Yes | Full read-only schema result JSON | 14 days | No |
| 36217784262 | 1 | Yes | Validator PASS, but migration-table probe discrepancy | 14 days | No |
| 36299334577 | 3 | Yes | Harness assertions and successful run; result payload not printed | 30 days | No |
| 36307891924 | 1 | Yes | Harness assertions and successful run; result payload not printed | 30 days | No |
| 36308120758 | 3 | Yes | Harness assertions and successful run; result payload not printed | 30 days | No |
| 36372326548 | 3 | Yes | Full result JSON in job log | 30 days | No |
| 36379124829 | 1 | Yes | Migration apply and post-migration output in job log | 30 days | No |
| 36386908500 | 1 | Yes | Full result JSON in job log | 30 days | No |

1. Preserve all 16 original v1 records and statuses unchanged.
2. Distinguish read-only remote captures, local-runtime tests using local D1, local-runtime tests using remote D1, and actual remote migration execution. They are not interchangeable.
3. For the AUTH-002 B22 Gate-1 record, the `payload_migrations` table-presence probe is inconsistent with the registry note. Keep that sub-claim unresolved until the original artifact or an independent contemporaneous source is recovered.
4. For AUTH-003 B16–B22, the job logs preserve test code and successful run status, but not the actual response JSON. Do not treat these logs as full payload revalidation.
5. Three artifacts used 14-day retention; six used 30-day retention. All nine are unavailable now. Future evidence needs a retention period aligned to the evidence lifecycle or a durable immutable archive with checksum and provenance.
6. This batch reviews 16 of the 41 unavailable external artifact payloads. The remaining 25 unavailable artifact records still require review.
7. No v2 evidence is promoted. This is historical log and provenance review, not a new test execution or signed attestation.

