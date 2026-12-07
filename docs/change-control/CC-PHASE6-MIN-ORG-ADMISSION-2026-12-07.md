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


## 9. Final admission reconciliation — scope conflict and closeout

A further comparison against the canonical Organization contract `docs/304-ORGANIZATION-ENTERPRISE-AND-IP-PRINCIPAL-CONTRACT-v1.0.md` identifies a material product-contract dependency that the initial minimum-scope proposal did not resolve:

1. The canonical Organization contract says an enterprise account must have an active OrgMembership and its Organization must be `enterprise_verified = true`; enterprise verification / business-license validation is mandatory.
2. Organization creation is modeled as `DRAFT → PENDING_VERIFICATION → ACTIVE`; only the platform administrator may verify it. The minimum proposed slice previously excluded enterprise verification, but that exclusion cannot silently override the canonical contract.
3. The canonical contract describes Organization as an aggregate with MCN / enterprise / team / institution types and also names OrgTeam, OrgDepartment, OrgRoleAssignment and OrgBillingProfile. The approved Phase 6 admission slice intentionally excludes hierarchy and billing; the exact allowed Organization type and the relationship between the minimum group-buyer Organization and the broader enterprise model therefore need a recorded authority decision.
4. The current permission catalog already has organization-scoped permissions and role mappings (including `organization.member.read`, `organization.member.manage`, `organization.role.manage`, and `mcn_admin` / `mcn_editor` role grants), but this does not resolve the required verification gate or prove runtime enforcement. The legacy `org.*` permissions coexist with the newer `organization.*` permissions and require canonical selection, not duplication.
5. The current canonical API contract covers only four member operations; the additional lifecycle operations remain unmapped.
6. Audit correction: `contracts/schemas/common/audit-event.json` names W09 as the canonical append-only AuditEvent writer/schema owner. W06's PostgreSQL store is guarded by W09's SQL assertion. Organization audit integration must therefore use the existing W09-authorized append-only path; W06 is not a second canonical audit writer.

### Required authority decision before implementation admission

The product owner has approved beginning admission, but has not yet resolved the canonical Organization verification/type boundary. The existing contract requires verification for enterprise Organizations. There are two materially different product behaviors:

- **Strict enterprise buyer:** every group-buying Organization must pass enterprise verification before activation / seat purchase. Implement the existing verification lifecycle as a dependency, using the existing platform review authority.
- **Lightweight group buyer:** a non-enterprise group can buy seats without enterprise verification. This requires a formal amendment to docs/304 defining a separate group/workspace organization type and its legal/verification boundary; it cannot be inferred from the current contract.

No code or schema work should assume either behavior. The product owner must choose or amend the canonical product contract before implementation authorization can become true.

### Closeout result

- Admission preparation: **CLOSED — BLOCKED_EXTERNAL_PRODUCT_AUTHORITY**.
- Runtime implementation authorization: **FALSE / NOT GRANTED**.
- Production DDL / deployment: **NOT AUTHORIZED**.
- No canonical entity status, Mapping 0 feature status, Evidence Registry status or permission grant was promoted by this work.
- The approved admission scope and all unresolved decisions are preserved in this record. The next implementation step is gated solely on the organization buyer verification/type decision plus canonical registry reconciliation; do not restart broad repository discovery or reopen Phase 5.


## 10. Product-owner decision B — Lightweight Group Workspace

On 2026-12-07, the product owner selected **B**: a lightweight group buyer may create a `GROUP_WORKSPACE` without enterprise business-license verification. The workspace is a collaboration and seat-administration scope, not a legal entity.

The canonical amendment has been added on this branch to `docs/304-ORGANIZATION-ENTERPRISE-AND-IP-PRINCIPAL-CONTRACT-v1.0.md`. It explicitly preserves mandatory enterprise verification for Enterprise Organizations and prohibits a Group Workspace from claiming enterprise account status, legal-entity rights, organization wallet, invoice issuance, IP ownership, creator payouts or enterprise settlement. Transaction-level KYC/AML, sanctions, payment-provider checks and applicable law remain in force.

**The product verification/type blocker is resolved.** The remaining admission gate is now technical/governance reconciliation: canonical entity/field/persistence/API/permission/audit/evidence mappings, validators, and required Mapping 0 approval. Runtime implementation remains NOT AUTHORIZED until that gate passes.


## 11. Superseding status after decision B

This section supersedes the earlier closeout wording in §9 that listed the buyer verification/type decision as unresolved.

- Product-owner decision: **RESOLVED — B / GROUP_WORKSPACE**.
- Canonical contract amendment: **RECORDED ON THIS BRANCH** at `docs/304-ORGANIZATION-ENTERPRISE-AND-IP-PRINCIPAL-CONTRACT-v1.0.md`.
- Admission preparation: **PARTIAL — PRODUCT AUTHORITY RESOLVED; TECHNICAL MAPPING/GOVERNANCE OPEN**.
- Runtime implementation authorization: **FALSE / NOT GRANTED**.
- Production DDL / deployment: **NOT AUTHORIZED**.

The remaining work is no longer to ask the product owner to choose A/B. It is to reconcile the canonical entity catalog, field contracts, persistence inventory, API operation registry, permission mapping, W09 audit evidence and Mapping 0 / Evidence Registry. No registry status may be promoted without its required review and validators. The initial broad ORG-001..007 reconciliation must remain truthful; only the exact minimum Phase 6 slice may be admitted.


## 12. Phase 6 technical reconciliation progress

