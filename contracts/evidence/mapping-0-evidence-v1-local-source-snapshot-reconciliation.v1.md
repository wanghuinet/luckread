# Evidence v1 Local SourceRef Snapshot Reconciliation

- Review date: 2026-12-06
- Registry: `contracts/evidence/mapping-0-evidence-registry.v1.json`
- Scope: 14 records classified `PRESENT` and one classified `MISSING` by the source locator inventory.
- Method: compare GitHub blob SHA at the registered commit with current main; inspect path history where evidence payloads were created after tested commits; compare mutable reconciliation documents; inspect the missing path's originating and superseding runs.
- Safety: read-only GitHub history/content review; no registry edits, D1 writes, reruns or evidence promotions.

## Summary

The locator inventory reported 14 PRESENT, one MISSING, and no unsafe/invalid paths. The 14 PRESENT records resolve to 13 unique paths because AUTH-002 B09 and B10 share one JSON artifact.

- Three AUTH-002 local artifact files: registered-commit blob SHA equals current-main blob SHA.
- Four AUTH-005/006/008/009 reconciliation documents: blob SHA unchanged.
- One remote baseline JSON shared by B09/B10: blob SHA unchanged.
- One adapter-regression JSON for B11-001: created after the tested implementation commit, but unchanged from evidence-introduction commit to current main; embedded `testedCommitSha` matches the registered implementation SHA.
- Four reconciliation documents (AUTH-003/004/007/010): current path content changed since the registered `caaa955...` commit. Historical versions remain retrievable by commit SHA, but the path is mutable.
- The one missing path (B11-002) corresponds to an uploaded GitHub artifact that expired. Its job log retains PASS. The record is already superseded by B11-003.

## 1. Unchanged local artifacts and documents

### AUTH-002 local Miniflare D1 evidence — three records

Registered commit: `caaa95584f0cdc441a25d28da6d458b98a2c4fec`

| Evidence ID | File | Historical/current blob SHA | Result |
|---|---|---|---|
| EVD-AUTH002-B05-SCHEMA-LOCAL-001 | `artifacts/evidence/auth-002-local/manifest.json` | `0ea1aca46f4ddc626ccc2f56930117065b9ca0dc` | Identical |
| EVD-AUTH002-B06-MIGRATION-LOCAL-001 | `artifacts/evidence/auth-002-local/payload-migrations.txt` | `016bb5dc1903b25f6f733ba6a889b0f105b275dd` | Identical |
| EVD-AUTH002-B07-RUNTIME-LOCAL-001 | `artifacts/evidence/auth-002-local/runtime-manifest.json` | `5067b2bda3f83943a9f3c38af3b5d765c552c17f` | Identical |

The files were originally introduced by evidence commits `75fe380...` / `b69937b...`; their current content matches the registered commit. They are explicitly LOCAL_MINIFLARE_D1 only, not controlled remote D1. All three records are already `EXPIRED` (validUntil 2026-09-17); this review does not revive them.

### AUTH-005/006/008/009 documents — four records

Registered commit: `caaa95584f0cdc441a25d28da6d458b98a2c4fec`

| Evidence ID | Document | Blob SHA | Result |
|---|---|---|---|
| EVD-AUTH005-B08-RUNTIME-LOCAL-001 | `AUTH-005-real-evidence-reconciliation.v1.md` | `d570e03656c86e78cfaa6f4d12fece1b75e92353` | Identical |
| EVD-AUTH006-B08-RUNTIME-LOCAL-001 | `AUTH-006-real-evidence-reconciliation.v1.md` | `cb10a608ff64902ebe230a68dbe5a44546858e7e` | Identical |
| EVD-AUTH008-B08-RUNTIME-LOCAL-001 | `AUTH-008-real-evidence-reconciliation.v1.md` | `057afb21e49713ec1cbe41dcb96df17eaedf03c2` | Identical |
| EVD-AUTH009-B08-RUNTIME-LOCAL-001 | `AUTH-009-reconciliation.v1.md` | `feba9c00f1a94da0a4f5347a165bc1f71bab3d50` | Identical |

These records remain `CREATED`; their docs state no W01 runtime implementation was admitted and the feature batches remain BLOCKED_NOT_GREEN.

### AUTH-002 remote baseline JSON — two records, one shared file

- Evidence IDs: `EVD-AUTH002-B09-SCHEMA-REMOTE-001`, `EVD-AUTH002-B10-MIGRATION-REMOTE-001`
- Registered/file-introduction commit: `313dddc911a82ab58ca5063be9d24a86b509fd84`
- Path: `artifacts/evidence/auth-002-remote-baseline/run-35508571153.json`
- Historical/current blob SHA: `5f19a9e10b67b8c710ff5638da596b675eccb0c6` (identical)

The JSON records the controlled remote D1 baseline schema/migration snapshot. Both records remain `CREATED`; file presence does not refresh their expired validity windows or promote them.

## 2. Adapter-regression artifact created after tested source commit

