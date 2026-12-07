# Change Control — Phase 6 Minimum Organization Capability Admission

- ID: CC-PHASE6-MIN-ORG-ADMISSION-2026-12-07
- Date: 2026-12-07
- Status: ADMISSION_IN_PROGRESS — IMPLEMENTATION_NOT_AUTHORIZED
- Parent: `docs/313-CREATOR-COMMERCIAL-ENTITLEMENT-PLATFORM-MASTER-EXECUTION-CONTRACT-v1.0.md`
- Organization authority: `docs/04-WORKER-MASTER-v1.0.md`, `docs/304-ORGANIZATION-ENTERPRISE-AND-IP-PRINCIPAL-CONTRACT-v1.0.md`
- Existing blocker: `contracts/alignment/mapping-batches/ORG-001-007-CREATOR-001-007-real-evidence-reconciliation.v1.md`
- Base: `main@7abfc476aa6f39528b01be1e92b1388d0341457d`

## 1. Product-owner decision

On 2026-12-07, the product owner explicitly approved starting the admission process for the minimum organization capability required by Phase 6 Group Membership, and authorized runtime implementation only after canonical admission passes.

This approval is limited to the admission process and the scope below. It does not bypass the canonical Mapping 0 / Evidence Registry gate, authorize production DDL, or authorize deployment/payment/tax/payout operations.

## 2. Admitted-for-review scope (not yet implementation-admitted)

1. W08-owned Organization aggregate and OrgMembership persistence/runtime.
2. W08-owned OrgInvitation lifecycle: create, accept, expire/revoke.
3. Member leave/removal lifecycle with organization-scoped Owner/Admin permissions.
4. Last-active-Owner invariant: removing, suspending, or leaving as the last active Owner must fail unless an approved owner-transfer path has completed.
5. W06 audit evidence for organization creation and membership/invitation/role/owner changes.
6. W02 remains the sole identity/session and global RoleAssignment authority; W08 consumes authenticated principal facts and does not create a second identity or global role store.
7. W01 remains the sole public API facade; APP/H5/PC must not call W08 or the database directly.
8. Reuse existing Neon/PostgreSQL, Hyperdrive, service bindings and execution facilities.

## 3. Explicit exclusions

- MCN model and creator-to-organization binding.
- Departments, teams, nested hierarchy and workspace features.
- Creator contracts, revenue split, organization wallet, billing, settlement and organization analytics.
- IP Principal / RightsHolder transfer or enterprise verification workflows beyond what is strictly required by existing contracts to keep the minimum organization entity safe.
- Any new Worker, database, Queue, Service Binding, D1 adapter, Payload Core modification, or parallel identity/role/entitlement/order/payment authority.
- Production schema execution, production rollout, live payment/refund/tax/payout enablement.

## 4. Required authority and implementation boundaries

| Concern | Owner | Boundary |
|---|---|---|
| Identity/session facts | W02 | Authenticate principal; no organization business persistence |
| Organization and membership business state | W08 | Organization, membership, invitation lifecycle and scoped invariants |
| Public API | W01 | Facade only; no direct DB writes |
| Audit | W06 | Durable audit through existing governance boundary |
| Group-seat commercial/order/Grant | W07 | Reuse existing commerce and GROUP_SEAT Grant; no org membership ownership |
| Content access | W03 | Enforce the exact creator/platform entitlement scope |
| Async execution | W10 | Existing queue/workflow facilities only |

## 5. Admission work required before implementation

- Reconcile the minimum slice against the canonical Organization/IP Principal and Group Membership contracts.
- Resolve the exact entity IDs, API operation IDs, permission IDs, state machine, persistence mapping and Worker ownership for only this slice.
- Define how the existing organization-members API contract is implemented without inventing incompatible operations or fields.
- Inspect the W08 current store/migration/runtime and the W06 audit contract for reusable primitives; no assumed file paths or inferred runtime evidence.
- Add exact code/test/evidence references to the canonical mapping graph and Evidence Registry.
- Run the repository's applicable Mapping 0 validators and contract CI on the exact candidate commit.
- Obtain the canonical governance decision required to change implementation authorization from false to true. Do not flip the flag by editing a status line.

## 6. Admission exit criteria

Admission is PASS only when:
- all canonical references resolve and agree;
- the minimum entity/API/permission/state/persistence graph is complete;
- W08/W02/W01/W06 boundaries are verified against current source;
- no unrelated ORG-002..ORG-007 or CREATOR capabilities are falsely marked complete;
- required validators and contract CI pass on the exact commit;
- the canonical reconciliation record explicitly records the reviewed authorization decision.