Product decision B is resolved. The minimum slice has now been separated from the broad ORG domain rather than attempting to close ORG-001..ORG-007 wholesale.

### Existing API surface discovered and reused

The current main OpenAPI already defines `createOrganization`, `listOrganizationMembers`, `inviteOrganizationMember`, `removeOrganizationMember` and `changeOrganizationMemberRole`. These are reused; no duplicate operation has been added. The detailed `contracts/api/organization-members.v1.json` is incomplete relative to OpenAPI and does not cover invitation acceptance, invitation revocation or member self-leave.

### New proposal artifacts on this branch

- `docs/change-control/CC-PHASE6-GROUP-WORKSPACE-CANONICAL-ADMISSION-2026-12-07.md` — minimum slice, ownership, scope boundaries, current evidence gaps and admission order.
- `contracts/api/phase6-group-workspace-api-proposal.v1.json` — proposes only accept invitation, revoke pending invitation and self-leave; explicitly not OpenAPI-bound.
- `contracts/entity/phase6-group-workspace-entity-proposal.v1.json` — proposed fields for Organization, existing canonical `ENT-ORG-MEMBERSHIP`, and OrgInvitation. New Organization/OrgInvitation canonical entity IDs are deliberately unassigned; no IDs are invented.
- `contracts/evidence/phase6-group-workspace-admission-gate.v1.json` — pending technical admission checklist; product decision evidence is recorded, not technical proof.

### Verified architectural facts

- W08 already has a Neon-only PostgreSQL runtime through the existing Hyperdrive binding and is the Creator/Organization domain owner.
- Current W08 store contract is creator-application focused; it has no Organization/OrgMembership/OrgInvitation persistence methods.
- Existing `GROUP_SEAT` is a Grant source discriminator in W07, not a complete seat inventory/assignment lifecycle.
- The canonical permission catalog contains both `org.*` and `organization.*` families. Canonical selection and role grants are not resolved.
- W09 remains canonical append-only AuditEvent authority; W06 must not become a second canonical writer.

### Current disposition

**PARTIAL — product and scope reconciliation recorded; technical admission remains BLOCKED_NOT_GREEN.** Canonical entity IDs, canonical permission family/role grants, final field ownership, persistence mapping, API/DTO binding, audit event binding, validator execution and governance review remain pending. Runtime implementation is still NOT AUTHORIZED. No canonical registry status has been promoted.


## 13. Authorization reconciliation — explicit local-role boundary

The existing role catalog does not safely authorize ordinary workspace creators by assigning the global `mcn_admin` role. That role currently carries organization permissions and is a legacy/MCN-scoped role; it must not be granted to every GROUP_WORKSPACE owner.

A scoped authorization proposal has been added at `contracts/authz/phase6-group-workspace-permission-proposal.v1.json`:

- W02 remains identity and global RoleAssignment authority.
- W08 OrgMembership.role is the local Owner/Admin/Member authority for one exact organization.
- W08 must load membership role server-side and evaluate it through the admitted authorization/CASL boundary, with exact organizationId and default deny.
- Existing `organization.*` permission names are proposed as the API-facing family because the current organization-members API contract already uses them. Legacy `org.*` permissions are not silently removed or aliased.
- Invitation accept, invitation revoke and self-leave permission identifiers remain PROPOSED only.
- Ordinary workspace creation must not grant global `mcn_admin` or platform Admin roles.

This is a genuine authorization admission gate. No role grants or permission catalog entries have been changed. Technical implementation authorization remains FALSE until canonical review, registry reconciliation and exact-SHA validators pass.


## 14. Latest admission checkpoint

The minimum-scope technical proposal set is now recorded on this branch:
- `contracts/entity/phase6-group-workspace-entity-proposal.v1.json`
- `contracts/api/phase6-group-workspace-api-proposal.v1.json`
- `contracts/authz/phase6-group-workspace-permission-proposal.v1.json`
- `contracts/evidence/phase6-group-workspace-admission-gate.v1.json`
- `docs/change-control/CC-PHASE6-GROUP-WORKSPACE-CANONICAL-ADMISSION-2026-12-07.md`

The four JSON proposals parse successfully at this checkpoint. This is syntax validation only, not the repository's contract/API/Mapping 0 CI validation.

**Remaining blocking authority decision:** confirm the proposed local-role model: W08 OrgMembership.role is the organization-local Owner/Admin/Member authority, W08 evaluates it through the existing authorization/CASL boundary using the exact organizationId, and ordinary workspace owners are never assigned global `mcn_admin` or platform Admin roles. This preserves W02 global RoleAssignment authority and avoids granting broad MCN privileges. The candidate permission namespace is `organization.*`; no permission catalog entries or grants have been changed.

Until this local-role authority decision and canonical entity-ID/permission registry review are accepted, the branch remains admission-only. No runtime code, migration, PR, merge, deployment or production DDL has been created or authorized.


## 15. Product-owner approval — organization-local role authority

On 2026-12-07, the product owner explicitly approved the proposed authorization boundary:

- W08 OrgMembership is the authority for organization-local Owner/Admin/Member roles.
- W08 authorization/CASL must use a trusted, server-loaded membership row and bind every decision to the exact organizationId; caller-supplied role or organization context is not trusted.
- W02 remains the authority for identity, sessions and global RoleAssignment.
- Creating or owning a normal GROUP_WORKSPACE must never grant global mcn_admin or platform Admin.
- Cross-organization access, missing/stale membership, unknown role/action and incomplete authorization context fail closed.

