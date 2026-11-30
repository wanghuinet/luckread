# LuckRead App + Workers — 33 Audit-Round Consolidation (Reconstructed)

- Date: 2026-11-29
- Scope requested: `app/` and `workers/`
- Purpose: consolidate prior audit-round conclusions into a GitHub record to reduce context loss and duplicated audit work.
- Evidence limitation: the conversation context provides recurring audit conclusions and selected source reviews, but not a complete, independently verifiable transcript/source inventory for every numbered round 1–33. This record therefore consolidates recoverable findings and explicitly does **not** fabricate 33 distinct round-by-round summaries. The round count is the user's requested consolidation scope, not a claim that all 33 transcripts have been recovered.
- Base repository SHA checked during this consolidation: acceptance matrix reported historical baseline `270a0522637dc31f047bfd7a3a2034d9e38e355c`; GitHub PR creation later returned current base SHA `f0c20d6c61a31038023b749c8c849626afb61bb5`. The audit must refresh main SHA before further conclusions.

## 1. Scope and constraints retained

- Audit and remediation scope: App and Workers; read contract documents as needed for requirements and traceability.
- Do not claim runtime/device validation from source review or static test source.
- Avoid repeating completed review unless current source SHA changed or new evidence invalidates the prior conclusion.
- During audit, document evidence and gaps; after audit consolidation, remediate according to ledger and contracts.
- Do not merge PRs without explicit user instruction.

## 2. Reconstructed themes from the audit history

These themes are derived from available context and selected source reviews, not a full export of all 33 chat sessions.

### App feed, cache, pagination and interactions
- Interaction stores reviewed: content bookmark, like, repost and user-follow state stores use snapshot/listener patterns, pruning/eviction limits, account guards and optimistic state/request reconciliation.
- Store caps noted in review: Like 1024, Bookmark 1024, Repost 400, Follow 1024. These are bounded, not the previously suspected unbounded-cache issue.
- Identity normalization across stores is not uniform; this is a consistency/maintainability issue, not a justification for merging domain stores.
- Feed cursor invalidation and recovery, scope change handling, stale page clearing, retry loops and account switching remain verification focus. The App has abort/request generation/dedupe/error retry mechanisms in reviewed source, but invalid-cursor recovery is not fully established.
- Acceptance matrix levels distinguish source, executed automation, build, device, and runtime/data evidence. No L3/L4 pass is claimed here.

### Following Feed and cross-worker serving
- Reviewed flow: W05 follow-owner candidates; W04 projection filtering; W03 published-content query/read store.
- W05 PostgreSQL query uses bounded candidate handling and block filtering; mute filtering, candidate truncation semantics and write concurrency remain verification targets.
- W04 candidate handling has a 500-author bound; this can affect recall for accounts following more authors and requires explicit product behavior and tests.
- W03 feed query uses published state, bounded keyset paging, stable ordering and cursor scope binding; cursor is bound to viewer and author scope.
- Cursor invalidation after scope changes is a safety behavior; App recovery must be tested.
- Internal service caller/header validation was reviewed, but deployed service-binding configuration remains a distinct verification requirement.

### Search
- W01 public search route was reviewed for parameter validation, public rate limiting, W04 service binding, credential stripping and no shared cached response.
- W04 routes search to W03; W03 internal caller validation and search handler were reviewed.
- Search read store performs parameterized substring matching against published title/slug using stable keyset paging. It is not evidence of full text, Chinese tokenization, semantic search, spelling correction or ranking capability.
- Search Block/Mute, deletion/unpublish/moderation propagation, deindexing, detail permission consistency and App stale-result cleanup remain incompletely proven end-to-end.
- Search integration test source is static/source-oriented evidence; test execution is not claimed.

### Trending
- Reviewed implementation: Cache API-based approximate aggregation; retention/TTL 24 hours; capped terms/count; normalization and validation.
- It counts successful nonempty first-page search requests, not unique users, clicks or engagement.
- Cache read-modify-write is non-atomic, potentially lossy and POP/cache-eviction dependent. Treat as approximate discovery, not durable analytics or business evidence.
- If durable global metrics become product requirements, redesign using a durable statistical store and abuse controls.

### Webhook and structural duplication
- W01 and W07 provider-webhook body-reader implementations were reviewed as substantially duplicated: size/content-length validation, streaming limit, empty body rejection, stream cancellation, exception handling and raw-byte retention.
- Any extraction must preserve signature raw bytes, limits, cancellation semantics and build compatibility across worker boundaries.
- Series and Collections implementations have similar CRUD/protocol validation patterns, but distinct domain state machines. Extract only proven shared helpers; avoid over-generalization.

### Profile channels / social privacy
- Profile Replies: Profile-level Block/Mute, W03 published context, owner blocking and cursor binding were reviewed; viewer mute/block against reply owner remained uncertain.
- Profile Likes: Block and muted-owner filters were reviewed in source/test evidence; W03 published context, profile/viewer cursor binding and fail-closed behavior noted.
- Do not classify the Replies filter gap as a confirmed vulnerability without end-to-end evidence.

### Settings / privacy / account lifecycle
- Prior context indicates Settings has theme, notifications, push, block/mute management, autoplay, cache controls and legal pages, but not every journey was runtime verified.
- Session-management code/entry was reported as hidden behind a safety/admission switch in earlier review; privacy/account lifecycle, export, deactivation/deletion and session revoke paths were not fully verified.
- Android/iOS builds, device testing, signed artifacts and store submission were not demonstrated in the prior audit context. Beta/release readiness must not be inferred.

### Migration and test environment consistency
- Previous context identified a media acceptance workflow using D1 despite the backend transition to Neon, causing test/evidence configuration mismatch. A historical PR reference was PR #2247, but its current state and code must be rechecked.
- A D1 cleanup/migration review was ongoing. Current-main verification is required before treating old migration findings as open/closed.

## 3. Consolidated findings and status linkage

Use the current audit ledger `docs/audit/APP-WORKERS-AUDIT-LEDGER-AND-REMEDIATION-CONTRACT-2026-11-29.md` as the stable-ID register. Consolidated categories below must be mapped to those IDs or newly created IDs; avoid creating duplicates.

