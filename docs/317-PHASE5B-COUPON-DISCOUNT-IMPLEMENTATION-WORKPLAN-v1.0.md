# Phase 5B — Coupon & Discount Implementation Workplan v1.0

**Status:** SERVER-VERTICAL-SLICE-IMPLEMENTED / REVIEW-READY / PRODUCTION-ADMISSION-BLOCKED  
**Parent contract:** `docs/316-PHASE5-RETENTION-PROMOTION-CONTRACT-v1.0.md`  
**Implementation branch:** `feat/phase5b-coupon-discounts`  
**Owners:** W07 commercial authority; W01 public API; existing W06 audit; existing W10 event delivery.

## 1. Repository baseline (verified against main)

The existing order pipeline is a useful foundation, but it is not a coupon implementation:

- `order-request-validation.ts` accepts only `items`; a coupon code is not an admitted request field.
- `order-item-resolution.ts` resolves current membership-plan and single-article prices from W07 D1-01. It has no coupon lookup or eligibility decision.
- `order-persistence.ts` accepts authoritative line discount/tax values and calculates order totals. It does not identify a coupon, enforce coupon limits, or persist coupon redemption identity.
- D1-04 order schema already has generic `discount_minor` and `line_discount_minor` amounts, but no immutable coupon ID/version/issuer/discount-method snapshot fields or coupon redemption records.
- The W01 commerce orders route exposes order creation, but there is no coupon-specific public API or creator coupon management route in the W01 commerce route inventory.
- No W07 coupon definition, publication, reservation, redemption, or reconciliation module/migration/test was found.

Therefore, the presence of generic discount amount columns must not be represented as completed coupon support.

## 2. Required architecture

Reuse the current W07 and existing five-Neon-domain topology:

1. **D1-01 / W07 catalog authority:** immutable coupon definition versions, creator/platform scope, publication state, eligibility policy, capacity and per-buyer policy.
2. **D1-01 / W07 reservation authority:** durable coupon reservation/saga state, per-buyer counters, unique redemption claims and bounded reconciliation cursor. Reservation is atomically capacity-checked in the same database transaction.
3. **D1-04 / W07 finance authority:** immutable order and order-line snapshots containing coupon identity/version and exact computed discount; finance-side redemption/order association and payment/refund outcome references.
4. **W01:** public DTO and authenticated route only. No direct database or internal Worker access from APP/H5/PC.
5. **W06:** creator/platform permission and audit decisions through existing service bindings.
6. **W10:** registered at-least-once coupon lifecycle events and bounded notification/reconciliation delivery using existing infrastructure.

No new Worker, Neon database, Queue, binding, provider, parallel entitlement or payment authority.

## 3. Cross-database saga

The two existing databases cannot share a transaction. The implementation must use an explicit durable state machine:

`AVAILABLE → RESERVED → ORDER_ATTACHED → REDEEMED`

Failure/terminal branches:
- `RESERVED → RELEASE_PENDING → RELEASED` only after D1-04 proves the corresponding order is terminal unpaid/failed/cancelled.
- Unknown order/payment state remains reserved and enters bounded reconciliation; timeout alone never releases capacity.
- A crash after order creation is repaired by attaching the existing order using the same customer/idempotency scope, not creating a second order.
- D1-04 payment success is authoritative for redemption commit; retries are idempotent and version-checked.
- Refund/chargeback updates only the exact redemption according to the immutable refund policy snapshot. V1 does not restore coupon capacity after paid redemption.

The saga row must include stable reservation ID, coupon ID/version, buyer ID, request/idempotency fingerprint, order reference when known, exact amount/currency/market, state/version, expiry, timestamps, correlation/request IDs, and reconciliation metadata. Never store plaintext coupon code.

## 4. Commercial rules

- V1 item scopes: eligible active public creator membership plan checkout and admitted single-article checkout only.
- One coupon per order. No stacking, gift/trial/renewal/referral/cash-equivalent use.
- Fixed minor-unit amount in one exact ISO currency, or integer basis points (1–9999); never floating point.
- Server recomputes price, market, eligibility, discount and tax basis. Tax is computed after discount by the already-admitted tax authority.
- Payable total must be positive. 100% and zero-payable checkout are rejected.
- Coupon definition changes create a new immutable version.
- Creator scope cannot cross creator boundaries. Platform-wide coupons require explicit platform permission and W06 audit.
- High-entropy code is normalized and stored as a one-way digest. Plaintext appears once at creation only and never in logs/events/errors.
- Enumeration-resistant validation errors reveal no foreign creator code existence or remaining capacity.

## 5. Delivery sequence inside this single 5B workstream

