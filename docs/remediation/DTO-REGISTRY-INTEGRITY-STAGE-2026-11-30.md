# DTO Registry Integrity Stage

This read-only checker scans JSON contracts in contracts/dto recursively. It checks operationId and featureId references against OpenAPI operation tokens and the feature inventory, duplicate DTO identifier declarations across registry records, malformed JSON, and schema file references (when refs are path-based).

It intentionally does not resolve OpenAPI YAML JSON pointers or compare field shapes/requiredness/nullability/enum/security metadata; nor does it map DTO fields to entity/persistence/runtime. PASS is registry integrity only, not DTO closure or implementation readiness. Validation has not been executed in this repository environment. Do not promote contract status based on this checker.
