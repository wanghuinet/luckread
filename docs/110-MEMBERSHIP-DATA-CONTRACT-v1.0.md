# LuckRead Membership Data Contract v1.0

**状态：DATA-CONTRACT-COMPLETE / CONTRACT-READY / IMPLEMENTATION PENDING**

## 1. Authoritative Entities

```text
MembershipPlan
Subscription
EntitlementGrant
MembershipPolicy
```

## 2. MembershipPlan

Required:

```text
planId
ownerType
ownerId
version
name
tier
billingInterval
status
visibility
createdAt
updatedAt
```

`planId + version` uniquely identifies a plan definition.

## 3. Subscription

Required:

```text
subscriptionId
subscriberId
planId
planVersion
status
startedAt
currentPeriodStart
currentPeriodEnd
cancelAt
createdAt
updatedAt
```

A subscription has one authoritative current status. Historical transitions are append-only or auditable state changes.

## 4. Entitlement Grant

A Grant is an independently traceable authorization record. It is not synonymous with a Subscription and may originate from a subscription, lifetime order, single-content/package order, gift redemption, group-seat assignment, free/trial entitlement, or a time-limited admin/support complimentary grant.

Required fields:

```text
grantId
subjectId
beneficiaryId
ownerType
ownerId
sourceType
sourceId
planId / offerId (nullable where not applicable)
sourceVersion (nullable where not applicable)
entitlementKey
resourceScopeType
resourceScopeId
effectiveAt
expiresAt (nullable only for source types whose approved policy permits no expiry)
status
grantReason
revokeReason (nullable)
version
idempotencyKey
correlationId
createdAt
updatedAt
```

Supported source types must include `SUBSCRIPTION`, `LIFETIME_PURCHASE`, `SINGLE_CONTENT_PURCHASE`, `COLLECTION_PURCHASE`, `GIFT_REDEMPTION`, `GROUP_SEAT`, `FREE_TRIAL`, and `ADMIN_COMPLIMENTARY`. The implementation must retain the source transaction/reference and immutable source version where applicable.

Supported lifecycle states: `PENDING`, `ACTIVE`, `SUSPENDED`, `EXPIRED`, `REVOKED`, `REFUNDED`. State transitions must be source-scoped, idempotent and auditable. A single source may produce multiple grants for different entitlement keys/scopes; a grant identity must not collide across beneficiaries or scopes.

Subscription is one grant source, not the entitlement authority itself. A valid subscription lifecycle may create, suspend, resume, expire or revoke only its own source grants. Revoking one source must never remove another still-valid source grant. Current access is evaluated over all applicable grants and policy; do not collapse the result into a persisted boolean `isMember`.

`ADMIN_COMPLIMENTARY` grants MUST have a finite `expiresAt`; indefinite support grants are not permitted by this contract. Grant/revoke actions require authorized server-side actors, a reason, idempotency, and W06 audit. Clients cannot create, extend, revoke or mutate grants.

## 5. Privacy / Retention

- subscriber identifiers are private by default;
- public creator member counts are projections;
- payment details are never stored in membership records unless strictly required as opaque provider references;
- audit-required lifecycle history follows platform retention policy;
- deleted users do not cause invalid financial records to be deleted.

## 6. Rebuild / Recovery

```text
Subscription state
→ entitlement rebuild
→ cache rebuild
→ creator/member projections rebuild
```

Grant rows and source facts are authoritative; caches and projections must be reconstructable without treating them as authority. Rebuild must be deterministic and must not resurrect revoked/refunded/expired source grants.

## 7. Consistency

Unique keys must prevent duplicate source grants for the same source, beneficiary, entitlement key and resource scope. Grant writes use source-scoped idempotency and expected-version checks. Active-subscription uniqueness remains governed by its explicit unresolved product policy and must not be invented by schema code.

## 8. Creator Offer Pricing (Phase 2 change control)

A MembershipPlan version MUST retain its immutable pricing definition:

- `priceMode`: `FIXED` or `FLEXIBLE`.
- FIXED: `priceMinor` is the sole authoritative unit price; flexible range fields are absent.
- FLEXIBLE: `minimumPriceMinor`, `suggestedPriceMinor`, and `maximumPriceMinor` are required integer minor-unit values with `1 <= minimum <= suggested <= maximum <= 2147483647`. `priceMinor` is not an alternative buyer-selected price.
- Historical rows without `priceMode` are interpreted as FIXED and retain their existing `priceMinor`; no historical snapshot is rewritten.
- All fields are scoped to `planId + planVersion`. A revision creates a new immutable version; existing subscriptions and orders continue to reference their accepted version.

A MembershipPlan version MUST also retain its immutable offer definition:

- `offerKind`: `STANDARD` or `FOUNDING`; legacy omission means STANDARD.
- STANDARD requires `foundingCapacity = null`.
- FOUNDING requires a positive integer `foundingCapacity` and either (a) a positive FIXED `priceMinor`, or (b) FLEXIBLE integer minor-unit bounds satisfying `1 <= minimumPriceMinor <= suggestedPriceMinor <= maximumPriceMinor <= 2147483647`, with `priceMinor` absent/null. The same pricing-mode invariants above apply to STANDARD and FOUNDING offers.
- The first FOUNDING version establishes the lifetime capacity for that plan. Every later version MUST remain FOUNDING and preserve the exact same capacity. Application validation and a PostgreSQL BEFORE INSERT guard enforce this rule; a plan cannot reset seats by publishing a new version.
- Capacity is counted across all plan versions of the same plan.

W07's `membership_founding_reservations` table is the authoritative mutable operational state. It records reservation ID, plan/version, subscriber, idempotency key, optional finance-domain order reference, state (`HELD`, `COMMITTED`, `RELEASED`, `EXPIRED`), expiry, and lifecycle timestamps/reason. The reservation references an existing immutable plan version in the same W07 Neon membership database. A separate append-only payment-event identity row records the verified provider event used to commit a seat.

Capacity decisions MUST serialize on the parent plan row and count authoritative reservation rows, never caches or analytics projections. A hold lasts at most 15 minutes; an expired hold is not released merely because its clock elapsed. After a five-minute reconciliation grace period, W07 releases it only when the W07 finance database proves there is no payment attempt or every payment attempt is terminally unpaid. Any succeeded, unknown or nonterminal payment retains the hold. Payment-intent creation rechecks the hold after persisting its finance attempt.

Payment/Order records remain in the existing W07 finance-database authority. No cross-database foreign key or distributed transaction is introduced. W07 creates the Neon membership hold before the finance-database order write, places the reservation ID in the immutable order-line snapshot, then attaches the order reference. A verified signed success event plus finance-authoritative successful payment/order and the matching order snapshot commits the hold before membership fulfillment. Retries repair interrupted steps; no buyer-supplied reservation ID or capacity is trusted.

Unpaid expired/failed reservations may be released only under the finance-confirmed reconciliation rules above. **A committed founding seat is permanently consumed**: refund, chargeback, subscription cancellation/termination, creator suspension or account closure MUST NOT restore or release that capacity. The committed reservation remains an immutable capacity-consumption fact.

Refund/chargeback entitlement effects are scoped to the exact originating order/source. W07 MUST identify the order-line/source grant relationship and adjust only grants created by that source; it MUST NOT revoke another active grant for the same beneficiary, creator, entitlement key or resource. If exact source linkage or the authoritative grant lifecycle is unavailable, the refund fact remains durable and its receipt remains `RECONCILIATION_REQUIRED`; the runtime MUST NOT report full fulfillment or perform a broad entitlement revoke. Grant mutation remains owned by the approved membership entitlement authority, not by the finance webhook.

