# MON-012 W07 payment lifecycle reuse map

**Date:** 2026-12-06  
**Status:** SOURCE-VERIFIED_MAPPING_ONLY  
**Implementation authorization:** FALSE  
**Scope:** Existing W07 signed payment/refund/dispute pipeline and the Phase 5C gift lifecycle boundary.

## 1. Verified existing payment path

Source: `workers/W07-subscription-commerce/src/payment-webhook-http-runtime.ts`.

1. The internal Hyperswitch webhook runtime dispatches the bounded raw webhook through the existing native PostgreSQL refund, mandate, dispute and payment receipt handlers.
2. The selected native handler verifies the provider signature and commits its durable finance receipt before payment-only post-commit work begins.
3. For a verified `payment_succeeded` event with `subscriptionSync.outcome === NO_RENEWAL_CYCLE`, W07 commits the existing founding reservation when applicable and calls `fulfillPaidMembershipOrder`.
4. The webhook response already distinguishes fully applied work from reconciliation work (200 vs 202). This is a reusable retry/reconciliation convention, not proof that gift-specific work exists.

## 2. Paid fulfillment does not currently implement gift issue

Source: `workers/W07-subscription-commerce/src/paid-membership-order-fulfillment.ts`.

The current `fulfillPaidMembershipOrder` reads the authoritative D1-04 finance Payment, Order and OrderLine, validates order totals and then dispatches only:
- `SINGLE_ARTICLE` (single-line only) to the content Grant fulfillment path;
- `MEMBERSHIP_PLAN` (single-line only) to the subscription / plan-upgrade fulfillment path.

Any other line type returns `NOT_APPLICABLE`. It does not create `membership_gifts`, set a gift to `ISSUED`, create a claim token, or write a gift-specific lifecycle event. The generic `GIFT_REDEMPTION` Grant source type is therefore not enough to make a paid gift issue work.

**Required future integration:** Add a separately tested gift-line dispatch path only after the canonical Order item type / immutable gift purchase snapshot / OpenAPI and W07 contract are admitted. It must verify the signed finance receipt and exact D1-04 order-line identity, amount, currency, quantity and snapshot; then idempotently issue the pre-created gift in D1-01. It must not mint an entitlement Grant to the sender.

## 3. Refund and chargeback behavior is also not gift-aware

Source: `workers/W07-subscription-commerce/src/refund-source-grant-reconciliation.ts` and the webhook runtime.

The existing succeeded-refund reconciler:
- treats D1-04 finance as the refund fact authority;
- requires exactly one order line and an exact full-line amount match;
- handles `SINGLE_ARTICLE` source grants or `MEMBERSHIP_PLAN` subscriptions;
- selects subscription Grants using source type `SUBSCRIPTION` and beneficiary = finance customer;
- does not locate or revoke a `GIFT_REDEMPTION` Grant or update a gift aggregate.

The lost-dispute reconciler likewise validates a full-order payment and existing supported source families; it is not a gift-specific revoke path. Do not broaden its current source matching in a way that could accidentally revoke the purchaser's unrelated subscription Grant.

**Required future integration:** Add an explicit gift source resolver keyed by authoritative finance order/refund/payment evidence and the immutable gift-to-order reference. Before claim, refund must block future claim and move the gift through the admitted refund transition. After claim, revoke only the exact Grant whose source type is `GIFT_REDEMPTION`, source ID is the gift identity, beneficiary is the recorded recipient, owner/plan snapshot matches, and current Grant version is CAS-checked. Persist retry/reconciliation state; never report the gift refund complete until the exact Grant revocation is durable. Partial refunds remain blocked until a product/finance owner defines a policy.

## 4. Transaction and saga boundary

- D1-04 remains authoritative for Order, Payment, Refund and dispute facts.
- D1-01 remains authoritative for gift lifecycle, claim CAS, append-only gift events and the Grant fulfillment outbox.
- No cross-database transaction or foreign key is introduced.
- A payment webhook receipt is not an atomic commit with the D1-01 gift issue. Gift issue therefore needs an idempotent, recoverable saga keyed by stable finance/order-line identity.
- Claim winner and the Grant outbox row must commit in one D1-01 transaction. Grant creation uses the existing W07 `createEntitlementGrant` authority and stable `GIFT_REDEMPTION` source identity.
- Webhook retry alone is not sufficient evidence of bounded recovery. The gift issue/revoke pending work needs an existing W07 scheduled/reconciliation execution path or another already-admitted mechanism; do not add a queue or Worker.

## 5. Admission and implementation sequence

1. Canonically admit the finance order item type and immutable gift order-line snapshot.
2. Admit the W07 gift issue adapter and explicit post-commit saga / retry state.
3. Admit the gift-specific refund and lost-dispute resolver with exact source/beneficiary matching.
4. Prove payment receipt replay, delayed webhook, duplicate webhook, refund-before-claim, refund-after-claim, claim-vs-refund and crash-after-finance-receipt recovery using disposable PostgreSQL 18 schemas and independent connections.
5. Only then wire the implementation into the existing webhook runtime.

This mapping is not a runtime patch, does not authorize DDL/deployment or production payment operations, and does not change the MON-012 admission decision.
