# W07 Renewal Jurisdiction Admission — Reuse and Evidence Record

Status: implementation evidence for Phase 2; this record does not authorize production renewal activation or remote schema changes.

## Reused LuckRead contracts and implementations

| Reused source | Reused contract or behavior | Why the renewal implementation references it |
|---|---|---|
| `workers/W07-subscription-commerce/src/paid-membership-order-fulfillment.ts` | The immutable subscription lineage reference is `commerce-order:{orderId}:line:{lineId}`; paid membership fulfillment reads the original `orders` / `order_lines.item_snapshot_json`. | Renewal admission resolves the original purchase evidence from the existing reference instead of duplicating buyer-market columns on `membership_subscriptions`. |
| `workers/W07-subscription-commerce/src/order-http-runtime.ts` | Checkout writes `luckreadMarketAdmission` into each immutable order-line item snapshot, including `buyerMarketDeclaration`. | Renewal reuses the persisted snapshot shape and keeps buyer declaration evidence distinct from the creator's seller market. |
| `workers/W07-subscription-commerce/src/merchant-market-admission-postgres.ts` | Current creator/merchant association, active seller qualification, effective windows, and W06 review-verification payload semantics. | Renewal reuses the same seller-of-record evidence and W06 review verifier contract. It intentionally does not reuse this resolver's `INITIAL` policy join for a renewal transaction. |
| `workers/W07-subscription-commerce/src/index.ts` | Existing W06 internal endpoints for merchant-market review, jurisdiction-policy review, and provider-capability decision verification. | Renewal uses the existing W06 authority endpoints; no new Worker or governance authority is introduced. |
| `workers/W07-subscription-commerce/src/neon-postgres-migrations-d1-04/0009_w07_d1_04_jurisdiction_policy_admission_receipts.sql` | Append-only policy admission receipt tuple and exact tax/PSP source-reference binding; transaction types include `RENEWAL`. | Renewal verifies the exact existing `SUBSCRIPTION/RENEWAL` policy receipt and provider decision references. No new schema table is introduced. |
| `workers/W07-subscription-commerce/src/renewal-cycle-postgres.ts` | Existing durable renewal-cycle state, immutable offer snapshot, CAS transitions, and idempotent order/payment references. | The renewal admission tuple is embedded in the existing cycle offer snapshot and checked before order, payment-attempt, and provider-submission side effects. |

## New implementation boundary

- New code: `renewal-jurisdiction-admission-postgres.ts` and its tests.
- New behavior: original buyer-market evidence lookup; current seller-market revalidation; independent `SUBSCRIPTION/RENEWAL` policy and receipt verification; exact W06 tax/PSP capability revalidation; fail-closed behavior.
- No third-party source code was copied into this change. The implementation composes existing LuckRead-owned schemas, source modules, and W06 internal contracts.
- No new Worker, database domain, D1 runtime dependency, Queue, Service Binding, or frontend database path.

## Safety and validation boundary

- Missing or malformed original order lineage, inactive seller qualification, stale/revoked W06 decisions, missing receipt, unsupported tax/PSP capability, or policy tuple mismatch blocks the renewal.
- The cycle admission evidence is persisted with the durable cycle and renewal order-line snapshot.
- Revalidation occurs before pricing, order creation, payment-attempt creation, and provider submission.
- The dedicated PostgreSQL 18 rehearsal runs the resolver's real SQL against an isolated disposable schema with paid-order, seller-qualification, policy-receipt, and provider-capability fixtures; it does not apply remote Neon DDL or claim production schema deployment.
- Required W07 runtime CI also runs the existing W01 → W07 → W06 commerce order security E2E matrix.
- Real renewal execution remains disabled unless separately admitted through the existing runtime gate.
