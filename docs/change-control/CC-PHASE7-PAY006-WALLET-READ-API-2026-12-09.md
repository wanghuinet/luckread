# CC-PHASE7-PAY006-WALLET-READ-API-2026-12-09

Status: IMPLEMENTED_PENDING_VERIFICATION

## Approved scope
Implement owner-scoped public read access for the existing W07 USER wallet and its posted ledger entries. The user explicitly approved formal PAY-006 API, DTO, and permission registration on 2026-12-09.

## Registered surface
- GET /v1/wallets/{walletId} — getOwnWallet
- GET /v1/wallets/{walletId}/transactions — listOwnWalletTransactions
- DTOs: DTO-PAY-006-WALLET-RESPONSE; DTO-PAY-006-WALLET-TRANSACTION-PAGE-RESPONSE
- Permission: wallet.read.own (L2, own scope)

## Authority and safety
- W01 authenticates and asks W08 to authorize the authenticated principal's own wallet.
- W07 rechecks owner_type=USER and owner_id against the trusted principal in the same PostgreSQL read path.
- Ledger history returns POSTED entries only; balance is read from the W68-derived wallet balance projection.
- Transaction history uses bounded keyset pagination and integer-minor-unit strings.
- No wallet writes, ledger posting, refund, payout, settlement, production migration, or provider activation are exposed by this change.

## Evidence and limitations
Runtime code and focused unit tests are included. PAY-006 remains UNRESOLVED/BLOCKED until canonical entity/field/persistence records and the current-head R4/Evidence Registry reconciliation pass. This change does not mark PAY-006 VERIFIED or GREEN.
