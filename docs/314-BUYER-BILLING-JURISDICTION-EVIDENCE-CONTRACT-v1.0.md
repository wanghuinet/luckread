# Buyer Market Selection & Transaction Jurisdiction Contract v1.1

**Status:** PHASE 2 SCOPE REDUCTION — MARKET-BY-MARKET ADMISSION REQUIRED  
**Owners:** W01 (buyer-facing API/context), W07 (commercial policy and order snapshot)

## 1. Product objective

Provide a simple Substack-like purchase experience: a buyer selects their billing country/region when needed, sees whether the creator's paid offer is available, and can complete checkout without a universal identity/address-verification journey.

Creator remains the product seller under LuckRead's confirmed seller-of-record decision. The platform must not claim to determine a person's legal tax residence merely from a country selector, profile, locale, IP, GPS, card BIN, or payment-provider customer address.

## 2. Phase 2 minimum scope

Phase 2 implements only what is needed for a safe paid-membership transaction:

1. Capture a buyer-declared billing country/region through W01, associated with the authenticated buyer.
2. Resolve whether the creator's existing W07 market admission permits the offer for that buyer market.
3. Apply a versioned, reviewed market policy that states which buyer facts/evidence are required for that market and transaction type.
4. Persist an immutable order snapshot containing the declared market, evidence status/type (not raw address or identity documents), policy ID/version, decision timestamp, and creator-market admission snapshot.
5. Fail closed only for the affected market/transaction when its required evidence, tax decision, PSP route, or legal approval is missing. Do not globally block every market because an optional verification provider is not configured.

A buyer declaration is a routing/input fact, not independent proof of residence or tax residence. A market may be enabled with declaration-level evidence only when its approved policy and the applicable payment/tax setup permit that approach.

## 3. Explicitly deferred unless a market/provider requires it

The following are NOT universal Phase 2 prerequisites:

- Mandatory Sumsub onboarding or address proof for every buyer.
- APP/H5/PC-wide Sumsub WebSDK integration.
- Non-document residency checks and a generic global proof-of-address engine.
- A generalized manual address-conflict review workflow.
- Complex multi-source residency precedence and evidence reconciliation.
- Building an in-house global tax engine or global legal-compliance engine.

Sumsub remains an optional provider candidate. Existing sandbox-only token/webhook foundations may remain, but must not be represented as production verification or as a prerequisite for all buyers. Production credentials, provider procurement, DPA, data residency, country coverage and production enablement require separate evidence and approval.

## 4. Minimum security and privacy requirements

- APP/H5/PC call W01 only; no direct database or W07/provider calls.
- W01 derives the buyer identity from the authenticated session; never trust a client-supplied buyer ID.
- Validate country/region against a maintained ISO-based allowlist and the effective market policy.
- Keep buyer-declared billing country distinct from verified residence, tax residence, card issuer country and risk signals.
- Do not log full addresses, identity documents, dates of birth, secrets or provider payloads.
- Collect and persist a full street address only when the selected payment/tax/legal flow actually requires it. Encrypt sensitive address data before durable storage and retain only what is necessary.
- Preserve webhook signature verification, replay protection and idempotency for any provider integration that is enabled.
- Never treat sandbox results, generic KYC GREEN, IP, GPS, locale, card BIN or an unverified payment profile as verified address evidence.

## 5. Order and entitlement boundary

W07 remains authoritative for order creation, pricing/tax decision references, payment state, refunds, ledger and subscription entitlements. W03 remains authoritative for paid-content access. The buyer-market decision must be made server-side before new order/payment writes and snapshotted immutably.

Exact idempotent replays return the original order result; a later policy change must not rewrite historical order snapshots. New orders use the currently effective creator admission and buyer-market policy.

No raw address or identity-document data belongs in order snapshots or analytics.

## 6. Worker boundaries

- W01: authenticated buyer market selection/read and trusted server-side request context.
- W07: market policy resolution, transaction gate and immutable order snapshot.
- W06/W08: use existing governance and permission boundaries only where the implemented operation requires review/authorization; do not create a generalized review subsystem without a concrete market requirement.
- W11: aggregate commercial analytics only.
- Existing Workers, databases, Queues and Service Bindings only. No new Worker, database, Queue, Service Binding or D1 runtime dependency.

## 7. Global-market acceptance gates (Decision: GLOBAL-OPENING-NO-LAUNCH-MARKET-2026-12-03)

**Product release decision:** LuckRead has no first-launch country, no pilot-country prerequisite and no country-by-country product rollout sequence. The product target is one coordinated global-market opening. All countries/territories must be represented in the platform's market-policy and admission coverage; the platform must not designate one country as the launch market or treat another country as a later release batch.

This global product target does **not** mean that every creator, offer or transaction is automatically authorized in every jurisdiction. The effective market/transaction decision remains evidence-based and fail-closed. Where applicable legal, tax, seller qualification, consumer-protection, privacy, refund/operational or PSP capability evidence is missing, stale, contradictory or not approved, the affected creator-market-offer transaction remains unavailable. That is a transaction-level compliance restriction, not a staged country launch.

