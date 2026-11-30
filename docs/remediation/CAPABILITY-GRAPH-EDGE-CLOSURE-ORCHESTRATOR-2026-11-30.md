# Capability Graph Edge Closure & Validation Orchestrator — Stage

Date: 2026-11-30

## Scope
Build a read-only structural checker for explicit graph edge sets and a deterministic orchestration entry point. This stage does not populate canonical graph refs, claim implementation/runtime acceptance, mutate contracts, run deployments, or promote statuses.

## Edge closure rules
- Feature Inventory remains the feature-ID authority.
- The existing Capability Contract Graph remains the sole graph registry.
- Per feature, the graph must explicitly declare API, entity, persistence, permission, scope, event, queue, dependency and evidence arrays; state-machine/cache refs must be explicitly present (including null where schema allows).
- Explicit empty arrays/null are not treated as closure. This stage reports undeclared edge sets and duplicate refs; it does not infer applicability or synthesize N/A.
- ID closure and edge declaration are distinct. This checker does not resolve refs against domain registries yet and cannot establish runtime truth.
- The checker is read-only and exits non-zero when structural gaps exist.

## Validation orchestration
The orchestration script invokes existing ID closure, edge closure, graph ID check, Contract CI, and Mapping closure metrics sequentially, using Node subprocesses. Missing validators are BLOCKED. Failed checks remain failures. Captured output is a report only; this script does not change canonical files.

## Acceptance
- deterministic, read-only, sequential checks
- never modifies or generates graph/mapping artifacts
- never equates source presence with runtime verification
- reports PASS/FAIL/BLOCKED separately
- NOT_GREEN until authoritative graph edges and references are reconciled and all admission checks pass

## Limitations
Reference existence across canonical registries, semantic API/DTO/persistence matching, code/runtime coverage, freshness and acceptance evidence remain later closure stages. A green structural run alone is not implementation acceptance.
