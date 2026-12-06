# Evidence v1 External Artifact Content Review

- Review date: 2026-12-06
- Registry: `contracts/evidence/mapping-0-evidence-registry.v1.json`
- Scope: the three external artifacts that passed the read-only GitHub run/artifact/commit metadata audit.
- Method: download the exact GitHub Actions artifact ZIPs, inspect every contained file as data (no scripts executed), and compute SHA-256 for each ZIP and payload file.
- Safety: this review does not modify v1 records, create v2 records, or promote any evidence status.

## Summary

| Evidence ID | Artifact ID | Content review | Conclusion |
|---|---:|---|---|
| EVD-AUTH004-B11-NATIVE-LOCAL-LIFECYCLE-002 | 10964656503 | `CONTENT_SUPPORTED_SCOPED` | Payload contains the exact local native lifecycle assertions recorded in the claim. It remains local integration evidence only. |
| EVD-AUTH007-MFA-D1-01-SCHEMA-READBACK-20261025-001 | 12583636257 | `PARTIAL_PROVENANCE_UNRESOLVED` | Payload contains the remote schema/ledger read-back, but its provenance file contains literal shell placeholders. Claim remains CREATED and requires provenance reconciliation; its freshness window has expired. |
| EVD-AUTH007-W01-W02-PRODUCTION-RUNTIME-20261025-001 | 12584315720 | `DEPLOYMENT_SUPPORTED_E2E_NOT_PRESENT` | Payload supports successful W01/W02 deployment and W02_AUTH binding. It does not contain the separately claimed 12/12 app-auth-session E2E result. Freshness window has expired. |

No artifact content review changes the registered `PASS` result into a broader product-level guarantee. All three records retain their original scope limitations.

## 1. AUTH-004 native local lifecycle