Acceptance gates:

1. The market-policy registry and admission workflow cover the global country/territory scope without a designated launch market or country rollout batches. `contracts/market/global-jurisdiction-catalog.v1.json` enumerates all 249 officially assigned ISO 3166-1 alpha-2 countries/territories; each begins in `REVIEW_REQUIRED` with separate seller, buyer/seller jurisdiction, digital-tax, consumer/refund, privacy/data-transfer and production-PSP evidence gates. This catalog establishes coverage only: it does not approve any jurisdiction, activate a market, or override an exact region-specific policy. No country or region inherits `ACTIVE` from another jurisdiction.
2. W01 buyer market selection is authenticated, validated and never treated as stronger evidence than it is; declaration-only evidence is accepted only where the reviewed policy and applicable tax/payment setup permit it.
3. W07 applies the effective creator-market and buyer-market policy before new order/payment writes and records immutable seller, jurisdiction-policy, evidence and tax-decision references/snapshots.
4. Unsupported, unapproved or operationally unavailable creator-market-offer combinations are unavailable. A missing optional Sumsub integration does not disable unrelated combinations whose approved policy does not require it.
5. Sensitive address fields, if collected, are encrypted and excluded from logs, analytics and order snapshots.
6. Required tests, security checks and CI for the completed feature are green.
7. Global product availability does not itself authorize production payment, tax collection, provider production verification, database cutover or any market's live transaction enablement; each remains subject to its applicable evidence and explicit approval.

## 8. Non-negotiable prohibitions

Do not infer legal/tax residence from a buyer's country selector. Do not silently fall back to IP, GPS, locale, card BIN, creator country or a payment profile. Do not weaken creator admission, payment safety, authorization, idempotency, order/entitlement consistency or any market-specific legal requirement to simplify implementation.


## 9. Checkout buyer-market declaration implementation slice

- Checkout request includes `buyerMarketCode` (ISO country plus optional region). W01 validates it, authenticates the buyer, strips it from the W07 order body, and injects only the trusted `X-LuckRead-Resolved-Buyer-Market` service-binding header.
- W07 matches the exact market code against the existing active creator-market admission, approved jurisdiction policy, seller qualification, PSP route and W06 decision. No fallback to country-only, creator country, IP, locale, GPS, card BIN or profile fields is allowed.
- The immutable order-line snapshot records `BUYER_DECLARATION`, `DECLARED_UNVERIFIED`, the declared market and server resolution timestamp alongside the existing creator-market/policy snapshot. This does not assert verified residence or tax residence.
- No separate buyer address, KYC, identity document or Sumsub SDK is required for this declaration-only checkout path. A market remains unavailable unless its existing reviewed admission and provider/tax decisions are active.

## 10. Global country and territory scope catalog

The machine-readable scope inventory is `contracts/market/global-jurisdiction-catalog.v1.json`.

- It covers all 249 ISO 3166-1 alpha-2 records marked officially assigned in the pinned upstream snapshot. User-assigned codes are not silently treated as sovereign country/territory market codes; regional subdivisions and any non-ISO extensions require separate, exact policy records.
- Every catalog record starts in `REVIEW_REQUIRED`. Catalog membership means only that a code is in global product scope; it is not permission to sell, collect tax, onboard a seller, process a payment, or claim legal compliance.
- W01, W06 and W07 runtime market-code validation consumes a deterministic code-set projection of this catalog. The projection is checked by Contract Admission CI for exact 249-code parity. It replaces runtime-dependent locale-name heuristics; user-assigned codes are rejected unless separately governed outside the ISO baseline. A syntactically valid region suffix remains a separate exact policy scope and does not inherit country approval.
- An order may proceed only when the exact buyer jurisdiction and creator-market/offer combination has current, reviewed W07 policy and all required W06 seller, tax, consumer/refund, privacy/data-transfer and production PSP decisions. No inheritance of `ACTIVE` from a neighboring or parent jurisdiction is permitted.
- Missing, stale, contradictory or revoked evidence denies only the affected transaction/market combination; it must not be converted into a first-launch-market or country-by-country rollout prerequisite.
- Catalog source, pinned revision, transformation and ODbL-1.0 attribution/share-alike obligations are recorded in the JSON and the repository reuse ledger.

### 10.1 Acceptance gates

1. Exactly 249 unique officially assigned alpha-2 records are present, sorted deterministically.
2. Every record and each of its six evidence gates remains `REVIEW_REQUIRED` in the global baseline.
3. CI rejects missing/duplicate/unsorted records, unexpected status promotion, incomplete evidence gates, changed source provenance, or weakened fail-closed defaults.
4. The catalog is descriptive governance data only; no runtime transaction admission, market activation, production PSP configuration, tax collection, remote Neon DDL or deployment is authorized by this change.
5. Source license and attribution obligations are preserved for the transformed database.
