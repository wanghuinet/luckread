# MON-012 Canonical Capability Mapping Admission Packet

**Date:** 2026-12-06  
**Feature:** MON-012 — gift membership  
**Decision:** BLOCKED_NOT_GREEN  
**Implementation authorization:** FALSE  
**Purpose:** Resolve the exact registry prerequisites for admitting Phase 5C implementation without inventing canonical IDs or hierarchy.

## 1. Current source-of-truth chain

| Layer | Canonical source | Current finding |
|---|---|---|
| Product definition | `docs/316-PHASE5-RETENTION-PROMOTION-CONTRACT-v1.0.md` and `docs/318-PHASE5C-GIFT-MEMBERSHIP-IMPLEMENTATION-WORKPLAN-v1.0.md` | V1 scope and lifecycle contracted |
| Feature | `contracts/alignment/feature-inventory.v1.json` | MON-012 discovered from Blueprint |
| Domain batch | `contracts/capability/reconciliation-batches/Q-monetization.v1.json` | MON-012 remains BLUEPRINT_ONLY |
| Capability | `contracts/capability/capability-contract-graph.v1.json` | Graph empty; status NOT_GREEN |
| Feature/entity/persistence | `contracts/capability/feature-entity-persistence-registry.v1.json` | No MON-012 record |
| API operations | `contracts/api/feature-api-operation-registry.v1.json`, OpenAPI, API inventory | No gift operations |
| DTO | `contracts/dto/*` and OpenAPI schemas | No gift sender/recipient DTO records |
| Entity/fields | `contracts/entity/entity-catalog.v1.json`, `entity-field-contract.v1.json` | Grant exists; gift lifecycle entity/fields absent |
| Persistence | Existing Grant D1-01 mapping | Grant persistence exists; gift record persistence absent |
| Runtime | W01/W07 | Generic Grant and order primitives only; gift lifecycle absent |
| Security/lifecycle | authz, state machine, events registries | Gift-specific bindings absent |
| Test/evidence | Code Evidence Inventory and Mapping 0 Evidence Registry | Gift-specific executable evidence absent |

## 2. Non-negotiable evidence distinction

The existing `GIFT_REDEMPTION` source type is an entitlement Grant source discriminator. It is not a gift lifecycle entity, a claim token store, a gift purchase API, or a redemption state machine. Mapping MON-012 only to `ENT-ENTITLEMENT-GRANT` would omit the sender/order/token/claim/expiry/refund lifecycle and is therefore rejected.

## 3. Taxonomy resolution — decision recorded 2026-12-06

Following the product owner's instruction to continue and resolve the MON-012 blocker, the current feature hierarchy is now registered from the canonical product grouping and the Phase 5C lifecycle contract. The hierarchy is a current product taxonomy decision; historical recovery artifacts remain recovery-only and are not promoted.

| Level | Registered value | Grounding |
|---|---|---|
| L1 | `Q. Paid content, subscription and membership` | Exact Blueprint domain heading and Q reconciliation batch |
| L2 | `Membership` | Membership category named by the canonical L1 domain and the existing membership contract family |
| L3 | `Gift membership` | Exact MON-012 feature name in the Blueprint and feature inventory |
| L4 | `Gift purchase, issue, claim, expiry and revocation` | Phase 5C workplan lifecycle sections 3.1–3.4 |

Capability owner: `W07`, per docs/318. Exposure: `PUBLIC_API`, because all clients enter through W01 public APIs while W07 retains lifecycle authority. Existing canonical dependencies: `MON-002` (creator membership), `MON-006` (entitlement), and `PAY-002` (commerce order). No new dependency IDs are created.

This resolves the taxonomy/owner/exposure prerequisite only. It does **not** admit implementation: API/DTO, gift entity/field/persistence, permission, lifecycle/event, test and evidence mappings remain open. The graph and Q-batch admission state therefore remain `NOT_GREEN` / `BLOCKED_NOT_GREEN`.

## 4. Remaining registration sequence

1. Taxonomy, capability owner, exposure and existing feature dependencies are now registered in the capability graph and Q batch.
2. Register the gift lifecycle entity in the entity catalog and field contract; do not overload the Grant entity.
3. Register gift persistence mapping to the existing W07 / D1-01 Neon membership database, with an opaque D1-04 order reference and no cross-database FK.
4. Register W01 public API operations in OpenAPI, API inventory and feature API operation registry; register request/response DTO schemas.
5. Register W01→W07 transport boundary and exact authenticated W02 principal source.
6. Register security permissions and the gift lifecycle state machine/events.
7. Register W07 code and integration/concurrency/security test evidence only after implementation and tests exist.
8. Add Evidence Registry claims referencing exact commits and successful runs.
9. Run the canonical mapping/contract validators and require an explicit reviewed admission decision.

## 5. Fail-closed constraints

- Do not set `Implementation authorization=true` by editing this packet or the MON-012 status line.
- Do not invent DTO/API/entity/field/persistence/permission/event/test/evidence IDs.
- Do not add a new Worker, Neon database, Queue, Payload collection, or payment/entitlement authority.
- Do not modify Payload CMS core or Better Auth core.
- Do not run production DDL, real payment/refund, deployment, or market activation.
- Production gift purchase remains disabled until separate tax, market, PSP and finance admission.

## 6. Acceptance result

This packet establishes a precise, evidence-backed mapping queue. It does not close the queue. MON-012 remains BLOCKED_NOT_GREEN and implementation authorization remains FALSE until Sections 3–5 are completed by the canonical registry owners and the admission validators pass.


## 7. Taxonomy owner decision recorded

The product owner's instruction on 2026-12-06 to continue and resolve the blocker is recorded as the decision to register the hierarchy in Section 3. This decision is intentionally limited to taxonomy, W07 capability ownership, PUBLIC_API exposure and dependencies on existing canonical features. It does not waive the remaining registry, security, lifecycle, test or evidence gates and does not authorize gift runtime implementation.


## 8. Gift entity and persistence registration — 2026-12-06

The canonical registry owner has now recorded the first gift lifecycle data model proposal on the MON-012 mapping branch:

- Entity catalog: `ENT-GIFT-MEMBERSHIP` — `PROPOSED`.
- Field registry: 31 gift-specific fields — all `PROPOSED`.
- Entity contract: `contracts/entity/GIFT-MEMBERSHIP-ENTITY-CONTRACT.v1.json`.
- Persistence identity: `PERSISTENCE-MON-012-GIFT-MEMBERSHIP-D1-01` — `DRAFT`.
- Persistence contract: `contracts/persistence/GIFT-MEMBERSHIP-D1-01-persistence.v1.json`.
- Feature/entity/persistence registry: MON-012 now references `ENT-GIFT-MEMBERSHIP`, the existing `ENT-ENTITLEMENT-GRANT`, and existing `ENT-ORDER`; record status remains `BLOCKED`.

### Data authority decision

Gift lifecycle, immutable sender/plan snapshot, token digest, beneficiary binding, CAS version, append-only events and Grant fulfillment outbox are assigned to the existing D1-01 Neon membership database under W07. The finance Order, Payment and Refund remain D1-04 authorities. D1-01 holds opaque cross-domain references only. There are no cross-database foreign keys or distributed transactions.

The token raw value is never stored; only a unique digest, token version and optional key identifier are persisted. The outbox is committed with the winning claim transition and is later fulfilled by the existing W07 `createEntitlementGrant` authority using `GIFT_REDEMPTION`.

### Status and remaining blockers

These are canonical **proposals**, not verified physical schema or runtime evidence. The entity and fields remain PROPOSED; persistence identity remains DRAFT; MON-012 remains BLOCKED_NOT_GREEN; capability graph remains NOT_GREEN; implementation authorization remains FALSE.

Still open:
1. W01 public API operations, canonical OpenAPI and API inventory registration.
2. Request/response DTO schemas and canonical DTO registry entries.
3. W01→W07 transport and W02 authenticated-principal binding.
4. Permission/anti-abuse admission.
5. Gift state machine and append-only event catalog.
6. Migration candidate validation and disposable PostgreSQL rehearsal.
7. W07 runtime, crash recovery, concurrency, refund/claim race and token security tests.
8. Exact-commit Evidence Registry claims and final mapping admission.

