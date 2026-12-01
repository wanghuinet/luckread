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

## 7. Rollout and acceptance gates

1. At least one launch market has a reviewed policy defining acceptable buyer input, seller admission, tax treatment and PSP route.
2. W01 buyer market selection is authenticated, validated and never treated as stronger evidence than it is.
3. W07 applies the market policy before new order/payment writes and records an immutable policy/evidence snapshot.
4. Unsupported or unapproved markets are unavailable; a missing optional Sumsub integration does not disable unrelated approved markets.
5. Sensitive address fields, if collected, are encrypted and excluded from logs, analytics and order snapshots.
6. Required tests, security checks and CI for the completed feature are green.
7. No production payment, tax collection, provider production verification, database cutover or market enablement without its separate explicit approval.

## 8. Non-negotiable prohibitions

Do not infer legal/tax residence from a buyer's country selector. Do not silently fall back to IP, GPS, locale, card BIN, creator country or a payment profile. Do not weaken creator admission, payment safety, authorization, idempotency, order/entitlement consistency or any market-specific legal requirement to simplify implementation.


## 9. Checkout buyer-market declaration implementation slice

- Checkout request includes `buyerMarketCode` (ISO country plus optional region). W01 validates it, authenticates the buyer, strips it from the W07 order body, and injects only the trusted `X-LuckRead-Resolved-Buyer-Market` service-binding header.
- W07 matches the exact market code against the existing active creator-market admission, approved jurisdiction policy, seller qualification, PSP route and W06 decision. No fallback to country-only, creator country, IP, locale, GPS, card BIN or profile fields is allowed.
- The immutable order-line snapshot records `BUYER_DECLARATION`, `DECLARED_UNVERIFIED`, the declared market and server resolution timestamp alongside the existing creator-market/policy snapshot. This does not assert verified residence or tax residence.
- No separate buyer address, KYC, identity document or Sumsub SDK is required for this declaration-only checkout path. A market remains unavailable unless its existing reviewed admission and provider/tax decisions are active.
