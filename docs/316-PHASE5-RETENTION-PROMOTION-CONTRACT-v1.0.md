# LuckRead Phase 5 — Retention & Promotion Contract v1.0

**Status:** CONTRACTED / IMPLEMENTATION-IN-PROGRESS / PRODUCTION-ADMISSION-BLOCKED  
**Parent:** `docs/313-CREATOR-COMMERCIAL-ENTITLEMENT-PLATFORM-MASTER-EXECUTION-CONTRACT-v1.0.md`  
**Base:** `main@e9e035ae98d91b35c2d78c1b2ece5a4efc9bd01b`  
**Scope:** Phase 5 — Retention & Promotion  
**Owners:** W07 commercial/entitlement runtime; W01 public API; existing W06 audit; existing W10 event/notification delivery.

> This contract is subordinate to the master commercial-entitlement contract and the existing membership, commerce, order, payment, rights, ledger, authorization and event contracts. It does not create a second commerce, payment, membership, entitlement, notification or financial authority.

## 1. Goal

Deliver retention and promotion capabilities on top of the existing W07/W01/W06/W10 boundaries:

1. creator-configured free trials with explicit, immutable post-trial price and auto-conversion consent;
2. server-evaluated coupons and discounts with durable eligibility, reservation, redemption and refund semantics;
3. gift subscriptions with one-time purchase, secure claim, recipient binding and source-scoped entitlement fulfillment;
4. abuse controls, audit, notifications, reconciliation and cross-platform API consistency.

The user journey is: discover an eligible creator offer → review trial/discount/gift terms → explicitly accept the exact terms → complete the permitted action → receive accurate status and notifications → convert, redeem, expire, cancel or refund without duplicate charges or grants.

## 2. Baseline evidence and constraints

### 2.1 Existing capabilities to reuse

- W07 already has immutable creator plan versions, monthly/yearly plan pricing, configured trial periods, one lifetime trial per subscriber/creator, trial start audit, trial Grant creation, trial expiry and first paid renewal conversion.
- W07 already owns order resolution, order creation, immutable order snapshots, signed payment webhook processing and unified Grant persistence.
- The Grant source vocabulary already includes `FREE_TRIAL` and `GIFT_REDEMPTION`; this is vocabulary and storage support, not proof of a complete gift workflow.
- W01 remains the only public APP/H5/PC API boundary.
- W06 remains the audit/policy decision authority; W10 and existing notification capabilities remain the asynchronous delivery boundary.
- D1-01/Neon remains the W07 plan/offer/entitlement authority; D1-04/Neon remains the W07 order/payment/refund/finance authority; W68 remains ledger authority.

### 2.2 Known gaps that must not be hidden

- Existing trial start input currently identifies the plan but does not itself carry a complete immutable disclosure/consent snapshot for the first paid amount, currency, billing interval, first charge time and automatic-conversion terms. Phase 5 must close this gap before treating trial auto-conversion as admitted.
- Coupon fields such as order/line discount amounts exist in DTO/schema candidates, but no complete coupon eligibility, reservation, redemption, abuse or settlement runtime was found.
- `MON-012` gift membership remains `BLOCKED_NOT_GREEN`; no gift purchase/claim lifecycle or executable gift redemption evidence was found.
- Phase 2 and Phase 3 still have separately identified acceptance/remediation gaps. Phase 5 must not silently mark those phases complete or build on known identity/expiry defects.

### 2.3 Non-negotiable boundaries

- No new Worker, database, Queue, Service Binding, payment provider, Payload Core change or parallel entitlement engine.
- No client-authored price, discount amount, eligibility result, trial conversion state, payment state, recipient identity or Grant state.
- No direct APP/H5/PC database or internal Worker access; all public operations go through W01.
- No production payment, production refund, remote Neon DDL, deployment or market activation authorization is implied.
- Unsupported market, tax, seller, PSP, rights or product admission remains fail-closed. A coupon or gift cannot bypass PAY-002 or Phase 4 admission.
- Reuse current W07 code and schema lineage. Add only domain-owned records and the minimum adapters required by this contract.