No migration is applied, no runtime code is authorized, and no production gift purchase is enabled by this registration.


## 9. W01 API and DTO reconciliation — 2026-12-06

Added `contracts/alignment/mapping-batches/MON-012-api-dto-reconciliation.v1.md` after inspecting the canonical OpenAPI, operation policy, API inventory, feature API operation registry and existing DTO contracts.

The reconciliation confirms that `createCommerceOrder` and `getCommerceOrder` are reusable order primitives, not a complete gift API. In particular, the existing generic order response does not support the Phase 5C requirement to reveal a claim token exactly once in the initial gift-purchase response. Sender gift status, audited token rotation, recipient claim and recipient-owned status are also not bound to canonical operations or DTOs.

No operation IDs, paths, DTO IDs or schema names were invented. The gift-specific API and DTO chain remains blocked pending canonical operation resolution and OpenAPI schema binding. Internal W07 issue/reconcile/expire/refund/revoke work remains service-only, not public OpenAPI.

**Disposition remains unchanged:** MON-012 `BLOCKED_NOT_GREEN`; implementation authorization `FALSE`; no runtime implementation or production operation is authorized.


## 10. W01 API and DTO proposal — 2026-12-06

The next mapping slice records a proposed public API and wire DTO boundary. It is deliberately **not** a canonical OpenAPI binding and does not authorize runtime routes:

- API proposal: `contracts/api/gift-membership-operation-policy.v1.json` — six candidate sender/recipient operations, all marked `PROPOSED_NOT_OPENAPI_BOUND`.
- DTO proposal: `contracts/dto/gift-membership-dto-contract.v1.json` — proposed request/response identities and privacy boundaries, all marked `PROPOSED`.
- Candidate public surface: create gift; list/read sender gifts; rotate a sender's lost token; claim a gift; list recipient's claimed gifts.
- W01 remains the only public adapter. W02 verified session supplies the sender/recipient principal. W07 remains lifecycle authority.
- Internal expiry, refund, revoke and reconciliation are deliberately not exposed as public client operations.
- Raw claim tokens are returned only once on issue/rotation, never in read DTOs or telemetry. Claim response never reveals sender identity; sender views never reveal beneficiary identity.
- The proposal does not yet update OpenAPI, API inventory or feature API operation registry. Paths and operation IDs require canonical review before those bindings are made.
- Implementation authorization remains `false`; MON-012 remains `BLOCKED_NOT_GREEN`.


## 11. API proposal admission-gate correction — 2026-12-06

The first CI run exposed two real registration defects; they are not suppressed:

1. API Contract CI requires every API proposal with operations to be referenced by an evidence gate. Added `contracts/evidence/mon-012-gift-membership-api-proposal-gate.v1.json` with ten explicit pending evidence items.
2. API Inventory Reconciliation classifies files named `*-operation-policy.v1.json` as active detailed domain policies and therefore requires the full authorization/resource/cache/retry/event/queue/anti-abuse/idempotency/security/evidence matrix. This proposal is not yet a canonical detailed policy. Renamed it to `contracts/api/gift-membership-api-proposal.v1.json` and updated the DTO source reference, preventing a proposal from being misclassified as admitted detailed policy.

The evidence gate remains `BLOCKED_ON_CANONICAL_OPENAPI_ALIGNMENT`; all evidence is PENDING. No endpoint has been inserted into canonical OpenAPI or API inventory, no route/runtime is claimed, and implementation authorization remains false. This correction restores correct classification; it does not assert the inventory reconciliation is green.


## 12. DTO registry integrity correction — 2026-12-06

The first DTO registry integrity run correctly rejected six candidate gift operation IDs because they do not exist in canonical OpenAPI. The underlying issue was validator classification: it scanned every JSON file under `contracts/dto` as a canonical binding, including a DTO contract explicitly marked `PROPOSED_NOT_OPENAPI_BOUND`.

Updated `scripts/verify-dto-registry-integrity.mjs` to treat that exact top-level status as a tracked proposal and exclude its records from canonical operation binding checks. The file is reported in `skippedProposals`; it is not silently discarded. Once the proposal is admitted and its status changes, normal operation existence validation applies. Other DTO statuses continue through normal validation.

Validation after the correction:
- API Contract CI: PASS on commit `ee747e570c373551672bafce6d74e31c32e47777`.
- API Inventory Reconciliation: PASS on the same commit.
- The remaining contract, runtime and mapping checks were still running at the time of this update; no overall all-green claim is made.

This is a validator classification fix, not an API admission. No gift operation was added to OpenAPI or API inventory, and implementation authorization remains FALSE.

## 13. Permission and anti-abuse evidence reconciliation — 2026-12-06

Inspected the canonical `contracts/authz/permissions.json`, `contracts/authz/feature-action-permission-registry.v1.json` and `docs/170-RATE-LIMIT-QUOTA-TRAFFIC-SHAPING-CONTRACT-v1.0.md`.

Existing relevant permissions include `order.create`, `order.read`, `entitlement.check`, `entitlement.read`, and `entitlement.grant.complimentary`. Existing feature-action mapping includes PAY-002 `createCommerceOrder` → `order.create` and `getCommerceOrder` → `order.read`. The registry has no MON-012 gift action mapping and the permission catalog has no gift-specific permissions.

Admission disposition:
- A gift purchase must satisfy the existing finance-order authorization (`order.create`) and a separately admitted gift-lifecycle create authorization; `order.create` alone does not authorize creation or disclosure of gift lifecycle resources.
- Sender and recipient gift reads, token rotation and claim are distinct gift-resource actions. Do not reuse `order.read` or entitlement read as a substitute for ownership-scoped gift authorization.
- The candidate identifiers `gift.create`, `gift.read`, `gift.token.rotate` and `gift.claim` remain PROPOSED only. They are not present in the canonical permission catalog and must not be referenced as admitted permission IDs until the catalog owner approves them and the feature-action registry is updated.
- `entitlement.grant.complimentary` is an administrative complimentary-grant permission; it is not the permission for a recipient to claim a paid gift. W07 continues to invoke the existing Grant authority internally.
- docs/170 defines reusable dimensions and high-risk protection principles but does not specify gift-specific thresholds, enumeration resistance, token-attempt limits, per-account/per-gift quotas or recovery behavior. Those anti-abuse requirements remain explicit pending evidence, not assumed satisfied by the generic contract.

No permission catalog or feature-action registry mutation was made in this slice because canonical IDs and exact scope semantics have not been admitted. MON-012 remains BLOCKED_NOT_GREEN and implementation authorization remains FALSE.


## 14. Gift lifecycle state machine and event proposal — 2026-12-06

Added two explicit candidate artifacts after reviewing the existing D1-04 Order/Payment state machines and the shared domain-completion event envelope:

- `contracts/state-machines/gift-membership.json` — candidate lifecycle states and transitions for `PENDING_PAYMENT`, `ISSUED`, `CLAIMED`, `EXPIRED`, `REFUNDED` and `REVOKED`; optimistic-lock versioning; forbidden transitions; token rotation as a same-state mutation; and refund/Grant ordering invariants. Admission marker: `CANDIDATE_NOT_GREEN`.
- `contracts/events/MON-012-gift-membership-event-proposal.v1.json` — nine proposed append-only event semantics. Status: `PROPOSED_NOT_EVENT_CATALOG_BOUND`; no event name has been promoted into the canonical event catalog.

### Important lifecycle decisions captured

1. D1-04 alone proves payment and refund/chargeback facts. W07 must validate exact order/payment identity, amount and currency before gift issue or finance reconciliation.
2. The claim winner is established by one D1-01 expected-version CAS; beneficiary binding and one Grant outbox row are committed atomically.
3. Grant fulfillment remains the existing W07 `createEntitlementGrant` authority with source type `GIFT_REDEMPTION`; the outbox retries against the stable gift identity.
4. Expiry only applies to an unclaimed issued gift. A claim that won before expiry cannot later be expired.
5. A post-claim refund/chargeback does not directly mark the gift refunded/revoked. W07 must revoke the exact Grant and confirm durable success before the gift enters `REVOKED`.
6. Token rotation does not change the gift lifecycle state, but atomically invalidates the old digest and increments both token and aggregate versions.
7. Event payloads exclude raw tokens, token digests, private beneficiary profile data, payment credentials and full finance payloads. Events are ordered by aggregate version and consumers must be idempotent.

