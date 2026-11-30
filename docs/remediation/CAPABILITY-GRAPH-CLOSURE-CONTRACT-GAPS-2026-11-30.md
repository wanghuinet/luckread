# Capability Graph Closure — Contract and Validator Gap Stage (2026-11-30)

## Status
**BLOCKED / CONTRACT DESIGN ONLY / NOT IMPLEMENTATION ADMISSION**

Reviewed repository artifacts on main baseline `1a61ce5b561dc2d52c53ef5ab21225bc41d3d522`. This is source inspection, not a validator/test execution. No runtime source modified.

## Verified facts from inspected files
- `contracts/capability/capability-contract-graph.v1.json` is an empty registry (`features: []`) with `status: NOT_GREEN`.
- Its schema describes per-feature references to API operation IDs, domain entity IDs, persistence mapping IDs, permission IDs, scopes, state machines, event IDs, queue jobs, cache policy, dependencies and evidence IDs.
- `docs/24-P0-CAPABILITY-CONTRACT-GRAPH-v1.0.md` requires machine-resolvable edges and defines the graph as the existing authoritative framework. This work must extend/reconcile it, not create another registry.
- Feature inventory generator derives explicit IDs from the active blueprint, rejects duplicate IDs, and marks output DISCOVERED.
- Mapping materializer fills absent IDs with UNRESOLVED entries; it does not invent edge data.
- API alignment generator uses operation-feature-map and operation overrides, checks OpenAPI/API inventory path consistency and emits DISCOVERED records. Feature mapping is optional at generation time in its current record construction.
- Code evidence inventory generator creates records for entity, field, Payload collection/field and API operations. Its IMPLEMENTED derivation is source-ref oriented and cannot itself establish integration or deployed runtime acceptance.
- Contract CI and other reconciliation scripts are independently maintained. An integrated run orchestration has not been established by this source review.

## Capability graph gap register

| Gap | Severity | Source-level finding | Required change/gate |
|---|---|---|---|
| CGC-001 | P1 | Canonical capability graph registry is empty | Populate from explicit Blueprint Feature IDs through deterministic projection; preserve unresolved fields; reject silent inference |
| CGC-002 | P1 | Existing graph schema lacks explicit edge-level reconciliation states and evidence-layer distinctions | Define edge metadata: applicability, status, refs, source refs, blockers and reviewed rationale |
| CGC-003 | P1 | API operation mapping can have empty Feature IDs in discovery output | Require Feature IDs or reviewed exclusion classification for every canonical operation |
| CGC-004 | P1 | Feature refs in graph schema are plain ID arrays; referential integrity is not ensured by schema alone | Add checker resolving refs and reporting unresolved/orphan/duplicate/invalid refs |
| CGC-005 | P1 | Edge closure isn't represented distinctly from feature lifecycle/status | Separate graph reconciliation status from feature and implementation status |
| CGC-006 | P1 | API schema refs are path strings with uneven DTO semantic reconciliation | Validate canonical operation-to-schema/DTO mapping, target resolution, field projection and compatibility |
| CGC-007 | P1 | Persistence/entity/Payload/worker/permission/state/event/cache/resource policies span independent inventories | Define edge rules, applicability, and cross-inventory resolution |
| CGC-008 | P1 | Evidence inventory is a source-discovery layer, not integration/runtime evidence | Define evidence tiers; prohibit promotion from source/test refs alone |
| CGC-009 | P2 | Validator ownership, run order, aggregation and exit semantics are not established in inspected sources | Reuse existing checks, aggregate results without duplicating logic |
| CGC-010 | P2 | DISCOVERED/NOT_GREEN statuses are not a unified edge-state vocabulary | Define node/edge/check/evidence semantics and promotion rules |
| CGC-011 | P2 | Full graph generation reproducibility/drift gate not established in inspected excerpts | CI regenerates artifacts and fails stale/different output |
| CGC-012 | P2 | Capability schema permits absent edge arrays, indistinguishable from deliberate N/A | Explicit edge applicability: required/optional/N-A; missing must not silently mean N/A |

