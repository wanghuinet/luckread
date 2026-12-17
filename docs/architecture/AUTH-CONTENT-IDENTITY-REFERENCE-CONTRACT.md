# AUTH-CONTENT-IDENTITY-REFERENCE-CONTRACT

Status: IN_PROGRESS
Project: Luckread
Scope: W01 Payload content, W02 Better Auth identity, W05 social graph
Related: AUTH-ACCOUNT-CENTER-OWNERSHIP-CONTRACT.md, AUTH-REGISTRATION-DIRECT-TO-W02-CONTRACT.md

## 1. Decision

W02 / Better Auth is the sole authority for user identity and account profile data. W01 / Payload CMS is a content system only. W01 may render content and resolve references through approved identity APIs, but must not own, mutate, or become the source of truth for usernames, profile fields, account status, or username history.

All durable cross-domain references to a person MUST use the immutable canonical Better Auth user ID. A username/handle is a mutable, human-readable locator and must never be the primary foreign key.

## 2. Current repository findings (main @ 1c1031a3419a914d7c7b4cdc495ce7edada09b9c)

1. W01 `resolveSocialMentionTargets()` in `workers/W01-payload/src/social/w05-social-client.ts` parses mention tokens, then queries Payload `users.username` and maps `identityId` to W02 user IDs. This is a live identity lookup dependency on W01 and is a migration blocker.
2. W05 already persists social mentions in `social_mentions` using `mentioned_user_id` plus a handle snapshot. The Neon schema has a uniqueness constraint on target type, target ID, and mentioned user ID. This is a useful existing foundation; do not redesign or rewrite those rows without evidence.
3. W01 `SocialMentionText.tsx` renders links using `mention.userId`, not the handle, so existing rendering is already ID-oriented.
4. W01 routes for content social tokens, comments, comment updates, and reply-audience call `resolveSocialMentionTargets()`. These call sites must be moved together to a canonical resolver, not partially migrated.
5. W01 `Users.ts` currently owns username normalization/reservation and after-change username-history redirect side effects. The username PATCH route first changes the username in W02, then updates the W01 Payload projection; this leaves W01 in the mutation and redirect-history path.
6. Public profile reader and self-profile routes still query/update Payload `users`. They are not compatible with the final content-only W01 boundary.
7. Existing tests assert immutable identity IDs for social mentions. Preserve and expand those tests.

## 3. Canonical mention model

A resolved mention MUST carry:
- `userId`: canonical Better Auth ID (required, immutable).
- `handleSnapshot`: handle at the time the content was authored (optional display/audit snapshot).
- `displayText`: original authored token, preserving @ or full-width ＠ where needed.

The W05 durable relationship key is `userId`; the snapshot is not an identity key. Existing W05 `handle` may remain as the backwards-compatible snapshot field during API version transition.

The content body remains authored text / structured article document. Do not rewrite historical article bodies just to update a handle. Structured mention nodes may be introduced for newly-authored rich content where the editor can preserve exact ranges and stable IDs. Plain-text legacy content must continue rendering safely.

## 4. Target responsibilities

### W02 / Better Auth
- Own canonical user ID, unique username, username normalization and reservation, username change policy/cooldown, current public profile fields, and username history/redirect resolution.
- Expose authenticated internal APIs for batch handle resolution and batch public-profile resolution.
- Resolve handles atomically against the canonical identity store; reject ambiguous, invalid, suspended, or unavailable targets according to account policy.
- Emit durable profile/username change events or provide cache invalidation/revalidation primitives for downstream caches.

### W05 Social
- Own social mention relations, notification side effects, mention notification preferences, and social interaction policy.
- Persist canonical user IDs; keep historical handle snapshots only as display/audit metadata.
- Never infer identity from a stale handle snapshot.
- Enforce account mention/privacy restrictions before notification or interaction effects.

### W01 / Payload
- Own articles, rich-text documents, content rendering, comments UI composition, and content metadata only.
- Call the canonical W02 batch resolver (or a dedicated identity resolver API) before passing canonical IDs to W05.
- Render mention links from canonical IDs and obtain current display data from a batch public-profile API/cache.
- Must not query Payload `users` to resolve mentions, look up public profiles, mutate account fields, reserve usernames, or write username history after cutover.
- During transition only, legacy projection reads may remain behind an explicitly temporary adapter with telemetry and a removal gate.

