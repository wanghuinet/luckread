# AUTH-003 historical runtime evidence provenance reconciliation — 2026-12-01

Status: `HISTORICAL_EVIDENCE_SHA_BOUND / CURRENT_MAIN_RUNTIME_NOT_PRESENT`

## Correction and clarification to the source reconciliation

The earlier source reconciliation was too narrow in its worker-directory assumption and did not fully distinguish current-main removal from historical evidence validity. The credential implementation was historically in **W02-content**, not W02-identity.

## Exact provenance verified

GitHub Actions metadata for the admitted historical evidence runs confirms:

- Add run `36299334577`: success; head SHA `419bb7fd887af0c30412bead50f8196ec6446bb7`; workflow `.github/workflows/w02-auth-003-credential-add-runtime-evidence.yml`.
- List run `36307891924`: success; head SHA `8a649ff602daaa0d4143324a52bcfa6c7443af6c`; workflow `.github/workflows/w02-auth-003-credential-list-runtime-evidence.yml`.
- Replace/Remove lifecycle run `36308120758`: success; head SHA `c96b39569c7505ade615b15e63d87f5afb8066cc`; workflow `.github/workflows/w02-auth-003-credential-lifecycle-runtime-evidence.yml`.

All three runs show successful unit and runtime jobs. Their workflow definitions explicitly checkout the input source SHA, run focused tests, prepare an ephemeral Worker harness, execute controlled remote D1 probes, capture provenance, upload evidence, and clean up the harness. This confirms successful historical run metadata and workflow intent; it does not independently revalidate remote probe payloads or prove current product-route integration.

## Source snapshots verified at historical SHAs

- Add source and test: `workers/W02-content/src/credentials/credential-add.ts` and `credential-add.test.ts` at Add SHA.
- List source and test: `credential-list.ts` and `credential-list.test.ts` at List SHA.
- Replace/remove source and test: `credential-lifecycle.ts` and `credential-lifecycle.test.ts` at lifecycle SHA.
- Credential migration: `workers/W02-content/migrations/0004_auth_003_credentials.sql`.

The source files are present in the corresponding historical recursive trees and can be fetched at those SHAs. They are not present in the current main recursive tree (main tree SHA reviewed: `6fc012b9c28c12ef636ee95f52cb9ec7b3a95709`). Current main has no `workers/W02-content/` directory. This is a source-tree removal/transition finding, not proof of the reason or whether replacement implementation exists elsewhere.

## Evidence interpretation

1. Historical runtime evidence is SHA-bound and run metadata is verified; it must not be described as fabricated or invalid solely because the files no longer exist on main.
2. The old evidence proves the tested isolated W02-content D1 slice at those source SHAs; it does **not** prove that current main has a route, that the slice has been ported to Neon, or that current product authentication invokes it.
3. Current main is missing the historical W02-content credential implementation and worker directory. The migration/architecture transition needs explicit traceability: disposition, successor module (if any), API route binding, DB target, parity tests, and migration/rollback plan.
4. No product route activation, production migration, or Mapping-0 GREEN status is justified by this reconciliation.

## Next closure gate

Trace the historical W02-content credential modules through repository commit history and migration/worker replacement records. Determine whether the module was intentionally removed, superseded, or lost during the D1-to-Neon/worker transition. Then audit the actual successor route and persistence boundary. If no successor exists, prepare a governed reimplementation contract and tests before runtime exposure.

## Limitations

GitHub tree, workflow metadata, workflow definitions, and historical source snapshots were inspected via GitHub API. No local checkout, local test execution, or independent rerun of historical remote runtime probes was performed.

## Repository history resolves the removal disposition

Commit `2ecbbca631670dc75fe3b275689c1c09d4d6735b` (2026-10-01) canonicalized the worker path from W02-content to W02-identity. The historical credential modules and migration were relocated; the canonicalized tree contained the credential source and runtime evidence workflows under W02-identity.

Commit `55d4aa31d8d86366356bb82de269c8fa0407847e` (2026-10-06), titled `refactor(1.1): retire redundant credential runtime`, explicitly states: “Remove unused credential runtime and registration materializer now that Better Auth owns account credentials and sessions.” The commit diff confirms removal of the AUTH-003 runtime-evidence workflow files and the redundant credential runtime/materializer code.

**This is an intentional retirement, not an unexplained source loss.** However, the retirement message alone is not proof of complete AUTH-003 parity in Better Auth. The next audit must verify the Better Auth account-credential authority, permitted credential kinds and changes, verified-state enforcement, account recovery and session effects, user-facing route/UI behavior, and canonical entity/mapping disposition. The old standalone credential slice must not be reimplemented by default unless a specific parity gap is evidenced.