- Evidence: `EVD-AUTH002-B11-D1-ADAPTER-E45-REMOTE-001`
- Tested implementation SHA: `3c1ed995477be05340f3941be9eaf14c10681948`
- Artifact path: `artifacts/evidence/auth-002/adapter-regression/run-35509055040.json`
- Artifact-introduction commit: `4af561019aa0689fcfc775c40f43038e47b924b7`
- Historical artifact/current blob SHA: `576e81dabb8ee5a93edf020f5c4560df451f5ef3` (identical)

The artifact was committed after the tested source commit, so it does not exist at `3c1ed...`. Its embedded `testedCommitSha` is `3c1ed...`; its result is an explicit FAIL: Payload 3.87.1 upsert was aliased to updateOne, returned no document, and did not persist the preference row. The original failure remains `SUPERSEDED`, not erased.

This requires separate identities for implementation/tested source commit and evidence-payload creation commit.

## 3. Four reconciliation documents changed after their registered snapshot

These are living Markdown paths, not immutable payloads. Their exact historical versions at `caaa955...` remain retrievable, but current main has later content.

| Evidence ID | Historical blob at registered commit | Current-main blob | Current document state |
|---|---|---|---|
| EVD-AUTH003-B08-RUNTIME-LOCAL-001 | `c003efb2be2fec93644aabf83b9ecf1214574d4c` | `f2aec78116a7e0abaa601f5eede0c3ca7a111699` | v1.1; adds canonical credential operations and entity/persistence reconciliation |
| EVD-AUTH004-B08-RUNTIME-LOCAL-001 | `8d80fb97db77a7b7bb9a2bf0cd801e2a113cdf4a` | `4f7b70269b422c568f3390a05436ea8f86b9c63a` | later implementation authorization and remote E2E evidence; still non-GREEN pending lifecycle-event/Mapping 0 gates |
| EVD-AUTH007-B08-RUNTIME-LOCAL-001 | `372329e956283e881f4654375bd43a478e77a9d4` | `dec411d7920b22b5ab657af99a2b4a0bd6ba75d3` | later W01 MFA routes/W02 persistence/events; remains CONTRACTED_NOT_VERIFIED with production/security evidence incomplete |
| EVD-AUTH010-B08-RUNTIME-LOCAL-001 | `f363d8f6cc13a905a043f42cbf4aae1cf97c6233` | `b655d290800ec0744db5cf1c9af0b5f3a9a07acc` | later W01/W02 session list/revoke implementation and local runtime evidence; not production deployment proof |

The current docs were updated after the registered snapshot: AUTH-003 through Sep 30, AUTH-004 through Sep 28, AUTH-007 through Oct 25, and AUTH-010 through Nov 6.

These blob changes do not invalidate the historical versions; they show that a path alone is not an immutable evidence snapshot. The B08 records remain historical cross-checks with their original statuses.

## 4. One missing local sourceRef — AUTH-002 E4.5 successful rerun

- Evidence: `EVD-AUTH002-B11-D1-ADAPTER-E45-REMOTE-002`
- Missing path: `artifacts/evidence/auth-002/adapter-regression/run-35535570923.json`
- Tested SHA: `cd2f5a79321806ec81b0c261b3f8deb40e809b0e`
- Run/job: [35535570923](https://github.com/wanghuinet/luckread/actions/runs/35535570923) / `106143870080`
- Artifact: `10612971115`, 1,776 bytes; SHA-256 `f630b084000676d4c28286f2a0cbf7bc85bf07182de634014e37246e817fd280`
- Retention: 30 days; unavailable now

The job log confirms exact checkout, `E4_5_RESULT=PASS`, `persistedAfterUpsert=true`, and successful artifact upload. The local path is absent from current main, but the original GitHub artifact was uploaded and later expired.

This record is already `SUPERSEDED` by B11-003. The superseding run [35789608705](https://github.com/wanghuinet/luckread/actions/runs/35789608705) checked out `77b29511b86b22e28e226a61fe8a4410f06c486c`; its job log reports PASS, persisted row, and successful cleanup. Artifact `10722065060` (SHA-256 `68961bbab2d3303d47a7b2d667fc8166593cc050e7c5aa63683c0472b1bb8c`) used 14-day retention and is unavailable now. B11-003 remains `VERIFIED`.

**Audit limitation:** B11-003's sourceRef is a run URL without an artifact ID, so the external metadata audit classified it as `RUN_METADATA_MATCH` and did not query artifact `10722065060`. The artifact ID/digest exist in the registry note; future audit logic should support a structured artifact ID rather than parsing free text.

## 5. Disposition

1. Preserve all 14 original PRESENT records and their statuses.
2. Preserve the one MISSING B11-002 path as MISSING; its uploaded artifact is expired and the record is superseded by B11-003.
3. Four living reconciliation docs have changed since the registered snapshot; retain the historical blob SHA/commit separately from current path content.
4. For v2, store both `testedSourceCommitSha` and immutable `evidencePayloadBlobSha` / `evidencePayloadCommitSha`. For living docs, store the exact snapshot commit and blob SHA.
5. No v2 evidence is promoted. This is historical sourceRef snapshot reconciliation, not a new test execution or signed attestation.

