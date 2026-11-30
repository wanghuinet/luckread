# Decision: Creator Is Seller of Record for Creator Paid Content

- Decision ID: COMMERCE-CREATOR-SELLER-OF-RECORD-2026-11-30
- Status: USER-CONFIRMED PRODUCT RULE / TAX AND PSP ENABLEMENT GATES PENDING
- Authority: User-provided LuckRead Stage 2 execution contract dated 2026-11-30
- Repository: wanghuinet/luckread
- Scope: Creator subscriptions and creator-paid-content orders

## Decision

For LuckRead creator-paid-content commerce, the creator is the seller. LuckRead provides the transaction and payment technology service. W07 remains the authority for offers, prices, orders, payments and subscription commercial facts.

The platform must not silently substitute LuckRead as seller for these creator-paid-content orders. The order must snapshot the creator seller identity from the authoritative W07 membership plan owner, not from client input.

This is a product/business-role rule. It does not by itself establish that a creator has completed legal identity/KYB, tax registration, product tax classification, or PSP connected-account onboarding.

## Required order snapshot

For every creator membership order, W07 must persist:
- `sellerRole = CREATOR`;
- `sellerId = creatorId`, sourced from the current authoritative Neon membership plan owner;
- immutable plan/version, billing interval, price mode, selected amount, currency and benefits;
- discount/tax/total decisions and durable provider references when an admitted production tax decision exists.

The creator seller identity must be resolved by W07 from the plan record. Client-supplied seller identifiers are never authoritative.

## Production gates

The following remain fail-closed prerequisites before the affected transaction/jurisdiction can be charged:
1. Verified creator legal identity and applicable seller qualification.
2. Buyer and seller jurisdiction inputs and a reviewed tax/product policy matrix.
3. A production tax provider admitted for each supported jurisdiction/product class, with durable calculation references.
4. A verified Hyperswitch connector configuration for the required creator-seller payment, refund, chargeback, payout and reconciliation model.
5. Explicit production enablement approval.

Synthetic tax, TaxJar Sandbox and successful sandbox payment events are not production evidence. No production payment capture, tax collection/filing, refund, payout, settlement or remote database cutover is authorized by this decision.

## Authority boundaries

- W07: creator offer, price resolution, order, payment and subscription commercial facts.
- W03: content access authorization and entitlement enforcement.
- W01: sole public API entry for APP/H5/PC.
- W10: existing Queue orchestration only.
- W68: immutable ledger and settlement authority.
- W11: analytics only; never a commercial or financial source of truth.

No additional Worker, database, Queue, Service Binding, D1 runtime dependency or Payload Core modification is permitted.

## Supersession

This decision supersedes the 2026-11-28 hybrid seller-of-record product decision for creator-paid-content commerce. The prior document is retained for audit history only.
