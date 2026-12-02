# LuckRead Merchant / Seller API Contract v1.0

**状态：API-CONTRACT-COMPLETE / MARKET-API-PARTIALLY-IMPLEMENTED**

## 1. Endpoints

```text
POST   /v1/merchants
GET    /v1/merchants/:id
PATCH  /v1/merchants/:id
GET    /v1/merchants/:id/qualification
POST   /v1/merchants/:id/qualification
GET    /v1/merchants/:id/stores
POST   /v1/merchants/:id/stores
GET    /v1/stores/:id
PATCH  /v1/stores/:id
GET    /v1/stores/:id/staff
POST   /v1/stores/:id/staff/invitations
PATCH  /v1/stores/:id/staff/:staffId
GET    /v1/stores/:id/products
GET    /v1/stores/:id/fulfillment
PATCH  /v1/stores/:id/fulfillment
```

## 2. Request Rules

Every mutation requires authentication, explicit merchant/store scope, DTO validation, idempotency key, expected version when concurrent updates are possible, requestId/correlationId and stable error codes.

## 3. Response Rules

Responses expose LuckRead DTOs only. No Payload or external Commerce engine schema may leak through the API.

## 4. Authorization

```text
User
→ Session
→ Merchant Scope
→ Store Scope
→ Role Permission
→ Policy/Risk Check
→ Operation
```

Public endpoints must not expose private merchant evidence or staff information.

## 5. Reliability

Create/update/invite/role/fulfillment mutations must be safe under retries. Pagination uses cursors where collections can grow large.


## 6. Public / Internal Routing and Persistence

APP/H5/PC access Merchant/Seller only through W01 public APIs. W01 invokes W08/CASL and forwards a trusted principal through the existing W01→W07 Service Binding. W07 performs ownership, qualification, version and idempotency checks before persistence. No client-supplied seller/merchant status is trusted. Physical persistence follows the approved D1-04 schema target and separately evidenced production cutover state; this contract does not authorize remote DDL, deployment or production traffic changes.

## 7. Global Market Management APIs

The public API surface must support creator market declaration and per-market qualification without allowing clients to self-approve:
- GET /v1/merchants/:id/markets
- PUT /v1/merchants/:id/markets (idempotent declaration update; returns per-market state)
- GET /v1/merchants/:id/markets/:countryCode/qualification
- POST /v1/merchants/:id/markets/:countryCode/qualification (submit evidence references for review)
- GET /v1/commerce/market-eligibility (server-derived eligibility for a proposed offer/buyer context; advisory until checkout revalidation)

Market activation, suspension and policy approval are governance-controlled operations, not creator-writable fields. W07 must re-evaluate the market and tax/seller-role decision during order creation and each renewal; a prior eligibility response or client-supplied country, tax rate, seller role or qualification state is never authoritative. API responses expose safe state and actionable requirements, not raw evidence or internal risk rules.

All routes remain W01-only public ingress with W08 authorization and W07 authoritative validation/persistence. No new Worker or Service Binding is introduced.


## 8. Implementation Evidence (2026-12-02)

The global-market slice has source-level implementation on the current Phase 2 branch:
- GET/PUT `/v1/merchants/:id/markets`: W01-only creator-scoped market declaration read/update through W07.
- POST `/v1/merchants/:id/markets/:countryCode/qualification`: evidence-reference submission routed to W06 review; creators cannot self-approve.
- GET `/v1/commerce/market-eligibility`: authenticated buyer advisory preflight; W01 validates the buyer-declared market and W07 invokes the same live admission resolver used by order creation. Flexible-price plans pass only a bounded selected amount needed by the offer resolver.

The preflight is read-only, returns no seller evidence or provider references, and never creates an order or payment. A positive result is advisory; order creation and each renewal independently revalidate. Remaining Merchant/Store API operations and production provider/release admission are outside this implementation slice. This note is source status only, not production readiness or remote database migration approval.