This resolves the product-owner authorization decision. It does **not** mean the existing CASL implementation already supports local membership roles. Current W08 CASL context is assembled from W02 session plus existing scoped/global role-assignment resolution; the organization-local membership lookup and policy integration are still technical work. The existing candidate permission family remains `organization.*`, subject to canonical registry/governance validation; no canonical permission IDs or role grants have been written.

### Updated disposition

- Local-role product authority: **APPROVED / RECORDED**.
- Technical CASL and W08 persistence integration: **PENDING**.
- Canonical entity/API/permission/persistence/audit/seat mapping: **PENDING**.
- Mapping 0 / Evidence Registry validators and governance review: **PENDING**.
- Runtime implementation authorization: **FALSE / NOT GRANTED**.
- Production DDL / deployment: **NOT AUTHORIZED**.

The next step is a focused technical reconciliation of W08's existing CASL input/context and persistence boundaries, then exact-SHA contract validation. Do not reopen the product decision or grant global roles as a workaround.


## 16. W08 local-role and Neon persistence technical reconciliation

Rechecked against current `main@7abfc476aa6f39528b01be1e92b1388d0341457d`. This is source inspection only; no runtime implementation or migration was written.

### 16.1 Authorization path findings

- `workers/W08-creator/src/authz/handler.ts` authenticates the principal through W02, reads account state and calls `resolvePermissionContextPostgres`; it does not query OrgMembership.
- `workers/W08-creator/src/authz/role-layer.ts` currently recognizes W02 scoped `mcn_admin` / `mcn_editor` organization assignments and `ip_principal` assignments. It has no W08 local Owner/Admin/Member membership resolver.
- `workers/W08-creator/src/authz/casl-policy.ts` turns those scoped assignments into legacy `org.*` rules. It does not currently derive `organization.member.read`, `organization.member.manage` or `organization.role.manage` from OrgMembership local roles.
- `workers/W08-creator/src/authorization.ts` is a second authorization implementation surface. Its `createW08AbilityForRoles` path consumes W02 RoleAssignment tuples and role-derived organization scope; it is not evidence that the internal `authz/handler.ts` path already uses local membership.
- The canonical permission catalog defines `organization.member.read`, `organization.member.manage` and `organization.role.manage` with minimum layer L4. Its current explicit grants assign these to scoped `mcn_admin` (and read to `mcn_editor`). Those grants are not a safe substitute for ordinary workspace-local Owner/Admin/Member roles.

**Required design resolution:** choose and consolidate one production authorization path before coding. That path must resolve the caller's active OrgMembership from W08-owned Neon data for the exact organizationId, map local roles to registered organization-scoped permissions, preserve global L0-L8/account-state checks, and deny on missing/stale/suspended membership, unknown role/action, or cross-organization resource attributes. Do not add local roles to W02 global layers or RoleAssignment, do not grant mcn_admin, and do not create a parallel evaluator.

### 16.2 Neon persistence findings

- W08 already uses the existing Hyperdrive-backed Neon PostgreSQL pool and `createPostgresW08CreatorStore`.
- Existing W08 Store methods and PostgreSQL migration cover CreatorApplication, Creator identity and creator-authorization audit only. They do not provide Organization, OrgMembership or OrgInvitation persistence.
- `ENT-ORG-MEMBERSHIP` is the only existing catalog record; it remains PROPOSED and its canonical field contract has an empty `fields[]`. Organization and OrgInvitation have no canonical entity IDs in the current catalog.
- The proposed Organization and OrgInvitation IDs remain intentionally unassigned. The existing `ENT-ORG-MEMBERSHIP` ID is reused, but its field contract still requires canonical review.

### 16.3 Updated admission state

- Product boundary B / GROUP_WORKSPACE: **VERIFIED — USER APPROVED AND RECORDED**.
- W08 local-role authority / no global mcn_admin: **VERIFIED — USER APPROVED AND RECORDED**.
- W08 membership-backed CASL integration: **MISSING — NOT IMPLEMENTED**.
- Canonical authorization-path consolidation: **BLOCKED — DESIGN REQUIRED**.
- Organization/OrgInvitation canonical entity IDs and OrgMembership fields: **PENDING REGISTRY OWNER**.
- W08 Neon organization persistence: **MISSING — NOT IMPLEMENTED**.
- Mapping 0 / Evidence Registry / contract validators: **NOT VERIFIED**.
- Runtime implementation authorization: **FALSE / NOT GRANTED**.
- Production DDL / deployment: **NOT AUTHORIZED**.

The next engineering task is a single focused authorization design decision within the already-approved boundary: make the W08 internal permission-check path consume trusted membership facts without accepting organizationId or role as caller authorization claims, and remove divergence between the two existing W08 CASL surfaces. Runtime coding remains gated by canonical registry admission and validation.


## 17. W07 GROUP_SEAT and approved BOTH-scope reconciliation

The product owner has approved both group membership purchase scopes: creator-level seats and platform-level seats. Rechecked W07 against current main.

### 17.1 What exists

- W07 `GrantSourceType` includes `GROUP_SEAT`; Grant records carry `ownerType` (`CREATOR|COMMUNITY|PLATFORM`), `ownerId`, `resourceScopeType` (`GLOBAL|CREATOR|CONTENT|COLLECTION`), `resourceScopeId`, beneficiary, source, lifecycle status, version and idempotency fields.
- This proves the Grant persistence primitive can label a group-seat source. It does not prove a group product, seat inventory, seat allocation, occupancy uniqueness, transfer/reclaim, or organization-to-Grant lifecycle exists.

