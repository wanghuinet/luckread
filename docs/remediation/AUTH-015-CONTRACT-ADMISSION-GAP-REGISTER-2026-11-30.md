# AUTH-015 Contract Admission Gap Register — 2026-11-30

**Decision:** BLOCKED_NOT_GREEN / IMPLEMENTATION_NOT_AUTHORIZED  
**Canonical baseline reviewed:** main `1a61ce5b561dc2d52c53ef5ab21225bc41d3d522`  
**This register does not authorize implementation or promote any canonical registry.**

## Purpose

Consolidate the contract-admission work required before AUTH-015 can be authorized. It does not invent IDs, routes, tables, Worker bindings, Queue names, field IDs or test evidence.

## Admission gaps

| Gate | Existing canonical disposition | Required contract decision/evidence before admission |
|---|---|---|
| API operations | Discovery candidates only; request/cancel policy operations MISSING | Resolve canonical operation IDs, request/cancel/restore distinctions, paths, schemas, responses, errors and OpenAPI bindings through change control |
| Restoration semantics | Draft path is ambiguous; distinct banned-account restore vs deleted-account self-reactivation | Separate operation semantics, actor, permissions, approvals, scope, eligibility and prohibited transitions |
| DTO | Missing canonical DTO IDs | Canonical request/response/error shapes, server-owned fields and validation |
| Entity/field | Proposed/incomplete lifecycle entities and field evidence | Canonical entities/field IDs, persistence authority and relationship model |
| State/version persistence | State-machine authority exists, but canonical implementation evidence incomplete | Verified persisted state/version, CAS and atomic audit/publication contract; reconcile adapter/state-machine semantics |
| Eligibility | Requirements include legal hold, retention and transaction/settlement constraints | Owner inputs, deny/hold outcomes, policy evaluation and evidence semantics |
| Idempotency | Required, implementation evidence missing | Durable receipt/key/fingerprint, replay behavior, duplicate/conflict semantics and expiry/retention |
| Reauthentication | Required by policy, not verified | Step-up/reauth requirements, threat model, accepted session state, route admission and evidence |
| Event/audit | Existing account-state event and AUTH-013 journal concept; feature consumers not fully bound | Event schema, correlation/causation, audit owner, consumer matrix, redaction and evidence |
| Worker ownership | W02 sole account authority; W10 job boundary; feature worker refs empty | Explicit per-domain effect owner, approved transport, retry/compensation, no cross-domain direct writes |
| Job/Queue | No feature-specific admission | Approved task contract, ownership, delivery, durable operation state, retry/DLQ/replay and completion verification |
| Retention/media | Contract requirements; execution evidence missing | Delete/anonymize/retain/archive/legal-hold matrix, media references, cache/physical-delete verification |
| Security | Scope requirements present; E2E refs empty | Negative tests, cross-account denial, stale replay, concurrency, direct-resurrection prevention and approvals |
| Test/Evidence | Empty feature test/evidence refs | Tests mapped to canonical registry and exact-SHA CI evidence; fail-closed validator consumes evidence |

## Contract reconciliation sequence (not implementation)

1. Read and reconcile the authoritative B01, Mapping-0, API inventory, OpenAPI discovery drafts, account state machine, permission catalog, entity/field contracts, persistence inventory, Worker Master and account lifecycle contract.
2. Produce a proposed Change Control decision package for review: operation taxonomy, API/DTO, entity/field, persistence, Worker/Queue ownership, eligibility, idempotency, event, retention, security and test/evidence gates.
3. Review the proposal for contradictions, unsupported IDs, duplicated authority, prohibited direct cross-D1 mutation and scope drift.
4. Obtain the required formal approval and update the canonical source-of-truth registries via the authorized process.
5. Run contract validators and mapping checks; record exact commit and results.
6. Only if the canonical authorization flag is changed and all admission gates pass, begin source implementation in a separate implementation branch.

## Guardrails

- Keep AUTH-015 `BLOCKED_NOT_GREEN` and `implementationAuthorized: false` until formally admitted.
- Keep B01 `NOT_GREEN`; do not fill `apiRefs`, `workerRefs`, `testRefs`, or `evidenceRefs` by inference.
- Discovery drafts are not production API contracts.
- Do not add permissions, fields, entities, migrations, Workers, Queues, bindings, routes, or source code as a workaround.
- Preserve AUTH-013 and existing state-transition authorities; avoid a second account-state or event authority.
- Do not merge or close unrelated PRs.

## Evidence and limitations

This register is a proposal/reconciliation aid based on the canonical files cited in the AUTH-015 real-evidence reconciliation. No validator, CI, test, runtime, database or production-state operation was executed. No implementation was authorized or performed by this document.
