# Phase 6 Organization Lifecycle and API Contract Reconciliation

- Date: 2026-12-08
- Scope: shared Organization lifecycle, enterprise verification and GROUP_WORKSPACE create-operation admission
- Status: PARTIAL — logical lifecycle reconciled; canonical create DTO/policy and physical schema remain blocked

## Verified canonical contract facts

1. `docs/304-ORGANIZATION-ENTERPRISE-AND-IP-PRINCIPAL-CONTRACT-v1.0.md` §1 states that enterprise identity is `User.account_type=enterprise` plus an ACTIVE OrgMembership and `Organization.enterprise_verified=true`; role names are not the enterprise identity predicate.
2. The same contract §2.2 defines the Organization lifecycle `DRAFT → PENDING_VERIFICATION → ACTIVE → RESTRICTED/SUSPENDED → ACTIVE`, with `DISSOLVED` terminal.
3. `contracts/enums/organization-state.json` is the canonical six-value state enum: DRAFT, PENDING_VERIFICATION, ACTIVE, RESTRICTED, SUSPENDED, DISSOLVED.
4. The same Organization contract §2.1 names OrgTeam, OrgDepartment, OrgRoleAssignment and OrgBillingProfile as related shared aggregate entities. Phase 6 must not create competing copies or silently assume these are implemented by the minimum GROUP_WORKSPACE slice.

## Canonical API mismatch

The existing `POST /organizations` OpenAPI operation currently accepts only `name`. It has no `type` discriminator. The canonical `operation-policy.json` maps `createOrganization` only to `org.create`.

The Phase 6 API proposal currently describes a client-selected `type=GROUP_WORKSPACE` branch using `organization.group_workspace.create`. That branch is not bound to the canonical OpenAPI DTO or operation policy. Therefore GROUP_WORKSPACE creation is not API-admitted and must not be implemented as though the branch already exists.

Required resolution: add a backward-compatible, explicitly validated type discriminator (or versioned equivalent) and operation-policy branch. Existing clients without the discriminator must retain legacy behavior and `org.create`; only GROUP_WORKSPACE may use `organization.group_workspace.create`. Add negative tests proving no permission widening for legacy organization types.

## Data-model boundary

The proposal now binds logical Organization lifecycle values to the canonical enum and records the enterprise identity predicate. It does not claim that the logical `enterpriseVerified` property proves a physical `enterprise_verified` column or its storage location. The complete legacy Organization field set, exact serialized type literals and physical verification storage remain NOT VERIFIED. No Organization canonical ID or additive migration is admitted by this reconciliation.

## Admission decision

- Organization lifecycle enum and enterprise identity semantics: RECONCILED_TO_CANONICAL_CONTRACT.
- Physical Organization schema/type inventory: BLOCKED.
- GROUP_WORKSPACE create discriminator in OpenAPI: BLOCKED.
- GROUP_WORKSPACE create permission branch in operation policy: BLOCKED.
- Runtime implementation / migration / production DDL: NOT AUTHORIZED.
