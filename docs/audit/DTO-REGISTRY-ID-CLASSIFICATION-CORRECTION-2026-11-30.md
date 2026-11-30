# DTO Registry Integrity — identifier classification correction

The previous verifier inferred duplicate DTO declarations from repeated `dtoId`, `requestDtoId`, and `responseDtoId` fields across JSON contract files. These fields are currently binding/reference fields in the canonical DTO contract, not a separately governed DTO declaration catalog. Reuse of an identifier across files is therefore not sufficient evidence of duplicate declarations.

The revised verifier:
- checks IDs as references/uses;
- reports cross-file reuse informationally;
- removes the unsupported duplicate-declaration assertion;
- retains operation/feature reference checks and file-path schema reference checks;
- does not claim field parity, JSON Pointer resolution, implementation, or runtime evidence.

A future duplicate-declaration check must consume an explicit canonical declaration source and distinguish declarations from references.
