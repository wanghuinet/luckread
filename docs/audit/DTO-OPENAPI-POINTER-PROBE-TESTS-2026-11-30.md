# DTO OpenAPI Pointer Probe Test Fixtures

Adds unit tests for RFC 6901 pointer token escaping, array index traversal, fail-closed invalid/missing paths, and duplicate YAML key rejection.

**Execution status:** tests have not been run against a local checkout in this PR. PyYAML is required, consistent with the probe's dependency. This PR does not assert contract or runtime completeness.

Run from repository root:

```sh
python -m unittest scripts/test_dto_openapi_pointer_probe.py
```

