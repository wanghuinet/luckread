# Phase 6 Shared Organization Model Reconciliation

- Date: 2026-12-08
- Scope: Organization / OrgMembership / OrgInvitation candidate model only
- Status: PARTIAL — Organization legacy schema and OrgInvitation admission remain blocked
- Authority: bounded Phase 6 registry approval delegation recorded in `CC-PHASE6-REGISTRY-APPROVAL-DELEGATION-2026-12-08.md`

## 1. Verified source facts

1. `docs/304-ORGANIZATION-ENTERPRISE-AND-IP-PRINCIPAL-CONTRACT-v1.0.md` defines Organization as a shared D1-01 aggregate and identifies MCN, enterprise, team and institution as organization categories. It defines the Organization lifecycle, enterprise verification invariant and OrgMembership local role vocabulary.
2. The same contract §2.4 defines the shared OrgMembership role vocabulary as `owner`, `admin`, `manager`, `editor`, `analyst`, `billing`, `member`.
3. `contracts/entity/entity-field-contract.v1.json` independently records the same seven values for `ENT-ORG-MEMBERSHIP-F-ROLE`.
4. Product Decision B adds `GROUP_WORKSPACE` as a non-legal-entity organization variant. Its runtime role subset is `owner`, `admin`, `member`; this subset must not narrow the shared OrgMembership enum or change legacy organization behavior.
5. `contracts/enums/organization-member-state.json` defines the shared membership lifecycle: `INVITED`, `JOINED`, `ACTIVE`, `SUSPENDED`, `LEFT`, `REMOVED`.

## 2. Repository evidence gap

Repository searches for authoritative Organization physical schema and exact serialized Organization type literals did not locate a source migration, canonical enum or runtime store that establishes the full legacy field set. The current W08 Neon migration creates only creator application, creator and creator authorization audit tables; it explicitly leaves membership tables to a separate owner.

Consequently the Phase 6 candidate Organization fields (`organizationId`, `type`, `name`, `status`, `enterprise_verified`, `created_by_subject_id`, `version`, `created_at`, `updated_at`, `dissolved_at`) are not asserted to be the complete legacy model. The human-readable labels MCN / enterprise / team / institution must not be converted into guessed serialized enum literals.

No Organization canonical entity ID is issued in this pass.

## 3. OrgMembership correction

The Phase 6 entity proposal and persistence proposal now preserve the seven-value shared role vocabulary. They separately constrain GROUP_WORKSPACE application behavior to the three-role subset `owner/admin/member`.

This does not authorize local roles to create W02 RoleAssignment records or acquire global L0-L8 layer grants. Legacy organization role behavior remains governed by its existing contracts and must be reconciled separately where it conflicts with the GROUP_WORKSPACE local-role model.

## 4. OrgInvitation status

The candidate model is not yet ready for canonical ID issuance. Before admission, the project must establish whether v1 invitations target only existing W02 subjects, and complete the security/privacy review of token delivery, digest/rotation, expiry, replay/idempotency and retention. Its existing candidate fields are not implementation evidence.

No OrgInvitation canonical entity ID is issued in this pass.

## 5. Admission decision

- OrgMembership shared role vocabulary correction: RECORDED; field/entity status remains PROPOSED.
- GROUP_WORKSPACE role subset: RECORDED as type-scoped service/API validation, not a new shared enum.
- Organization canonical entity ID: BLOCKED — complete legacy field inventory and exact serialized type literals not established.
- OrgInvitation canonical entity ID: BLOCKED — identity-channel and token/security lifecycle admission incomplete.
- Persistence/migration: NOT ADMITTED.
- Runtime implementation and production DDL: NOT AUTHORIZED.

## 6. Next evidence required

1. Locate or formally establish the authoritative W08 Organization source schema and complete legacy type/field inventory.
2. Reconcile Organization lifecycle and enterprise verification fields without weakening existing enterprise behavior.
3. Resolve OrgInvitation identity-channel and security/privacy policy.
4. Complete entity catalog/field-contract uniqueness checks only after the models are complete.
5. Then reconcile W08 owner inventory, Neon migration manifest and persistence mapping before any runtime implementation admission.