## Canonical authority boundaries
- Functional source: `docs/00-LUCKREAD-ULTIMATE-FEATURE-BLUEPRINT-v2.0.md`.
- Generated Feature inventory: `contracts/alignment/feature-inventory.v1.json`.
- Canonical capability contract graph: `contracts/capability/capability-contract-graph.v1.json`.
- API, entity, field, persistence, permission, state, event, queue, cache, Payload and evidence inventories remain their domain authorities.
- Cross-system mapping is a reconciliation artifact, not a competing registry.
- Graph closure checks resolve existing authorities and surface gaps; they must not infer or overwrite contracts.

## Proposed edge metadata (contract design only)
Each graph edge should include:
- `edgeType`: API, DTO_SCHEMA, DOMAIN_ENTITY, FIELD, PERSISTENCE, PAYLOAD, WORKER, PERMISSION, SCOPE, STATE_MACHINE, EVENT, QUEUE_JOB, CACHE, RESOURCE_POLICY, RETENTION, TEST, INTEGRATION, RUNTIME_ACCEPTANCE
- `applicability`: REQUIRED / OPTIONAL / NOT_APPLICABLE
- `status`: RESOLVED / UNRESOLVED / CONFLICT / BLOCKED / NOT_APPLICABLE
- `refs`: canonical IDs only
- `sourceRefs`: evidence references
- `blockers`: explicit issues
- `rationale`: mandatory for NOT_APPLICABLE
- owner/evidence tier where relevant

This proposal is a design requirement, not a schema amendment in this PR. Cardinality and canonical ownership rules are domain-defined, not inferred.

## Validator contract requirements
1. Read canonical Feature inventory and Capability graph.
2. Assert every canonical Feature ID appears exactly once (or explicit reviewed disposition).
3. Validate hierarchy and metadata against canonical source; no re-inference from historical docs.
4. Resolve API operation IDs against OpenAPI and API inventory; resolve DTO/schema refs.
5. Resolve entity, field and persistence refs against canonical catalogs/mappings.
6. Resolve Payload refs and classify platform-owned vs business-contract fields.
7. Resolve Worker owner, permission/scope, state, event/queue, resource/cache/retention/retry where applicable.
8. Validate dependency refs and cycles where applicable.
9. Validate evidence refs but retain tiers; source evidence is not integration, production or acceptance.
10. Reuse existing contract-ci, API reconciliation, API alignment and domain validators. Do not clone checks.
11. Emit machine-readable findings with stable code, source commit, affected feature/edge, owner, severity and disposition.
12. Fail closed on required missing edges, conflicts, orphan refs, duplicates, unresolved required DTO/schema, invalid N/A and stale outputs.
13. No runtime code, DB migrations, bindings or deployment changes until separate admission.

## Execution stages
- A: Populate graph inventory from active Blueprint, deterministic/non-inferential. Edges unresolved pending reconciliation.
- B: Contract schema for edge metadata and status semantics, versioned and compatibility-reviewed.
- C: Resolve API and DTO/schema edges.
- D: Resolve entity/field/persistence/Payload edges.
- E: Resolve worker/permission/scope/state/event/queue/cache/resource/dependency edges.
- F: evidence tiers and validator orchestration.
- G: reproducibility/drift gate and review.

## Acceptance criteria
- Graph records align with canonical inventory; duplicates rejected.
- No silently omitted required edge; N/A requires rationale/review.
- Unresolved refs cannot be counted resolved.
- Edge status distinct from implementation/test/runtime status.
- Validator aggregation reuses existing checkers.
- Generated artifacts deterministic and stale output fails CI.
- Blockers remain visible and attributable.
- This record does not claim code green, deployed, tested, admitted or merged.

## Scope boundary
This PR records gaps and requirements only. No runtime changes, graph population, tests, validator execution or merge performed.
