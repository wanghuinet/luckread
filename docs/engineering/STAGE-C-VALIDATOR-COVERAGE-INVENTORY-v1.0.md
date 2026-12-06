# Stage C Validator Coverage Inventory v1.0

Status: RECONCILED BASELINE (2026-12-06; read-only; not a claim of end-to-end verification)

Branch: `main` at `f75aafbcf4680f10fc3b36deecd1eb7baf728234`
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
- Entity evidence validation now resolves repository-relative implementation/schema/migration/Payload/extension references for records claiming `IMPLEMENTED` or `VERIFIED`; it rejects missing files, unsupported URI schemes and path traversal. HTTPS refs remain external locators and are not independently verified.
- Feature/entity/persistence registry validation checks evidence-ref presence but does not resolve those refs or prove persistence behavior.
- API/OpenAPI closure does not perform full YAML parsing or field-level DTO/entity schema comparison.
- Code evidence inventory generation has heuristic classifications and must remain non-authoritative.
- Cross-path semantic duplicate implementation detection is not currently established by these validators. Exact path overlap in the admission preflight remains advisory only.


## Cross-registry evidence semantics confirmed on main

The current registries do not share one evidence-reference contract. The following distinctions are grounded in their current schemas and generator/validator code:

| Registry | Current evidence representation | Current limitation |
|---|---|---|
| `contracts/entity/entity-implementation-evidence.v1.json` | Separate `implementationRefs`, `schemaEvidenceRefs`, `migrationEvidenceRefs`, `payloadNativeEvidenceRefs`, `extensionEvidenceRefs`; historical refs are retained separately where needed | Typed by field name, but the schema does not encode a common evidence object with provenance, claim, commit and result. The validator added in #2484 resolves only the applicable repository-local references. |
| `contracts/capability/feature-entity-persistence-registry.v1.json` | Generic `evidenceRefs[]` | References can mix contracts, source files, migration files, docs and CI URLs; current R4 checker checks presence, not reference type or existence. |
| `contracts/api/feature-api-operation-registry.v1.json` | Generic `evidenceRefs[]` | A single array mixes OpenAPI, inventory docs, route handlers, store modules and test files. The schema cannot tell implementation from test/runtime proof. |
| `contracts/state/feature-state-registry.v1.json` | Generic `evidenceRefs[]` | State machine definitions, enums, policy docs, source and tests share one untyped array. |
| `contracts/alignment/code-evidence-inventory.v1.json` | Separate `implementationRefs[]`, `testRefs[]`, `schemaEvidenceRefs[]`, `sourceRefs[]` | This is the closest discovery shape to typed code evidence, but its generator derives classifications heuristically and is not authoritative. |
| `contracts/evidence/mapping-0-evidence-registry.v1.json` | Typed `type`, `claimId`, `subjectType`, `subjectId`, `sourceRef`, `commitSha`, `result`, `status`, freshness and inheritance fields | This is the strongest existing provenance model, but its current validator binds `subjectId` to canonical Feature IDs. It is not yet a universal entity/field/API/DTO/migration evidence model. |
| DTO JSON registries under `contracts/dto/` | DTO definitions and references; OpenAPI pointer fields | DTO integrity checker verifies declared IDs and some file references, not field-level equivalence or behavioral proof. |
| Migration contracts/manifests | Per-feature contracts, migration files, manifests and separate evidence records | No single universal migration evidence object currently unifies source migration, applied/read-back proof and exact-commit runtime evidence. |

### Classification findings and remaining review boundaries

1. **Fixed in this PR:** the entity `extensionEvidenceRefs` classifier previously used an over-escaped regex, omitting ordinary `.test.*` and `.spec.*` paths. It now uses a shared path classifier that normalizes Windows separators; focused tests cover POSIX, Windows and non-test paths. The API-operation classifier remains unchanged.
2. Field `sourceRef` values are heterogeneous: inspected records include Payload collection source files, SQL migrations and contract documents. A source locator must not be promoted to schema evidence solely because the path exists. For the currently VERIFIED user fields, the referenced Payload collection source does define the field configuration; that source can support both implementation and Payload-schema discovery, but it is not independent proof of a deployed database schema.
3. Payload collection and field refs point into the Payload configuration source. They identify where the collection/field is declared; they do not independently prove physical database schema, migration application or runtime behavior. Keep those distinctions explicit rather than mechanically deleting or duplicating evidence categories.
4. The API, state and feature/entity/persistence registries' generic `evidenceRefs[]` cannot be safely auto-converted by filename heuristics alone. Existing refs must first be classified with explicit provenance and claim context; ambiguous refs stay unresolved.
### Mapping 0 subject-binding constraint confirmed