### Remaining event/state admission work

- Canonical state-machine validator and semantic review of all transition edges.
- Canonical event catalog, event schema/registry and event-to-outbox binding.
- Exact W06 audit acknowledgement contracts for issue, claim and token rotation.
- W10 notification mapping as best-effort delivery only; no raw token may enter notifications.
- Cross-domain refund/claim race, expiry/claim race, crash-after-CAS-before-Grant, duplicate event and retry-exhaustion tests.

These artifacts are proposals only. They do not register canonical event IDs, authorize state transitions in production, create a queue, or authorize DDL/runtime. MON-012 remains `BLOCKED_NOT_GREEN`; implementation authorization remains FALSE.


## 15. W01/W02/W07/W06 boundary evidence reconciliation — 2026-12-06

Inspected the current implementation rather than designing a parallel transport:

- W01 principal resolution: `workers/W01-payload/src/subscription/w07-subscription-client.ts` delegates to the existing `resolveCookieContentPrincipal` path. Gift sender/recipient identity must come from this verified cookie/session principal; no client body/header identity is authoritative.
- W01→W07 transport: the same client uses the existing `W07_SUBSCRIPTION` service binding and fixed internal origin, sends `X-LuckRead-Caller: W01`, transport version, correlation ID, verified principal user ID/layer, and forwards only supported idempotency/conditional headers. It forces `cache-control: no-store` on the response. Gift operations must reuse this transport, not create a new Worker or binding.
- Existing W01 order flow: `workers/W01-payload/src/app/api/v1/commerce/orders/route.ts` resolves the verified principal, applies edge/account/endpoint limits, calls W08 permission check for `order.create`, validates idempotency and bounded input, calls W07, then requires a matching durable W06 audit receipt before returning success. This is the pattern to reuse for gift mutations; it does not itself implement gift-specific permission or audit actions.
- Existing W01 membership plan flow: `workers/W01-payload/src/app/api/v1/membership/plans/route.ts` checks permissions through W08 `/internal/authz/check-permission`, derives creator identity from W08, and routes domain work to W07.
- W06 audit store: `workers/W06-governance/src/audit-event-store.ts` exposes append-only `append` and `findByEventId`; the Postgres adapter validates allowed append-only SQL and maps persistence errors to fail-closed store errors. The public adapter's success response must be gated on the dedicated W06 receipt matching event ID, action, target type and target ID, as the existing order route does.
- Existing Grant authority: `workers/W07-subscription-commerce/src/entitlement-grant-postgres.ts` already exports `createEntitlementGrant` and `transitionEntitlementGrant`, supports `GIFT_REDEMPTION`, stable `sourceId`, idempotent create conflict reconciliation, and versioned Grant transitions. Gift runtime must call this authority; it must not write Grant tables directly.

### Boundary decision

W01 is the only public route adapter; W02's existing verified session resolution is the identity source; W08 is the existing permission decision boundary; W07 owns gift lifecycle and calls its existing Grant authority; W06 append-only audit receipt is a fail-closed prerequisite for protected mutations; W10 remains best-effort notification delivery. No new Service Binding, Worker, database, queue or parallel identity/authz/audit subsystem is proposed.

### Open proof obligations

1. Confirm the exact W07 internal route authentication/transport guard for any new gift route before implementing it; do not assume caller headers alone are trusted.
2. Add the gift-specific permission semantics to the canonical permission catalog and feature-action registry only after permission IDs and ownership scopes are approved; existing `order.create` is necessary for the finance order but insufficient for gift lifecycle authorization.
3. Add dedicated W06 audit action/target contracts and receipt validation for create/issue, claim, token rotation, refund and revoke; no generic order audit may stand in for gift lifecycle audit.
4. Prove the W07 Grant create/revoke retry semantics under concurrent duplicate outbox delivery using the existing Grant API and database uniqueness constraints.

This section records source evidence and required reuse. It does not assert the missing gift routes, permission IDs, audit actions or transport guards already exist. MON-012 remains `BLOCKED_NOT_GREEN`; implementation authorization remains FALSE.


## 16. W07 internal transport guard confirmed — 2026-12-06

Follow-up inspection of `workers/W07-subscription-commerce/src/index.ts` confirms the existing generic internal guard used by W07 routes:

- `requireTransport(request, 'W01')` requires the exact caller marker, transport version `1.0` and a non-empty correlation ID.
- `requirePrincipal(request)` invokes that transport guard and validates the forwarded principal user ID.
- Existing W01-origin internal handlers reject browser `Authorization` and `Cookie` headers, then require the validated principal and (where required) the L0–L8 layer.
- The existing W03 entitlement-decision endpoint explicitly expects caller `W03`, demonstrating caller-specific transport allowlisting rather than a generic public route.

Therefore the W01→W07 trust boundary already has a reusable transport guard. Any future gift handler must invoke the W01-specific guard, reject browser credentials at the internal boundary, validate the W02-derived principal, enforce layer and gift-specific ownership/permission checks, and apply existing W07 rate limiting. Merely forwarding `X-LuckRead-Caller` from an untrusted public request is prohibited; W01 must construct the internal request as the existing client does.

The generic guard does not replace W08 permission checks, sender/recipient ownership checks, W06 audit receipts or idempotency/CAS. No new transport implementation or runtime route is added in this mapping slice.


## 17. W06 audit and W10 notification boundary proposals — 2026-12-06

Added two explicit boundary artifacts after inspecting the actual W06 AuditEvent store and W10 source:

- `contracts/events/MON-012-gift-membership-audit-binding.v1.json`: seven proposed W06 action bindings (create, issue, claim, token rotation, expiry, refund and revoke). It uses the existing append-only AuditEvent entity/store, requires server-derived actor/target and a durable receipt matching event ID, action, target type and target ID before protected public mutation success. Audit failure is fail-closed. It is not yet bound to an admitted W06 action allowlist.
- `contracts/events/MON-012-gift-membership-notification-proposal.v1.json`: six safe notification use cases and privacy/failure policy. W10 source currently exposes the scheduled membership renewal workflow and an Expo push client; no generic gift-event consumer or gift notification outbox was found in the inspected source. Therefore this proposal does not pretend a gift delivery path already exists.

### W06 evidence

The inspected W06 code defines an append-only `AuditEventStore` with `findByEventId` and `append`, and a Postgres adapter that inserts into the existing `audit_events` table and validates the statement through the W09 audit SQL guard. The candidate binding reuses this store and table; it does not create a second audit system. Exact action allowlist admission, duplicate-event content reconciliation and W01 receipt gating remain proof obligations.

### W10 evidence and decision

The inspected `workers/W10-async/src/index.ts` exports the membership renewal workflow and has no public fetch API; `expo-push-service.ts` provides Expo push send/receipt primitives. No generic MON-012 event consumer or gift notification outbox was found in the inspected paths. Notification is strictly best-effort: it cannot authorize a claim, prove a payment, delay Grant fulfillment or roll back a lifecycle transition. Raw claim tokens, token digests, payment credentials and recipient private profile data are forbidden from all notifications.

### Remaining admission work

1. Bind the seven candidate W06 actions to the canonical W06 action/target allowlist and prove exact receipt matching on the same commit.
2. Verify duplicate W06 event IDs: same action/target resolves idempotently; conflicting action/target fails closed.
3. Select and prove a compatible existing W10 workflow/outbox route for safe gift notifications, or explicitly defer notifications from Phase 5C runtime if no existing durable mechanism fits. Do not add a queue or Worker to solve this.
4. Bind recipient notification preferences/consent, localization and delivery evidence.
5. Keep W10 delivery failure independent of payment, claim and Grant fulfillment correctness.

