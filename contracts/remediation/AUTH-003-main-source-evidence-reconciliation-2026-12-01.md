# AUTH-003 Runtime Evidence vs Main-Branch Source Reconciliation — 2026-12-01

Status: `SOURCE_RECONCILIATION_REQUIRED / IMPLEMENTATION_NOT_ADMITTED`
Scope: W02-identity credential lifecycle, AUTH-003 contracts and historical evidence. Read-only source inspection; no production changes.

## Findings verified against main

- Canonical API and entity contracts exist: `contracts/api/AUTH-003-credential-management-contract.v1.json`, `contracts/entity/AUTH-003-credential-field-contract.v1.json`, and the identity field contract.
- AUTH-003 historical reconciliation claims controlled runtime evidence for Add (run 36299334577), List (36307891924), and Replace/Remove lifecycle (36308120758), with security/concurrency assertions. Those claims are historical documentary evidence, not proof that the current main SHA contains or reproduces the implementation.
- Main-branch recursive tree inspection did not find the claimed credential lifecycle source modules (e.g. `workers/W02-identity/src/credentials/credential-add.ts`, list/replace/remove equivalents). Direct fetch of these paths returned NOT_FOUND.
- The tree contains credential persistence contracts and migration artifacts, including `workers/W02-identity/migrations/0004_auth_003_credentials.sql`, `workers/W02-identity/src/neon-postgres-migrations/0003_auth_003_credentials.sql`, and the migration generator/verifier scripts. Persistence artifacts alone do not demonstrate runtime route integration.
- W02-identity main entrypoint inspected: credential-management route handlers are not evident in the inspected section; a full route-boundary/source audit remains required before concluding absence.
- A separate historical reconciliation describes runtime probes as verified, but also states ENT-IDENTITY materialization is unresolved and the feature remains blocked. This distinction must be preserved.

## Disposition

1. Do not claim AUTH-003 is fully implemented or absent solely from this inspection.
2. Reconcile historical workflow runs against exact commit SHA, test files, artifacts and source snapshots; if source provenance is unavailable, downgrade the evidence to unbound historical claims.
3. Find whether credential runtime source was moved, deleted, or implemented in another worker/module by exhaustive repository-tree and commit-history review.
4. Inspect main route registration, authorization authority, verification dependencies, idempotency store and transactions before implementing.
5. Do not expose or enable routes until the current source and test evidence establish fail-closed authorization and lifecycle safety.
6. No production migration, secret provisioning, deployment, production mutation or Mapping-0 GREEN promotion is authorized by this reconciliation.

## Evidence limitation

This reconciliation is based on GitHub main tree and selected file reads, not a local checkout or full CI execution. No tests were run in this operation.
