# Evidence v1 Checkout-SHA Reconciliation — AUTH-002 Batch 01

- Review date: 2026-12-06
- Registry: `contracts/evidence/mapping-0-evidence-registry.v1.json`
- External audit: `contracts/evidence/mapping-0-evidence-v1-external-artifact-content-review.v1.md` and PR #2490 audit artifact
- Scope: three AUTH-002 records sharing registered source commit `821e84f0dca776d177d48f44694a98fbe517dac8`, whose Actions run metadata reports a different `head_sha`.
- Safety: read-only inspection of GitHub job logs and one retained artifact; no rerun, deployment, D1 write, registry mutation, or evidence promotion was performed during this review.

## Why the metadata audit reported a mismatch

The three runs below have Actions run `head_sha=01d5b36190daa8bf261522598e7fcbd08faea2d7`, while the registry records `821e84f0dca776d177d48f44694a98fbe517dac8`.

The job logs independently show that the workflows explicitly checked out the registered `821e84f...` commit and printed the full result of `git log -1 --format=%H`. Therefore, the run-level `head_sha` mismatch does not by itself prove that the tested source differed from the registered source. It identifies a different workflow/event commit, while the actual job checkout is separately pinned to the implementation commit.

Do not rewrite the metadata-audit result as a clean run/artifact match. Preserve both values and add the job-level checkout fact as a separate provenance dimension.

## Record 1 — remote RoleAssignment migration

- Evidence ID: `EVD-AUTH002-B12-ROLEASSIGNMENT-MIGRATION-REMOTE-001`
- Run: [35793128427](https://github.com/wanghuinet/luckread/actions/runs/35793128427)
- Job: `106966100753` (`migrate`)
- Registered/tested source SHA: `821e84f0dca776d177d48f44694a98fbe517dac8`
- Observed run head SHA: `01d5b36190daa8bf261522598e7fcbd08faea2d7`
- Job conclusion: `success`
- Retained Actions artifact: none listed for this run

The job log shows the checkout action configured with `ref: 821e84f0dca776d177d48f44694a98fbe517dac8`, followed by `git log -1 --format=%H` returning the same full SHA. The migration generator check passed. Wrangler then applied `0001_role_assignments.sql` to remote D1 database `luckread` (UUID `2f80471e-3756-49f9-8db1-7707a433ad64`); the output reports the migration as successfully applied.

**Review:** the log supports the historical claim that the RoleAssignment migration was applied remotely from the registered implementation commit. This was a real remote D1 schema mutation, not a read-only test. It does not establish the present-day D1 schema state or prove that this old D1 migration remains part of the current Neon-backed runtime.

## Record 2 — W02 upload/deployment

- Evidence ID: `EVD-AUTH002-B13-W02-DEPLOYMENT-REMOTE-001`
- Run: [35793226740](https://github.com/wanghuinet/luckread/actions/runs/35793226740)
- Job: `106966410338` (`deploy`)
- Registered/tested source SHA: `821e84f0dca776d177d48f44694a98fbe517dac8`
- Observed run head SHA: `01d5b36190daa8bf261522598e7fcbd08faea2d7`
- Job conclusion: `success`
- Retained Actions artifact: none listed for this run

The job log independently confirms the exact checkout SHA using the checkout input and `git log -1 --format=%H`. Wrangler uploaded `luckread-w02`, reported the D1 binding `env.D1_01 (luckread)`, and emitted version ID `e905b498-47b5-41d6-b77d-aa7be5a36b6b`.

**Important limitation:** Wrangler also printed `No targets deployed for luckread-w02`. Therefore the log supports a successful Worker upload/version creation, but it does not establish that a route, custom-domain target, or other traffic target was actively deployed. Keep the stronger live-traffic deployment interpretation unverified.

## Record 3 — read-only remote schema and migration-ledger verification

- Evidence ID: `EVD-AUTH002-B14-ROLEASSIGNMENT-REMOTE-READONLY-001`
- Run: [35793310927](https://github.com/wanghuinet/luckread/actions/runs/35793310927)
- Job: `106966681459` (`verify`)
- Registered/tested source SHA: `821e84f0dca776d177d48f44694a98fbe517dac8`
- Observed run head SHA: `01d5b36190daa8bf261522598e7fcbd08faea2d7`
- Job conclusion: `success`
- Artifact: [10722564546](https://github.com/wanghuinet/luckread/actions/runs/35793310927/artifacts/10722564546)
- Artifact ZIP SHA-256: `52eee83b9580a2631835e992d318ef9f7effc3d33ef9e032a4d4ef9172fa6e4f`
- Artifact payload file: `w02-remote-d1-readonly-provenance.txt` (168 bytes)
- Payload SHA-256: `1b63d5c1ff05d7fe98d264cc349d354e99529bc8e41d763bcc87bc44484884f7`

The artifact contains:
- `source_sha=821e84f0dca776d177d48f44694a98fbe517dac8`
- `database_name=luckread`
- `workflow_mode=READONLY`
- `no_remote_ddl=true`
- `no_remote_dml=true`

The job log confirms exact checkout of the registered SHA and includes the remote `sqlite_master` query output showing `role_assignments` plus `role_assignments_no_overlap_insert` and `role_assignments_no_overlap_update`. It also shows `d1_migrations` containing `0001_role_assignments.sql` applied at `2026-09-22 22:35:06`. The read-only query metadata reports `rows_written=0` and `changed_db=false`.

**Review:** the log and provenance payload support the scoped historical read-only schema/ledger observation. The artifact itself is only a provenance marker; the detailed schema and migration outputs are in the retained Actions job log. Preserve this distinction and do not describe the artifact ZIP as containing the full schema snapshot.

## Reconciliation outcome

| Evidence ID | Run-head mismatch | Exact job checkout | Content/log result | Review disposition |
|---|---|---|---|---|
| AUTH-002-B12 migration | Yes | Confirmed | Remote migration applied | Historical D1 mutation supported; current-state claim not established |
| AUTH-002-B13 W02 deploy | Yes | Confirmed | Worker upload/version ID; no targets deployed | Upload supported; active traffic deployment not established |
| AUTH-002-B14 read-only | Yes | Confirmed | Schema and migration ledger visible; zero writes | Scoped historical read-only observation supported |

1. Keep the original v1 records and their original audit statuses unchanged.
2. Do not classify these records as ordinary `RUN_METADATA_MATCH`; their run-head SHA remains different.
3. Add a distinct future audit status for `CHECKOUT_SHA_CONFIRMED_RUN_HEAD_MISMATCH` only when a successful job log proves both the checkout input SHA and the resulting full Git commit SHA.
4. For artifact-linked records, separately verify artifact-to-run association, expiration, artifact digest, and payload provenance. A job checkout match does not make an absent artifact available.
5. Continue the remaining run-head mismatch records in batches; this batch does not clear the other mismatch records or the 41 missing-artifact records.
6. Do not infer current D1/Worker production state from these September 2026 historical runs.

This report records a historical log review, not a signed provenance attestation. GitHub Actions job logs may be subject to retention and availability limits.