## 3. Phase 5 delivery slices

The Phase 5 umbrella is delivered through three cohesive vertical slices. They share this contract but must each have independently reviewable code, tests and evidence. Do not create tiny PRs for isolated files.

### 5A — Trial disclosure and conversion consent

- Preserve the existing plan-version `trialPeriodDays`, one-trial-per-subscriber/creator rule, W06 audit, `FREE_TRIAL` Grant and W07 renewal state machine.
- V1 trial conversion is limited to fixed-price active public creator plans. Before trial terms are issued and again before a new trial is activated, W07 must verify the buyer market through the existing W07/W06 market-admission path and require `buyerMarketResolution.evidenceStatus=SERVER_RESOLVED`; a buyer declaration marked `DECLARED_UNVERIFIED` is insufficient and must fail closed. An already-`TRIALING` idempotent replay may return the existing subscription without creating another Grant. After market admission, return and persist a server-generated immutable consent snapshot bound to subscriber, creator, verified buyer market, plan ID/version, trial duration, trial end, first paid plan amount before tax, currency, billing interval, first charge date/time, renewal cadence, tax treatment/disclosure and cancellation method. Applicable taxes are calculated at charge time using the verified billing jurisdiction; do not label the pre-tax plan amount as a tax-inclusive total.
- The user must explicitly accept automatic conversion and the exact first paid terms. A generic checkbox, stale plan page, saved payment method or client-supplied price is not sufficient evidence by itself.
- The consent record must include a stable consent ID, accepted terms hash/version, server timestamp, authenticated actor, deterministic intended subscription ID, deterministic W06 audit event ID, request/correlation IDs and idempotency reference. It must be append-only and linked to the subscription and W06 audit receipt.
- No Order, PaymentIntent, immediate charge or paid Grant is created at trial start.
- At trial end, the existing renewal pipeline may attempt the first paid cycle only when the immutable consent remains valid and an active, usable payment mandate exists. Missing/revoked mandate or missing consent leaves the cycle `AWAITING_MANDATE`; expired trial access is denied. No silent retry may create consent.
- The first signed successful paid renewal converts the existing trial subscription by version CAS and records conversion exactly once. Failed/unknown payment does not extend trial access or mark conversion.
- Trial eligibility is checked server-side and remains one lifetime trial per subscriber/creator unless a future explicit policy contract changes it.

### 5B — Coupons and discounts

V1 is intentionally bounded:

- Eligible products: creator membership plan checkout and single-article checkout only where the corresponding product, market, rights, tax and seller admission is already valid. Other product types fail closed.
- Coupon types: fixed amount in one exact ISO currency, or percentage in integer basis points. No floating-point arithmetic.
- One coupon per order; no stacking, coupon-on-coupon, coupon-on-gift, coupon-on-trial-start, recurring renewal discount, referral reward or cash-equivalent credit in v1.
- Coupon definitions are immutable/versioned after publication. Changes create a new version. A coupon defines issuer/owner, eligible product/creator/plan or offer scope, eligible buyer constraints, currency, start/end time, maximum total redemptions, per-buyer limit, discount calculation, minimum eligible subtotal, and refund/partial-refund behavior.
- Creator-issued coupons are scoped to that creator's own offers. Platform-issued coupons require an explicit platform permission and W06 audit. A creator cannot issue a platform-wide coupon.
- Codes are high-entropy, normalized and looked up using a one-way digest; plaintext codes are returned only at creation and never logged. Enumeration-resistant errors must not reveal whether another creator's code exists.
- W07 resolves eligibility and computes discount from authoritative price and server-resolved buyer market. The client supplies only the code and item reference; it never supplies discount amount, currency override, tax amount, eligibility or remaining capacity.
- Discount is applied before tax. Tax is calculated on the discounted taxable amount by the already-admitted tax authority. The immutable D1-04 order-line/order snapshot records coupon ID/version, issuer, discount method/value, eligible subtotal, applied discount, currency, price version, market and tax decision references.
- V1 payable total must remain greater than zero. A 100% discount is rejected until a separately contracted zero-payment fulfillment path exists.
- Coupon capacity is reserved atomically before order creation and bound to the exact idempotency key/order attempt. The D1-01 reservation and D1-04 order are separate databases: implement an explicit recoverable saga (reserve → create immutable order → attach order reference → commit redemption). Unknown payment/order state retains the reservation; only finance-authoritative terminal unpaid/failed/cancelled states may release it. Do not infer payment state from timeout.
- Duplicate same-key requests return the same reservation/order result. Same key with changed semantic payload conflicts. Concurrent final-redemption attempts cannot oversubscribe.
- Refund/chargeback adjustments are linked to the exact order and coupon redemption. No refund may restore capacity or re-enable a coupon unless the explicit coupon policy says so; v1 defaults to no restoration after a paid redemption. Partial refunds use the snapshotted policy and never recompute from a later coupon version.

