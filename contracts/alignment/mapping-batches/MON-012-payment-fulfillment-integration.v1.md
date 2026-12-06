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

**MON-012 consequence:** adding a gift purchase cannot assume the existing paid-membership fulfiller already supports gifts. It currently does not. The safest low-migration candidate is to retain the existing `MEMBERSHIP_PLAN` order-line type (the purchased product is still a creator membership plan) and add an explicit immutable snapshot discriminator such as `purchaseKind: GIFT_MEMBERSHIP` plus a versioned non-renewing gift policy. W07's fulfiller must branch on this discriminator before the ordinary subscription path, issue/reconcile the gift record from verified D1-04 facts, and never create a sender Subscription or sender `SUBSCRIPTION` Grant. This is preferable to adding a new order-line enum unless the commerce owner determines that itemType must represent fulfillment mode rather than catalog product family.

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


## 7. Exact webhook recovery and dispatch evidence

The current webhook runtime commits the provider receipt before post-commit work. For an initial successful payment it enters the existing paid-order fulfiller only when the subscription synchronizer reports `NO_RENEWAL_CYCLE`; the fulfiller then reloads the finance-owned order and immutable order lines. This is the reusable hook for a gift-specific order-line dispatcher, but the current dispatcher recognizes only `SINGLE_ARTICLE` and `MEMBERSHIP_PLAN`; other item types return `NOT_APPLICABLE`.

The existing webhook response returns 202 when post-commit fulfillment/reconciliation still needs work. This convention can be reused, but it is not by itself a durable gift recovery mechanism. The implementation must persist gift issue/revoke pending state and prove a bounded existing W07 recovery path for delayed webhook, duplicate webhook and crash-after-finance-receipt windows.

## 8. Exact refund/chargeback source matching boundary

The current refund reconciler requires one exact finance order line and full-line amount equality. It supports content purchase and membership subscription source shapes; membership refunds resolve `membership_subscriptions` by the immutable order-line snapshot reference and then select Grants with source type `SUBSCRIPTION`. The lost-dispute path similarly validates a full-order payment and supported source family.

A gift branch must be explicit and separate. It must resolve the immutable gift-to-order-line reference, require the authoritative finance refund/chargeback facts, and then match only the exact `GIFT_REDEMPTION` Grant by gift source ID, recorded recipient, owner/plan snapshot and current version. It must never query/revoke a purchaser's subscription Grant as a proxy. Before claim, the finance terminal fact blocks claim; after claim, gift state reaches `REVOKED` only after the exact Grant transition is durable. Partial refunds remain blocked pending an owner-approved policy.

## 9. Transactional recovery requirements

- Finance receipt/order/payment/refund remain D1-04 authority; gift lifecycle remains D1-01 authority.
- There is no distributed transaction. Gift issue after finance receipt is an idempotent saga keyed by stable order-line identity.
- Claim CAS and exactly one Grant outbox record commit in the same D1-01 transaction.
- Grant fulfillment uses the existing W07 `createEntitlementGrant` function with a stable `GIFT_REDEMPTION` source identity.
- Issue/revoke retries must be recoverable through an already-existing W07 execution/reconciliation mechanism; do not add a Worker, Queue or scheduler.
- PostgreSQL 18 verification must cover delayed/duplicate webhook, payment issue crash, refund-before-claim, refund-after-claim, claim/refund race and exact Grant revoke recovery.

This is source mapping only. No runtime code, DDL or production payment operation is authorized.


## 8. Order-line representation decision refinement

A follow-up review of the D1-04 order-line schema found that `DIGITAL_GOOD` is already an admitted enum value, but the current W07 resolver does not resolve it and the current paid-order fulfiller returns `NOT_APPLICABLE` for it. Adding `MEMBERSHIP_GIFT` would require changing the OrderLine entity contract, persistence contract, cumulative finance schema, generated migration, source migration lineage and local PostgreSQL 18 rehearsal. That is a larger change than needed if itemType is intended to describe the catalog product family.

The current preferred candidate is therefore:

- keep `item_type = MEMBERSHIP_PLAN` and `item_ref = canonical planId`;
- add a strict immutable snapshot discriminator `purchaseKind = GIFT_MEMBERSHIP` and gift policy version;
- validate the exact fixed-price active public plan/version and MONTHLY/YEARLY interval as today, while the gift purchase endpoint—not the generic subscription purchase endpoint—selects the gift semantic;
- in `fulfillPaidMembershipOrder`, detect the discriminator before subscription-upgrade/ordinary subscription handling and issue the gift record only;
- in refund/dispute reconciliation, detect the same immutable discriminator before Subscription lineage lookup and transition only the exact gift state/Grant.

This avoids an unnecessary D1-04 enum/schema migration while still separating fulfillment semantics explicitly. It remains a candidate requiring W07 and commerce contract owner approval. If the owner chooses a distinct itemType instead, the full schema/migration/rehearsal changes must be included; no implicit `DIGITAL_GOOD` support is assumed.


## 9. Purchase-intent cross-database saga and one-time token safety

D1-04 owns the finance Order/OrderLine while D1-01 owns the GiftMembership lifecycle. They cannot be committed in one transaction. The proposed sequence is:

1. W01 authenticates the sender and sends the gift purchase command plus one public Idempotency-Key to W07; client-supplied sender, price, currency, creator, beneficiary, order ID or Gift state are forbidden.
2. W07 derives the sender from the verified W02 principal, resolves the canonical plan/version and computes a canonical request fingerprint.
3. W07 creates or replays exactly one D1-04 Order/OrderLine using a deterministic internal child idempotency identity derived from the public gift idempotency identity. The finance line carries `item_type = MEMBERSHIP_PLAN` and immutable `purchaseKind = GIFT_MEMBERSHIP` / gift-policy version in its snapshot.
4. W07 then creates or replays the D1-01 gift record bound to that exact finance order. A unique order reference plus sender/idempotency fingerprint prevents duplicate gift records. The D1-01 write persists only the claim-token digest/version/key ID, never the raw token.
5. W07 returns the order and raw claim token only after both the D1-04 order and D1-01 gift intent are durably confirmed. Payment initiation must not be exposed before the gift record exists.
6. If the worker crashes after D1-04 order creation but before D1-01 gift creation, retrying the same public idempotency key replays the same finance order and resumes gift creation; it must not create a second order. If the worker crashes after gift creation but before the HTTP response, a replay returns safe status/order metadata only and does not reveal the raw token again; sender uses the separately audited token-rotation operation to obtain a new one-time token.

The child idempotency key must be deterministic, collision-resistant, bounded and scoped to the existing D1-04 order-create operation. The public key and canonical fingerprint remain sender-bound. Any same-key/different-request replay is a conflict. Do not introduce a distributed transaction or a new queue to coordinate D1-01 and D1-04.

This sequence makes the cross-domain failure windows explicit while preserving the one-time secret disclosure rule. It requires tests for both crash windows and uncertain commit outcomes against real PostgreSQL 18.