- Source run: [36411953998](https://github.com/wanghuinet/luckread/actions/runs/36411953998)
- Artifact: [10964656503](https://github.com/wanghuinet/luckread/actions/runs/36411953998/artifacts/10964656503)
- Registered commit: `1c7010b33ac8941293ab919413b1348df0593ee0`
- ZIP SHA-256: `df0d060de1e610ae303187a2e4ef14c0e6bc94ac62831c4d69aa9bdef34e9562`

Payload inventory:

| File | Bytes | SHA-256 |
|---|---:|---|
| `auth004-native-local-probe.log` | 550 | `5a7c3babf59c887696a2fc03c041dd7906091437b886ff4b5175d9579211908f` |
| `auth004-native-local-probe-status.json` | 20 | `98e491d32af36067db7b6714eee774b857c64a0713603fe5c4c6b93019de4136` |

The log contains `featureId=AUTH-004`, `mode=PAYLOAD_NATIVE_LOCAL_API`, and passing assertions for old-password rejection, changed-password acceptance, invalidation of two existing sessions, reset-session invalidation, reset-token single use, expired-reset-token rejection, and `secretsRecorded=false`. The status file records `probeExitCode=0`.

**Review:** content supports the registry note's explicitly scoped local Payload-native lifecycle claim. It does not prove remote W01 HTTP E2E, protected-account enumeration resistance, lifecycle event delivery, or Mapping 0 GREEN. The existing note already excludes those claims; retain the scope.

## 2. AUTH-007 remote D1-01 schema read-back

- Source run: [40152799763](https://github.com/wanghuinet/luckread/actions/runs/40152799763)
- Artifact: [12583636257](https://github.com/wanghuinet/luckread/actions/runs/40152799763/artifacts/12583636257)
- Registered commit: `7d9011fc3aa64190205e0112fa37660b9f065a4b`
- ZIP SHA-256: `baf7abeac74ac3891ca44a239a85dfa537e4bfe3845302b1ce35dd63a930350e`

Payload inventory:

| File | Bytes | SHA-256 |
|---|---:|---|
| `w02-mfa-lifecycle-trigger-readback.txt` | 1,048 | `2ac0087f8b77a81fd374ea67b33f285ffaafc70cddb6f2726536538a1b30bf3e` |
| `w02-role-assignment-remote-ledger-check.txt` | 961 | `518445bec7b3d54d7ff65ee0197da4d6b30d0b88009727cad94a11bc28afbe92` |
| `w02-mfa-l8-migration-ledger-check.txt` | 1,126 | `5795f7de7ed75276b47e1c14d0bd2e9b1852ebd7b2eacc381e0f5bba4bf7c4cf` |
| `w02-role-assignment-remote-ledger.txt` | 2,351 | `b7db36de887a701eb66805d4e9d7c460594d0c4cb704850cb9669438fd124fb5` |
| `w02-role-assignment-remote-provenance.txt` | 353 | `073c6a1d24eb89872cbed2095dd836ec30f5b516305a74f1b7083637501e2d53` |
| `w02-role-assignment-remote-row-count.txt` | 963 | `571cf79bb8c4012cd7cef06d849b832c032f1ddf19e2867868cc786fbb2df427` |
| `w02-role-assignment-remote-schema.txt` | 11,429 | `2c37e83ed3f8fe538996b886d9c6d0340c892fd5456d1f6f4c6a6905d4bb4794` |

The read-back outputs show the three named migrations in the remote `d1_migrations` ledger, the MFA publication journal table and index, the two MFA lifecycle triggers, role-assignment schema/index/trigger definitions, and a read-only role-assignment row count of 40. The Wrangler outputs report `success=true`, `rows_written=0`, and `changed_db=false` for the read-back queries.

**Provenance defect:** `w02-role-assignment-remote-provenance.txt` contains literal `$SOURCE_SHA` and `$DATABASE_NAME` strings, not resolved values. The GitHub Actions metadata binds the artifact to the registered commit, but that does not repair the artifact's own missing provenance fields. The registry note itself acknowledges the single-quoted-heredoc issue. Keep the record `CREATED`; do not promote it to VERIFIED based only on this review. The registered `validUntil` was 2026-11-24T02:06:24Z and has expired as of this review date.

## 3. AUTH-007 W01/W02 production runtime binding

- Source run: [40154014151](https://github.com/wanghuinet/luckread/actions/runs/40154014151)
- Artifact: [12584315720](https://github.com/wanghuinet/luckread/actions/runs/40154014151/artifacts/12584315720)
- Registered commit: `d58faf8ae7994bd9d6f04818ec15eab13a45427f`
- ZIP SHA-256: `867ad387c0beafabc89279af99fad3f1e025fbd2235ddeac6f7d9cafc8c44c68`

Payload inventory:

| File | Bytes | SHA-256 |
|---|---:|---|
| `w02-email-auth-deploy.log` | 1,286 | `f431d54d6d29960502323f9a8c30465296af7df0b6c54037cc9a11b97904b3d0` |
| `w01-w02-binding-deploy-provenance.txt` | 379 | `22d1bf14d9015f9182c48c9040a8dad681b2340175931e478ff69e51650497c0` |
| `w01-w02-binding-deploy.log` | 4,344 | `470450604b5de65ea73de43c9b784fd0f031950244fff40f0b891320ab0423d3` |

The logs report successful deployment of W02 `luckread-w02` (version `07c1f043-49dd-44fc-a5d3-cbc942094d63`) and W01 `luckread-w01-payload` (version `a405d338-62b2-47c3-a547-28f1c16386e7`). The W01 deployment lists the `W02_AUTH` service binding to `luckread-w02`. The provenance file says `database_mutation=false`, `creator_migration=not_applied`, `new_worker=false`, and `new_database=false`.

**Claim boundary:** these files support the deployment/binding portion of the record. The ZIP does not contain the separate app-auth-session E2E artifact or its 12/12 assertions referenced by the registry note. That E2E assertion is therefore not substantiated by this `sourceRef`; retain it as an unverified external sub-claim until its own exact artifact locator is recovered and reviewed. The registered `validUntil` was 2026-11-24T02:22:48Z and has expired as of this review date.

## Disposition

1. Keep all 91 v1 records unchanged and quarantined from automatic v2 promotion.
2. The AUTH-004 artifact is content-supported only within its existing local-test scope.
3. Keep the AUTH-007 schema read-back record at CREATED pending repair/reconciliation of embedded provenance and a fresh validation.
4. Split or separately source the AUTH-007 deployment and app-auth-session E2E claims; do not let deployment logs stand in for E2E evidence.
5. Treat both AUTH-007 records as stale because their registered validity windows expired on 2026-11-24.
6. The remaining 73 external references were not content-inspected because their artifacts were unavailable or their run SHA metadata did not match. No conclusions about their payload contents are made.
7. This report is a manual review record of downloaded bytes. It does not claim a signed artifact attestation or independently prove that the original test environment was uncompromised.