### 17.2 Critical access mismatch

Current `workers/W07-subscription-commerce/src/entitlement-grant-access-postgres.ts` rejects the approved platform scope in two places:

- Its input type lists GLOBAL, but runtime validation accepts only CREATOR or CONTENT.
- Returned grant rows are required to have `owner_type = 'CREATOR'`, so PLATFORM grants cannot pass the current access decision.

Creator-level group seats may be representable as a GROUP_SEAT Grant with `ownerType=CREATOR`, the exact creator `ownerId`, and `resourceScopeType=CREATOR`; this still needs an actual seat allocation path and tests. Platform-level group seats require an explicit W07/W03 contract and implementation extension for `ownerType=PLATFORM` and `resourceScopeType=GLOBAL`, with exact scope validation and no creator/platform cross-use.

### 17.3 Required BOTH-scope invariants before admission

1. The order and immutable order-line snapshot identify `membershipScope=CREATOR|PLATFORM`; CREATOR scope records the exact creatorId.
2. Seat inventory is bounded by purchased quantity. Allocation is transactional and concurrency-safe; a seat cannot be double-occupied.
3. An active member occupancy is unique for a given purchased seat and organization; transfer/reclaim invalidates the previous occupancy before granting a new beneficiary.
4. Each allocation creates/reconciles exactly one GROUP_SEAT Grant with beneficiary and scope derived from server-owned order/seat records, never client role or scope claims.
5. CREATOR grants only satisfy the exact creator scope. PLATFORM grants only satisfy GLOBAL platform membership. Neither scope can satisfy the other.
6. Refund, dispute, cancellation, expiry, suspension and revocation reconcile both seat occupancy and Grant state idempotently.
7. W03 remains final access authority; W07 supplies verified Grant facts and does not independently bypass content policy.

**Disposition:** GROUP_SEAT source support is **PARTIAL**; creator-scope seat runtime is **NOT VERIFIED**; platform GLOBAL access is **BLOCKED by current evaluator**; full group-seat lifecycle is **MISSING**. Do not begin production or enable payment based on the source discriminator alone.



## 18. Canonical W08 authorization path — design decision recorded

The ambiguity between the two W08 CASL surfaces has now been resolved by following the existing approved contract, not by creating a new evaluator.

### Decision

- Canonical ability builder: `workers/W08-creator/src/authorization.ts::createW08AbilityForRoles`, exported through `src/index.ts`. This is the preferred server-side entrypoint already specified by `CC-1.1-W08-CASL-POLICY-ENGINE-2026-10-13.md` and the W08 README.
- Canonical production adapter to be refactored: `workers/W08-creator/src/authz/handler.ts::handlePermissionCheck`, which is the internal permission endpoint mounted by `src/worker.ts`.
- W02 remains the only source of identity, account state, global RoleAssignment and L0-L8 facts. The handler must continue authenticating from the W02 session and resolving those authoritative global facts through the existing W02 authority.
- W08 will additionally load active OrgMembership facts from its own Neon store, but only for the exact resource organization ID(s) required by the operation. Membership facts are a separate local authorization source; they must not be converted into W02 RoleAssignment or global role IDs.
- The canonical ability builder will accept a distinct trusted membership-grant input (not client role claims), validate each membership's organization ID and status, and emit only registered `organization.*` scoped grants for that exact organization. Unknown role, inactive membership, mismatched organization, duplicate/conflicting membership, or absent membership fails closed.
- Existing `authz/casl-policy.ts` and its callers must be migrated to the same canonical policy semantics or reduced to a compatibility adapter during one bounded migration. Two independent rule catalogs/evaluators must not remain as parallel authorities. Existing creator-application and scheduled-publish checks must retain their current behavior and tests through this refactor.

### Evidence from current main

- `src/worker.ts` mounts `handlePermissionCheck` at `POST /internal/authz/check-permission` and imports `evaluateCaslPermission` from `authz/casl-policy.ts` for other runtime checks.
- `src/authz/handler.ts` resolves W02 identity and queries W02-owned account/RoleAssignment facts, then invokes `evaluateCaslPermission`; it currently does not load OrgMembership.
- `src/authorization.ts` implements `createW08AbilityForRoles`, validating complete authoritative W02 RoleAssignment tuples against the canonical role/scope contract. `src/index.ts` exports this preferred entrypoint.
- The W08 README and CC-1.1 explicitly name `createW08AbilityForRoles` as the preferred server entrypoint, while CC-1.1 says the original policy module slice alone does not declare a production integration.

### Implementation boundary

This is a technical design resolution only. It does not claim the runtime adapter has been refactored, does not register new canonical permission IDs or role grants, and does not authorize runtime implementation before entity/permission registry admission and exact-SHA validation. No W02 global role changes and no production DDL are allowed.

- Canonical authorization path selection: **VERIFIED — CONTRACT-ALIGNED DESIGN RECORDED**.
- Membership-backed ability input and adapter refactor: **MISSING — NOT IMPLEMENTED**.
- Existing runtime behavior regression tests: **PENDING**.
- Canonical `organization.*` local role grants: **PENDING REGISTRY ADMISSION**.


## 19. Exact W08 Neon schema and permission-registry evidence correction

A second source-level inspection resolved the migration-path uncertainty and exposed a hard prerequisite that must not be papered over.

### Existing W08 Neon schema is not an organization schema

