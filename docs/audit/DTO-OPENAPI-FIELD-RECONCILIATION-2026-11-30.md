# DTO ↔ OpenAPI Field Reconciliation Probe

Read-only reconciliation of registry records against operation IDs and referenced schema locations. Checks request/response role schema presence, binding reference agreement and compares explicit wireSemantics.requestFields with recursively collected schema property names (including local refs and composition branches).

**Limitations:** composition branch union is non-semantic; only JSON application schemas; response variants handled conservatively; no runtime, entity, persistence, authorization or implementation evidence. Execution is not claimed. PyYAML required.

Run: `python scripts/reconcile-dto-openapi-fields.py`