### 5C — Gift subscriptions

V1 is limited to a one-time gift of one fixed-price, active, public creator membership plan version with MONTHLY or YEARLY billing:

- No flexible-price plan, founding offer, lifetime plan, single-article offer, group seat, multi-quantity cart or gift-of-gift in v1.
- The sender buys one gift as a normal W07 order. The order snapshot records the exact plan/version, creator/seller, amount, currency, gift duration policy and non-renewing nature.
- A gift purchase does not create a subscription or entitlement for the sender. A successful signed payment creates one `ISSUED` gift record; no Grant is created until a recipient successfully claims it.
- The recipient is bound only at claim time from the authenticated W02 principal. The sender cannot set or later replace the beneficiary. Self-redemption is rejected.
- Claim uses a cryptographically random, high-entropy token. Only a one-way token digest is stored. The raw token is shown once to the sender and may be shared; it is never stored in logs, analytics or event payloads.
- A gift can be claimed once by one authenticated recipient. Claim is atomic, idempotent and version-checked. Duplicate claim by the same recipient returns the same result; claim by another recipient conflicts without disclosing recipient identity.
- The gift claim window is 30 days from confirmed payment in v1. The policy version and exact expiry are snapshotted. Unclaimed gifts expire and cannot be claimed after expiry.
- The gifted membership starts at successful claim time and lasts for exactly one corresponding billing interval using the existing W07 period calculation. It never auto-renews and never reuses the sender's payment mandate.
- Claim fulfillment creates exactly one W07 `GIFT_REDEMPTION` Grant with the gift record as source, the authenticated recipient as beneficiary, creator scope, exact plan version and finite expiry. It must use the unified Grant authority and source-level lifecycle rules.
- Refund before claim follows the existing order refund policy and atomically prevents later claim. A claimed gift cannot be self-service refunded by the sender in v1; a verified full refund/lost chargeback or policy revocation affects only the exact gift Grant. No unrelated subscription or Grant may be revoked.
- Sender-facing status is limited to gift state, delivery/claim status and timestamps; sender cannot read the recipient's private account, reading activity or payment data.
- Use the existing notification/event delivery boundary for gift-issued, gift-claimed, gift-expiring and gift-expired notifications. Delivery failure must not undo a valid purchase or claim.

## 4. Authority and storage ownership

| Fact | Authority | Required boundary |
|---|---|---|
| Plan price/version, trial policy, coupon definition/version, gift lifecycle | W07 / existing D1-01 Neon | Immutable/versioned commercial records; no finance facts |
| Order, payment, refund, coupon financial snapshot | W07 / existing D1-04 Neon | Immutable order/payment/refund facts and snapshot |
| Subscription and unified Grant lifecycle | W07 / existing D1-01 Neon | Existing subscription/Grant authority only |
| Identity and authenticated beneficiary | W02 | Derive from authenticated session; never from client body |
| Public API and DTO | W01 | W01 only |
| Audit/review | W06 | Existing authenticated service boundary |
| Event/notification delivery | W10 and existing notification owner | Existing Queue/bindings; at-least-once, deduplicated |
| Financial ledger facts | W68 | No direct balance writes from W01/W07 |