- 5B.1: deterministic integer discount engine, strict coupon DTO validation and adversarial unit tests.
- 5B.2: D1-01 immutable definition/version, publish/suspend, audit and atomic capacity reservation schema/runtime.
- 5B.3: D1-04 immutable coupon order snapshot and redemption association; integrate reservation/order saga with existing PAY-002 order idempotency.
- 5B.4: W01 API/authorization/OpenAPI/event inventory alignment; creator aggregate read and buyer apply/validate.
- 5B.5: PostgreSQL 18 isolated rehearsal, concurrent final-capacity tests, crash/replay/refund reconciliation, APP/H5/PC DTO contract tests.

These are internal work checkpoints, not separate micro-PRs. Deliver one cohesive 5B reviewable PR after the vertical slice is complete.

## 6. Implementation checkpoint (not an acceptance claim)

Implemented in the current single 5B workstream PR:

- Integer-minor-unit fixed/percentage discount calculator with currency, minimum subtotal, safe-integer, rounding and zero-payable guards.
- 192-bit coupon code generation, canonical normalization and SHA-256-only persistence.
- D1-01 W07 source migration, PostgreSQL 18 template/generated artifact and manifest registration for immutable coupon versions, capacity/per-buyer counters, reservation state and W06-linked operation receipts.
- Atomic reservation runtime with buyer/idempotency advisory lock, coupon-definition row lock, capacity and buyer-counter row locks, version-checked updates, immutable commercial snapshots, order binding, payment-attempt lock and D1-04 finance-proven terminal-unpaid release.
- PostgreSQL 18 rehearsal for concurrent last-slot reservation, exact idempotent replay, changed-payload conflict, finance-gated release and paid redemption counter transition.
- W07 runtime typecheck/test coverage and manifest/runner count alignment.

Still required before 5B can be marked complete:

- W06 immutable coupon intent-audit endpoint and W08 buyer/creator/platform coupon permission definitions are implemented.
- W01 creator create/read/revise/publish/suspend/revoke routes and W07 internal management handlers are implemented in this draft. Their OpenAPI paths are staged in `contracts/openapi/v1/fragments/coupons.yaml`, but are not yet merged into the canonical `openapi.yaml`; therefore these routes remain outside the public API inventory and are not admitted for merge/deployment.
- W01 authenticated buyer apply/validate API is still required.
- Checkout integration that reserves before tax, recomputes tax on the discounted taxable basis, and writes the complete immutable coupon snapshot into D1-04 order-line JSON.
- Payment-intent locking, signed payment-success redemption commit, failure/unknown-state reconciliation, refund/partial-refund/chargeback handling and crash-injection tests.
- APP/H5/PC contract tests and exact-head CI across all relevant workflows.

The current implementation is an internal foundation only. It does not expose coupon checkout or authorize production schema execution, payment, refund or deployment.

## 7. Acceptance gates

- Integer arithmetic, exact currency, minimum subtotal, overflow and zero-payable rejection.
- Creator/platform scope authorization, version immutability, market/offer/user eligibility and validity windows.
- Duplicate same-key replay returns the same reservation/order; changed payload conflicts.
- Concurrent last-slot reservation cannot oversubscribe.
- Crash injection at each saga boundary converges without duplicate orders or redemptions.
- Timeout/unknown payment never releases capacity.
- Signed payment success is the only redemption commit authority.
- Refund/partial refund/chargeback follows the exact order snapshot and never mutates unrelated redemption.
- Raw coupon code is absent from database, logs, events and errors.
- Exact-head CI, canonical API/event/permission/schema inventory gates and PostgreSQL 18 isolated rehearsal pass.
- No production DDL, payment, refund, deployment or market activation is authorized by this workplan.

**Exit rule:** generic discount columns, helper tests, or a merged PR alone do not complete 5B. The complete W01→W07→D1-01/D1-04 lifecycle and recovery evidence are required.


## 13. Current implementation gate — checkout integration remains blocked

The following is the verified state of this branch after reviewing the actual W01 and W07 checkout entry points:

- W01 `POST /api/v1/commerce/orders` currently admits only `buyerMarketCode` and `items`, and forwards only `items` to W07. It does not accept or forward a buyer coupon code.
- W07 `order-request-validation.ts` currently admits only `items`. Unknown body fields are rejected. This is fail-closed behavior; do not weaken it by accepting a coupon code before the full reservation/order/tax saga is connected.
- W07 `order-http-runtime.ts` currently resolves authoritative item pricing and attaches market-admission snapshots, then persists the order and issues its invoice. It does not call `reserveCouponCapacity`, `attachCouponReservationOrder`, or coupon finance transition functions.
- The existing order persistence boundary stores aggregate and line discount/tax amounts, but the checkout caller must supply authoritative values. Persistence must not calculate a coupon discount or invent tax.
- The W07 Worker currently wires demo commerce pricing only when the explicit demo-pricing gate is enabled. The existence of TaxJar sandbox/demo adapters is not production tax authority admission. A coupon-enabled checkout must fail closed unless an already-admitted tax provider can calculate tax against the post-discount taxable basis and return immutable tax evidence.
- Payment webhook, refund, and chargeback integration is not demonstrated by the coupon reservation module alone. Before enabling coupon checkout, trace the existing signed W07 finance events and bind reservation transitions to the authoritative D1-04 payment/order/refund state, with idempotent replay and reconciliation.

