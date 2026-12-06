# Phase 5B — H5/PC Coupon Experience Contract v1.0

**Date:** 2026-12-06  
**Parent:** `docs/316-PHASE5-RETENTION-PROMOTION-CONTRACT-v1.0.md`  
**Implementation baseline:** merged Phase 5B server vertical slice (PR #2475)  
**Status:** UI IMPLEMENTATION REQUIRED / PRODUCTION CHECKOUT BLOCKED

## 1. Verified current frontend boundary

The merged server work provides W01 creator coupon management endpoints under `/api/v1/commerce/coupons` and buyer order creation accepts and forwards `couponCode` to W07. The W01 Next.js frontend currently has:

- `src/app/(frontend)/creator-center/CreatorMembershipPlans.tsx`: membership-plan management UI, but no coupon management UI.
- `src/app/(frontend)/checkout/CheckoutClient.tsx`: payment-intent/payment-element UI for an already-created order; it is not an order composer and must not be treated as coupon application UI.
- `src/app/api/v1/commerce/coupons/route.ts` and `coupons/[couponId]/route.ts`: creator coupon API adapters.
- `src/app/api/v1/commerce/orders/route.ts`: buyer order adapter accepting optional `couponCode`, with W08 authorization and W06 audit.

No coupon UI should call W07 directly or bypass the W01 public API.

## 2. Required creator H5/PC experience

Add a coupon management surface within the existing creator center (reuse its session, locale, navigation, API client, loading/error and accessibility conventions).

Required operations:
- List only the authenticated creator's own coupons, with bounded pagination and server-authoritative status/version.
- Create a coupon with supported product scope, plan/article reference, currency, fixed-minor or basis-point discount, minimum subtotal, redemption capacity, per-buyer limit, validity window and immutable refund policy.
- Display the one-time plaintext code only in the successful creation response; provide an explicit copy action and warning that it cannot be retrieved later.
- Revise by creating a new immutable version; never mutate a published historical version.
- Publish, suspend and revoke with idempotency keys and optimistic concurrency/ETag handling.
- Show status, version, usage/capacity only when returned by the authorized server DTO. Never infer remaining capacity locally.
- Handle expired session, stale ETag, authorization denial, audit unavailable, rate limiting and W07 unavailable states without optimistic success.

## 3. Required buyer H5/PC experience

The current payment page receives an existing order ID; it must not silently create or mutate an order. The buyer experience must be added at the actual membership/article purchase entry point, before order creation.

- Provide an optional coupon-code input with strict client-side format/length guard matching the server contract; server validation remains authoritative.
- Submit the code only as part of the existing order-creation request with the same account-scoped idempotency key as the order attempt.
- Do not create a separate client-side price calculator or claim a discount before the server returns a verified order/pricing snapshot.
- Display the server-returned subtotal, discount, tax, total, currency and coupon identity/version only when the response contract contains and validates those fields.
- On invalid/ineligible/exhausted/expired coupon, show an enumeration-resistant generic message; do not reveal whether a foreign creator's coupon exists.
- On retry, reuse the same idempotency key and exact payload. A changed coupon code requires a new order attempt/key; never replay a different payload under the old key.
- Do not put coupon codes in URLs, analytics, logs, telemetry, browser storage, error details or support breadcrumbs.

## 4. Cross-client contract

APP, H5 and PC must share the same canonical order/coupon DTO semantics:
- exact ISO currency and integer minor-unit amounts;
- one coupon per order, no stacking;
- server-owned eligibility, price, market, discount and tax decisions;
- account/creator scope isolation;
- immutable coupon version and order pricing evidence;
- idempotent create/replay semantics;
- no client-side entitlement grant or payment-success inference.

H5 and PC may share one responsive Next.js component; do not fork business rules by viewport. APP remains on the existing subscriptions API client and must continue passing the same optional `couponCode` field.

## 5. Mandatory release and tax safety

Production coupon checkout remains disabled until an admitted production tax authority computes tax on the post-discount taxable basis and returns immutable evidence. Demo/sandbox tax capability is not production tax admission.

The UI must:
- render an explicit unavailable/disabled state whenever the server says production coupon checkout is not admitted;
- never switch demo pricing into production;
- never infer production readiness from a published coupon;
- never invoke payment-intent creation for an order that is not server-authoritatively eligible for payment.

No production DDL, real payment/refund, deployment or market activation is authorized by this contract.

## 6. Required tests and evidence

- Creator list/create/revise/publish/suspend/revoke UI tests, including owner isolation and one-time code display.
- Buyer coupon input validation, submit, server rejection, changed-payload/idempotency and replay tests.
- Exact subtotal/discount/tax/total rendering from server DTO; reject malformed or inconsistent money fields.
- No coupon code in URL, storage, logs, analytics, error messages or rendered diagnostics.
- Keyboard and screen-reader accessibility, responsive mobile/desktop layout, localization.
- Cross-client APP/H5/PC DTO contract tests against the canonical OpenAPI schema.
- E2E coverage for creator creates/publishes coupon, buyer applies it, order snapshot is displayed, and production checkout remains blocked without tax admission.
- Exact-head CI and isolated tests; no production writes.

## 7. Exit criteria

Phase 5B is not complete until creator H5/PC management, buyer H5/PC application at the real purchase entry point, APP/H5/PC DTO parity, adversarial/E2E tests, and exact-head CI are green. The merged server PR alone is not the phase exit.
