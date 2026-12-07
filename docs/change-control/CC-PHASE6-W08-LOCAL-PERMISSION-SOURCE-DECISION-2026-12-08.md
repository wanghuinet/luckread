# Phase 6 W08 Organization-Local Permission Source Decision

- Record ID: PHASE6-W08-LOCAL-PERMISSION-SOURCE-DECISION-2026-12-08
- Date: 2026-12-08
- Scope: Phase 6 minimum GROUP_WORKSPACE authorization admission
- Status: DESIGN_APPROVED_CATALOG_AND_RUNTIME_VALIDATION_PENDING
- Governing approval: `docs/change-control/CC-PHASE6-REGISTRY-APPROVAL-DELEGATION-2026-12-08.md`

## 1. Decision

W08 authorization MUST preserve two independent grant sources:

1. `W02_ROLE_ASSIGNMENT`: existing canonical global/scoped role assignments, existing role-to-permission mapping, and existing `minLayer` checks remain unchanged.
2. `W08_ORG_MEMBERSHIP`: trusted, server-loaded, active `OrgMembership` facts. These grants are local to one exact `organizationId` and are resolved from the membership role. They are not W02 RoleAssignment records and are not assigned a synthetic L-layer.

For the W08-local source, `minLayer` is not a substitute for membership role authorization. The permission contract must represent source-specific grants explicitly. A W08-local grant is allowed only where the permission definition explicitly admits `W08_ORG_MEMBERSHIP`; it must never be inferred from the existing W02 L4 role map. The existing W02 path continues to enforce `minLayer` exactly as it does today.

The preferred canonical builder remains `createW08AbilityForRoles`. It may accept a separate trusted OrgMembership-grant input or delegate to one canonical adapter immediately beneath it. The internal permission endpoint must converge on this builder; no second divergent CASL evaluator is approved.

## 2. Exact local role mapping proposal

All mappings below are for Organization type `GROUP_WORKSPACE` only and are bound to the one exact organization ID. They do not alter legacy MCN/enterprise organization behavior.

| W08 local role | Permission | Decision |
|---|---|---|
| Owner | `organization.member.read` | Allow |
| Owner | `organization.member.manage` | Allow, subject to final-owner and protected-role invariants |
| Owner | `organization.role.manage` | Allow; cannot remove/demote the final active Owner |
| Owner | `organization.invitation.revoke` | Allow for pending invitations in the same organization |
| Admin | `organization.member.read` | Allow |
| Admin | `organization.member.manage` | Allow for ordinary members only; cannot remove/demote Owner or manage another Admin |
| Admin | `organization.invitation.revoke` | Allow for pending invitations in the same organization |
| Member | `organization.member.read` | Allow |
| Member | `organization.member.leave.self` | Allow only for the authenticated subject's own membership; last active Owner cannot leave |

The local role vocabulary is exactly `owner`, `admin`, `member` for GROUP_WORKSPACE. The shared OrgMembership entity retains its complete legacy role vocabulary. No local role is added to `contracts/authz/layers.json` or W02 `x-role-permissions`.

## 3. Session-bound actions that are not membership-role grants

- `organization.group_workspace.create`: requires an active verified W02 subject and is restricted by the create-organization service to creating the GROUP_WORKSPACE variant. It must not create a global RoleAssignment. Enterprise variants continue to require enterprise verification.
- `organization.invitation.accept.self`: requires the W02 authenticated subject to equal the invitation's immutable invitee subject. The invitation service must perform digest lookup, expiry validation, one-time compare-and-set, and replay protection transactionally. This permission does not grant membership before successful acceptance.

These actions must be modeled as an explicit authenticated-session grant source in the permission contract, not as Owner/Admin/Member grants. Service-level state and identity checks remain mandatory; CASL ALLOW alone does not perform the invitation state transition.

## 4. Mandatory default-deny and business invariants

- Resolve membership only from W08-owned persistence; never accept a role or organization ID as trusted authorization context from the caller.
- Bind every local grant to one exact organization ID and the requested resource's matching organization ID.
- Require membership status `ACTIVE`; suspended, invited, left, removed, duplicate/conflicting, stale-version, or unknown-role facts deny.
- Require the Organization to be active and of type GROUP_WORKSPACE for this local role map.
- Deny cross-organization access, unknown permission IDs, unregistered grant sources, and missing membership.
- Preserve explicit-deny precedence, account-state restrictions, MFA requirements where applicable, and existing W02 global-layer semantics.
- Last active Owner protection and Admin protected-role restrictions are enforced transactionally by the W08 mutation service, not by CASL alone.
- Audit-required mutations must complete the approved W08/W06/W09 audit path before success is returned.

## 5. Canonical catalog work still required

Before changing `contracts/authz/permissions.json`, its schema/checkers and tests must be updated together to validate an explicit grant-source model. The model must distinguish at least:

- `W02_ROLE_ASSIGNMENT` grants, retaining `minLayer` and the existing `x-role-permissions` behavior;
- `W08_ORG_MEMBERSHIP` grants, with Organization type, local role, active-membership requirement and exact-organization scope;
- `W02_AUTHENTICATED_SESSION` grants for create/accept-self, with subject-bound service invariants.

The canonical entries for the four proposed IDs remain unregistered until this schema and validator work is ready. Existing W02 mappings for `organization.member.read`, `organization.member.manage`, and `organization.role.manage` remain unchanged; the additional W08 source is additive and independently evaluated.

## 6. Implementation and production boundary

This decision approves the authorization-source design under the user's bounded Phase 6 delegation. It does not admit runtime implementation, persistence migration, production DDL, deployment, live payments, or merge. The Phase 6 gate remains blocked until canonical catalog/schema validation, W08 canonical-builder integration, W08 OrgMembership persistence, API/transport, audit, W07/W03 both-scope seat grants, and executable tests are admitted and verified.