### Required implementation order before exposing coupon checkout

1. Extend the canonical order request DTO and W01 adapter together, with strict validation, bounded code length/character policy, no logging, and account-scoped idempotency. Add W01→W07 contract tests proving the exact code is forwarded only over the private authenticated binding.
2. In the existing W07 order pricing resolver, reserve the coupon only after authoritative product, buyer, creator, market, currency, and subtotal are known. Use the existing D1-01 reservation authority; do not create a second calculator or reservation store.
3. Apply the returned discount to the authoritative taxable basis, call only the admitted tax authority, and validate that line-level and order-level subtotal/discount/tax/total reconcile exactly.
4. Persist coupon ID/version/issuer/discount method/value/reservation ID and the exact pricing/tax evidence into the immutable D1-04 order-line snapshot. Associate the reservation with the created order using replay-safe semantics; handle ambiguous persistence outcomes by retaining the hold for reconciliation.
5. Trace the existing signed payment webhook and refund/chargeback event handlers. Commit redemption only from authoritative successful payment evidence; release only from finance-proven terminal unpaid/cancelled outcomes. Unknown states remain reserved and reconcile; v1 paid refunds do not restore capacity.
6. Add crash-injection, concurrency-at-capacity, idempotency replay, account isolation, payment replay, refund/partial-refund/chargeback, and APP/H5/PC DTO tests. Run exact-head CI and PostgreSQL 18 isolated rehearsals before removing the draft gate.

**Current gate:** internal coupon definition/reservation foundation only. Buyer checkout is not admitted, not production-ready, and must remain unavailable. No production DDL, payment, refund, deployment, or market activation is authorized by this document.


## 14. Demo tax adapter discount-input support (sandbox-only; not checkout admission)

The TaxJar sandbox adapter and synthetic fixed-rate Demo adapter now accept an optional line-aligned array of integer-minor-unit discounts. Both validate array cardinality, safe-integer amounts, non-negative discounts, and that each line remains payable after discount. TaxJar forwards each validated discount to its sandbox `line_items[].discount` field while preserving the original gross order `amount`; the synthetic Demo adapter calculates its simulated tax on the net line basis. Both return the line discount in the priced-order result. Tests cover discounted tax bases and reject negative, full-value, and misaligned discounts.

This is a **demo adapter capability only**. It does not connect coupon reservation to the W07 order path, does not establish a production tax authority, and does not authorize coupon checkout. The production gate in section 13 remains unchanged.

## 15. Verified payment/refund integration map and current CI blocker

A follow-up source trace has now mapped the existing W07 finance lifecycle rather than assuming coupon helpers are already connected:

- `handleHyperswitchWebhookRequest` first delegates raw-body signature verification and durable provider receipt application to the existing refund, mandate, dispute, or payment PostgreSQL handlers. Only an applied/duplicate durable result proceeds to post-commit work.
- The existing payment-success path issues the payment receipt, synchronizes renewal outcome, and for an initial membership purchase commits the existing founding reservation before membership fulfillment. The coupon `commitCouponRedemption` helper is **not** called by this webhook path.
- The existing terminal-unpaid path releases only the founding reservation after the finance store has recorded a signed failed/cancelled/expired payment. The coupon `releaseCouponReservationAfterFinanceTerminal` helper is **not** called by this webhook path.
- Refund and lost-dispute paths reconcile existing membership source grants. They do not currently identify or transition coupon reservations. V1's `NO_RESTORE` policy means a paid refund/chargeback must not increment coupon capacity; it still needs a coupon-linked finance audit/reconciliation record.
- The coupon reservation helper requires a reservation ID, order ID, actor, request/correlation IDs and a W06 audit event ID for order attachment/redemption. The current webhook result path does not yet resolve that complete coupon context from the immutable D1-04 order snapshot and durable payment/order association. Do not call the helper with guessed identifiers or client-supplied metadata.
- The current order pricing dependency is only installed behind the explicit demo-pricing gate. Its synthetic and TaxJar sandbox branches can now receive line discounts, but there is no admitted live tax authority in this order path. A discounted checkout must remain unavailable until the admitted tax provider can price the post-discount taxable basis and the resulting evidence is persisted with the immutable order snapshot.

### Exact-head CI finding

For PR #2475 head `6f72ccf1d792803bb7dd2794d6475fa8464ef2d5`, the exact-head check-runs include completed successes for the coupon/runtime-related checks, but `Neon D1-01 Full Local PostgreSQL 18 Rehearsal` failed in its W08 creator-schema verifier. The failure is the verifier's exact D1-01 table allowlist reporting six tables outside its registered W01/W02/W07/W08/shared-ledger list; the W08 owner-specific three-table checks had already run. This is a shared schema-inventory/gate issue, not evidence of a coupon SQL failure. It must be corrected at the schema-inventory owner and re-run on the new exact head; do not weaken the verifier or silently classify the failed rehearsal as green.

