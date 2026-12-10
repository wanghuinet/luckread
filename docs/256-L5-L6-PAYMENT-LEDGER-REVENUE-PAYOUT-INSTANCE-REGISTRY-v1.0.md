# LuckRead Phase 7 PAY-006..013 L4-L6 Admission Instance Registry v1.0

**Status: INSTANCE-REGISTERED / CONTRACT-REFERENCED / IMPLEMENTATION-ADMISSION-PENDING / EVIDENCE-NOT-ADMITTED**

## 1. Purpose and authority

This registry instantiates the existing PAY-006..013 feature scope into contract references, execution units and atomic acceptance claims. It does not create a new business authority, alter the governing contracts, authorize production financial operations, or promote implementation/evidence status.

Canonical feature IDs remain PAY-006..PAY-013 from the R Payments / Wallet / Revenue / Settlement inventory. The inventory currently has no populated L4 hierarchy values. Therefore this registry does **not** falsely label PAY feature IDs as L4 IDs. L4 is represented by the exact governing contract and section references below.

Authority boundaries remain:
- W07 owns commerce/payment/refund business workflows and their persistence.
- W68 is the immutable ledger, balance projection, settlement and financial-finality authority boundary within the existing W07/D1-04 system; it is not a new Worker.
- W01 exposes public API only and never accesses business databases directly.
- W11 Creator Analytics is a derived/read-only projection and cannot originate, modify or finalize financial facts.
- External payment, tax and payout providers remain external authorities for their respective confirmations.
- No new Worker, database, Queue, Service Binding, or business authority is introduced.

## 2. Contract set and L4 coverage references