The exact canonical generated artifact is `workers/W08-creator/src/neon-postgres-migrations/0001_w08_d1_01_creator_authorization.sql`; its generator and template are under `workers/W08-creator/scripts/neon/`. The D1-01 label is historical domain naming: the migration manifest maps W08's owner schema into the shared Neon PostgreSQL `luckread` database through the existing Hyperdrive architecture. This is not authorization to restore D1 runtime.

The actual SQL creates exactly three tables: `creator_applications`, `creators`, and `creator_authorization_audit`. Its source/template comments explicitly state that membership tables are owned separately and are not created here. The existing W08 store/runtime therefore cannot perform OrgMembership reads today. Do not extend this generated migration by hand or pretend a membership table exists.

The current entity registry confirms:

- `ENT-ORG-MEMBERSHIP` is present but still `PROPOSED`; its field contract has an empty `fields` array.
- `Organization` and `OrgInvitation` have no assigned canonical entity IDs in the registry. Do not invent IDs.
- The implementation evidence record for `ENT-ORG-MEMBERSHIP` has no implementation, schema, migration, or test references and is `BLOCKED`.
- The persistence inventory says `NOT_APPLICABLE` with no adapter or migration references; this is a registry baseline, not evidence that the entity needs no persistence.

### Permission registry finding

The existing permission catalog already defines canonical `organization.member.read`, `organization.member.manage`, and `organization.role.manage`. However, the role catalog currently grants them to W02 scoped `mcn_admin` and `mcn_editor` RoleAssignment roles. That does not authorize translating the same grants to W08-local `Owner/Admin/Member`. The local-role mapping needs explicit permission-registry owner approval and must remain separate from W02 RoleAssignment.

### Gate correction

- W08 Neon org store: **BLOCKED — canonical Organization/OrgMembership/OrgInvitation field and persistence contracts absent**.
- Local role permission mapping: **PENDING — permission identifiers exist, but local role assignment mapping is not approved**.
- Exact migration path: **VERIFIED**; prior uncertain path references are replaced by the exact manifest-backed artifact path above.
- No runtime code, SQL migration, DDL, production apply, or Worker deployment was performed in this pass.

This prevents a false start: the next admissible implementation work is registry/schema admission for the W08 organization entities, not writing speculative SQL or wiring an authorization lookup against a nonexistent table.


## 20. Entity, lifecycle and persistence proposal reconciliation

The candidate model was reconciled against the existing Organization contract, enum registry and authorization-cache contract before any runtime implementation.

### 20.1 Preserve the shared Organization aggregate

The earlier candidate narrowed the shared Organization `type` enum to only `GROUP_WORKSPACE` and omitted `PENDING_VERIFICATION`. That would conflict with `docs/304` and could break existing MCN/enterprise/team/institution flows. The candidate now explicitly requires the existing variants to remain representable, adds GROUP_WORKSPACE without narrowing legacy values, and preserves `PENDING_VERIFICATION` plus `enterprise_verified`. Exact serialized legacy type literals and the full existing field set must be read from authoritative source/schema before migration; human-readable labels are not treated as enum evidence. Phase 6 operations still target only GROUP_WORKSPACE; enterprise verification semantics remain unchanged.

### 20.2 Align OrgMembership lifecycle with the canonical enum

The canonical `contracts/enums/organization-member-state.json` defines:

`INVITED → JOINED → ACTIVE → SUSPENDED → (ACTIVE | LEFT | REMOVED)`

The Phase 6 proposal now uses that exact enum, including `INVITED`. `joinedAt` is nullable until invite acceptance, and `createdAt` records when the membership row was created. Role values remain the approved local `owner`, `admin`, and `member` set for GROUP_WORKSPACE. Open membership uniqueness covers INVITED/JOINED/ACTIVE/SUSPENDED; LEFT/REMOVED history may remain while allowing a later invitation. The last ACTIVE Owner invariant is transactional and cannot rely on a row-level CHECK.

### 20.3 Preserve the subject-wide organization_version

`docs/302-AUTHORIZATION-CACHE-SECURITY-CONTRACT-v1.0.md` defines `organization_version` as a principal-wide security dimension that changes on organization membership join, leave, removal or role change. It is not interchangeable with one OrgMembership row's concurrency `version`.

A proposed W08 auxiliary table, `organization_subject_authorization_versions`, therefore holds one monotonically increasing version per W02 subject across all organization memberships. Membership mutations increment it in the same transaction. Organization restriction/suspension/dissolution must also invalidate affected members before cached access can be reused. This is proposal-only metadata; it does not become a W02 identity or RoleAssignment store.

### 20.4 Machine-readable registry changes

- `contracts/entity/entity-field-contract.v1.json`: added 10 `ENT-ORG-MEMBERSHIP` field records; the record and every field remain **PROPOSED**.
- `contracts/entity/entity-catalog.v1.json`: linked the existing `ENT-ORG-MEMBERSHIP` record to the governing contracts, lifecycle enum and candidate.
- `contracts/alignment/database-entity-persistence-inventory.v1.json`: changed the OrgMembership persistence declaration from the misleading `NOT_APPLICABLE` to **NOT_VERIFIED**, and linked the candidate persistence proposal. No migration ref or implementation ref is asserted.
- `contracts/entity/entity-implementation-evidence.v1.json`: explicitly retains `CONTRACT_ONLY / BLOCKED`; there are still no implementation, physical schema, migration, test or runtime evidence refs.
- New `contracts/persistence/PHASE6-GROUP-WORKSPACE-D1-01-PERSISTENCE-PROPOSAL.v1.json` proposes the three W08 business tables and the subject authorization-version support table, with same-domain FK rules, opaque W02 subject IDs, uniqueness/index candidates and transaction boundaries. It does not assign a migration ID/path or authorize application.

