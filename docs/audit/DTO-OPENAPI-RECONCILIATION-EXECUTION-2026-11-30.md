# DTO → OpenAPI reconciliation execution record — 2026-11-30

## Execution evidence

- Workflow: `.github/workflows/dto-openapi-probes.yml`
- Successful push run: https://github.com/wanghuinet/luckread/actions/runs/46344174351
- Tested commit: `d0b8c6c8100d86d261e9197adf1cf695ce01a787`
- Artifact: `dto-openapi-probe-output` (workflow artifact ID `15342799749`)
- Python: 3.12
- PyYAML: installed successfully

## Results

| Check | Result |
|---|---|
| DTO helper regression test | PASS |
| Recursive OpenAPI schema inventory | PASS |
| DTO/OpenAPI reconciliation process | PASS |
| OpenAPI operations enumerated | 231 |
| DTO registry records | 21 |
| DTO records checked | 21 |
| Structural findings | 0 |
| Final probe status | STRUCTURAL_ONLY |

The initial run reported seven blocked external schema references and one response binding mismatch. Investigation showed these were probe limitations:
- The resolver accepted only local JSON Pointers and did not resolve repository-relative schema files.
- The binding comparison used the primary response schema for all DTOs sharing an operation, instead of selecting the matching `responseVariants[].responseDtoId`.

The probe was corrected to resolve repository-relative schema references under `contracts/` and to select the response variant by DTO ID. The successful run reports zero structural findings.

## Important interpretation

`STRUCTURAL_ONLY` is not a green implementation/admission status. It means only that the current 21 DTO registry records can be structurally reconciled with their referenced OpenAPI schemas by this probe.

This result does **not** prove:
- DTO-to-runtime implementation parity;
- Entity or database persistence mapping correctness;
- Worker route/handler integration;
- Authorization, lifecycle, privacy, or security correctness;
- Mobile/web client field compatibility;
- Production behavior or deployment readiness.

The probe itself explicitly retains these limitations. Keep the broader Luckread capability and release status NOT_GREEN until those layers have independent evidence.

## Follow-up

1. Extend the probe to external-reference inventory and composition-aware semantics with dedicated fixtures.
2. Reconcile DTOs against runtime handlers and request/response serializers.
3. Continue Entity → Persistence → Worker mapping closure.
4. Add executable tests for each discovered runtime gap; do not infer implementation from contract presence.
