# Contract Alignment Graph — Cross-Inventory Gap Closure Record (2026-11-30)

## Status
**DISCOVERY / REMEDIATION CONTRACT — NOT GREEN; NO IMPLEMENTATION ADMISSION**

This record is based on repository files inspected on main at `1a61ce5b561dc2d52c53ef5ab21225bc41d3d522`. It does not assert that validators were executed in this session, that the gaps below are exhaustive, or that runtime/production behavior has been verified.

## Scope
Reconcile existing inventory-generation and reconciliation mechanisms across Feature, API/OpenAPI, DTO, Entity/Field/Persistence, Payload, Worker, permission, event and implementation-evidence graph edges. Do not repeat the 25-phase source audit, invent canonical IDs, promote discovery data to implementation evidence, or modify runtime code.

## Repository facts established from source review

1. `feature-inventory.v1.json` is marked DISCOVERED and the canonical feature IDs are produced from the Blueprint inventory script.
2. `cross-system-mapping.v1.json` is marked NOT_GREEN and records blockers including incomplete feature mapping, B01 evidence-bound but not contract-complete, and remaining Blueprint features unmapped.
3. `materialize-canonical-mapping.mjs` is explicitly non-inferential: it materializes unresolved feature records rather than inventing API/entity/field/persistence/code evidence.
4. `build-api-alignment-inventory.mjs` checks operation-feature-map IDs against canonical feature IDs and validates schema references; its output `api-inventory.v1.json` is marked DISCOVERED. In the inspected output, some operation records had empty `featureIds` and empty schema refs. This is a discovery gap, not evidence that the operation is absent at runtime.
5. `payload-inventory.v1.json` is a discovery artifact derived from Payload-native inventory. Payload collections and field discovery must not be promoted to public API or data ownership without separate canonical contracts.
6. `build-code-evidence-inventory.mjs` consumes entity catalog, entity implementation evidence, field contracts, Payload/API inventories and cross-system mapping. It emits unresolved records when sources/evidence are missing and derives implementation status using limited source-ref criteria; its output must not be interpreted as comprehensive runtime verification.
7. The API reconciliation checker independently examines OpenAPI, canonical endpoint inventory, operation policy, alternate operation definitions and governance Feature-ID alignment. It emits findings for missing/duplicate/inconsistent operation mappings and incomplete policy dimensions.
8. `contract-ci.mjs` is a separate contract validator for common JSON schema, enums, state machines, authz, OpenAPI and events. The existence of multiple validators is not itself duplication; overlapping checks need explicit owner and dependency semantics.
9. Current cross-system mapping record count reported in the repository is 449, but the artifact itself is NOT_GREEN and record presence does not equate to closure.

## Gap register (identified from the mechanisms and inspected artifacts)

| Gap ID | Edge | Current observed issue | Required closure |
|---|---|---|---|
| ALIGN-001 | Feature ↔ API | API alignment records can contain empty featureIds; current status DISCOVERED | Reconcile every canonical operation to one or more valid feature IDs, or document explicitly non-feature/internal/excluded classification under approved rules |
| ALIGN-002 | API ↔ schema/DTO | Discovery records may have empty schema refs; canonical DTO registry references are not uniformly evident from the discovery graph | Add/resolve canonical schema/DTO refs per operation, and validate referenced files, IDs and field contracts; do not infer DTO from entity fields |
| ALIGN-003 | Feature ↔ mapping | Mapping graph explicitly NOT_GREEN with unresolved feature records / blockers | Resolve every feature's mapping edges or retain an explicit, reviewed blocker/exclusion; validate ID uniqueness and graph completeness |
| ALIGN-004 | API ↔ OpenAPI ↔ policy | Several checker mechanisms exist, but a single orchestration/admission result tying outputs and semantics is not established by inspected files | Define validator orchestration, required order, output format, severity, ownership and gate semantics; avoid duplicate check implementations |
| ALIGN-005 | API ↔ implementation evidence | code evidence inventory may use static source references and limited criteria; it is not exhaustive runtime proof | Distinguish source discovery, test evidence, integrated runtime, deployed evidence and acceptance; no promotion from source-path existence alone |
| ALIGN-006 | Entity/Field ↔ Payload | Payload discovery and entity/field canonical inventories have distinct authority | Explicitly classify Payload-native fields as platform-owned, public DTO fields, persistence fields or internal-only; require reviewed mapping, not name similarity |
| ALIGN-007 | Worker/permission/event/resource edges | Existing mapping records may reference workers and blockers but graph-wide validation coverage is not established from inspected excerpts | Validate worker identity, owner, permission/scope, event/outbox, resource/cache/retry/retention and tests where applicable; missing edge remains blocked |
| ALIGN-008 | Validator overlap | Contract CI, API reconciliation, API alignment generation, code evidence generation and mapping materialization are separate scripts | Assign each check a single owner, define dependency/order and a combined gate report; preserve distinct validators where they check distinct contracts |
| ALIGN-009 | Status semantics | DISCOVERED/UNRESOLVED/PARTIAL/NOT_GREEN coexist with implementation/evidence states | Define status vocabulary per graph node and edge; discovery status must not imply implementation/admission/runtime green |
| ALIGN-010 | Generated artifacts | Scripts generate several inventory artifacts; reproducibility/drift evidence for all generators was not verified in this review | Require deterministic generation checks, stale-output detection and CI reporting; generator execution is not equivalent to contract closure |

