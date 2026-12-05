# LuckRead Phase 4 — Single-Article Commerce Contract v1.0

**Status: CONTRACTED / IMPLEMENTATION-IN-PROGRESS / PRODUCTION-ADMISSION-BLOCKED**

## 1. Scope

This contract defines the first vertical slice of Phase 4 in `docs/313-CREATOR-COMMERCIAL-ENTITLEMENT-PLATFORM-MASTER-EXECUTION-CONTRACT-v1.0.md`: one creator-owned long-form article sold once to one buyer.

Included:
- creator article-sale Offer creation, revision, publication and suspension;
- current W03 content-owner binding and W06 commercial-rights approval;
- immutable W07 order-line offer/price/rights snapshot;
- trusted payment confirmation and idempotent fulfillment;
- W07 `SINGLE_CONTENT_PURCHASE` Grant;
- W03 body and protected-media authorization;
- source-level refund, chargeback, rights-revocation and content-withdrawal handling.

Excluded from this slice: paid video, bundles/courses, coupons, trials, gifts, group seats, marketplace/IP portfolio onboarding, enterprise licensing, creator payout/settlement UI, and production payment activation. These remain later Phase 4 work or other contract scope.

## 2. Authority and trust boundaries

| Concern | Authority | Rule |
|---|---|---|
| Canonical article identity, creator ownership, article version and protected body/media references | W03 | W03 resolves and returns canonical content owner/version. Client-supplied owner is never authoritative. |
| Commercial rights facts, evidence review, approval, dispute and revocation | W06 | W06 is the rights decision authority. Creator self-declaration or account ownership is not approval. |
| Offer, authoritative price, order, payment association and Grant source | W07 | W07 never trusts client price, payment status, owner ID or grant state. |
| Public API and principal derivation | W01 | APP/H5/PC call W01 only. |
| Entitlement access decision | W03 | W03 remains final content authority and checks current content/publication/media policy. For a purchase Grant, W03 calls W07; W07 validates the Grant and the current W06 rights decision through the existing W06 service binding. |
| Async propagation/retry | Existing W10 Queue | Reuse existing Queue and bindings; no new Worker, Queue, Service Binding or database. |

W06 must use its existing W01 transport for user/admin requests and existing W07 service transport for the private verification endpoint. W07 must call W06 through the existing W06 service binding; no cross-domain database reads.

## 3. Rights decision for an article sale

A rights request is bound to:
- canonical W03 `contentId`, `creatorId`, and `contentVersion`;
- `commercialUse = SINGLE_ARTICLE_SALE`;
- right basis: `OWNERSHIP`, `EXCLUSIVE_RIGHTS`, `NON_EXCLUSIVE_RIGHTS`, `AGENCY_AUTHORITY`, or `CONTRACTUAL_AUTHORITY`;
- explicit territory (`WORLDWIDE` or a normalized market/country code);
- `effectiveAt` and optional `expiresAt`;
- source evidence references and evidence classification;
- immutable review decision ID/version, reviewer, reason and decision evidence.

The creator may submit claims and evidence references but cannot set verification status or approve a claim. A separately authorized W06 reviewer must review the evidence and issue an append-only decision. The applicant cannot review their own request. An approval must have reviewable evidence references; evidence strings alone never cause approval.

W07 sale admission requires an exact current W06 decision matching content, creator, content version, commercial use, territory and decision ID. The decision must be APPROVED, effective at the order admission time, not expired, not superseded, not disputed and not revoked. `WORLDWIDE` may satisfy a specific buyer market; a country-scoped approval may satisfy only that exact market. Unknown, stale or unavailable W06 decisions fail closed.

W03 must not infer legal rights from creator ownership. Rights approval does not replace W03 content ownership checks.

## 4. Offer lifecycle and API contract

Public routes are exposed only through W01:
- `POST /v1/creator/articles/{contentId}/offers` — create a draft article-sale offer;
- `PATCH /v1/creator/article-offers/{offerId}` — revise draft terms with expected version;
- `POST /v1/creator/article-offers/{offerId}/submit-rights` — submit the linked rights request;
- `POST /v1/creator/article-offers/{offerId}/publish` — publish only after W03 owner, W06 rights, W07 market/tax/pricing and PAY-002 admission checks;
- `POST /v1/creator/article-offers/{offerId}/suspend` — stop new sales;
- `GET /v1/article-offers/{offerId}` — public offer view with only permitted preview and sale terms.

