# PR #2457 — Phase 4 Single-Article Purchase Remediation Contract v1.0

- Status: REVIEW REQUIRED — NOT AN IMPLEMENTATION APPROVAL
- Repository: `wanghuinet/luckread`
- Target PR: [#2457 — Phase 4: single-article purchase and entitlement delivery](https://github.com/wanghuinet/luckread/pull/2457)
- Target branch: `main`
- Scope: review findings and required acceptance criteria for the Phase 4 single-article purchase slice only
- Related commercial contract: `docs/314-BUYER-BILLING-JURISDICTION-EVIDENCE-CONTRACT-v1.0.md`
- Related umbrella contract: Contract 313 (creator monetization)
- Review baseline: PR head observed as `8fad0416545d232dfc012b0b903dde52fbc7d655` during the review. PR head was changing during review; the engineer MUST re-check every finding against the current PR head before marking it fixed.

## 1. Purpose and decision

This document converts the review of PR #2457 into an actionable remediation and verification contract.

**Current recommendation: do not merge PR #2457 yet.** This is not a request to discard the implementation or rewrite the feature. Preserve valid work, stop expanding scope, close the blocking correctness and admission gaps, and provide reproducible evidence.

The PR must not be described as production-ready merely because selected unit tests pass or because the purchase happy path is implemented.

Required lifecycle:

`CONTRACTED → IMPLEMENTED → TESTED → INDEPENDENTLY_REVIEWED → ADMITTED`

A stage may advance only when its evidence is attached to the PR or linked from the repository.

## 2. Priority summary

| Priority | Finding | Required disposition |
|---|---|---|
| P0 | Entitlement decision does not synchronously validate current W06 rights status | Block access when rights are revoked, expired, mismatched, or W06 cannot be reached |
| P0 | PAY-002 market/tax/seller admission evidence is incomplete | Keep production commerce admission blocked until server-authoritative admission is implemented and evidenced |
| P1 | Multi-territory offer model cannot represent independent W06 decisions per territory | Implement territory-to-decision mapping or explicitly constrain v1 to one territory end-to-end |
| P1 | Order snapshot omits required commercial/tax/seller facts | Persist immutable, server-derived purchase facts required by Contract 314 |
| P1 | Offer lifecycle differs from Contract 314 | Implement and test explicit state transitions consistently across W01 and W07 |
| P1 | API inventory contains a publish route not aligned with the contracted route | Make inventory, OpenAPI, Worker route, and App client agree |
| P1 | Cross-domain payment-to-grant saga recovery is incomplete | Demonstrate idempotent retries and recovery for partial failures |
| P1 | End-to-end evidence is insufficient | Add cross-worker, failure-injection, concurrency, and revocation tests |
| P2 | Migration evidence status can be misread as current-head approval | Separate historical review evidence from current-head verification and remote-apply status |
| P2 | App work is API plumbing, not a complete user-facing purchase flow | Label the boundary accurately and track UI delivery separately |

## 3. P0 — Synchronous W06 rights validation on every access decision

### Observed concern

The reviewed implementation in `workers/W07-subscription-commerce/src/entitlement-grant-access-postgres.ts` checks the grant's status, subject identifiers, and time window. The reviewed access-decision path did not establish that the corresponding W06 rights decision is still current and valid.

An ACTIVE grant is not sufficient proof of continuing access when the underlying rights can be revoked, expire, or change.

### Required behavior

1. On every purchase-entitlement access decision, W07 must validate the current authoritative W06 rights decision through the existing Worker service-binding/API contract.
2. Validate at minimum:
   - decision identity and version;
   - content and creator identity;
   - territory applicable to the requesting buyer;
   - permitted use/scope;
   - current decision status and effective/expiry window;
   - revocation or supersession state.
3. A stale grant must never override a revoked or invalid current rights decision.
4. Fail closed if W06 is unavailable, times out, returns malformed data, or returns a mismatched decision. Do not silently fall back to the grant-only check.
5. W10 asynchronous propagation may update/revoke grants and caches, but it is supplementary. It must not be the only enforcement mechanism.
6. Define safe timeout, retry, and observability behavior without turning W06 outages into accidental access grants.

### Acceptance tests

- A buyer with an ACTIVE grant can read while the matching W06 decision is valid.
- Revoke the W06 decision; the next access decision denies access without waiting for an asynchronous cleanup event.
- Expire or supersede the W06 decision; access is denied.
- Return a decision for another content, creator, territory, or version; access is denied.
- Make W06 unavailable or return invalid data; access is denied.
- Verify that cached decisions cannot outlive the permitted freshness/revocation policy.

**P0 exit condition:** tests prove the above against the actual W03 → W07 → W06 path, not only a mocked helper.

## 4. P0 — PAY-002 market, tax, and seller admission

The reviewed PR description explicitly leaves the server-authoritative buyer/seller market and tax admission snapshot, and final PAY-002 Market Admission and Evidence Registry admission, incomplete.

Until this is complete, production payment/commerce admission must remain blocked.

### Required behavior

1. Determine buyer market/jurisdiction from trusted server-side evidence; never trust a client-supplied country or tax jurisdiction as authoritative.
2. Determine seller eligibility and seller-of-record using an authoritative server-side admission record.
3. Enforce supported market, currency, payment-provider, seller, and buyer restrictions before creating a payable order/payment intent.
4. Calculate tax server-side and persist an immutable tax snapshot/reference tied to the order.
5. Persist the market/jurisdiction evidence and policy/version used for the decision.
6. Reject unsupported or indeterminate cases safely; do not silently assume seller eligibility or zero tax.
7. Keep test/sandbox behavior explicitly separated from production admission.

### Acceptance tests

- Client-forged buyer location cannot change the server admission result.
- Ineligible/unverified seller cannot publish or sell.
- Unsupported buyer/seller market is rejected before payment.
- Tax result and evidence are immutable and reproducible from the stored references.
- Missing or stale admission evidence blocks payment.
- PAY-002 registry/evidence status is explicitly linked and independently verifiable.

**P0 exit condition:** PAY-002 is admitted with evidence. Until then, label the feature `PRODUCTION-ADMISSION-BLOCKED`.

## 5. P1 — Territory-specific rights decision model

### Observed concern

The offer model accepts multiple territory codes, but the reviewed publish path validates territory-specific W06 decisions while requiring a single shared decision ID/version and storing only one rights-decision reference. One territory-specific decision cannot simultaneously represent distinct decisions for several territories.

### Required resolution — choose one and apply consistently

**Option A (preferred for multi-market support):** store a territory-keyed set of rights decision references, e.g. `US → decision/version`, `CA → decision/version`, `GB → decision/version`. At purchase time, resolve the buyer's admitted territory and freeze the exact applicable decision ID/version into the order snapshot.

**Option B (acceptable only for a deliberately narrow first release):** constrain an offer to exactly one territory in API validation, database constraints, App types, OpenAPI, tests, and documentation. Do not advertise multi-territory support until the model supports it.

### Acceptance tests

- Two territories with different valid decision IDs can be published and purchased correctly under Option A.
- Buyer territory selects the correct rights decision and immutable version.
- Unsupported or ambiguous territory fails closed.
- If Option B is chosen, a multi-territory request is rejected at the API boundary and by database/domain validation.

## 6. P1 — Immutable order snapshot must satisfy Contract 314

Contract 314 requires the purchase/order snapshot to preserve, at minimum:

- offer ID and offer version;
- content ID, creator ID, and content version;
- applicable rights decision ID and version;
- buyer territory;
- commercial-use scope;
- price decision reference;
- tax snapshot reference;
- seller of record;
- quantity fixed to 1 for this single-article item.

The reviewed implementation appeared to persist several core identifiers, but did not demonstrate all required facts: commercial-use snapshot, non-null authoritative price decision reference, tax snapshot reference, and a distinct authoritative seller-of-record snapshot were missing or incomplete.

### Required behavior

1. All commercial facts must be derived and validated server-side.
2. Freeze the complete snapshot when the order is created; later offer edits must not mutate an existing order.
3. Store references to immutable/versioned price, tax, market, seller, and rights evidence.
4. Enforce quantity = 1 for this product type.
5. Define the item-type mapping consistently. Contract 314 uses `SINGLE_ARTICLE`; the reviewed order parser used `CONTENT`. Either use the contracted enum or document and test a single explicit internal mapping across order, refund, entitlement, reporting, and finance paths. Do not allow ambiguous parallel meanings.

### Acceptance tests

- Order snapshot contains every required field and rejects missing mandatory evidence.
- Editing or pausing an offer after order creation does not alter the order snapshot.
- A replayed webhook uses the original snapshot, not current mutable offer data.
- Item type is consistent across payment, refund, grant, and reporting.

## 7. P1 — Offer state machine must match Contract 314

Contract 314 defines:

`DRAFT → RIGHTS_PENDING → READY_TO_PUBLISH → ACTIVE`

The reviewed implementation allowed publication from states that did not consistently enforce the explicit `READY_TO_PUBLISH` transition. W01 and W07 must not implement different state semantics.

### Required behavior

1. Define one authoritative transition table and enforce it in domain/service code.
2. W06 approval must lead to an explicit, auditable transition to `READY_TO_PUBLISH`.
3. Publication must require `READY_TO_PUBLISH` and revalidate current W06 evidence immediately before activation.
4. Invalid transitions are rejected; repeated valid transition requests are idempotent.
5. Pause/withdraw/revoke behavior and its effect on new purchases versus existing grants must be explicitly defined.

### Acceptance tests

- Every allowed transition succeeds once and is idempotent on retry.
- Every forbidden transition is rejected.
- W01 and W07 agree on accepted states.
- A rights decision revoked between review and publish prevents activation.

## 8. P1 — API inventory, OpenAPI, Worker routes, and App client alignment

The reviewed API inventory included `POST /v1/commerce/article-offers/{offerId}/publish`, while Contract 314/OpenAPI/App client used the creator route `POST /v1/creator/article-offers/{offerId}/publish`. The reviewed branch did not show a matching Worker route for the extra commerce path.

### Required behavior

- Keep one canonical public route unless a second route is intentionally implemented and contracted.
- Align API inventory, OpenAPI, W01 route registration, generated/client types, App API wrapper, and route tests.
- Remove stale/phantom inventory entries.
- Keep incomplete endpoints marked partial; do not mark them complete based only on documentation.

### Acceptance tests

- Contract route inventory has no unimplemented route.
- Every contracted route has a route-level test and an OpenAPI operation.
- App calls the canonical route and handles documented errors.

## 9. P1 — Payment, order, and entitlement are a recoverable cross-domain saga

The order/payment facts and entitlement grants live in separate domains/stores. They cannot be treated as one atomic database transaction.

The reviewed code includes useful foundations: single-article item parsing, grant creation after successful payment, deterministic grant identity/idempotency, and full-refund/full-dispute revocation paths. Preserve these implementations where correct. Do not overstate them as a complete lifecycle.

### Required failure handling

- Payment succeeds but grant creation fails.
- Grant is created but webhook/event acknowledgement fails.
- Same webhook is delivered concurrently or repeatedly.
- Full refund succeeds but grant revocation fails.
- Dispute outcome is reversed or updated.
- Rights are revoked while a grant is active.
- Event delivery is delayed, duplicated, or permanently fails.

### Required controls

1. Stable provider event IDs and idempotency keys with unique constraints.
2. Durable processing state and retry policy.
3. Reconciliation job/process that can discover and repair incomplete order↔grant states.
4. Dead-letter visibility and safe replay with audit trail.
5. No duplicate grants, duplicate refunds, or silent permanent loss of entitlement updates.
6. Define partial-refund behavior explicitly; if unsupported, reject or route it to a controlled manual process rather than leaving ambiguous entitlement behavior.

### Acceptance tests

Use failure injection and concurrent duplicate webhook delivery. Demonstrate recovery after process interruption at each boundary.

## 10. P1 — Required end-to-end verification

Add a reproducible integration/E2E scenario covering:

1. Creator creates a single-article offer.
2. Creator submits rights evidence.
3. W06 reviews and approves the applicable territory.
4. Offer transitions to READY_TO_PUBLISH and is published.
5. Buyer is admitted for the market and sees the correct price/tax.
6. Buyer creates an order and completes the payment flow.
7. Provider webhook is processed idempotently.
8. W07 grants the entitlement.
9. W03 serves the protected article body/media only after a valid decision.
10. Full refund and dispute paths update the grant correctly.
11. W06 rights revocation blocks access immediately.
12. Retry/replay/reconciliation repairs injected partial failures.

At least the critical cross-worker tests must exercise real service-binding boundaries or a production-equivalent integration harness. A set of isolated unit tests is not sufficient evidence.

## 11. P2 — D1-03 migration evidence clarity

The reviewed PR adds shared migration governance and local PostgreSQL migration rehearsal. Preserve the useful safeguards. The review did not establish that production Neon DDL was run or that Cloudflare D1 was restored; do not claim either.

The evidence package must distinguish:

- historical shared migration review;
- current PR-head independent review;
- local PostgreSQL rehearsal result;
- production remote-apply status;
- explicit prohibition/approval state for remote apply.

Any stored `reviewedMainCommit` or `verifiedHeadSha` must match the evidence it claims to validate. A historical pass must not appear as a pass for the current moving PR head. Keep remote apply blocked unless separately authorized and independently reviewed.

## 12. P2 — App delivery boundary

The reviewed App changes primarily add API wrappers. That is useful backend integration work, but it is not a complete user-facing purchase feature.

Track the remaining UX separately, including:
- creator offer creation/editing and pricing;
- rights evidence submission and review status;
- publish/pause and offer management;
- buyer purchase confirmation and payment result;
- owned-article access/reading state;
- order history and refund/support entry points.

If PR #2457 is intentionally backend-only, state that boundary clearly and link the follow-up App delivery contract. Do not claim App purchase UX is complete.

## 13. Scope control and ownership

To prevent this PR from becoming an unbounded monetization rewrite:

1. Keep PR #2457 limited to the Phase 4 single-article slice.
2. Do not pull all Contract 313 product types into this PR.
3. Do not create another Worker or database for these fixes unless an architecture decision explicitly proves the existing W01/W03/W06/W07/W10 boundaries cannot satisfy the contract.
4. Do not modify Payload CMS core or Better Auth core.
5. Do not run production schema changes or remote migration apply as part of this remediation without explicit authorization.
6. Keep unrelated cleanup and future UI work out of the blocking patch.

## 14. Required response from the PR author

For each finding, reply with:

- status: `OPEN`, `IN_PROGRESS`, `BLOCKED`, `FIXED`, `VERIFIED`, or `NOT_APPLICABLE_WITH_EVIDENCE`;
- exact files/functions changed;
- commit SHA containing the fix;
- tests added or run and their results;
- remaining limitations;
- evidence link(s).

A statement such as “covered by tests” without test names, commands, and results is not sufficient.

## 15. Merge/admission gate

PR #2457 is not ready for merge/admission until:

- P0 rights enforcement is fixed and verified;
- PAY-002 production admission is either completed with evidence or the release is explicitly constrained so no production payment can proceed;
- territory model and order snapshot comply with Contract 314;
- lifecycle and API contract mismatches are resolved;
- cross-domain failure/retry behavior is tested;
- current-head CI is green;
- independent review is completed against the final immutable head SHA;
- migration evidence accurately identifies the reviewed head and keeps remote apply blocked unless separately approved.

**Final rule:** a green CI run on an older head, a local migration rehearsal, a happy-path purchase test, or a historical review record cannot independently satisfy this gate.