| Category | Consolidated conclusion | Current treatment |
|---|---|---|
| App feed cursor recovery | invalid-cursor/scope reset behavior needs focused evidence | VERIFYING |
| Interaction stores | bounded stores and account guards observed; normalization differences remain | CONFIRMED design observations / further checks |
| Following-feed candidate cap | 500-author bound and recall semantics | VERIFYING |
| Search permission filtering | Block/Mute and lifecycle filtering not fully proven end-to-end | VERIFYING |
| Search capability | title/slug substring is narrower than advanced search capabilities | contract alignment |
| Trending | approximate, non-atomic cache counter semantics | CONFIRMED |
| W01/W07 webhook reader | substantive duplication | CONFIRMED |
| Series/Collections | similar structures but separate domain semantics | CONFIRMED boundary |
| Profile Replies filters | viewer relation filtering not fully verified | VERIFYING |
| Profile Likes filters | reviewed tests/source provide evidence, runtime remains unverified | source evidence only |
| Settings/privacy/account | partial implementation; important journeys remain unverified | VERIFYING |
| Build/device/release | no current evidence for full build/device/store readiness | NOT_VERIFIED |
| D1-to-Neon acceptance drift | historical test workflow inconsistency noted | VERIFYING current state |

## 4. Next consolidated audit phases

1. Refresh main SHA and ledger against current code.
2. Complete Search lifecycle / Block-Mute / delete / unpublish / moderation / deindex / cursor recovery.
3. Finish cross-worker feed, permissions, candidate cap and stale App cache checks.
4. Review remaining App/Workers file coverage with explicit denominator and exclusions.
5. Reconcile Settings/session/privacy, media upload/recovery, notifications, interactions and release acceptance evidence without duplicating verified prior checks.
6. Consolidate all findings, contracts and acceptance criteria before remediation.
7. Remediate in large cohesive stages, mapped to stable finding IDs, and run current-SHA verification.
8. Produce a final coverage report with confirmed fixed, verified, blocked, not-run and remaining risk statuses.

## 5. Historical completeness

This consolidation is a reconstructed index of the available audit history. It is **not** an authenticated transcript-by-transcript register for 33 distinct rounds. Recover the full round-specific evidence from prior chats or repository audit artifacts as available, append individual round entries and cross-reference IDs, without replacing this document or fabricating missing records.

## 6. Durable checkpoint

- Ledger document is the canonical active status register.
- This 33-round consolidation is the historical thematic index.
- Before each continuation, check current main SHA, open PRs and both documents.
- New evidence updates finding statuses and this consolidation only where materially necessary.
- Never equate source existence, PR creation/merge, or static test source with verification.


## Latest continuation record — Phases 7–8 (2026-11-29)

These phases extend the lifecycle/access-control audit without claiming that all 33 historical round transcripts have been independently recovered.

- W07 membership authorization for canonical detail is present in W03→W07 source path, fail-closed on service failure, with credentials not forwarded; source tests were inspected but not executed.
- W05 comment list requires a current W03 PUBLISHED parent context before reading W05 comment rows.
- W03 shared body-context resolution applies the strictest MEMBERS_ONLY policy across published records sharing the same body reference, with a 51-row bounded fail-closed check.
- W01 GET/HEAD media delivery validates W03 visibility before public R2 reads; denied member-only media cannot fall back to Payload owner delivery; member media is private/no-store and CDN no-store.
- W05 share resolution, favorite status, poll reads and related interaction paths use W03 canonical publication context. Repost write and poll write cross-Worker race windows remain documented.
- W03 post-thread SQL is intentionally public-PUBLISHED-only for non-owners and owner-scoped for drafts; members-only thread traversal is not proven as a product requirement.
- R2 physical purge, approved PRIV-004 retention durations, downstream content-outbox dispatch and full projection/cache convergence remain unresolved. No production execution or deployment evidence was produced.
- Finding statuses: AUD-LIFECYCLE-001 VERIFYING; AUD-LIFECYCLE-002 VERIFYING; AUD-MEDIA-001 P3 VERIFYING. No new confirmed functional defect in this phase.


## Latest continuation record — Phase 9 (2026-11-29)

- Rechecked current main SHA `285b82651ca0dc7c7fad6fced6723f71ca514371` and audit PR #2381; PR remained open and unmerged before this documentation update.
- W03 `deleteContent` transitions eligible owner content to DELETED with If-Match/idempotency and a trigger-generated transactional outbox event. The reviewed contents schema stores state/version/ETag/updated_at but not `deleted_at`, `deleted_by`, or `delete_reason`, although docs/306 §1.1 requires that tuple.
- W03 ordinary detail SQL permits `PUBLISHED OR owner_user_id`, so owners can still read their own DELETED records via ordinary detail GET. docs/306 requires soft-deleted content to be hidden from ordinary APIs and accessible only through recycle-bin/restore. No dedicated W03 recycle-bin read route was identified in the inspected route tree/search.
- DELETED → RESTORED → DRAFT is admitted by the state-transition logic, but the reviewed path did not establish the documented default 30-day restore window.
- Important correction to prior phases: a production engineering PRIV-004 policy instance does exist, but it is scoped only to `authRegister / ACCOUNT_REGISTRATION / LEGAL_AUDIT` consent records. Its 730-day value is explicitly not a jurisdiction-specific legal requirement and does not authorize content/media retention or purge. AUD-LIFECYCLE-002 is narrowed to those content/media-specific gaps.
- W01 media DELETE delegates to Payload's owner-scoped Media delete access and configured R2 storage adapter. The current media lifecycle E2E verifies API detail/list disappearance, but not direct R2 object absence or post-delete delivery failure. This is an evidence gap, not proof that the adapter fails to delete.
- New findings: `AUD-LIFECYCLE-003` P2 VERIFYING (ordinary detail exposes owner-owned DELETED content); `AUD-LIFECYCLE-004` P2 VERIFYING (missing deletion audit tuple); `AUD-MEDIA-002` P3 VERIFYING (physical R2 erasure not demonstrated by current E2E).
- `AUD-LIFECYCLE-001` remains VERIFYING for general W03 outbox dispatch and downstream convergence; `AUD-LIFECYCLE-002` remains VERIFYING for content/media retention, legal hold, restore window, shared references, comment anonymization, backup expiry and purge; `AUD-MEDIA-001` remains VERIFYING.
- Source review only: no tests run, no deployed Cloudflare/Neon/R2 resources queried, no production records accessed, no code changes and no PR merge.