### 20.5 Remaining admission boundary

- Organization and OrgInvitation canonical IDs: **BLOCKED — registry-owner assignment required**.
- OrgMembership 10-field candidate: **RECORDED / PROPOSED only**, not approved schema.
- Organization and invitation field contracts: **NOT ADMITTED** until canonical IDs are assigned and registry records are reconciled.
- W08 persistence shape: **PROPOSED_NOT_APPLIED**; migration identity/path is intentionally unassigned pending owner inventory and change control.
- Local permission mapping: still pending permission-registry admission.
- Runtime implementation, production DDL, remote migration, deployment and production data import: **NOT AUTHORIZED**.

This pass closes the field-definition gap for the already-identified OrgMembership candidate without fabricating entity IDs or treating a candidate contract as production authority.


## 21. W01 / W08 / W06 / W09 organization audit path admission

### 21.1 Current source evidence

- W01 already has the existing `W08_CREATOR` and `W06_MODERATION` Service Bindings in `workers/W01-payload/wrangler.neon.jsonc`. W08 already has `W02_AUTH` and the existing Neon `HYPERDRIVE` binding. No new binding is required for the proposed orchestration.
- `workers/W01-payload/src/auth/w08-creator-client.ts` currently allowlists only existing creator and permission paths; organization mutation paths are not admitted. It forwards session credentials to W08, and W08 independently resolves the W02 session.
- `workers/W01-payload/src/moderation/w06-moderation-client.ts` already constructs trusted W01 transport headers and calls W06 through `W06_MODERATION`. Its fixed audit helpers include the commerce-order audit path.
- The W01 commerce-order route is an existing source precedent: it calls W07, validates the returned order DTO, then calls W06, verifies the exact event identity/action/target, and returns success only after durable W06 confirmation. On audit failure it returns 503 rather than reporting success.
- W06's current `requireW01Transport` and `persistImmutableAuditEvent` are fixed-operation patterns. No `/internal/audit-events/org-membership-operation` route exists in current main.
- `workers/W09-platform/README.md` and `contracts/schemas/common/audit-event.json` establish W09 as the canonical immutable AuditEvent schema owner; W06 is the existing facade/compatibility boundary and applies W09's append-only SQL guard. W08 must not create another AuditEvent writer.
- `docs/308` §5 expressly lists `org.member.added`, `org.member.removed` and `org.member.role_changed` as requiring a dedicated event contract. The existing `contracts/events/domain-completion.v1.json` lists those event names but does not define their detailed payload, actor, target, idempotency or replay semantics.

### 21.2 Proposed bounded flow — no topology changes

The proposed orchestration is W01 → W08 mutation → W06 audit, using the already-existing bindings. W08 remains the only writer for Organization/OrgMembership/OrgInvitation state; W09 remains the canonical AuditEvent schema/persistence owner; W06 exposes the fixed audit facade.

1. W01 authenticates the request through the existing W02 session path and obtains the W08 decision for the fixed organization operation and exact organization resource.
2. W01 submits a fixed mutation command to W08. W08 independently revalidates the W02 session, reads the active local membership from its own Neon database, checks the local role and organization boundary, and enforces last-Owner and expected-version rules.
3. The W08 state mutation and immutable idempotency/audit receipt commit in one W08 database transaction. W08 generates the stable event ID and saves the exact sanitized before/after/response snapshot; the client cannot supply event IDs, actor IDs or audit facts.
4. W01 submits the saved receipt to a proposed fixed W06 audit operation over the existing `W06_MODERATION` binding. W06 derives the actor from private W01 transport headers and writes through the W09-owned append-only AuditEvent store.
5. W01 returns mutation success only after the exact W06 event ID, action, target type and target ID are confirmed with 200 replay or 201 new persistence.

This does **not** claim a distributed transaction across W08 D1-01 and W09 D1-03. If the W06 call fails after the W08 commit, W01 returns 503; an exact retry with the same Idempotency-Key replays the stored W08 receipt and retries the same W06 event. Same-key/different-payload is a conflict. The persistence proposal now includes `organization_mutation_idempotency_receipts` to preserve this immutable result.

### 21.3 Explicit reliability limitation

The inspected W01/W08/W06 bindings do not prove an autonomous background audit-retry path for W08 organization mutations. W08 has no W06 binding and W10's current service binding is for W07; this proposal deliberately adds no Queue, Worker or Service Binding. Client exact-retry can recover an interrupted request, but autonomous drain when no client retries remains **NOT ESTABLISHED**. Before runtime admission, the owners must decide whether synchronous exact-retry is sufficient for v1 or identify an already-approved W10 execution path without changing topology. Do not hide this limitation or claim cross-database atomicity.

### 21.4 New proposal artifacts and disposition

- `contracts/events/PHASE6-GROUP-WORKSPACE-AUDIT-EVENT-PROPOSAL.v1.json`: proposed fixed action/target mapping, safe audit fields, W01 caller identity, W06 fixed route and W09 canonical owner. It is not a canonical event contract.
- `contracts/transport/PHASE6-W01-W08-W06-ORG-MEMBERSHIP-TRANSPORT-PROPOSAL.v1.json`: proposed fixed W01/W08 mutation + W01/W06 audit orchestration, explicitly reusing the three existing binding paths and adding zero topology.
- `contracts/persistence/PHASE6-GROUP-WORKSPACE-D1-01-PERSISTENCE-PROPOSAL.v1.json`: includes the W08 mutation receipt required for exact idempotent audit replay; it remains proposal-only.

