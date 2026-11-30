# Recursive OpenAPI Schema Inventory

Introduces a read-only inventory tool that traverses OpenAPI JSON Schema structures, resolves local JSON Pointer references, summarizes properties and required fields recursively, and retains composition (allOf/oneOf/anyOf), item schemas, enum, nullable and additionalProperties details.

It enumerates operations with request JSON schema and response JSON schemas by status. It does **not** reconcile DTO registry or assert schema validation/runtime behavior. It is structural inventory only. Local references only; recursion cycle/depth safeguards. Requires PyYAML. Execution is not claimed.

Run: `python scripts/openapi-recursive-schema-inventory.py`
