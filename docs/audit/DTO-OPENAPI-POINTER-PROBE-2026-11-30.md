# DTO/OpenAPI Pointer Probe (read-only)

This probe uses Python and PyYAML already used by the repository's D21 validator workflow; it does not introduce a Node dependency. It parses canonical OpenAPI YAML, rejects duplicate mapping keys, resolves local JSON Pointer tokens with RFC 6901 escape decoding, checks operation IDs and emits top-level schema summaries for DTO records.

Run locally where PyYAML is installed:

`python scripts/dto-openapi-pointer-closure-probe.py`

The probe is intentionally limited: it does not expand nested composition or compare field roles against DTO semantics, entity contracts, persistence, runtime, or tests. A structural PASS is not implementation closure. Missing/invalid pointers or operations fail closed.