**Checkpoint:** payment/refund source trace = VERIFIED; coupon-to-order pricing integration = OPEN; coupon payment/refund transitions = OPEN; live tax authority admission = BLOCKED; full PostgreSQL 18 rehearsal = BLOCKED by the W08 D1-01 allowlist finding. Production checkout remains disabled.

## 16. Safe checkout integration sequence (required before accepting couponCode)

The source review confirms that the existing W01 order route already performs a durable W06 order-created audit after W07 returns, and the W01 coupon-management route already uses the dedicated W06 coupon-operation audit. However, that post-order audit is not a substitute for the pre-mutation reservation audit receipt required by `reserveCouponCapacity`.

The implementation must use the following sequence. It must not accept a buyer-supplied discount amount, coupon ID, issuer, coupon version, creator ID, tax amount, or reservation ID as authority.

1. **W01 DTO boundary:** extend the exact order DTO with only an optional bounded `couponCode`. Keep the existing cookie principal, `order.create` authorization, buyer-market checks, body-size limit, idempotency key, and unknown-field rejection. Forward only `items` plus the normalized coupon code to W07. Do not add client-provided discount metadata.
2. **W07 authoritative preflight:** resolve the product, creator, product version, currency, market and gross line subtotal using the existing catalog/offer authority. Resolve coupon code by digest against the currently published coupon version. Produce an internal immutable preflight object containing the coupon ID/version, issuer, discount method/value, scope, eligible item, market, currency, gross subtotal and calculated discount. The object must be server-owned and never returned as a client-authoritative quote.
3. **W06 audit before capacity mutation:** generate a deterministic, bounded coupon-operation event ID from the buyer + order idempotency scope, and call the existing W06 `coupon-operation` audit endpoint with `operation=RESERVED`, target type `CouponReservation`, and the authoritative preflight fields. Require a successful durable W06 receipt with the exact event ID and target before calling the reservation mutation. A network call must not occur while a PostgreSQL transaction or row lock is held.
4. **W07 atomic reservation:** call `reserveCouponCapacity` using the normalized buyer, creator, product/version, market, currency, gross subtotal, coupon code and confirmed W06 event ID. The reservation transaction must re-read and revalidate the current coupon version and eligibility, calculate the discount again using the canonical integer-minor-unit calculator, and enforce capacity/buyer limits. If the coupon changed or capacity was consumed after preflight, fail closed; do not use stale preflight pricing.
5. **Discounted tax pricing:** pass only the committed reservation's server-calculated `discountMinor` into the existing pricing adapter as a per-line discount. Re-run authoritative tax pricing on the discounted taxable basis. A sandbox/demo adapter may exercise this path only in demo mode. Live checkout remains blocked until an admitted production tax authority and jurisdiction evidence are available.
6. **Immutable D1-04 order snapshot:** persist gross unit/line amount, line discount, discounted taxable basis, tax, payable total, currency, coupon ID/version, reservation ID, W06 event ID, market evidence and pricing/tax authority evidence together in the immutable item snapshot. The existing order persistence layer stores supplied authoritative amounts; it must not calculate or silently repair them.
7. **Attach and recover:** after the finance-owned order ID exists, call `attachCouponReservationOrder` with that exact order ID and a separately durable W06 `ORDER_ATTACHED` event. Idempotent order replay must verify that the existing reservation and snapshot point to the same order. Definite pre-write failures may use a safe release path; ambiguous finance writes must retain the hold for reconciliation rather than release optimistically.
8. **Signed payment settlement:** only after the existing Hyperswitch raw-body signature verification and durable D1-04 payment receipt commit may the webhook resolve the order's immutable coupon snapshot, verify buyer/order/reservation/currency/amount linkage, obtain a W06 `REDEEMED` audit receipt, and call `commitCouponRedemption`. Exact webhook duplicates must be idempotent.
9. **Terminal unpaid and post-payment reversals:** release an attached reservation only after D1-04 proves every payment attempt is terminal unpaid, under the existing reservation/payment-attempt lock discipline. Refund success or lost dispute never restores coupon capacity under V1 `NO_RESTORE`; record reconciliation/audit evidence without decrementing redeemed counters.

### Integration admission checklist

- [ ] W01 order DTO accepts only the optional normalized `couponCode` extension; W07 validation and client DTO tests match.
- [ ] W07 coupon preflight is read-only and returns only internal server-owned metadata.
- [ ] W06 `RESERVED` audit is durably confirmed before capacity counters mutate; no network call is made inside a DB transaction.
- [ ] Reservation mutation revalidates the same coupon version, scope, market, currency and gross subtotal under transaction locks.
- [ ] Tax is recalculated on the discounted taxable basis; production authority is independently admitted.
- [ ] D1-04 immutable order snapshot binds the complete coupon and pricing evidence to the order.
- [ ] W06 `ORDER_ATTACHED`, `REDEEMED`, and `RELEASED` receipts are durable and replay-safe.
- [ ] Signed success, failed/cancelled/expired payment, duplicate webhook, partial/full refund and lost-dispute paths have PostgreSQL-backed tests.
- [ ] APP/H5/PC DTOs and end-to-end checkout tests agree on the same public contract.
- [ ] Production checkout gate remains closed until every item above is VERIFIED.

