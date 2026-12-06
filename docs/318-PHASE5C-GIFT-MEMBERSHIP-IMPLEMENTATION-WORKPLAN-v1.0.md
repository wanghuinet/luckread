# LuckRead Phase 5C — Gift Membership Implementation Workplan v1.0

**Status:** CONTRACTED / MAPPING-BLOCKED / IMPLEMENTATION-NOT-AUTHORIZED  
**Parent contract:** `docs/316-PHASE5-RETENTION-PROMOTION-CONTRACT-v1.0.md`  
**Canonical feature:** `MON-012` — gift membership  
**Existing mapping batch:** `contracts/alignment/mapping-batches/MON-012-gift-membership-real-evidence-reconciliation.v1.md`  
**Owners:** W01 public API; W07 order, gift and entitlement runtime; W02 authenticated principal; W06 audit; W10 existing notification delivery.

> This workplan is a delivery and acceptance plan. It does not grant implementation authorization, create a new payment/entitlement authority, or authorize production operations.

## 1. Delivery objective

Deliver a one-time creator membership gift that can be purchased by one authenticated sender, securely shared, claimed once by a different authenticated recipient, and fulfilled through the existing W07 entitlement Grant authority.

V1 follows the exact product constraints in the parent contract:
- one fixed-price, active, public creator membership plan version;
- MONTHLY or YEARLY duration only;
- no flexible-price, founding, lifetime, single-article, group-seat, multi-quantity or gift-of-gift;
- one purchase creates one issued gift, not a sender subscription or sender entitlement;
- the 30-day claim window starts at confirmed payment;
- the gifted membership period starts at successful claim and lasts exactly one billing interval;
- the gift never auto-renews and never uses the sender's payment mandate.

## 2. Authority and topology

| Concern | Authority | Boundary |
|---|---|---|
| Public APP/H5/PC API | W01 | All clients call W01; no direct Worker or database access |
| Authenticated sender/recipient | W02 | Derive principal from verified session; never trust body-supplied user IDs |
| Plan and gift lifecycle | W07 / existing D1-01 Neon membership database | Gift record, claim token digest, state and reconciliation |
| Order/payment/refund facts | W07 / existing D1-04 Neon finance database | Existing order, payment, signed webhook and refund authority |
| Entitlement fulfillment | W07 / existing unified Grant tables | Exactly one source-scoped `GIFT_REDEMPTION` Grant |
| Audit and policy decision | W06 | Existing audit boundary; durable acknowledgement before protected mutations |
| Notification delivery | W10 / existing notification owner | Existing delivery mechanism; delivery failure never rolls back purchase or claim |
| Content authorization | W03 | Existing Grant-derived content authorization path |

No new Worker, Neon database, Queue, Service Binding, payment provider, Payload CMS collection or parallel entitlement table is permitted. No cross-database foreign keys or distributed transactions are introduced.

## 3. End-to-end lifecycle

### 3.1 Purchase and issue

1. W01 accepts a gift purchase request containing only the selected plan reference/version and idempotency key.
2. W07 reloads the canonical plan version and verifies fixed price, active/public status, creator ownership, MONTHLY/YEARLY interval and market/product admission.
3. W07 creates the normal finance-owned order through the existing D1-04 order path. The immutable order snapshot must identify the exact gift product, plan/version, seller/creator, amount, currency, billing interval, non-renewing policy and 30-day claim policy version.
4. A client cannot submit or override price, currency, tax, seller, duration, recipient or entitlement state.
5. W07 creates one gift purchase intent in `PENDING_PAYMENT` and binds it to the finance order. After a verified signed payment-success event is durably committed, W07 transitions that same record to `ISSUED`. Payment retries and webhook replays must converge on the same gift.
6. Gift issue does not create a subscription or Grant for the sender.
7. During purchase-intent creation, W07 generates a cryptographically random high-entropy claim token, persists only its one-way digest and token version, and returns the raw token once in the initial purchase response. The token is not claimable until the gift reaches `ISSUED`. Never place the raw token in logs, analytics, traces, audit payloads or notification event bodies.
8. W06 audit evidence is required for the protected issue transition. W10 notification is best-effort and idempotent.

### 3.2 Claim and recipient binding

1. The recipient submits the token through W01 while authenticated.
2. W01 forwards the token and idempotency metadata; W07 derives the recipient from the authenticated W02 principal.
3. W07 hashes the token, resolves the gift without revealing whether a token belongs to another creator or user, and validates state, expiry, refund status, plan/version and claim eligibility.
4. Self-redemption is rejected. Sender-supplied recipient IDs are ignored/rejected.
5. Claim is a single atomic state transition with expected-version/CAS and a uniqueness guarantee. Concurrent claim attempts have one winner.
6. A retry by the same authenticated recipient and same semantic request returns the original result. A different recipient receives a generic conflict without disclosing the winner's identity.
7. The successful claim binds one immutable beneficiary and transitions the gift to `CLAIMED`.
8. W07 creates exactly one `GIFT_REDEMPTION` Grant through the existing `createEntitlementGrant` authority:
   - `sourceId` = gift record ID;
   - beneficiary = authenticated recipient;
   - creator scope = exact creator;
   - plan ID and exact plan version = purchased snapshot;
   - effective time = successful claim time;
   - expiry = one exact MONTHLY/YEARLY interval from claim time;
   - finite expiry is mandatory.