| Feature | Canonical capability | Governing L4 contract / sections | Supporting contract references |
|---|---|---|---|
| PAY-006 | Wallet / immutable ledger | `docs/68-WALLET-LEDGER-AND-SETTLEMENT-CONTRACT-v1.0.md` §§1-7, 9-12, 16-24 | `docs/65-MONETIZATION-COMMERCE-SYSTEM-CONTRACT-v1.0.md`; `contracts/entity/LEDGER-ENTITY-CONTRACT.v1.json`; `contracts/database/neon-d1-04-w07-ledger-foundation-schema.v1.json` |
| PAY-007 | Creator revenue attribution / payable allocation | `docs/214-IP-LICENSE-COMMERCIAL-SETTLEMENT-ROYALTY-COMMISSION-TAX-CONTRACT-v1.0.md` §§2-8, 11-16 | `docs/215-L5-L6-IP-LICENSE-COMMERCIAL-SETTLEMENT-ROYALTY-COMMISSION-TAX-INSTANCE-REGISTRY-v1.0.md`; `docs/220-IP-PAYOUT-DISTRIBUTION-AND-FINANCIAL-FINALITY-CONTRACT-v1.0.md` §§6-10 |
| PAY-008 | Platform revenue / fee allocation | `docs/214-IP-LICENSE-COMMERCIAL-SETTLEMENT-ROYALTY-COMMISSION-TAX-CONTRACT-v1.0.md` §§2-8, 11-16 | `docs/215-L5-L6-IP-LICENSE-COMMERCIAL-SETTLEMENT-ROYALTY-COMMISSION-TAX-INSTANCE-REGISTRY-v1.0.md`; `docs/68-WALLET-LEDGER-AND-SETTLEMENT-CONTRACT-v1.0.md` §§5-7 |
| PAY-009 | MCN / agency / partner revenue split | `docs/214-IP-LICENSE-COMMERCIAL-SETTLEMENT-ROYALTY-COMMISSION-TAX-CONTRACT-v1.0.md` §§2-8, 11-16 | `docs/20-D20-CREATOR-MCN-IP-CONTRACT-v1.0.md`; `docs/215-L5-L6-IP-LICENSE-COMMERCIAL-SETTLEMENT-ROYALTY-COMMISSION-TAX-INSTANCE-REGISTRY-v1.0.md`; `docs/220-IP-PAYOUT-DISTRIBUTION-AND-FINANCIAL-FINALITY-CONTRACT-v1.0.md` §§6-10 |
| PAY-010 | Beneficiary payout / withdrawal | `docs/220-IP-PAYOUT-DISTRIBUTION-AND-FINANCIAL-FINALITY-CONTRACT-v1.0.md` §§3-20 | `docs/68-WALLET-LEDGER-AND-SETTLEMENT-CONTRACT-v1.0.md` §§8-24; `docs/146-EARNINGS-WALLET-CENTER-EXPERIENCE-CONTRACT-v1.0.md` |
| PAY-011 | Settlement / reconciliation / finality | `docs/68-WALLET-LEDGER-AND-SETTLEMENT-CONTRACT-v1.0.md` §§13-24; `docs/220-IP-PAYOUT-DISTRIBUTION-AND-FINANCIAL-FINALITY-CONTRACT-v1.0.md` §§4-20 | `docs/214-IP-LICENSE-COMMERCIAL-SETTLEMENT-ROYALTY-COMMISSION-TAX-CONTRACT-v1.0.md` §§11-16; `docs/215-L5-L6-IP-LICENSE-COMMERCIAL-SETTLEMENT-ROYALTY-COMMISSION-TAX-INSTANCE-REGISTRY-v1.0.md` |
| PAY-012 | Tax / withholding / financial records | `docs/214-IP-LICENSE-COMMERCIAL-SETTLEMENT-ROYALTY-COMMISSION-TAX-CONTRACT-v1.0.md` §§2-4, 17-21 | `docs/215-L5-L6-IP-LICENSE-COMMERCIAL-SETTLEMENT-ROYALTY-COMMISSION-TAX-INSTANCE-REGISTRY-v1.0.md` §2 (Tax Reference); `docs/220-IP-PAYOUT-DISTRIBUTION-AND-FINANCIAL-FINALITY-CONTRACT-v1.0.md` §§5-8, 21-23 |
| PAY-013 | Multi-currency / FX / precision | `docs/214-IP-LICENSE-COMMERCIAL-SETTLEMENT-ROYALTY-COMMISSION-TAX-CONTRACT-v1.0.md` §§4, 18 | `docs/215-L5-L6-IP-LICENSE-COMMERCIAL-SETTLEMENT-ROYALTY-COMMISSION-TAX-INSTANCE-REGISTRY-v1.0.md` §2 (Money Model, FX Reference); `docs/68-WALLET-LEDGER-AND-SETTLEMENT-CONTRACT-v1.0.md` §§4-7 |

## 3. PAY-006 L5/L6 instance registration

The PAY-006 L5/L6 units below instantiate the existing Wallet/Ledger contract. These are acceptance identities, not evidence that implementation is complete.

| L5 execution unit | L6 atomic claims |
|---|---|
| L5-PAY-006-ACCOUNT-IDENTITY | PAY006-L6-001 Account identity is unique by owner, account code and currency; PAY006-L6-002 account currency and financial identity are immutable; PAY006-L6-003 account status transitions are versioned and auditable |
| L5-PAY-006-DOUBLE-ENTRY-POSTING | PAY006-L6-004 every posted transaction has balanced debit/credit entries; PAY006-L6-005 no transaction reaches POSTED with missing or invalid entries; PAY006-L6-006 posted ledger entries cannot be updated or deleted |
| L5-PAY-006-IDEMPOTENCY | PAY006-L6-007 same idempotency key and same request returns the same financial operation; PAY006-L6-008 same key with a different request hash is rejected; PAY006-L6-009 concurrent duplicate posting creates at most one posted transaction |
| L5-PAY-006-REVERSAL-ADJUSTMENT | PAY006-L6-010 reversal references an existing POSTED original; PAY006-L6-011 reversal is an exact compensating transaction; PAY006-L6-012 original ledger facts remain immutable; PAY006-L6-013 duplicate and competing reversals cannot create multiple reversals |
| L5-PAY-006-BALANCE-PROJECTION | PAY006-L6-014 balance projection is derived only from posted ledger entries; PAY006-L6-015 projection can be deterministically rebuilt; PAY006-L6-016 projection never becomes an independent financial authority |
| L5-PAY-006-WALLET-HOLD | PAY006-L6-017 hold reserves available funds without pretending to be a posted ledger fact; PAY006-L6-018 a hold has one idempotent terminal transition to RELEASED or CAPTURED |
| L5-PAY-006-READ-API-AUDIT | PAY006-L6-019 W01 wallet APIs expose only authorized read projections; PAY006-L6-020 all sensitive wallet status changes have durable W06 audit evidence; PAY006-L6-021 financial mutations remain behind W07/W68 authority |