Offer states: `DRAFT → RIGHTS_PENDING → READY_TO_PUBLISH → ACTIVE`; terminal/exception states include `SUSPENDED`, `REJECTED`, `EXPIRED`, `REVOKED`, and `WITHDRAWN`. State transitions require authentication, creator scope, expected version, idempotency key, request/correlation IDs, stable error codes and audit.

The public request may contain content ID, proposed price, currency, territory selection and evidence references. It must not contain authoritative creator ID, approved rights state, tax amount, final price, payment state or entitlement state.

For one-off article sales, W07 must resolve the exact W06 jurisdiction policy `productType = PAID_ARTICLE` and `transactionType = INITIAL`, backed by an approved `DIGITAL_GOODS` seller qualification for the creator and buyer market. A `MEMBERSHIP` or `SUBSCRIPTION` policy/qualification must never satisfy article-sale admission. The immutable order snapshot records the admitted product type and buyer-market declaration; missing, stale or mismatched seller, tax, PSP or policy evidence fails closed. Territory coverage is hierarchical: an exact territory, its parent country, or `WORLDWIDE` may authorize the buyer market; a sub-market authorization never expands to its parent country or sibling markets. W06 must evaluate the buyer's actual market code and return that exact code in the verification result. The buyer market itself is resolved by W01 from trusted Cloudflare edge geolocation (country and supported region when available); a client-supplied market code is only an assertion and must match the edge-resolved value. If trusted edge geolocation is unavailable or the assertion mismatches, checkout fails closed. The immutable snapshot records `EDGE_GEOLOCATION` / `SERVER_RESOLVED`, never `BUYER_DECLARATION` / `DECLARED_UNVERIFIED`.

## 5. Data contract

W07 owns:
- ArticleOffer and immutable ArticleOfferVersion;
- price decision reference and immutable price/currency/tax snapshot;
- order line with `itemType = SINGLE_ARTICLE`, canonical content ID, content version, offer ID/version and immutable snapshot;
- payment-to-order association;
- Grant source reference and fulfillment state.

W06 owns:
- ArticleCommercialRightsRequest;
- append-only ArticleCommercialRightsDecision;
- idempotency records and review audit references.

W03 owns article/content/media facts and access decisions. W06/W07 must not create duplicate content or entitlement authority. Cross-domain identifiers remain opaque references; do not add cross-domain foreign keys.

Price snapshots use integer minor units and ISO currency. The client cannot set the amount charged. One order has one currency. Offer version and price decision reference are immutable after order creation.

### 5.1 W07 storage-domain boundary

The ArticleOffer catalogue and immutable ArticleOfferVersion records are W07 product/offer authority and belong in the existing D1-01 Neon database, following the established W07 membership-plan catalogue/version ownership pattern. They must not be stored in W03 content tables, W06 rights tables, or the D1-04 financial order tables.

D1-01 ArticleOffer records contain only W07-owned commercial terms and opaque references to W03 content identity/version and W06 rights decisions. They must not add cross-domain foreign keys or query W03/W06 databases directly. W07 obtains canonical ownership/content-version and current rights decisions through the existing authenticated W03/W06 service boundaries.

D1-04 remains the authority for Order, immutable OrderLine, payment association, refunds and financial facts. At order admission, W07 resolves the active ArticleOffer and creates the immutable D1-04 OrderLine snapshot containing the exact offer/version, canonical content/creator/version, rights decision/version, territory, seller-of-record, price decision, currency, amount and tax references. The D1-01 offer and D1-04 order are not updated in a cross-database transaction; the order snapshot is the durable purchase-time record.

The D1-01 schema change must be delivered as a versioned W07-owned PostgreSQL migration with a source template/generator, manifest registration, checksum and isolated PostgreSQL rehearsal. It must not be remotely applied or added to production migration execution without separate authorization. Until the migration and exact-commit runtime tests are admitted, ArticleOffer persistence and order resolution remain unavailable and fail closed.

## 6. Order and fulfillment contract

Order creation is admitted only after:
1. W03 resolves the canonical article owner and exact content version;
2. W06 confirms the current article-sale rights decision for the buyer market and order time;
3. W07 confirms the offer is ACTIVE and its current version is purchasable;
4. the existing PAY-002 order API admission and authoritative pricing/tax/market admission are GREEN.