**Checkpoint update:** the source-level design for the missing W01/W07/W06/D1-04 integration is now explicit. Implementation remains OPEN; do not treat this design section as completed code or enable coupon checkout.


## 17. Phase 5B checkout lifecycle implementation checkpoint

The branch now contains the first end-to-end server integration across the existing W01/W07/W06 and D1-01/D1-04 boundaries:

- W01 accepts and forwards only the generated bounded coupon code; W07 validates it and includes the code in the order idempotency fingerprint so the same key cannot replay a different coupon selection.
- W07 has a read-only published-coupon preflight that resolves the code digest, current version, creator/product scope, currency, minimum subtotal and canonical integer discount. The subsequent reservation transaction rechecks the quote under locks and fails closed if any quoted field changed.
- W07 obtains the W06 RESERVED audit receipt before capacity mutation, uses a deterministic reservation identity, and applies the committed discount through the existing sandbox/demo tax adapters only. The discounted immutable D1-04 line snapshot records coupon/version/reservation/discount evidence.
- After finance order creation, W07 obtains a separate W06 ORDER_ATTACHED receipt and binds the reservation to the finance-owned order ID. Exact order retries recover the same reservation by buyer-scoped idempotency key.
- The payment-intent path resolves the coupon identity from the immutable finance order-line snapshot and holds the D1-01 coupon reservation row lock across finance payment-attempt creation, then rechecks the hold before provider I/O.
- Signed, durably committed payment-success webhooks resolve coupon identity from the D1-04 payment/order/line snapshot, verify amount/currency/buyer/order linkage, obtain W06 REDEEMED evidence and commit the reservation. Signed terminal-unpaid outcomes request release only through the existing D1-04 all-attempts-terminal check and shared lock discipline.
- Paid refund success and lost-dispute events emit W06 REFUND_NO_RESTORE / DISPUTE_NO_RESTORE evidence only; they do not restore redeemed capacity. Coupon checkout attempts also run a bounded lazy expiry reconciliation: expired unbound holds require W06 EXPIRED evidence before releasing counters; attached holds are released only if D1-04 proves every payment attempt terminal unpaid.

Admission remains restricted: the current checkout pricing dependency is still installed only behind the explicit demo/sandbox gate. There is no admitted live tax authority. This implementation therefore does not enable production coupon checkout, production DDL, payment, refund, deployment, or market activation.

Verification state: source changes and focused tests have been added, but this checkpoint is not VERIFIED until the latest exact-head W07/W06 CI, W01 adapter tests, and PostgreSQL 18 D1-01/D1-04 rehearsals complete without failures. Any schema, test, or typecheck failure must be fixed before Phase 5B is marked complete.
## 18. Follow-up implementation and contract reconciliation

Latest follow-up on the Phase 5B branch:

- Restored `contracts/openapi/v1/openapi.yaml` from the clean `main` contract baseline after detecting an accidental duplicated component block and unterminated coupon regex in the prior branch version.
- Added the optional `couponCode` field to `CommerceOrderCreateRequest`; the schema accepts only the generated `LR` + 48 uppercase hexadecimal format and does not admit client-supplied discount amounts.
- Merged the creator coupon paths and schemas from `contracts/openapi/v1/fragments/coupons.yaml` into the canonical OpenAPI document. The canonical contract now includes create/read/revise/publish/suspend/revoke operations and their DTO schemas.
- Re-reviewed the W01 order adapter, W07 order runtime, coupon reservation store, payment-intent path and signed webhook integration. Source code contains the reservation-before-discounted-pricing sequence, finance-owned order attachment, payment-attempt reservation locking, signed-success redemption and terminal-unpaid release paths. Paid refund/lost-dispute handling records `NO_RESTORE` evidence without restoring capacity.
- The W07 `order-http-runtime.test.ts` currently has no coupon-specific end-to-end assertions, and `payment-webhook-http-runtime.test.ts` has no coupon redemption/release/refund assertions. Focused helper tests do not replace these lifecycle integration tests; this remains an explicit verification gap.
- The last observed exact-head PostgreSQL 18 rehearsal failure was on an earlier head and reported six tables outside the W08 verifier allowlist. The current branch's W08 verifier now lists all six coupon tables, but this is not considered fixed until the full ordered PostgreSQL 18 rehearsal passes on the latest exact head.
- No latest exact-head workflow result is available for the follow-up commits yet. Do not infer green CI from prior-head successes.

