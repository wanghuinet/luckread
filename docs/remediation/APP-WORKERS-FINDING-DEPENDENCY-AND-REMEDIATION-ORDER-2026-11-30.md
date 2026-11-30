# App + Workers Finding Dependency and Remediation Order (2026-11-30)

**Status:** PLANNING / CONTRACT-DEPENDENCY RECONCILIATION ONLY  
**Basis:** audit ledger and consolidation in PR #2381; main baseline observed 1a61ce5b561dc2d52c53ef5ab21225bc41d3d522.  
**Scope:** remediation ordering for app/ and workers/ findings; does not authorize implementation, schema changes, deployment, PR merge, or GREEN promotion.

## 1. Operating rules
- Stable audit IDs remain authoritative; this document groups them without replacing IDs or declaring closure.
- Findings in VERIFYING remain so until evidence is collected; audit observations do not imply live production impact.
- Contract/admission blockers must be resolved before implementation. Where canonical contract admission is absent, the phase is governance only.
- No tests, runtime data, production bindings, databases, cache POPs, devices, or providers are claimed inspected or validated by this plan.
- No PR is merged without explicit user authorization.

## 2. Ordered remediation streams and dependencies

### Stream A — Identity lifecycle / deletion / restoration (P1)
**Findings:** AUD-ACCOUNT-001..008; AUD-LIFECYCLE-001..008; AUD-MEDIA-002/003 where lifecycle side effects intersect.
**Precondition:** AUTH-015 admission is not GREEN and implementationAuthorized=false (see PR #2384). Canonical API/DTO/entity/field/retention/legal-hold/worker/event/task/test/evidence mapping must be admitted first.
**Order:** (1) lifecycle eligibility and operation receipt; (2) atomic W02 state + trusted lifecycle timestamps/journal; (3) ownership continuity/sole-owner guard; (4) domain-specific fan-out and acknowledgements (credentials, sessions, social/content, push, subscriptions, media references, IP/creator/org, financial obligations); (5) bounded execution/retry/DLQ/replay/reconciliation under approved ownership; (6) cancel/reactivation and no-resurrection; (7) verified final completion and audit.
**Gate:** never mark final DELETED while required domain acknowledgements, legal hold, media reference, rights/ownership or financial obligations remain unresolved. Do not hard-delete immutable financial facts or retained legal evidence.
**Evidence required:** admitted artifacts, idempotency/concurrency/partial failure/compensation and time-window tests, cross-domain current-SHA tests, reconciliation proof, privacy-safe evidence.

### Stream B — Cross-domain event delivery and consistency (P1/P2)
**Findings:** AUD-LIFECYCLE-001/008 plus related event-delivery gaps; review existing outbox implementations by operation, not blanket assertions.
**Order:** operation inventory -> ownership and event schema admission -> transactional publication/outbox proof -> consumer dedupe/version handling -> retry/DLQ/replay -> reconciliation and stale/duplicate/out-of-order handling.
**Gate:** no universal event bus/outbox claim based on isolated worker implementations. Avoid duplicate domain ownership.
**Evidence required:** crash/ack boundary tests, duplicate and out-of-order delivery, poison-event/replay, reconciliation, traceability and authorization.

### Stream C — Authorization / resource scope (P1)
**Findings:** AUD-W03-001/002, AUD-ACCOUNT-related scope concerns and Phase 22/23 evidence gaps; do not invent a finding ID.
**Order:** inventory all routes -> establish public/private caller boundary -> principal and account-state -> permission and layer -> resource owner/org/IP/delegation/entitlement -> field allowlist -> deny tests -> route-specific coverage.
**Gate:** selected source coverage is not exhaustive. Caller marker headers are not proof by themselves if route exposure/binding boundary is incorrect.
**Evidence required:** cross-user, cross-organization/IP, guessed IDs, inactive membership, expired/revoked delegation, stale authorization, forged headers and fail-closed tests.

### Stream D — Media retention and shared asset protection (P2/P3)
**Findings:** AUD-MEDIA-002/003, linked AUD-LIFECYCLE-002 and account fan-out where applicable.
**Order:** reference inventory and retention/hold resolution -> revoke delivery/soft-delete -> durable idempotent operation -> safe R2 deletion decision only after reference/hold check -> physical deletion evidence.
**Gate:** do not delete shared assets while any retained reference exists; delivery denial does not prove object erasure.
**Evidence required:** shared-reference tests, retention/legal hold, exact object/key evidence without exposing sensitive data, failure/retry/reconciliation.

### Stream E — Search/feed/privacy projection (P2)
**Findings:** AUD-W03-001/002, AUD-W04-001/002, AUD-FEED-001/002, AUD-APP-001, AUD-ARCH-001.
**Order:** contract semantics -> viewer/block/mute/audience consistency -> cursor/scope recovery -> bounded candidate recall semantics -> trend approximation/privacy policy -> cache freshness and invalidation -> required feature gap (search capability) acceptance.
**Gate:** approximate cache trend is not durable/global truth; projection cannot replace authoritative privacy or authorization. Candidate caps and substring search are explicit limitations until product contract decides otherwise.
**Evidence required:** cross-layer block/mute/audience tests, invalid cursor/scope reset, >500-following semantics, stale projection/cache, privacy and manipulation checks, search acceptance tests.

### Stream F — Creator financial settlement/payout (P1 admission blocker)
**Finding/reference:** PAY-009/010/011 and B13-B15 NOT_GREEN; no new audit ID created.
**Order:** canonical financial authority and ledger facts -> split/settlement mapping -> provider and payout mapping -> immutable settlement lifecycle -> reconciliation and dispute adjustments -> deletion lifecycle interactions.
**Gate:** preserve historical settlement/payout/ledger facts; no financial implementation or payout claims until admission is GREEN.
**Evidence required:** authorization, idempotency, financial invariants, reconciliation, provider outcome UNKNOWN handling, reversals/adjustments and controlled tests.

### Stream G — Confirmed maintainability improvements (P3)
**Findings:** AUD-W01-001 duplicate webhook-body reader; AUD-W03-003 structural similarity of Series/Collections.
**Order:** prove shared helper boundary and behavior equivalence -> tests for signature bytes/limits/cancellation/build compatibility -> refactor only if safe; preserve distinct domain state machines.
**Gate:** do not combine cosmetic refactors with P1 lifecycle/security remediation; no speculative abstractions.

## 3. Stage exit criteria (not a declaration of completion)
Each stream must have: canonical scope/owner; admitted contract and operation identifiers; finding-to-commit-to-test mapping; negative/edge/concurrency/retry/replay coverage proportional to risk; CI on exact SHA; controlled runtime evidence where authorized; and reviewable status updates. Only then may the finding status advance. GREEN is an explicit contract/evidence promotion, not a code merge or test run alone.

## 4. Suggested stage sequence
1. Governance/admission reconciliation (A and F first; no source changes while blocked).
2. P1 authorization and cross-domain safety contract reconciliation (B/C).
3. Media/retention dependency admission (D).
4. Search/feed/privacy semantics and verification plan (E).
5. P3 maintainability improvements (G), isolated from risk remediation.
6. Release evidence, exact-SHA validation and finding closure; user retains merge control.

## 5. Current disposition
- This document establishes dependency order and shared gates only.
- AUTH-015 remains BLOCKED_NOT_GREEN; no implementation authorized.
- PAY-009/010/011 remain unresolved / NOT_GREEN.
- Findings remain open or VERIFYING; this plan closes none.
- No app/worker code, runtime configuration, database schema, deployment, or tests were changed/executed in this stage.