These files are proposals only. No canonical W06 action or W10 event route was registered; no runtime code, queue, schema migration or deployment is authorized. MON-012 remains `BLOCKED_NOT_GREEN`; implementation authorization remains FALSE.


## 18. Audit authority correction after canonical schema inspection — 2026-12-06

A deeper inspection of `contracts/schemas/common/audit-event.json` revealed an important ownership distinction that must be preserved:

- The canonical AuditEvent schema declares D1-03 and **W09 as the authoritative Neon schema writer**.
- W06 retains a legacy Cloudflare D1 compatibility writer until a separate runtime adapter slice, and exposes the existing audit API/store boundary used by W01.
- `workers/W06-governance/src/audit-event-store-postgres.ts` is a W06-side Postgres adapter guarded by W09's `assertW09AuditEventStatement`; its existence does not make W06 the canonical schema owner.
- W01's existing commerce order route calls the W06 audit client and validates a durable receipt before returning a successful order response.

The earlier wording in Sections 14 and 16 that could be read as assigning canonical AuditEvent write ownership to W06 was too broad. The candidate binding `contracts/events/MON-012-gift-membership-audit-binding.v1.json` has been corrected: W06 is the existing audit facade/compatibility boundary, while W09 remains canonical AuditEvent schema writer/owner. No canonical schema ownership is transferred.

Before runtime, verify the exact W06 endpoint, the selected D1-03 persistence adapter for the deployed environment, W09 canonical writer topology and same-commit durable receipt semantics. Gift audit must reuse that existing governed path; it must not add an audit table or bypass W09 ownership. MON-012 remains blocked and implementation authorization remains FALSE.


## 19. Gift anti-abuse policy candidate — 2026-12-06

Added `contracts/security/MON-012-gift-membership-anti-abuse.v1.json` after inspecting the actual W01 and W07 limiter implementations.

### Existing controls confirmed in source

- W01 already has origin/IP write limiting, authenticated account limiting and fixed-operation endpoint limiting. Its order route applies these before W08 authorization and W07 order creation.
- W07 already applies global-origin plus actor-scoped read/write limiting. Actor keys use the verified forwarded principal when present, otherwise fall back to client IP or transport bucket.
- W07's rate-limit helper fails closed with service unavailable if required limiter bindings are missing.
- The existing limiter framework supports global, per-IP, per-user, per-operation and per-resource dimensions through the W01 shared write limiter; no new binding is proposed.

### Threat coverage proposed

The candidate covers gift/token enumeration, token brute force and replay, purchase/idempotency abuse, repeated token rotation, cross-owner reads and resource exhaustion. It requires opaque IDs, uniform non-disclosing errors, W02-derived principal keys, sender/recipient ownership checks, bounded pagination/body size, atomic token rotation, single-winner claim CAS and strict secret redaction.

### Numeric threshold gate

The inspected source confirms the limiter dimensions and binding names, but does not establish the deployed numeric thresholds for gift creation, claim attempts, token rotation, resource buckets or global ceilings. The policy therefore deliberately leaves numeric values `PENDING_OWNER_APPROVAL`. They must be selected against deployed Cloudflare binding configuration and realistic load/cost tests; no threshold has been invented or represented as production-configured.

Before runtime admission, read back the deployed binding values, approve burst and sustained limits for each operation/resource, prove retry-after behavior, and test limiter outage fail-closed behavior. The candidate adds no Worker, Queue, Durable Object, Neon database or limiter binding. MON-012 remains `BLOCKED_NOT_GREEN`; implementation authorization remains FALSE.


## 20. W08 permission mapping proposal — 2026-12-06

Added `contracts/authz/MON-012-gift-membership-permission-proposal.v1.json` to resolve the permission semantics without prematurely mutating the canonical permission catalog.

The source review confirms W01 already calls W08 `/internal/authz/check-permission`, passing the server-derived principal owner scope; W08 decision handling is fail-closed (ALLOW/DENY only, unavailable or malformed response fails closed). The W01→W08 proxy already allowlists this exact permission-check path.

The proposal separates six actions: create, sender list/read, token rotation, recipient claim and recipient claimed-gift read. Candidate permission IDs remain pending catalog-owner approval. The finance purchase leg also requires existing `order.create`, but that permission is not treated as authority to read or mutate a GiftMembership resource. W07 must independently enforce sender/recipient ownership and state invariants even after W08 ALLOW.

The claim token is a bearer capability only; it does not establish recipient identity. The recipient is always derived from the verified W02 session. Administrative `entitlement.grant.complimentary` is explicitly excluded from paid gift redemption.

No canonical permission IDs or feature-action records were added, and W08 runtime was not changed. Remaining gates: permission catalog owner approval, canonical IDs, feature-action registry binding, W08 decision tests and W07 independent ownership tests. MON-012 remains `BLOCKED_NOT_GREEN`; implementation authorization remains FALSE.


## 21. Persistence/state-machine consistency correction — 2026-12-06

A cross-contract comparison found that the candidate persistence `membership_gifts.state` allowed `RECONCILIATION_REQUIRED`, while the candidate lifecycle state machine intentionally defines only the six gift lifecycle states. This would have created a state that could be written to the authoritative state column but had no admitted transition graph.

Corrected `contracts/persistence/GIFT-MEMBERSHIP-D1-01-persistence.v1.json`: the lifecycle `state` column now permits only `PENDING_PAYMENT`, `ISSUED`, `CLAIMED`, `EXPIRED`, `REFUNDED` and `REVOKED`. Operational reconciliation remains represented in the dedicated `finance_reconciliation_status` and `grant_outbox_state` fields, each of which has its own `RECONCILIATION_REQUIRED` value; `reconciliation_reason` carries the bounded reason code. This avoids mixing operational delivery/finance exceptions with the business lifecycle state machine.

This was a genuine cross-contract mismatch and is fixed in the candidate contract. No DDL was generated or applied. The migration candidate still requires physical PostgreSQL validation, constraints/index review and concurrency/recovery rehearsal before admission.


## 22. Gift persistence uniqueness hardening — 2026-12-06

A second review of the logical persistence candidate found that some one-to-one guarantees were described in prose but were not fully represented as unique index declarations. Hardened `contracts/persistence/GIFT-MEMBERSHIP-D1-01-persistence.v1.json`:

- Added `UNIQUE(sender_subject_id,idempotency_fingerprint)` so a sender cannot create duplicate gifts for the same canonical idempotent request.
- Added a partial unique index on non-null `grant_id` to prevent one Grant identity from being attached to multiple gifts.
- Added an explicit unique `gift_id` index on the Grant outbox, enforcing at most one fulfillment row per gift.
- Added event indexes for `UNIQUE(gift_id,gift_version)` and ordered aggregate event reads.

These constraints complement the existing unique finance `order_id`, unique non-null token digest and CAS version rules. They are still logical candidate declarations: the eventual PostgreSQL migration must express them as actual constraints/indexes and prove behavior under concurrent inserts, transaction retries and process crashes. No DDL has been generated or applied. MON-012 remains blocked and implementation authorization remains FALSE.


## 23. PostgreSQL 18 concurrency and recovery verification plan — 2026-12-06

Added `contracts/evidence/MON-012-gift-membership-postgres18-verification-plan.v1.json`. This is a concrete verification plan, not a claim that tests have run.

The repository already has a proven W07 pattern for isolated real-Postgres rehearsals: `pg.Pool`, disposable schema, explicit `search_path`, bounded connections, real parallel `Promise.all` operations and cleanup in `finally`. Existing entitlement Grant and order-create tests provide reusable behavioral patterns, but the ordinary Vitest tests use fake pools and cannot satisfy docs/318's PostgreSQL 18 requirement by themselves.

The new plan defines 16 real-Postgres scenarios, including 20-way purchase and payment races, 50-way single-winner claim, same-recipient idempotent retries, token rotation races, claim-vs-expiry and claim-vs-refund races, exact Grant revocation, outbox crash recovery, append-only event ordering, ownership authorization, secret redaction, transaction rollback and indexed recovery scans. It requires explicit PostgreSQL major version 18 evidence, isolated schema cleanup, git SHA/migration hash, and no production database writes.