### Current status after follow-up

- Canonical OpenAPI coupon registration: **IMPLEMENTED; exact-head contract CI pending**.
- W01/W07 checkout and signed finance lifecycle source integration: **IMPLEMENTED; lifecycle integration tests still required**.
- PostgreSQL 18 full ordered rehearsal: **PENDING exact-head verification**.
- Live production tax authority: **BLOCKED / not admitted**. Coupon checkout remains fail-closed outside the explicit demo/sandbox pricing gate.
- Phase 5B: **OPEN — not ready to merge or close**.

Production DDL, production payment/refund, deployment and market activation remain unauthorized.
### OpenAPI follow-up validation

- The canonical coupon endpoint references were reconciled to the repository's existing response components (`PermissionDenied` and `InvalidState`); the fragment's non-existent `Forbidden` and `Conflict` response references were removed from the canonical document.
- Static cross-reference review now finds no missing `#/components/responses/*` or `#/components/schemas/*` references and no duplicate `operationId` values in the canonical OpenAPI file. This is a source-level check only; the exact-head OpenAPI/contract CI remains authoritative.

## 19. Payment webhook lifecycle regression coverage

The W07 webhook runtime now exposes narrow dependency seams for the coupon-specific post-commit operations. Production defaults remain the existing Neon/W06 implementations; the seams exist so lifecycle tests can assert the runtime's orchestration without replacing the authoritative persistence helpers.

Added regression cases cover:
- A provider-accepted signed `payment_succeeded` event looks up the exact coupon reservation, writes the W06 `REDEEMED` audit evidence, and then invokes the idempotent redemption commit.
- A provider-accepted signed terminal unpaid event looks up only `failed` / `cancelled` / `expired` payment reservations, writes `RELEASED` evidence, and invokes the finance-terminal release path.
- A successful refund records `REFUND_NO_RESTORE`; neither redemption nor reservation release is invoked.
- A lost dispute records `DISPUTE_NO_RESTORE`; neither redemption nor reservation release is invoked.

These are runtime orchestration regression tests with injected persistence boundaries. They do not replace the PostgreSQL transaction/helper tests or a full ordered PostgreSQL 18 rehearsal. CI execution for the exact resulting PR head remains a required verification gate; no passing result is claimed by this source update.

### Order creation and idempotency regression coverage

W07 order-runtime regression coverage now exercises the buyer checkout orchestration with injected coupon persistence boundaries:
- The reservation is created before discounted pricing is resolved.
- The discounted pricing result must preserve item identity, version, quantity, gross unit amount and currency while matching the reserved discount.
- The immutable order-line snapshot carries the coupon ID/version, reservation ID, discount, subtotal, currency, market and `NO_RESTORE` refund policy.
- The order is persisted before the reservation is attached to the resulting order ID.
- An exact replay of an already attached coupon order returns the original order without re-running market admission, pricing, preview, capacity reservation or order attachment.

The new tests assert runtime ordering and snapshot contents. They use injected W07 persistence boundaries and therefore do not prove Neon transaction isolation, concurrent capacity contention, or the PostgreSQL 18 migration rehearsal. Those remain separate required verification gates.


### Canonical API inventory reconciliation for creator coupons

The six creator coupon operations are now represented consistently in the canonical OpenAPI operation policy and the public API inventory: create, read, revise, publish, suspend, and revoke. The generated API alignment inventory also contains the corresponding six records with the existing `DISCOVERED` classification; this records contract discovery and does not imply production admission. The exact-head API inventory reconciliation must pass before this contract work is considered verified.

### Coupon reservation behavior on pre-persistence pricing failure

If discounted tax pricing fails after a coupon hold has been reserved but before order persistence, the hold is intentionally retained for the bounded reservation TTL and then released by the existing expiry reconciler. The order-create idempotency lookup and reservation acquisition are not one cross-database atomic claim: an exact concurrent retry can share the same buyer-scoped reservation while its sibling request is still pricing. Eagerly releasing the hold from one failed request could therefore invalidate the sibling request before it persists the order. Do not add eager compensation unless the order idempotency claim is made durable before pricing and the release path is proven safe under concurrent retries.


## 20. Phase 5B server implementation closeout — 2026-12-06

This section is the authoritative final implementation checkpoint for this workplan. Where earlier sections describe a prior checkpoint as OPEN, PENDING, or not yet implemented, this section supersedes that historical checkpoint only when the exact evidence below exists. It does not supersede any production-admission restriction.

### Implemented and verified on the exact PR head

