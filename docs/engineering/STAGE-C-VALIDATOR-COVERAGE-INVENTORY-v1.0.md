# Stage C Validator Coverage Inventory v1.0

Status: BASELINE INVENTORY (read-only; not a claim of end-to-end verification)

Branch: `docs/development-admission-dedup-governance`
Scope: existing repository validators and their declared evidence boundaries.

## Purpose

Before adding another cross-system validator, inventory the checks already present. This document prevents duplicate validators and prevents a registry's existence from being mistaken for verified runtime behavior.

## Existing coverage map

| Layer / relationship | Existing validator or inventory | What it checks | What it does not prove |
|---|---|---|---|
| Feature ID ↔ canonical inventory | `scripts/verify-governance-feature-id-alignment.mjs` | Feature ID alignment against canonical feature inventory | Runtime implementation or behavioral equivalence |
| Feature ↔ capability graph | `scripts/capability-contract-graph-check.mjs`, `scripts/verify-capability-graph-feature-id-closure.mjs`, `scripts/verify-capability-graph-edge-closure.mjs` | Registry feature coverage and graph edge/ID closure | That every edge is implemented in code |
| Feature ↔ entity ↔ persistence | `scripts/feature-entity-persistence-registry-check.mjs` | Explicit feature mapping coverage, unique feature IDs, status, persistence mode and evidence-ref presence | Whether evidence refs resolve to real code/tests; actual DB behavior |
| Entity catalog ↔ implementation evidence | `scripts/entity-implementation-evidence-check.mjs` | Entity identity, catalog/evidence status consistency, implementation-ref presence and blocker consistency | Whether referenced implementation/test files exist or prove behavior |
| Entity/field/Payload/API → code evidence inventory | `scripts/build-code-evidence-inventory.mjs` | Generates a discovery inventory from existing registries and cross-system mappings | Independent proof: some classifications are derived from registry labels and refs, not runtime execution |
| API inventory ↔ OpenAPI ↔ feature IDs ↔ schema-ref files | `scripts/verify-api-feature-openapi-reference-closure.mjs` | Operation ID membership, feature ID membership, schema-ref file existence | Full YAML parsing, JSON Schema semantic equivalence, DTO/entity field equivalence, runtime routing |
| API inventory ↔ OpenAPI operation/policy | `scripts/api-inventory-reconciliation-check.mjs` | Operation identity, method/path and policy reconciliation, plus duplicate/missing policy findings | Runtime route reachability or actual authorization behavior |
| DTO definitions/references ↔ OpenAPI operation IDs / feature inventory | `scripts/verify-dto-registry-integrity.mjs` | DTO definition ID integrity and declared operation/feature/schema references | Full field-level schema compatibility or runtime serialization |
| Payload contract ↔ Payload implementation admission | `scripts/payload-contract-reconciliation-check.mjs`, `scripts/payload-implementation-admission-check.mjs` | Contract/config reconciliation and static suspicious-pattern scan | Complete authorization proof; the static scan explicitly leaves security GREEN blocked until E2E |
| Feature ↔ cross-system impact | `scripts/build-change-impact.mjs`, `scripts/build-five-way-reconciliation.mjs` | Builds impact/reconciliation views from feature, mapping and reconciliation registries | Detection of unmapped real-world dependencies not represented in those registries |
| Runtime/test evidence | Feature-specific E2E and source CI scripts under `scripts/` with workflows under `.github/workflows/` | Specific feature runtime behavior when the corresponding workflow actually runs and passes | General runtime correctness across unrelated features |
| Migration identity/order/evidence | Feature-specific migration admission/static audit scripts; `scripts/neon/d1-01-migration-manifest.mjs` for D1-01 | Migration-specific identity, order, artifact and admission conditions | A universal migration registry or production schema correctness absent an explicitly authorized remote verification |

## Important distinctions

1. A registry row is a declaration. It is not proof that a runtime implementation exists.
2. A non-empty evidence reference is not proof that the referenced artifact exists, is current, or tests the claimed behavior.
3. A source-code static scan is not a substitute for a passing runtime test.
4. A passing feature-specific E2E applies only to the feature, environment, commit and assertions exercised by that run.
5. The D1-01 migration manifest is scoped to D1-01. It must not be represented as a repository-wide migration identity registry.
6. The API operation scanner uses bounded textual extraction; it is not a full OpenAPI parser.
7. The generated code-evidence inventory is a discovery aid. Its inferred statuses must not be promoted to authoritative implementation proof without independent checks.

## Stage C gaps confirmed by source inspection

- No single authoritative validator currently proves the complete chain:
  `Feature → governing contract → API operation → DTO/schema → entity/field → persistence → runtime handler → test → fresh evidence`.
- Entity evidence validation checks reference presence and status consistency but does not validate every referenced file path or establish that a test assertion covers the entity behavior.
- Feature/entity/persistence registry validation checks evidence-ref presence but does not resolve those refs or prove persistence behavior.
- API/OpenAPI closure does not perform full YAML parsing or field-level DTO/entity schema comparison.
- Code evidence inventory generation has heuristic classifications and must remain non-authoritative.
- Cross-path semantic duplicate implementation detection is not currently established by these validators. Exact path overlap in the admission preflight remains advisory only.

## Safe next implementation boundary

Do not add a new global validator yet. First, in a follow-up change:

1. Add a small, deterministic evidence-reference resolver to the existing entity evidence gate (or extend an existing shared helper) to verify that repository-relative implementation, test and schema refs exist.
2. Keep evidence types explicit; do not treat arbitrary source refs as tests.
3. Fail closed only for records claiming `IMPLEMENTED` or `VERIFIED`; preserve legitimate `PROPOSED` / unresolved states.
4. Do not claim behavioral coverage from file existence. Runtime proof remains a separately identified passing test/workflow artifact.
5. Add focused fixture tests for valid refs, missing refs, archived refs, path traversal and status transitions.
6. Wire the focused check only into the existing relevant contract/evidence workflow using path filters; do not trigger app/worker full CI or remote migration workflows.

## Acceptance criteria for Stage C closure

- The coverage map is reconciled against current `main` and its workflow path filters.
- Every validator has a named owner, canonical inputs, exact scope and explicit non-claims.
- Evidence references for records claiming implementation are resolvable and typed.
- At least one focused fixture test proves the resolver's fail-closed behavior.
- A current-head PR run passes the targeted check.
- The remaining semantic-duplicate detection limitation is recorded rather than hidden or falsely marked complete.

No production resources, DDL, deployment, payment, entitlement or account mutations are authorized by this inventory.
