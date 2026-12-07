# Phase 6 Product Decision — Lightweight Group Workspace

- Date: 2026-12-07
- Decision: **B — Lightweight Group Workspace**
- Decision authority: explicit product-owner selection in this conversation.
- Canonical amendment target: `docs/304-ORGANIZATION-ENTERPRISE-AND-IP-PRINCIPAL-CONTRACT-v1.0.md`
- Scope: Phase 6 group membership only.

## Decision

A regular authenticated user may create and own a `GROUP_WORKSPACE` without enterprise verification. The workspace is a group seat administration scope, not a legal entity.

It may invite members, manage Owner/Admin roles, purchase/allocate group seats, and administer only the exact group entitlements purchased. It does not create enterprise account status, corporate legal identity, organization wallet, invoice issuer, IP ownership, creator payout rights or enterprise settlement features.

The payer and seller/merchant responsibilities remain governed by existing commerce contracts. Workspace membership does not imply platform-wide entitlement. Every group order/seat retains exact creator-level or platform-level scope.

## Verification boundary

- `GROUP_WORKSPACE`: authenticated owner and platform risk/abuse controls; no enterprise business-license verification for normal creation/activation/seat allocation.
- `ENTERPRISE` and other existing enterprise Organization types: original mandatory verification lifecycle remains unchanged.
- Applicable transaction-level KYC/AML, sanctions, payment-provider and local legal requirements remain in force.

## Implementation scope

Minimum Phase 6 admission includes Organization(GROUP_WORKSPACE), OrgMembership, OrgInvitation, Owner/Admin roles, last active Owner invariant, member leave/removal and W09-authorized audit. W02 remains identity authority; W08 owns organization business state; W01 public API facade; W06 governance policy; W09 append-only audit authority.

Excluded: MCN binding, departments/hierarchy, creator contracts/revenue split, organization wallet/settlement/analytics, production DDL/deployment and live payment/tax/payout activation.

## Canonical status

This is a product decision and contract amendment proposal. It does not itself pass Mapping 0 or authorize runtime implementation. Admission must still reconcile entity, field, persistence, API, permission, audit and evidence registries, then pass repository validators and required governance review.