## Latest continuation record — Phase 10 (2026-11-29)

- Reviewed W05 comment runtime/mutation/list SQL, favorite runtime/list adapter, repost store, social summary read adapter, W05 schema/README, docs/306, docs/73 and content state machine at main SHA `285b82651ca0dc7c7fad6fced6723f71ca514371`.
- Content state machine requires `comment.anonymize` as a DELETED side effect; docs/306 says published comments are anonymized to preserve discussion context.
- W05 author-initiated comment DELETE instead marks a published leaf comment `AUTHOR_DELETED`; its SQL changes state/updated_at but retains body and author_user_id. This author-requested tombstone is distinct from parent-content deletion anonymization and is not independently classified as a defect.
- W05 comment list filters to PUBLISHED and the route requires current W03 published parent context. This prevents ordinary public reads after parent unpublish/delete but does not anonymize identity-bearing records at rest.
- Repository source search located no W05 content-deletion anonymization handler or SQL path. New `AUD-LIFECYCLE-005` P2 VERIFYING records the missing source evidence; it is related to but distinct from W03 outbox dispatch finding AUD-LIFECYCLE-001.
- Favorite List is actor-scoped and bounded, but its read adapter returns target IDs without W03 state hydration. docs/73 requires deleted/unavailable item states for major lists; App hydration path remains to be traced, so no defect is asserted yet.
- Favorite writes/status and Repost create validate W03 publication; Repost source requires feed/read paths to revalidate visibility. No evidence supports deleting all likes/favorites/reposts on content soft-delete.
- No tests run, no production DB/deployed resources accessed, no source changes and no PR merge.


## Latest continuation record — Phase 11 (2026-11-29)

- Reviewed W03 outbox persistence contract, W03 schema/triggers/manifest/entry, W04 manifest and Queue consumer, W05 manifest/runtime, W06 manifest and moderation scheduled drain, W10 manifest/Workflow, W01 bookmark adapter, and App bookmark/profile-liked/replies screens at main SHA `285b82651ca0dc7c7fad6fced6723f71ca514371`.
- W03 transactionally creates content outbox events. Persistence contract defines the outbox as the authoritative async bridge and includes `published_at`, but current W03 manifest/entry has no Queue, Cron, Workflow or scheduled dispatcher. W03 scheduled-due/publish endpoints are not outbox delivery.
- W04 has only the AUTH-013 account-state Queue consumer; W05's Cron/Workflow handles notification push; W06's Queue handles AUTH-013 and its Cron drains moderation decision outbox toward W03; W10 currently exposes membership-renewal Workflow. None is a W03 general content-outbox consumer.
- Repository searches found no executable claim/lease/retry/DLQ/replay/acknowledgement path for `content_outbox_events` or update of its `published_at`. AUD-LIFECYCLE-001 remains P1 VERIFYING with a high-confidence repository-source gap candidate; external Cloudflare/Neon infrastructure must be checked before claiming deployed delivery is absent.
- Correction to Phase 10 provisional note: W05 Favorite List IDs are hydrated by W01 through W03 `/internal/content/bookmarked-items`, which calls `listPublishedContentsByIds`; therefore deleted/unpublished favorite targets are filtered before App receives bookmark items. App bookmarks also reconciles W05 favorite status. No stale-bookmark finding is raised.
- App profile liked-content and replies fetch canonical W03 detail and skip inaccessible/non-PUBLISHED parent content. No new App stale-content finding asserted.
- AUD-LIFECYCLE-005 remains P2 VERIFYING for the missing located content-deletion comment anonymization handler; W05 notification push Cron is not that handler.
- No tests run, no production DB or deployed resource inventory queried, no source code changed and no PR merged.

## Latest continuation record — Phase 12 (2026-11-29)

- Rechecked main at `1a61ce5b561dc2d52c53ef5ab21225bc41d3d522` and audit PR #2381. At phase start PR head was `3b0ed1943880450d983d4ddf4cf9b04d04193cd7`; PR was open/unmerged. Both documentation admission workflows were successful; this is not runtime verification.
- Canonical W03 list, search, following-feed, bookmark hydration and published social-context reads filter to PUBLISHED. W05 profile replies/likes batch-check parent content against W03; W05 comment reads and mutations require current published parent context. No additional stale App feed-content cache finding was raised.
- Reconfirmed AUD-LIFECYCLE-003 source condition: ordinary W03 detail SQL returns PUBLISHED content or any non-PUBLISHED content owned by the requesting principal. Status remains VERIFYING because docs/306 restricts soft-deleted content to recycle-bin/restore interfaces, while docs/73 explicitly permits Deleted/Recoverable views and a restore flow. This is not cross-account exposure.
- W01 anonymous content detail is cached for 30 seconds. W01 content DELETE and state-transition routes call detail/list/comments/visibility/relationship/thread invalidators; detail invalidation is a best-effort exact Cache API key delete. CC-1.1 documents Cache API locality scope for content-list generation, not a global content-detail purge. docs/306 §4 requires cache invalidation within 10 seconds.
- New AUD-LIFECYCLE-006 P2 VERIFYING records the 30s detail TTL versus the ≤10s deletion-cache requirement and missing multi-POP evidence. It is a contract-bound/stale-window risk, not a proven production incident.
- AUD-LIFECYCLE-001 remains P1 VERIFYING but was narrowed: the inspected primary list/search/following/profile/comment reads use canonical W03 PostgreSQL state or revalidate through W03. Missing general W03 outbox dispatch still affects declared asynchronous side effects (indexing, notifications, anonymization) unless an external consumer is proven.
- AUD-LIFECYCLE-005 remains VERIFYING; hiding comments when the parent is no longer published does not prove identity-bearing comment records are anonymized at rest.
- No tests were executed, no deployed Cache API/POP/Neon state was queried, no source code changed, and PR #2381 was not merged. Full 33-round transcript recovery remains limited to evidence available in prior context and repository artifacts; no round-specific history was fabricated.

## Latest continuation record — Phase 13 (2026-11-29)

