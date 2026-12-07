# Phase 6 Registry Approval Delegation Record

- Record ID: PHASE6-REGISTRY-APPROVAL-DELEGATION-2026-12-08
- Date: 2026-12-08
- Scope: Phase 6 minimum Organization / Group Workspace admission only
- Status: AUTHORITY_DELEGATED; INDIVIDUAL REGISTRY CHANGES REQUIRE EXPLICIT DECISION RECORDS

## 1. Delegation source

The user explicitly answered "授权" to the request:

> Whether the user, as LuckRead project final owner, authorizes the assistant to approve the entity registry and permission catalog changes required for Phase 6.

This records delegated authority for the assistant to prepare, decide, and commit narrowly scoped Phase 6 entity-registry and permission-catalog changes on the existing `phase6-min-org-admission` branch, subject to the canonical contracts, evidence requirements, and fail-closed validators.

Approving authority: LuckRead project owner.
Delegated operator/approver: ChatGPT agent acting only under the user's explicit authorization in this conversation.
Identity limitation: this conversation-level authorization is not a GitHub account signature, CODEOWNERS rule, or cryptographic identity assertion. Do not represent it as a GitHub review approval.

## 2. Delegated scope

- Existing canonical `ENT-ORG-MEMBERSHIP` field contract and its Phase 6-specific additive proposal.
- Phase 6 organization-local permission mappings and new permission identifiers, provided they remain distinct from W02 global RoleAssignment/layer roles.
- Related Phase 6 evidence-gate and change-control records.

## 3. Explicit exclusions

This delegation does NOT authorize:
- inventing canonical IDs for Organization or OrgInvitation without a reviewed complete entity/field model and uniqueness check;
- marking any entity or field VERIFIED without runtime, persistence and test evidence;
- changing unrelated entities, permissions, role layers or global RBAC behavior;
- creating or modifying production DDL, running migrations against production, deploying, enabling live payments/refunds/tax/payouts, or opening markets;
- merging any PR.

## 4. Mandatory approval conditions

1. Preserve W02 as the sole identity/session and global RoleAssignment authority.
2. Preserve W08 OrgMembership as the source of organization-local Owner/Admin/Member roles, scoped to the exact organizationId.
3. Never synthesize W02 RoleAssignment rows for local roles or grant global `mcn_admin` / platform Admin to a GROUP_WORKSPACE Owner.
4. Preserve legacy Organization variants and enterprise verification.
5. Keep creator-level and platform-level group-seat entitlement scopes distinct.
6. Record each approved canonical change and its evidence; leave implementation authorization false until the remaining API, persistence, audit, transport, runtime and test gates pass.

## 5. Current decision

Delegated registry approval authority is established for the bounded Phase 6 scope. This resolves the previously unidentified approver/authority blocker only. It does not make the Phase 6 admission gate green and does not authorize runtime implementation by itself.


## 6. Explicit Phase 6 entity-field decision — 2026-12-08

Under the delegated authority above, the Phase 6 additive ten-field contract for the already-existing canonical entity `ENT-ORG-MEMBERSHIP` is **APPROVED AS A CONTRACT PROPOSAL**:

- `membershipId`
- `organizationId`
- `subjectId`
- `role`
- `status`
- `version`
- `joinedAt`
- `updatedAt`
- `endedAt`
- `createdAt`

Approval conditions:
1. Preserve the complete existing OrgMembership role vocabulary: `owner/admin/manager/editor/analyst/billing/member`. GROUP_WORKSPACE runtime may enforce the narrower `owner/admin/member` subset only when the Organization type is GROUP_WORKSPACE; do not narrow the shared entity enum.
2. Preserve membership states `INVITED/JOINED/ACTIVE/SUSPENDED/LEFT/REMOVED` and reconcile them with the canonical organization-member-state enum/state machine.
3. Keep the existing canonical entity ID `ENT-ORG-MEMBERSHIP`; do not create a duplicate entity.
4. The field contract/entity catalog remain `PROPOSED` because approval of the data contract is not implementation verification. Do not set fields or entity to `VERIFIED` until persistence, runtime, migration and executable evidence exist.
5. This decision does not approve incomplete Organization or OrgInvitation entity models/IDs and does not approve permission catalog entries whose grant-source semantics remain unresolved.