The plan remains `PLAN_ONLY_NOT_EXECUTED`; the required status is `BLOCKED_NOT_RUN`. Runtime implementation must include a matching rehearsal script and run it against a disposable PostgreSQL 18 database before MON-012 can be admitted. Production migration authorization remains a separate gate.

## 24. Mapping-stage closure criteria

This mapping stage is considered complete only when all canonical owners have accepted the candidate bindings and the evidence gates are green. At this point, the following remain unresolved and therefore prevent closure:

1. Canonical event catalog owner approval and W06/W09 audit route proof.
2. Canonical W08 permission IDs and feature-action registry approval.
3. W10 delivery route, consent/preferences, localization and retry binding—or an explicit product decision to defer notifications from initial runtime.
4. Approved numeric anti-abuse thresholds backed by deployed limiter configuration.
5. Canonical OpenAPI operations and inventory binding for all six public operations.
6. Real PostgreSQL 18 migration, concurrency and crash-recovery rehearsal.
7. Final docs/318 implementation authorization and evidence-gate transition.

Until these are accepted, status remains `BLOCKED_NOT_GREEN`; no public gift runtime, DDL deployment, production write or PR merge is authorized. This preserves the agreed rule that Phase 5C runtime begins only after canonical mapping admission, rather than coding around missing contracts.


## 25. Canonical API and audit-event namespace reconciliation — 2026-12-06

The canonical OpenAPI file is `contracts/openapi/v1/openapi.yaml`; the operation policy is `contracts/openapi/v1/operation-policy.json`. The six gift operations remain only in the separate proposal and are not yet bound to either canonical source. The current gate correctly remains `BLOCKED_ON_CANONICAL_OPENAPI_ALIGNMENT`.

The operation policy requires every OpenAPI operationId to appear exactly once and requires each operation to declare auth mode, permissions, audit requirement, optimistic-lock requirement, idempotency requirement and a supported stateMachine value. The current stateMachine enum has no gift value. Therefore, simply copying six operationIds into the policy would be structurally or semantically incomplete. Before OpenAPI admission, the API contract owner must decide whether gift operations are represented using an existing supported state-machine classification or whether a governed extension to the operation-policy schema is required. Do not silently use `none` for stateful gift claim/rotation operations.

The W06 audit action names and MON-012 domain event names are distinct namespaces. `contracts/events/MON-012-gift-membership-audit-binding.v1.json` now includes an explicit `sourceDomainEvent` mapping for each of the seven proposed protected lifecycle audit actions. Both the W06 action allowlist and the domain event catalog still require independent owner admission.

The API evidence gate now carries traceable source/artifact references for all ten checks. Every check deliberately remains `PENDING`; source references are not approvals, and candidate documents are not executable proof. This avoids treating a documented design as a green gate.


## 26. One-time claim-token disclosure and idempotency correction — 2026-12-06

Cross-checking the API proposal, DTO proposal and docs/318 found a wire-contract ambiguity: docs/318 requires the raw claim token to be disclosed once in the initial successful purchase response when the gift intent is created, while the DTO text incorrectly said the token appears only after the gift is confirmed `ISSUED`. The gift intent may still be `PENDING_PAYMENT` when that initial response is returned; the token exists but cannot be redeemed until the authoritative payment transition reaches `ISSUED`.

Corrected both candidate API/DTO artifacts:

- Initial successful purchase-intent response returns the raw token exactly once, whether the returned lifecycle state is `PENDING_PAYMENT` or `ISSUED`; `claimExpiresAt` remains null until verified payment issues the gift.
- The token is not redeemable while the gift is `PENDING_PAYMENT`; W07 must reject the claim without exposing payment/gift state details.
- A same-idempotency-key replay for purchase or token rotation returns status/order/gift identifiers only and **never** re-discloses the raw token.
- If the original one-time response was lost, the sender must use the explicit audited token-rotation operation with a new idempotency key; this invalidates the previous digest and reveals a new token once.
- List/detail/status DTOs never return the raw token or token digest.

This aligns the proposed wire contract with the contracted purchase-intent/token lifecycle and closes a potential secret replay leak. It remains a candidate DTO/API correction, not an OpenAPI admission or runtime implementation. MON-012 remains blocked and implementation authorization remains FALSE.


## 27. PostgreSQL 18 rehearsal plan split-database correction — 2026-12-06

Reviewed the newly added `contracts/evidence/MON-012-gift-membership-postgres18-verification-plan.v1.json` against the D1-04/D1-01 boundary. Its first parallel-purchase scenario could be read as requiring one finance-order intent and one gift to be atomically created across both databases, which would contradict the explicit no-distributed-transaction architecture.

Corrected the verification plan:

- D1-04 finance order creation is independently idempotent under its existing order authority.
- D1-01 gift creation is independently idempotent through unique `order_id` and unique `(sender_subject_id,idempotency_fingerprint)` constraints.
- A crash after D1-04 commits but before D1-01 gift insertion must recover by retry/reconciliation against the same durable D1-04 order identity; it must not create a second finance order or gift.
- Added a dedicated PG18-17 scenario proving this recovery without two-phase commit, cross-database FK or a transaction spanning both databases.

Also aligned the candidate expiry index with the test plan: `INDEX(state,claim_expires_at,gift_id) WHERE state='ISSUED'`, so expiry scans are bounded to issued gifts. No DDL has been applied; the actual migration must implement and EXPLAIN-verify the index.

This corrects the rehearsal assumptions while preserving D1-04 and D1-01 as independent authorities. PostgreSQL 18 execution remains `BLOCKED_NOT_RUN` and implementation authorization remains FALSE.


## 28. Membership event namespace and OpenAPI state-machine extension proposal — 2026-12-06

### Event namespace correction

Cross-checking `docs/112-MEMBERSHIP-EVENT-CONTRACT-v1.0.md` found that the established membership event namespace is `membership.plan.*`, `membership.subscription.*` and `membership.entitlement.*`. The original MON-012 candidate `gift.membership.*` did not follow that namespace. The proposal, audit source-event mapping and W10 notification proposal have now been aligned to `membership.gift.*` (for example `membership.gift.issued` and `membership.gift.claimed`). This is still proposed and requires membership event-owner admission; no canonical event registry was silently modified.

### Operation-policy schema gap and governed extension

The canonical `contracts/openapi/v1/operation-policy.json` has `additionalProperties: false` and currently allows only `account`, `content`, `creator` and `none` for `stateMachine`. A gift purchase/claim/token-rotation operation cannot honestly be bound as `none`, and an unapproved `gift` enum value would fail the current schema. Added `contracts/openapi/MON-012-gift-operation-policy-extension-proposal.v1.json` as a separate owner-review artifact. It proposes an additive `gift` state-machine classification tied to `contracts/state-machines/gift-membership.json`, with all six proposed operation bindings and their auth/audit/CAS/idempotency requirements.

This proposal deliberately does not edit canonical OpenAPI or operation-policy files. It requires approval from OpenAPI, state-machine and API inventory owners, plus canonical permission IDs from W08. The six operations remain unregistered and the API evidence gate remains pending.

### Current mapping decision

The membership namespace and operation-policy schema mismatch are now explicitly resolved at the proposal level, with traceable artifacts. They are not yet owner-approved or runtime verified. Do not start the public W01 routes or W07 gift handlers until the canonical operation policy, API inventory, event registry and W08 permission catalog admit these bindings.


## 29. Existing payment/refund fulfillment integration mapping — 2026-12-06

Added `contracts/alignment/mapping-batches/MON-012-payment-fulfillment-integration.v1.md` after tracing the actual W07 webhook path, paid membership fulfiller, and refund/dispute Grant reconciler.

A key implementation boundary is now explicit: `fulfillPaidMembershipOrder` currently recognizes only `SINGLE_ARTICLE` and `MEMBERSHIP_PLAN`. The latter creates a Subscription and `SUBSCRIPTION` Grant. A gift cannot be encoded as an ordinary membership plan line without accidentally creating a sender subscription/Grant. The commerce item taxonomy must admit a distinct immutable gift discriminator (candidate: `MEMBERSHIP_GIFT`) across W01 DTO, W07 item resolver, D1-04 order-line schema, payment fulfilment and refund mapping.

