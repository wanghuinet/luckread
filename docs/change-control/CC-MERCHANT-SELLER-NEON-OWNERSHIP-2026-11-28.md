# Change Control: Merchant/Seller Neon Authority Reconciliation

- Change ID: CC-MERCHANT-SELLER-NEON-OWNERSHIP-2026-11-28
- Status: APPROVED — LOGICAL OWNERSHIP AND CREATOR SELLER-OF-RECORD DECISION ONLY
- Approval record: Repository owner `wanghuinet` explicitly approved this change-control scope in the ChatGPT conversation on 2026-12-01. This records the product/architecture decision; it is not a GitHub PR review, merge, legal opinion, seller qualification, jurisdiction approval, tax approval, PSP production approval or production release authorization.
- Date: 2026-11-28
- Scope: Reconcile Merchant/Seller contracts 116–123 with the approved five-Neon-database and 12-Worker architecture.

## 1. Canonical Authority

- Logical domain: D1-04, Commerce / Financial Authority.
- Sole logical Worker owner: W07.
- Approved PostgreSQL schema target: Neon `luckread_finance`.
- Public API ingress: W01 only.
- Authorization: W08/CASL.
- Asynchronous execution: W10 only through separately admitted existing transport capacity.
- Financial ledger authority remains W68; Merchant/Seller must not own balances or ledger entries.

## 2. Verified Repository Evidence

- The canonical domain master assigns Merchant/Seller to D1-04 and D1-04 to W07.
- The shared D1-04 schema runner and seven-entry migration manifest exist; the manifest includes the W07 Merchant/Seller PostgreSQL schema as entry 7, following the six existing order/payment, saved-method, renewal, webhook, refund and revocation slices.
- The combined D1-04 PostgreSQL 18.6 local rehearsal and independent source-pin review have historical passing evidence. These are local schema/code-path evidence only; they do not prove remote schema application, production connection selection, business-data migration or traffic cutover.
- `remoteApplyReady=false`, `businessDataImport=false` and `productionCutoverAuthorized=false` remain the controlling release state. No remote Neon DDL or production cutover is authorized by this change.
- No production cutover evidence is admitted by this change.

## 3. Required Runtime Rule

The approved Neon schema target is not itself production authority. Production persistence authority must be established from deployed Worker version, effective production environment/bindings, actual connection target and a separately approved cutover record. Until those are reconciled, do not claim that D1 or Neon is the active production authority based solely on repository configuration. Preserve the currently admitted production path; do not add a new D1 binding/fallback, second Merchant store or dual-write.

## 4. Scope

This change reconciles contracts only. It does not implement Merchant onboarding/KYB, runtime APIs, schema migrations, remote DDL, seller policy resolver, jurisdiction rule matrix, PSP/tax/payout, deployment, business-data migration or production cutover.

The immediate subscription dependency is limited to a verified Merchant/Seller identity and qualification reference for per-transaction seller policy. The wider Merchant Platform remains implementation-pending.

### 4.1 Global commercial target market

The product's intended sales market is global, including (without limitation) the Americas, Europe, Japan, South Korea and Southeast Asia, with additional markets not excluded by this list. This is a product-market scope decision only; it is not a declaration that every country is legally serviceable or that creator onboarding, tax collection, payment processing, refunds, payouts or settlement are enabled in every market.

Implementation must use a versioned country/territory-level admission matrix rather than a single global allow flag or one regional tax/payment assumption. At minimum, each country/territory decision must separately represent:
- whether creator sellers may be onboarded and which legal-person types are eligible;
- required identity/KYB and seller qualification evidence/status;
- buyer and seller location inputs and applicable digital-content tax treatment, including tax registration/collection responsibility;
- currency and supported presentment/settlement currencies, pricing precision and rounding;
- production PSP/connected-account capability for charge, recurring mandate, refund, dispute, payout and reconciliation;
- product/category restrictions, consumer cancellation/refund rules and required disclosures;
- policy version, effective time, evidence references and an auditable fail-closed reason.

A market may be enabled only when all applicable seller, tax, consumer-law and PSP gates are approved for that market and creator/product combination. Unsupported or unreviewed markets must be rejected before order/payment creation; do not silently route them through another country, use a fixed tax rate, or fall back to sandbox/demo providers. No country-level legal or tax conclusion is implied by naming a target region.

## 5. Safety Invariants

1. No new Worker, database, Queue, Service Binding or D1 binding/fallback.
2. No direct APP/H5/PC database access; all public traffic enters W01.
3. W07 is the sole Merchant/Seller authority owner.
4. W08 authorization and W07 ownership/qualification enforcement are mandatory and fail closed.
5. No dual-write or second Merchant authority.
6. Raw KYC/tax evidence is not copied into merchant rows, order snapshots, public DTOs or ordinary logs.
7. No remote DDL, production DB mutation, payment, tax collection, payout or deployment is authorized.