Existing PAY-006 entity and field identifiers are reused only where already present in `contracts/entity/LEDGER-ENTITY-CONTRACT.v1.json`, `contracts/entity/entity-catalog.v1.json` and `contracts/entity/entity-field-contract.v1.json`. This registry does not invent additional entity or field identifiers.

## 4. PAY-007 / PAY-008 / PAY-009 L5/L6 instance registration

The existing 215 L5/L6 identities are reused; this registry maps them to the canonical PAY features and adds no competing identity namespace.

| Feature | Existing L5 execution units | L6 acceptance scope |
|---|---|---|
| PAY-007 Creator revenue | L5-IP-215-BASIS; L5-IP-215-ROYALTY; L5-IP-215-REVSHARE; L5-IP-215-CALC; L5-IP-215-STATEMENT; L5-IP-215-RECON | PAY007-L6-001 attribution references a verifiable source event and creator beneficiary; PAY007-L6-002 calculation records immutable rule/basis/version snapshots; PAY007-L6-003 creator payable is expressed in integer minor units and explicit currency; PAY007-L6-004 creator allocations reconcile to the authoritative payable base; PAY007-L6-005 posting is idempotent and traceable to ledger transaction |
| PAY-008 Platform revenue | L5-IP-215-COMPONENTS; L5-IP-215-MONEY; L5-IP-215-CALC; L5-IP-215-STATEMENT; L5-IP-215-RECON | PAY008-L6-001 platform fee/revenue component has a contract-defined basis and effective version; PAY008-L6-002 platform retention is explicit rather than an unexplained residual; PAY008-L6-003 platform allocations reconcile with creator/partner allocations and retained/reserve amounts; PAY008-L6-004 platform revenue posting is idempotent and ledger-backed |
| PAY-009 MCN revenue | L5-IP-215-REVSHARE; L5-IP-215-COMMISSION; L5-IP-215-CALC; L5-IP-215-COMMISSION-REVERSAL; L5-IP-215-STATEMENT; L5-IP-215-RECON | PAY009-L6-001 MCN/agency beneficiary and representation are validated; PAY009-L6-002 split rule, basis, effective period and version are immutable per calculation; PAY009-L6-003 creator and MCN shares plus explicit retained/reserve values equal payable base; PAY009-L6-004 reversal/refund impact preserves original allocation history; PAY009-L6-005 allocations post idempotently to the ledger |

Shared invariants for PAY-007..009:
1. Allocation snapshots are immutable and versioned.
2. `sum(allocations) + explicit retained/reserve = settlement payable base`.
3. Amounts use integer minor units and one explicit currency per allocation snapshot.
4. Allocation is not itself ledger finality; posting is performed only by the financial authority.
5. Analytics, UI, client input and attribution events alone cannot create withdrawable balance.

## 5. PAY-010 / PAY-011 L5/L6 instance registration

The PAY-010 payout and PAY-011 settlement units below reuse the L5/L6 units explicitly defined by Contract 220 §22-23. They are registered here against the canonical PAY feature identities without renumbering the source contract's L6 claims.

