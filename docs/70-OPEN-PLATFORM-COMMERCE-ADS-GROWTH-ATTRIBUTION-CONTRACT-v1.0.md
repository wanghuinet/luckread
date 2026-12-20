# LuckRead MiniApp Commerce, Advertising, Growth and Attribution Contract v1.0

> Status: CONTRACT BASELINE / IMPLEMENTATION NOT VERIFIED. No live provider activation, advertising spend, payment, tax or settlement is authorized.

## 1. Goals and boundaries

Provide developers and creators with a coherent optional growth and monetization workflow: discover eligible services, connect authorized provider accounts, prepare campaigns, set hard budgets, submit creative for review, monitor delivery and attribute qualified outcomes. Login integration, content sharing and ad-account access are separate capabilities.

## 2. Commerce authority

W07 remains the sole authority for orders, payment attempts, refunds, renewals, subscriptions, entitlements and financial transaction state. Existing ledger/finance owner remains authoritative for accounting facts. MiniApps may present catalog items and invoke approved checkout/order handoff; they cannot mark an order paid, grant entitlements, change balances or write ledger records.

Supported commerce patterns, when already admitted by W07: one-time digital purchase, subscription, creator membership, paid content and service purchase. Product eligibility, consumer disclosures, currency, taxes, refunds, chargebacks, cancellation, pause/resume and regional restrictions follow the canonical commerce contract. No new wallet or payment rail is created here.

Developer revenue shares, platform fees, provider charges, refunds and settlement statements must be derived from W07/ledger facts. Integer minor units, immutable order snapshots, idempotency and reconciliation are mandatory. No financial action is enabled by a contract document.

## 3. Advertising provider capability matrix

Each provider integration is independently admitted and has its own status: NOT_STARTED, DOCUMENTED, SANDBOX_ONLY, APP_REVIEW_PENDING, APPROVED, PRODUCTION_ENABLED or SUSPENDED.

Per provider record:
- official product/API and supported region;
- app registration, business verification and account eligibility;
- approved OAuth scopes and token owner;
- supported operations (account discovery, campaign read/write, creative upload, reporting, conversion events, webhooks);
- rate limits, review requirements, policy restrictions and data retention;
- sandbox/test evidence, production approval evidence and incident contact.

Providers may include TikTok, Meta, Google and X. No provider is presumed to expose identical APIs or permissions. No password/cookie collection, browser automation to bypass API review, credential sharing or undocumented endpoints.

## 4. Account authorization and credential lifecycle

An authorized account owner explicitly connects an ad account to a developer organization and selects permitted operations. Validate OAuth state/nonce/PKCE as applicable, account ownership, organization binding, scope minimization and provider policy. Tokens remain server-side encrypted under an explicitly assigned credential owner; never expose them to browser, Runtime SDK, MiniApp package, logs or analytics.

Support token expiry, rotation, revocation, disconnect, organization member removal and provider-side access revocation. A connected account is not proof that campaign creation or spending is approved.

## 5. Campaign workflow and budget guard

Campaign lifecycle: DRAFT → VALIDATING → REVIEWING → APPROVED → SCHEDULED → ACTIVE → PAUSED / COMPLETED / REJECTED / SUSPENDED. State transitions are idempotent and auditable. Creative validation checks rights, disclosures, landing-page safety, policy, locale and destination availability.

Every spend-bearing action requires:
- account owner authorization;
- explicit campaign objective, destination, region and schedule;
- currency and hard daily + lifetime caps;
- maximum bid/target where supported;
- clear provider spend versus LuckRead service fee;
- named approver and immutable approval record;
- emergency pause/revoke control and reconciliation.

Budget increase, recharge, automatic renewal, provider billing change or live spend remains disabled until the user separately authorizes the exact action. A platform-side cap is enforced before dispatch and reconciled with provider reports. On uncertainty, stale token, missing cap, invalid currency, timeout ambiguity or callback mismatch, fail closed and pause.

## 6. Managed advertising service

Developers may purchase strategy, creative production, campaign setup and optimization services from LuckRead or qualified service providers. The service order must state deliverables, service fee, media budget, provider account owner, access scope, duration, cancellation/refund terms, reporting cadence and responsibility for policy violations.

Delegated operators receive least-privilege, time-bounded permissions. They cannot transfer ownership, increase approved budgets, change billing, export unrelated audiences or retain credentials. Every action is attributed to an operator and auditable. No guaranteed impressions, installs, users, revenue or ROAS is promised.

## 7. Attribution and conversion events

Define a versioned event taxonomy: impression, click, landing, app_open, install/first_open where measurable, registration, activation, content_view, checkout_start, purchase_confirmed (server-authoritative), subscription_start, refund and retention milestones. Client events are untrusted observations; purchase/refund facts come from W07. Event schemas include event ID, timestamp, app/release, campaign/source identifiers, consent state, region and pseudonymous attribution token.

Deduplicate by event ID and idempotency key. Validate timestamp windows, signed callbacks, provider event IDs and replay protection. Reject spoofed revenue, impossible sequences, duplicate conversions, self-referrals and abnormal click bursts. Attribution windows, view-through/click-through rules, cross-device limitations and modeled conversions must be disclosed. Do not promise deterministic identity matching across providers.

## 8. Reporting and optimization

W11 supplies derived aggregate reporting only when its schema/runtime path is verified. Reports distinguish provider-reported spend, platform-observed events, modeled attribution and authoritative commerce facts. Metrics include spend, impressions, clicks, CTR, CPC, opens, registrations, activations, purchases, refunds, CPA, ROAS and retention only where data quality supports them.

Show freshness, currency, timezone, attribution window, missing data and provider status. Never fabricate unavailable metrics. Export is permissioned, privacy-minimized and tenant-isolated. Optimization recommendations are advisory until separately authorized.

## 9. Fraud, privacy and policy

Controls cover fake installs, click injection, click flooding, bot traffic, incentivized abuse, duplicate accounts, attribution stuffing, conversion spoofing, ad creative fraud, account takeover and budget exhaustion. Apply rate limits, anomaly review, hold/reconciliation and appeals. Do not use sensitive categories for targeting or export user-level data without lawful basis and consent.

## 10. Architecture and Batch 09 mapping

Relevant IDs: DEV-020..021, MINIAPP-010..011, GAME-006..008, MARKETPLACE-010. W01 ingress; W02 identity/provider authorization only within proven ownership; W06 policy/review; W07 commerce; W08 CASL; W10 existing async execution only; W11 derived analytics; W12 provider adapter only if real path exists. No duplicate ads platform, finance ledger, orders or analytics authority.

## 11. Acceptance status

This contract defines the provider, budget, campaign, managed-service, commerce and attribution controls. It does not prove any provider approval, ad-account connection, live campaign, W11 reporting path, W07 checkout integration or production spend. All remain NOT VERIFIED until official sandbox evidence, real owner integration, adversarial tests and exact-SHA CI are recorded.