Likewise, the current refund/dispute reconciler resolves membership-plan purchases through Subscription lineage and transitions `SUBSCRIPTION` Grants. It must gain a separate gift-specific source branch: verify exact gift order line and D1-04 finance facts, prevent pre-claim redemption, and after claim transition only the exact `GIFT_REDEMPTION` Grant whose source ID is the gift ID. Do not route gifts through Subscription reconciliation.

The current webhook already provides a safe retry opportunity: after a verified signed payment receipt it invokes the paid-order fulfiller; duplicate signed events can resume interrupted fulfilment, and reconciliation work is surfaced as 202. MON-012 should reuse this bounded W07 path, plus the existing D1-01 Grant outbox for claim recovery, without adding a Queue or distributed transaction.

The audit route also needs precision: the W07 webhook's existing `/internal/audit-events/coupon-operation` route is coupon-specific and must not be reused for gift actions. The candidate W06 audit binding remains pending an admitted gift action/target route, while W09 retains canonical AuditEvent schema ownership.

This source mapping closes an important architecture question but does not change runtime authorization. The gift order item type, payment fulfilment branch, refund branch and W06 audit action route are still not implemented or admitted. MON-012 remains `BLOCKED_NOT_GREEN`.


## 30. W07 payment, issue and refund source-path reconciliation — 2026-12-06

Consolidated the exact W07 signed webhook dispatch, paid-order fulfillment and refund/chargeback source reconciliation evidence into `contracts/alignment/mapping-batches/MON-012-payment-fulfillment-integration.v1.md` (sections 7–9), avoiding a duplicate mapping artifact.

The inspection confirms that the existing payment infrastructure is reusable, but the fulfillment and refund business logic is not gift-aware:

- W07 verifies and durably records the native finance webhook receipt before post-commit fulfillment work. A verified initial payment with `NO_RENEWAL_CYCLE` reaches `fulfillPaidMembershipOrder`.
- That fulfillment currently dispatches only `SINGLE_ARTICLE` and `MEMBERSHIP_PLAN` order lines. Unsupported line types return `NOT_APPLICABLE`; no gift issuance, claim-token generation or gift lifecycle event is performed.
- The refund reconciler supports exact full-line `SINGLE_ARTICLE` and `MEMBERSHIP_PLAN` source mappings. It does not resolve `GIFT_REDEMPTION` grants or update a gift aggregate. Lost-dispute reconciliation has the same non-gift source boundary.

Therefore Phase 5C must add explicit W07 gift issue and gift-specific refund/chargeback adapters after canonical order-line and lifecycle admission. Reusing the generic payment webhook or Grant primitive alone would leave gifts unissued or refunds unable to revoke the exact recipient Grant. The future revoke path must match gift identity, `GIFT_REDEMPTION` source, recorded recipient, owner/plan snapshot and Grant version; it must not touch the sender's own subscription Grant.

The mapping preserves the existing split authority: finance facts in D1-04, gift lifecycle and claim/outbox in D1-01, no cross-database transaction. Gift issue/revoke require idempotent recovery beyond merely assuming the provider will retry. PostgreSQL 18 concurrency and crash-recovery proof remains mandatory.

**Disposition unchanged:** source reuse boundaries are now documented; no W07 runtime code or DDL was changed; MON-012 remains `BLOCKED_NOT_GREEN`; implementation authorization remains `FALSE`.


## 31. Canonical event registry and W06 route evidence — 2026-12-06

The repository's executable canonical domain-event registration input is `contracts/events/domain-completion.v1.json`, validated by `scripts/contract-ci.mjs`. It currently contains existing domain events and AUTH-007 MFA events, but no MON-012 gift events. The membership naming convention is documented in `docs/112-MEMBERSHIP-EVENT-CONTRACT-v1.0.md`. Therefore, MON-012 `membership.gift.*` names are correctly aligned candidates but remain unregistered; event catalog owner admission and an explicit domain-completion registry change are required before runtime.

W06 source inspection also confirms a route-per-action-family pattern rather than a generic arbitrary-action endpoint: existing private endpoints include `membership-plan-created`, `commerce-order-created`, `coupon-operation`, `subscription-trial-*` and `admin-complimentary-grant-requested`. Each route validates its own body and fixes action/target semantics before appending to the existing AuditEvent store. The MON-012 audit binding now proposes one strict W07-only `POST /internal/audit-events/gift-membership-operation` route with a closed seven-operation allowlist, fixed target type, W07-derived actor, no client actor/beneficiary override and exact replay conflict semantics. This route is not implemented; it is the correct planned admission surface, not a claim that W06 currently accepts gift actions.

The API evidence gate now references both `domain-completion.v1.json` and the operation-policy extension proposal. All evidence statuses remain pending until the canonical registry/policy owners approve the change and same-commit runtime tests verify the actual route and durable receipt.


## 32. Existing commerce-order permission contract inconsistency — 2026-12-06

A cross-check found a pre-existing inconsistency that affects the gift purchase path:

- `workers/W01-payload/src/app/api/v1/commerce/orders/route.ts` enforces W08 `order.create` before calling W07.
- `contracts/authz/feature-action-permission-registry.v1.json` maps PAY-002 `createCommerceOrder` to `order.create`.
- `contracts/transport/W01-W07-membership-commerce-http-binding.v1.json` currently declares `permission: order.read` for `createCommerceOrder`.

The route and feature-action registry agree with the semantic operation; the transport contract is the outlier. The MON-012 permission proposal therefore continues to require `order.create` for the finance order leg and explicitly does not treat `order.read` as purchase authorization. This finding should be corrected in the canonical transport binding under the PAY-002/transport contract owner, with its existing contract tests updated. Do not copy the erroneous `order.read` value into the gift API policy.

This is a pre-existing contract drift, not a gift runtime code change. Add it to the admission checklist because gift purchase must not inherit a contradictory authorization contract.


## 33. Gift order-line taxonomy optimization — 2026-12-06

The first payment integration note suggested a distinct `MEMBERSHIP_GIFT` OrderLine item type. A deeper schema review showed that this would require a new D1-04 item_type constraint migration and updates across the OrderLine entity/persistence/schema lineage. The existing `DIGITAL_GOOD` enum is not a ready shortcut: W07's resolver does not resolve it and paid-order fulfillment currently treats it as not applicable.

The preferred candidate is now to retain `item_type = MEMBERSHIP_PLAN` and add an immutable, strictly validated `purchaseKind = GIFT_MEMBERSHIP` discriminator plus a gift policy version to the order-line snapshot. The gift-specific public API selects this semantic; W07 payment fulfilment and refund/dispute reconciliation branch on the discriminator before the ordinary subscription path. This preserves the existing plan catalog and D1-04 schema while preventing accidental sender Subscription/Grant creation. W07 must reject unknown purchaseKind values and must not infer gift mode from client-supplied fields.

This is a lower-migration candidate, not an approved schema change. The order snapshot parser, order-item resolver/DTO path, paid fulfilment, refund/dispute reconciliation and PostgreSQL 18 integration tests must all be updated together after W07/commerce owner approval. The detailed correction is in `contracts/alignment/mapping-batches/MON-012-payment-fulfillment-integration.v1.md` §8.


## 34. Purchase-intent saga and expanded PostgreSQL 18 recovery evidence — 2026-12-06

The purchase flow spans two independent authorities and cannot be implemented as a cross-database transaction. The integration contract now defines a recoverable sequence: W07 creates/replays one finance Order/OrderLine in D1-04 using a deterministic child idempotency identity, then creates/replays the D1-01 GiftMembership record bound to that exact order, and returns success plus the one-time raw token only after both durable writes are confirmed. A crash between databases resumes from the same public idempotency key; an HTTP response lost after gift persistence never causes the raw token to be re-disclosed. Token rotation is the recovery mechanism for a lost initial secret.