- Main SHA reviewed: `1a61ce5b561dc2d52c53ef5ab21225bc41d3d522`; PR #2381 remained open/unmerged. No source code changed.
- Canonical state machine requires DELETED→RESTORED to satisfy `within_restore_window`; `docs/306` §5 specifies a default 30-day window. W01 Creator Center exposes a DELETED filter and Restore action through the generic state route. W03 `canTransitionContentState` accepts DELETED→RESTORED for an owned Creator item without checking deletion age; `transitionContentState` has no restore-window calculation. Current test asserts transition eligibility true and no 30-day boundary test was found. AUD-LIFECYCLE-007 P1 VERIFYING records the source-level gap candidate.
- W03 content schema lacks dedicated `deleted_at`, `deleted_by`, and `delete_reason`; delete mutation writes state/version/ETag/updated_at only, and the public delete path accepts no reason. This confirms AUD-LIFECYCLE-004 against docs/306 §1.1.
- W03 contents update trigger emits `content.deleted` for DELETED, but generic `content.state_changed` for other state changes, including RESTORED. The state-machine contract names `content.restored`, `content.unpublished`, `content.archived`, and `content.reverted_to_draft`. Payload includes fromState/toState, but no consumer compatibility is proven. AUD-LIFECYCLE-008 P2 VERIFYING records the mismatch.
- W05 social_comments schema retains `author_user_id NOT NULL` and `body NOT NULL`. The author-initiated AUTHOR_DELETED path is not content-deletion anonymization. Parent-content PUBLISHED checks hide comments from public reads but do not anonymize records at rest. AUD-LIFECYCLE-005 remains P2 VERIFYING; W03 general outbox dispatch remains unlocated (AUD-LIFECYCLE-001).
- Consolidated duplicate AUD-LIFECYCLE-001, AUD-LIFECYCLE-002 and AUD-LIFECYCLE-005 rows in the main ledger, keeping one current disposition per ID. No tests executed, no deployed Cloudflare/Neon state inspected, no production data inspected, no source code changed, and no PR merged.

## Latest continuation record — Phase 14 (2026-11-29)

- Main SHA reviewed: `1a61ce5b561dc2d52c53ef5ab21225bc41d3d522`. PR #2381 remained open/unmerged. No source code changed.
- W03 content delete transaction updates content state/version/ETag/updated_at only; no relationship-edge cascade. Public reference/quote reads require both endpoints PUBLISHED. Creator-owned series/collection member lists retain active membership rows and return the content state, including DELETED; this is owner management visibility, not a public exposure finding. Do not cascade edges until soft-delete/restore/permanent-purge semantics are explicitly decided.
- W05 social schema stores likes, favorites, comments, share links, reposts, profile pins, topics, mentions, notifications and push rows keyed by content/comment IDs without W03 foreign-key cascades. Primary App list surfaces previously traced revalidate W03; no blanket hard-delete finding was raised because docs/306 §3 erasure rules apply to USER DELETION, while §4 does not define all single-content social relation dispositions.
- W05 notification enqueue creates inbox + push outbox transactionally. Push claim/send uses target IDs without revalidating W03 content state. W05 wrangler currently sets `PUSH_DELIVERY_ENABLED=false`; no live push claim is made. Historical notification and pending-push behavior after content deletion needs explicit contract decision.
- W01 media DELETE delegates to Payload after idempotency/rate-limit checks; Media collection enforces owner access but has no reviewed W03 reference preflight/hook. W01 manifest has R2/W03 bindings but no `media_retention_delete` queue producer/binding. `media-operation-policy.v1.json` marks deleteMedia MISSING and requires reference/retention, delivery revocation, audit and async object deletion. docs/306 §4 requires referenced media retention and forbids cascading hard delete of referenced assets.
- Current media lifecycle E2E uses an unreferenced synthetic asset and checks API/library disappearance only; it does not test shared references or R2 object absence. New `AUD-MEDIA-003` P2 VERIFYING records the missing source-evidenced shared-reference/retention guard and queue path. `AUD-MEDIA-002` remains P3 VERIFYING for physical R2 deletion evidence only.
- No tests executed, no production data or Cloudflare/Neon/R2 resources inspected, no source changed, no PR merged. Social relationship retention remains a policy decision, not a blanket cascade recommendation.

## Latest continuation record — Phase 15: account deletion and cross-domain erasure (2026-11-29)

- Current main SHA reviewed: `1a61ce5b561dc2d52c53ef5ab21225bc41d3d522`; PR #2381 open/unmerged. Documentation-only audit continuation.
- AUTH-015 remains `BLOCKED_NOT_GREEN` / `implementationAuthorized=false`; dedicated request/cancel operations are MISSING; B01 worker/test/evidence refs are empty. W02 AUTH-015 PostgreSQL lifecycle functions are explicitly test-only and not imported by deployed W02. W02 scheduled handler publishes account-state journal events but does not run deletion progression. W10 execution tables are schema-only and not read/written at runtime; no account deletion Workflow/Queue handler was found.
- Partial event chain exists: W02 lifecycle persistence helper invalidates Better Auth sessions at DELETION_PENDING/DELETED; W04 consumes account-state events and writes deindex eligibility projection; W06 consumes them for audit. These are not W03 content anonymization, W05 social/comment/notification cleanup, W07 subscription cancellation, W09 push endpoint revocation, or final media/retention erasure.
- docs/306 user-deletion matrix requires published-content author anonymization unless full-content deletion is requested; draft/revision deletion; comment anonymization; delayed Like/Favorite/Follow cleanup; immediate Block/Mute and Notification removal; referenced media retention; subscription termination; finance/audit/report/legal retention; OrgMembership removal; IP transfer/dissolution. No complete AUTH-015 consumer chain was located for those effects.
- AUTH-015 migration 0005 adds only deletion_requested_at/deleted_at. Global docs/160 requires operation/dependency tracking, retention class/deadline, legal-hold reference, policy version, retry/replay and completion verification. The test-only helper has fixed time-window checks but no legal-hold or per-domain dependency/completion evaluation.
- New `AUD-ACCOUNT-001` P1 VERIFYING: no admitted production account deletion request/cancel/progression workflow. New `AUD-ACCOUNT-002` P1 VERIFYING: required cross-domain side-effect chain is incomplete/unlocated. New `AUD-ACCOUNT-003` P2 VERIFYING: retention/legal-hold/dependency/completion policy inputs are not established in AUTH-015 persistence.
- No tests or local rehearsal executed, no production account/user data queried, no deployed resources inspected, no source code changed and no PR merged.

