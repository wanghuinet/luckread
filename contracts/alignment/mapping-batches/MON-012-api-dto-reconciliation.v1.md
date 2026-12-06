# MON-012 API / DTO Reconciliation v1

Status: `BLOCKED_NOT_GREEN`
Implementation authorization: `false`
Scope: W01 public APP/H5/PC API, canonical OpenAPI, API inventory, operation policy and DTO bindings
Authority: `docs/316-PHASE5-RETENTION-PROMOTION-CONTRACT-v1.0.md` and `docs/318-PHASE5C-GIFT-MEMBERSHIP-IMPLEMENTATION-WORKPLAN-v1.0.md`

## 1. Evidence inspected

The following canonical sources were inspected on the MON-012 mapping branch:

- `contracts/openapi/v1/openapi.yaml`
- `contracts/openapi/v1/operation-policy.json`
- `contracts/api/api-inventory.v1.json`
- `contracts/api/feature-api-operation-registry.v1.json`
- `contracts/dto/auth-dto-contract.v1.json`
- `contracts/dto/auth-dto-records.v1.json`
- `docs/316-PHASE5-RETENTION-PROMOTION-CONTRACT-v1.0.md`
- `docs/318-PHASE5C-GIFT-MEMBERSHIP-IMPLEMENTATION-WORKPLAN-v1.0.md`

No MON-012 operation or gift-specific DTO record is currently bound to the canonical OpenAPI surface.

## 2. Existing order API: reusable primitive, not complete gift API

Canonical OpenAPI already defines:

| Method / path | operationId | Existing purpose |
|---|---|---|
| `POST /commerce/orders` | `createCommerceOrder` | Create a server-priced purchase order with required idempotency |
| `GET /commerce/orders/{orderId}` | `getCommerceOrder` | Read an order owned by the authenticated principal |

The public API inventory normalizes the public path under `/v1`; W01's implementation route tree uses the existing `/api/v1` prefix.

The existing `CommerceOrderCreateRequest` accepts a buyer-market routing input and item references/quantities. W07 is authoritative for resolving the purchasable item and price; client totals and payment state are not accepted. This order path and the existing D1-04 order/payment authority are reusable by a gift purchase.

However, this is **not sufficient to close MON-012's public API contract**:

- The existing generic order response is an order DTO, not a gift purchase result.
- Phase 5C requires the initial gift-purchase response to reveal a raw high-entropy claim token exactly once.
- The existing order response schema does not define that one-time token reveal, token version, or the gift-specific sender status.
- A generic order read must never re-disclose a raw claim token.
- A generic order endpoint cannot replace recipient claim or recipient-owned gift status.

Therefore do not mark `createCommerceOrder` as a complete MON-012 operation and do not add MON-012 to its feature mapping merely because the gift uses an order. It is a downstream reusable commerce primitive.

## 3. Required public API capabilities and current disposition

| Capability from docs/318 | Public boundary | Canonical operation binding | DTO binding | Disposition |
|---|---|---|---|---|
| Create gift purchase; return raw claim token once | W01 → W07 | No gift-specific operation/path currently admitted | No gift purchase request/result DTO | BLOCKED |
| List/read sender-owned gift status | W01 → W07; sender from W02 principal | Missing | Missing sender-status DTO | BLOCKED |
| Rotate/reveal replacement token once after audited rotation | W01 → W07; sender ownership enforced | Missing | Missing one-time rotation result DTO | BLOCKED |
| Claim gift | W01 → W07; recipient from W02 principal | Missing | Missing claim request/result DTO | BLOCKED |
| Read recipient-owned claimed gift | W01 → W07; recipient ownership enforced | Missing | Missing recipient-status DTO | BLOCKED |

The semantic capabilities above are taken from docs/318. This record deliberately does not assign operation IDs, HTTP methods, paths, DTO IDs, schema names, permission IDs or error codes. Those identifiers must be admitted through the canonical registry workflow and checked against the existing API inventory and OpenAPI surface.

## 4. Internal W07 operations are not public OpenAPI operations

The following lifecycle work remains service-internal to W07 and must not be exposed as client-callable public routes:

- issue the gift after a verified signed payment-success fact;
- reconcile the winning claim with exactly one source-scoped Grant;
- expire unclaimed gifts;
- reconcile finance-authoritative refund/chargeback facts;
- revoke only the exact gift Grant after an admitted finance/policy decision.

W01 is the public adapter. W02 supplies the verified authenticated principal. W07 remains the gift/order/Grant lifecycle authority. W06 audit acknowledgement is required for protected transitions. W10 uses the existing notification delivery boundary.

## 5. DTO and wire-security decisions

- The generic commerce-order request/response remains the order contract; it must not be overloaded with sender-supplied recipient identity, gift state, price, currency, payment status or Grant data.
- A gift-specific purchase result must carry the raw claim token only in the initial successful purchase response. The raw token must not appear in order reads, sender status reads, idempotent replay responses, logs, traces, analytics, audit payloads or event envelopes.
- Sender status DTOs may expose only the sender's gift state and permitted timestamps; they must not reveal recipient private profile, activity, subscription or payment data.
- Claim request DTO accepts the bearer token and idempotency metadata only. The beneficiary is derived from W02; no body-supplied user/recipient ID is authoritative.
- Claim response and recipient status DTOs expose only the authenticated recipient's own gift and finite Grant result.
- All public responses are no-store. Mutations use the repository's required idempotency, stable error and request/correlation conventions.
- Public errors must be enumeration-resistant for unknown, expired, claimed, ineligible and cross-owner gifts.

## 6. Canonical admission work still required

1. Resolve the gift purchase operation and response shape, including the one-time token reveal, against the canonical API inventory and OpenAPI governance. Reuse the existing order path internally; do not duplicate order/payment authority.
2. Resolve sender list/read, token rotation, recipient claim and recipient read operations with exact operation IDs, HTTP methods, paths, status codes and error semantics.
3. Add OpenAPI request/response schemas only after those operation identities and semantics are approved.
4. Bind DTO contract and DTO record entries to exact OpenAPI JSON Pointers; do not infer DTO fields from entity fields.
5. Register the operation bindings in the feature API operation registry, API inventory and operation policy with exact W01/W07/W02/W06 boundaries.
6. Validate OpenAPI, API inventory, operation policy, DTO registry integrity and schema-pointer closure.
7. Keep all MON-012 statuses blocked until the full registry chain and reviewed admission decision are green.

## 7. Explicit non-claims

- No gift-specific public API route or operation ID has been admitted by this reconciliation.
- No gift DTO ID or schema has been created.
- Existing `createCommerceOrder` and `getCommerceOrder` are reusable order primitives only; they do not implement gift issuance, claim, sender status, token rotation or recipient status.
- No runtime code, DDL, deployment, production purchase or implementation authorization is granted.
- MON-012 remains `BLOCKED_NOT_GREEN`.