The Mapping 0 registry is not yet a universal evidence registry even though its schema exposes a free-form `subjectType`:

- The v1 schema constrains `subjectId` to Feature-shaped IDs (`^[A-Z][A-Z0-9]+-\\d+# Stage C Validator Coverage Inventory v1.0

Status: RECONCILED BASELINE (2026-12-06; read-only; not a claim of end-to-end verification)

Branch: `main` at `f75aafbcf4680f10fc3b36deecd1eb7baf728234`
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
- Entity evidence validation now resolves repository-relative implementation/schema/migration/Payload/extension references for records claiming `IMPLEMENTED` or `VERIFIED`; it rejects missing files, unsupported URI schemes and path traversal. HTTPS refs remain external locators and are not independently verified.
- Feature/entity/persistence registry validation checks evidence-ref presence but does not resolve those refs or prove persistence behavior.
- API/OpenAPI closure does not perform full YAML parsing or field-level DTO/entity schema comparison.
- Code evidence inventory generation has heuristic classifications and must remain non-authoritative.
- Cross-path semantic duplicate implementation detection is not currently established by these validators. Exact path overlap in the admission preflight remains advisory only.


## Cross-registry evidence semantics confirmed on main

The current registries do not share one evidence-reference contract. The following distinctions are grounded in their current schemas and generator/validator code:

| Registry | Current evidence representation | Current limitation |
|---|---|---|
| `contracts/entity/entity-implementation-evidence.v1.json` | Separate `implementationRefs`, `schemaEvidenceRefs`, `migrationEvidenceRefs`, `payloadNativeEvidenceRefs`, `extensionEvidenceRefs`; historical refs are retained separately where needed | Typed by field name, but the schema does not encode a common evidence object with provenance, claim, commit and result. The validator added in #2484 resolves only the applicable repository-local references. |
| `contracts/capability/feature-entity-persistence-registry.v1.json` | Generic `evidenceRefs[]` | References can mix contracts, source files, migration files, docs and CI URLs; current R4 checker checks presence, not reference type or existence. |
| `contracts/api/feature-api-operation-registry.v1.json` | Generic `evidenceRefs[]` | A single array mixes OpenAPI, inventory docs, route handlers, store modules and test files. The schema cannot tell implementation from test/runtime proof. |
| `contracts/state/feature-state-registry.v1.json` | Generic `evidenceRefs[]` | State machine definitions, enums, policy docs, source and tests share one untyped array. |
| `contracts/alignment/code-evidence-inventory.v1.json` | Separate `implementationRefs[]`, `testRefs[]`, `schemaEvidenceRefs[]`, `sourceRefs[]` | This is the closest discovery shape to typed code evidence, but its generator derives classifications heuristically and is not authoritative. |
| `contracts/evidence/mapping-0-evidence-registry.v1.json` | Typed `type`, `claimId`, `subjectType`, `subjectId`, `sourceRef`, `commitSha`, `result`, `status`, freshness and inheritance fields | This is the strongest existing provenance model, but its current validator binds `subjectId` to canonical Feature IDs. It is not yet a universal entity/field/API/DTO/migration evidence model. |
| DTO JSON registries under `contracts/dto/` | DTO definitions and references; OpenAPI pointer fields | DTO integrity checker verifies declared IDs and some file references, not field-level equivalence or behavioral proof. |
| Migration contracts/manifests | Per-feature contracts, migration files, manifests and separate evidence records | No single universal migration evidence object currently unifies source migration, applied/read-back proof and exact-commit runtime evidence. |

### Classification findings and remaining review boundaries

1. **Fixed in this PR:** the entity `extensionEvidenceRefs` classifier previously used an over-escaped regex, omitting ordinary `.test.*` and `.spec.*` paths. It now uses a shared path classifier that normalizes Windows separators; focused tests cover POSIX, Windows and non-test paths. The API-operation classifier remains unchanged.
2. Field `sourceRef` values are heterogeneous: inspected records include Payload collection source files, SQL migrations and contract documents. A source locator must not be promoted to schema evidence solely because the path exists. For the currently VERIFIED user fields, the referenced Payload collection source does define the field configuration; that source can support both implementation and Payload-schema discovery, but it is not independent proof of a deployed database schema.
3. Payload collection and field refs point into the Payload configuration source. They identify where the collection/field is declared; they do not independently prove physical database schema, migration application or runtime behavior. Keep those distinctions explicit rather than mechanically deleting or duplicating evidence categories.
4. The API, state and feature/entity/persistence registries' generic `evidenceRefs[]` cannot be safely auto-converted by filename heuristics alone. Existing refs must first be classified with explicit provenance and claim context; ambiguous refs stay unresolved.
).
- Both `mapping-0-evidence-registry-check.mjs` and `mapping-0-evidence-registry-final-check.mjs` resolve every `subjectId` only against the canonical Feature Inventory.
- Claim grouping and GREEN admission are consequently keyed around Feature IDs; ENTITY, FIELD, API_OPERATION, DTO, PERSISTENCE and MIGRATION subjects cannot be admitted by changing the schema alone.
- The final checker additionally requires evidence for every canonical Feature and a GREEN Mapping 0 graph. A subject-type expansion must preserve these existing Feature-level admission guarantees.

Therefore, the first typed-evidence implementation must introduce a single subject resolver in the existing validators, backed by explicit canonical registries and stable IDs for each supported subject kind. Unknown subject types, missing IDs, ambiguous IDs and stale references must remain fail-closed. Do not change current Feature records or promote Mapping 0 to GREEN as part of this compatibility work.

### Typed subject resolver: source-backed adapter inventory

A universal resolver cannot assume every subject has a top-level `id` property. Inspection of the current canonical registries on main established these adapter shapes:

| Subject type | Canonical source | Identity key | Resolution rule |
| --- | --- | --- | --- |
| FEATURE | `contracts/alignment/feature-inventory.v1.json` | `featureId` | Exact unique Feature record |
| ENTITY | `contracts/entity/entity-catalog.v1.json` | `entityId` | Exact unique Entity record |
| FIELD | `contracts/entity/entity-field-contract.v1.json` | nested `fields[].fieldId` | Exact unique Field within its owning Entity; duplicate IDs across owners are ambiguous |
| API_OPERATION | `contracts/api/feature-api-operation-registry.v1.json` | `operationId` + `featureId` | Composite identity; operationId alone is not assumed globally unique |
| DTO | `contracts/dto/auth-dto-records.v1.json` | `dtoId` | Exact unique DTO definition; requestDtoId/responseDtoId references are not definitions |
| MIGRATION | `contracts/migration/AUTH-002-006-migration-manifest.v1.json` and domain-specific manifests | `migrationId` | Resolve only within an explicitly declared manifest set; do not scan arbitrary SQL filenames |
| PERSISTENCE | `contracts/capability/feature-entity-persistence-registry.v1.json` | No independent stable persistence ID currently defined | Not supported as a first-class subject until a canonical identity contract is approved; feature/entity relationship is not a persistence identity |

#### Resolver contract

1. Resolver input is the exact pair `(subjectType, subjectId)`; API_OPERATION additionally requires the owning Feature context (or a canonical composite ID). Never guess by prefix.
2. Each adapter reads only its named canonical registry and its declared schema/validator. A path existing in the repository is not sufficient to establish canonical identity.
3. Resolution returns exactly one canonical record. Zero matches is unresolved; more than one match is ambiguous; both fail closed.
4. FIELD resolution must preserve parent Entity identity. If the Evidence Registry v1 shape cannot carry parent context, a future version must add an explicit `subjectContext` / composite identity rather than flattening potentially colliding field IDs.
5. DTO request/response references and inline OpenAPI schema pointers remain references, not new DTO definitions.
6. Migration identity is manifest-scoped. A migration source file, migration manifest entry, applied migration row and post-migration schema proof are different claims and must not collapse into one subject.
7. PERSISTENCE remains unsupported until a stable ID and canonical registry are approved. Do not mint IDs from table names, Feature IDs, Entity IDs or file paths.
8. Existing Feature-only Mapping 0 admission remains unchanged during the compatibility phase. Typed adapters may be introduced in shadow/read-only validation first; no current record is silently reinterpreted, migrated or promoted.

#### Safe rollout sequence

- Phase A: add pure resolver adapters and fixtures for FEATURE / ENTITY / FIELD / API_OPERATION / DTO / MIGRATION, with duplicate, missing, ambiguous and wrong-parent negative cases.
- Phase B: run shadow resolution against current records and emit unresolved/ambiguous counts without changing Mapping 0 admission decisions.
- Phase C: introduce a versioned Evidence Registry schema with explicit subject context and approved PERSISTENCE identity, then migrate records in a separate reviewed change.
- Phase D: only after parity tests, switch both existing Mapping 0 validators to the shared resolver. Preserve the current Feature GREEN coverage requirements and historical evidence semantics.

### Canonical ownership decision

Do not replace every registry's `evidenceRefs[]` in one breaking migration. Keep domain registries as relationship/declaration sources, and use the existing Mapping 0 Evidence Registry as the provenance authority for executable evidence. Extend it in a backward-compatible, explicitly versioned way only after defining stable subject kinds and claim binding for FEATURE, ENTITY, FIELD, API_OPERATION, DTO, PERSISTENCE and MIGRATION. Existing generic refs remain locators until individually reconciled; they are not auto-promoted.

The canonical evidence object must distinguish at least:
- `DOCUMENT` / `CONTRACT`: design or normative declaration, never executable proof.
- `CODE`: implementation source locator, not proof of behavior.
- `SCHEMA` / `MIGRATION`: schema definition or migration source, not proof it was applied.
- `UNIT_TEST` / `INTEGRATION_TEST` / `SMOKE`: executable test evidence with a passing result and exact tested commit.
- `CI` / `DEPLOYMENT` / `OBSERVABILITY`: workflow, deployment or production observation, each bound to a specific claim, environment and commit/release.
- `EXTERNAL_REVIEW`: external evidence with source, reviewer/producer and timestamp; it cannot satisfy executable test requirements.

A source file must never satisfy a test-evidence requirement. A migration file must never imply remote schema application. A CI run is admissible only for the assertions and commit it actually exercised. Inherited evidence requires an explicit unchanged-scope basis and must not outlive a changed dependency.

## Reconciled implementation already present on main

The entity evidence resolver and four focused Node tests were delivered by PR #2484 and are wired into the existing Contract Admission capability-graph job. The validator checks repository-relative references for implementation-claiming records and preserves fail-closed status for retired credential/identity/session runtime claims. The existing workflow is reused; no new workflow or Worker was introduced.

The resolver deliberately does not prove that a referenced file implements the claimed behavior, that a test asserts the behavior, or that an external HTTPS evidence item is current. File existence is only a prerequisite for evidence review, not behavioral verification.

## Safe next implementation boundary

Do not add another global validator yet. The next Stage C increment should be a typed evidence-contract reconciliation, scoped to the existing registries and owning workflows:

1. Inventory the actual evidence-reference fields and semantics in entity, feature/entity/persistence, API/evidence, DTO and migration registries before changing any schema.
2. Define explicit evidence kinds (implementation source, test, schema, migration artifact, runtime CI run/artifact, external review) without reclassifying existing arbitrary source refs as tests.
3. Identify one canonical owner for cross-registry evidence typing; extend existing validators rather than adding parallel validators.
4. Keep file existence, test execution and runtime behavioral proof as separate states. A source path must never satisfy a test-evidence requirement.
5. Preserve `BLOCKED` for retired/unproven credential, identity and session parity; do not promote status based on path similarity.
6. Wire only into the existing owning contract workflow after proving path filters and dependencies; do not trigger app/worker full CI or remote migration workflows.

## Acceptance criteria for Stage C closure

- [x] Coverage map reconciled against `main` and the current owning workflow definitions.
- [x] Entity implementation evidence refs for `IMPLEMENTED` / `VERIFIED` records are checked for repository-local path resolution.
- [x] Focused fixture tests cover valid references, missing references, path traversal and non-implementation states.
- [x] The entity resolver is wired into the existing Contract Admission workflow without adding a new workflow.
- [ ] Evidence references across feature/entity/persistence, API/DTO and migration registries have explicit, consistent evidence kinds.
- [ ] A source reference cannot be mistaken for test or runtime evidence across all registries.
- [ ] Runtime evidence points to a fresh, exact-commit passing workflow/test artifact where required.
- [ ] The remaining semantic-duplicate detection limitation is recorded rather than hidden or falsely marked complete.

Stage C is therefore **partially complete**, not closed. The first entity-reference-resolution slice is complete; cross-registry evidence typing and end-to-end behavioral proof remain open.

No production resources, DDL, deployment, payment, entitlement or account mutations are authorized by this inventory.