No cross-database foreign keys or distributed transactions. Cross-database workflows must use durable idempotent saga records and reconciliation. Keep the existing five-Neon-domain topology; do not create a database for promotions or gifts.

## 5. API and DTO requirements

Public API paths are proposals until reconciled with the existing 111/API/OpenAPI inventory; do not expose an unregistered path.

Required operations:

- Trial: retrieve trial terms/eligibility; start trial with explicit consent ID/hash and idempotency; read the subscriber's own trial/consent status.
- Coupon: creator create/revise/publish/suspend; buyer validate/apply at checkout; read own coupon result on order; creator read bounded aggregate redemption totals.
- Gift: create gift order; read sender-owned gift status; claim gift as authenticated recipient; read recipient-owned claimed gift; expire/reconcile through W07 internal operations.

Every mutation requires authentication, W08 authorization/scope, idempotency, expected version where mutable, request/correlation ID, stable error code, bounded request/response size, rate/quota and W06 audit where required. Public errors must not disclose code existence, gift recipient identity, coupon capacity internals or cross-creator resources.

## 6. Events

Use the existing canonical envelope and W10 delivery/retry/DLQ/replay. Candidate event names, to be registered in the canonical event inventory before implementation:

- `membership.trial.terms_presented`
- `membership.trial.consent_accepted`
- `membership.trial.started`
- `membership.trial.conversion_succeeded`
- `membership.trial.conversion_blocked`
- `commerce.coupon.published`
- `commerce.coupon.reserved`
- `commerce.coupon.redeemed`
- `commerce.coupon.released`
- `commerce.gift.issued`
- `commerce.gift.claimed`
- `commerce.gift.expired`
- `commerce.gift.refunded`

Events contain opaque IDs and state/version references, never raw coupon/gift codes, payment credentials, private recipient details or full billing addresses. Consumers must be idempotent and version-aware.

## 7. Permissions and abuse controls

- Subscriber may accept trial terms and read only their own trial/consent.
- Creator may manage coupons only for creator-owned plans/offers and read only privacy-safe aggregate results.
- Platform coupon management requires an explicit platform-scoped permission; creator scope cannot be widened by request parameters.
- Gift sender may create/read only their own gift order/status. Gift recipient may claim only using a valid token and their own authenticated session.
- No endpoint may reveal whether a token/code belongs to another account or creator.
- Rate-limit trial attempts, coupon validation, coupon reservation, gift-token claims and resend/notification operations by account, creator, IP/device signals where policy permits, endpoint and global budget.
- Prevent self-gifting, coupon brute force, multi-account redemption, same-user trial cycling, capacity races, code reuse and replay.
- Risk decisions remain owned by the existing Risk/Trust boundary; do not invent a second risk engine.

## 8. Refund, expiry and recovery

- Every coupon/gift mutation is tied to immutable source order and exact order line.
- Signed provider success/refund/chargeback facts are the only trusted payment outcomes.
- Unknown state never releases capacity or permits a second claim.
- Reconciliation must repair interrupted steps without duplicate orders, coupon use, gift issuance or Grants.
- Expiry jobs use existing W10 scheduling/Queue capabilities and bounded batches; no unbounded table scans.
- Event replay and cache rebuild must never resurrect expired, refunded, revoked or already-claimed state.
- All timestamps are UTC; plan-version and order snapshots are immutable.

## 9. Mandatory acceptance tests

### Trial
- explicit consent accepted for exact price/currency/interval/charge date;
- missing, stale, altered or mismatched consent fails closed;
- trial start creates no order/payment intent/charge;
- one trial per subscriber/creator under concurrent attempts;
- no mandate or revoked mandate leaves `AWAITING_MANDATE`, and expired trial grants no access;
- signed successful first renewal converts exactly once by CAS;
- failed, duplicate, delayed and reordered renewal events do not extend trial or duplicate charges/Grants.