The order line snapshot includes:
`offerId`, `offerVersion`, `contentId`, `creatorId`, `contentVersion`, `rightsDecisionId`, `rightsDecisionVersion`, `territory`, `commercialUse`, `priceDecisionRef`, `currency`, `unitAmountMinor`, `quantity=1`, `taxSnapshotRef`, and `sellerOfRecord`.

Payment success is accepted only from the existing signed provider webhook verification path. Fulfillment must atomically/idempotently bind the verified payment to the exact order and create one W07 Grant with source type `SINGLE_CONTENT_PURCHASE`, source order/payment/order-line IDs, content scope and content version. Duplicate or reordered callbacks cannot create another Grant or alter the immutable snapshot. Payment failure/cancel/expiry never grants access.

## 7. Refund, dispute, revocation and withdrawal

- Full refund or lost chargeback revokes only the Grant sourced from the affected order line; other valid grants remain untouched.
- Partial refund follows the explicit order-line refund policy; it must not silently revoke the entire purchase if no such policy exists.
- W06 rights revocation, dispute or expiry blocks new sales immediately and emits a versioned, idempotent rights-change fact through existing async infrastructure.
- W07 validates current rights during purchase-access decisions through W06's internal service endpoint and reconciles affected purchase Grants against the exact rights decision/source.
- W03 denies affected content/body/media access when its content policy or W07's rights-enriched purchase decision denies access; W03 does not query W06 directly.
- Content deletion, moderation withdrawal and rights revocation remain distinct causes and retain separate audit/source references.
- Historical orders, payment facts and Grant history are not deleted or rewritten. Corrections use append-only decisions and source-level revocation.

No stale cache may authorize a revoked/expired decision. If the current W06 decision cannot be checked, new sale admission and protected access fail closed according to the rights safety policy.

## 8. Event contract

Events use the existing canonical envelope and W10 delivery/retry/DLQ/replay mechanisms:
- `article_offer.created`, `article_offer.revised`, `article_offer.published`, `article_offer.suspended`;
- `article_rights.submitted`, `article_rights.approved`, `article_rights.rejected`, `article_rights.disputed`, `article_rights.revoked`, `article_rights.expired`;
- `single_article_order.created`, `single_article_payment.succeeded`, `single_article_purchase.fulfilled`;
- `single_article_purchase.refunded`, `single_article_purchase.disputed`, `single_article_purchase.access_revoked`.

Each event includes event ID, schema version, occurred/effective time, aggregate ID/version, actor/authority reference, request/correlation/causation IDs and idempotency key. Event delivery is at-least-once; consumers must be idempotent.

## 9. Permission contract

- Buyer: `order.create` and `order.read` only for their own orders.
- Creator: `article.offer.manage` and `article.rights.submit` only for content W03 confirms they own.
- W06 rights reviewer: `rights.article.review` and `rights.article.revoke`, with platform scope, required reviewer layer, separation of duties and audit.
- W07 service: `rights.article.verify` only through authenticated W07 service transport.
- W03 service: `content.purchase.authorize` only through existing W03/W07 service boundary.
- Support/admin grants or revocations require separate permission, bounded scope, reason, expiry and append-only audit.

## 10. Mandatory tests and evidence

Success: draft/create/revise, rights approval, offer publication, order snapshot, signed payment success, one Grant, body and media unlock.

Negative/security: wrong creator, wrong content/version, unreviewed/self-approved rights, missing/expired/revoked rights, wrong territory, inactive offer, client price tampering, unauthorized API, IDOR, W07 caller spoofing, unverified webhook, payment failure, cross-buyer access, protected body/media URL leakage.

Reliability: same-key replay, same key/different payload, duplicate and reordered webhook, concurrent order/fulfillment, DB outage, W06 unavailable, W10 retry/DLQ/replay, refund/chargeback, rights revocation after purchase, content withdrawal and cache invalidation.

Evidence must bind exact main/base/head SHA, migration checksum, test command, CI run, environment and result. `SKIPPED`, `NOT RUN`, `UNKNOWN` and mocked-only results are not PASS.

## 11. Stop / production boundary

- Do not publish or sell an article without current W06 rights approval.
- Do not bypass PAY-002, pricing/tax/market admission or provider capability checks.
- Do not enable demo pricing to simulate production sale.
- Do not execute remote Neon DDL, production payment/refund, production market activation or deployment without separate explicit release authorization.
- No new Worker, DB, Queue, Service Binding, Payload Core modification or frontend database access.

**Phase 4 single-article slice remains incomplete until runtime, persistence, tests, CI and evidence satisfy this contract.**