9. Gift claim and Grant creation must be recoverable and idempotent. A crash between the gift transition and Grant creation must be repaired by W07 reconciliation, not by issuing a second gift or Grant.

### 3.3 Expiry

- Claim deadline is exactly 30 days after confirmed payment, calculated and stored by W07.
- A clock comparison alone does not authorize state mutation. W07's expiry transition must use expected-version/CAS and W06 audit evidence.
- Expired gifts cannot be claimed; expired tokens cannot be reactivated.
- The expiry reconciler is bounded, idempotent and uses existing W07 execution facilities; no new Queue or always-on polling service is introduced.
- Expiry of a gift and expiry of its Grant are distinct facts. A claimed gift's Grant expires at the exact one-interval end time.

### 3.4 Refund, chargeback and revocation

- Before claim: a finance-authoritative full refund or lost chargeback atomically blocks further claim through a durable cross-domain reconciliation state. A timeout, client cancellation or unverified provider status cannot release/restore gift state.
- After claim: the sender has no self-service refund or revoke control. A verified full refund, lost chargeback or policy revocation affects only the exact `GIFT_REDEMPTION` Grant created by that gift.
- No operation may revoke another subscription, another gift, or another Grant for the same beneficiary/creator.
- If the exact source Grant cannot be identified, retain the finance fact and return/record `RECONCILIATION_REQUIRED`; never perform a broad beneficiary/creator revoke.
- Partial refunds follow the existing finance policy and do not create partial gift duration in V1.

## 4. Security and abuse controls

- Token: cryptographically secure random bytes with at least 256 bits of entropy; encode for transport; store only a keyed or one-way digest using the repository's approved secret/hash design.
- Never log raw token, token-derived URL, full recipient identity, or private recipient activity.
- Constant-shape errors for unknown, expired, already-claimed and ineligible tokens where disclosure could enable enumeration.
- Apply bounded per-account, per-IP/device and per-token-digest claim-attempt limits using existing rate/abuse controls; do not introduce a new Redis/DO/database solely for gifts.
- Bind claim to the authenticated account at the winning atomic transaction; reject self-gift, replay, cross-account re-claim and token substitution.
- Sender can see gift status and timestamps only; sender cannot read recipient profile-private fields, reading activity, subscriptions, payment data or account identifiers.
- Gift code is a bearer secret until claim; after claim it is unusable, and sender-facing read APIs never return it again. Exact purchase idempotency replays return gift/order status but never re-disclose the raw token. If the sender lost the initial response, a dedicated audited token-rotation action may invalidate the prior digest, increment token version and reveal a replacement token exactly once; token rotation is allowed only while unclaimed and before expiry.
- Audit event payloads carry gift ID, action, actor class, state/version, order reference and correlation ID, never raw token.

## 5. API / DTO / schema reconciliation

The parent contract's API paths are proposals until they are registered in the canonical API inventory and OpenAPI operation policy. This workplan intentionally does not invent operation IDs or DTO IDs.

The mapping activity must discover or register, through canonical governance:
- sender: create gift purchase (one-time token reveal in the initial response), list/read own gift status, rotate/reveal a replacement token exactly once if the initial response was lost;
- recipient: claim gift, read own claimed gift status;
- internal W07: issue after signed payment success, reconcile claim/Grant, expire, process finance-authoritative refund/chargeback/revocation;
- DTOs: purchase request/result, sender status, recipient claim request/result, gift lifecycle event;
- permission/scope: sender-owned gift read; authenticated recipient claim; internal service-only issue/revoke;
- idempotency and concurrency: purchase, issue, claim, expiry and refund transitions.

All public endpoints must be implemented through W01 and represented in canonical OpenAPI, API inventory, operation policy and W01→W07 transport contract. APP/H5/PC use the same DTOs and semantics.

## 6. Data and persistence mapping requirements

The canonical mapping must identify the gift lifecycle entity and its fields before implementation. The gift record is expected to be owned by the existing W07 D1-01 membership authority, with a durable reference to the D1-04 finance order; no cross-database FK is allowed.

Required facts to map (field IDs must come from canonical registries, not be invented in this document):
- gift ID and immutable sender subject;
- creator owner, plan ID/version, billing interval, currency and amount snapshot;
- finance order ID and confirmed payment reference;
- policy version, issued timestamp and claim deadline;
- token digest and token version/key identifier where required;
- gift state and expected-version/CAS counter;
- immutable beneficiary binding and claim timestamp;
- resulting Grant ID/source linkage;
- refund/chargeback/revocation reconciliation status and reason;
- idempotency fingerprint, correlation ID and audit receipt references;
- created/updated timestamps.

Persistence requirements:
- unique order-to-gift issuance;
- unique token digest;
- one winning beneficiary per gift;
- unique gift-to-`GIFT_REDEMPTION` Grant source identity;
- append-only lifecycle events;
- transactional claim winner and Grant outbox/reconciliation marker in the existing D1-01 Neon database;
- explicit finance status evidence from existing D1-04, not client state;
- indexes for sender-owned status list, claim digest lookup, due expiry and finance reconciliation.

