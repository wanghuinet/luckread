# Contract Linkage Reconciliation — 2026-11-30

Status: **RECONNAISSANCE / GOVERNANCE FINDINGS / NO IMPLEMENTATION ADMISSION**
Base inspected: `main` at `1a61ce5b561dc2d52c53ef5ab21225bc41d3d522`.
Scope: current contract/inventory builders and their generated artifacts. This is a focused linkage review, not a repeat of the 25-phase source audit.

## Observed source facts

1. `scripts/build-capability-contract-graph.mjs` reads canonical feature IDs and mapping-batch JSON, but its output assigns placeholder L1-L4 hierarchy, PROPOSED status, INTERNAL exposure, and coverage-only descriptions. It records duplicate IDs as warnings and retains only the first record in the map; it does not reconcile downstream contract edges.
2. The generated `contracts/capability/capability-contract-graph.v1.json` on the inspected main baseline contains an empty feature array and NOT_GREEN status. Therefore this generated artifact is not evidence of completed graph coverage.
3. `scripts/build-code-evidence-inventory.mjs` derives API-operation implementation status from non-empty code references collected through the cross-system mapping, not by validating runtime entrypoint reachability, route registration, or test execution. Its own generated output explicitly leaves many operations UNRESOLVED and describes the discovery limitation.
4. In the same builder, field evidence is promoted when the field status is VERIFIED and a source path exists and is not archive-prefixed; payload collection/field status is inferred from origin metadata. These rules are path/origin-based evidence heuristics, not runtime verification.
5. `contracts/alignment/cross-system-mapping.v1.json` is NOT_GREEN, declares 449 records, and lists unresolved mapping blockers. Its status must not be treated as completed feature-to-code linkage.
6. The machine-admission contract describes broad L1-L6 and cross-cutting validation expectations. The existence of this contract does not demonstrate that all its checks execute or pass.

## Findings

| ID | Severity | Finding | Evidence / impact |
|---|---|---|---|
| LINK-001 | P1 | Capability graph builder's coverage output is not a real L1-L6 traceability graph | hierarchy placeholders and PROPOSED statuses prevent treating output as implementation/admission proof |
| LINK-002 | P1 | Duplicate mapping feature IDs are surfaced only as warning metadata and the builder selects a first record | duplicate records can hide divergent mapping evidence without failing generation |
| LINK-003 | P1 | Generated capability graph artifact currently has zero features | builder output and committed generated artifact are not synchronized/coverage-complete |
| LINK-004 | P1 | Code-evidence builder overstates implementation status if code-reference lists contain worker paths | no entrypoint reachability/route registration/runtime assertion in the builder; classification is discovery only |
| LINK-005 | P1 | Evidence path validity and verification are not consistently distinguished | path/origin heuristics promote some records without runtime or test evidence; labels need stricter semantics |
| LINK-006 | P2 | Contract/inventory status layers remain easy to conflate | discovery, coverage, contract reconciliation, implementation, test, and runtime acceptance must remain separate states |
| LINK-007 | P2 | Admission-contract presence is not itself proof of executable preflight coverage | validator inventory and actual execution result need explicit current-commit evidence |

## Corrective direction (not authorization to implement)

- Preserve inventory builders as discovery/coverage tooling, but label output as such and do not use its derived status to assert runtime implementation.
- Fail generation or explicitly quarantine conflicting mapping records; avoid silently selecting the first duplicate.
- Separate status fields for source-reference discovery, static source validation, test evidence, runtime evidence, contract reconciliation, and admission.
- Validate source references against active paths and require operation-specific evidence (route/entrypoint registration or equivalent) before static implementation claims.
- Keep capability graph empty/NOT_GREEN until canonical mapping records are reconciled; generated output must be reproducible and CI-backed.
- Add an executable validator for the admission-contract sequence, with result/evidence tied to commit SHA, rather than relying on the contract text alone.
- Reconcile ownership/authority and cross-edge requirements before proposing code changes; this document does not authorize implementation or new runtime resources.

## Evidence limitations

No repository checkout, script execution, tests, runtime deployment, database inspection, or CI result was performed in this review. Findings are grounded in inspected repository file contents and generated artifacts at the stated base SHA. They require CI or repository execution to confirm impact and severity.

## Gate

**NOT_GREEN / NO IMPLEMENTATION AUTHORIZATION.** This report proposes governance and evidence semantics only.