### App / H5 / Web
- Mention autocomplete must query canonical W02 handle search/resolve API.
- Submit stable user IDs when structured editor state supports it. Server must still validate all submitted IDs and must not trust client-provided handles.
- Keep plain text and rich text rendering backward-compatible.

## 5. Required API contract (versioned)

Define W02 internal endpoints (names are illustrative until reconciled with existing W02 route conventions):
- Batch resolve: handles -> canonical IDs + current canonical handles; bounded request size (maximum 20 for current composer path).
- Batch public profile: canonical IDs -> public-safe profile projection; bounded batch size and field allowlist.
- Username change: atomic username update + history/redirect record + idempotency + optimistic concurrency.
- Username history lookup: old handle -> canonical ID / current handle / canonical profile URL, with privacy and expiry policy.

All endpoints require service authentication, caller identity, schema version, correlation ID, strict size limits, rate limiting, and generic error behavior that does not disclose private account existence.

No N+1 requests: batch lookup is mandatory for content/comment pages and feed cards.

## 6. Migration sequence and gates

### Gate A — Inventory (current)
- Map all mention resolver call sites, author IDs, comment/reply IDs, profile routes, username redirects, and cache invalidation.
- Identify every W01 Payload `users` read/write outside admin-only compatibility.
- Record existing W05 mention rows and API payload shape. No destructive operation.

### Gate B — W02 capability
- Implement and test canonical batch handle resolver, public profile batch resolver, username history/redirect ownership, and cache invalidation/event delivery.
- Add concurrency, case/Unicode normalization, username reuse/expiry, privacy, account-state and enumeration tests.
- Preserve Better Auth Provider Adapter boundary; do not modify Better Auth Core.

### Gate C — W01/W05 adapter migration
- Replace Payload user lookup in `resolveSocialMentionTargets()` with W02 canonical batch resolver.
- Migrate all four route families together: content social tokens, comments create/update, and reply-audience.
- Keep W05 storage and immutable IDs; map the existing handle field to handleSnapshot in API types without destructive schema changes.
- Move username redirect history side effects out of Payload hooks into W02-owned persistence and API.
- Replace W01 public/self profile readers and username projection mutation with W02 APIs.

### Gate D — Cross-client verification
- Test publish/edit/comment/reply, duplicate mentions, same handle normalization, changed username, expired/reused username, deleted/suspended/private accounts, blocked/muted users, notification preferences, and reply-audience mentioned policy.
- Verify article bodies and comment bodies are unchanged by username changes.
- Verify links always resolve by canonical ID and display the current public handle.
- Verify cache invalidation and batch reads; no per-mention DB query / N+1.
- Verify no private profile fields leak in public projection.

### Gate E — W01 identity retirement
- Require repository-wide call-site scan and production telemetry proving no W01 account/profile/username writes or identity lookups remain.
- Reconcile all W01 Payload user projection rows against W02; retain read-only compatibility only for a defined rollback window.
- Remove W01 account routes, identity hooks, and user projection only after consumers are migrated and acceptance evidence is green.
- No production cutover, schema deletion, or data deletion is authorized by this contract alone.

## 7. Non-negotiable safety and compatibility

- No blind global replacement of `@handle` strings in article/comment bodies.
- No destructive rewrite of existing `social_mentions` rows.
- No use of mutable username as a foreign key.
- No N+1 identity lookups.
- No account or profile data loss during backfill/reconciliation.
- Keep W01 content availability independent from nonessential profile enrichment; define safe fallback rendering when W02 profile service is unavailable.
- Do not change Payload CMS Core or Better Auth Core.
- Do not change production secrets, bindings, Neon resources, or deploy Workers as part of contract-only work.

## 8. Acceptance criteria

- All mention persistence and relationship reads use canonical Better Auth IDs.
- All mention target resolution is performed by W02 (directly or via a dedicated identity adapter that only calls W02).
- W01 contains no authoritative account data and no username-history mutation.
- Existing articles/comments remain intact through username changes.
- Profile and mention display use bounded batch reads and safe cache behavior.
- Integration and E2E tests cover the complete lifecycle and fail closed on identity ambiguity.
- The final W01 content-only gate is backed by code search, tests, telemetry, and migration reconciliation evidence.