## Latest continuation record — Phase 16: account-state transition atomicity correction (2026-11-29)

- Re-read production composition: W02 runtime's `accountStateTransitionStore` is `createPostgresAccountStateTransitionStore`, which calls `applyModeratorAccountStateTransitionPostgres`; despite its name, that adapter supports self-service transitions as well as moderator/admin transitions.
- Canonical `ACTIVE -> DELETION_REQUESTED` is `actor=user`, `permission=null`, no precondition. W01 `/users/{userId}/account-state` obtains the authenticated principal, requires If-Match and calls W02; W02 self-service authorization allows subject=target for this rule.
- The production generic transition SQL writes `account_state`, `account_state_version`, and `updated_at`, then AUTH-013 publication journal. It does not write `deletion_requested_at`/`deleted_at`. The separate timestamp-aware AUTH-015 module is explicitly test-only/not imported by deployed W02 and its progression helpers fail closed when the timestamp is absent.
- New `AUD-ACCOUNT-004` P1 VERIFYING: generic self-service transition can enter DELETION_REQUESTED without the timestamp required by the dedicated lifecycle path, creating a source-level stuck-lifecycle/incomplete atomicity risk. No production account occurrence is claimed.
- Correction: Phase 15 wording that the generic account-state route used a moderator/admin-only adapter was inaccurate. The production adapter supports self-service; the actual gap is that it does not atomically persist AUTH-015 lifecycle timestamps or implement dedicated reauthentication/idempotency/legal-hold policy.
- `AUD-ACCOUNT-001` remains P1 for missing dedicated request/cancel and scheduled progression; `AUD-ACCOUNT-002` P1 cross-domain cleanup; `AUD-ACCOUNT-003` P2 lifecycle/retention/legal-hold/dependency tracking.
- No tests or local rehearsal executed; no Neon production rows or deployed resources queried; no source code changed; no PR merged.

## 23. Phase 17 — subscription, push endpoint and credential deletion integration (2026-11-29)

### W07 subscription / recurring payment
- `docs/306` §3 requires subscriptions to terminate/stop renewal immediately while retaining financial records. W07's `readDueRenewalMembershipsPostgres` selects due membership rows by subscription status, current-period end and `cancel_at`; it does not join W02 user/account state. `readRenewalChargeSubscriptionPostgres` also scopes by subscriber ID but does not read W02 account state.
- W07 has a real subscription lifecycle state machine (subscriber cancel/pause/resume) and a durable payment-method revocation process: revocation blocks MIT, provider mandates are revoked and terminal state is finalized by signed mandate webhooks. Those are separate user-initiated operations; no AUTH-015 account-deletion integration or account-wide W07 task was located.
- W10's membership-renewal workflow calls only W07 `/internal/renewals/w10/scheduled-batch`; it has no W02 account-deletion consumer. `workers/W10-async/wrangler.jsonc` sets `MEMBERSHIP_RENEWAL_ENABLED=false` by default. Therefore no current charge after deletion is claimed. The missing integration must be closed before enabling the renewal workflow together with account deletion.
- `AUD-ACCOUNT-005` P1 VERIFYING records this cross-domain stop-renewal / mandate-revocation gap. Finance/order/refund/ledger facts must be retained as `docs/306` specifies; do not cascade-delete financial history.

### W09 push endpoint
- W09 README establishes W09 as owner of `NotificationPushEndpoint`; W05/T14 has only self-service endpoint PUT/DELETE and owner-scoped delivery read/invalid-token clearing delegation.
- W09 schema `notification_push_endpoints.owner_user_id` is an opaque identifier; schema comment explicitly prohibits user/identity FK. W05 `deletePushEndpoint` deletes only one owner-scoped `(owner_user_id, installation_id)` and explicitly states it does not revoke an auth session/device. No account-wide W09 deletion handler or AUTH-015 consumer was located.
- `AUD-ACCOUNT-006` P2 VERIFYING records the endpoint cleanup gap. No production endpoint rows were queried; no live orphaned push token is claimed.

### AUTH-003 identity and credentials
- `docs/306` §3 requires Identity/Credential hard deletion immediately. AUTH-003 D1 and Neon schema define `auth_identities.user_id` as unique but not a foreign key to Better Auth `user`; `auth_credentials.identity_id` cascades only when the parent `auth_identities` row is explicitly deleted.
- Exact source search found AUTH-003 identity/credential deletion only in schema-verification or username-change rehearsal cleanup, not in an account-deletion runtime. Neon migration states schema-only and no backfill; do not infer production Neon data.
- `AUD-ACCOUNT-007` P1 VERIFYING records that deleting the Better Auth user row alone does not establish credential erasure. W02 must own immediate identity/credential erasure while retaining only permitted audit/security facts.

### Cross-domain contract decisions
- Preserve W07 financial facts, payment/order/refund history, immutable W09/W06 audit events and legally retained evidence. Account deletion must revoke future access and recurring authorization without destroying financial/audit records.
- W09 push tokens must be disabled/removed independently because no FK cascade exists. W02 AUTH-003 credentials must be explicitly erased independently because the user relation is opaque.
- W07, W09 and W02 must each acknowledge their own completion state under an AUTH-015 workflow; W10 may coordinate only after explicit Worker/Task/Queue/Workflow contracts are admitted and must not write domain facts directly.

### Findings
- `AUD-ACCOUNT-005` P1 VERIFYING: W07 subscription/renewal/mandate termination is not integrated with account deletion. Renewal workflow currently defaults disabled; no production charge incident is claimed.
- `AUD-ACCOUNT-006` P2 VERIFYING: W09 push endpoint table has no user FK and no account-wide deletion handler.
- `AUD-ACCOUNT-007` P1 VERIFYING: AUTH-003 identity/credential deletion is not wired to account deletion; Better Auth user deletion alone cannot cascade to `auth_identities`.

### Verification boundary
- Reviewed main SHA `1a61ce5b561dc2d52c53ef5ab21225bc41d3d522`. Source-only inspection and exact repository searches; no tests executed, no W07/W09/W02 production databases or provider state queried, no account/endpoint/credential rows inspected, no source code changed and no PR merged.
- PR #2381 was open/unmerged at phase start. Audit-only documentation changes are recorded in this phase.