Until then, status remains `ADMISSION_IN_PROGRESS — IMPLEMENTATION_NOT_AUTHORIZED`. Runtime code and schema migrations must not be started.

## 7. Delivery rule after admission

Once the canonical gate is PASS, implement one complete Phase 6 organization foundation vertical slice on a dedicated branch/PR, including real Neon runtime, authorization, idempotency/concurrency, audit, negative/security tests and exact CI evidence. Then continue Phase 6 group-seat purchase, allocation, transfer/reclaim and revocation by reusing existing W07 commerce and Grant authorities. Do not merge without explicit user instruction.


## 8. Evidence reconciliation update — 2026-12-07

The following are exact current-main observations; they are not implementation claims.

### 8.1 Entity and persistence authority

- `contracts/entity/entity-catalog.v1.json` contains `ENT-ORG-MEMBERSHIP` / `OrgMembership` with status `PROPOSED`; no `Organization` or `OrgInvitation` entity record was found in the catalog.
- `contracts/entity/entity-field-contract.v1.json` records `ENT-ORG-MEMBERSHIP` as `PROPOSED` with an empty `fields[]`.
- `contracts/entity/entity-implementation-evidence.v1.json` records `ENT-ORG-MEMBERSHIP` as `CONTRACT_ONLY`, with no implementation, schema or migration evidence.
- `contracts/alignment/database-entity-persistence-inventory.v1.json` records the membership persistence as `NOT_APPLICABLE`, with no implementation or migration reference.
- Therefore this admission must first define the canonical Organization, OrgMembership and OrgInvitation entity/field/persistence contracts. It must not add tables or migrations before those contracts and their governance gates are approved.

### 8.2 API and permission evidence

- Existing `contracts/api/organization-members.v1.json` defines only list members, invite member, remove member and change member role.
- It does not define organization creation, invitation acceptance, invitation revocation/expiry or member self-leave operations. The required minimum slice must resolve these API/DTO/OpenAPI operation gaps rather than claim the current four operations cover the lifecycle.
- `contracts/authz/permissions.json` already contains `organization.member.read`, `organization.member.manage`, `organization.role.manage`, and legacy `org.*` entries including `org.create`. Existing permission names do not by themselves prove W08 route enforcement or role-to-permission grants for this feature.
- `workers/W08-creator/README.md` states W08 hosts a bounded CASL evaluator but is not yet production-integrated through an admitted public route/transport. Its current `W08CreatorStore` contract is creator-application focused, not organization persistence.

### 8.3 Audit authority correction

- `contracts/schemas/common/audit-event.json` assigns canonical AuditEvent authority to D1-03 / W09 as append-only schema writer; W06 is a legacy compatibility writer until its separate adapter slice.
- W06 currently has `audit-event-store-postgres.ts`, whose SQL is guarded by W09's `assertW09AuditEventStatement`, and its Neon runtime exposes an AuditEventStore. This is reusable plumbing, not proof that the required organization action allowlist, durable receipt and W01 mutation gating are admitted.
- Do not describe W06 as the canonical AuditEvent schema owner. Admission must preserve W09's append-only authority and bind W06 governance action policy to the existing store/API boundary.

### 8.4 Canonical gate and operational constraints

- The ORG/CREATOR reconciliation remains `BLOCKED_NOT_GREEN` with `Implementation authorization: false`.
- The B01-B03 bridge and canonical cross-system mapping remain `NOT_GREEN`; ORG-001..ORG-007 remain unresolved. Only the exact Phase 6 minimum capability may be reconciled; unrelated ORG/CREATOR features must remain unresolved.
- Repository Issues are disabled (GitHub API returned HTTP 410), so this admission is tracked in this dedicated change-control branch rather than by an issue.
- The applicable local validation entrypoints on the repository package manifest include `npm run mapping:0:verify`, `npm run mapping:0:evidence:verify`, `npm run contract:ci` and the entity-catalog checker invoked by unified preflight. These must be run from a checked-out candidate commit; no CI result is claimed here.

### 8.5 Current decision

**Admission remains BLOCKED / IMPLEMENTATION_NOT_AUTHORIZED.** Product-owner approval has been recorded, but the repository's canonical entity, API, permission, persistence and Mapping-0 governance records have not yet passed their required admission checks. No runtime code, schema migration, PR or production operation is authorized by this update.