## 9. Implementation slice — canonical mention resolution

Status: CODE_SUBMITTED / CI_NOT_YET_VERIFIED

Implemented on the contract PR branch:
- W02 `src/auth/mention-identity.ts` validates and normalizes at most 20 handles, then resolves all of them in one bounded PostgreSQL query against Better Auth's canonical `"user"` table and only returns ACTIVE accounts.
- W02 exposes `POST /internal/identity/mentions/resolve`, restricted to the `luckread-w02.internal` service-binding origin plus the W01 caller/version headers.
- W01 `resolveSocialMentionTargets()` now calls W02 through the existing W02 service binding. It no longer queries Payload `users` to resolve mention handles.
- W01/W02 unit tests cover batch normalization, de-duplication, request bounds, one-query behavior, canonical ID mapping, empty input, malformed IDs, and W01 fail-closed behavior when W02 is unavailable.
- W05's existing `social_mentions` schema and stable `mentioned_user_id` relationship are unchanged.

Still not completed by this slice:
- W01 profile readers and social target-to-profile mapping still use Payload user projections.
- W01 username mutation still has Payload projection/history integration.
- No production Worker deployment or database migration was performed.
- CI must pass before this slice can be marked VERIFIED.


## 10. Verified implementation — canonical identity, profile and username authority

Status: VERIFIED / MERGED

Merged implementation:
- W02 / Better Auth is the canonical identity and account-profile authority. Public profile fields are allowlisted and only ACTIVE identities are returned.
- W01 public profile by immutable ID and self-profile routes use W02; W01 retains existing public DTOs, rate limits and cache behavior.
- W02 owns username mutation, cooldown, previous-name reservation, idempotency and redirect eligibility. W03 remains the authority for published-content eligibility.
- W01 username mutation is now a compatibility orchestrator only. It no longer reads or writes Payload Users username fields or creates new username-history/redirect records there.
- W02 resolves new username redirects. Existing Payload Redirects documents are read-only legacy fallback and are validated against W02 canonical identity.
- W01 social mention resolution and opaque social profile identity validation use W02; W05 continues to persist immutable Better Auth user IDs in social relations.
- W01 Payload Users is now a read-only transitional projection: collection update/delete access is denied and username reservation/history hooks are removed.

Remaining retirement gates:
- Direct registration cutover to W02 must preserve registration consent, rate limits, idempotency, email verification, durable projection/outbox and rollback/reconciliation guarantees. The production W01 fingerprint secret prerequisite remains separately blocked.
- Numeric legacy Payload user IDs still exist in older content/media relationships. Keep only the immutable `identityId` mapping bridge until all references are reconciled; do not delete the projection prematurely.
- Retire legacy Payload Redirects fallback only after active legacy redirect rows are reconciled.
- No production migration or Worker deployment is implied by this verified code work.

## 11. Implementation slice — W02 public username lookup and author enrichment

Status: CODE_SUBMITTED / CI_PENDING

Submitted in the current implementation branch:
- W02 adds internal `GET /internal/identity/profiles/by-username/{username}` and bounded `POST /internal/identity/profiles/resolve` (maximum 100 IDs, one query, request-order output).
- W01 `by-username` and `by-identity-id` public API routes now use W02 as their profile source while preserving the existing DTO and rate-limit/cache behavior.
- Public content/comment author enrichment now reads username, display name and avatar from W02. Canonical Better Auth IDs are resolved directly in batches.
- For legacy numeric Payload relationship IDs only, W01 reads the immutable `identityId` mapping from Payload Users, then fetches every public profile field from W02. Payload username/displayName/avatar are never used as fallback.
- W02 profile responses expose only `id`, `username`, `displayName`, `bio` and `avatar`; private account/security fields are excluded.
- A versioned W01/W02 transport contract and W01/W02 integration tests were added. No database migration is required.

Acceptance:
- W02 public-profile unit tests and internal endpoint checks.
- W01 by-username/by-identity route tests and canonical/legacy author-enrichment tests.
- W01 typecheck/build and W02 identity CI.
- W02 outage must fail closed for direct profile lookup; author enrichment may preserve the original content response without leaking stale Payload profile data.
- No production deployment, data migration or deletion is included.
