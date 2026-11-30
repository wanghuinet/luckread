# Canonical Reference Resolution Stage (Graph)

Date: 2026-11-30

This stage introduces a read-only resolver for a small, explicit set of canonical catalogs. It is a scaffold and intentionally fails closed when catalog files are absent or references cannot be resolved.

Catalog targets:
- API: contracts/api/api-inventory.v1.json (operationId)
- Entity: contracts/entity/entity-catalog.v1.json (entityId)
- Feature/persistence linkage: contracts/capability/feature-entity-persistence-registry.v1.json (featureId; this is NOT a persistence mapping ID catalog)
- Permission: contracts/authz/permissions.json (permission name)
- Events: contracts/events/domain-completion.v1.json (name/eventId)

## Known limitations / corrections
- Persistence registry currently validates featureId linkage only. It does not resolve persistenceMappingIds or physical DB columns.
- Mapping-0 closure and graph edge completeness remain independent.
- Scope/state/queue/cache/dependency refs are not yet resolved against canonical catalogs in this stage.
- Graph remains NOT_GREEN. Missing/empty graph entries do not prove absence of features.
- Resolver does not modify files, populate references, promote statuses, or certify runtime.
- Catalog availability/schema shape mismatches are emitted as findings rather than silently guessed.

Acceptance: read-only; deterministic report; unresolved references fail; no implementation or runtime claim.
