# Phase 6 Group Membership — Canonical Capability Admission Packet

- Date: 2026-12-07
- Decision: **B / GROUP_WORKSPACE**
- Status: **BLOCKED_NOT_GREEN**
- Runtime implementation authorization: **FALSE**
- Production DDL/deployment/payment activation: **NOT AUTHORIZED**
- Baseline: `main@7abfc476aa6f39528b01be1e92b1388d0341457d`

## 1. Exact Phase 6 slice

Minimum vertical slice:
1. Create a `GROUP_WORKSPACE`; creator becomes initial Owner.
2. List members and invite a user.
3. Invitee accepts; Owner/Admin revokes a pending invitation.
4. Owner/Admin removes a member; a member can leave voluntarily.
5. Manage bounded Owner/Admin/Member roles.
6. Enforce tenant isolation and preserve at least one active Owner.
7. Connect purchased seats to exact group entitlements in the later W07 integration slice.

Excluded: MCN, creator binding, creator contracts/revenue split, OrgTeam/OrgDepartment hierarchy, enterprise billing/wallet/settlement, IP ownership and analytics.

## 2. Existing canonical capability IDs — reuse, do not mint IDs

This is a vertical slice across existing features, not a new feature ID:

| Existing ID | Canonical name | Phase 6 relationship |
|---|---|---|
| ORG-001 | organization/company | Organization aggregate and workspace type |
| ORG-003 | teams/departments/members | OrgMembership and invitation lifecycle subset |
| AUTHZ-006 | organization/team scope | Exact workspace scope and isolation |
| MON-006 | entitlement | W07 group-seat entitlement dependency |
| PAY-002 | orders | W07 order/payment source dependency |

Do not mark these broad features GREEN; their complete scope exceeds this Phase 6 slice.

## 3. Domain authority

- W02: User identity/session and global RoleAssignment authority.
- W08: Organization(GROUP_WORKSPACE), OrgMembership, OrgInvitation lifecycle and business state; existing Neon PostgreSQL D1-01 via existing Hyperdrive.
- W08 CASL evaluates trusted permission context; it does not replace ownership, membership, lifecycle or last-Owner business invariants.
- W01: only public API/DTO entry for APP/H5/PC; no direct database access.
- W07: group product, order, paid seat assignment lifecycle and GROUP_SEAT Grant source; reuse existing order/Grant primitives.
- W03: final content access decision from valid scoped grants.
- W06: governance policy; W09: canonical append-only AuditEvent writer/schema authority.

No new Worker, database, Queue, Service Binding, Payload Core modification, D1 adapter or cross-database transaction. D1-04 order/payment facts are opaque references only.

## 4. Product invariants

- GROUP_WORKSPACE is a collaboration and seat-administration scope, not a legal entity.
- Workspace creation/activation does not require enterprise business-license verification.
- Membership does not set `User.account_type=enterprise` or grant enterprise billing, organization wallet, invoice issuance, IP ownership or creator payout rights.
- Enterprise Organization types retain mandatory verification under docs/304.
- Each group seat is scoped to the exact creator-level or platform-level product purchased. Creator-level purchase cannot grant platform-wide entitlement.
- One active seat binds to at most one active member; prevent oversell and double allocation.
- Membership and paid entitlement are separate facts. A member need not have a paid seat; a seat does not make its user Owner/Admin.
- Member removal/leave immediately invalidates organization authorization; W07 seat/Grant consequences are source-scoped and cannot revoke unrelated entitlements.
- At least one active Owner remains. Concurrent removal/role change uses transactional/CAS protection.
- Invitation token is high entropy, digest-only at rest, one-time, expiry-bound and never logged. Acceptance binds the authenticated invitee atomically.
- Protected mutations are organization-scoped, idempotent, version-checked and audited through W09.

## 5. Existing API evidence and gaps

Already present in OpenAPI; reuse, do not duplicate:
- `createOrganization` — POST `/v1/organizations`
- `listOrganizationMembers` — GET `/v1/organizations/{organizationId}/members`
- `inviteOrganizationMember` — POST `/v1/organizations/{organizationId}/members/invitations`
- `removeOrganizationMember` — DELETE `/v1/organizations/{organizationId}/members/{memberId}`
- `changeOrganizationMemberRole` — POST `/v1/organizations/{organizationId}/members/{memberId}/role`

The detailed `contracts/api/organization-members.v1.json` currently documents only four member operations and omits the already-present create operation. OpenAPI presence does not prove runtime implementation or W08 persistence.

Missing minimum lifecycle operations (proposal only): invitation acceptance, pending invitation revocation/expiry, and member self-leave. Do not add these to canonical OpenAPI/API inventory before review.

## 6. Current canonical registry gaps

- Entity catalog: only `ENT-ORG-MEMBERSHIP` exists; status PROPOSED.
- Field contract: `ENT-ORG-MEMBERSHIP` has no fields.
- Implementation evidence: CONTRACT_ONLY/BLOCKED; no implementation/schema/migration refs.
- Persistence inventory: NOT_APPLICABLE; no W08 organization Neon migration.
- Cross-system mapping: ORG-001..ORG-007 remain UNRESOLVED; this minimum slice cannot promote the broader features.
- Permission catalog has both `org.*` and `organization.*` families, including `org.create`, `organization.member.read`, `organization.member.manage`, `organization.role.manage`. Canonical family selection and role grants remain unresolved; do not duplicate aliases or silently grant permissions.
- W09 is canonical append-only audit authority; W06 is not a second canonical writer.

## 7. Required admission sequence

1. Approve Organization/GROUP_WORKSPACE, OrgMembership and OrgInvitation entity/field contracts.
2. Select canonical permission family and role-to-permission mapping; prove no platform-role escalation.
3. Review invitation accept/revoke and self-leave API proposal; then reconcile DTO/OpenAPI/API inventory.
4. Approve W08 D1-01 Neon persistence mapping and migration candidate; no production apply.
5. Bind protected mutations to W09 audit path and W06 governance policy.
6. Bind W07 GroupSeat lifecycle to existing GROUP_SEAT Grant and order authority; no duplicate order/Grant model.
7. Run contract/API/Mapping 0/Evidence Registry validators on exact branch SHA and obtain explicit reviewed admission.
8. Only after admission, implement W08 organization runtime + tests as one vertical slice; then W07 seat lifecycle integration as the next bounded slice.

## 8. Explicit non-claims

This packet does not claim Organization/OrgMembership/OrgInvitation runtime exists, OpenAPI operations are implemented, GROUP_SEAT source means group commerce exists, Mapping 0/Evidence Registry is GREEN, or runtime/production migration/deployment/payment is authorized.

**Disposition:** Product decision B is resolved. Technical admission remains BLOCKED_NOT_GREEN.

## 9. Authorization admission boundary

The local Owner/Admin/Member role is stored as part of W08 OrgMembership and is not a W02 global RoleAssignment. Creating a GROUP_WORKSPACE must not assign global mcn_admin/admin. W08 must load current membership and exact organizationId server-side and evaluate local-role permissions through the admitted authorization/CASL boundary. Existing `organization.*` permissions are the preferred API-facing candidate family because the existing API contract uses them; legacy `org.*` identifiers are not silently removed. See `contracts/authz/phase6-group-workspace-permission-proposal.v1.json`. This proposal is pending canonical review and grants no permissions.
