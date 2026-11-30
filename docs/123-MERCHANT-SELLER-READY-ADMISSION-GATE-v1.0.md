# LuckRead Merchant / Seller Ready Admission Gate v1.0

**状态：CHANGE-CONTROL PRODUCT/AUTHORITY DECISION APPROVED / RUNTIME IMPLEMENTATION BLOCKED PENDING QUALIFICATION AND RELEASE ADMISSION**

## 1. Contract Chain

```text
116 Capability Contract
→ 117 L1-L4 Traceability
→ 118 Data Contract
→ 119 API Contract
→ 120 Event Contract
→ 121 Permission/Security
→ 122 Test/Acceptance
→ 123 Final Admission
```

## 2. Mandatory Gates

### G1 Capability

All eight L2 domains must be complete:

```text
Merchant Identity
Seller Qualification
Store Management
Merchant Staff & Delegation
Product Operating Relationship
Fulfillment Configuration
Merchant Operations
Merchant Governance
```

### G2 Authority

```text
Merchant/Store → Merchant authority
Product/Offer/Order/Entitlement → Commerce
Payment → Payment provider boundary
Money → Ledger
Creator → Creator System
Rights → Rights
Risk → Risk/Trust
```

No external commerce engine, cache or projection may become hidden Merchant authority.

### G3 Data/API/Event

Each L4 must have authoritative data mapping, versioned API/control mapping and auditable event semantics where state changes occur.

### G4 Security

Owner, merchant, store, staff, role, application and privileged-admin scopes must be explicit and machine-checkable.

### G5 Cross-Domain Reconciliation

Must reconcile with:

```text
65 Commerce
67 Creator/IP Marketplace
68 Wallet/Ledger
69 Analytics
70 Open Platform
71 Platform Operations
72 User Center
53 Search
55 Feed/Recommendation
62 Risk/Trust
63 Moderation
64 Rights
```

### G6 Runtime

The logical owner is W07 in D1-04; Neon `luckread_finance` is the approved PostgreSQL schema target. The shared D1-04 schema runner and seven-entry local migration manifest exist; the manifest includes the additive W07 Merchant/Seller schema as entry 7. The combined PostgreSQL 18.6 local rehearsal and independent source-pin review have historical passing evidence, but that evidence does not authorize remote apply. `remoteApplyReady=false` remains mandatory. Production persistence authority must be established from deployed Worker/environment evidence and a separately approved cutover record; source config or local rehearsal alone is insufficient. W01 is public ingress, W08/CASL authorizes, W07 owns Merchant/Seller facts, and W10 executes only admitted asynchronous work. No dual-write, second Merchant store, new D1 binding/fallback, Worker, database, Queue or Service Binding. External engines remain replaceable adapters.

### G7 Acceptance

All P0 cases in 122 require deterministic implementation evidence. Unified CL/CI must pass before READY.

## 3. Admission Decision

```text
PASS
FAIL
BLOCKED
```

`BLOCKED` is not `PASS`.

## 4. STOP

- duplicate merchant/store authority
- Commerce or external engine overwrites Merchant authority
- staff scope bypass
- qualification bypass
- sensitive evidence leakage
- financial facts stored as merchant balance
- non-idempotent lifecycle mutation
- CL/CI not passed but marked READY

## 5. Current State

```text
CAPABILITY        = COMPLETE
TRACEABILITY      = COMPLETE
DATA              = COMPLETE
API               = COMPLETE
EVENT             = COMPLETE
SECURITY          = COMPLETE
TEST / ACCEPTANCE = COMPLETE
FINAL GATE        = DEFINED
SCHEMA / LOCAL REHEARSAL = EVIDENCE PRESENT; REMOTE APPLY BLOCKED
CONTRACT ADMISSION CI    = PASS (run 46400168434; DEVELOPMENT mode)
UNIFIED CL / FULL ACCEPTANCE = PENDING
PRODUCTION RELEASE / REMOTE DDL / DATA IMPORT = NOT AUTHORIZED
CHANGE-CONTROL          = APPROVED (LOGICAL OWNERSHIP + CREATOR SELLER-OF-RECORD ONLY; 2026-12-01)
RUNTIME IMPLEMENTATION  = BLOCKED PENDING SELLER QUALIFICATION, JURISDICTION, TAX/PSP AND RELEASE ADMISSION
```

## 6. Global Market Admission Gate

For every creator-market pair, admission requires all applicable evidence:
1. Verified creator/entity identity and seller qualification.
2. Approved country/territory legal and consumer-protection assessment for the relevant digital product and transaction type.
3. Approved seller/deemed-supplier/marketplace role determination.
4. Production-grade tax classification/calculation, invoice/receipt and reporting capability, with effective policy version and auditable references.
5. Supported and approved PSP onboarding, payment, refund and dispute route.
6. Required privacy, data-retention, disclosure and operational support controls.
7. Exact-commit tests and unified admission evidence for the relevant market capability.

A market is ACTIVE only after all applicable gates pass. SELECTED or REVIEW_REQUIRED never permits checkout. If any required gate expires, becomes stale or fails, suspend the affected market and block new paid orders/renewals there; do not silently fall back to demo/sandbox/static tax or guessed seller role. Global market target scope is not blanket production authorization. Remote DDL, business-data import, production payment/tax enablement and production cutover remain separately controlled.