### Required closure evidence
1. W02 deletion admission must publish a durable, versioned AUTH-015 operation with per-domain tasks and completion receipts.
2. W07 must stop future renewals before any next charge can be submitted; provider mandate revocation must be idempotent and reconcile signed provider callbacks; financial facts remain retained.
3. W09 must revoke all push endpoint tokens for the account and reject re-registration while account deletion is pending/deleted.
4. W02 must erase AUTH-003 credentials/identity immediately, independent of Better Auth user-row deletion, with rollback/retry safety.
5. End-to-end tests must race deletion with W07 renewal scan/charge, W09 registration/delivery and W02 credential/session use; prove final completion only after all domain-owned acknowledgements.

## Phase 18 — Organization / Creator / IP ownership continuity (2026-11-29)

- Reviewed the deletion matrix, Organization/Enterprise/IP Principal contract, IP Asset Lifecycle/Rights Change contract, organization-members API contract, ORG/CREATOR real-evidence reconciliation, W08 ownership/runtime boundary and W01 candidate UI at main source baseline 1a61ce5b561dc2d52c53ef5ab21225bc41d3d522.
- Contract distinction: User is a login identity; Organization is a separate legal person; OrgMembership is scoped membership; IP Principal is operational control; RightsHolder/Licensor are legal rights roles; Creator and content Attribution are separate. Deleting one User must not erase an organization or silently reassign legal rights.
- docs/306 requires OrgMembership removal and IP transfer/dissolution. docs/304 requires at least one active organization owner and dual-confirmed IP principal transfer with cooling-off, no unsettled transactions and audit; it preserves published content Attribution and separates RightsHolder/Licensor. docs/219 requires material rights-change impact assessment/revalidation and immutable historical IP/Rights/Agreement/License/Settlement facts.
- Organization API contract is CONTRACT_COMPLETE_IMPLEMENTATION_PENDING. ORG-001..007 and CREATOR-001..007 are explicitly UNRESOLVED / BLOCKED_NOT_GREEN; ORG-007 lacks approved ownership/admin transfer, audit and recovery evidence. W08 README says its CASL evaluator is not yet production-integrated through an admitted public route/transport and is not the authority for ownership/lifecycle/workflow/business state.
- The filename CreatorContentOrganizationMembers.tsx is a false friend: its code edits published content membership in series/collections using contentId, not organization membership. It is not accepted as OrgMembership implementation evidence.
- New AUD-ACCOUNT-008 P1 VERIFYING records the missing admitted account-deletion Organization/Creator/IP continuity workflow. This is a source/contract admission gap, not evidence of an actual ownerless organization or lost IP/license. It is separate from the general AUTH-015 side-effect fan-out in AUD-ACCOUNT-002.
- Closure requires successor legal-authority validation and acceptance; atomic last-owner guard; multi-organization scope handling; explicit creator/IP/RightsHolder/Licensor/Attribution separation; dual-confirmed IP transfer and rights revalidation; governed dissolution; immutable commercial/financial/legal history; idempotent per-domain tasks and acknowledgements; and tests for sole owner, co-owned IP, active license/settlement, disputes, retries and partial failures.
- No tests executed; no production rows, licenses, settlements, deployed Worker transports or Cloudflare/Neon resources queried; no business source code changed; no PR merged.

## Phase 19 — Account deletion: content/media, creator revenue and rights continuity (2026-11-29)

- Reconciled main SHA 1a61ce5b561dc2d52c53ef5ab21225bc41d3d522 against PR #2381; main has advanced 2 commits beyond the PR merge base. The changed main files are membership contract docs and a W07 order HTTP test; no W01 media/W03 content/W07 production runtime change was identified in that delta. PR remains open/unmerged; its combined status endpoint returned no status entries; two documentation/contract workflow runs completed successfully, which is not runtime proof.
- docs/306 requires published-content author anonymization after cooling-off (unless full deletion is requested), draft/revision deletion, comment anonymization, retention of referenced media, deletion only of unreferenced media, and preservation of Wallet/Ledger/Audit facts. Historical account-deletion review found no admitted W02→W03 AUTH-015 content-anonymization consumer; already tracked by AUD-ACCOUNT-002 and AUD-LIFECYCLE-005/001.
- W01 DELETE `/api/v1/media/{mediaId}` requires an Idempotency-Key header and rate limit but delegates directly to Payload REST_DELETE. Payload Media enforces owner-only delete but has no beforeDelete/reference-protection hook. W03's PostgreSQL published-media reference reader only finds references on PUBLISHED content, not all retained scopes. `media-operation-policy.deleteMedia` remains MISSING and requires soft-delete/retention, delivery revocation, async object deletion, audit and `media_retention_delete` queue. This corroborates existing AUD-MEDIA-003 and AUD-MEDIA-002; no duplicate finding added and no actual R2 deletion is claimed.
- docs/09 assigns CreatorEarnings, RevenueShare, PayableReserve, SettlementBatch, Settlement, Payout, Wallet and LedgerEntry to financial authority and says ledger facts are immutable. B13-B15 PAY-009/010/011 remain UNRESOLVED with no evidence-bound MCN split/settlement, payout provider/ledger or settlement lifecycle. Therefore no production creator payout or loss is claimed; any eventual AUTH-015 completion must preserve financial facts and open obligations and obtain finance-owned acknowledgement.
- Phase 19 adds no new finding ID; it strengthens cross-links among AUD-ACCOUNT-002/005/008, AUD-LIFECYCLE-001/002/005 and AUD-MEDIA-002/003. No tests or production state were queried; no business code changed; no PR merged.
- Next: verify final account-deletion completion gates across all domain acknowledgements, retries/DLQ/replay, legal hold, restore/reactivation and unresolved media/finance/rights work.


## Phase 20 — Account deletion orchestration, partial failure and completion gates (2026-11-30)

