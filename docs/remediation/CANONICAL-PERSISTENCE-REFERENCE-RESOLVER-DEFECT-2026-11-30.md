# Canonical reference resolver correction — 2026-11-30

## Finding

The resolver in PR #2393 models `feature-entity-persistence-registry.v1.json` as a flat identifier catalog whose identifiers are `featureId`. It then checks graph `persistenceMappingIds` against that set. This compares mapping identifiers (if supplied) with feature identifiers and is semantically invalid. The registry is a feature-keyed record containing `featureId`, `entityIds`, and evidence; it does not declare persistence mapping IDs.

The graph is currently empty, so this defect has not produced a concrete mismatch in a populated graph. It is a latent validation defect and must not be represented as tested runtime behavior.

## Correct comparison contract

- Resolve persistence by featureId to the registry record, not by pretending featureId values are mapping IDs.
- Compare graph domain entity references to the persistence registry record's entityIds where the graph declares a persistence association.
- Missing feature records, duplicate feature records, and entity-set mismatches must be reported distinctly.
- Do not validate arbitrary `persistenceMappingIds` against featureId. Treat that graph field as unsupported/unresolved until a canonical mapping-ID catalog is defined.
- A reference resolution PASS cannot promote implementation status; registry status remains NOT_GREEN and runtime evidence remains separate.

## Status

NOT_GREEN / correction required. No runtime validation claimed. PR #2393 remains open pending correction.
