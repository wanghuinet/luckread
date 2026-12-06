# Evidence v1 Checkout-SHA Reconciliation — AUTH-002 Batch 02

- Review date: 2026-12-06
- Registry: `contracts/evidence/mapping-0-evidence-registry.v1.json`
- Scope: nine AUTH-002 records sharing two external Actions runs whose run-level `head_sha` differs from the registered implementation commit.
- Method: inspect the exact GitHub Actions job logs, checkout input, full `git log -1` output, job conclusion, artifact upload log, artifact API retention state, and current v1 registry record.
- Safety: read-only historical review; no rerun, deployment, D1 write, registry mutation, or evidence promotion.

## Key finding

For both runs, the job explicitly checked out the implementation SHA recorded in the registry and printed that exact full SHA using `git log -1 --format=%H`. The run-level `head_sha` is a different commit. Therefore the existing `RUN_COMMIT_SHA_MISMATCH` status is a valid observation about the workflow run metadata, but it is not proof that the job tested different source code.

This batch confirms the second provenance dimension for two runs:

- workflow event/run `head_sha`
- job checkout SHA actually used by the test

Do not collapse these into a single SHA field or overwrite the original metadata-audit result.

## Run A — AUTH-002 remote runtime evidence, 2026-09-26 00:19 UTC

- Run: [36204417344](https://github.com/wanghuinet/luckread/actions/runs/36204417344)
- Job: `108297766573` (`runtime-evidence`)
- Run-level head SHA: `db7cf1ea6a2eeb746b4499cd1257b3d3ebd0b97e`
- Registered commit SHA: `7d2736072ac936e004060d14dd01f7fc836c4771`
- Job checkout input: `7d2736072ac936e004060d14dd01f7fc836c4771`
- `git log -1 --format=%H` output: `7d2736072ac936e004060d14dd01f7fc836c4771`
- Job conclusion: `success`
- Runtime validation marker: `AUTH-002_RUNTIME_EVIDENCE_VALIDATION_PASS`
- Artifact: `auth-002-runtime-evidence-36204417344-1`, ID `10893586542`
- Artifact upload log: 14 files; 6,824 bytes uploaded; SHA-256 `36cb8623b259613aa707681d5407ff76dcadb7bf337f95e6a025014744c9f69f`
- Retention configured at upload: 30 days
- Current artifact API result: no artifacts returned for this run; direct download returns 404

### Five registry records covered

| Evidence ID | Claim | Existing status |
|---|---|---|
| EVD-AUTH002-B15-PERSISTENCE-SCHEMA-REMOTE-001 | Persistence schema | CREATED |
| EVD-AUTH002-B16-MIGRATION-REMOTE-001 | Migration execution/preconditions | CREATED |
| EVD-AUTH002-B17-RUNTIME-PERSISTENCE-REMOTE-001 | Native Payload login/me/logout and session persistence correlation | CREATED |
| EVD-AUTH002-B18-SECURITY-NEGATIVE-REMOTE-001 | Negative security cases | CREATED |
| EVD-AUTH002-B19-CONCURRENCY-REMOTE-001 | Refresh race and concurrent logout | CREATED |

The registry notes describe controlled remote D1 catalog/schema and migration-state capture, runtime session lifecycle probes, negative-security assertions, and concurrency outcomes. The job log confirms the runtime validation pass marker and successful upload of the 14-file evidence bundle. However, the archive is no longer retrievable, and the job log does not print the full contents of those 14 files.

**Disposition:** exact source checkout is confirmed; the run-head mismatch is explained at the checkout layer. The original records remain `CREATED`, not VERIFIED: their evidence payload cannot now be independently inspected, and their registered notes explicitly state the current-main/source alignment limitation. Do not promote them based solely on a success marker and an expired archive.

## Run B — AUTH-002 remote runtime evidence, 2026-09-26 04:52 UTC

- Run: [36219132123](https://github.com/wanghuinet/luckread/actions/runs/36219132123)
- Job: `108340930519` (`runtime-evidence`)
- Run-level head SHA: `9152044c2d23451bf4ba066912ea6bad5d10e451`
- Registered commit SHA: `5c3b7830b146f8bd998a0fab52bb1fb6ddeb0f55`
- Job checkout input: `5c3b7830b146f8bd998a0fab52bb1fb6ddeb0f55`
- `git log -1 --format=%H` output: `5c3b7830b146f8bd998a0fab52bb1fb6ddeb0f55`
- Job conclusion: `success`
- Runtime validation marker: `AUTH-002_RUNTIME_EVIDENCE_VALIDATION_PASS`
- Artifact: `auth-002-runtime-evidence-36219132123-1`, ID `10898830977`
- Artifact upload log: 14 files; 6,839 bytes uploaded; SHA-256 `c0ba3a6b26e16541ee78c3ffb6d93b99044b75bed2b1a8a0aed0becb7a8ea025`
- Retention configured at upload: 30 days
- Current artifact API result: no artifacts returned for this run; direct download returns 404

### Four registry records covered

| Evidence ID | Claim | Existing status |
|---|---|---|
| EVD-AUTH002-B23-RUNTIME-SESSION-REMOTE-001 | Native session lifecycle | VERIFIED |
| EVD-AUTH002-B24-SECURITY-NEGATIVE-REMOTE-001 | Negative security cases | VERIFIED |
| EVD-AUTH002-B25-CONCURRENCY-REMOTE-001 | Refresh concurrency and logout safety | VERIFIED |
| EVD-AUTH002-B26-EXTENSION-CORRELATION-REMOTE-001 | Native session / extension identity correlation | VERIFIED |

The registry describes a controlled remote D1 runtime evidence run at the exact registered commit. It also explicitly limits the scope: this is not a W01 redeployment and does not represent a rerun of the W01 deployment. The job log confirms the exact checkout SHA, successful job, runtime validation pass marker, and upload of the 14-file bundle. The archive itself is no longer retrievable.

**Disposition:** the run-level SHA mismatch is explained by the exact job checkout. The existing VERIFIED statuses remain untouched in this documentation-only reconciliation; this report does not independently re-prove the archived payload contents. The 30-day artifact retention means the historical payload is unavailable now, so downstream users must not interpret this report as a fresh payload-level revalidation.

## Batch outcome

| Run | Records | Registered SHA equals job checkout | Run head differs | Artifact currently retrievable |
|---|---:|---|---|---|
| 36204417344 | 5 | Yes | Yes | No |
| 36219132123 | 4 | Yes | Yes | No |

1. Preserve the original v1 records and original statuses unchanged.
2. Preserve `RUN_COMMIT_SHA_MISMATCH` as the run-metadata result; record exact checkout SHA as a separate, independently sourced fact.
3. Do not infer the 14-file payload contents from the upload count, ZIP digest, or validation marker.
4. These two runs show that 30-day artifact retention is inadequate for long-lived evidence references. Future evidence-producing workflows should use a retention period aligned with the evidence lifecycle or mirror immutable evidence payloads to an approved durable store, with checksum and provenance recorded. Do not retroactively claim that expired archives are available.
5. Continue the remaining run-head mismatch records in batches. This report does not resolve the other 13 mismatched records.
6. No D1 or Worker current-state claim is made from these historical runs.

This is a historical provenance reconciliation, not a signed attestation or a new test execution.