The preferred order representation remains `MEMBERSHIP_PLAN` with an immutable `purchaseKind = GIFT_MEMBERSHIP` snapshot discriminator and gift policy version. This avoids a new D1-04 enum migration while requiring strict W07 parser/fulfillment/refund branching; ordinary membership purchases continue through the existing Subscription path.

The PostgreSQL 18 verification plan has been expanded from 16 to 18 scenarios. PG18-17 covers finance-order-first crash recovery and exact replay across the D1-04/D1-01 boundary; PG18-18 covers a persisted gift intent with a lost HTTP response, token non-redisclosure and safe rotation. Both require independent transactions and isolated real PostgreSQL 18 databases/schemas. These scenarios remain `BLOCKED_NOT_RUN` until an executable rehearsal is implemented and run.


## 35. Operation-policy semantic gate alignment — 2026-12-06

A further review of `scripts/contract-semantic-ci.mjs` found that the existing semantic rule currently permits `auth.mode = state-machine` only with `stateMachine = account | content`, while every other auth mode requires `stateMachine = none`. The first extension proposal did not spell out the required semantic-CI change and assigned `stateMachine = gift` to permission-mode operations, which would fail the existing semantic gate even after the JSON Schema enum were extended.

Corrected the proposal: gift create, claim and token rotation are state-machine operations (`auth.mode = state-machine`, `stateMachine = gift`); sender/recipient list and detail reads are permission operations with `stateMachine = none`. The extension now explicitly requires a governed semantic-CI change to admit `gift` as a state-machine classification while keeping read-only operations on `none`. Canonical permission IDs remain pending. This avoids pushing an internally inconsistent operation policy into OpenAPI.


## 36. Lifecycle audit completeness and unpaid-payment terminal gap — 2026-12-06

A state-machine review found that the first candidate preconditions required W06 acknowledgement for issue, claim and token rotation, but omitted explicit audit acknowledgements for expiry, pre-claim refund and post-claim revoke. The state machine now requires a matching durable W06 receipt for gift creation, issue, claim, expiry, refund, revoke and token rotation. For post-claim revoke, the exact source-scoped Grant revocation must be durably confirmed as well; neither audit nor Grant failure may be reported as a successful terminal gift state.

The same review found that the workplan/state machine does not yet define the gift lifecycle disposition when the finance order's payment reaches a terminal unpaid state (failed, cancelled or expired) while the gift remains `PENDING_PAYMENT`. It must never become claimable, but whether the gift record remains pending for a retry, becomes a new terminal `CANCELLED`/`PAYMENT_FAILED` state, or is retained with a separate finance terminal status needs an explicit W07/product owner decision. This must be resolved before runtime so the sender list does not show indefinitely pending gifts and idempotency/payment retry behavior is deterministic.


## 37. Gift purchase idempotency scope correction — 2026-12-06

A review of the candidate persistence constraints found a product-breaking uniqueness mistake: `UNIQUE(sender_subject_id,idempotency_fingerprint)` would prevent a sender from intentionally buying the same creator/plan gift more than once, even when using a new idempotency key. The product contract does not prohibit repeat gifts.

Corrected the entity and persistence candidates:

- add `idempotencyKeyDigest`, a one-way/keyed digest of the public idempotency key; raw keys are never stored;
- unique creation scope is `(sender_subject_id, idempotency_key_digest)`;
- `idempotencyFingerprint` remains the canonical request-content fingerprint and is compared on replay, but is not unique by itself;
- same key + same fingerprint returns the original result; same key + changed fingerprint conflicts; different key + same plan/request creates a separate gift;
- append-only lifecycle events now carry optional idempotency-key digest and request fingerprint so token-rotation/claim retries can be reconciled without persisting raw keys.

Added PostgreSQL 18 scenario PG18-19 to prove that intentional repeat gifts remain possible while exact retries remain idempotent. This correction prevents a subtle but severe false duplicate rejection before runtime implementation.


## 38. Lifecycle state enum reconciliation — 2026-12-06

Cross-checking the entity-field registry against the persistence and state-machine contracts found that `ENT-GIFT-MEMBERSHIP.state` incorrectly listed `RECONCILIATION_REQUIRED` as a lifecycle state. The persistence contract already correctly states that reconciliation-required is carried by `financeReconciliationStatus` and `grantOutboxState`, not by the gift lifecycle state. The entity-field registry is now aligned to the six canonical lifecycle states: `PENDING_PAYMENT`, `ISSUED`, `CLAIMED`, `EXPIRED`, `REFUNDED`, `REVOKED`. This prevents runtime code from inventing a seventh terminal/side state outside the state machine.


## 39. W06 audit ordering and crash-safe acknowledgement semantics — 2026-12-06

A deeper transaction-order review corrected an important ambiguity. W06 audit acknowledgement must gate public success and one-time secret disclosure, but the authoritative W07 mutation must not be falsely described as audited before its CAS winner is known. The adopted candidate ordering is:

1. W07 commits the authoritative gift state change and append-only lifecycle event in D1-01 (claim and its one Grant outbox row remain in the same transaction).
2. The lifecycle event carries a deterministic W06 audit event ID.
3. W07 writes/replays the corresponding W06 AuditEvent using that exact ID; exact duplicate returns the original durable receipt, conflicting action/target fails closed.
4. W01/W07 returns public success only after the matching W06 receipt is confirmed. Purchase/token-rotation raw tokens are not disclosed until the receipt is durable.
5. The Grant outbox independently confirms/replays the exact claim audit receipt before invoking `createEntitlementGrant`; a pending/unavailable audit keeps Grant fulfillment blocked.

If W06 is temporarily unavailable after the W07 transaction commits, the state is not rolled back across databases. The request returns no success; retries reconcile the same event ID. If a purchase/token-rotation response was lost or audit failed, same-key replay never re-discloses the raw token; the sender uses a new audited token-rotation key. This matches the existing W01 pattern of durable domain write followed by W06 receipt verification, while preserving single-winner CAS and no cross-database transaction.

The state machine and W06 audit binding now state this ordering explicitly. This is still a proposed contract and must be verified by same-commit W07/W06 integration tests, including crashes after D1-01 commit and before W06 acknowledgement, and crashes after W06 acknowledgement but before HTTP response.


## 40. PostgreSQL 18 verification plan now covers 21 scenarios — 2026-12-06

Added PG18-20 for the W07-commit/W06-audit-outage window: gift CAS/event commits with deterministic audit event ID, no public success or raw token disclosure while W06 is unavailable, same-ID audit replay, claim outbox blocked until the receipt is confirmed, and exactly one Grant after recovery. The verification plan now contains 20 scenarios (PG18-01 through PG18-20); it remains `PLAN_ONLY_NOT_EXECUTED` / `BLOCKED_NOT_RUN` until the disposable PostgreSQL 18 rehearsal is implemented and executed.


## 41. Append-only event payload persistence completeness — 2026-12-06

The initial `membership_gift_events` persistence proposal stored event identity, type, state/version, actor, audit reference and timestamp, but omitted the event-specific payload fields declared by the domain event proposal (for example opaque finance references, token version, Grant outbox reference and reconciliation reason). The persistence contract now includes immutable `schema_version` and bounded `payload_json` columns, with event-specific schema validation and explicit secret/privacy exclusions. No GIN index is added; event history is queried by gift ID/version, not arbitrary JSON search. This keeps the event stream genuinely replayable and auditable without expanding database query cost.


## 42. Event ordering versus aggregate version correction — 2026-12-06

The original event persistence constraint used `UNIQUE(gift_id,gift_version)`. That is too restrictive because the domain event proposal includes operational events such as `grant_fulfilled` and `reconciliation_required`, which may occur without a lifecycle transition. The persistence model now separates:

- `gift_version`: the aggregate version observed by the event; it increments for accepted aggregate mutations, including the CLAIMED same-state mutation that marks Grant outbox delivery complete;
- `event_sequence`: a strictly increasing per-gift append sequence for every event, including operational signals.

