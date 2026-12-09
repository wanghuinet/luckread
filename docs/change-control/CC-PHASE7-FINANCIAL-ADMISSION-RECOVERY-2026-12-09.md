# CC-PHASE7-FINANCIAL-ADMISSION-RECOVERY-2026-12-09

**Status: APPROVED FOR CONTROLLED REMEDIATION / FEATURE ADMISSION STILL FAIL-CLOSED**  
**Repository:** wanghuinet/luckread  
**Baseline:** main @ 0806c1590aa581eb052540b8459926235864c83a  
**Approval:** User explicitly approved解除 Phase 7 准入阻塞 in the conversation dated 2026-12-09.

## Decision

Authorize a controlled Phase 7 remediation and implementation workstream to close the existing canonical evidence gaps for PAY-001..PAY-013. This decision supersedes the earlier instruction in `contracts/alignment/mapping-batches/MON-001-011-PAY-001-013-real-evidence-reconciliation.v1.md` that implementation must not begin yet, but it does **not** waive any canonical admission, security, runtime, migration, review, or Evidence Registry gate.

The authorization permits work needed to produce real source, schema candidates, tests, and exact-commit evidence. It does not promote any feature to GREEN or VERIFIED by itself.

## Authority and architecture constraints

- W07 remains the commerce/payment/order/refund business authority in the existing logical D1-04 / Neon finance domain.
- W68 remains the immutable ledger, balance projection, settlement, payout, and reconciliation financial authority boundary, implemented within the existing approved Worker/database topology; it is not a new Worker.
- W01 remains the only public application API boundary. W08 authorization and W06 audit boundaries remain mandatory. W10 uses only existing async infrastructure. W11 remains derived analytics only.
- Preserve the fixed Worker, five-Neon-database, Queue, and Service Binding topology. No new Worker, database, Queue, Service Binding, D1 runtime path, or Payload Core modification.
- Reuse existing W07 payment, order, refund, webhook, audit, and provider integrations where they meet the current contracts. Do not introduce a parallel payment gateway abstraction or duplicate source of truth.
- The current master commercial contract's confirmed creator-as-seller decision is authoritative. Older conflicting hybrid seller wording in the PAY-002 proposal must not be used to change that decision; jurisdiction/seller/tax/PSP admission remains fail-closed where evidence is absent.

## Required implementation and evidence sequence

For each canonical PAY feature, close the existing chain without inventing identifiers:

`Feature -> Capability -> API -> DTO -> Entity -> Field/Persistence -> W01/W07 boundary -> Worker/runtime -> Security -> Lifecycle -> Executable tests -> Evidence Registry`

1. Reconcile existing canonical API, DTO, entity, field, persistence, state-machine, and source identifiers against current `main`.
2. Reuse and extend existing implementation before adding modules or tables. Record why any minimum custom code is necessary.
3. Implement the missing lifecycle and persistence behavior in the owning existing Worker/domain, with unit, integration, authorization, replay/idempotency, concurrency, and failure-recovery tests as applicable.
4. Use local/test PostgreSQL rehearsals and exact-head CI for schema/runtime evidence. Any remote schema apply requires its own existing protected gate and explicit authorization.
5. Register only real, current, reproducible evidence tied to the exact commit and rerun the existing fail-closed validators. Do not edit validators to weaken acceptance or manufacture evidence references.
6. Keep unsupported jurisdiction, tax, seller qualification, PSP, refund, chargeback, payout, and production operations closed until their independent evidence and approvals exist.

## Explicit exclusions

This approval does not authorize:
- production DDL, remote schema apply, production data mutation or cutover;
- live charges, captures, automatic renewals, refunds, chargebacks, payouts, withdrawals, or settlement execution;
- production tax collection/calculation/filing, seller/KYB qualification, or enabling any market;
- weakening validators, changing canonical status to GREEN/VERIFIED without passing evidence, or inventing feature/API/DTO/entity/field IDs;
- merging any PR. Merge remains subject to exact-head CI, review, and separate user authorization.

## Current admission baseline

At the time of approval:
- main SHA: `0806c1590aa581eb052540b8459926235864c83a`;
- no open pull requests;
- nine push workflows on that SHA completed successfully;
- PAY-001..PAY-013 remain `BLUEPRINT_ONLY` and the R capability inventory remains `NOT_GREEN`;
- ENT-ORDER, ENT-ORDER-LINE, and ENT-PAYMENT remain `PROPOSED` / implementation evidence `BLOCKED`;
- feature persistence registry and Mapping 0 evidence registry remain `NOT_GREEN`.

These are baseline observations, not acceptance evidence for Phase 7 implementation.

## Completion rule

A feature is not admitted merely because code or a contract exists. Its canonical records may be promoted only when the relevant exact-commit implementation, physical persistence/schema, runtime, security, lifecycle, executable test, and Evidence Registry requirements pass. Phase 7 remains open until all in-scope PAY-001..PAY-013 requirements are reconciled and accepted. Production activation remains a separate decision.
