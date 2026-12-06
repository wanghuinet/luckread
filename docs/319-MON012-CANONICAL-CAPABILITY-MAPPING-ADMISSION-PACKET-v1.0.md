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

## 3. Taxonomy resolution

The capability graph schema requires complete L1/L2/L3/L4 values. Current Q-batch data gives a broad membership/monetization family but not an approved complete hierarchy. Historical recovery artifacts contain legacy headings and explicitly flag L4 candidates with no explicit L3. Do not infer or silently promote legacy taxonomy.

The canonical taxonomy owner must approve:
- current L1 and L2 path for MON-012;
- explicit L3 capability grouping (or a documented schema/governance change if L3 is not applicable);
- explicit L4 gift membership capability name;
- accountable capability owner and client exposure;
- dependencies on existing order, payment-finality, Grant and identity capabilities.

## 4. Registration sequence after taxonomy approval

1. Register MON-012 in the capability graph with approved hierarchy, owner, exposure and only already-canonical dependency IDs.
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
