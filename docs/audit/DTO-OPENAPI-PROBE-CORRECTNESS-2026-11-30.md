# DTO field probe correctness review

Static review identified two false-negative/false-positive risks in the initial helper: OpenAPI 3.1 `$ref` siblings were discarded, and request wire-field comparison used a flattened recursive field inventory rather than root properties. The probe now merges sibling schema contributions into the referenced inventory and uses a distinct root-field projection for request wire-semantic comparisons. Added focused regression tests. These tests are committed but have not been executed in the repository environment.