- Rechecked PR #2381: remains OPEN, unmerged, mergeable; current audit branch head remains e19f56b064d3bb112660fe474441f05f90e12831. The two PR workflow runs at that head (Mapping 0 Structural Gate and Contract Admission CI) are now completed SUCCESS. Combined-status endpoint returned no status entries. These are documentation/contract CI results, not app runtime or production data proof.
- Reviewed W02 identity Worker runtime entry and AUTH-015 lifecycle helper evidence, W10 async boundary and its task ownership constraints, and the canonical AUTH-015 real-evidence reconciliation. The W02 generic account-state transition route is present, but this is not a dedicated deletion orchestration API. The reconciliation explicitly keeps request/cancel API, deletion execution, restoration, per-domain completion proof, and AUTH-015 worker mapping blocked/not admitted.
- No source evidence demonstrates a canonical durable AUTH-015 orchestration operation tracking every domain acknowledgement, per-step retry/DLQ/replay, operator recovery, cancellation/restore coordination, legal-hold precedence, or verified completion gate. W10 may only execute under an explicitly approved owner/task/workflow contract; it is not itself business authority. Do not infer W10 job execution from W10 presence or task infrastructure.
- This corroborates existing AUD-ACCOUNT-001/002/003/004/005/008 and AUD-LIFECYCLE-001/002/005; no duplicate finding IDs were created. The key completion invariant remains: account final DELETED state must not be declared while required domain-owned work/acknowledgements, retention/legal hold, financial obligations, shared-media references, or ownership/rights disposition remain unresolved; cancellation/reactivation must be bounded, authoritative, versioned and non-resurrecting.
- Closure evidence must include approved feature/API/task ownership and schema; durable operation/task ledger; per-domain acknowledgement states; retry/backoff/DLQ/replay/manual recovery; concurrency/idempotency; cooling-off cancellation; reactivation-window enforcement; legal-hold and settlement/rights gates; and current-SHA integration/security E2E plus production-safe evidence. No tests executed or production Neon/Worker/Queue state queried in this phase; no source code changed and no PR merged.
- Phase 20 result: no new finding ID; existing findings remain VERIFYING/blocked until execution evidence exists.


## Phase 21 — Cross-domain consistency, idempotency and Saga/event delivery (2026-11-30)

- Main baseline used for targeted source/contracts: 1a61ce5b561dc2d52c53ef5ab21225bc41d3d522. PR #2381 was checked before this phase and remains OPEN, unmerged and mergeable; this review did not modify source code or merge.
- Canonical contract docs/164 and docs/163 are both explicitly CROSS-CUTTING / CONTRACT-READY / IMPLEMENTATION PENDING. docs/164 defines Saga record/step, consistency levels, compensation, timeout/UNKNOWN handling, step idempotency, reconciliation, partial-success UX and recovery. docs/163 defines at-least-once event delivery, consumer dedupe, ordering scope, bounded retry, DLQ, replay, schema evolution, outbox/durable publication, poison-event handling, backpressure and traceability. These are requirements, not runtime proof.
- docs/04 and docs/03 require cross-domain mutation to specify event, idempotency, authorization, timeout, retry, audit and reconciliation. docs/02 describes authoritative mutation → outbox/event → consumer → idempotent transition → reconciliation/evidence, with no shared cross-domain transaction. Mapping does not by itself demonstrate every code path meets these rules.
- Selected source search yielded individual idempotency/outbox/queue implementations and evidence (including W05 messaging dispatcher, W06 moderation outbox/consumers, W07 order/payment lifecycle, AUTH-013 event delivery), but not a full exhaustive path-by-path audit of every cross-domain mutation. Therefore no blanket assertion of broken idempotency or event loss is made. This is an implementation-evidence coverage gap; selected paths must be individually mapped to transaction/outbox, consumer dedupe, version/CAS, failure/timeout, retry/DLQ/replay and reconciliation tests.
- The specific contracts and cross-domain evidence gaps are already represented in broader finding IDs and reconciliation gates; no new duplicate finding ID added in Phase 21. A later targeted remediation/audit matrix should track operation-by-operation evidence, especially high-risk money, entitlement, rights, identity, privacy/deletion and moderation transitions.
- Required verification matrix: duplicate command with same/different payload; duplicate/out-of-order events; consumer crash after authoritative mutation and before ACK; timeout with unknown provider outcome; compensation failure; concurrent version conflict; queue poison/DLQ/replay; event missing reconciliation; delete/tombstone preventing resurrection; side-effect suppression during replay; correlation across actor/saga/step/event/resource; partial-success UX.
- No test suite executed, no live Neon/Queue/provider state queried, no source code changed, no PR merged. Phase 21 is an evidence-based contract/source review, not runtime acceptance.


## Phase 22 — Identity, authorization and internal service-boundary review (2026-11-30)

- Main baseline rechecked from recent commit listing: `1a61ce5b561dc2d52c53ef5ab21225bc41d3d522`; PR #2381 remains open, unmerged and mergeable.
- Reviewed W02 principal resolution, session-list and session-revoke handlers, session-logout handler, W02 entrypoint routing, W01→W02 client adapter, and W01/W02 Wrangler service configuration.
- W02 principal resolver derives session through Better Auth, checks expiry and reconciles persisted account state and role-layer facts through W02-owned store, failing closed if layer resolution denies. Session list/revoke derive identity from the session and scope storage to that user; revocation protects the current session. Logout applies origin validation for cookie requests and fails closed if durable revocation fails.
- W01→W02 uses a private Service Binding; W02 configuration sets `workers_dev=false`, while W01 declares the binding. Several internal handlers explicitly check caller marker/version; others rely on private transport. Caller-marker headers alone are not cryptographic authentication and must not be relied on if public routing or unintended bindings expose these handlers. Source/config evidence suggests the intended boundary is private, but live deployed routing/binding access was not inspected.
- W02 entrypoint includes internal transition/principal/authorization routes; this review is not exhaustive across all Workers or all resource-level authorization routes. W01 entrypoint fetch failed path resolution, so W01 public-route coverage remains partial; searches yielded adapter/contracts only.
- No new finding ID added: broad permission-boundary requirements remain mapped to existing contract/reconciliation gates. Complete route-by-route authorization inventory remains an evidence coverage gap, not a confirmed exploit or blanket missing-auth claim.
- Required verification matrix: enumerate all internal routes and map exposure, caller/binding, principal, account state/layer/role, resource scope, caller-controlled identity/authority fields, CSRF/bearer policy, rate limits, fail-closed paths and negative tests; test forged headers on public routes/unintended bindings, cross-user/org/IP access, revoked/expired sessions, stale role grants, account-state transitions and auth-context switching. Inspect deployment routing without exposing secrets.
- No tests executed, no deployed routes/bindings or production data queried, no source code changed and no PR merged. Phase 22 is source/config review, not runtime security acceptance.