| Feature | Existing L5 execution units | Existing L6 acceptance claims |
|---|---|---|
| PAY-010 Payout / withdrawal | L5-IP-220-BENEFICIARY-VALIDATION; L5-IP-220-TAX-CHECK; L5-IP-220-PAYOUT-READINESS; L5-IP-220-PAYOUT-INSTRUCTION; L5-IP-220-IDEMPOTENCY; L5-IP-220-PAYOUT-EXECUTION; L5-IP-220-UNKNOWN-RESULT-HANDLING; L5-IP-220-HOLD-RELEASE; L5-IP-220-REVERSAL; L5-IP-220-EVIDENCE; L5-IP-220-AUDIT | L6-IP-220-005..012; L6-IP-220-016..020 |
| PAY-011 Settlement / reconciliation | L5-IP-220-SETTLEMENT-ACCEPTANCE; L5-IP-220-PAYABLE-ALLOCATION; L5-IP-220-PAYOUT-READINESS; L5-IP-220-RECONCILIATION; L5-IP-220-FINANCIAL-FINALITY; L5-IP-220-EVIDENCE; L5-IP-220-AUDIT | L6-IP-220-001..004; L6-IP-220-013..020 |

Additional PAY-011 acceptance claims:
- PAY011-L6-001 Settlement snapshots retain period, subject, currency and version.
- PAY011-L6-002 settlement lines reconcile to their authoritative source ledger transactions.
- PAY011-L6-003 settlement calculation and approval are separate, permissioned transitions.
- PAY011-L6-004 payout confirmation does not imply financial finality without authoritative confirmation.
- PAY011-L6-005 mismatches and unknown provider results enter reconciliation/review, never silent success.
- PAY011-L6-006 settlement, payout, reversal and reconciliation histories remain reconstructable.

## 6. PAY-012 / PAY-013 L5/L6 instance registration

The existing 215 Tax and FX units are reused.

| Feature | Existing L5 execution units | L6 acceptance scope |
|---|---|---|
| PAY-012 Tax / financial records | L5-IP-215-TAX; L5-IP-215-STATEMENT; L5-IP-215-APPROVAL; L5-IP-215-SAFETY; L5-IP-215-AUDIT; L5-IP-220-TAX-CHECK | PAY012-L6-001 tax reference identifies jurisdiction, subject, source and applicable version; PAY012-L6-002 withholding basis and amount are explicit and reproducible; PAY012-L6-003 unknown or missing required tax data blocks payout readiness; PAY012-L6-004 tax records preserve retention, access control and audit metadata; PAY012-L6-005 tax authority/provider result is not invented by LuckRead |
| PAY-013 Currency / FX | L5-IP-215-MONEY; L5-IP-215-FX; L5-IP-215-CALC; L5-IP-215-RECON | PAY013-L6-001 each amount has an explicit currency and integer minor-unit precision; PAY013-L6-002 currency precision is sourced from a versioned currency rule; PAY013-L6-003 FX conversion stores source/target amounts, rate, source and version; PAY013-L6-004 rounding is deterministic and contract-defined; PAY013-L6-005 no implicit currency conversion or cross-currency ledger balancing is allowed |

## 7. Cross-contract traceability and authority map

| Capability | Authoritative owner | Data / runtime boundary | Required traceability |
|---|---|---|---|
| PAY-006 | W07 / W68 | Existing D1-04 Neon/PostgreSQL finance domain | Ledger transaction → entries → projection → source reference → audit/evidence |
| PAY-007 | W07 / W68 | Existing D1-04 finance domain | Source attribution → allocation snapshot → payable → ledger posting → settlement |
| PAY-008 | W07 / W68 | Existing D1-04 finance domain | Fee/rule snapshot → platform allocation → ledger posting → settlement |
| PAY-009 | W07 / W68 | Existing D1-04 finance domain | MCN agreement/rule → beneficiary split → allocation snapshot → ledger posting → settlement |
| PAY-010 | W07 / W68 + external payout provider | Existing D1-04 finance domain; provider remains external | Beneficiary/tax validation → payout instruction → provider attempt/result → reconciliation → ledger finality |
| PAY-011 | W07 / W68 | Existing D1-04 finance domain | Period → settlement snapshot/lines → approval → payout references → reconciliation/finality |
| PAY-012 | W07 / W68 + external Tax Authority/provider | Existing D1-04 finance domain; tax provider remains external | Jurisdiction/tax reference → withholding snapshot → payout gate → audit/retention |
| PAY-013 | W07 / W68 | Existing D1-04 finance domain | Currency rule/version → FX quote/reference → amount conversion → ledger/settlement reconciliation |
| Creator Analytics (ANALYTICS-003) | W11 derived analytics; financial facts remain W07/W68 | Existing analytics read path; no new financial write authority | Posted ledger / settled facts → privacy-safe aggregate → creator dashboard; analytics cannot post, adjust, approve or pay |

