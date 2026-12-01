# Buyer Billing Address & Transaction Jurisdiction Evidence Contract v1.0

**Status:** IMPLEMENTATION FOUNDATION — NOT PRODUCTION-ADMITTED  
**Owner:** W01 (buyer-facing API and trusted context resolution), W07 (commercial evidence and order snapshot)

## 1. Purpose and non-goals

This contract establishes a trustworthy, auditable source for the buyer's billing/tax jurisdiction. It does not declare that a buyer's residence, billing address, tax residence, physical location, and payment-card issuing country are interchangeable.

It does not determine legal tax residence, seller-of-record, marketplace/deemed-supplier status, calculate tax, open a market, or authorize production payments/tax collection. Creator remains the product seller under the confirmed LuckRead decision. Buyer evidence is one input to a separately approved jurisdiction policy.

## 2. Provider decision and reuse record

**Initial provider candidate: Sumsub Proof of Address (PoA) / Residency Check.** Keep the integration behind a provider-neutral adapter so country-specific or future providers can be added without changing order-domain contracts.

Official provider documentation reviewed:
- Supported documents and countries: https://docs.sumsub.com/docs/supported-documents-and-countries — Sumsub states support for 14,000+ identity/address document types across 220+ countries and territories. This is not a guarantee that every verification method is available in every country.
- Document-based PoA: https://docs.sumsub.com/docs/document-based-poa — authenticity/integrity checks, extraction, matching, and address validation.
- PoA results API: https://docs.sumsub.com/reference/get-poa-check-results — latest active PoA check.
- Webhook results: https://docs.sumsub.com/docs/receive-and-interpret-results-via-api — GREEN/RED outcomes and rejection types.
- Non-document residency checks: https://docs.sumsub.com/docs/handle-results-address-verification — government-database residency result flow.
- SDK access token: https://docs.sumsub.com/reference/generate-access-token — 600-second buyer-bound token, with `userId` correlated to the integrator's external user ID.
- API request authentication: https://docs.sumsub.com/reference/authentication — HMAC-SHA256 over timestamp + uppercase method + URI + exact request body.
- Applicant proof-step status: https://docs.sumsub.com/reference/get-status-of-verification-steps — check-level result and document type/country; a generic applicant GREEN is not enough to infer PoA.

The current implementation adds only the authenticated W01 → W07 token-issuance path and backend request signing. It does not yet initialize the Sumsub WebSDK in APP/H5/PC, reconcile applicant/document proof results, or promote a buyer address to trusted evidence.
The token endpoint currently requires `SUMSUB_ENVIRONMENT=sandbox`; production credentials are rejected. Removing this guard requires a separate explicit production-admission decision after the rollout gates below are evidenced.

No SDK/runtime dependency is added by this foundation. No Sumsub account, credentials, commercial terms, DPA, hosting region, retention schedule, or production coverage is assumed. Those require procurement/privacy/security review. Sandbox results are never production evidence.

## 3. Evidence semantics

Address/evidence states:
- DECLARED_UNVERIFIED: buyer supplied; never sufficient to resolve a trusted market.
- VERIFICATION_PENDING: provider check started; not sufficient.
- VERIFIED_DOCUMENT: provider approved a supported proof-of-address document.
- VERIFIED_NON_DOCUMENT: provider approved an eligible authoritative-source residency check.
- REJECTED / EXPIRED / REVOKED: not eligible.
- MANUAL_REVIEW: unresolved conflict; fail closed.

A provider GREEN result is necessary but not sufficient. W07 must verify webhook authenticity/freshness, exact applicant-to-user binding, the check type (PoA or explicitly admitted residency, not generic ID-only KYC), required country/address fields, evidence validity/currentness, no unresolved conflict, and an approved buyer-market policy.

GPS/geolocation and IP/device location are risk signals only. Payment processor customer profiles and billing fields are declarations unless an explicitly admitted verification capability proves otherwise.

## 4. Conflict and precedence policy

Keep buyer-declared billing address, independently verified residential address, tax-residence declaration, payment-instrument billing address, and IP/device location as distinct facts. Never overwrite one with another. Conflicts become MANUAL_REVIEW and block trusted market resolution. No silent fallback to IP, locale, card BIN, or creator country.

A verified residential address does not automatically establish tax residence. Country-specific tax rules may require additional evidence and tax-engine inputs.

## 5. Data and privacy requirements

- W01 is the only APP/H5/PC API boundary; clients never call W07 or the provider directly.
- W07 owns durable commercial evidence and trusted buyer-market result.
- Do not store raw ID/PoA images or full provider payloads in the commercial database or logs.
- Store minimal structured verification facts, provider references, immutable event identifiers, decision references, timestamps, evidence type, country code, and cryptographic payload digest.
- Full address payloads must be application-encrypted with a managed key and key version before persistence. Plaintext address, document number, DOB, and provider secrets must not appear in logs, analytics, traces, public DTOs, or order snapshots.
- Key-unavailable/decrypt-failure is fail-closed; never silently store plaintext.
- Apply least privilege, ownership checks, retention/deletion, audit, rate limits, idempotency, and data-subject rights.
- Webhook inbox processing must be signature-verified, replay-protected, idempotent, and resilient to duplicates/out-of-order updates. Later adverse/revocation events invalidate prior approval.

## 6. Order integration

W01 resolves trusted buyer-market context from W07 using the authenticated principal. It must not accept a client-supplied internal header or market code as proof.

W07 order creation requires eligible current buyer evidence and approved buyer-market policy, then snapshots immutable references: buyer evidence ID/version/type, provider/check reference, buyer market code/policy ID/version, decision timestamp/expiry, and conflict-resolution reference if any. No raw address/document data enters the order snapshot.

Existing creator admission, seller qualification, tax policy/calculation, and PSP route gates remain mandatory. Missing, stale, contradictory, unsupported, or unavailable evidence fails closed before order/payment/ledger/entitlement writes.

## 7. Worker boundaries

- W01: authenticated buyer address CRUD, verification-session initiation, user-facing status DTO, trusted context resolution.
- W07: provider-neutral evidence state machine, webhook inbox, evidence persistence, current evidence decision, order snapshot.
- W06: authorized manual conflict review and durable audit using existing governance boundary.
- W08: existing permission authority.
- W10: existing Queue/service bindings only for async reconciliation; no new Worker, Queue, or Service Binding.
- W11: aggregate events only; no raw address/document details.

No new Worker, database, Queue, Service Binding, or direct frontend database access.

## 8. Rollout gates

1. Sumsub commercial, DPA, data-residency, retention, security, and country/product coverage review.
2. Production webhook signature validation and replay protection.
3. Provider adapter, verification-session creation, and applicant-to-user binding.
4. Encrypted address storage with managed key rotation and deletion lifecycle.
5. W01 API, W07 persistence/state machine, W06 conflict-review integration, W08 authorization, and tests.
6. Country-specific evidence policy and legal/tax approval for each enabled market.
7. W07 order creation consumes only trusted W01-resolved evidence context and snapshots it immutably.
8. Required CI/security review green; no production enablement without separate explicit authorization.

## 9. Explicit prohibition

Until every rollout gate is met, no declared address, Sumsub sandbox result, Hyperswitch customer address, card BIN, IP, locale, or GPS signal may be promoted to trusted buyer-market evidence. Existing order creation remains fail-closed where trusted buyer-market evidence is required.