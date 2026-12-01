# LuckRead Merchant / Seller Data Contract v1.0

**状态：DATA-CONTRACT-COMPLETE / IMPLEMENTATION PENDING**

## 1. Authoritative Entities

```text
Merchant
Store
MerchantQualification
MerchantStaff
MerchantScope
FulfillmentProfile
MerchantPolicyState
```

## 2. Core Fields

### Merchant

```text
merchantId
merchantType
status
displayName
identityRef
verificationRef
primaryStoreId
version
createdAt
updatedAt
```

### Store

```text
storeId
merchantId
name
status
profileRef
locale
region
version
createdAt
updatedAt
```

### Staff

```text
staffId
merchantId
userId
role
scope
status
version
createdAt
updatedAt
```

## 3. Constraints

- `merchantId` and `storeId` are immutable identifiers.
- A store has one authoritative merchant owner at a time.
- Staff membership is unique by merchant/user active relationship.
- Scope is explicit and deny-by-default.
- Status transitions are versioned and auditable.
- Derived performance metrics are not authoritative merchant data.

## 4. Privacy / Retention

Identity evidence is represented by references, not copied into ordinary merchant records. Sensitive evidence follows least-retention principles and is excluded from public DTOs.

## 5. Rebuild

Operational read models may be rebuilt from authoritative Merchant/Store/Staff state and domain events.

## 6. Storage

Logical owner: W07 / D1-04. Approved PostgreSQL schema target: Neon `luckread_finance`.

The shared D1-04 schema runner and seven-entry local migration manifest exist; entry 7 is the additive W07 Merchant/Seller PostgreSQL schema. The combined PostgreSQL 18.6 local rehearsal and independent source-pin review have historical passing evidence. These are local schema/code-path evidence only and do not prove remote schema application, production connection selection, business-data migration or traffic cutover. `remoteApplyReady=false`, `businessDataImport=false` and `productionCutoverAuthorized=false` remain the controlling release state. Do not infer Merchant/Seller runtime persistence or production authority from the presence of W07 Neon configuration.

Production storage authority remains an evidence-controlled deployment fact. Until separately verified and approved, no production data mutation, remote DDL, cutover or dual-write is authorized.

```text
W07 = sole logical Merchant/Seller owner
W01 = public API ingress
W08 = authorization boundary
Neon luckread_finance = approved schema target
D1 = retain only the currently admitted production path pending verified cutover
R2 = controlled evidence/media objects
Cache/KV = derived projections only
W10 = admitted asynchronous execution only
```

No new D1 binding/fallback, database, Worker, Queue or Service Binding may be introduced.

## 7. Global Market and Jurisdiction Data

The logical model must represent:
- Creator market declaration: each creator/merchant/market admission stores the declared establishment country, legal form, tax-residence country, requesting W02 user reference, submission time and declaration version as an immutable snapshot. These are self-declared facts only, not qualification or approval.
- Merchant market qualification: per-merchant/per-market state (SELECTED, REVIEW_REQUIRED, ACTIVE, SUSPENDED, UNSUPPORTED), effective dates, expected version, reviewer and decision references, reason code and expiry.
- Protected evidence references: identity/entity verification, tax registration, licence/permit and PSP onboarding references; never duplicate raw KYC/KYB/tax documents in ordinary Merchant rows, order snapshots, DTOs or logs.
- Jurisdiction policy version: jurisdiction, product/transaction scope, seller-role rule, tax classification/rule reference, effective interval, source references, approval/reviewer evidence, mandatory disclosure and refund/reporting policy references.
- Transaction jurisdiction snapshot: seller establishment and applicable seller role, buyer jurisdiction evidence basis, place/time of supply, product classification, policy version, tax calculation provider/reference, tax amount/currency, invoice reference and decision timestamp.

Historical order and tax snapshots are immutable. Renewal creates a new transaction-time snapshot under the then-effective policy. Policy changes never rewrite old orders or ledger facts. Raw evidence and personal data must follow approved privacy, retention and access controls.

No market may be inferred ACTIVE merely because a country code or tax number is present. W07 remains the authoritative owner of commercial snapshots; Ledger remains the financial fact authority.


## 8. Creator–Merchant Association and Market Admission

- W08 is authoritative for creator identity and `creator_id`; W02 remains authoritative for authenticated user identity and `user_id`. W07 stores only opaque references and never copies either identity domain.
- A creator–merchant association is requested using a W08-resolved creator identity and becomes ACTIVE only with a W06 governance decision reference, reviewer identity and effective time. `identity_ref` on `merchant_profiles` is not an association key.
- Each creator/merchant/market admission is independently versioned and must reference an existing merchant plus its creator/merchant association version. SELECTED/REVIEW_REQUIRED/ACTIVE require the exact current association version in PENDING_REVIEW or ACTIVE and a merchant in PENDING or ACTIVE. SUSPENDED/UNSUPPORTED may retain the immutable earlier association-version snapshot so a market can be blocked after association revocation or merchant restriction. Creator market selection is a declaration only; ACTIVE requires seller qualification, legal policy, tax policy and decision, PSP route and W06 review evidence.
- Jurisdiction policy is versioned by market, product and transaction type. Product seller-of-record role and tax collection/deemed-supplier role are separate fields: Creator remains the product seller by default, while local law may assign tax collection to Creator, the platform as deemed supplier, or a marketplace facilitator. An unresolved tax role blocks admission. Approved policy versions require provenance, approval, tax calculation provider and PSP route references and are append-only; changes publish a new version.
- These schema facts are not a runtime checkout authorization. W07 must resolve and verify them at transaction time; missing, expired, stale or non-ACTIVE records fail closed.