## 6. Admission Requirements

**Approval boundary (2026-12-01):** The repository owner has approved the logical ownership mapping (D1-04 / W07 / Neon `luckread_finance`) and the creator-as-seller-of-record product rule in Section 7. This change-control is approved for those decisions only. The separate runtime, seller qualification, country/territory, tax, PSP, unified acceptance and production release gates below remain mandatory and are not waived.

- Contracts 116–123 align with D1-04/W07 logical ownership and the Neon schema target.
- W01→W08→W07 routing is confirmed against current transport contracts/configuration.
- The local D1-04 shared runner and independent source-pin review are implemented; remote apply remains blocked pending separate release approval and exact production evidence.
- Contract Admission CI run `46400168434` passed in DEVELOPMENT mode. This is not the full Five-Way / unified acceptance gate; the full gate remains pending.
- The logical ownership and creator Seller-of-Record product decisions in this Change Control are approved. Runtime implementation and each market's activation remain blocked until schema/data/API/event implementation, seller qualification, country/territory-specific legal/tax policy, production tax capability and PSP prerequisites are separately approved.

## 7. Creator Seller-of-Record Relationship (Supersedes the Hybrid Decision)

For paid creator content, the creator is the seller; LuckRead provides transaction and payment technology services. This user-confirmed product decision supersedes the earlier hybrid seller-of-record direction. W07 order-item resolution snapshots `sellerRole=CREATOR` and `sellerId=creatorId` for fixed-price and flexible-price creator offers (main implementation commit `09fc7f4769b6aa6e397d3d0593d359478f27a6aa`).

This product decision does not establish a creator's legal eligibility to sell, jurisdiction-specific permissions, tax treatment, KYB/verification, or production PSP connected-account capability. The seller policy resolver and production order/payment path must remain fail-closed until the relevant seller qualification, country/territory policy, tax and PSP prerequisites are separately reviewed and admitted. This change does not authorize production charges, automatic renewals, tax collection, refunds, payouts or settlement.

## 8. Global Market Selection and Compliance Adaptation (Product Decision Added 2026-12-01)

The platform product direction is creator-declared multi-market expansion with platform-owned jurisdiction, tax, consumer-protection, privacy and PSP adaptation. Creators may select multiple target markets and provide establishment, legal-form, tax-residence and qualification information. LuckRead must evaluate each creator-market pair independently and expose actionable states: SELECTED, REVIEW_REQUIRED, ACTIVE, SUSPENDED or UNSUPPORTED.

Selection is not approval. Only ACTIVE markets may create paid orders or renewals. W07 must resolve transaction-time buyer jurisdiction, place/time of supply, product classification, legally applicable seller/deemed-supplier role, tax decision, invoice/reporting obligations and PSP route. Creator-as-seller remains the default commercial model but cannot override mandatory local law. Missing, stale or unapproved legal/tax/PSP capability fails closed for the affected market.

This records a product/architecture requirement only. It does not approve any country/territory, provide legal or tax advice, qualify any creator, admit a tax/PSP provider, or authorize production payment/tax activation, remote DDL, business-data import or production cutover. Detailed data/API/event/security/test/admission requirements are defined in contracts 116–123.

## 9. Rollback

Contract-only. Revert this branch if review rejects the ownership mapping. No production rollback is needed.

## 8. Global Market Selection and Compliance Adaptation (Product Decision Added 2026-12-01)

The platform product direction is creator-declared multi-market expansion with platform-owned jurisdiction, tax, consumer-protection, privacy and PSP adaptation. Creators may select multiple target markets and provide establishment, legal-form, tax-residence and qualification information. LuckRead must evaluate each creator-market pair independently and expose actionable states: SELECTED, REVIEW_REQUIRED, ACTIVE, SUSPENDED or UNSUPPORTED.

Selection is not approval. Only ACTIVE markets may create paid orders or renewals. W07 must resolve transaction-time buyer jurisdiction, place/time of supply, product classification, legally applicable seller/deemed-supplier role, tax decision, invoice/reporting obligations and PSP route. Creator-as-seller remains the default commercial model but cannot override mandatory local law. Missing, stale or unapproved legal/tax/PSP capability fails closed for the affected market.

This records a product/architecture requirement only. It does not approve any country/territory, provide legal or tax advice, qualify any creator, admit a tax/PSP provider, or authorize production payment/tax activation, remote DDL, business-data import or production cutover. Detailed data/API/event/security/test/admission requirements are defined in contracts 116–123.
