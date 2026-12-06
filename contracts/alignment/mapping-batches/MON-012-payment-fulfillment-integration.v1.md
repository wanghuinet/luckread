# MON-012 Payment / Fulfillment Integration Evidence v1

**Status:** SOURCE-MAPPED / IMPLEMENTATION-BLOCKED  
**Feature:** MON-012 gift membership  
**Scope:** Existing W07 payment, refund, Grant and audit integration only. This is not runtime authorization.

## 1. Verified payment-success execution path

The current W07 webhook path is:

1. `workers/W07-subscription-commerce/src/payment-webhook-http-runtime.ts` accepts the internal Hyperswitch webhook and invokes the native Neon D1-04 payment/refund receipt adapters.
2. `workers/W07-subscription-commerce/src/payment-webhook-payment-postgres.ts` verifies the signed provider event and persists the authoritative Payment/Order transition and provider receipt in the finance database transaction.
3. After the durable payment receipt, the runtime issues a billing receipt, synchronizes renewal outcome and expires/reconciles matching pending upgrade state.
4. For a signed initial successful payment with `subscriptionSync.outcome === 'NO_RENEWAL_CYCLE'`, the runtime commits any verified founding reservation and calls `fulfillPaidMembershipOrder`.
5. `workers/W07-subscription-commerce/src/paid-membership-order-fulfillment.ts` reloads the finance-owned paid order and immutable order lines, validates total/snapshot, then currently handles only `SINGLE_ARTICLE` and `MEMBERSHIP_PLAN`. Membership plan purchase creates a Subscription and then a source-scoped `SUBSCRIPTION` Grant.

**MON-012 consequence:** adding a gift purchase cannot assume the existing paid-membership fulfiller already supports gifts. It currently does not. Gift fulfillment needs an explicit, narrowly scoped branch that recognizes the admitted gift order-line type/snapshot and issues the same gift record from the verified D1-04 order/payment facts. It must not create a sender Subscription or a sender `SUBSCRIPTION` Grant.

## 2. Order item taxonomy gate

Before implementation, the commerce order item resolver and canonical order-line schema must decide the gift representation. Candidate direction is a distinct immutable item type such as `MEMBERSHIP_GIFT` with a versioned snapshot containing only the fixed plan/version, creator, interval, currency/amount and non-renewing gift policy. This is a candidate, not a registered enum value.

The implementation must inspect and align all of:

- `workers/W07-subscription-commerce/src/order-item-resolution.ts` and its canonical item-type/schema constraints;
- D1-04 order/order-line persistence schema and validators;
- the W01 commerce order DTO and item allowlist;
- payment fulfillment's one-line-only policy;
- refund/dispute source mapping.

Do not encode a gift as an ordinary `MEMBERSHIP_PLAN` without an explicit immutable product discriminator: the current fulfiller interprets that item as a subscriber subscription, which would violate the gift contract.

## 3. Refund and chargeback integration

The existing refund and dispute path is a cross-database saga:

- D1-04 signed provider webhook establishes the refund/chargeback fact.
- `workers/W07-subscription-commerce/src/refund-source-grant-reconciliation.ts` reloads the authoritative finance refund/order/order-line and currently recognizes `SINGLE_ARTICLE` or `MEMBERSHIP_PLAN` source shapes.
- For `MEMBERSHIP_PLAN`, the current reconciler resolves the matching Subscription through `entitlement_snapshot_ref` and transitions only its source-scoped `SUBSCRIPTION` Grants.

**MON-012 consequence:** gift refund reconciliation needs a separate branch based on the immutable gift order-line type and exact gift identity. Before claim it must prevent a claim winner. After claim it must locate only the exact `GIFT_REDEMPTION` Grant whose source ID is the gift ID, verify beneficiary/creator/plan/scope, and transition that exact Grant. It must not reuse the subscription lookup or revoke all grants for the buyer/creator. The gift becomes `REVOKED` only after the exact Grant transition is durably confirmed. A mismatch remains `RECONCILIATION_REQUIRED`.

## 4. Existing recovery pattern to reuse

The payment webhook already retries fulfillment after duplicate signed provider events, and `receiptResponse` returns 202 when downstream fulfillment reports reconciliation work. Refund/dispute Grant reconciliation is independently idempotent and source-scoped. MON-012 should reuse this trusted execution/retry opportunity and bounded recovery conventions rather than add a queue, Worker, scheduler or cross-database transaction.

The gift claim-to-Grant step remains a distinct D1-01 transaction boundary: claim CAS and one Grant outbox record commit together; a W07 retry creates or reconciles the exact `GIFT_REDEMPTION` Grant via the existing `createEntitlementGrant` function. D1-04 finance remains the payment/refund authority. No distributed transaction is introduced.

## 5. Audit integration gate

The existing W07 webhook code has a specific W07→W06 audit endpoint for coupon operations, and W01 has a public order flow that checks a durable W06 audit receipt. These are evidence of existing patterns, not proof that a generic gift audit action route exists. The inspected W06 route currently includes narrowly typed audit handlers; MON-012 must obtain a dedicated admitted W06 action/target binding (or reuse a truly generic admitted route if owner evidence proves one) and preserve W09 canonical AuditEvent schema ownership. Do not send gift audit payloads to the coupon-specific endpoint or assume the W06 facade accepts arbitrary action names.

## 6. Required implementation slices after admission

1. Register the gift order item type/snapshot through canonical commerce schema and W01 DTO policy.
2. Add W07 purchase-intent creation with one-time token response and idempotent replay redaction.
3. Extend the verified-payment fulfilment dispatcher to issue the gift only from the durable signed D1-04 payment/order/line facts.
4. Add exact gift refund/chargeback reconciliation without invoking Subscription Grant logic.
5. Add gift lifecycle/audit event binding and W06 durable receipt route under W09 schema authority.
6. Add real PostgreSQL 18 integration/rehearsal covering the entire finance→gift issue→claim→Grant→refund/revoke path, including crash windows and concurrent retries.

**STOP:** Do not implement by reusing `MEMBERSHIP_PLAN` fulfillment or subscription refund reconciliation. Do not add a second finance authority, new Worker, Queue, database, or cross-database transaction.


## 7. Exact order resolver evidence

The current `workers/W07-subscription-commerce/src/order-item-resolution.ts` defines `ResolvedCommerceOrderItem.itemType` as only `MEMBERSHIP_PLAN | SINGLE_ARTICLE`. It resolves a plan reference through the current active/public plan query and snapshots plan identity/version, creator, billing interval, price mode, amount, currency and benefits. It deliberately rejects multi-line carts. There is no gift item type, gift product discriminator or gift-specific order request shape today. The candidate `MEMBERSHIP_GIFT` therefore requires coordinated W01 request allowlisting, W07 resolver branch, D1-04 OrderLine item-type constraints and downstream payment/refund dispatch; adding only a new W07 fulfiller branch is insufficient.

The existing order resolver is read-only against D1-01 membership data and the D1-04 finance pool is not used for catalog reads. Preserve this boundary: resolve the plan and gift eligibility in D1-01, then persist only the immutable item snapshot and order/payment facts in D1-04. Do not create a second catalog or copy the entire membership plan table into finance.