Do not add a Payload collection for gift authority. The Payload boundary remains the existing W01 API adapter and must not own gift lifecycle or entitlement facts.

## 7. Required test matrix

| Area | Required cases |
|---|---|
| Plan eligibility | fixed/public/active monthly and yearly pass; flexible/founding/lifetime/inactive/private/wrong-owner fail |
| Purchase | idempotent replay; changed-payload conflict; no sender Grant; no gift before signed success |
| Payment | invalid signature, wrong order/amount/currency, duplicate success, delayed success, unknown status |
| Token | raw token shown once; digest-only persistence; invalid/guessing attempts throttled; no token in logs/events |
| Claim | authenticated recipient succeeds; self-claim denied; unauthenticated denied; expired/unknown/claimed denied generically |
| Concurrency | two recipients race; one winner; same recipient retry stable; different recipient cannot rebind |
| Grant | exactly one finite Grant; exact source/beneficiary/creator/plan version; expiry equals one interval |
| Crash recovery | crash after claim CAS before Grant; Grant created before response lost; reconciliation converges once |
| Expiry | 30-day boundary, delayed reconciler, duplicate expiry, claim/expiry race |
| Refund/chargeback | pre-claim full refund blocks claim; post-claim exact Grant only; partial refund policy; lost dispute; unknown finance state retains hold |
| Isolation/privacy | sender cannot enumerate recipients; one account cannot see another account's gifts; no cross-account cache leakage |
| Cross-client | APP/H5/PC same DTO, same state, same error semantics and deep-link claim behavior |

PostgreSQL 18 integration tests must exercise real transactions, unique constraints, concurrent claim races, idempotency and crash-recovery reconciliation. Unit tests alone are insufficient.

## 8. Mapping admission gate

The current MON-012 batch is `BLOCKED_NOT_GREEN` and implementation authorization is `false`. Before gift runtime implementation begins, the mapping owner must:
1. reconcile MON-012 against the canonical feature inventory and capability graph;
2. register canonical API operations and DTO schemas in their authoritative registries;
3. register the gift lifecycle entity and field contract, and map the existing D1-01 persistence authority;
4. explicitly mark Payload as a non-authoritative adapter / not applicable for gift persistence;
5. map exact W01/W07/W02/W06/W10 code owners and transport boundaries;
6. register security, lifecycle and test contract references;
7. update the Mapping 0 evidence/mapping gate with real source references and a reviewed authorization decision;
8. run the mapping validators and required contract CI.

Do not change `Implementation authorization` to `true` by editing a status line alone. The gate must be supported by the canonical registry graph and successful validators.

## 9. Phase 5C exit criteria

5C can close only when all are true:
- MON-012 mapping gate explicitly admits implementation;
- purchase, issue, claim, expiry, refund and source-scoped revocation are implemented in existing W01/W07/W02/W06/W10 boundaries;
- all required tests in Section 7 pass on exact HEAD, including PostgreSQL 18 concurrency/recovery;
- APP/H5/PC share the canonical DTO and pass cross-client E2E;
- Evidence Registry records are current and reference exact tested commits/runs;
- no new Worker, database, Queue, payment provider or Payload CMS collection was added;
- production remains disabled until separate tax/market/PSP/finance admission is granted.

## 10. Current disposition

- Contract requirements: **DEFINED** by docs/316 and this workplan.
- Existing Grant authority: **REUSABLE PRIMITIVE FOUND**.
- Gift lifecycle runtime: **NOT IMPLEMENTED**.
- MON-012 mapping: **BLOCKED_NOT_GREEN**.
- Implementation authorization: **FALSE**.
- Phase 5: **OPEN**; 5B server merge does not close H5/PC acceptance, and 5C remains to be implemented and verified.

Next work is canonical MON-012 mapping admission, followed by one cohesive W01/W07 gift lifecycle implementation phase. No production operation is authorized by this workplan.


## 9. Terminal unpaid payment disposition

A finance order/payment that reaches an authoritative terminal unpaid status (`FAILED`, `CANCELLED` or `EXPIRED`) does not create a new gift lifecycle state. The gift record remains `PENDING_PAYMENT` for immutable history and idempotency reconciliation, while its separate normalized `financePaymentStatus` mirror is updated from D1-04. Such a gift is permanently non-claimable and cannot transition to `ISSUED`; its claim token remains unusable. Sender list/detail responses may display the normalized finance status, but never provider credentials or raw finance payloads.

A retry after terminal unpaid finality is a new purchase intent with a new D1-04 order, new gift ID and new idempotency key. The old intent is retained for audit/history and exact replay; it is not reopened. A late webhook may only issue a gift if D1-04's canonical order/payment state still authoritatively confirms a valid paid transition; a stale or contradictory provider notification cannot override terminal finance authority. This keeps the six gift lifecycle states unchanged and avoids inventing `PAYMENT_FAILED`/`CANCELLED` as gift lifecycle states.
