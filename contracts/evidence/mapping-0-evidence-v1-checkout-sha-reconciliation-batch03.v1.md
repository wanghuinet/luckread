# Evidence v1 Checkout-SHA Reconciliation — Batch 03

- Review date: 2026-12-06
- Scope: remaining eight v1 evidence records across seven Actions runs flagged as `RUN_COMMIT_SHA_MISMATCH`.
- Method: compare run-level SHA, explicit checkout ref and full `git log -1 --format=%H`; inspect job logs, deployment-run references, artifact upload digests and current artifact availability.
- Safety: read-only historical review; no reruns, deployments, D1 writes, registry edits or evidence promotions.

## Core result

All seven jobs checked out the implementation SHA registered by the evidence record, or (for SOCIAL-003) checked out the registered W05 source in a separate directory. The differing Actions `head_sha` values describe workflow/event commits, not necessarily the source actually tested. Preserve both dimensions.

All seven referenced artifacts are now unavailable from the Actions artifact API. Their retention settings were mixed: three used 14 days and four used 30 days. Job logs preserve different levels of assertion output; upload success and ZIP digest are not substitutes for the missing archives. Original registry records and statuses remain unchanged.

## 1. AUTH-001 materializer runtime

- Evidence: `EVD-AUTH001-W02-MATERIALIZER-RUNTIME-REMOTE-001`
- Run/job: [36377880967](https://github.com/wanghuinet/luckread/actions/runs/36377880967) / `108799593871`
- Run head: `0d6faacad8783cdbce356c71f06d229e8c677a6b`
- Registered and actual job checkout: `bd2791a4ca799126fac16afbc0506070e9074a77`
- Result: job success; runtime JSON reports `PASS`
- Artifact: `10953241430`, 3 files, 1,814 bytes; SHA-256 `9b65754f98d44453d7df598d1bdda40374f3aa5eb033239d6001e1d227f59062`; no longer retrievable

The job log prints the full result JSON: missing key fails closed; missing-key path does not mutate; one identity; two initial credentials; identity convergence; active/hashed credentials; rerun creates nothing; no raw secret in result. Counts: before 0 identities/0 credentials; after first pass 1 identity/2 credentials; after second pass unchanged. `productionWorkerDeployed=false`.

**Additional provenance:** the production implementation was checked out at `bd2791a...`, but the test harness file `.auth001-materializer-runtime-harness.ts` was separately fetched from `0d6faa...` (the run head). Keep implementation and harness SHAs separate in future evidence.

**Log hygiene:** the job log prints a deterministic test-only credential-hash key in environment output. The runtime result says no raw secret appeared in the result; this review does not identify the fixture value as a production secret. Future workflows should not echo test key material.

**Disposition:** preserve existing `VERIFIED` and its current scope. The detailed JSON is retained in the job log, but this report does not claim to have inspected the expired ZIP payload.

## 2. SAFETY-001 moderation runtime security E2E

- Evidence: `EVD-SAFETY001-MODERATION-RUNTIME-E2E-001`
- Run/job: [36812935998](https://github.com/wanghuinet/luckread/actions/runs/36812935998) / `110211745542`
- Run head: `129b8f384c4685f66b84867974094c58bfcc700f`
- Registered and actual test checkout: `158a5221d87ce74123338bcf1f5a4a174ec55e33`
- Result: job success; `MODERATION_REMOTE_EVIDENCE=PASS`
- Artifact: `11139813551`, 7 files, 3,122 bytes; SHA-256 `9777861995f0676906d53228e77e0eb9cf31c87b57b357d67c9f4c9a597a64e7`; unavailable now

This is a multi-runtime test. The job checked:
- W01 deploy run `36804071530`: success, source SHA `825fc273dc7f64bd9413f0493c55c9017ab27268`
- W06 Governance Deploy run `36809834389`: success, run head `bb8283a7f7a80ccc75476d519904703a0ee7e3ef`
- W03 deploy run `36811976477`: provenance source `386669f9f20d018523ff390d61c54e79b956224a`, `migration_execution=false`

E2E assertions in the job log: moderation schema precondition; queue/case read; APPROVED decision persisted as version 2 / `ACTION_TAKEN`; transaction guard; idempotent replay; seeded idempotency reuse conflict; missing/stale preconditions 428/412; outbox `DELIVERED`; audit event `moderation.decide`; final evidence PASS.

The workflow wrote synthetic fixtures into configured remote D1 databases and ran cleanup. The log explicitly deletes `mod-e2e-*` content in W03, moderation rows in W06, and related role/user/session/consent rows in W01. Job completed successfully after cleanup.

**Disposition:** run-head mismatch is explained by exact test checkout; W01/W03/W06 deployment SHAs remain a separate component vector. Keep existing `CREATED`; substantial job-log evidence exists, but archive content cannot now be independently reviewed.

## 3. SAFETY-001 moderation AuditEvent D1-03 evidence

- Evidence: `EVD-SAFETY001-MODERATION-AUDITEVENT-D1-03-001`
- Run/job: [36813978768](https://github.com/wanghuinet/luckread/actions/runs/36813978768) / `110214918856`
- Run head: `83658e655f77fbdc69e74741375c2ad1da9bc02d`
- Registered and actual checkout: `81986b7510efb20a5dd44f9971ca40794989ddff`
- Result: success; artifact `11139889690`, 1 file, 837 bytes; ZIP SHA-256 `4db52d2ee678db73fa7912662dde5da613e1a3a34ba49ef28ac73b8ec82a543f`; unavailable

Read-only queries against D1-03 `secondary` (UUID `bda1d247-a371-4244-91ae-aef96034db7f`) report 16 audit_events rows, required columns, action/target indexes, immutable UPDATE/DELETE triggers and migration `0001_audit_event.sql` recorded as applied. Log marker: `W06_AUDIT_EVENT_D1_03_EVIDENCE=PASS`.

**Disposition:** preserve `CREATED`; historical remote schema observation is supported by the job log, not a present-day state claim.

## 4. SAFETY-001 moderation D1-03 migration verification

- Evidence: `EVD-SAFETY001-MODERATION-D1-03-MIGRATION-001`
- Run/job: [36814197276](https://github.com/wanghuinet/luckread/actions/runs/36814197276) / `110215594995`
- Run head: `895984a746ef4515220e0c5680ffca8c82d03406`
- Registered and actual checkout: `81986b7510efb20a5dd44f9971ca40794989ddff`
- Result: success; `VERIFY_ONLY`
- Artifact: `11140833570`, 3 files, 2,172 bytes; ZIP SHA-256 `e98eda3422cec0ba632723b4bffbd8bf649aff2c0268bb54d154906414ecaf0f`; unavailable

D1-03 binding/database identity, local migration/schema invariants, remote preflight, five required moderation tables, remote schema and migration record all passed. The target was already migrated; `MODERATION_TARGET_ALREADY_MIGRATED=PASS`. APPLY was skipped by design: no remote schema mutation occurred.

**Disposition:** preserve `CREATED`; this is historical verify-only evidence, not a new migration application or current-state attestation.

## 5. SOCIAL-003 like aggregate cache runtime

- Evidence: `EVD-SOCIAL003-LIKE-CACHE-RUNTIME-001`
- Run/job: [37194522154](https://github.com/wanghuinet/luckread/actions/runs/37194522154) / `111413499684`
- Run head: `4ebb096271842a4109690056496b330bf472bec7`
- Registered W05 source: `016c0aa7bbc84c341fb456bda45653b824b3c402`
- Orchestrator checkout: `3793f7c7b9c2d964a870d9d9cdc39605639efc2a`
- Separate W05 checkout ref: `016c0aa7bbc84c341fb456bda45653b824b3c402` at `w05-source/`
- W01 deploy run: `37191968881`, source `3793f7c7b9c2d964a870d9d9cdc39605639efc2a`
- W05 deploy run: `37192984828`, source `016c0aa7bbc84c341fb456bda45653b824b3c402`
- Result: success; artifact `11300670380`, 8 files, 2,121 bytes; SHA-256 `5cdbb18f5877c5d70778091146543e559aa5986e3a276d8bcde732b641375618`; unavailable

The job validates both deployment references. Assertions cover initial `liked=false`/count 0, shared aggregate stale within the five-second TTL after an authoritative like, refresh after TTL, immediate viewer-state invalidation, and eventual aggregate refresh. Provenance records private viewer/shared aggregate cache, max aggregate TTL 5 seconds, no new Worker, no new D1, and synthetic-only fixtures. Cleanup completed.

**Disposition:** W05 source checkout and deployment commit match the registered SHA; the run head is the orchestration event commit. Preserve existing `VERIFIED` and inherited unchanged-scope note. ZIP payload is no longer available.

## 6. AUTH-013 W04 side-effect matrix

- Evidence: `EVD-AUTH013-W04-SIDE-EFFECT-MATRIX-REMOTE-001`
- Run/job: [37202032741](https://github.com/wanghuinet/luckread/actions/runs/37202032741) / `111435532950`
- Run head: `b6fdb8dc3a524de15126e6beee71c06a5c157554`
- Registered and checked-out W04 source: `53e3bcbb855be8e1240171390c69dd034bf04f8b`
- W04 version: `83e69e13-104c-482f-bc4c-2176bc9ef824`
- Result: success; artifact `11303336889`, 2 files, 1,329 bytes; SHA-256 `44467019305f34f8e1a06d4a6391fefce05ec87088f97495b8d1c11e76d214ca`; unavailable

Log confirms source checkout and deployed W04 version/source contract. Static safety assertions include monotonic version gate, D1-01 authority, projection version tracking, deindex states, no W04 D1 binding, no authorization-decision material, no public authorization path and declared cache invariant. Provenance records worker/Queue/DLQ/KV destination, D1-01 authority, synthetic cleanup and `no_w04_redeploy=true`.

Registry note adds runtime outcomes: lifecycle deindex/recovery/visibility transitions, same-version idempotency, older-version rejection, non-resurrection, bounded stale-window metadata, no authorization-decision material and synthetic KV cleanup. It explicitly closes only the W04 side-effect sub-gate, not AUTH-013 or Mapping 0.

**Disposition:** preserve existing `VERIFIED` and sub-gate limitation; no fresh payload review is claimed.

## 7. AUTH-010 session list and revoke runtime

- Evidence IDs: `EVD-AUTH010-B09-SESSION-LIST-REMOTE-001` and `EVD-AUTH010-B10-SESSION-REVOKE-REMOTE-001`
- Run/job: [37214582415](https://github.com/wanghuinet/luckread/actions/runs/37214582415) / `111472387377`
- Run head: `9ddb15339628cf6172be18d030711db995af2bb8`
- Registered and actual checkout: `5def70a5edd2d64bd585fe4251f5ba97f2f792aa`
- W01 deployment run: `37214451226`; deployment head `5def70a5edd2d64bd585fe4251f5ba97f2f792aa`
- Result: success; `AUTH-010_REMOTE_E2E_RESULT=PASS`
- Artifact: `11307623679`, 3 files, 1,580 bytes; SHA-256 `9eefaa3038eead2e1ab37c731ba910a73419376738a83625b39138839b74b4d1`; unavailable

Registry notes record GET session-list assertions: unauthenticated denial, 50-item bound, owned-session visibility, privacy-safe projection, no-store, invalid-cursor rejection, revoked-session hiding and stale token-version fail-closed behavior. DELETE revoke assertions: owner-only revoke, native-session removal, extension revocation, repeated idempotent revoke, cross-account denial and no-store. Job log confirms exact checkout, W01 deployment reference, successful E2E marker and artifact upload. Registry says synthetic cleanup completed and `secretsExposed=false`.

**Disposition:** preserve both `VERIFIED` records and inherited unchanged-scope notes. Archive expired; no new E2E execution is claimed.

## Batch outcome

| Run | Records | Registered source matches tested checkout | Run head differs | Retention | Artifact available |
|---|---:|---|---|---|
| 36377880967 | 1 | Yes; harness sourced separately from run head | Yes | 30 days | No |
| 36812935998 | 1 | Yes; W01/W03/W06 deployments have separate SHAs | Yes | 14 days | No |
| 36813978768 | 1 | Yes | Yes | 14 days | No |
| 36814197276 | 1 | Yes | Yes | 14 days | No |
| 37194522154 | 1 | Yes; W05 nested checkout | Yes | 30 days | No |
| 37202032741 | 1 | Yes | Yes | 30 days | No |
| 37214582415 | 2 | Yes | Yes | 30 days | No |

1. Preserve all eight original v1 records and statuses unchanged.
2. Keep run-level SHA mismatch as the metadata-audit result; represent job checkout and multi-component deployment SHAs separately.
3. AUTH-001 requires separate implementation/harness SHA fields; future logs should not echo test key material.
4. Moderation E2E requires W01/W03/W06 deployment source identities separately from the E2E test commit.
5. 14-day retention caused the three SAFETY-001 archives to expire sooner; the other four archives used 30 days. All seven are now unavailable. Future evidence should be retained for the full evidence lifecycle or mirrored to an approved immutable store with checksums and provenance. Do not treat expired payloads as available.
6. The initial audit had 20 run-head mismatches: batch 01 reconciled 3 records, batch 02 reconciled 9, and this batch accounts for the remaining 8. All 20 now have checkout-SHA reconciliation reports; the original metadata audit remains intact.
7. This does not complete content verification: the 41 referenced external artifact payloads remain unavailable (the GitHub artifact IDs are not currently retrievable). No v2 evidence is promoted.

This is historical checkout/job-log reconciliation, not a signed provenance attestation or a new test execution.