## Phase 23 — Authorization scope and resource isolation contract/source reconciliation (2026-11-30)

- Main baseline: `1a61ce5b561dc2d52c53ef5ab21225bc41d3d522`; PR #2381 remains open/unmerged. Reconciliation focused on self/own, organization/IP scope, delegation, entitlement, resource ownership and role/layer distinction.
- Canonical contracts require authorization to consider account state, identity, permission, scope, role, entitlement, organization/IP membership, delegation, resource ownership and state; client payload must not select/elevate layer or owner scope. Deny-by-default and authenticated-subject derivation are required. Layer is not equivalent to role.
- AUTH-010 reconciliation states permissions are present on the base user role but effective assignment and self/own scope runtime evidence remains required. Selected W03 internal caller boundary rejects requests lacking caller marker/version/correlation or carrying Authorization/Cookie for a delegated W05 caller; this is narrow boundary evidence, not exhaustive route authorization.
- W08 CASL source/CI references are not proof of full public route integration or resource/business-state ownership authorization. Contracts, reconciliation documents and source search do not replace runtime execution evidence.
- No new exploit established and no duplicate finding ID created. Scope isolation remains NOT GREEN where runtime route-to-resource ownership and org/IP/delegation checks lack evidence; no blanket bypass assertion.
- Required per-route evidence: actor principal, account state, permission, self/own/org/IP scope, resource owner, membership/grant status/version, delegation expiry, entitlement, resource state, field allowlist, cross-scope deny, revoked/stale authorization, and audit/correlation. Negative tests for guessed IDs, altered owner/scope, inactive membership, revoked grant, expired delegation, restricted accounts and cross-scope access.
- No tests executed, live data/routes queried, source code changed or PR merged. Phase 23 is contract/source reconciliation, not runtime acceptance.


## Phase 24 — Privacy, cache freshness and stale projection review (2026-11-30)

- Selected review baseline main: `1a61ce5b561dc2d52c53ef5ab21225bc41d3d522`; PR #2381 open/unmerged.
- Reviewed selected W04 search trend Cache API projection, W03 public content list/search PostgreSQL adapter, W04 AUTH-013 projection handler, W01 notification-preference authorization/audit route, and W05 Social entry/rate-key handling.
- Search-trend implementation bounds normalized aggregates and retention, rejects numeric-only/identifier-like/punctuation-heavy/long input, limits terms and suppresses low-count terms. Edge cache is explicitly approximate/non-authoritative. Non-atomic read-modify-write and POP-local/evictable behavior corroborate AUD-W04-001/002; no duplicate finding.
- W03 selected public-content list/search adapter filters PUBLISHED and parameterizes query/cursor/limit, but does not itself enforce block/mute or viewer-specific audience filtering. AUD-W03-001/002 remain VERIFYING because other layers may supply filtering; no exposure claim is made.
- AUTH-013 KV projection version guards and deindexes selected restricted states, but projection is not authoritative W02 privacy/authorization and is subject to freshness limits.
- W01 notification-preference route resolves principal, checks W08 permission with exact response validation, and requires durable W06 audit confirmation before delegated W05 mutation. This is selected route evidence, not complete privacy/settings route acceptance.
- W05 rate-key helper accepts supplied rate-key/principal headers in this reviewed location; resistance to spoofing depends on caller boundary and route composition. Insufficient evidence for exploit claim; Phase22 matrix prerequisite.
- No new finding ID. Required verification: sensitive cache headers/key scopes and no-store; viewer-aware cache key; deletion/restriction invalidation; block/mute/audience cross-layer tests; stale projection fail-safe under queue delay; forged rate-key/principal headers on public routes; POP behavior; query privacy and trend re-identification thresholds.
- No tests/live cache/POP/database/routes queried, no source code changed and no PR merged. Phase24 is selected source review, not runtime privacy/security acceptance.


## Phase 25 — Final cross-phase audit closure and remediation readiness (2026-11-30)

- PR #2381 rechecked: open, unmerged, mergeable; only the two audit governance documents are changed. Latest observed head: `4d69254336bb354a20d63e6702dea2b1b69510f5`. Mapping 0 Structural Gate completed SUCCESS; Contract Admission CI was in progress at check time. No merge performed.
- Closure cross-check across phases 19–24 and earlier ledger entries: preserve distinct existing finding IDs and prevent duplicate findings; confirmed source observations are not elevated to live/runtime exploit claims. Areas still blocked/VERIFYING include AUTH-015 lifecycle orchestration and domain fan-out, credentials/push cleanup, org/IP ownership transfer, media retention and physical deletion, event/outbox/compensation delivery, authorization/resource scope, block/mute/audience filtering, feed/search paging and bounded candidate behavior, cache freshness and projection staleness, mobile/device/store evidence, creator payout/settlement mapping.
- Scope integrity: audit covers selected `app/` and `workers/` source plus relevant contracts. Historical 33-round transcripts were not independently recovered in this context; consolidated history remains a recoverable thematic reconstruction, not invented round-by-round proof. Selected source reviews cannot be represented as exhaustive coverage.
- Evidence integrity: tests/build/device/deployed route/production data/Neon/cache/provider state have not been executed or queried in this audit workflow. CI green applies only to the named documentation/mapping gates at the tested head and is not runtime acceptance.
- Remediation readiness criteria: (1) reconcile current main and contracts; (2) establish authoritative route/operation inventory and owner; (3) order remediation by security/privacy/data integrity and dependencies; (4) implement with stable finding IDs; (5) tests for negative, concurrency, idempotency, failure/replay and scope; (6) CI and deployment evidence at exact SHA; (7) controlled runtime verification where authorized; (8) close findings only with evidence; (9) keep unverified/blocked items open; (10) user-controlled PR merge.
- Phase 25 conclusion: no new finding ID and no finding closed merely by audit-document completion. Audit discovery is consolidated into the two documents, but technical remediation and acceptance are separate work. This phase ends the planned 25-phase audit sequence; further work should be remediation execution or targeted evidence gathering, not repetitive audit phases.
- No tests executed, production state queried, source code changed or PR merged.
