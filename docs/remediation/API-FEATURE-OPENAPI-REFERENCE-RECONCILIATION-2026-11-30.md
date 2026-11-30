# API / Feature / OpenAPI Reference Reconciliation Stage

Date: 2026-11-30

Adds a read-only local verifier for explicit operation-feature mappings and API inventory overrides:
- API operation IDs must appear in the OpenAPI operationId tokens.
- feature_ids must reference IDs in the canonical feature inventory and be nonempty.
- schema_ref paths must resolve to files.
- overrides must reference operation IDs, schema files, and declared source refs (contracts paths only).

The checker does not parse YAML fully, does not validate request/response schema semantics, DTO-to-entity field alignment, auth/permission/scope behavior, runtime wiring, or acceptance evidence. It is a preliminary integrity gate only, fail-closed.

This stage deliberately does not modify inventories, auto-fill feature IDs, or promote status. Validation has not been run in the repository execution environment.