### Coupon
- fixed and percentage calculation at minimum/maximum boundaries, integer-only arithmetic and overflow rejection;
- wrong creator, wrong plan/offer, wrong market/currency, before/after window and ineligible user fail closed;
- no stacking, no gift/trial/renewal application in v1;
- duplicate same-key replay, mismatched key payload, brute-force rate limits and concurrent final redemption;
- crash after reservation, order creation, payment success, coupon commit and refund; reconciliation converges deterministically;
- discount snapshot is immutable and tax calculation uses discounted taxable amount;
- refund/partial refund/chargeback follows the snapshotted policy and cannot mutate unrelated redemptions.

### Gift
- valid purchase issues one gift only after signed payment success;
- payment failure/unknown state never issues a gift;
- raw token is never persisted/logged; invalid/expired token returns enumeration-safe errors;
- one claim under concurrency; same-recipient replay is idempotent; different recipient conflicts;
- self-gifting, expired gift, refunded/unpaid order and duplicate claim fail closed;
- successful claim creates exactly one finite `GIFT_REDEMPTION` Grant for the authenticated recipient;
- one billing interval, no auto-renewal, no sender mandate reuse;
- refund/chargeback after claim affects only the exact gift Grant;
- notification outage does not roll back valid issuance/claim; replay does not duplicate delivery or Grant.

### Cross-cutting
- APP/H5/PC use the same W01 DTO and server result;
- IDOR/BOLA, creator-scope escalation, client price/discount/recipient tampering and private-data leakage tests pass;
- bounded SQL/Queue work, idempotency, audit, observability and reconciliation evidence exist;
- exact-head CI and PostgreSQL 18 isolated migration rehearsal pass where schema changes are required.

## 10. Dependencies and phase gates

- Phase 2: preserve immutable plan/price versions and founding-capacity semantics. Do not reopen unrelated plan work. Phase 2 acceptance status remains separately tracked.
- Phase 3: fix or explicitly close the subject/beneficiary mapping and source-specific expiry-policy findings before using the affected Grant paths. `FREE_TRIAL` and `GIFT_REDEMPTION` must have finite source-policy expiry.
- Phase 4: reuse merged single-article offer/order path only when its exact market/tax/seller/rights admission is valid. Phase 4 merge does not equal production admission.
- PAY-002, tax, seller and PSP gates remain independent blockers for real transactions.

A dependency marked BLOCKED or NOT VERIFIED cannot be promoted to PASS by a Phase 5 PR.

## 11. Migration, rollout and safety

- Follow Expand → Compatible Runtime → Backfill → Validate → Enforce → Cleanup.
- Migrations must be W07-owned, versioned, generated from canonical templates, manifest-registered, checksum-verified and rehearsed on isolated PostgreSQL 18.
- No remote DDL, production data migration, production payment/refund, deployment or market activation without separate explicit authorization.
- New code must fail closed when the relevant W06/W07/finance authority is unavailable.
- No new Worker, database, Queue, Service Binding, Payload Core modification or frontend direct database access.

## 12. Phase 5 exit gate

Phase 5 is complete only when all three slices (5A, 5B, 5C) have:

1. API/DTO/entity/persistence/permission/event contracts reconciled in the canonical inventories;
2. executable W07/W01 runtime and focused PostgreSQL integration tests;
3. positive, negative, security, replay, concurrency and recovery tests;
4. immutable trial/discount/gift/order/Grant snapshots with exact source references;
5. exact-head CI green and review threads resolved;
6. current Evidence Registry entries with exact SHA, environment, command, timestamp and result;
7. no production admission claim while PAY-002 or provider/legal/tax gates remain blocked.

**Phase 5 remains IMPLEMENTATION-IN-PROGRESS until all three slices are verified. PR merge alone is not phase completion.**