Disposition:
- W01 existing W08/W06 bindings: **VERIFIED — SOURCE CONFIG EXISTS**.
- W01 W08 mutation routes: **MISSING — not in proxy allowlist or transport contract**.
- W06 OrgMembership audit route/event DTO: **MISSING — proposed only**.
- W09 canonical owner boundary: **VERIFIED — existing source/contract**.
- OrgMembership event payload taxonomy: **PARTIAL — names exist; detailed event contract remains missing**.
- Cross-DB retry semantics: **PROPOSED — no distributed atomicity claim; autonomous recovery unresolved**.
- Runtime, production migration, deployment and production DDL: **NOT AUTHORIZED**.


### 21.5 W06 must validate local-scope ALLOW without global-layer escalation

A final check of W06's current `requireModerationPermission` showed that it enforces moderation-specific global L6/L7 floors and a fixed moderation permission map. It cannot be reused unchanged for organization-local Owner/Admin/Member operations: the user's W02 global layer is not the source of the local workspace role.

The proposed organization audit route therefore requires a distinct fixed-operation validator in W06:

- W01 first obtains the operation ALLOW from W08's admitted local-membership-aware CASL path.
- W01 forwards the W08 decision, permission ID, resource type, policy version and subject ID through the existing private W01→W06 transport.
- W06 verifies the subject matches its trusted W01 principal, the permission matches the fixed audit-operation map, and resource scope equals the exact event `organizationId`.
- W06 records the W02 global layer as actor metadata only. It must not impose an unrelated global L4/L6/L7 threshold or treat Owner/Admin as W02 global roles.
- Unapproved permission IDs, absent ALLOW context, subject mismatch, policy mismatch, or organization-scope mismatch fail closed.

The candidate permission mapping is still subject to registry-owner admission: group workspace create and member join/leave require explicit canonical permissions; existing `organization.member.manage` and `organization.role.manage` can be reused only after the local-role mapping is approved. Existing W02 `mcn_admin/mcn_editor` RoleAssignment grants remain untouched.


## 22. W08 CASL local-role technical blocker (verified on main)

The preferred canonical builder is `workers/W08-creator/src/authorization.ts#createW08AbilityForRoles`. Its current input is `roleAssignments` only. It validates every role against `contracts/authz/layers.json` and the W02 role-to-scope map, derives scoped organization grants only from W02 organization-scoped RoleAssignment rows, and filters each grant by comparing the assignment's W02 layer to the permission catalog `minLayer`.

Therefore `Owner`, `Admin`, and `Member` from W08 OrgMembership cannot be passed as synthetic RoleAssignment rows. Doing so would violate the W02 global/scoped role authority boundary. Existing `organization.member.read`, `organization.member.manage`, and `organization.role.manage` permissions declare `minLayer: L4`, and current scoped grants use that W02 assignment layer comparison. The Phase 6 local-role path must not silently bypass this check or imply that a workspace Owner is a global L4 user.

Required design admission before implementation:

1. Extend the same canonical W08 ability builder with a separate trusted `orgMemberships` input (or one canonical adapter immediately beneath it), loaded by W08 from its own D1-01 store for the exact requested organizationId.
2. Define an explicit canonical permission grant source such as `W08_ORG_MEMBERSHIP`, separate from `W02_ROLE_ASSIGNMENT`, and have the registry owner decide how the current `minLayer: L4` semantics apply to this local source. Do not change global W02 RoleAssignment resolution.
3. Map only the approved local roles to explicit permissions, bind each CASL condition to the exact organizationId, and fail closed for missing/inactive/duplicate/stale memberships or unknown roles.
4. Add tests proving a normal GROUP_WORKSPACE Owner can manage only its own organization, cannot obtain another organization's access, and does not receive any W02/global role or platform permission.

Disposition: **BLOCKED — current CASL builder does not support W08-local OrgMembership as an authorization source.** The proposal records the required extension but no runtime code or canonical permission registry has been changed.


### 23.2 Enum schema mismatch resolved in the proposal branch

The canonical field schema previously omitted `allowedValues`, although existing field-contract records already used it. The schema now explicitly permits a non-empty unique string array for enum fields. The OrgMembership `role` and `status` fields record the full legacy vocabulary/state set from docs/304; the narrower GROUP_WORKSPACE subset remains enforced by the Phase 6 product contract and must be implemented conditionally by organization type.

This is a backwards-compatible schema clarification on the Phase 6 proposal branch. It does not promote any entity/field to VERIFIED and does not claim runtime validation.


## 24. Executable contract-validator support for enum fields

The existing field schema and both existing validators are now aligned for optional enum value sets:

- `contracts/entity/entity-field-contract.v1.schema.json` allows non-empty unique string `allowedValues` on field definitions.
- `scripts/entity-field-contract-check.mjs` and `scripts/entity-field-schema-contract-check.mjs` reject `allowedValues` on non-enum fields, empty/non-array values, non-string/empty entries, and duplicate values.
- Existing enum fields without explicit `allowedValues` remain valid; this avoids falsely promoting unrelated legacy records or requiring values where their authority is external (for example an enumRef).

Static source inspection confirms the new checks are present. **They have not yet been executed against this branch in CI/local runtime**, so their passing result is not claimed. The field registry remains `NOT_GREEN` and the OrgMembership fields remain `PROPOSED`.


## 25. Canonical registry authority and approval-path audit — 2026-12-08

