# MON-012 Gift Membership Real-Evidence Reconciliation v1

Status: `BLOCKED_NOT_GREEN`
Implementation authorization: `false`
Mapping mode: `Evidence-bound only; fail-closed`
Canonical source of truth: `docs/00-LUCKREAD-ULTIMATE-FEATURE-BLUEPRINT-v2.0.md`
Canonical feature inventory: `contracts/alignment/feature-inventory.v1.json`

## 1. Scope

This batch reconciles the single canonical gift-membership Feature ID. It does not invent API operation IDs, DTO IDs, Entity IDs, Field IDs, Persistence IDs, Payload collections, Worker/code owners, Security IDs, Lifecycle IDs, Test IDs, or Evidence Registry records.

The canonical inventory currently declares:

- MON-012 gift membership

MON-012 belongs to the membership/commerce family already reconciled under `contracts/alignment/mapping-batches/MON-001-011-PAY-001-013-real-evidence-reconciliation.v1.md` (which covers MON-001..011 and PAY-001..013). This document fills the MON-012 gap without reopening that frozen reconciliation.

## 2. Existing repository evidence

### 2.1 Membership / entitlement domain authority

The membership contract family defines the authoritative membership boundary that gift membership must honor:

- `docs/108-MEMBERSHIP-AND-SUBSCRIPTION-SYSTEM-CONTRACT-v1.0.md` — membership/subscription system contract.
- `docs/110-MEMBERSHIP-DATA-CONTRACT-v1.0.md` — membership data boundary, keeps payment details out of membership authority except opaque provider references.
- `docs/111-MEMBERSHIP-API-CONTRACT-v1.0.md` — membership API boundary and idempotency requirements.
- `docs/112-MEMBERSHIP-EVENT-CONTRACT-v1.0.md` — membership lifecycle events (renewal, payment failure, grace period).
- `docs/115-MEMBERSHIP-READY-ADMISSION-GATE-v1.0.md` — separates membership/subscription/entitlement authority from transaction/payment facts.
- `docs/65-MONETIZATION-COMMERCE-SYSTEM-CONTRACT-v1.0.md` — monetization/commerce concerns.
- `docs/68-WALLET-LEDGER-AND-SETTLEMENT-CONTRACT-v1.0.md` — financial fact flow and ledger authority.

These are authoritative membership-domain evidence, but no gift-specific contract or executable evidence currently exists. A grep across `docs/` finds MON-012 "gift membership" only in the master Blueprint; it is not separately contracted in the membership family.

## 3. Feature reconciliation

### MON-012 — gift membership

Status: `BLOCKED_NOT_GREEN`

Evidence found:
- Gift membership is a canonical Blueprint feature (line 261).
- The membership domain contracts above define the gift-membership authority boundary at design level.

Not evidence-bound:
- canonical gift-membership capability ID and DTO;
- gift purchase/redemption semantics (who pays, who redeems, expiry, revocation);
- authoritative entity/fields and persistence;
- idempotency/concurrency for redemption;
- authorization and fraud/abuse controls (gift resale, self-gifting limits);
- interaction with entitlement authority and ledger facts;
- executable runtime implementation;
- positive/negative/concurrency/security tests;
- Evidence Registry provenance.

## 4. Cross-feature invariants

1. Gift membership must not become a second entitlement or payment authority.
2. A gifted entitlement must transition through the membership/entitlement authority, not be reconstructed from payment provider state.
3. Financial/ledger facts for a gift must follow the Wallet/Ledger/Settlement authority.
4. Gift redemption must be idempotent and must not grant authorization beyond the membership boundary.
5. Gift expiry/revocation must propagate to entitlements and must not be overridden by cache/projection.
6. Gift membership must respect fraud/abuse controls and subject authorization.
7. MON-012 is not GREEN without executable test evidence and a current Evidence Registry record.

## 5. Canonical closure chain

MON-012 must close:

`Feature → Capability → API → DTO → Entity → Field/Persistence → Payload → Code/Worker → Security → Lifecycle → Test → Evidence`

## 6. Admission decision

`MON-012 = BLOCKED_NOT_GREEN`

No gift-membership runtime or Worker implementation is authorized by this batch. Membership contract/design evidence exists, but gift-specific semantics and executable evidence are absent. Mapping 0 fail-closed rule remains in force.

## 7. Post-contract evidence reconciliation — 2026-12-06

The Phase 5 parent contract `docs/316-PHASE5-RETENTION-PROMOTION-CONTRACT-v1.0.md` now specifies the gift V1 product boundary and lifecycle in Section 3.5C. That closes the product-semantics/design gap, but does not itself create runtime or implementation authorization.

