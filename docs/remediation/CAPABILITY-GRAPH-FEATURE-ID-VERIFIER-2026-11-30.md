# Capability graph feature ID closure verifier

The new `scripts/verify-capability-graph-feature-id-closure.mjs` compares the canonical Feature Inventory and populated Capability Graph registry and reports:
- missing graph records;
- extra graph records;
- duplicate identifiers on either side;
- feature-name drift;
- graph status (reported only; never promoted).

It fails with exit code 1 for ID/name mismatch. This is a bounded verifier and does not claim full graph closure or runtime evidence. It expects a generated/populated graph file and cannot currently pass against the empty canonical registry.

Execution evidence: script not executed in this PR; graph projection PR #2390 remains unmerged and its script has not been executed.