A focused search of the current `main@7abfc476aa6f39528b01be1e92b1388d0341457d` found a governance gap that must be resolved before this branch can claim canonical admission.

### 25.1 Entity registry

The canonical `contracts/entity/entity-catalog.v1.json` explicitly declares:

- `noInference: true`
- `proposedEntitiesCannotDefineCanonicalModel: true`
- `entityRequiresExplicitAuthority: true`
- `entityRequiresEvidence: true`

However, the entity catalog JSON Schema only models `version/status/sourceOfTruth/records`; record fields include entityId, name, domainId, classification, status and evidenceRefs. The current `scripts/entity-catalog-check.mjs` checks duplicate IDs, allowed statuses, evidence presence and at least one VERIFIED entity. It does **not** capture or verify an authority owner, approval reference, approving identity, or approval status.

The reviewed topology/change-control sources require a Contract owner and explicit Blueprint/Data Change Control approval, but do not establish a reusable canonical Entity Registry owner or a formal entity-ID assignment workflow for this Phase 6 slice. Repository search did not locate a definitive registry-owner record. This is not permission to infer that W08, W01, or the product owner individually owns the global entity registry.

**Disposition:** keep Organization and OrgInvitation canonical IDs unassigned; keep ENT-ORG-MEMBERSHIP and its ten fields PROPOSED. Obtain a named registry owner/approver and explicit approval reference through the repository's authorized governance process before canonical promotion.

### 25.2 Permission registry

The existing MON-012 permission proposal is a direct precedent. It identifies W08 as `decisionAuthority` for runtime authorization but separately records `permissionCatalogOwnerApproval: PENDING`, and its non-goals explicitly prohibit adding candidate permission IDs or modifying W08 without catalog-owner approval.

The Phase 6 proposal follows that same separation. W08 being the runtime authorization decision authority does not prove that W08 is the permission-catalog approver. The reviewed `permissions.json` and feature-action registry do not themselves name a catalog approver or a reusable approval workflow. No named canonical permission-catalog owner was established by the inspected sources.

**Disposition:** keep new candidate permission IDs and local-role mappings out of canonical `permissions.json` and the feature-action registry until the catalog owner and approval evidence are explicitly identified. Do not use the exceptional L8 genesis approval workflow as a generic registry-approval mechanism; it is narrowly scoped to one-time privileged-account bootstrap.

### 25.3 Validator implication

The entity catalog checker is a structural validator, not a governance-approval validator. A future hardening change may add authority/approval evidence requirements, but it must first define a backward-compatible migration for existing VERIFIED/PROPOSED records and obtain approval from the actual registry owner. Do not bolt mandatory fields onto the catalog and silently invalidate the current baseline, and do not mark a registry green based only on the current structural checker.

### 25.4 Current disposition

- Entity registry authority: **BLOCKED — owner/approval path unidentified**
- Permission registry authority: **BLOCKED — catalog owner/approval path unidentified**
- Runtime implementation authorization: **FALSE**
- Production DDL/deployment: **NOT AUTHORIZED**
- No canonical IDs, permission IDs, entity statuses, or Mapping-0 statuses were promoted.


### 25.5 Related canonical gates checked

The R4 Feature→Domain→Entity/Persistence gate in `docs/42-P0-R4-FEATURE-ENTITY-PERSISTENCE-OWNERSHIP-GATE-v1.0.md` requires each persistent entity to have exactly one authoritative owner and each admitted mapping to be VERIFIED with evidence. It also prohibits deriving ownership from table names, Payload collections, API names or feature-name similarity. This supports keeping the Phase 6 entity proposal blocked until the ownership/authority edge is explicit.

`docs/174-CANONICAL-ID-ENTITY-REFERENCE-UNIQUENESS-CONTRACT-v1.0.md` governs stable resource IDs, namespaces, uniqueness, non-reuse and references. It does not define a procedure for minting the separate `ENT-*` entity-catalog identifiers; it cannot be used as an implied Entity Registry approval.

The prior AUTH-001 and AUTH-002/003 Change Controls demonstrate that entity ownership can be reconciled by a feature-scoped decision without promoting the entity catalog or Mapping 0 globally. They do not name a standing registry approver or define a universal entity-ID issuance workflow.


## 26. Delegated registry approval authority — 2026-12-08

The product owner explicitly replied **"授权"** to the request to delegate Phase 6 entity-registry and permission-catalog approval authority to the assistant acting on the owner's behalf. The exact scope, exclusions and identity limitation are recorded in `docs/change-control/CC-PHASE6-REGISTRY-APPROVAL-DELEGATION-2026-12-08.md`.

This resolves the previously unidentified *approver assignment* for the bounded Phase 6 work only. It does not mean that all proposed entities, fields or permissions are automatically approved, and it does not bypass evidence, schema, ID uniqueness, permission-source semantics, API/persistence mapping or validators.

Decision for this checkpoint:
- The existing `ENT-ORG-MEMBERSHIP` identifier may be used; its Phase 6 additive field proposal can proceed to explicit review under the delegated authority. Its status remains non-VERIFIED until implementation evidence exists.
- Organization and OrgInvitation IDs remain unassigned until their complete canonical field models and legacy Organization compatibility are reconciled.
- The Phase 6 permission proposal may proceed to canonical permission-source review. Do not add permission entries or role grants until the W08-local OrgMembership grant source is represented without changing W02 global RoleAssignment/minLayer semantics.
- The delegated authority is not a GitHub account signature or review approval.
- Runtime implementation authorization remains FALSE; production DDL/deployment/payment/tax/payout remain unauthorized.