### Reconciled existing evidence
- `ENT-ENTITLEMENT-GRANT` is the existing canonical Grant entity. Its source vocabulary includes `GIFT_REDEMPTION`.
- `contracts/persistence/ENTITLEMENT-GRANT-D1-01-persistence.v1.json` maps the existing Grant tables to D1-01 / W07 / the existing Neon membership database.
- `workers/W07-subscription-commerce/src/entitlement-grant-postgres.ts` implements generic Grant create/transition persistence.
- `workers/W07-subscription-commerce/src/entitlement-grant-access-postgres.ts` evaluates existing Grant access.
- These are reusable primitives only. They do not prove gift purchase, token issuance, recipient claim, gift expiry, or gift-scoped refund/revocation.

### Current closure matrix

| Chain element | Evidence state | Remaining work |
|---|---|---|
| Feature | FOUND | MON-012 exists in the canonical Blueprint and feature inventory |
| Capability | MISSING | No MON-012 capability record is registered in the capability graph |
| API | MISSING | No gift purchase/issue/claim/status operations are present in the public API inventory or W01 routes |
| DTO | MISSING | No canonical sender/recipient gift DTOs or schemas are registered |
| Entity | PARTIAL | Existing `ENT-ENTITLEMENT-GRANT` is reusable; no gift lifecycle entity is registered |
| Field / Persistence | PARTIAL | Existing Grant tables are present; no authoritative gift record, token digest, claim, expiry or refund-link persistence is present |
| Payload | NOT_APPLICABLE for gift authority | Gift lifecycle state belongs to W07 / D1-01; do not create a Payload CMS collection or make Payload a second commerce authority. W01 remains the public adapter |
| Code / Worker | PARTIAL | Generic Grant helpers exist; no gift-specific W07 lifecycle or W01 route implementation exists |
| Security | MISSING | No gift-token entropy/digest, claim throttling, self-gift, recipient binding, replay or enumeration controls are implemented |
| Lifecycle | MISSING | No gift state machine, atomic one-time claim, expiry, refund-before-claim or source-scoped revocation runtime exists |
| Test | MISSING | No gift-specific positive, negative, concurrency, webhook, refund or security tests exist |
| Evidence Registry | MISSING | No current MON-012 runtime/test evidence records exist |

### Admission decision

- `MON-012 = BLOCKED_NOT_GREEN`.
- `Implementation authorization = false`.
- Do not treat the presence of `GIFT_REDEMPTION` in Grant enums as a gift implementation.
- Do not invent API/DTO/entity/field/persistence/security/lifecycle/test IDs to force the mapping green. Register IDs only through the repository's canonical registries and their validation workflow.
- The next authorized activity is canonical mapping/registry reconciliation. Gift runtime code must wait until the mapping gate explicitly admits it.


## 8. Canonical capability registration audit — 2026-12-06

The Phase 5C workplan is merged at `docs/318-PHASE5C-GIFT-MEMBERSHIP-IMPLEMENTATION-WORKPLAN-v1.0.md`. This audit checks whether MON-012 can be promoted into the canonical capability and feature/entity/persistence registries without inventing hierarchy or IDs.

### 8.1 Canonical feature evidence

- `contracts/alignment/feature-inventory.v1.json` is generated from the master Blueprint and contains MON-012 / gift membership as a discovered feature.
- `contracts/capability/reconciliation-batches/Q-monetization.v1.json` contains MON-012 under the monetization/membership family, but its current `reconciliationState` is `BLUEPRINT_ONLY` and `admissionState` is null.
- The Q batch is not a complete L1-L4 hierarchy registration for the capability graph.

### 8.2 Capability graph blocker

- `contracts/capability/capability-contract-graph.v1.json` currently has `features: []` and `status: NOT_GREEN`.
- Its schema requires each feature to have complete `l1`, `l2`, `l3`, `l4` hierarchy, name, owner, status and exposure. It can additionally bind canonical API operations, entity IDs, persistence mapping IDs, permissions, state machine, events and evidence IDs.
- Current MON-012 evidence does not supply a verified complete hierarchy, capability owner assignment, API operation IDs, DTO IDs, security permission IDs or gift-specific lifecycle/evidence IDs.
- Historical hierarchy recovery includes older membership/monetization headings and L4 candidates without explicit L3. The recovery artifact itself records that such L3 values must not be inferred. It is unsafe to copy those historical candidates into the current capability graph as approved taxonomy.

### 8.3 Feature/entity/persistence registry blocker

- `contracts/capability/feature-entity-persistence-registry.v1.json` has no MON-012 record.
- Its schema requires a canonical domain ID, entity ID list, persistence mode, owner, status and evidence references.
- Existing `ENT-ENTITLEMENT-GRANT` and its D1-01 persistence mapping are reusable primitives, but do not identify the gift lifecycle entity or its persistence fields. Assigning the Grant entity as the only MON-012 entity would falsely imply the gift record/token/claim lifecycle is persisted by the Grant table.
- D1-01 / W07 is the intended owner boundary in docs/318, but the new gift entity and its fields have not been registered or admitted.

### 8.4 API/DTO/code evidence status