## 8. Implementation admission gates

This registry satisfies only the L5/L6 instance-registration artifact. It does **not** claim that the implementation gate is already green.

Before each PAY feature enters implementation, its admission packet must include:
- exact canonical feature/capability identity and source contract sections;
- existing or formally registered Entity IDs and Field IDs, with schema and lifecycle contracts;
- Persistence Identity bound to the existing D1-04 Neon/PostgreSQL authority and its approved candidate persistence contract;
- API Operation and DTO identities, W01 boundary, permission and audit policy where public operations exist;
- Worker ownership, state machine, event semantics, idempotency and transaction/concurrency boundaries;
- L6-to-test-to-evidence claim mapping with reproducible source references;
- required PostgreSQL 18 runtime evidence for persistence/concurrency claims;
- exact commit-SHA CI evidence, including FULL Contract Admission, Five-Way Alignment and Strict Downstream R4/Evidence/R5; skipped gates are not passes.

No implementation may promote a proposed entity, draft persistence identity, unverified field, or CREATED evidence to VERIFIED/ACTIVE. The canonical Mapping 0 Evidence Registry must contain provenance-complete evidence objects before a feature can be admitted as verified.

## 9. Production and external execution boundary

This registry does not authorize:
- production DDL or remote schema application;
- production migration/cutover or business data import;
- real payment capture, refund, chargeback submission or reversal execution;
- real payout, withdrawal, settlement transfer or bank/provider execution;
- production tax configuration or legal/tax declarations;
- production financial posting, adjustment or balance mutation.

Only disposable/test PostgreSQL runtime and non-production code/test work are in scope until separately approved.

## 10. Current admission state

| Item | State |
|---|---|
| Governing contract references | REGISTERED |
| PAY-006 L5/L6 instance claims | REGISTERED_NOT_VERIFIED |
| PAY-007..009 L5/L6 mapping | REGISTERED_NOT_VERIFIED |
| PAY-010..011 Contract 220 L5/L6 mapping | REGISTERED_NOT_VERIFIED |
| PAY-012..013 Contract 215 L5/L6 mapping | REGISTERED_NOT_VERIFIED |
| Entity / Field / Persistence admission | BLOCKED_PENDING_CANONICAL_RECONCILIATION |
| API / DTO / Permission admission | PARTIAL / NOT_VERIFIED |
| Evidence Registry admission | BLOCKED_NOT_GREEN |
| Implementation readiness | BLOCKED_PENDING_FEATURE_SPECIFIC_ADMISSION |
| Production financial activation | NOT_AUTHORIZED |

## 11. Source contracts

- `docs/68-WALLET-LEDGER-AND-SETTLEMENT-CONTRACT-v1.0.md`
- `docs/214-IP-LICENSE-COMMERCIAL-SETTLEMENT-ROYALTY-COMMISSION-TAX-CONTRACT-v1.0.md`
- `docs/215-L5-L6-IP-LICENSE-COMMERCIAL-SETTLEMENT-ROYALTY-COMMISSION-TAX-INSTANCE-REGISTRY-v1.0.md`
- `docs/220-IP-PAYOUT-DISTRIBUTION-AND-FINANCIAL-FINALITY-CONTRACT-v1.0.md`
- `docs/176-EVIDENCE-REGISTRY-ACCEPTANCE-TRACEABILITY-CONTRACT-v1.0.md`
- `contracts/alignment/mapping-batches/MON-001-011-PAY-001-013-real-evidence-reconciliation.v1.md`
- `contracts/capability/reconciliation-batches/R-payments-revenue.v1.json`