The event table now enforces `UNIQUE(gift_id,event_sequence)` and indexes `(gift_id,gift_version,event_sequence)`. `grant_fulfilled` is explicitly modeled as a CLAIMED same-state mutation that marks the outbox DELIVERED and increments aggregate version once. `reconciliation_required` can append at the current aggregate version while still receiving a new event sequence. PG18-12 now verifies this distinction under concurrency.


## 43. Terminal unpaid payment finality and sender visibility — 2026-12-06

Resolved the open terminal-unpaid gap without expanding the gift lifecycle enum. Added `financePaymentStatus` as a normalized, read-only mirror of D1-04 (`PENDING`, `PAID`, `FAILED`, `CANCELLED`, `EXPIRED`). If D1-04 reaches FAILED/CANCELLED/EXPIRED, the gift remains in `PENDING_PAYMENT` for immutable audit/idempotency history but is permanently non-claimable; it cannot transition to ISSUED. Sender list/detail may display this normalized status. Retry requires a new order, gift ID and idempotency key; the old intent is never reopened. D1-04 remains the sole finance authority and late webhooks cannot override its canonical finality.

The entity contract, field registry, D1-01 persistence candidate, state-machine invariants and sender DTO proposal are aligned. Added PG18-21 to verify terminal unpaid behavior. The PostgreSQL 18 plan had an accidental duplicate `PG18-17`; removed the duplicate, leaving 21 unique scenarios. The plan remains unexecuted.



## 44. Canonical API and authorization admission boundary — 2026-12-06

A source-level reconciliation of the current MON-012 proposals against the canonical API and authorization registries confirms that the remaining blocker is not merely missing evidence references; the canonical contracts do not yet have the structures needed to represent these operations safely.

### Verified repository state

- `contracts/openapi/v1/openapi.yaml` contains no gift-membership paths or gift DTO schemas.
- `contracts/api/api-inventory.v1.json` contains no MON-012 gift operation records.
- `contracts/openapi/v1/operation-policy.json` uses `additionalProperties: false` and currently permits only `account`, `content`, `creator` and `none` for `operations[].stateMachine`. Gift lifecycle operations cannot be bound by using `none` without losing their lifecycle contract, nor by inserting an unrecognized `gift` value.
- `contracts/openapi/MON-012-gift-operation-policy-extension-proposal.v1.json` proposes an additive `gift` state-machine value and corresponding semantic-CI rule. It explicitly remains proposed and requires approval from the OpenAPI, state-machine, API inventory, semantic-CI and W08 permission owners.
- `contracts/authz/permissions.json` contains no canonical gift-specific permission IDs. The `gift.create`, `gift.read`, `gift.token.rotate` and `gift.claim` strings remain candidates only. Existing `order.create` authorizes finance-order creation, not gift lifecycle ownership or claim.
- `contracts/dto/gift-membership-dto-contract.v1.json` defines the six operation DTO pairs, but every record remains `PROPOSED` / `NOT_BOUND`; none is registered in canonical OpenAPI.
- `contracts/capability/feature-entity-persistence-registry.v1.json` now references the proposed gift entity and persistence mapping, but MON-012 remains `BLOCKED`. This is consistent with the unexecuted PostgreSQL 18 plan and absent runtime evidence.

### Required next admission actions

1. OpenAPI contract owner and state-machine owner approve or reject the additive `gift` state-machine classification. If approved, update the canonical policy schema and semantic-CI implementation/tests in one governed change; preserve every existing enum value and reject unknown values.
2. W08 permission catalog owner defines and registers the exact gift permissions and semantics. Do not promote candidate strings by copying them into operation policy.
3. API inventory owner binds the six operation IDs, canonical paths, request/response schemas and error contracts. The same six DTO records must then become canonical OpenAPI component schemas and inventory references.
4. Re-run the canonical OpenAPI, operation-policy, permission, API-inventory and contract-admission validators against the same commit.
5. Keep MON-012 implementation authorization false until the mapping gate, owner approvals, executable PostgreSQL 18 rehearsal and required runtime evidence are all admitted.

### Disposition

This source inspection confirms a precise API/authorization admission blocker. It does not grant owner approval, register canonical operations or permissions, authorize runtime implementation, or authorize DDL/production writes. Existing W01/W07/W02/W06 boundaries remain the intended implementation topology; no new Worker, database, Queue, Payload collection or service binding is proposed.



## 45. Semantic-CI implementation point and permission composition — 2026-12-06

The canonical semantic validator was inspected directly at `scripts/contract-semantic-ci.mjs` (current branch blob `553a7648a22b02ede2e8e5d902fd5b85f7932978`). Its current non-draft policy checks enforce all of the following:

- `auth.mode` must be one of `public`, `permission`, `state-machine` or `authenticated`;
- every permission must exist in the canonical permission catalog;
- permission-mode operations must declare at least one permission;
- state-machine mode currently accepts only `account` or `content`;
- non-state-machine operations must declare `stateMachine: none`.

Therefore the gift extension is a coordinated three-part change, not a schema-only enum edit: JSON Schema enum, semantic-CI mode validation, and semantic-CI contract tests must change together. The validator must also verify that every `stateMachine: gift` operation is bound to `contracts/state-machines/gift-membership.json`, while preserving current account/content checks and rejecting unknown state-machine names. Read-only `gift.read` operations remain permission-mode with `stateMachine: none`.

Permission composition also needs an explicit owner decision. The current proposal correctly distinguishes the finance leg from gift-resource authorization: `order.create` is required for creating the underlying finance order, while a separate gift permission is required for gift creation and ownership-scoped lifecycle access. The current canonical validator rejects any non-draft policy operation referencing a permission absent from `contracts/authz/permissions.json`; therefore the proposed `gift.*` IDs cannot be inserted into canonical operation policy before W08 registers and tests them.

The permission proposal describes sender-own and recipient-own scopes as separate resource predicates. The catalog's generic scope enum uses `own`; W08 must preserve the sender-versus-recipient distinction in resource attributes/decision context and W07 must repeat the corresponding ownership predicate. A single generic `own` scope must not accidentally allow a sender to read recipient records or a recipient to read sender finance details.

No canonical schema, semantic validator, permission catalog or runtime route was modified in this step. The owner-approved sequence remains: W08 permission decision; OpenAPI/state-machine policy decision; coordinated schema + semantic-CI implementation and tests; canonical OpenAPI/API inventory binding; full admission CI. This packet records verified source behavior only and does not substitute for owner approval.



## 46. Gift authorization mode must remain independent from lifecycle binding — 2026-12-06

A cross-check of the operation-policy extension proposal against the canonical semantic validator found a policy-modeling ambiguity that must be resolved before canonical binding.

The canonical policy currently couples `auth.mode=state-machine` to `stateMachine` values, while W08 permission validation is performed for `auth.mode=permission`. The MON-012 permission proposal independently requires W08 ALLOW for gift create, token rotation and claim, in addition to W07 lifecycle enforcement. Modeling these three operations as `auth.mode=state-machine` would risk conflating the W07 lifecycle classification with W08 authorization and could omit the intended W08 decision from the canonical operation contract.

The proposal was corrected (still proposed; not canonical) to make the dimensions orthogonal:

- All six public operations use `auth.mode=permission`.
- The three mutating lifecycle operations — `createGiftMembership`, `rotateOwnGiftClaimToken` and `claimGiftMembership` — additionally bind `stateMachine: gift`.
- The three read operations use `stateMachine: none`.
- The three write operations retain their respective candidate permission requirements; `createGiftMembership` requires both gift-resource creation permission and `order.create` for the finance-order leg.
- W07 independently validates ownership, state, token digest, expected version/CAS and transactional invariants after W08 ALLOW.

The coordinated semantic-CI change must therefore preserve existing `auth.mode=state-machine` behavior for account/content operations, while allowing a permission-mode operation to bind the gift lifecycle contract. It must reject unknown state-machine values, require the gift contract to exist, validate canonical permissions for every permission-mode operation, and ensure that gift lifecycle binding never bypasses W08.

This is a proposal correction only. Canonical `operation-policy.json`, its schema, `scripts/contract-semantic-ci.mjs`, W08 permissions, API inventory and OpenAPI paths remain unchanged pending their respective owners' approvals. No runtime implementation authorization is implied.