- The canonical feature API operation registry has no MON-012 records.
- Public API inventory/OpenAPI has no gift purchase, sender status, token rotation, recipient claim or recipient status operation.
- Existing order creation and Grant primitives are not gift API/DTO/runtime evidence.
- No gift-specific W01 route, W07 lifecycle module, security test, concurrency test or Evidence Registry record was found in the current main tree.

### 8.5 Required owner decision before promotion

The mapping owner must resolve the current canonical L1-L4 taxonomy and approve the capability owner/exposure before adding a graph record. Then the mapping owner must register the gift entity and field contract, gift persistence mapping, public API operations/DTO schemas, W01/W07 code ownership, security permissions, gift state machine/events and test/evidence claims in their respective authoritative registries.

No IDs are minted by this audit. No existing ID is repurposed. No graph or feature/entity registry status is changed to GREEN.

### 8.6 Admission decision

- `MON-012 = BLOCKED_NOT_GREEN`.
- `Implementation authorization = false`.
- `docs/318` is a contracted workplan, not an implementation authorization.
- The next permissible step is canonical taxonomy/owner resolution and evidence-bound registry registration. Gift runtime implementation remains blocked until the mapping admission gate passes.


## 9. Taxonomy and capability owner decision — 2026-12-06

The product owner instructed the implementation to continue and resolve the MON-012 blocker. The following canonical capability registration is now recorded:

- L1: `Q. Paid content, subscription and membership` (exact Blueprint heading)
- L2: `Membership` (membership category, consistent with the existing membership contract family)
- L3: `Gift membership` (exact MON-012 feature name)
- L4: `Gift purchase, issue, claim, expiry and revocation` (the lifecycle contracted by docs/318 Sections 3.1–3.4)
- Capability owner: `W07` (docs/318 authority table)
- Exposure: `PUBLIC_API` (W01 public adapter; W07 lifecycle authority)
- Existing dependencies only: `MON-002`, `MON-006`, `PAY-002`

The hierarchy is a current product taxonomy decision. Historical recovery artifacts remain non-authoritative and are not promoted. The capability graph now contains the MON-012 record and the Q batch is marked `MAPPING_IN_PROGRESS`.

This closes the taxonomy/owner/exposure blocker. It does **not** make MON-012 GREEN or authorize runtime code. API/DTO, gift lifecycle entity/fields/persistence, permissions, state machine/events, test and Evidence Registry mappings remain required. `Implementation authorization` remains `false` until those gates pass.

## 10. Admission status invariant

The taxonomy registration is complete for this feature, but the feature remains `BLOCKED_NOT_GREEN` for runtime implementation. The capability graph top-level status remains `NOT_GREEN`; the Q batch admission state remains `BLOCKED_NOT_GREEN`; no gift runtime, DDL, payment or production activation is authorized by this mapping change. The next mapping slice must register the gift-specific entity/fields/persistence and public API/DTO contracts before security/lifecycle admission is evaluated.



## 11. Gift entity, field and persistence registration — 2026-12-06

The taxonomy decision is followed by a registry-only proposal for the gift lifecycle data model. The identifiers below are registered as **PROPOSED/DRAFT** entries in the canonical registries; they are not runtime evidence and do not authorize DDL or code deployment.

- Entity: `ENT-GIFT-MEMBERSHIP`, catalog status `PROPOSED`, owned by W07 in D1-01.
- Field registry: gift identity, immutable sender/creator/plan snapshot, opaque D1-04 order/payment references, claim token digest/version, one-time beneficiary binding, Grant fulfillment marker, finance reconciliation, audit references and CAS version. Every field remains `PROPOSED`.
- Persistence identity: `PERSISTENCE-MON-012-GIFT-MEMBERSHIP-D1-01`, status `DRAFT`.
- Candidate contract: `contracts/persistence/GIFT-MEMBERSHIP-D1-01-persistence.v1.json`.
- Feature/entity/persistence registry: MON-012 references the gift entity, existing Grant and existing Order; status remains `BLOCKED`, persistence mode `MIXED`.

### Persistence boundaries

- Gift lifecycle record, append-only lifecycle events and transactional Grant outbox belong to the existing D1-01 Neon membership database through W07.
- Finance order, payment and refund facts remain exclusively in D1-04. D1-01 stores opaque references and immutable display/eligibility snapshots only; no cross-database foreign key or distributed transaction.
- The outbox is committed with the winning claim transition. W07 later invokes the existing `createEntitlementGrant` authority using `GIFT_REDEMPTION`; retry identity is the gift record ID.
- Raw claim tokens are never persisted. Only a unique digest, token version and optional key identifier are stored.
- No Payload collection, new Worker, new Neon database, Queue or production migration is introduced.

### Admission invariant

Entity and persistence records remain `PROPOSED_NOT_VERIFIED` / `DRAFT`; the feature registry remains `BLOCKED`; capability graph and MON-012 remain non-GREEN. API/DTO, permission, state machine/event, migration rehearsal, runtime, concurrency/security tests and Evidence Registry admission remain open. `Implementation authorization = false`.
