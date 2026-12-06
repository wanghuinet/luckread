# Evidence v1 Expired Artifact Review — Batch 03 (Final)

- Review date: 2026-12-06
- Registry: `contracts/evidence/mapping-0-evidence-registry.v1.json`
- Scope: the final four v1 evidence records across two Actions runs classified `ARTIFACT_NOT_FOUND`.
- Method: inspect job checkout SHA, migration/runtime logs, artifact upload digest, retention, current artifact availability and the original v1 record status.
- Safety: read-only historical review; no reruns, deployments, D1 writes, registry changes or evidence promotions.

## 1. AUTH-002 E5 remote migration execution

- Evidence ID: `EVD-AUTH002-B27-MIGRATION-EXECUTION-HISTORICAL-001`
- Run/job: [35552919573](https://github.com/wanghuinet/luckread/actions/runs/35552919573) / `106190897137`
- Registered and actual checkout SHA: `fe1f2784d21f3f629bbad0baa971f1aa56520914`
- Target migration: `20260921_003203_MIG_AUTH_002_SESSION_V1`
- Run conclusion: success
- Artifact: `10618729380`, 11,234 bytes
- ZIP SHA-256: `c9bfcadba7ade81c8002786e6f323a5849c13dfb6f2390aeef44ea27584c44a1`
- Retention: 30 days; currently unavailable
- Registry status: `VERIFIED`
- Registered `validUntil`: 2026-10-21T02:05:35Z (expired)

The job log shows a controlled remote D1 preflight:
- exactly one baseline migration `20250929_111647`;
- target E5 migration was not already recorded;
- expected pre-migration tables were checked;
- explicit remote migration mode was enabled.

The log then shows `pnpm exec payload migrate` reading the W01 migration directory and successfully applying `20260921_003203_MIG_AUTH_002_SESSION_V1` in 1,050 ms. Post-migration checks query `payload_migrations`, verify the baseline plus E5 migration order, and inspect the expected `auth_session_state` schema. The registry note says the artifact also contains post-schema validation, migration-history proof, integrity check and native `users/users_sessions` schema stability. The exact migration file blob is recorded as byte-identical on current main.

**Important governance boundary:** the v1 record explicitly says this historical technical execution is admitted without retroactive authorization. This report does not authorize or repeat that migration, and does not claim the old D1 target represents the current Neon-backed runtime. Its registered validity window has expired.

**Disposition:** preserve the historical `VERIFIED` result and inherited unchanged-scope note, but treat it as stale for current admission. The job log directly confirms that the remote D1 migration ran; the 11 KB artifact is unavailable for full file-by-file inspection.

## 2. AUTH-001 registration local runtime — three records

- Evidence IDs:
  - `EVD-AUTH001-REGISTRATION-RUNTIME-LOCAL-002` — `SUPERSEDED`
  - `EVD-AUTH001-REGISTRATION-SECURITY-LOCAL-002` — `SUPERSEDED`
  - `EVD-AUTH001-REGISTRATION-CONCURRENCY-LOCAL-002` — `SUPERSEDED`
- Run/job: [36429956815](https://github.com/wanghuinet/luckread/actions/runs/36429956815) / `108953279163`
- Registered and actual checkout SHA: `10885288b7115e3f967e6b01772e2063f0d55d6d`
- Run conclusion: success; full result JSON printed with `status=PASS`
- Environment: controlled local W01 OpenNext Worker and local D1
- Artifact: `10972624632`, 3,789 bytes
- ZIP SHA-256: `7a16a8d0e2b178d3e5ecdef3cd47151b487c096a36b6c60963b90dd5e78e6ae2`
- Retention: 30 days; currently unavailable

The log shows local Payload migration setup, including baseline, AUTH-002 session, enterprise user-profile, AUTH-001 registration and Payload 3.90.2 native-schema migrations. It also applies the W02 account-state migration to local D1, builds the local OpenNext worker and starts local Wrangler development mode. It does not run a remote D1 migration or deploy a production Worker.

The printed runtime JSON reports PASS for:
- successful registration and exactly one User/Consent;
- canonical `PENDING_VERIFICATION` version 1;
- Payload-native hash/salt persistence and no plaintext password;
- admitted `response_digest` commitment;
- completed replay returning the original response and canonical same-key conflict;
- forced later-statement rollback leaving no partial User/Consent;
- duplicate normalized identity producing one authoritative User/Consent;
- same-key concurrency returning canonical replay or one 201 plus one 409 IN_PROGRESS;
- no downstream W02 mutation and no production Worker deployment.

**Disposition:** preserve all three `SUPERSEDED` statuses. The job log contains the substantive PASS output, but these records have already been superseded by later exact-SHA local runtime evidence. Do not revive or promote them.

## Batch outcome

| Run | Records | Scope | Retention | Current artifact |
|---|---:|---|---:|---|
| 35552919573 | 1 | Historical remote D1 E5 migration execution | 30 days | Unavailable |
| 36429956815 | 3 | Local OpenNext/local D1 registration runtime | 30 days | Unavailable |

1. Preserve all four original v1 records and statuses unchanged.
2. The AUTH-002 E5 record is historical remote D1 mutation evidence, admitted without retroactive authorization; its validity window has expired. No migration is re-applied.
3. The three AUTH-001 records remain superseded. Their full local PASS output in the job log does not justify reviving them.
4. This batch completes the accounting of all 41 external artifact references that are no longer retrievable. Some claims remain log-only or cannot be fully revalidated without the original payload.
5. Across all 41 unavailable artifacts, the earlier batches found 14-day and 30-day retention; all referenced artifacts have now expired. Future evidence requires lifecycle-aligned retention or a durable immutable archive with checksums and provenance.
6. No v2 evidence is promoted. This is historical log/provenance review, not a new test execution or signed attestation.

