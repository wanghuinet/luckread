# LuckRead Membership Permission & Security Contract v1.0

**状态：SECURITY-CONTRACT-COMPLETE / CONTRACT-READY / IMPLEMENTATION PENDING**

## 1. Authorization Chain

```text
Authentication
→ Actor
→ App / Session Context
→ Subscriber / Creator / Organization Scope
→ Membership Permission
→ Resource Scope
→ Mutation / Read
→ Audit
```

## 2. Roles

Subscriber permissions:

```text
self.read
self.manage
self.cancel
self.pause
self.resume
self.change_plan
```

Creator permissions:

```text
plan.create
plan.update
plan.retire
member.read
membership.policy.manage
```

Organization/MCN permissions are delegated only within explicit resource scope.

Admin/support actions require elevated authorization and audit.

## 3. Machine-Readable Permission Reconciliation

The canonical machine-readable permission set now includes:

`subscription.create`, `subscription.read`, `subscription.cancel`, `subscription.pause`, `subscription.resume`, `subscription.change_plan`.

Pause/resume/change-plan remain subject to ownership/scope, optimistic locking, idempotency and audit requirements defined by the Membership API contract.

## 3. Security Rules

- entitlement cannot be client-authored;
- payment result must come from trusted commerce/payment boundary;
- one actor cannot use another subscriber's subscription reference;
- creator cannot read private subscriber data without declared scope;
- external apps require explicit OAuth/API scope;
- support tools cannot grant indefinite complimentary entitlements; `ADMIN_COMPLIMENTARY` grants must have a finite expiry, an authorized actor, a reason, idempotency and W06 audit;
- sensitive membership changes require audit records;
- replayed mutation must not duplicate access.

## 4. Privacy

Public surfaces may expose aggregate counts but not raw subscriber identities unless policy permits. Membership exports must follow least privilege and data minimization.

## 5. Abuse Protection

Rate limit subscription mutations, membership management, entitlement checks, invitation-like flows and administrative grants. Detect repeated failed mutations and suspicious entitlement patterns through Risk/Trust integration.

## Entitlement Grant mutation security

- Grant creation, extension, suspension and revocation are server-side domain operations; APP/H5/PC cannot write Grant records directly.
- Every Grant mutation must validate actor authority, beneficiary/owner scope, source ownership and source state before persistence.
- `ADMIN_COMPLIMENTARY` requires a finite expiry and a non-empty reason. Indefinite admin/support complimentary grants are prohibited; this contract does not authorize a permanent manual-compensation path.
- Each mutation must be idempotent, version-checked and recorded through the existing W06 audit boundary. Audit records must identify actor, action, source, grant, reason, correlation/idempotency reference and timestamp.
- Revocation or refund handling is source-scoped. A mutation for one source must not erase another independently valid Grant.
- Event replay, cache rebuild and reconciliation must re-check current source status and permissions; they must never restore a revoked/refunded grant or bypass W06 audit.

## 6. Cross-Domain Boundary

```text
Membership → entitlement lifecycle
Commerce   → transaction
Payment    → payment outcome
Ledger     → financial truth
Risk       → abuse/risk decision
Moderation → enforcement decision
```

No domain may bypass another domain's authoritative decision.