## Required canonical graph

`Feature → Capability → API operation → DTO/schema → Entity/Field/Persistence → Payload boundary (if applicable) → Worker/ownership/permission/state → event/cache/resource policy (if applicable) → implementation evidence → tests → runtime/integration evidence → acceptance`

Not every feature necessarily uses every edge. The validator must allow a reviewed `N/A` with rationale, not silently omit an edge or infer it from neighboring evidence.

## Remediation execution order

1. **Inventory baseline freeze:** record main commit, generator versions, current artifacts and validator commands.
2. **Edge rules:** define schema for each edge record, allowed states, evidence requirements and explicit N/A rationale.
3. **Operation graph closure:** resolve ALIGN-001/002/004 using canonical API operation IDs, Feature IDs, DTO/schema references and OpenAPI policy; preserve blockers.
4. **Persistence/ownership closure:** reconcile entity fields, Payload native fields, Neon/persistence authority, worker owner and resource boundary.
5. **Evidence layering:** separate source evidence, automated tests, integration/E2E, deployed observations and acceptance; do not auto-upgrade.
6. **Orchestration:** implement a single graph-check orchestrator only after contracts are defined; reuse existing validators instead of cloning their logic.
7. **Generated artifact validation:** run generators and validators in CI, check deterministic outputs, and publish machine-readable findings and exit status.
8. **Review/admission:** blockers remain NOT_GREEN until evidence is independently reviewed. Runtime changes require their own admission and authorization.

## Acceptance criteria for a future implementation PR

- No duplicate Feature IDs, operation IDs, entity IDs or conflicting canonical refs.
- All canonical Feature IDs are represented exactly once in the graph, including unresolved entries.
- Every OpenAPI operation is either mapped to canonical Feature IDs or explicitly classified under approved exclusion rules.
- API/DTO schema refs resolve and field mapping is reviewed; no DTO inference by entity field name.
- Persistence/entity/Payload/worker references resolve, with authority and ownership explicit.
- Required permission/scope/state/resource/event/cache/retention/retry evidence is present or a justified N/A is recorded.
- Static code references do not automatically count as runtime verification.
- Generated artifacts are deterministic and drift checks fail on uncommitted stale output.
- Combined validator reports per-check owner, status, finding IDs, source commit and machine-readable output.
- No runtime/deployment changes occur as part of this documentation-only admission-gap record.

## Non-goals / protections
- No re-audit of app/ or workers/ source.
- No production claims or invented test evidence.
- No change to API semantics, DTOs, schema, database, worker bindings or deployment.
- No promotion to GREEN by file existence, inventory count or generated output alone.
- No PR merge authorization is granted by this record.

## Next work
The next substantive stage should be to design and add a machine-readable graph schema plus orchestration/check contract (without changing runtime code), then run existing generators and validators in a repository checkout/CI environment to quantify exact findings. This PR records the requirements and evidence boundary only.