- **W01 buyer checkout boundary:** `POST /api/v1/commerce/orders` accepts only the optional generated `couponCode` extension alongside the existing order DTO and forwards it over the authenticated W01→W07 binding. The canonical OpenAPI schema and API inventory include the admitted order field and six creator coupon management operations.
- **W07 order lifecycle:** read-only coupon preflight; W06 RESERVED audit receipt before capacity mutation; locked/revalidated D1-01 reservation; integer discount calculation; discounted demo/sandbox tax pricing; immutable D1-04 order-line snapshot; finance-owned order attachment; idempotent replay and bounded expiry reconciliation.
- **Payment lifecycle:** payment-intent creation is protected by the coupon reservation lock and rechecks the reservation before provider I/O. Signed, durably applied payment success commits redemption. Signed terminal-unpaid outcomes release only through the D1-04 all-payment-attempts-terminal check. Unknown/nonterminal states remain held. Successful refunds and lost disputes record NO_RESTORE evidence and do not restore capacity.
- **Creator controls and governance:** W01 creator create/read/revise/publish/suspend/revoke routes, W07 management handlers, W08 owner-scoped permissions and W06 append-only operation audit are implemented.
- **Tests:** order-runtime tests cover reservation-before-discounted-pricing, immutable snapshot fields, persistence-before-attachment, pricing failure retention and exact replay. Webhook tests cover redemption, terminal-unpaid release, successful refund NO_RESTORE and lost-dispute NO_RESTORE. Coupon store tests and PostgreSQL rehearsal cover concurrency, capacity, idempotency and finance-gated transitions.
- **APP contract helper:** `createMembershipOrder` accepts the bounded generated coupon code and forwards it in the same order request; APP API tests and W01 adapter tests are included.

### Exact-head verification evidence

