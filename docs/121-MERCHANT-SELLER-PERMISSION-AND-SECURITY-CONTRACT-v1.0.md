# LuckRead Merchant / Seller Permission & Security Contract v1.0

**状态：SECURITY-CONTRACT-COMPLETE / IMPLEMENTATION PENDING**

## 1. Scope Model

```text
Actor
→ User/App
→ Merchant
→ Store
→ Resource
→ Action
```

Default deny. A valid merchant relationship never implies unrestricted store authority.

## 2. Roles

```text
Owner
Admin
Operator
CustomerService
Finance
Analyst
```

Financial role is view/operation scoped and cannot mutate Ledger facts. Customer service cannot change ownership or privileged staff roles.

## 3. Sensitive Actions

Require enhanced authorization and audit:

- merchant suspension/reinstatement
- store ownership change
- staff privilege escalation
- mass product binding changes
- fulfillment policy change
- sensitive merchant evidence access
- external app credential/scopes

## 4. Security Controls

Must support:

```text
session validation
scope validation
least privilege
idempotency/replay protection
rate limiting
audit logging
privacy filtering
abuse detection
```

## 5. Cross-Domain Rules

Commerce verifies merchant eligibility before commercial mutations. Rights verifies legal usage where required. Risk can block high-risk actions. None of these systems may redefine Merchant identity.


## 6. Runtime Enforcement Boundary

W01 is the only public ingress and invokes W08/CASL for action and resource scope before forwarding a trusted principal to W07. W07 independently enforces merchant/store ownership, qualification state and expected-version constraints before any persistence mutation. Missing authorization context, stale principal, unresolved scope or database authority failure must fail closed. Client-supplied merchant/seller IDs, legal status, qualification state or tax evidence never establish authority.

## 7. Global Market Security, Privacy and Governance

Creators may declare or withdraw requested markets only within their verified merchant ownership scope. They cannot set ACTIVE, approve their own qualification, alter policy versions, choose the legally binding seller role or supply authoritative tax amounts. W06/governance reviewers require least-privilege scoped permissions, separation of duties and immutable audit records for market activation/suspension and policy approval.

Buyer jurisdiction evidence must be collected minimally, transparently and only where lawful/necessary. IP-derived location is a risk/input signal, not universal proof of tax residence or place of supply. Tax IDs, identity documents, addresses and KYC/KYB evidence must be protected, access-logged, purpose-limited and excluded from public DTOs and ordinary logs. Policy registry changes require provenance, effective dates, reviewer approval, versioning and rollback controls.

Missing, stale, conflicting or untrusted jurisdiction, seller qualification, tax or PSP data must fail closed for the affected market/transaction. Do not leak internal fraud/risk signals or another creator's private evidence.


## 8. Creator and Market Authority Separation

- W08 resolves and authorizes the creator identity; W02 authenticates the user principal. W07 must not infer `creator_id` from a client payload, `identity_ref` or user ID.
- W07 persists the requested creator–merchant association with an opaque W08 identity reference. W06 supplies the independent review decision; the creator cannot self-approve the association or market.
- Per-market admission and jurisdiction policy versions are W07-owned commercial facts. Only ACTIVE admission with current seller, legal, tax and PSP references may be considered by the order gate.
- No cross-domain foreign keys or duplicated identity/KYC/tax documents are introduced.
