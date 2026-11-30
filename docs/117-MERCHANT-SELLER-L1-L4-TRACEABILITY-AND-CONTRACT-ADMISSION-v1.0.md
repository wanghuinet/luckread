# LuckRead Merchant / Seller L1-L4 Traceability & Contract Admission v1.0

**状态：TRACEABILITY-COMPLETE / CONTRACT-ADMISSION-READY / IMPLEMENTATION PENDING**

## 1. Traceability

```text
Merchant/Seller
→ L1
→ L2
→ L3
→ L4
→ Authority
→ Data
→ API
→ Event
→ Permission/Security
→ Risk/Privacy
→ Runtime/Cost
→ Test/Acceptance
→ Evidence
```

## 2. Coverage

| L2 | Core L3 | L4 examples | Authority |
|---|---|---|---|
| Merchant Identity | Profile/Type/Lifecycle | merchantId, type, active, suspended | Merchant |
| Qualification | Verification/Capability/Lifecycle | approval, sell capability, expiry | Merchant |
| Store Management | Identity/Profile/Operations | storeId, profile, pause/close | Merchant |
| Staff & Delegation | Staff/Role/Scope | invite, role, store scope | Merchant |
| Product Relationship | Catalog/Offer/Content binding | product/SKU/content refs | Commerce/Content |
| Fulfillment | Digital/Physical/Service | fulfillment refs, delivery state | Commerce/Fulfillment |
| Merchant Operations | Order/Support/Performance | order refs, disputes, metrics | Commerce/derived |
| Governance | Policy/Risk/Audit | restrictions, risk ref, audit | Risk/Governance |

## 3. Rules

Every L4 must map to one authoritative fact or an explicitly identified projection. Merchant identity/lifecycle cannot be redefined by Commerce, Payload, Cache or external engines.

## 4. STOP

- L4 lacks authority
- merchant/store authority duplicated
- staff scope not enforceable
- qualification bypass
- external commerce engine treated as hidden authority
- derived metric treated as merchant fact


## 5. Physical Runtime / Authority Mapping

- Merchant, Store, Qualification, Staff and Merchant Scope map to logical D1-04, owned by W07.
- Neon `luckread_finance` is the approved schema target. The shared D1-04 local schema runner and seven-entry migration manifest exist, including the additive W07 Merchant/Seller schema as entry 7. The combined PostgreSQL 18.6 local rehearsal and independent source-pin review have historical passing evidence; these do not authorize remote apply. `remoteApplyReady=false`, `businessDataImport=false` and `productionCutoverAuthorized=false` remain in force.
- Production authority is UNKNOWN until current deployment/environment evidence and an approved cutover record are reconciled. Do not infer it from Wrangler source configuration or local rehearsal.
- W01 is public ingress; W08/CASL authorizes; W07 enforces ownership and writes; W10 only executes admitted async work.
- No dual-write, second Merchant store, new D1 binding/fallback, Worker, database, Queue or Service Binding.

## 6. Global Market Compliance Traceability

Every creator-market capability must trace through the following facts and controls:
- Creator-declared establishment, legal form, tax residence and destination markets.
- Verified seller qualification and protected evidence references with expiry/version.
- Buyer jurisdiction and legally relevant place/time of supply, including the evidence basis and confidence/validation requirements.
- Product/transaction tax classification and legally applicable seller/deemed-supplier role.
- Versioned market policy, effective dates, reviewer/approval evidence and supported PSP route.
- Tax calculation reference, tax amount/currency, invoice/receipt and reporting obligations.
- Per-market activation state and fail-closed decision reason.

The creator's market selection is not a qualification result. Each market and transaction must map to an authoritative policy decision; no generic worldwide approval, guessed tax rate or IP-only jurisdiction shortcut is admissible. W07 owns transaction-time commercial decisions; W06 owns governance approval/audit workflow; W01 is the public ingress; W08 enforces authorization; W10 may execute only separately admitted existing asynchronous work.