- PR: [#2475](https://github.com/wanghuinet/luckread/pull/2475)
- Verified commit before this closeout document update: `55ce8725b9c71928afdc526c6fb802d82b17255f`.
- Exact-head pull-request workflow runs: **37/37 success**, zero failed, zero pending.
- Full local PostgreSQL 18 D1-01 rehearsal: run `47596757878`, successful; 24 manifest entries, 56 tables, 28 foreign keys, zero cross-owner foreign keys, zero imported business rows. Remote Neon and production D1 were not contacted.
- W07 subscription runtime CI: run `47596757711`, successful.
- W08 creator schema verifier now registers all six W07 coupon tables; the previous six-table allowlist failure is corrected without weakening fail-closed ownership checks.
- PR review threads and submitted reviews were empty at this checkpoint. CI success is not a substitute for independent human review.

### Explicitly not admitted / follow-up boundaries

- **Production tax:** no admitted live production tax authority is configured for the discounted taxable basis. The implemented tax adapter path is demo/sandbox only. Therefore coupon checkout must remain disabled in production; do not enable it by feature flag, environment shortcut, or deployment.
- **Production operations:** no remote DDL, production D1/Neon mutation, real payment/refund, deployment, market activation, or production cutover is authorized. The migration manifest remains `remoteApplyReady: false` and `productionCutoverAuthorized: false`.
- **Client surfaces:** the shared order contract and APP helper are present. This PR does not claim complete H5/PC UI integration or cross-client end-to-end acceptance. Those surfaces must use the same `couponCode` order DTO and remain unavailable until their own contract/UI tests pass.
- **Buyer validation semantics:** buyer application is performed atomically as part of order creation; the internal read-only preflight is not a public coupon-validation promise and does not reserve capacity by itself. No standalone public validation endpoint is admitted in this version.
- **Review and merge:** this PR is ready for independent review after the exact-head checks pass. It is not merged by this closeout entry.

### Final disposition

**Phase 5B W01→W07→W06/W08→D1-01/D1-04 server implementation: CLOSED FOR REVIEW.**  
**Production coupon checkout and client-surface release: BLOCKED pending admitted live tax authority and H5/PC acceptance.**

This is a deliberate fail-closed release boundary, not an unfinished server implementation. No new Worker, Neon database, Queue, provider, Payload core change, or Better Auth core change was introduced.


## 21. Post-merge reconciliation — 2026-12-06

This section supersedes the earlier pre-merge wording in Sections 20 and the prior PR disposition, but does not widen production admission.

### Merge fact
- PR #2475 was merged into `main` at `aa881d0a40383d2e0266469d49b0b9d7b8d15fb4`.
- The PR head before merge was `88b82d252555f8c32e8a48578033e3ba4ac94377`; the recorded exact-head PR workflow result was 37/37 successful.
- The merge fact does not create independent review evidence: the PR had no submitted review or inline review threads at the last pre-merge check.

### Corrected disposition
- **W01/W07/W06/W08 coupon server lifecycle:** MERGED.
- **APP order helper:** MERGED.
- **H5/PC buyer coupon UI:** NOT IMPLEMENTED in PR #2475.
- **APP/H5/PC cross-client E2E:** NOT ACCEPTED.
- **Production tax authority:** NOT ADMITTED; production coupon checkout remains disabled.
- **Production DDL, real payment/refund, deployment, market activation and cutover:** NOT AUTHORIZED.

### Main-branch CI follow-up
- The first post-merge Canonical OpenAPI RC Sync run (#499, run ID `47600911087`) synchronized the 249-operation surface in the checkout but failed when attempting a direct push to protected `main` (`GH006: Changes must be made through a pull request`).
- PR #2477 attempted a PR-based automation path but the repository setting disallowed GitHub Actions from creating pull requests. That PR is merged; it is not considered the final workflow correction.
- PR #2478 changes the workflow to a read-only drift check and changes the synchronizer to avoid rewriting a semantically identical operation-policy array merely because operation order differs. PR #2478 must pass workflow-definition validation and be merged before the workflow issue is considered closed.
- The generated operation policy was compared by operation ID: 249 operations existed on both sides, with no added, removed or semantically changed operation definitions; the 1,114-line churn was ordering/serialization, not a new API surface.

### Final 5B status
**Server implementation is merged. Phase 5B is not fully closed for client release or production admission.** H5/PC UI, cross-client E2E, live tax authority and release admission remain explicit blockers. Do not enable production coupon checkout through a flag or environment shortcut.


## 19. Current mainline evidence and H5/PC UI gap — 2026-12-06

Sections 13–16 above are historical checkpoints from earlier commits. They must not be read as a description of the current mainline checkout implementation. The current mainline source has advanced:

### 19.1 Verified current mainline source

- W01 `POST /api/v1/commerce/orders` accepts only the optional generated `couponCode` extension in addition to the buyer market and items, and forwards it through the private W01→W07 binding.
- W07 order DTO validation accepts the bounded coupon code. The order runtime resolves the authoritative product/creator/market/price, previews and reserves the coupon in D1-01, recalculates the discounted price/tax through the configured pricing dependency, persists the immutable order snapshot in D1-04, and attaches the reservation to the finance-owned order.
- The payment-intent path and signed W07 webhook source include coupon reservation locking, redemption commit after durable signed payment success, finance-proven terminal-unpaid release, and no-restore evidence for paid refund/lost-dispute outcomes. These paths still require exact-head integration/rehearsal evidence; source presence alone is not acceptance.
- APP `app/app/(drawer)/membership-plans.tsx` already has a buyer coupon input and account-change reset. `app/lib/subscriptions-api.ts` forwards `couponCode` in the order DTO.
- W01 already has creator coupon create/read/revise/publish/suspend/revoke adapters and OpenAPI paths. The original claim in Section 13 that W01 does not accept `couponCode` is stale.

### 19.2 Actual web-client gap

- H5/PC Creator Studio currently exposes membership-plan management, but no creator coupon management surface.
- The existing H5/PC `/checkout` page receives an already-created `orderId` and only initializes the payment intent. It is not a buyer membership-plan discovery/order-creation page, so adding a coupon input there would be too late and would not apply a coupon to the order.
- APP buyer coupon entry exists; H5/PC buyer-side membership-plan discovery/order creation with the same coupon DTO is still missing. This is a real cross-client parity gap, not a backend coupon API gap.
- The W01 coupon collection originally had only POST create; W07 management supported per-ID read and lifecycle operations, but there was no owner-scoped list endpoint. A web creator UI needs a bounded owner-scoped list that never re-discloses the one-time raw code.

### 19.3 Web creator management implementation in the current work branch

The current work branch adds:
- W07 owner-scoped `listOwnCouponDefinitions`, capped at 50 and returning only `code: null`;
- W07 `GET /commerce/coupons?limit=50`;
- W01 authenticated `GET /api/v1/commerce/coupons` requiring `coupon.read.own`, verifying creator ownership and rejecting any response that includes a non-null raw code;
- canonical OpenAPI and API inventory registration for `listOwnCoupons`;
- H5/PC Creator Studio coupon creation, publish/suspend/revoke and list UI, with one-time code display after creation;
- a guarded local E2E page and Playwright coverage for create → publish → one-time code reveal.

This work branch does **not** yet complete the buyer-facing H5/PC membership purchase/order creation experience. It must not be described as full cross-client 5B closure.

### 19.4 Remaining Phase 5B acceptance gates

- Exact-head W07/W01 tests and ordered PostgreSQL 18 D1-01/D1-04 rehearsal pass.
- Coupon payment-intent, signed success, terminal-unpaid release and refund/lost-dispute lifecycle integration tests pass on exact HEAD.
- H5/PC creator coupon management browser E2E passes.
- H5/PC buyer membership-plan discovery and order creation use the same canonical `couponCode` DTO and pass browser E2E, matching APP behavior.
- The canonical API operation/feature mapping is reconciled; no feature ID is invented for the coupon feature merely to satisfy the registry.
- Live tax authority/market admission remains separately blocked. Sandbox/demo pricing tests do not authorize production coupon checkout.

**Current disposition:** backend coupon lifecycle source is substantially integrated; APP buyer entry exists; H5/PC creator UI is being implemented in the current branch; H5/PC buyer purchase UI and exact-head integration/rehearsal evidence remain OPEN. Phase 5B and Phase 5 remain OPEN.
