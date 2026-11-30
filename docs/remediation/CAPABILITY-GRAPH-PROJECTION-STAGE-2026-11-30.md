# Capability Graph Projection Stage — 2026-11-30

## Scope and safety
This stage adds a non-inferential projection script. It is not executed in this remote source-edit session. No claim is made that generated registry output has been committed, validated, or tested. Runtime sources and API semantics are unchanged.

## Generator
`scripts/project-capability-contract-graph.mjs`:
- reads the generated canonical Feature Inventory and active Blueprint;
- checks feature IDs and names against explicitly declared Blueprint list items;
- generates one skeleton feature record per canonical feature;
- explicitly marks owner and hierarchy dimensions that are not available from the current Blueprint structure as reconciliation placeholders;
- keeps graph `status: NOT_GREEN`;
- leaves all downstream arrays empty/null, never fabricating API/entity/persistence/permission/state/event/queue/cache/evidence references;
- aborts on duplicate feature IDs or source/name drift.

## Important limitation
The existing graph JSON schema requires hierarchy, owner and exposure fields. To produce a schema-shaped skeleton without inventing authoritative assignments, this projection uses visibly provisional values:
- `OWNER_RECONCILIATION_REQUIRED`;
- `BLUEPRINT_GROUP_UNRESOLVED`;
- `NOT_SPECIFIED_IN_BLUEPRINT`;
- `INTERNAL` as a conservative provisional exposure default, not a confirmed exposure classification.

These provisional fields must be reconciled before any graph admission/green state. They are not authoritative business decisions.

## Next closure gates
1. Run feature inventory generator.
2. Run this projection script.
3. Validate generated JSON against the existing graph schema.
4. Compare graph Feature IDs exactly against canonical inventory, reporting duplicates, missing, extra and name drift.
5. Reconcile L1-L4 hierarchy from approved structure and canonical owner/exposure/business-object values.
6. Add graph-edge status model in a separately versioned contract before filling references.
7. Reconcile API/DTO and domain/persistence/permission/state/event/resource/evidence refs by domain validators.
8. Keep NOT_GREEN until blockers are reviewed and evidence tiers are met.

## Execution evidence
No scripts/tests/validators executed in this PR. This change only adds the generator script and stage contract.
