# LuckRead App + Workers Audit Ledger and Remediation Contract

- Date: 2026-11-29
- Scope: `app/` and `workers/` only, unless a finding explicitly requires a contract/configuration reference outside scope.
- Mode: audit first; read-only during discovery; remediation only after audit findings and acceptance criteria are documented and reviewed.
- Evidence rule: source presence is not runtime verification. Never claim tests/build/device/runtime passed without current-SHA evidence.
- Ledger status: `OPEN`, `VERIFYING`, `CONFIRMED`, `FIXED`, `VERIFIED`, `BLOCKED`, `NOT_A_BUG`, `SUPERSEDED`.

## 1. Workflow contract

1. Audit in substantial phases, not fragmented micro-tasks.
2. During audit, continuously record each finding here with a stable ID, severity, affected paths, evidence, impact, reproduction/verification requirements, remediation recommendation, dependencies, and status.
3. Before every new phase, review this ledger and prior phase checkpoint; correlate new evidence with existing IDs and avoid duplicate findings.
4. Findings may be revised, but preserve history and state why. A fix, PR, merge, or test-source existence alone is not verification.
5. Once audit scope is completed, derive remediation work from this ledger and referenced contracts. Correct deficiencies and add missing coverage. Avoid unrelated refactors.
6. Remediation must map commits/PRs and tests to finding IDs. Retest at the current target SHA. Keep blocked and not-run items explicit.
7. Do not merge PRs unless the user explicitly instructs it. Do not change repository code during the discovery-only phase.
8. If evidence conflicts, reconcile it against the current main SHA and current source before conclusions.
9. Scope boundaries: focus `app/` and `workers/`; contract files may be read and this ledger is documentation governance, not permission to modify unrelated code.

## 2. Severity guide

- `P0`: severe exploitable security, data loss, or critical production outage.
- `P1`: high-impact authorization/privacy/integrity or major core journey failure.
- `P2`: significant correctness, reliability, performance, or coverage gap.
- `P3`: minor/limited issue or maintainability improvement.

Severity is provisional until evidence and impact are confirmed.

## 3. Findings register

| ID | Severity | Status | Finding | Evidence / paths | Required closure evidence |
|---|---|---|---|---|---|
| AUD-APP-001 | P2 provisional | VERIFYING | Cursor-invalid recovery behavior for feed/search paging, clearing stale pages, preventing infinite retry and mixed scope remains unverified. | `app/lib` and feed UI source review; ACC-FEED-003 in acceptance matrix | Current-SHA automated tests plus targeted recovery behavior; device evidence where applicable |
| AUD-W04-001 | P2 provisional | CONFIRMED | Trending uses Cache API read-modify-write; concurrent increments may be lost and POP-local/cache eviction may cause approximate divergence. | `workers/W04-feed-search/src/search-trends.ts` | Document approximation semantics; if product requires global durable counts, design/verify durable aggregation |
| AUD-W03-001 | P1/P2 provisional | VERIFYING | Search Block filtering at content search candidate/read layer not fully established; absence at one layer is not proof of exposure. | `workers/W03-content/src/public-content-list-read-store-postgres.ts`, W03/W04/W01 search paths | Cross-layer test for block relationships, no unauthorized result/details; verify alternate filtering layers |
| AUD-W03-002 | P1/P2 provisional | VERIFYING | Search Mute filtering at content search candidate/read layer not fully established. | Same search path and W05 relation filtering dependencies | Current-SHA integration evidence for muted-owner exclusion and consistent details |
| AUD-ARCH-001 | P2 provisional | CONFIRMED | Search implementation is title/slug substring search, not demonstrated full-text/tokenized/semantic/correction/ranking capability; product capability gap unless contract requires more. | `workers/W03-content/src/public-content-list-read-store-postgres.ts`; `strpos(lower(title/slug), lower(query))` | Product/contract alignment and tests for any required search capabilities |
| AUD-W04-002 | P2 provisional | VERIFYING | Trending counts successful first-page nonempty search requests, not unique users or engagement/quality signals; current aggregation is approximate. | `workers/W04-feed-search/src/search-trends.ts` | Verify product definition, privacy, manipulation limits, expected semantics |
| AUD-FEED-001 | P2 provisional | VERIFYING | Following feed author candidate list is bounded to 500; users following more authors may have coverage/recall limitations. | W05 candidate retrieval and W04 projection flow | Explicit policy, truncation semantics, tests and user-facing behavior for >500 |
| AUD-FEED-002 | P2 provisional | VERIFYING | Following feed cursor is scope-bound; scope change invalidates cursor, but app recovery behavior has not been fully evidenced. | W03 cursor scope hash; app feed paging | Current-SHA tests for invalid cursor/scope reset and safe refresh |
| AUD-W01-001 | P3 provisional | CONFIRMED | Provider webhook body reader implementation duplicated across W01 and W07. | `workers/W01-payload/src/subscription/provider-webhook-body.ts`; `workers/W07-subscription-commerce/src/provider-webhook-body.ts` | Shared implementation proposal plus tests for raw signature bytes, 1MB limit, stream cancellation, cross-worker build compatibility |
| AUD-W03-003 | P3 provisional | CONFIRMED | Series and Collections CRUD/member protocols have substantial structural similarity, but domain state machines should remain distinct. | `content-series*`, `content-collection*` runtime paths | Extract only proven shared pure/protocol helpers; preserve distinct domain logic and tests |
| AUD-ACCOUNT-001 | P1 provisional | VERIFYING | AUTH-015 is not an admitted end-to-end production workflow. Dedicated `requestAccountDeletion` / `cancelAccountDeletion` remain `MISSING`; the complete 15-day progression and 30-day reactivation functions live in `auth015-account-lifecycle-postgres.ts`, explicitly documented as test-only and not imported by deployed W02. W02 cron publishes account-state journals but does not run deletion progression; W10 has no admitted account-deletion task runtime. A generic self-service `ACTIVE -> DELETION_REQUESTED` transition exists, but it is not a substitute for the missing dedicated request/cancel and lifecycle execution contract; its timestamp gap is separately tracked as AUD-ACCOUNT-004. | `workers/W02-identity/src/neon/auth015-account-lifecycle-postgres.ts`; `workers/W02-identity/src/index.ts`; `workers/W02-identity/wrangler.jsonc`; `workers/W01-payload/src/app/users/[userId]/account-state/route.ts`; `workers/W02-identity/src/neon/account-state-transition-postgres.ts`; `contracts/api/user-account-operation-policy.v1.json`; `contracts/alignment/mapping-batches/AUTH-015-real-evidence-reconciliation.v1.md`; `workers/W10-async/README.md`; `workers/W10-async/src/index.ts` | Admit AUTH-015 feature/API/DTO/entity/field/Worker/Queue/Workflow contracts; implement self-service reauth/idempotency/legal-hold eligibility/request/cancel, scheduled 15-day progression and 30-day reactivation, W02-authoritative state transitions, W10 execution metadata, domain-owned side-effect tasks; run controlled Neon/W01/W10 end-to-end tests with commit-tied evidence. |
| AUD-ACCOUNT-002 | P1 provisional | VERIFYING | The account-state event chain has partial side effects only: W02 invalidates Better Auth sessions in `DELETION_PENDING`/`DELETED`; W04 consumes the event and marks its derived account projection PURGED/deindexed; W06 consumes it for audit. The canonical AUTH-015 reconciliation additionally requires content/comment hiding, subscription renewal stoppage, notification stoppage, and complete retention/deletion behavior. No account-deletion consumer/handler was located for W03 content anonymization/ownership disposition, W05 social relations/comments/notifications, W07 subscription cancellation/renewal stop, or W09 push endpoint cleanup. This is a missing cross-domain execution proof, not a claim that current online data has been physically erased or exposed. | `workers/W02-identity/src/neon/auth015-account-lifecycle-postgres.ts` `INVALIDATE_SESSION_STATES`/`applyTransition`; `workers/W02-identity/src/index.ts` scheduled publisher; `workers/W04-feed-search/src/auth-013-projection.ts`; `workers/W04-feed-search/src/index.ts` queue consumer; `workers/W06-governance/src/auth-013-queue-consumer.ts`; `contracts/alignment/mapping-batches/AUTH-015-real-evidence-reconciliation.v1.md` §11; `docs/306-DELETION-SEMANTICS-AND-ERASURE-MATRIX-CONTRACT-v1.0.md` §3 | Define per-domain task/event ownership and idempotent handlers; prove published-content author anonymization vs requested full deletion, draft/revision purge, comment pseudonymization, relationship cleanup, notification/push cancellation, subscription renewal termination, push endpoint revocation, IP/org transfer, legal/financial/audit retention and restoration behavior. Verify each consumer and reconciliation state at current SHA. |
| AUD-ACCOUNT-003 | P2 provisional | VERIFYING | The reviewed AUTH-015 PostgreSQL lifecycle migration adds only `deletion_requested_at` and `deleted_at`; it does not establish the lifecycle operation record, retention class/deadline, legal-hold reference, policy version, or per-domain dependency/verification state required by the global lifecycle contract. The test-only lifecycle adapter checks time windows but no legal-hold, prohibited active settlement/transaction, dependency plan, or per-domain completion gate. AUTH-015 reconciliation explicitly lists legal-hold/retention linkage and operation state as unestablished. | `workers/W02-identity/src/neon-postgres-migrations/0005_auth_015_lifecycle_windows.sql`; `workers/W02-identity/src/neon/auth015-account-lifecycle-postgres.ts`; `docs/160-DATA-LIFECYCLE-RETENTION-ERASURE-CONTRACT-v1.0.md` §§5,7,12,16,19–21; `contracts/alignment/mapping-batches/AUTH-015-real-evidence-reconciliation.v1.md` §§7,9,13 | Admit canonical lifecycle operation/retention/legal-hold fields and policy version; verify eligibility before queueing, durable dependency plan, progress ledger, retry/DLQ/replay safety, completion verification, immutable audit and hold-release resumption. |
| AUD-ACCOUNT-004 | P1 provisional | VERIFYING | The production W01 `POST /users/{userId}/account-state` route can express self-service `ACTIVE -> DELETION_REQUESTED`: the canonical state-machine rule has `actor=user`, `permission=null`, and no precondition; W02 `authorizeSelfServiceAction` permits the authenticated subject when it equals the target. However, the production Neon transition SQL updates only `account_state`, `account_state_version`, and `updated_at`; it does not set `deletion_requested_at`. The separate AUTH-015 helper that writes lifecycle timestamps is test-only and not composed into W02 runtime. Therefore this generic route can place an account in `DELETION_REQUESTED` without the timestamp required by the 15-day lifecycle functions, which then fail closed when the timestamp is missing. This is a source-backed stuck-lifecycle/incomplete-atomicity risk, not proof that a production account has entered this state. The generic route also does not implement the dedicated operation policy's reauthentication/idempotency/legal-hold requirements. | `workers/W01-payload/src/app/users/[userId]/account-state/route.ts`; `workers/W02-identity/src/index.ts` `/internal/account/transition`; `workers/W02-identity/src/neon/account-state-transition-store-postgres.ts`; `workers/W02-identity/src/neon/account-state-transition-postgres.ts` `authorizeSelfServiceAction` and state UPDATE; `workers/W02-identity/src/neon/auth015-account-lifecycle-postgres.ts` test-only module comment and timestamp UPDATE; `contracts/state-machines/account.json`; `contracts/api/user-account-operation-policy.v1.json`; `contracts/alignment/mapping-batches/AUTH-015-real-evidence-reconciliation.v1.md` | Prevent generic state-transition route from executing AUTH-015 self-service lifecycle transitions unless it delegates to one atomic W02 lifecycle command that persists trusted timestamps and journal; alternatively reject these transitions on generic route. Admit dedicated reauth/idempotency/eligibility/legal-hold checks; test request, cancel, exact 15-day boundary, missing timestamp, retry and concurrency against current Neon runtime. |
| AUD-ACCOUNT-007 | P1 provisional | VERIFYING | The deletion matrix requires `Identity/Credential` hard deletion immediately. W02 AUTH-003 stores `auth_identities.user_id` as a unique opaque value without a FK to Better Auth `user`; `auth_credentials` cascades only when its parent `auth_identities` row is explicitly deleted. No production account-deletion handler deleting the AUTH-003 identity/credential rows was located; search results for `DELETE FROM auth_identities/auth_credentials` were schema verification or username-change rehearsal cleanup only. Thus deleting a Better Auth user row alone does not establish immediate credential erasure. The Neon migration is schema-only/no backfill, so no production Neon rows are claimed. | `workers/W02-identity/migrations/0004_auth_003_credentials.sql`; `workers/W02-identity/src/neon-postgres-migrations/0003_auth_003_credentials.sql`; `contracts/entity/AUTH-003-identity-field-contract.v1.json`; `contracts/api/AUTH-003-credential-management-contract.v1.json`; `docs/306-DELETION-SEMANTICS-AND-ERASURE-MATRIX-CONTRACT-v1.0.md` §3; `workers/W02-identity/scripts/neon/verify-auth003-credentials-postgres-schema.mjs`; `workers/W02-identity/scripts/neon/w02-username-change-postgres-runtime-rehearsal.ts` | Add W02-owned credential erasure in the account deletion transaction/workflow: revoke identity identifiers and hard-delete credential rows/identity row immediately, retain only explicitly permitted security/audit evidence, and prevent credential re-registration or login during pending/deleted states. Test both active D1 and admitted Neon paths, including rollback and replay. |
| AUD-ACCOUNT-006 | P2 provisional | VERIFYING | W09 owns `NotificationPushEndpoint`; its schema stores `owner_user_id` as an opaque identifier and explicitly prohibits user/identity foreign keys. W05's delegated endpoint DELETE is scoped to one `(owner_user_id, installation_id)` and explicitly does not revoke an auth session/device. No account-wide endpoint purge/revocation handler or AUTH-015 consumer was located. Therefore deleting the W02 user row cannot rely on FK cascade to remove registered push tokens; no live orphaned endpoint was queried. | `workers/W09-platform/README.md`; `workers/W09-platform/src/neon-postgres-migrations/0001_w09_d1_03_platform_schema.sql`; `workers/W05-social/src/push-endpoint-runtime.ts`; `workers/W01-payload/src/app/api/v1/push/endpoints/[installationId]/route.ts`; `contracts/entity/NOTIFICATION-PUSH-ENDPOINT-CONTRACT.v1.json`; `docs/306-DELETION-SEMANTICS-AND-ERASURE-MATRIX-CONTRACT-v1.0.md` §3 | Add W09-owned idempotent account-deletion operation that disables/removes every endpoint for the subject, nulls push tokens immediately, emits an auditable result, and prevents concurrent re-registration once account is DELETION_PENDING/DELETED. Verify no token remains deliverable after deletion acceptance; keep W05 limited to its documented T14 delegation. |
| AUD-ACCOUNT-008 | P1 provisional | VERIFYING | Account deletion has no admitted organization/creator/IP ownership-continuity workflow. The canonical deletion matrix requires OrgMembership removal and IP transfer or dissolution; the Organization/IP Principal contract requires at least one organization owner, dual-confirmed IP-principal transfer with a cooling-off period and no unsettled transactions, and preservation of content attribution and rights-holder facts. However, the ORG-001..007 / CREATOR-001..007 real-evidence reconciliation marks every feature UNRESOLVED and BLOCKED_NOT_GREEN, specifically ORG-007 ownership/administrator transfer lifecycle and audit/recovery controls; it states no runtime/Worker implementation is authorized by that record. W08 README confirms its CASL evaluator is not yet production-integrated through an admitted public route/transport, and the reviewed W08 boundary says policy evaluation does not own resource ownership, workflow, lifecycle or business-state truth. Exact source searches did not locate an admitted account-deletion consumer that transfers or dissolves Organization/IP/Creator ownership. A W01 component named CreatorContentOrganizationMembers.tsx is a content-series/collection membership editor (its API payload uses contentId), not proof of OrgMembership implementation. This establishes a contract/runtime admission gap, not evidence that a real organization/IP has already become ownerless or that rights/assets were lost. | docs/306-DELETION-SEMANTICS-AND-ERASURE-MATRIX-CONTRACT-v1.0.md §3; docs/304-ORGANIZATION-ENTERPRISE-AND-IP-PRINCIPAL-CONTRACT-v1.0.md §§1–4; docs/219-IP-ASSET-LIFECYCLE-AND-RIGHTS-CHANGE-CONTRACT-v1.0.md §§3–5,8–10,19–20; contracts/alignment/mapping-batches/ORG-001-007-CREATOR-001-007-real-evidence-reconciliation.v1.md; contracts/api/organization-members.v1.json; workers/W08-creator/README.md; workers/W08-creator/wrangler.jsonc; workers/W01-payload/src/app/(payload)/v1beta/CreatorContentOrganizationMembers.tsx; docs/change-control/CC-MAPPING-0-AUTH-015-W08-W10-DELETION-EXECUTION-OWNERSHIP-RECONCILIATION-2026-11-06.md | Before account deletion can be declared complete: (1) freeze new org/IP mutations at deletion admission and identify every owned/controlled Organization, Creator, IP, RightsHolder, license, content/media and unsettled commercial artifact; (2) require verified legal-entity/rights authority, successor acceptance and required platform review for owner/principal transfer; (3) reject removal/deletion of the last active organization owner unless atomic successor transfer or governed dissolution completes; (4) preserve IP RightsHolder/Licensor and executed license/agreement/settlement evidence independently from the deleting User; (5) separate personal attribution/anonymization from legal ownership and creator/IP principal; (6) persist versioned idempotent transfer/dissolution decisions, actor, approvals, effective time, evidence, audit and rollback/recovery; (7) W08/W02/W10 and owning IP/rights/commercial domains each acknowledge their own completion; (8) run negative/positive tests for sole-owner deletion, multiple organizations, pending invitations, creator delegates, co-owned/authorized IP, disputed/expired rights, active license/order/settlement and retries. |
| AUD-ACCOUNT-005 | P1 provisional | VERIFYING | The account-deletion contract requires subscriptions to terminate immediately/stop renewal while retaining financial records. W07 owns subscription/payment state, but its renewal candidate SQL reads `membership_subscriptions` by subscription status and due date without joining W02 `user.account_state`; its W10 renewal workflow invokes W07 only and has no AUTH-015 account-deletion event consumer. W07 has explicit subscriber-initiated cancel/pause/resume and saved-payment-method/mandate revocation state machines, but no account-deletion command coordinating subscription cancellation, renewal suppression and mandate revocation. W10 membership renewal is configured `MEMBERSHIP_RENEWAL_ENABLED=false` by default, so this is not evidence of live charges after deletion; it is a missing contract/runtime integration that must be closed before enabling both workflows. | `workers/W07-subscription-commerce/src/renewal-membership-postgres.ts` `readDueRenewalMembershipsPostgres`; `workers/W07-subscription-commerce/src/renewal-runtime.ts`; `workers/W07-subscription-commerce/src/subscription-lifecycle-runtime.ts`; `workers/W07-subscription-commerce/src/payment-method-runtime.ts`; `workers/W07-subscription-commerce/src/neon-postgres-migrations-d1-04/0006_w07_d1_04_payment_method_revocation.sql`; `workers/W10-async/src/membership-renewal-workflow-runtime.ts`; `workers/W10-async/wrangler.jsonc`; `workers/W07-subscription-commerce/README.md`; `docs/306-DELETION-SEMANTICS-AND-ERASURE-MATRIX-CONTRACT-v1.0.md` §3 | Define W02→W07 deletion task/event contract. W07 must atomically fence future renewal cycles as soon as deletion is admitted, preserve existing orders/payments/refunds/ledger facts, and coordinate provider mandate revocation with signed-webhook reconciliation. Test deletion racing renewal scan/charge submission, retry, cancellation and provider timeout before enabling the W10 renewal workflow. |

## 4. Cross-phase checklist

- [ ] Search Block/Mute filtering and permission consistency end-to-end
- [ ] Deleted/unpublished/moderated content propagation and search index/read-store/cache lifecycle
- [ ] Search vs detail permission consistency
- [ ] App stale search-result/cache cleanup after permission or lifecycle changes
- [ ] Search cursor invalidation and recovery
- [ ] Trending consistency, approximation, abuse/manipulation protections, product semantics
- [ ] Feed author-candidate truncation and pagination/scope recovery
- [ ] Review old audit findings and reconcile duplicates/status
- [ ] Complete file coverage inventory for app/ and workers/; report exclusions and denominator clearly
- [ ] Derive remediation and verification plan from findings; no unrelated changes

## 5. Phase checkpoint

### Phase in progress: Search lifecycle / filtering / cursor / trending

Known evidence baseline is summarized in this ledger; individual conclusions must be rechecked against the current main SHA before remediation. W01 search route uses public rate limiting and W04 service binding; W04 search routes to W03; W03 read store uses parameterized substring matching over published title/slug and stable keyset paging. W03 response projection excludes body and media references in the reviewed integration evidence. The existing integration test source is static/source-oriented; test execution is not claimed.

### Checkpoint requirements for each phase

- Target commit SHA and exact coverage
- Findings added, correlated, downgraded/upgraded, closed, or superseded
- Source evidence (paths and relevant symbols)
- Test source versus actual test execution distinction
- Remaining blocked/unverified items
- Next large phase

## 6. Remediation/verification policy

After the audit phase is sufficiently complete, implement ledger-linked fixes and contract amendments. Each remediation must:
- reference finding IDs;
- add/update automated tests for the regression and boundary conditions;
- preserve API contracts and W01-only client access where applicable;
- include current-SHA test/build evidence, clearly separating `NOT_RUN` and `BLOCKED`;
- avoid claiming runtime/device verification without evidence;
- be reviewed in PR; merge only with explicit user instruction.

This ledger is an evolving audit record and does not claim the full audit is complete.


## 7. Phase 2 — Content lifecycle / delete / deindex reconciliation (2026-11-29)

- Audited current `main` snapshot at `f0c20d6c61a31038023b749c8c849626afb61bb5` using current source retrieval. PR #2381 branch is documentation-only and remains unmerged.
- Examined `workers/W03-content/src/content-runtime.ts`, `workers/W03-content/src/index.ts`, `workers/W03-content/src/public-content-list-read-store-postgres.ts`, `workers/W04-feed-search/src/index.ts`, `contracts/state-machines/content.json`, and `contracts/api/content-operation-policy.v1.json`.
- Runtime evidence confirmed in source: public list/search adapter restricts reads to `state = 'PUBLISHED'`; mutation runtime contains explicit transition eligibility checks, If-Match/idempotency guards and delete path for owned content; current lifecycle contract describes feed/search/cache removal side-effects for UNPUBLISHED/DELETED/ARCHIVED.
- **No end-to-end proof yet** that successful state/delete mutation atomically persists or reliably delivers projection/deindex/cache invalidation across W03/W04/W05 and public detail/search/feed surfaces. Search index/queue/outbox consumer evidence and live integration execution remain unverified. This is a proof gap, not an asserted leak or confirmed vulnerability.

| ID | Severity | Status | Finding | Evidence / paths | Closure evidence |
|---|---|---|---|---|---|
| AUD-LIFECYCLE-001 | P1 provisional | VERIFYING | W03 transactionally creates lifecycle outbox events, but no general dispatcher/queue publisher/consumer was located in the current repository tree. This remains an async-side-effect delivery gap candidate (indexing, notifications, anonymization); primary list/search/following/profile/comment reads inspected in Phase 12 use canonical W03 state or revalidate through W03, so they must not be described as universally stale. External deployed consumers remain unverified. | `workers/W03-content/src/content-mutation-store-postgres.ts`; `workers/W03-content/src/neon-postgres-migrations/0001_w03_d1_02_content_schema.sql`; `workers/W03-content/wrangler.jsonc`; `workers/W04-feed-search/wrangler.jsonc`; `workers/W04-feed-search/src/index.ts`; `contracts/state-machines/content.json` | Prove or implement the authoritative outbox dispatcher and consumer routing, lease/claim, idempotency, version ordering, retry/DLQ/replay/acknowledgement and `published_at` update; run end-to-end lifecycle side-effect tests and inspect deployed resources. |
| AUD-LIFECYCLE-002 | P2 provisional | VERIFYING | Content/media retention, legal-hold handling, media-reference disposition, backup expiry and physical purge remain unverified. Phase 13 confirms the declared 30-day content restore window is not enforced by the reviewed W03 state-transition path; this specific implementation gap is tracked separately as AUD-LIFECYCLE-007. | `docs/160-DATA-LIFECYCLE-RETENTION-ERASURE-CONTRACT-v1.0.md`; `docs/306-DELETION-SEMANTICS-AND-ERASURE-MATRIX-CONTRACT-v1.0.md`; W03 delete/transition stores; W01 media paths | Admit policy instances for applicable content/media classes and scopes; verify legal hold, restore boundary, shared-reference disposition, R2 deletion, derived-data cleanup and backup expiry with auditable evidence. |
| AUD-LIFECYCLE-003 | P2 provisional | VERIFYING | Ordinary W03 content detail GET permits the owner to read `DELETED` content (including title/body/media references) instead of restricting soft-deleted records to a dedicated recycle-bin/restore surface as required by the canonical deletion contract. This is an owner-scope contract/visibility mismatch, not cross-account disclosure. | `workers/W03-content/src/content-detail-read-store-postgres.ts`; `workers/W03-content/src/index.ts`; `workers/W03-content/src/content-runtime.ts`; `docs/306-DELETION-SEMANTICS-AND-ERASURE-MATRIX-CONTRACT-v1.0.md` §1.1, §5 | Add/verify an explicit owner recycle-bin route and ensure ordinary detail GET rejects DELETED for every caller; test owner/non-owner/anonymous and restore boundary at current SHA. |
| AUD-LIFECYCLE-004 | P2 provisional | VERIFYING | W03 content soft-delete persistence records state/version/ETag/updated_at but the reviewed content schema has no `deleted_at`, `deleted_by`, or `delete_reason`; the delete API accepts no reason. This conflicts with the canonical deletion contract's required audit metadata. | `workers/W03-content/src/content-runtime.ts` `deleteContent`; `workers/W03-content/src/content-mutation-store-postgres.ts`; `workers/W03-content/src/neon-postgres-migrations/0001_w03_d1_02_content_schema.sql`; `docs/306-DELETION-SEMANTICS-AND-ERASURE-MATRIX-CONTRACT-v1.0.md` §1.1 | Reconcile approved schema/API contract; persist actor/time/reason atomically with state and outbox; verify immutable audit history, idempotency and restore behavior. |
| AUD-MEDIA-002 | P3 provisional | VERIFYING | W01 media lifecycle E2E proves owner-library/detail API disappearance after delete, but does not fetch the prior delivery URL after deletion or inspect R2 object-key absence. This remains an evidence gap only; Payload's configured R2 adapter may perform physical deletion, and no adapter failure is asserted. Shared-reference safety is tracked separately as AUD-MEDIA-003. | `workers/W01-payload/src/app/api/v1/media/[mediaId]/route.ts`; `workers/W01-payload/src/collections/Media.ts`; `workers/W01-payload/src/payload.config.ts`; `scripts/media-runtime-lifecycle-e2e.mjs` | Execute a controlled upload/delete test and verify post-delete delivery denial plus object-key absence directly against R2; include legal hold, retry and idempotency. |
| AUD-MEDIA-003 | P2 provisional | VERIFYING | The media DELETE route delegates directly to Payload's DELETE handler after rate-limit and Idempotency-Key checks; the Media collection enforces owner access but has no beforeDelete/reference-protection hook. No W03 published-media-reference lookup, shared-reference guard, delivery-revocation event or `media_retention_delete` queue producer is wired in the reviewed route/collection/worker manifest. The media operation policy explicitly marks `deleteMedia` MISSING and requires soft-delete/retention, delivery revocation, asynchronous object deletion, audit, and one `media_retention_delete` queue task. A still-referenced media asset can therefore be deleted through the owner route without the repository demonstrating the contract-required reference/retention decision; actual R2 byte deletion and production impact remain unverified. | `workers/W01-payload/src/app/api/v1/media/[mediaId]/route.ts`; `workers/W01-payload/src/collections/Media.ts`; `workers/W01-payload/wrangler.jsonc`; `workers/W01-payload/src/payload.config.ts`; `workers/W03-content/src/published-media-reference-read-store-postgres.ts`; `workers/W03-content/src/content-runtime.ts` `resolvePublishedMediaReferenceAccess`; `contracts/api/media-operation-policy.v1.json` `deleteMedia`; `docs/306-DELETION-SEMANTICS-AND-ERASURE-MATRIX-CONTRACT-v1.0.md` §4 | Before accepting deletion, resolve every content reference across published/non-published/retained scopes; reject or soft-delete while referenced, honor legal hold and retention, revoke delivery safely, enqueue bounded idempotent R2 deletion only after zero-reference proof, and test shared object referenced by multiple content items including one deleted and one still published. |
| AUD-LIFECYCLE-005 | P2 provisional | VERIFYING | The canonical content state machine requires `comment.anonymize` on content DELETED, but no content-deletion anonymization consumer/handler was located. W05 `social_comments` stores `author_user_id NOT NULL` and `body NOT NULL`; its `AUTHOR_DELETED` path is author-initiated comment tombstoning and does not anonymize the author or body. Parent-content visibility checks hide comments from ordinary public reads but do not satisfy at-rest identity anonymization. | `contracts/state-machines/content.json` `x-side-effects.DELETED`; `workers/W05-social/src/comment-mutation-store-postgres.ts`; `workers/W05-social/src/comment-runtime.ts`; `workers/W05-social/src/neon-postgres-migrations/0001_w05_d1_02_social_schema.sql`; `workers/W03-content/src/neon-postgres-migrations/0001_w03_d1_02_content_schema.sql`; `docs/306` §3–5 | Locate/implement the contract-authorized content-deletion comment anonymization workflow; preserve thread/tombstone integrity, clear or pseudonymize author identifiers and mentions as approved, handle legal holds and retries, and prove current-SHA cross-worker behavior. |
| AUD-LIFECYCLE-006 | P2 provisional | VERIFYING | Anonymous public content-detail responses are cached for 30 seconds, while the canonical deletion contract requires cache invalidation within 10 seconds; detail invalidation is a best-effort Cache API key delete with no cross-colo purge/generation path shown. This leaves a source-level stale-detail window beyond the contract target when invalidation does not reach the serving cache locality. | `workers/W01-payload/src/content/public-content-detail-reader.ts`; `workers/W01-payload/src/lib/public-response-cache.ts`; `workers/W01-payload/src/app/api/v1/contents/[contentId]/route.ts`; `workers/W01-payload/src/app/api/v1/contents/[contentId]/state/route.ts`; `docs/306-DELETION-SEMANTICS-AND-ERASURE-MATRIX-CONTRACT-v1.0.md` §4 | Align detail TTL with the ≤10s contract or provide a reliable cross-colo invalidation mechanism; verify delete/unpublish/archive/restore against warmed cache keys from multiple POPs and confirm stale responses never exceed the admitted bound. |
| AUD-LIFECYCLE-007 | P1 provisional | VERIFYING | The canonical state machine requires `within_restore_window` for DELETED→RESTORED (docs/306 default 30 days), but W03 `canTransitionContentState` accepts the transition solely from state/actor/ownership and `transitionContentState` performs no deleted-age/window check. The contents schema has no `deleted_at`; `updated_at` is updated on delete but is not checked for restore eligibility. The current test asserts DELETED→RESTORED is allowed without a boundary-time case. This is a source-backed restore-window enforcement gap candidate, not evidence of a production restore after expiry. | `contracts/state-machines/content.json`; `docs/306-DELETION-SEMANTICS-AND-ERASURE-MATRIX-CONTRACT-v1.0.md` §5; `workers/W03-content/src/content-runtime.ts` `canTransitionContentState`/`transitionContentState`; `workers/W03-content/src/content-mutation-store-postgres.ts`; `workers/W03-content/src/neon-postgres-migrations/0001_w03_d1_02_content_schema.sql`; `workers/W03-content/src/content-runtime.test.ts`; `workers/W01-payload/src/app/(payload)/v1beta/CreatorContentList.tsx` | Persist authoritative deletion timestamp and policy/version metadata atomically; enforce 30-day window at W03 against canonical deletion time with exact boundary semantics; test before/at/after expiry, idempotent replay, concurrent transition, owner/non-owner and restored-to-DRAFT behavior. |
| AUD-LIFECYCLE-008 | P2 provisional | VERIFYING | The content state-machine contract names transition-specific events such as `content.restored`, `content.unpublished`, `content.archived` and `content.reverted_to_draft`, but the W03 contents update trigger emits `content.deleted` only when the new state is DELETED and otherwise emits generic `content.state_changed` for every state change. The payload carries fromState/toState, which may permit generic routing, but exact event-contract compatibility and consumer behavior are unproven; no general W03 outbox consumer was located. | `contracts/state-machines/content.json` `x-transitions`; `workers/W03-content/src/neon-postgres-migrations/0001_w03_d1_02_content_schema.sql` `w03_contents_after_update_outbox`; `workers/W03-content/scripts/neon/templates/d1-02-content-postgres.sql`; `contracts/persistence/CONTENT-ARTICLE-d1-02-persistence.v1.json` | Reconcile canonical event taxonomy with trigger output; either emit the exact contracted event names or explicitly contract a versioned generic state_changed envelope and prove all consumers route by fromState/toState; add event contract and consumer tests. |

### Phase checkpoint
- Confirmed source-only observations are distinguished from tests executed; **no tests run** in this phase.
- No code modifications. No PR merge.
- Next phase: trace W03 mutation-store SQL/Neon transactions, outbox schema and projection consumers (including W04/W05/W06/W08 as applicable), then test source inventory and cache/detail/feed/search consistency. Only add findings after correlation to these IDs.


### Evidence refinement (same phase; after initial checkpoint)

Further source search identified `workers/W03-content/src/content-mutation-store-postgres.ts` and Neon migration/template evidence. The content mutation store wraps writes in PostgreSQL transactions; update/delete/state-change code relies on the `contents_after_update_outbox` trigger to record lifecycle events in the same transaction. Schema/migration source includes `content_outbox_events` and the trigger functions. Therefore the initial concern is **narrowed**: atomic persistence of mutation plus outbox event is evidenced in source (not runtime deployment proof); the remaining gap is outbox dispatch/consumer processing, projection/search/feed/cache invalidation completion, retry/recovery and cross-surface stale-read behavior. Do not treat transactional outbox creation as a confirmed defect.

Paths additionally reviewed/search-confirmed: `workers/W03-content/src/content-mutation-store-postgres.ts`, `workers/W03-content/src/neon-postgres-migrations/0001_w03_d1_02_content_schema.sql`, `workers/W03-content/scripts/neon/templates/d1-02-content-postgres.sql`. Tests found in source inventory, but not executed in this audit phase.


## 8. Phase 3 — Outbox delivery and W04 consumers (2026-11-29)

- Source inventory confirms W03 content mutation creates transactional outbox events via PostgreSQL triggers for `content.created`, `content.updated`, `content.deleted`, and `content.state_changed`; relationship/series/collection event trigger families also exist. The outbox schema includes `published_at` and an unpublished index.
- W04 `workers/W04-feed-search/src/index.ts` contains an active queue consumer for AUTH-013 `identity.account_state_changed` events, with parse/validation, version guard, KV derived projection and bounded retry integration. This consumer is **not** evidence of a W03 content-event consumer.
- Search of current source paths and symbol queries in W03/W04 did not locate an executable dispatcher/consumer for the W03 content outbox lifecycle event families, nor delivery/replay/dead-letter evidence for them. This is a narrowed source-inventory gap, not a statement that no consumer exists anywhere in the repo or deployed infrastructure. Further repository-wide tree/path tracing is required before final disposition.

| ID | Severity | Status | Finding | Evidence / paths | Closure evidence |
|---|---|---|---|---|---|

### Phase checkpoint
- Evidence narrowed: W03 mutation and trigger-generated outbox events are transactionally persisted in source. The identified uncertainty is downstream delivery and convergence.
- W04 queue code examined is account-state projection consumer only (AUTH-013), not a content lifecycle outbox consumer.
- No tests executed; no source changes; no PR merge.
- Next phase: repository-wide file inventory and contract/event schema reconciliation for content outbox, projection/cache/index consumer routes, then profile/detail/search/feed surface lifecycle enforcement.


### Phase 3 search cross-check

Repository-wide symbol search for `content.deleted`, `content.state_changed`, `content.updated`, `content_outbox_events`, and `published_at content_outbox_events` mostly returns lifecycle contracts, W03 trigger/schema/migration sources, tests and change-control records; it did not identify a content-event queue dispatcher in those search results. The persistence contract describes the outbox as the authoritative mutation-to-async bridge for projection/search/notification side-effects. This strengthens the unresolved dispatcher-path gap but does not prove absence (GitHub search is incomplete and runtime infrastructure may be configured separately). Continue with exact file tree and CI/Worker binding inventory before raising severity or authorizing fixes.


## 9. Phase 4 — W06 moderation delivery path and W10 boundary (2026-11-29)

### Newly located real consumer path
- Repository search located a distinct, concrete W06 → W03 moderation enforcement delivery path. `workers/W06-governance/src/moderation-runtime.ts` implements `deliverModerationOutbox` and `drainModerationOutbox`; it calls W03 internal `/internal/content/contents/{id}/state` with moderation provenance, If-Match and Idempotency-Key, marks delivered on validated success, and persists bounded exponential retry metadata on failure.
- `workers/W06-governance/src/index.ts` invokes the drain in its scheduled handler; `workers/W06-governance/wrangler.jsonc` declares a one-minute cron. The transport contract `contracts/transport/W06-W03-content-moderation-http-binding.v1.json` and decision `docs/change-control/CC-1.3-MODERATION-TRANSACTIONAL-OUTBOX-DELIVERY-DECISION-2026-10-01.md` define this as a W06-owned transactional outbox and W03 state transition side effect.
- `workers/W06-governance/scripts/rehearse-moderation-write-postgres-runtime.mjs` contains rehearsal assertions for initial delivery, missing-actor retry, and due retry delivery. This is test/rehearsal source evidence only; not executed in this audit phase.

### Important distinction
- This W06-owned moderation enforcement outbox is **not** the W03-owned `content_outbox_events` table. Its event direction and responsibility are moderation decision → W03 content state transition, not general W03 content lifecycle event → W04/W05 derived projections.
- W06 queue consumers using W10 shared queue helpers process AUTH-013/MFA/session audit event families. Search did not locate W03 content lifecycle event routing through W10. W10 schema rehearsal for `async.operation.completed` is not evidence of W03 event dispatch.

### Finding refinement
- `AUD-LIFECYCLE-001` remains VERIFYING, narrowed to general W03 content outbox dispatch/projection propagation. Do not classify the moderation transition path as missing: that path is implemented under W06's own outbox and scheduled drain.
- Moderation path still needs runtime/rehearsal evidence at current SHA, and consistency checks after W03 transition across W04/W05 projections and caches.

### Phase checkpoint
- Located W06 moderation delivery implementation, cron trigger, transport contract and rehearsal assertions.
- W03 general content outbox consumer still not located in current search/source evidence.
- No tests executed; no source changes; no PR merge.
- Next: inspect W03/W04/W05/W06/W10 runtime configs and bindings, W04 projection refresh/read paths and W05 owner/context paths; compare all state-changing entrypoints against lifecycle events and stale-read enforcement.


## 10. Phase 5 — current-main tree and Worker binding cross-check (2026-11-29)

### Audit baseline correction
- At this phase, repository `main` is `285b82651ca0dc7c7fad6fced6723f71ca514371`, while PR #2381 remains based on older `f0c20d6c61a31038023b749c8c849626afb61bb5`. All observations below are from current `main` unless explicitly noted. PR branch is documentation-only and has not been rebased or merged.
- Retrieved recursive Git tree: 3,435 blob paths; GitHub reported `truncated=false`. This is a complete repository path inventory for that commit.

### W03 event generation confirmed, but no W03 delivery runtime found in current tree
- Current W03 Neon migration `workers/W03-content/src/neon-postgres-migrations/0001_w03_d1_02_content_schema.sql` defines `content_outbox_events`, pending index on `published_at, created_at`, and trigger families for contents, relationships, series and collections. Content event families include `content.created`, `content.updated`, `content.state_changed`, `content.deleted`, relationship and series/collection events.
- Current W03 Worker manifest `workers/W03-content/wrangler.jsonc` declares service binding W07_SUBSCRIPTION, Hyperdrive and rate limits; it declares no queue consumer or cron trigger. Its deploy entry is `src/entry.ts`.
- Recursive tree inventory contains no W03 outbox dispatcher/consumer source file. Exact repository searches for `content_outbox_events`, `content.created`, `content.state_changed`, `content.relationship.revoked`, and `content.series.attached` returned schema/migration/contracts/tests and mutation references, but no runtime consumer implementation.
- This is strong current-source evidence that W03's outbox is generated and indexed but its publication/dispatch path is not implemented in the inspected repository tree. It does not prove that an external, separately deployed process exists; deployment and external infrastructure remain uninspected.

### W04 queue scope confirmed as account-state projection only
- `workers/W04-feed-search/wrangler.jsonc` declares only `luckread-auth013-account-state-projection` queue consumer, with max batch size 10, timeout 5s, max retries 5, max concurrency 1 and DLQ `luckread-auth013-account-state-projection-dlq`.
- `workers/W04-feed-search/src/index.ts` queue handler parses AUTH-013 account-state events and writes the account eligibility projection. It does not consume W03 content lifecycle events.
- W04 has W03_CONTENT and W05_SOCIAL service bindings for synchronous read orchestration; these bindings do not constitute asynchronous content-outbox consumption.

### Other outbox is not a substitute
- W05 has a separately implemented `social_messaging_outbox` for message/realtime events. `workers/W05-social/src/entry.ts` performs immediate dispatch after successful messaging mutations and scheduled batch dispatch/retention cleanup. Its schema, event types and consumer target are messaging realtime hub, not W03 content projections.
- W06 moderation enforcement outbox (Phase 4) remains a separate W06-owned path for moderation decisions → W03 state transition.
- W10 provides queue-batch/retry helpers and has its own async execution schema, but no W03 content event producer-to-consumer wiring was found in W03/W04/W05/W06/W10 manifests or exact code searches.

### Finding update
- `AUD-LIFECYCLE-001` is upgraded from a generic unlocated-path question to a source-backed **P1 OPEN / implementation gap candidate**: W03 transactionally inserts lifecycle events, but current repository has no W03 dispatcher/queue publisher/consumer or cron in W03 manifest, and W04's only queue consumer is AUTH-013. Before marking as confirmed production defect, inspect deployed Cloudflare resources/queues and any external Neon consumer infrastructure.
- Consequence/risk: downstream search/feed/profile/cache/index/notification projections may not converge after content create/update/delete/state/relationship mutations unless another untracked runtime handles these rows. Do not assert that every projection is currently stale; the missing bridge is the confirmed source gap, production impact requires runtime evidence.
- `AUD-LIFECYCLE-002` remains VERIFYING: retention/restore/media disposition/comment handling need a separate trace.

### Phase 5 checkpoint
- Complete current-main recursive tree inventory (3,435 paths, not truncated) and inspected W03/W04/W05/W10 manifests/entrypoints plus W03 and W05 Neon outbox migrations.
- Source tree evidence now distinguishes three independent outboxes: W03 content lifecycle, W05 messaging realtime, W06 moderation enforcement.
- No tests executed; no deployment resources inspected; no source changes; no PR merge.
- Next: trace read-side consistency and all W03 mutations against search/detail/feed/profile/social surfaces; separately inspect deployment bindings and migration/runtime rollout evidence before final production severity confirmation.


## 11. Phase 5 — current-main Worker deployment topology and content-outbox routing (2026-11-29)

### Exact baseline and repository inventory
- Current main SHA: `285b82651ca0dc7c7fad6fced6723f71ca514371`.
- Recursive Git tree retrieval completed with `truncated=false`; 3,951 total tree entries, including 3,435 blob paths. This is the complete path inventory for this commit.
- PR #2381 remains Open and unmerged. Its head is `f224530f10fd06607940bafe366be01701a05841`, base is still the older `f0c20d6c61a31038023b749c8c849626afb61bb5`; current GitHub PR metadata reports `mergeable=true`. It has not been rebased in this phase.

### Current Worker manifest evidence
- W03 `workers/W03-content/wrangler.jsonc`: binds W07_SUBSCRIPTION and Hyperdrive `HYPERDRIVE_CONTENT_PG`; no Queue producer/consumer declaration, Cron trigger, Workflow binding, or W04/W05 projection service binding is present in this manifest.
- W03 deployment entry `workers/W03-content/src/entry.ts` exports the content router from `createW03ContentWorker` with read/mutation store providers; it does not add a scheduled or queue handler.
- W04 `workers/W04-feed-search/wrangler.jsonc`: service bindings W05_SOCIAL and W03_CONTENT; its only declared Queue consumer is `luckread-auth013-account-state-projection` with AUTH-013 DLQ and serialized batch settings. W04 `src/index.ts` queue handler applies `identity.account_state_changed` projection updates; it is not a content lifecycle consumer.
- W05 manifest contains messaging realtime Durable Object, notification Workflow and Cron for messaging outbox. No W03 content-outbox binding/consumer is declared.
- W06 manifest binds W03 moderation service and declares AUTH-013 account-state Queue consumer plus one-minute Cron. W06 scheduled handler calls `drainModerationOutbox`; this is the separate W06 moderation-decision outbox described in Phase 4.
- W10 manifest contains membership-renewal Workflow and W07 service binding; it does not declare a W03 content lifecycle queue/consumer.
- Repository-wide GitHub code searches for `content_outbox_events`, `published_at content_outbox_events`, `content.deleted content.state_changed`, `content lifecycle outbox dispatcher`, and `content_outbox_events listReadyOutbox` returned W03 schema/trigger/mutation sources, persistence contract and test sources, but no executable W03 content-outbox dispatcher/consumer. Search is not a substitute for external Cloudflare resource inspection; the repository tree and manifests are the stronger source-boundary evidence here.

### Lifecycle consequence and finding disposition
- W03's PostgreSQL schema creates content lifecycle and relationship/series/collection outbox rows transactionally. The outbox has `published_at` and a pending index, but the current W03 Worker deployment manifest and entrypoint provide no in-repository scheduled/queue drain implementation or producer binding.
- The persistence contract `contracts/persistence/CONTENT-ARTICLE-d1-02-persistence.v1.json` describes this outbox as the authoritative mutation-to-async bridge for projection/search/notification side effects. No current-main source path found in this phase demonstrates how pending W03 rows become delivered events or how `published_at` is advanced.
- W06 moderation delivery is a different, implemented direction: moderation decision outbox → W03 state transition. It does not drain W03 content lifecycle events.
- W05 messaging outbox and W10 shared Queue helpers are also separate domains and do not prove W03 content event delivery.
- Therefore `AUD-LIFECYCLE-001` remains `VERIFYING`, but is now a high-confidence repository-source implementation gap: general W03 lifecycle outbox generation exists, while a matching in-repository delivery path, producer/consumer binding, retry/DLQ/replay and acknowledgement update path was not found in the complete current-main tree. Do not claim a deployed Cloudflare resource is absent until account-level deployment inventory is checked. If this async propagation is required by the persistence contract and no external dispatcher is deliberately configured, it is a P1 implementation defect.
- `AUD-LIFECYCLE-002` remains `VERIFYING`; delete retention, restore window, media disposition and comment anonymization still need separate persistence/API trace.

### Required closure evidence
1. Establish whether any external Cloudflare Queue producer, Cron Trigger, Workflow, Durable Object or external service reads W03 Neon `content_outbox_events`. If none exists, implement a W03-owned or explicitly assigned dispatcher under a contract-approved ownership boundary.
2. Define event envelope/schema/version, destination routing, per-aggregate ordering, idempotent consumer behavior, lease/claim concurrency, retry/backoff, terminal failure/DLQ, replay, and `published_at` acknowledgement semantics.
3. Demonstrate current-SHA integration evidence for create/update/publish/unpublish/archive/delete/restore and relationship/series/collection events through W04/W05 projections and public list/detail/search/feed; verify stale caches and permission filters.
4. Inspect live Cloudflare bindings/resources and Neon pending-row counts without exposing secrets or raw user data. Source manifests alone do not establish deployed state.

### Phase checkpoint
- Current-main tree and W03/W04/W05/W06/W10 manifests inspected.
- W06 moderation, W04 AUTH-013 account-state, W05 messaging and W10 membership renewal paths correctly separated from W03 lifecycle outbox.
- No source code modified; no tests executed; no deployment/runtime verification performed; PR #2381 not merged.
- Next large phase: trace public content detail, profile replies/likes, feed and search reads against current W03 lifecycle state, then reconcile delete/restore/media/comment retention and Block/Mute filters. Inspect live Cloudflare resource inventory only where authorized and available.


## 12. Phase 6 — W03 canonical detail and W05 profile-channel lifecycle enforcement (2026-11-29)

### Baseline
- Rechecked main at `285b82651ca0dc7c7fad6fced6723f71ca514371`; PR #2381 remains Open/unmerged, based on `f0c20d6c61a31038023b749c8c849626afb61bb5`, head before this update `1bc6e8cbe06e270285307cd9c101018b882d0b37`.
- Read current source for W03 detail/context stores and W05 profile channel runtime/PostgreSQL store. This is source review only; tests and live services were not executed.

### W03 canonical content detail
- `workers/W03-content/src/content-detail-read-store-postgres.ts` resolves ID or slug and applies SQL visibility predicate `state = 'PUBLISHED' OR owner_user_id = principalUserId`. Anonymous callers pass an empty owner ID, so only PUBLISHED content is returned. Authenticated owners can retrieve their own non-PUBLISHED state, including recoverable DELETED/ARCHIVED states; this aligns with the personal content contract's `DELETED / RECOVERABLE → PURGED` lifecycle and is not evidence of public disclosure.
- W03 context readers in `content-context-read-store-postgres.ts` consistently require `state = 'PUBLISHED'` for public author/social contexts and batch social summaries. Owned-post context is separately owner-scoped and limited to DRAFT/PUBLISHED/UNPUBLISHED.
- The detail adapter test `content-detail-read-store-postgres.test.ts` asserts the ID-or-slug lookup, PUBLISHED-or-owner SQL predicate, anonymous owner sentinel, and fail-closed database error mapping. Test source exists; it was not executed.
- Important remaining boundary: the detail adapter intentionally does not evaluate W07 membership entitlement; its own module comment assigns entitlement authorization to the service layer. The full route/service entitlement path still requires separate tracing before declaring detail access complete.

### W05 Profile Replies and Likes
- `profile-channel-runtime.ts` revalidates every bounded page's candidate content IDs through W03's canonical PUBLISHED social-context batch endpoint. Missing/unpublished parent content is excluded before response serialization.
- Replies: viewer/profile bidirectional Block and viewer-directed Mute are checked at profile visibility; parent content owners are additionally filtered for Block relations with the profile author. Cursor is bound to channel/profile/viewer; page scan is bounded to limit+1.
- Likes: candidate relationships are read from W05; W03 validates canonical PUBLISHED content and owner context; Block relations are checked for both profile author and viewer against content owners; viewer-directed Mute filters content owners. Cursor is channel/profile/viewer-bound and uses stable relationship timestamp/id ordering.
- PostgreSQL adapter uses bounded keyset queries, published comment state for replies, parameterized filters and microsecond timestamp precision. Rehearsal and test source exist, including muted-profile and unpublished-content cases, but were not run.
- W05 README explicitly documents the intended difference: profile-level Block/Mute visibility, reply-owner Block filtering, liked-content Block filtering for profile and viewer, and viewer Mute filtering. Thus no mismatch finding is opened solely because the Replies and Likes channels have different owner-level mute rules.

### Findings disposition
- No new confirmed defect was established in this phase.
- `AUD-LIFECYCLE-001` remains `VERIFYING`: W03 canonical read gates are evidenced, but general W03 lifecycle outbox delivery and downstream cache/index/feed convergence remain unproven.
- `AUD-LIFECYCLE-002` remains `VERIFYING`: recoverable owner detail access is evidenced, but purge timing, media-object deletion/reference cleanup and comment anonymization are not yet traced.
- Existing Block/Mute behavior in profile channels is supported by source evidence; actual current-SHA test execution and two-account runtime behavior remain unverified.

### Next phase
Trace the public detail service's W07 entitlement check, W03 public list/search and W04 search/feed paths, then W05 comments/thread reads and media resolver behavior after unpublish/delete/restore. Correlate against the content lifecycle state machine and media-operation policy. Keep source evidence, test-source evidence and executed runtime evidence separate.


## 13. Phase 7 — W07 entitlement, W05 comment reads and W03 media-reference authorization (2026-11-29)

### Evidence baseline
- Current main reviewed: `285b82651ca0dc7c7fad6fced6723f71ca514371`.
- Relevant source files:
  - `workers/W03-content/src/index.ts`
  - `workers/W03-content/src/content-runtime.ts`
  - `workers/W03-content/src/published-media-reference-read-store-postgres.ts`
  - `workers/W03-content/src/content-runtime.test.ts`
  - `workers/W05-social/src/comment-runtime.ts`
  - `workers/W07-subscription-commerce/src/index.ts`
  - `contracts/transport/W03-W07-content-entitlement-http-binding.v1.json`
  - `contracts/transport/W05-W03-owned-post-context-http-binding.v1.json`
  - `docs/176-PRIVACY-DATA-RETENTION-POLICY-v0.1.md`
- Source and test files were read; no test command, database rehearsal, deployment or runtime request was executed.

### W07 entitlement path — source implementation found
- W03 GET detail route creates a request-scoped membership decision cache keyed by creatorId and passes the resolver into `getContent`.
- Resolver calls W07 internal `POST /internal/entitlements/check-creator-membership`, sends caller W03, transport version, correlation ID, principal user ID and layer; it does not forward Authorization/Cookie. Missing binding, malformed response or W07 failure returns 503 (fail closed).
- W07 route validates POST, W03 transport caller, rejects browser Authorization/Cookie, validates principal/layer and exact one-field creatorId body, then checks active membership through W07 membership PostgreSQL store. It returns only boolean + constrained reason code, not payment/order records.
- `publicContent` removes title/body/media/cover on denied MEMBERS_ONLY access. Existing source tests cover W07 positive/negative and unavailable behavior, but remain unexecuted in this phase.
- Search metadata path explicitly omits protected references and requires canonical detail for entitlement check. This is a deliberate authorization boundary, not a missing feature.

### W05 comment list — canonical publication gate found
- `listComments` requires a W03-provided `PublishedContentSocialContext` whose contentId matches and state is PUBLISHED before querying W05's comment store.
- W05/W03 transport contract states Comment List GET validates current parent publication through W03 before reading W05-owned comments, likes and Block/Mute relations; it does not join canonical contents in list SQL.
- Comment PATCH/DELETE runtime validates parent PUBLISHED context before mutation, with an explicit idempotent author-deleted tombstone exception. W05 README documents that create/update/delete write paths are PostgreSQL-backed and keep their final local state/Block/reply-audience guards.
- The contract explicitly acknowledges a cross-Worker race between W03 validation and W05 read/write. Subsequent requests revalidate. No distributed transaction claim is made.

### W03 media reference authorization
- PostgreSQL media-reference lookup returns only references attached to `contents.state = 'PUBLISHED'`; it checks body_ref, cover_ref and media_refs_json against normalized canonical LuckRead image/video delivery URLs.
- Resolver caps lookup at 51 and fails closed for >50, missing rows, malformed/unsupported URL, database errors; a MEMBERS_ONLY reference makes membership the strict policy even when the same URL is also referenced by public content.
- W07 entitlement is checked for each protected creator reference (except the viewer's own content); anonymous member-only access is denied.
- Current source test `content-runtime.test.ts` explicitly expects public article and video media references to be allowed when their content is PUBLISHED and PUBLIC. This contradicts a stale explanatory comment in `content-runtime.ts` that says article/video entitlement rules are not represented and the resolver deliberately fails closed for those types. The executable branch and test fixture indicate content accessMode is the actual shared policy; classify as documentation/comment drift, not as a proven authorization bypass. Reconcile the comment with the approved product/contract policy.
- The W03 lookup checks current publication and accessMode but does not itself prove the underlying R2 object has been physically purged after source deletion. Authorization denial and object erasure are separate controls.

### Retention / purge contract gap
- `docs/176-PRIVACY-DATA-RETENTION-POLICY-v0.1.md` is explicitly a pre-launch governance baseline. It deliberately does not set concrete durations or a concrete PRIV-004 policy instance; it requires lifecycle convergence across source records, derived data, cache, R2/media, exports and backups, and legal-hold precedence.
- Consequently, code cannot safely invent a purge delay. The unresolved item is a policy/implementation admission dependency: approve resource-specific retention policy and verify deletion workflow, legal hold, derived projection cleanup, R2 object deletion, backup expiry and purge evidence.

### Findings disposition
- `AUD-LIFECYCLE-001`: remains VERIFYING. W03/W05 read paths revalidate canonical publication, but general content Outbox dispatch and eventual projection/cache convergence remain unproven.
- `AUD-LIFECYCLE-002`: remains VERIFYING, now narrowed to the absence of a concrete approved PRIV-004 retention instance and unverified end-to-end purge/object erasure/derived cleanup. Do not invent retention days.
- New documentation finding `AUD-MEDIA-001` (P3, VERIFYING): stale W03 media resolver comment conflicts with current behavior and tests for public article/video references. Update comment only after contract owner confirms policy; do not alter runtime behavior based on a comment.
- No confirmed functional defect was established in W07 entitlement or W05 comment-list canonical-state gates from source review.

### Next phase
Inspect W03 bodyContext multi-reference strictest-policy handling, public media route and W01 media delivery/proxy/cache headers; inspect W05 thread/repost/share/poll/favorite reads for canonical publication revalidation; map delete/restore source transitions against retention workflow and R2 deletion ownership. Separate access denial, cache invalidation, and physical object erasure in findings.


## 14. Phase 8 — body-context shared references, W01 media delivery and W05 interaction visibility (2026-11-29)

### Evidence baseline
- Current main remains `285b82651ca0dc7c7fad6fced6723f71ca514371`; PR branch prior head was `6b93954404decad7da595eb6e131514cddc3c7b3`.
- Read:
  - `workers/W03-content/src/index.ts`
  - `workers/W03-content/src/content-context-read-store-postgres.ts`
  - `workers/W03-content/src/post-thread-read-store-postgres.ts`
  - `workers/W05-social/src/share-runtime.ts`
  - `workers/W05-social/src/repost-runtime.ts`
  - `workers/W05-social/src/favorite-runtime.ts`
  - `workers/W05-social/src/poll-runtime.ts`
  - `workers/W01-payload/src/app/api/media-delivery/[...key]/route.ts`
  - `workers/W01-payload/tests/int/media-delivery-access.int.spec.ts`
  - `contracts/transport/W05-W03-owned-post-context-http-binding.v1.json`
- Source/test inspection only. No test runner, R2 operation, live Cloudflare request, deployment inventory or production DB query was executed.

### Shared body reference / strictest membership policy
- W03 `?bodyContext=1` first resolves canonical content detail, then queries all PUBLISHED MEMBERS_ONLY content records referencing the same `body_ref`, bounded to 51.
- If more than 50 protected references exist, W03 returns 503 rather than silently authorizing a partial set.
- Every non-owner protected reference requires a valid W07 membership check for its creator. Anonymous viewers, missing creator IDs, missing resolver, or failed membership checks prevent the body reference from being returned.
- The effective result is the conjunction of the canonical content's own access decision and the shared-body protected-reference decision. The SQL is parameterized and only selects owner/creator IDs.
- This closes the obvious public-record side door for a body object reused by a MEMBERS_ONLY record. It does not establish physical R2 erasure or cache invalidation.

### W01 media delivery route
- GET and HEAD delivery both call W03 `/internal/content/public-media-reference` before public R2 reads. W03 errors, malformed envelopes or missing bindings return 503; they do not fall through to public R2.
- Denied MEMBERS_ONLY references return 404 and never fall back to Payload's owner-only media route.
- Allowed member-only delivery uses `Cache-Control: private, no-store` and `CDN-Cache-Control: no-store`.
- Public media uses `Cache-Control: public, max-age=0, must-revalidate` and `CDN-Cache-Control: no-store`; this deliberately avoids edge CDN caching while requiring revalidation at the HTTP cache layer.
- Unreferenced/private assets use the existing Payload owner delivery path and are wrapped with `private, no-store`; this is a separate private-upload path, not an authorization bypass for a known denied member-only reference.
- R2 GET/HEAD only reads object metadata/body. No deletion call or lifecycle purge worker was found in this route. The route cannot prove object erasure after content deletion.

### W05 interaction visibility
- Share creation and every share resolution call W03 canonical published-content context; share records contain references only.
- Repost creation resolves W03 published content/owner before checking W05 Block state and storing the relation. The source explicitly delegates later disclosure to feed/read-path canonical revalidation.
- Favorite status validates W03 publication before consulting its short-lived local cache or W05 store; if W03 returns 404 it clears the cached status and returns false.
- Poll GET receives W03 published-social context (or owner-scoped draft context for the owner), requires content type post and rejects non-owner unpublished reads. It also checks Block state.
- W05 transport contract explicitly records the cross-Worker unpublish race for repost writes and poll reads/votes. The public read paths are designed to revalidate canonical visibility; a narrow write race cannot be atomically eliminated across W03/W05.
- The W03 post-thread SQL permits published PUBLIC content for public viewers and DRAFT/PUBLISHED content for its owner. It filters each recursive next item with the same rule, checks same-owner relationships, cycle guards and a 50-item bound. This is an explicit published-public thread policy; it does not grant non-owner MEMBERS_ONLY thread access. Confirm product contract expects members-only thread traversal to be excluded rather than membership-aware before changing it.

### Findings / disposition
- `AUD-LIFECYCLE-001`: remains VERIFYING. Read paths examined here revalidate W03 visibility, but the general W03 content-outbox dispatcher and end-to-end convergence of every feed/search/cache projection remain unproven.
- `AUD-LIFECYCLE-002`: remains VERIFYING. This phase found no R2 deletion/purge execution in the media delivery route. Concrete PRIV-004 retention policy, R2 object deletion ownership, derived-data cleanup, backup expiry and auditable purge evidence remain unresolved.
- `AUD-MEDIA-001`: remains VERIFYING; the stale media resolver comment versus article/video behavior remains a documentation inconsistency pending contract-owner confirmation.
- No new confirmed access-control defect was established in the inspected body-context, media-delivery, share, repost, favorite-status, poll-read or post-thread code.
- Important distinction: source tests and SQL inspection are not successful test execution or production verification.

### Next phase
Inspect the exact W03 delete/restore/purge mutation implementation and all R2 object ownership/deletion adapters; trace media reference creation and object-key mapping from W01 Payload upload through content publication; inspect W04/W05 feed disclosure of reposts and W05 favorite/like list paths for canonical visibility, block/mute and cursor behavior. Then compare the implementation with PRIV-004 and the machine-admission contract; do not create a purge schedule without an approved retention decision.


## 15. Phase 9 — delete/restore semantics, retention authority scope and R2 erasure evidence (2026-11-29)

### Baseline and scope
- Rechecked PR #2381 and current main. Main SHA: `285b82651ca0dc7c7fad6fced6723f71ca514371`; audit PR branch was based on the same main and remained open/unmerged before this update.
- Inspected W03 delete/state-transition/detail SQL and PostgreSQL schema, W01 media DELETE route/Media collection/R2 adapter binding, media lifecycle E2E script, canonical docs/160 and docs/306, and PRIV-004 contract/admission packet/production instance.
- Source inspection only. No tests, Cloudflare API inventory, Neon query, R2 operation or deployed endpoint was executed.

### W03 content delete and restore
- `deleteContent` permits owner deletion from DRAFT/PUBLISHED/UNPUBLISHED/ARCHIVED, checks ownership, If-Match and Idempotency-Key, then changes canonical state to DELETED through the PostgreSQL mutation store.
- The mutation transaction writes state/version/ETag/updated_at and relies on the existing trigger to append `content.deleted` in the same transaction. The reviewed contents table does not define `deleted_at`, `deleted_by` or `delete_reason`; the delete API has no reason input. The canonical docs/306 §1.1 requires all three fields.
- State transition logic admits DELETED → RESTORED, then RESTORED → DRAFT; it does not automatically republish. However, the inspected transition path contains no 30-day restore-window check.
- The ordinary W03 detail query is `state = 'PUBLISHED' OR owner_user_id = principalUserId`. Therefore an authenticated owner can retrieve their own DELETED record through ordinary detail GET; the response includes title, bodyRef, mediaRefs and coverRef. docs/306 §1.1 says soft-deleted entities must be invisible through all ordinary APIs, including to the owner, and accessible only through recycle-bin/restore APIs. No dedicated W03 recycle-bin read route was identified in the inspected route tree/search. This is an owner-scope lifecycle contract mismatch, not a cross-account access finding.

### PRIV-004 authority correction
- The current main contains a production engineering PRIV-004 instance: `PRIV-004-ACCOUNT-REGISTRATION-PROD`, version `PROD-2026-09-28.1`, APPROVED, DURATION 63,072,000 seconds (730 days), scoped to `authRegister / ACCOUNT_REGISTRATION / PRODUCTION` and `LEGAL_AUDIT` consent records.
- The admission packet says production runtime AUTHORIZED, but explicitly restricts the 730-day value to an internal engineering production policy and disclaims jurisdiction-specific legal authority.
- This supersedes the earlier blanket statement that no approved PRIV-004 instance exists. It does **not** establish a content/media retention instance or authorize media/content purge; the policy scope is registration-consent only. AUD-LIFECYCLE-002 is narrowed accordingly.

### W01 media deletion / R2
- W01 `/api/v1/media/:id` DELETE requires an Idempotency-Key and delegates to Payload's media DELETE route. The Media collection's delete access checks the authenticated Payload user's ownership of the Media record. Payload config binds the media collection to the Cloudflare R2 storage adapter.
- The existing `scripts/media-runtime-lifecycle-e2e.mjs` verifies owner-library inclusion, non-owner exclusion, private delivery, then DELETE success, detail 404 and owner-library disappearance. It does not fetch the prior delivery URL after deletion, inspect the R2 object key, or prove bucket-level object absence.
- Therefore physical R2 deletion remains unverified. Do not claim the adapter does not delete objects: the route delegates to the configured Payload R2 adapter, and this phase did not inspect its package internals or run the integration test.
- No resource-level content/media retention policy, legal-hold check, shared-reference reference-count disposition, delayed purge worker, or backup expiry evidence was established by the reviewed W03/W01 paths. The general docs/160 lifecycle contract defines these requirements, but contract text is not runtime proof.

### Findings and disposition
- `AUD-LIFECYCLE-001`: remains VERIFYING; W03 outbox creation is transactional, but general dispatch/consumer delivery and projection/cache/search/feed convergence remain unproven.
- `AUD-LIFECYCLE-002`: remains VERIFYING, corrected to content/media-specific retention authority, legal hold, restore window, media reference disposition, comment anonymization, backup expiry and physical purge. PRIV-004 production admission exists only for account registration consent.
- New `AUD-LIFECYCLE-003` (P2, VERIFYING): ordinary W03 detail GET returns owner-owned DELETED content, contrary to docs/306 recycle-bin-only visibility.
- New `AUD-LIFECYCLE-004` (P2, VERIFYING): W03 content schema/API lacks the canonical deletion audit tuple `deleted_at/deleted_by/delete_reason`.
- New `AUD-MEDIA-002` (P3, VERIFYING): media E2E proves API/library disappearance, not physical R2 object erasure; this is an evidence gap, not proof of adapter failure.
- `AUD-MEDIA-001` remains P3 VERIFYING (stale resolver comment versus current public article/video behavior).
- No tests were executed; no deployed resources, production data or R2 objects were inspected; no source code was modified.

### Required remediation/verification gate
1. Align ordinary detail visibility with the soft-delete contract and provide a dedicated owner recycle-bin/restore path.
2. Add the approved deletion actor/time/reason audit contract and atomic persistence; do not invent a reason or retention period.
3. Admit content/media-specific retention policy scopes, legal-hold and restore-window behavior before authorizing purge.
4. Trace media reference ownership and shared references; verify Payload/R2 object deletion, retry/idempotency and no premature deletion.
5. Complete the W03 lifecycle outbox delivery and derived projection/cache/search/feed convergence proof; separately verify backups and legal holds.
6. Run current-SHA automated and controlled integration evidence before changing any finding to VERIFIED.


## 16. Phase 10 — W05 comment deletion semantics and social relationship lifecycle (2026-11-29)

### Evidence baseline
- Current main SHA remains `285b82651ca0dc7c7fad6fced6723f71ca514371`; PR #2381 head before this update was `540e98e2bd5a18c3a8df1c650c4fc023c638e05e`, open and unmerged.
- Read W05 comment runtime/mutation/list SQL, W05 social schema, favorite runtime/list adapter, repost store, social summary read adapter, W05 README, docs/306 and docs/73, and content state-machine contract.
- Source review and GitHub source search only; no test execution, production DB, deployed resource or user data access.

### Comment lifecycle
- Canonical `contracts/state-machines/content.json` lists `comment.anonymize` as a required DELETED side effect. docs/306 §4 says published comments should be anonymized rather than deleted to preserve discussion context; docs/306 §3 matrix likewise specifies comment anonymization on user deletion.
- W05 author-initiated comment DELETE is a distinct operation: `comment-runtime.ts` checks author ownership and W03 parent publication, then `comment-mutation-store-postgres.ts` changes a published leaf comment to `AUTHOR_DELETED`. The SQL only updates state and updated_at; it leaves body and author_user_id intact. This behavior is not itself a defect for author-initiated tombstones.
- W05 comment list SQL returns only PUBLISHED comments and requires W03 canonical parent publication context at the route/runtime layer. This hides comments when the parent content is no longer published, but does not anonymize or minimize stored author identity/body data.
- Repository search for `comment.anonymize`, `anonymize social_comments`, and content-deletion/W05 comment routing found only the state-machine contract; no W05 content-deletion anonymization handler or SQL adapter was located in the inspected source. This is a high-confidence source gap candidate, but external runtime execution remains unverified.

### Favorites, likes and reposts — scope boundary
- Favorite and Repost stores are actor-scoped relation stores. Favorite writes and Favorite Status reads validate W03 PUBLISHED visibility. Favorite List reads only the actor's own rows with bounded keyset pagination and returns target IDs; it does not itself resolve W03 content state. docs/73 requires a deleted/unavailable item state in major personal lists, so this is not classified as a defect without tracing the App hydration path and UI contract.
- Repost create validates W03 published content and Block relations; source comments explicitly require downstream feed/read paths to revalidate canonical content visibility. Repost removal is actor/content scoped.
- Social summary counts query W05 relation tables; comments count only PUBLISHED rows, while like/favorite/share/repost counts are raw relation counts. The inspected route path is not enough to establish that these counts are exposed for deleted/unpublished content, so no separate finding is raised here.
- No evidence in this phase justifies deleting likes/favorites/reposts merely because a content item is soft-deleted; docs/306 distinguishes user deletion, content deletion, retained references and shared media. Any cleanup must follow the correct entity-specific policy and avoid deleting relations for shared/reused content.

### Findings and disposition
- New `AUD-LIFECYCLE-005` P2 VERIFYING: content DELETED requires comment anonymization, but only author-initiated comment tombstone handling was found; no content-deletion anonymization execution path located. Ordinary read hiding is not equivalent to anonymization.
- `AUD-LIFECYCLE-001` remains VERIFYING for W03 lifecycle outbox dispatch and downstream projection convergence; it is related but not identical to the W05 anonymization side-effect gap.
- `AUD-LIFECYCLE-002`, `003`, `004`, `AUD-MEDIA-001`, and `AUD-MEDIA-002` retain their previous statuses.
- Favorite List W03 hydration and deleted/unavailable presentation remain a verification item, not a confirmed finding. No new like/favorite/repost data-loss or access-control defect is asserted.
- No tests executed; no source modified; no PR merged.

### Required closure evidence
1. Trace the canonical content deletion event into an explicitly owned W05 anonymization job/consumer; define event version, idempotency, retry, audit and legal-hold behavior.
2. Define exact fields to pseudonymize/remove (author ID, mentions, notification references, body or other PII) with product/privacy owner approval; preserve comment/thread structure as required.
3. Demonstrate published parent deletion → comments become anonymous or policy-hidden in W05 persistence and every relevant profile/thread/list/notification surface; verify retries and duplicate delivery.
4. Trace App favorite list hydration for deleted/unavailable items and confirm contract-defined unavailable-state rendering without leaking private content.
5. Do not bulk-delete likes/favorites/reposts or shared media without an entity-specific approved lifecycle decision.


## 17. Phase 11 — lifecycle outbox routing, consumer topology and App stale-content surfaces (2026-11-29)

### Baseline and evidence
- Rechecked main SHA `285b82651ca0dc7c7fad6fced6723f71ca514371`; PR #2381 remained open/unmerged before this documentation update.
- Reviewed W03 content outbox persistence contract, W03 manifest/entry/router and PostgreSQL trigger/schema; W04 manifest/queue consumer; W05 manifest/runtime; W06 manifest/cron and moderation drain; W10 manifest/Workflow; W01 bookmark adapter; App bookmark and profile-liked/replies screens.
- This is repository-source/configuration review only. No Cloudflare account-level deployed-resource inventory, Neon pending-row query, Queue inspection, live request or test runner was used.

### W03 outbox creation versus delivery
- Persistence contract `contracts/persistence/CONTENT-ARTICLE-d1-02-persistence.v1.json` §content_outbox_events calls this table the authoritative mutation-to-async bridge for projection/search/notification side effects and says outbox rows are asynchronous delivery material. It defines event_id, operation_id, event_type, content_id, aggregate_version, payload_json, created_at and published_at.
- W03 PostgreSQL schema/triggers and mutation adapters transactionally create events, including content.deleted/content.state_changed/content.updated and relation/collection/series events. This phase does not dispute atomic event creation.
- Current W03 `wrangler.jsonc` declares only W07 service binding, rate limiters and Neon Hyperdrive; no Queue producer/consumer, Cron, Workflow or scheduled handler. W03 `src/entry.ts` exports the request worker only. W03 internal scheduled-due/publish endpoints are a separate scheduled-content publication feature, not an outbox dispatcher.
- W04 `wrangler.jsonc` declares one Queue consumer: `luckread-auth013-account-state-projection`; W04 queue handler processes AUTH-013 account-state events only. W04 has W03/W05 service bindings for request-time feed reads, not a content-outbox consumer.
- W05 manifest has a one-minute notification-push Workflow and Cron; W05 runtime schedules/drains notification push work. No W03 content-outbox binding/consumer or comment-anonymization event handler was located.
- W06 manifest has AUTH-013 Queue consumer and one-minute Cron; its scheduled handler drains W06 moderation decision outbox to W03. This is the moderation-decision → W03 state-transition direction, not the W03 general lifecycle outbox → W04/W05 projection direction.
- W10 manifest/entry currently expose membership-renewal Workflow and W07 binding; no W03 lifecycle event consumer was found.
- Repository-wide source search for `listPendingContent`, `claimContentOutbox`, `content.outbox`, `content.deleted queue`, and updates acknowledging `content_outbox_events.published_at` found no executable general dispatcher/consumer. The persistence contract defines published_at, but reviewed runtime code has no corresponding claim/lease/retry/DLQ/replay/ack path.
- Result: AUD-LIFECYCLE-001 is now a high-confidence repository-source implementation gap candidate, not merely an unsearched possibility. Production impact remains conditional until external Cloudflare resources or a separately deployed Neon consumer are checked. Do not claim that a live resource is absent based only on repository manifests.

### App stale-content surface cross-check — correction to Phase 10 provisional note
- W05 Favorite List returns actor-scoped favorite target IDs; its SQL adapter itself does not join W03 state. However, W01 `/api/v1/interactions/bookmarks?list=true` immediately sends those IDs to W03 `/internal/content/bookmarked-items`, which calls `listPublishedContentsByIds` and returns only canonical PUBLISHED content. Therefore the earlier Phase 10 note that App Favorite List W03 hydration remained unverified is now resolved at source level; no finding is raised for stale deleted/unpublished bookmark rows on this route.
- App `bookmarks.tsx` additionally checks the W05-backed favorite status for the current viewer before removing rows whose bookmark status is no longer true, and scopes/aborts requests on account change.
- App profile liked-content screen fetches each canonical W03 detail, skips 403/404/410 and rejects any record whose state is not PUBLISHED. Profile replies follow the same canonical detail/state check before display. These source paths provide defense-in-depth for stale social references.
- This proves the inspected App/W01 request paths' intended filtering logic only; it does not prove runtime behavior or that every alternate surface/cache is covered.

### Findings and disposition
- `AUD-LIFECYCLE-001` remains P1 VERIFYING, upgraded in evidence quality: transactional W03 outbox generation exists, but no matching general dispatcher/producer/consumer/acknowledgement implementation was located in the complete reviewed repository paths and worker manifests. External infrastructure remains to be ruled out before final production classification.
- `AUD-LIFECYCLE-005` remains P2 VERIFYING: no W05 comment anonymization handler for content deletion was located; W05 notification push Cron is unrelated.
- No new finding for bookmark/favorite stale list behavior: W01 canonical W03 PUBLISHED hydration was located and closes that specific source question.
- App liked-content and reply surfaces revalidate W03 detail state before display. No new defect asserted.
- Other prior findings retain statuses. No tests executed; no code changed; no production data or deployed resource inventory accessed; no PR merged.

### Required closure
1. Identify the authoritative owner and deployed runtime for W03 outbox draining. If intentionally external, add an admitted architecture/operations contract with resource identifiers, ownership, SLO and failure/replay procedures.
2. If repository-owned, implement bounded claiming/lease, ordered aggregate-version delivery, schema-versioned envelope, idempotent destination inbox, retries/backoff, DLQ/replay, poison-event handling and published_at/ack semantics.
3. Route event side effects explicitly: W04 feed/search, W05 comment anonymization and applicable notifications/cache invalidation; distinguish content lifecycle from moderation and account-state events.
4. Demonstrate create/update/publish/unpublish/archive/delete/restore and relationship events through each destination, including duplicate delivery, out-of-order versions, transient outage, permanent failure and replay.
5. Verify all App and H5 content-derived lists/caches at current SHA; retain the already evidenced bookmark and profile-liked/reply canonical filters.

## 18. Phase 12 — canonical read-side convergence and public detail cache bound (2026-11-29)

### Baseline and coverage
- Rechecked main at SHA `1a61ce5b561dc2d52c53ef5ab21225bc41d3d522`; PR #2381 head at start of this phase was `3b0ed1943880450d983d4ddf4cf9b04d04193cd7`.
- PR #2381 remained open/unmerged and mergeable. Both `Mapping 0 Structural Gate` and `Contract Admission CI` completed successfully for that PR head. This is documentation admission CI, not App/Workers runtime verification.
- Compared current main to the audit branch: main is 2 commits ahead and the branch is 19 commits ahead, with merge base still `f0c20d6c61a31038023b749c8c849626afb61bb5`. No rebase, merge or source modification was performed.
- Reviewed current W03 canonical detail/list/search/following-feed/context read adapters, W04 search/following orchestration, W05 Profile Replies/Likes and comment list routes, W01 public detail reader/cache, content mutation/state API routes and App home-feed request lifecycle.

### Canonical read-side checks
- W03 public content list and search SQL both require `state = 'PUBLISHED'`; following-feed SQL also requires `state = 'PUBLISHED'`. These are direct PostgreSQL canonical reads, not stale W04 search/feed materialized projections.
- W03 published-content-by-IDs (used by bookmark hydration) filters `PUBLISHED`; W03 published social-context single/batch reads also filter `PUBLISHED`.
- W05 Profile Replies/Likes read candidate relationship rows, then batch-resolve their parent content IDs through W03 published social context. Missing/unpublished/deleted parents are omitted. Profile Replies additionally applies profile visibility and profile↔content-owner block checks; Profile Likes additionally applies bidirectional block and viewer mute filtering.
- W05 comment GET obtains W03 published social context before querying the W05 comment list. Comment create/update/delete also re-check current published parent context. Thus ordinary comment reads/mutations fail closed when the parent is no longer published.
- W03 public detail SQL allows `PUBLISHED OR owner_user_id = principalUserId`; anonymous users receive only PUBLISHED rows, while an owner can retrieve their own DELETED/ARCHIVED/other non-PUBLISHED row. This reconfirms the source condition behind `AUD-LIFECYCLE-003`, but does not settle whether the owner-facing creator lifecycle list/detail is intended to be the contract's recycle-bin surface. `docs/306` says soft-deleted records are unavailable through ordinary APIs and only accessible through recycle-bin/restore interfaces; `docs/73` explicitly allows Deleted/Recoverable content views and a restore flow. Keep this finding VERIFYING pending explicit route/product-contract reconciliation; it is not a cross-account disclosure.
- W01 App home feed uses `cache: 'no-store'`, aborts superseded requests and guards state updates with a request-generation token. This phase found no additional stale App feed-cache defect. App local like/bookmark relationship snapshots are not canonical content-body caches and should not be conflated with feed/detail content caches.

### W01 public detail cache and invalidation
- Anonymous detail reads use `cachedPublicGet(..., 'content-detail', ..., 30)`; authenticated requests bypass shared public cache.
- Cache keys for `content-detail` contain no generation marker. `invalidatePublicContentDetail` delegates to `invalidatePublicRoute`, which deletes the exact key from the current Cache API instance; deletion is best-effort and the code explicitly relies on expiry/eviction if cache storage is unavailable.
- W01 public content DELETE and state-transition routes call detail/list/comments/visibility/relationships/threads invalidators after successful W03 mutation. The Creator API aliases have corresponding invalidation calls. Thus a mutation-to-W01 invalidation call path exists; this narrows the earlier broad uncertainty.
- The content detail reader still sets a 30-second TTL, while `docs/306` §4 requires content-delete cache invalidation within 10 seconds. The existing `CC-1.1` explicitly documents that Cache API generation invalidation is locality-scoped, not a global cross-colo purge; that decision covers the content-list generation mechanism and does not establish a global content-detail purge. Cache API invalidation is best-effort, so the repository does not demonstrate the ≤10-second bound for every serving locality.
- The 30-second detail TTL is not by itself proof of a live stale response: local invalidation may remove the current POP key immediately. It is a contract-bound/evidence gap for remote POPs or invalidation failures, not a demonstrated production incident.

### Findings and disposition
- New `AUD-LIFECYCLE-006` P2 VERIFYING: public detail cache TTL is 30 seconds versus the canonical deletion contract's ≤10-second cache bound; current detail invalidation is a best-effort local Cache API key deletion, with no cross-colo invalidation evidence in the reviewed source. Required closure is either a contract-approved TTL adjustment or multi-POP runtime evidence.
- `AUD-LIFECYCLE-001` remains P1 VERIFYING. Primary list/search/following/profile/comment reads inspected here query W03 canonical PostgreSQL state or revalidate through W03, so do not claim these surfaces all depend on the missing lifecycle dispatcher. The unresolved dispatcher remains relevant to declared async side effects such as search/feed indexing, follower notifications and comment anonymization; the contract currently declares these effects, while primary query paths are canonical reads.
- `AUD-LIFECYCLE-003` remains P2 VERIFYING with an explicit cross-document ambiguity note (`docs/306` versus `docs/73`); source confirms owner access to non-PUBLISHED detail but no cross-user exposure.
- `AUD-LIFECYCLE-005` remains P2 VERIFYING; parent-content public comment visibility is enforced, but that is not proof of at-rest comment anonymization.
- No new App stale-content finding was raised. No tests were executed, no production Cache API/Cloudflare POP/Neon state was inspected, no source code changed, and no PR was merged.

### Required closure evidence
1. Run warmed anonymous content-detail cache tests for PUBLISHED→UNPUBLISHED, PUBLISHED→DELETED, ARCHIVED and RESTORED transitions from at least two geographically distinct POPs; capture response age/cache status and maximum stale interval.
2. Reconcile `docs/306` ≤10s cache bound with the 30s public detail TTL and `CC-1.1` locality-scoped invalidation decision. Do not silently treat the list-cache Change Control as proof for detail cache.
3. Resolve whether owner GET of DELETED detail is forbidden on ordinary detail routes or explicitly admitted as a recycle-bin/read-for-restore surface; align W03 route, Personal Content Space API and UI accordingly.
4. Continue to trace/implement W03 lifecycle outbox dispatch for declared asynchronous side effects, separately from canonical read-time filtering.
5. Trace W05 content-deletion comment anonymization and its approved retention/legal-hold rules; public filtering alone is insufficient.

## 19. Phase 13 — restore-window enforcement, deletion metadata, and comment anonymization (2026-11-29)

### Baseline
- Main SHA reviewed: `1a61ce5b561dc2d52c53ef5ab21225bc41d3d522`. PR #2381 remained open and unmerged at the phase start; no source files were changed.
- Reviewed the canonical content state machine, deletion/retention contract, W01 Creator Center state route/UI, W03 state-transition and delete runtime, PostgreSQL mutation store/schema/triggers, W03 runtime tests, W05 comment mutation/list stores and Neon social schema.

### Restore-window enforcement
- `contracts/state-machines/content.json` requires DELETED→RESTORED to satisfy `within_restore_window`; `docs/306` §5 specifies a default 30-day content restore window and restoration to draft, never direct republishing.
- W01 CreatorContentList exposes a DELETED filter and a Restore action. It submits `to: RESTORED` through the generic Creator `/state` route; W01 forwards the state transition to W03 and invalidates the relevant public caches on success.
- W03 `canTransitionContentState` returns true for DELETED→RESTORED based on state, actor kind and ownership. `transitionContentState` rechecks owner, ETag and legal state transition but contains no restore-age/window calculation and does not consume a restore-window policy input.
- W03 `deleteContent` records the deletion instant only as the mutation's `deletedAt`/database `updated_at`; the content row has no dedicated `deleted_at`. The schema has no `deleted_by` or `delete_reason` columns. The delete API accepts no reason. This independently reconfirms AUD-LIFECYCLE-004.
- The current unit test asserts `canTransitionContentState('DELETED','RESTORED','CREATOR',true) === true`; no before/at/after 30-day boundary test was located. Tests were not executed.
- Finding AUD-LIFECYCLE-007 P1 VERIFYING records the missing restore-window enforcement. Do not claim a real expired item has been restored; runtime state and production data were not inspected.

### Comment anonymization
- The W03 content state machine declares `comment.anonymize` for DELETED content. W03 lifecycle outbox rows are created transactionally, but the general dispatcher/consumer remains unlocated (AUD-LIFECYCLE-001).
- W05 comment schema requires `author_user_id` and `body`; `AUTHOR_DELETED` is produced by an author-initiated comment deletion path and retains the row/body/author columns. That is not the content-deletion or account-deletion anonymization workflow required by `docs/306`.
- W05 comment GET and mutation paths verify parent content is currently PUBLISHED, so the public comment surface is hidden when the parent is no longer published. This is visibility filtering, not at-rest anonymization.
- AUD-LIFECYCLE-005 remains P2 VERIFYING with stronger source evidence; legal-hold and approved pseudonymization policy remain unresolved.

### Event contract mismatch
- W03 `w03_contents_after_update_outbox` emits `content.deleted` for new state DELETED and generic `content.state_changed` for every other update where state changes. The payload includes `fromState` and `toState`.
- The canonical state machine specifies named transition events including `content.restored`, `content.unpublished`, `content.archived`, and `content.reverted_to_draft`. The current trigger therefore does not emit those exact names. A generic consumer could theoretically route by payload state, but that compatibility is not contracted or proven.
- AUD-LIFECYCLE-008 P2 VERIFYING records this event-taxonomy mismatch pending an explicit contract decision and consumer tests.

### Finding and ledger hygiene
- AUD-LIFECYCLE-001 remains P1 VERIFYING: outbox event creation is present, general dispatch/consumer remains unlocated; primary read paths already checked use canonical W03 state and must not be misreported as universally stale.
- AUD-LIFECYCLE-002 remains P2 VERIFYING for broader retention/legal hold/media/R2/backup/purge closure; restore-window gap is tracked separately as AUD-LIFECYCLE-007.
- AUD-LIFECYCLE-004 remains P2 VERIFYING for missing deleted_at/deleted_by/delete_reason persistence and delete reason API.
- Consolidated duplicate AUD-LIFECYCLE-001, AUD-LIFECYCLE-002 and AUD-LIFECYCLE-005 rows in the ledger to one current row each; preserved the more precise current dispositions.
- No tests executed, no deployed Neon/Cloudflare resources queried, no production content/comments inspected, no source code changed and no PR merged.

### Required closure evidence
1. Define a canonical restore timestamp and immutable deletion actor/reason provenance; persist them in the same transaction as DELETED state and outbox event.
2. Enforce the 30-day restore boundary in W03, not only in UI; test exact cutoff semantics and reject stale or replayed restore requests.
3. Reconcile `content.restored` and other transition-specific event names with W03 outbox trigger output; verify durable delivery, retries and consumers.
4. Define account-deletion and content-deletion comment anonymization separately, including mention records, notification payloads, legal holds, tombstone integrity and irreversible data minimization.
5. Keep owner recycle-bin reads separate from ordinary content detail GET and verify restore-only authorization at every W01/W03 route.

## 20. Phase 14 — social references, media shared-reference protection and deletion side effects (2026-11-29)

### Baseline and scope
- Current main SHA reviewed: `1a61ce5b561dc2d52c53ef5ab21225bc41d3d522`. PR #2381 remained open/unmerged at phase start; audit branch remains documentation-only.
- Reviewed W03 content delete transaction, relationship schema/triggers/mutation store, series/collection membership readers, published-media-reference resolver, W01 media DELETE route/Media collection/R2 configuration/Worker manifest and media lifecycle E2E, W05 social schema, notification enqueue/push outbox/fanout/delivery stores and W05 Worker manifest, plus docs/306 and media-operation policy.
- Source/configuration review only. No W05/W03/W01 tests were run, no deployed Cloudflare resources or Neon rows were queried, and no R2 object was read/deleted.

### W03 relationship edges and series/collection membership
- W03 content deletion transaction updates only `contents.state='DELETED'`, version, ETag and updated_at; no `DELETE`/`UPDATE` of `content_relationships` occurs in that mutation transaction. The content schema intentionally has no cross-domain foreign keys, so there is no database cascade.
- Active reference/quote relationship reads require both source and target contents to be PUBLISHED, preventing those relationships from appearing in the inspected public relationship read when either endpoint is deleted/unpublished.
- Creator-owned series/collection member read adapters join active membership edges to contents and return the content's current state without filtering DELETED. This is an owner-facing management read; it may be necessary to preserve recoverable membership, and is not treated as a public visibility leak.
- Series/collection delete paths update parent state to DELETED and emit their own transactional outbox events; no member-edge cleanup was located. The reviewed member API remains owner-scoped.
- Disposition: no blanket relationship-cascade finding. Soft deletion is recoverable and may need to preserve thread/series/collection membership for restore. Contract must explicitly state which edges are retained, hidden, revoked or hard-deleted for each content state and permanent-purge stage. Do not revoke all edges at soft delete without that decision.

### W05 social interaction and notification references
- W05 social schema includes likes, favorites, comments, share links, reposts, profile pins, topics, mentions, notifications and push-delivery outbox/delivery rows keyed by content/comment IDs. The reviewed schema has no cross-domain foreign keys to W03 content; no generic content-delete cascade or cleanup handler was located.
- W03 content deletion does not synchronously delete these W05 rows. Primary App bookmark/profile-like/reply reads previously reviewed revalidate through W03 and hide non-PUBLISHED parent content. This is a visibility safeguard, not proof of at-rest cleanup.
- docs/306 §3 is specifically the USER DELETION matrix: Like/Favorite hard deletion and Notification immediate deletion apply to user deletion, not automatically to soft deletion of one content item. docs/306 §4 content-deletion matrix expressly specifies media reference handling, comments, feed/search and cache, but does not define disposition of likes/favorites/reposts/mentions/notifications for a single deleted content item.
- W05 notification enqueue inserts an inbox notification and an associated push-outbox row transactionally. The push worker claim/send path reads notification target_type/target_id and builds a generic push message; it does not revalidate W03 content state before delivery. W05 wrangler currently sets `PUSH_DELIVERY_ENABLED` to `false`, so no live delivery is claimed. Historical inbox/push disposition after content deletion remains a contract decision; do not equate it with user-deletion notification erasure.
- Disposition: no automatic hard-delete finding for social interaction rows. Add an explicit contract decision for content soft-delete, restore, permanent purge and user deletion separately, including pending push cancellation and notification deep-link unavailable behavior.

### Media shared-reference deletion — new gap
- W03 content stores body_ref, cover_ref and media_refs_json as opaque references. Its published-media resolver checks currently PUBLISHED post references and protects shared URLs when any member-only content references the same object; delivery fails closed when no published reference exists.
- W01 `/api/v1/media/{mediaId}` DELETE checks Idempotency-Key and write rate limit, then delegates directly to Payload DELETE. The Media collection's delete access checks record ownership. The reviewed route and collection do not call W03's published-reference resolver, inspect retained/non-published references, or define a shared-reference guard before deletion.
- W01 Worker manifest has R2 and W03 service bindings but no `media_retention_delete` queue producer/binding. No media-specific retention/deletion event publisher was found in the route or collection hooks.
- `contracts/api/media-operation-policy.v1.json` marks `deleteMedia` status MISSING and requires owner authorization, soft-delete/retention, delivery revocation, asynchronous object deletion, audit, and exactly one bounded `media_retention_delete` task. `docs/306` §4 says referenced Media must be retained and explicitly forbids cascading hard deletion of referenced assets.
- The current media lifecycle E2E uploads a synthetic asset that is explicitly not attached to published content, then checks owner library/detail disappearance after DELETE. It does not test a media object shared by two contents, preserve one published reference while another content is deleted, inspect R2 object bytes after deletion, or exercise legal hold/retention.
- New `AUD-MEDIA-003` P2 VERIFYING records the missing repository-evidenced reference/retention guard and queue path. This is a contract implementation gap candidate, not proof that Payload R2 deletion physically removes a referenced object in production.
- Existing `AUD-MEDIA-002` remains P3 VERIFYING for physical R2 deletion evidence only; updated to avoid conflating physical erasure evidence with shared-reference protection.

### Findings and boundaries
- `AUD-LIFECYCLE-001` remains P1 VERIFYING: no general W03 lifecycle dispatcher found. This is the missing bridge for future W05 anonymization/notification and media/relationship derived-data cleanup, but each destination must have a separately owned consumer contract.
- `AUD-LIFECYCLE-005` remains P2 VERIFYING: content deletion requires comment anonymization, but no W03→W05 handler located.
- No new finding was raised for retained likes/favorites/reposts/mentions/notifications because docs/306's relevant relationship-erasure rules are user-deletion-specific and content-deletion disposition is not sufficiently specified. No broad cascade is recommended.
- No tests executed, no production state inspected, no R2 object manipulated, no source code changed and no PR merged.

### Required closure evidence
1. Define a state-by-state content relationship matrix for reference/quote/thread/series/collection edges across soft delete, restore, permanent purge and target deletion; preserve recoverable edges where required.
2. Define W05 interaction and notification disposition for content deletion separately from user deletion; decide whether historical inbox rows remain, pending pushes cancel, and deep links degrade safely.
3. Implement and admit media DELETE reference checks against all retained content scopes, not only current public references; define retention/legal hold and asynchronous R2 deletion ownership.
4. Test a single R2 asset referenced by two contents, delete one content, and prove the remaining published content still delivers; then remove the final reference and verify policy-approved deletion/revocation.
5. Expand media E2E to verify R2 object existence/absence, owner/non-owner behavior, shared references, idempotent retry, cache/CDN invalidation and audit trail.

## 21. Phase 15 — account deletion and cross-domain erasure lifecycle (2026-11-29)

### Baseline and reviewed paths
- Current main SHA: `1a61ce5b561dc2d52c53ef5ab21225bc41d3d522`. PR #2381 was open and unmerged at phase start; this phase changed only the two audit documents.
- Reviewed `docs/160`, `docs/306`, AUTH-015 reconciliation and W08/W10 ownership change control; W02 account state transition and AUTH-015 lifecycle PostgreSQL code/migrations/Worker entry/manifest; W01 account-state route and Users collection; W04 AUTH-013 projection consumer; W06 account-state audit consumer; W10 README/index/schema/manifest; W05 social schema and push runtime/manifest; W07 subscription entry/runtime.
- Source/configuration review only. No local PostgreSQL rehearsal, test suite, deployed Cloudflare resource, Neon row, push endpoint, subscription, R2 object, or user record was queried or mutated.

### Account request/cancel/execution status
- AUTH-015 is explicitly `BLOCKED_NOT_GREEN` and `implementationAuthorized: false`; B01 `workerRefs`, `testRefs` and `evidenceRefs` are empty in the reconciliation record. Dedicated `requestAccountDeletion` and `cancelAccountDeletion` operations remain `MISSING` in `contracts/api/user-account-operation-policy.v1.json`.
- W02 `src/neon/auth015-account-lifecycle-postgres.ts` exports request/cancel/advance/complete/reactivation persistence functions, but its module comment explicitly says it is a test-only PostgreSQL adapter, not imported by deployed W02, and public APIs, reauthentication, request idempotency, deletion execution and cross-domain cleanup remain outside the slice.
- The adapter contains 15-day cooling-off and 30-day reactivation checks and records account state + publication journal transactionally. This is source capability in a test-only module, not deployed workflow evidence.
- W02 deployed entry composes the generic Neon account-state transition store and scheduled publication of existing account-state journals. Its one-minute cron publishes account-state events to AUTH013 queues; no AUTH-015 deletion progression job is wired. The generic transition store supports self-service transitions as well as moderator/admin transitions, so it can express `ACTIVE -> DELETION_REQUESTED`; however, it is not the dedicated request/cancel API and its state update does not persist AUTH-015 lifecycle timestamps. This atomicity gap is tracked as `AUD-ACCOUNT-004`.
- W10 README and index state that execution tables are schema-only and W10 does not yet read/write them at runtime. Current W10 workflow is membership renewal; no account deletion task handler/queue/workflow was located. W08/W10 ownership change control explicitly says no deletion runtime is authorized by that documentary reconciliation.
- W01 Users Collection delete access is admin-only; this is not a user self-service deletion workflow. AUTH-015 reconciliation also says Payload Users does not establish account-state fields or a lifecycle handler.
- New `AUD-ACCOUNT-001` P1 VERIFYING records the absence of an admitted production request/cancel/progression workflow. Do not claim that a user can currently complete the contracted deletion journey.

### Side-effect chain and what is actually implemented
- W02 AUTH-015 test-only persistence helper deletes Better Auth session rows when the transition enters `DELETION_PENDING` or `DELETED`. The account-state event journal is durable and the W02 scheduled publisher is present.
- W04 has an AUTH-013 queue consumer that validates the W02 account-state event and writes a derived account-state projection; states FROZEN/SUSPENDED/BANNED/DELETION_PENDING/DELETED become `PURGED`/deindexed in that projection. This is a derived account eligibility/deindex projection, not physical erasure of W03/W05/W07 data.
- W06 has an AUTH-013 consumer that persists an account-state audit event. This is audit persistence, not cross-domain cleanup.
- AUTH-015 reconciliation §11 explicitly requires DELETION_PENDING to invalidate tokens, terminate sessions, hide content/comments, stop subscription renewals and notifications, and remove feed/search entries; DELETED requires full retention/deletion handling. It requires controlled re-login and restoration/re-indexing on reactivation.
- In reviewed current Worker entry/manifests, no AUTH-015 event consumer was found for W03 content author anonymization/content scope, W05 social graph/comments/notifications, W07 subscription cancellation/renewal stop, or W09 push endpoint cleanup. W05's own push workflow is scheduled independently and currently configured `PUSH_DELIVERY_ENABLED=false`; that flag is not a substitute for a durable account-deletion cancellation path.
- docs/306 §3 specifies user-deletion treatment: published content author anonymization unless full-content deletion is requested; draft/revisions hard deletion; comments anonymized; Likes/Favorites and Follow removed after cooling-off; Block/Mute immediately cleared; referenced media retained and unreferenced media eventually removed; notifications immediately removed; AuditEvent/Report/Appeal retained; subscriptions terminated; Wallet/Ledger retained; OrgMembership removed; IP transferred or dissolved. The reviewed account lifecycle runtime does not execute this entity matrix.
- New `AUD-ACCOUNT-002` P1 VERIFYING records the missing cross-domain side-effect execution chain. It is not an assertion that data currently leaks or that all target records have been physically retained incorrectly.

### Lifecycle policy/persistence gap
- Global `docs/160` requires durable delete operation tracking, scope/dependency evaluation, legal hold checks, lifecycle policy version, tombstone, per-domain propagation, retry/replay handling, verification and completion evidence. Required lifecycle record includes retentionClass, retentionUntil, deletedAt and legalHoldRef where applicable.
- AUTH-015 migration `0005_auth_015_lifecycle_windows.sql` adds only `deletion_requested_at` and `deleted_at` to the Better Auth user row. It does not add an operation/dependency progress record, retention class/deadline, legal-hold linkage or policy version.
- The test-only W02 lifecycle helper checks trusted server timestamps and fixed windows but does not evaluate legal hold, active settlement/transaction blockers, or a per-domain dependency/completion plan. AUTH-015 reconciliation lists eligibility/legal-hold and retention linkage as not established.
- New `AUD-ACCOUNT-003` P2 VERIFYING records missing lifecycle policy inputs and completion tracking. Do not infer that no Legal Hold exists anywhere; only the reviewed AUTH-015 path has no admitted hold input.

### Findings and non-claims
- `AUD-ACCOUNT-001` P1 VERIFYING: production request/cancel/progression path not admitted; persistence helpers are test-only.
- `AUD-ACCOUNT-002` P1 VERIFYING: session invalidation, W04 deindex projection and W06 audit are partial; required W03/W05/W07/W09 side effects lack located AUTH-015 consumers.
- `AUD-ACCOUNT-003` P2 VERIFYING: account lifecycle record lacks admitted legal-hold/retention/dependency/completion linkage.
- Existing `AUD-LIFECYCLE-001` and `AUD-LIFECYCLE-005` remain separate: W03 content outbox dispatch and single-content comment anonymization; account-deletion cross-domain fanout is not a duplicate because it has a distinct source event and user-deletion matrix.
- No tests executed, no test-only rehearsal executed, no production user/account state queried, no deployed Worker/Queue/Workflow inspected, no source code changed and no PR merged.

### Required closure evidence
1. Complete AUTH-015 Feature→Capability→API/DTO→Entity/Field→Worker/Queue/Workflow→Event→Test→Evidence admission; implement reauth, self-scope, idempotency, legal hold and cooling-off semantics.
2. Wire W02 authoritative request/cancel/progression and event publication; W10 executes only admitted job metadata/orchestration and never writes W02/W03/W05/W07 business facts.
3. Build per-domain consumers: W03 content author anonymization/optional full content purge; W05 comments/social edges/notifications/push cancellation; W07 renewal stop/subscription termination; W09 endpoint revocation; W01/W03 media retention; IP/Org ownership transfer; finance/audit/legal retention.
4. Define DELETION_PENDING, DELETED, REACTIVATED outcomes separately; cancellation before cooling-off must restore service safely, and reactivation must not resurrect deleted credentials or bypass re-login.
5. Prove Legal Hold blocks purge, financial/legal/audit retention is preserved, every task is idempotent/retryable/reconcilable, and final deletion completion is not declared until all required domain acknowledgements are verified.

## 22. Phase 16 — generic account-state route vs AUTH-015 timestamp atomicity (2026-11-29)

### Correction to Phase 15
- Re-read the production W02 Neon composition and account-state transition adapter at current main SHA. The prior Phase 15 wording that described the generic transition path as moderator/admin-only was inaccurate: `applyModeratorAccountStateTransitionPostgres` is the actual production store implementation and it supports both self-service and moderator/admin actors. `authorizeSelfServiceAction` explicitly permits a self-owned transition when the canonical rule is `actor=user` and `permission=null`, provided no precondition/approval is declared.
- The canonical account state machine defines `ACTIVE -> DELETION_REQUESTED` with `actor=user`, `permission=null`, and no precondition. W01 `/users/{userId}/account-state` resolves the current Better Auth principal, requires If-Match and calls W02 `transitionAccountState`; W02 runtime composes `createPostgresAccountStateTransitionStore` which calls `applyModeratorAccountStateTransitionPostgres`.
- The production generic PostgreSQL transition updates only `account_state`, `account_state_version`, and `updated_at`, then writes AUTH-013 publication journal. It does not update `deletion_requested_at` or `deleted_at`. It does not implement the dedicated AUTH-015 reauthentication, idempotency receipt, legal-hold/eligibility checks, or 15-day cooling-off decision.
- The separate `auth015-account-lifecycle-postgres.ts` does persist lifecycle timestamps atomically and contains exact 15-day/30-day checks, but its own module comment explicitly says test-only and not imported by deployed W02. Its dedicated progress functions require a valid `deletion_requested_at` and fail closed when missing.
- Therefore the generic production route can move an account into `DELETION_REQUESTED` without creating the timestamp required by the AUTH-015 lifecycle path. This is a source-level stuck-lifecycle/incomplete atomicity risk; no production account rows were queried, so no occurrence is claimed.

### New finding
- `AUD-ACCOUNT-004` P1 VERIFYING: generic W01/W02 self-service state transition can set `DELETION_REQUESTED` without `deletion_requested_at`, while dedicated AUTH-015 progression is test-only and fails closed on missing timestamp. Closure requires routing lifecycle transitions through one atomic W02 command or rejecting AUTH-015 transitions on the generic route, with current-runtime boundary/concurrency tests.

### Finding corrections
- `AUD-ACCOUNT-001` remains P1 VERIFYING for missing dedicated request/cancel and scheduled progression; it now acknowledges the generic first state transition exists but is not a complete AUTH-015 workflow.
- Phase 15's inaccurate implication that the generic transition adapter is moderator/admin-only is corrected. The production adapter supports self-service transitions, but does not atomically persist AUTH-015 timestamps or implement dedicated reauthentication/idempotency/legal-hold policy.
- `AUD-ACCOUNT-002` and `AUD-ACCOUNT-003` remain unchanged: cross-domain side-effect chain and lifecycle policy/dependency/hold tracking remain unadmitted.

### Verification boundary
- Reviewed current main SHA `1a61ce5b561dc2d52c53ef5ab21225bc41d3d522`. This was source-level inspection only. No tests or Neon rehearsal were executed; no production account rows, queues, or deployed resources were queried; no source code changed and no PR was merged.
- PR #2381 remained open/unmerged at phase start; this phase updates audit documentation only.

### Required closure evidence
1. Add a guard preventing generic account-state transition from entering AUTH-015 states unless the dedicated lifecycle transaction is invoked.
2. Ensure the dedicated command persists account_state, version, deletion timestamps, idempotency result and event journal atomically.
3. Test that ACTIVE→DELETION_REQUESTED always creates a canonical timestamp; test that missing timestamp cannot be created by generic route; test exact cooling-off boundaries, cancellation, duplicate requests and concurrent retries.
4. Verify W02 production composition imports the admitted lifecycle store and W02 scheduled progression invokes only authorized, idempotent lifecycle jobs.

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

## 24. Phase 18 — organization, creator and IP ownership continuity on account deletion (2026-11-29)

### Baseline and reviewed evidence
- Current main source baseline: 1a61ce5b561dc2d52c53ef5ab21225bc41d3d522 (the default-branch code-search results resolve to this commit). Audit PR #2381 remained open/unmerged at head b4e20382ae3fc3db510407583a40c02ed3c2b30a; the PR combined-status endpoint returned no status entries, while two associated workflow runs (Mapping 0 Structural Gate and Contract Admission CI) were completed successfully. Those are documentation/contract checks, not runtime tests.
- Reviewed Organization/IP principal contract docs/304, IP asset lifecycle contract docs/219, deletion matrix docs/306, organization members API contract, ORG/CREATOR real-evidence reconciliation, W08 README/manifest and the W01 component named CreatorContentOrganizationMembers.tsx; performed exact repository code searches for OrgMembership, organization transfer, creator transfer and IP principal transfer.
- docs/306 requires OrgMembership removal and IP transfer or dissolution on account deletion. docs/304 distinguishes User from Organization legal person; defines Organization, OrgMembership, OrgInvitation, IP Principal, RightsHolder and Licensor as separate concepts; requires at least one active organization owner; and requires IP principal transfer with both-party confirmation, cooling-off period, no unsettled transactions and audit. It explicitly keeps content Attribution unchanged by IP principal transfer and separates RightsHolder/Licensor from IP member roles.
- docs/219 separately requires rights-change detection, material-change impact assessment, revalidation, expiry/revocation enforcement and immutable IP/Rights/Agreement/License/Settlement snapshots. Account deletion therefore cannot equate deletion of a User identity with deletion or reassignment of the legal rights-holder or commercial license record.
- The machine-readable organization members API is marked CONTRACT_COMPLETE_IMPLEMENTATION_PENDING; it specifies list/invite/remove/role operations and audit/tenant-isolation/idempotency/optimistic-lock/security-E2E evidence requirements. The ORG-001..007 / CREATOR-001..007 reconciliation marks every feature UNRESOLVED and BLOCKED_NOT_GREEN; ORG-007 specifically lacks an admitted approval/ownership/administrator-transfer lifecycle, authorization, audit, recovery and executed security evidence. It explicitly says no runtime/Worker implementation is authorized by that record.
- W08 README identifies W08 as Creator/Organization owner and W02 as identity/account/role-assignment authority, but says the W08 policy evaluator has no admitted public route or cross-Worker transport and is not production-integrated. It also states W08 policy evaluation does not replace the owning Worker's resource ownership, entitlement, workflow, lifecycle or business-state checks. This means the presence of CASL tests or ip_principal permission catalog entries is not evidence of production IP/organization ownership transfer.
- A tempting UI filename, workers/W01-payload/src/app/(payload)/v1beta/CreatorContentOrganizationMembers.tsx, is not an organization-membership screen: the inspected implementation adds/removes/reorders published content via contentId against series/collection member endpoints. It must not be counted as OrgMembership runtime evidence.

### Finding
- New AUD-ACCOUNT-008 P1 VERIFYING: account deletion does not have an admitted Organization/Creator/IP ownership continuity workflow. This is a contract/runtime admission and evidence gap. It does not prove any production organization/IP is currently ownerless, nor prove any real rights or assets have been lost.
- This is distinct from AUD-ACCOUNT-002: AUD-ACCOUNT-002 tracks the broad AUTH-015 fan-out and domain side effects; AUD-ACCOUNT-008 isolates legal-person/creator/IP ownership, successor acceptance and rights-holder continuity so it cannot be accidentally closed by generic relationship cleanup.
- No separate finding is raised for an already-orphaned asset, a lost license, or a broken rights renewal because no production records/provider state were inspected.

### Required closure evidence
1. At deletion admission, freeze new organization/IP/creator ownership mutations and enumerate all affected legal and operational assets, including organizations, creator bindings/delegations, IP principals/co-owners, RightsHolder/Licensor references, active licenses, content/media ownership and unsettled commercial artifacts.
2. Require validated successor legal identity/authority, successor acceptance, any required platform review, and a versioned approval decision before ownership transfer. A deleting User cannot nominate an unverified successor or self-approve a transfer.
3. Enforce the last-active-organization-owner invariant transactionally: sole-owner removal/deletion must fail closed until successor transfer or governed dissolution is completed. Multi-organization membership must be processed per organization scope.
4. Keep Organization legal identity, IP principal, RightsHolder, Licensor, creator identity, content Attribution and account identity distinct. Anonymizing an author's personal account must not rewrite the rights-holder, licensee/licensor, organization owner or historical attribution evidence.
5. For IP transfer, enforce both-party confirmation, cooling-off period, dispute/active-license/transaction/settlement blockers and Rights Authority revalidation. Preserve immutable IP version, rights evidence, agreement, license and settlement snapshots; no cascade delete.
6. For organization dissolution, require explicit asset disposition, member removal, outstanding financial settlement and legal retention before terminal state. Preserve contracts, invoices, audit, evidence and historical commercial facts.
7. Store durable, idempotent operation/task IDs, precondition versions, old/new owner, actor, approvals, reason, effective time, evidence references, correlation/causation IDs, audit trail, retry/DLQ/replay and recovery/rollback policy. W02 authorizes account state; W08 owns org/creator domain; IP/Rights/Commerce authorities own their facts; W10 may coordinate only admitted tasks and may not write domain facts.
8. Execute current-SHA tests for sole-owner deletion, multiple organizations, last-owner concurrency, pending invitations, creator delegates, co-owned/authorized IP, disputed/expired rights, active license/order/settlement, successor rejection, replay and partial failure. Completion must wait for every domain-owned acknowledgement.

### Verification boundary
- Source and contract review only. No tests executed, no production Neon/D1 rows, organization/creator/IP records, licenses, provider mandates, settlement state, Cloudflare resources or deployed W08/W10 transports queried. No source code changed and no PR merged.
- Main source baseline 1a61ce5b561dc2d52c53ef5ab21225bc41d3d522; audit documentation is being updated on the existing PR branch only.

## 25. Phase 19 — account deletion, content/media references, creator revenue and rights continuity (2026-11-29)

### Baseline and current-branch reconciliation
- Current main SHA: 1a61ce5b561dc2d52c53ef5ab21225bc41d3d522. PR #2381 is open and unmerged at branch head 70389ff99ce7ce47d353f5d0b9b508d8baf0adc2; comparison shows main is ahead of the PR merge base by 2 commits, while the audit branch is 33 commits ahead and 2 behind main. The two main-side commits modify docs/108, docs/110, docs/113 and workers/W07-subscription-commerce/src/order-http-runtime.test.ts; no W01 Media, W03 Content, or W07 production runtime implementation path changed in that delta. PR head combined-status endpoint returned no status entries; Mapping 0 Structural Gate and Contract Admission CI workflow runs completed successfully on the head. These are contract/document checks, not runtime verification.
- Rechecked existing findings before adding anything: AUD-ACCOUNT-002 already tracks missing AUTH-015 fan-out into W03/W05/W07/W09 including content/media retention; AUD-LIFECYCLE-002 tracks retention/legal-hold/reference/purge evidence; AUD-MEDIA-002 tracks unverified physical R2 deletion evidence; AUD-MEDIA-003 tracks the missing reference-protection/retention workflow on direct media deletion; AUD-ACCOUNT-005 tracks W07 renewal-stop integration; AUD-ACCOUNT-008 tracks Organization/IP/Creator rights continuity. No duplicate finding was created in this phase.

### User-account deletion and content attribution
- docs/306 §3 requires published content to remain while its author is anonymized after the cooling-off period unless the user explicitly requests full-content deletion; drafts and revisions are deleted under their specified lifecycle; published comments are anonymized; financial ledger/audit facts remain retained; uploaded media is retained when referenced and only unreferenced media is eligible for deletion after the applicable delay.
- The earlier Phase 15/17 source review remains the current account-deletion execution evidence: W02 has no admitted production AUTH-015 fan-out consumer in W03, and W03's general content lifecycle outbox has no located general dispatcher/consumer. No production author-anonymization operation was located in the reviewed W03 path. This is already represented by AUD-ACCOUNT-001/002 and AUD-LIFECYCLE-001/005; do not duplicate those findings or infer that a real creator's content has been exposed or deleted.
- Content authorship/Attribution must be separated from User identity and IP RightsHolder/Licensor. Removing a personal profile or anonymizing author identity must not rewrite content's historical rights, an Organization's legal identity, an IP principal, or the executed license/settlement snapshot. This also depends on the Phase 18 AUD-ACCOUNT-008 successor/rights-continuity gate.

### Media deletion and shared-reference safety
- W01 public DELETE `/api/v1/media/{mediaId}` requires a non-empty Idempotency-Key and write rate-limit, then constructs the Payload `/api/media/{mediaId}` request and delegates directly to Payload's generated REST_DELETE handler. The route does not itself call W02 principal resolution, W03 reference lookup, a deletion state machine, delivery revocation, a retention task producer, or an audit result recorder.
- Payload `Media` collection restricts delete access to the media owner (`delete: ownsMedia`). Its only collection hook is `beforeChange`, which binds owner and upload-idempotency fields on create and preserves them on update; no `beforeDelete`/reference-protection hook is present in this collection. Owner authorization is therefore evidenced, but shared-reference safety is not.
- W03's `createPostgresPublishedMediaReferenceReadStore` queries only `contents.state = 'PUBLISHED'` and matches `body_ref`, `cover_ref`, or `media_refs_json`. This is a published-access lookup, not a complete retention/reference census across drafts, scheduled, archived, deleted-but-retained, revisions, quoted/reposted/series/collection and other legal-hold scopes. It cannot by itself prove zero references for physical deletion.
- The media operation policy's `deleteMedia` operation remains `status: MISSING`; its declared requirements include resource-owner authorization, soft-delete/retention, delivery revocation, asynchronous object deletion, audit, and one `media_retention_delete` queue task. The current public route's Idempotency-Key presence check is not evidence of a durable idempotency receipt for deletion. Physical R2 deletion remains unverified; no object key was queried.
- These source facts reinforce existing `AUD-MEDIA-003` (P2 VERIFYING), not a new finding: the owner can reach a delete path without repository-demonstrated cross-content reference/retention protection. They also reinforce `AUD-MEDIA-002` (P3 VERIFYING): delivery denial and R2 object-key absence have not been verified. The account-deletion fan-out gap remains `AUD-ACCOUNT-002`; do not create duplicate media/account findings.
- Required closure: enumerate references across all retained scopes; preserve any asset with a live/retained/legal-hold reference; soft-delete and revoke delivery first; create durable idempotent deletion operation and audit; enqueue bounded R2 deletion only after an authoritative zero-reference decision; verify a shared asset remains available to a second published content after the first content is deleted, then verify final deletion after the last reference and hold expire.

### Creator earnings, revenue share, payout and settlement
- docs/09 D1 Domain Master assigns `CreatorEarnings`, `RevenueShare`, `PayableReserve`, `SettlementBatch`, `Settlement`, `Payout`, `Wallet` and `LedgerEntry` to the financial authority; ledger entries are immutable and corrections require compensating/reversal entries. docs/306 §3 and ADR-D001 explicitly prohibit deleting wallet/ledger/financial facts as part of user deletion.
- B13-B15 creator-membership-commerce mapping remains `NOT_GREEN`; PAY-009 (MCN revenue split/settlement), PAY-010 (payout/withdrawal provider and ledger mapping), and PAY-011 (settlement lifecycle and financial authority mapping) are each `UNRESOLVED`. Their evidence refs point only to the Blueprint, and the mapping explicitly says no Contract GREEN claim is permitted. No production creator payout/withdrawal/settlement implementation or provider state is therefore claimed by this audit.
- Consequence for account deletion: the future AUTH-015 workflow must preserve already-posted financial facts and open payable/settlement obligations, stop new access/renewal where applicable, and require a finance-owned acknowledgement before completion; it must not erase wallet/ledger entries or treat account anonymization as settlement completion. This is a required contract/verification gate, not evidence that an existing creator balance or payout was lost.
- No new PAY finding is added because the current evidence establishes unresolved feature mapping rather than a production deletion defect. The unresolved PAY-009..011 admission state is retained as a release blocker for any creator/MCN revenue or payout claim.

### Findings disposition
- No new finding ID was added in Phase 19. Existing findings remain: AUD-ACCOUNT-002 (account deletion domain fan-out), AUD-ACCOUNT-005 (subscription/renewal stop), AUD-ACCOUNT-008 (organization/IP/creator rights continuity), AUD-LIFECYCLE-001/002/005 (outbox, retention and anonymization), AUD-MEDIA-002/003 (R2 physical deletion evidence and missing reference protection).
- No tests executed, no production Neon/D1 data, media object keys, R2 bucket contents, content records, creator balances, payouts, settlements, licenses, provider state or deployed Worker/Queue resources queried. No source code changed and no PR merged.

### Next phase
- Continue with cross-domain account deletion completion/reconciliation: prove per-domain acknowledgement and final completion gates, retries/DLQ/replay, legal-hold precedence, restore/reactivation behavior, and no premature completion when media, content, finance or rights tasks remain unresolved.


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

- Rechecked repository main tip from recent commit listing: `1a61ce5b561dc2d52c53ef5ab21225bc41d3d522`; PR #2381 remains OPEN, unmerged, mergeable. Main SHA is recorded as the audit baseline for this phase.
- Reviewed W02 principal resolution, session-list and session-revoke handlers, session-logout handler, W02 entrypoint routing, W01→W02 client adapter, and both W01/W02 Wrangler service configuration.
- W02 principal resolver derives session through Better Auth, verifies expiry, reconciles persisted account state/role-layer facts through W02-owned store, and fails closed on missing authorization layer. Session list/revoke derives user identity from the session and scopes the store to that user; revocation protects the current session. Logout applies origin validation for cookie requests and fails closed when durable revocation fails.
- W01→W02 uses the private Service Binding. W02 config declares `workers_dev=false`; W01 config has W02_AUTH Service Binding. Some internal handlers explicitly require `X-LuckRead-Caller: W01` and transport version; others rely on the non-public worker/service-binding boundary. These caller-marker headers are not independent cryptographic proof and must never be treated as secure if an internal endpoint is exposed via public routing, an unintended binding, or another caller. Current config/source evidence is consistent with a private binding boundary; deployed routing and binding access were not inspected.
- W02 entrypoint has internal account-transition/principal/authorization endpoints, and review of selected endpoints does not constitute a complete route-by-route audit of every Worker or every resource authorization. The initial W01 source fetch for the entrypoint path failed to resolve, so W01 public-route coverage is partial; searches yielded W01 client adapters and contracts, not exhaustive handler enumeration.
- No new finding ID was added in this phase: existing finding ledger/authorization contracts and phase gates cover broad permission boundary requirements. A comprehensive authorization coverage matrix remains an audit coverage gap, not a confirmed exploit or blanket missing authorization claim.
- Required next verification: enumerate every internal route per Worker and map public exposure, caller binding, session principal, account-state/layer/role, resource ownership and scope, input-controlled identity/authority fields, CSRF/native bearer policy, rate limit, fail-closed behavior, and negative tests. Test forged caller headers against public paths and unintended service-binding routes, cross-user/cross-org/IP resource access, revoked/expired sessions, stale role assignment, account-state changes, and auth-context switching. Inspect deployment configuration/route graph without exposing production secrets.
- No tests executed, no live deployed routes/bindings or database rows queried, no source code changed, and no PR merged. Phase 22 is source/configuration evidence review, not runtime security acceptance.


## Phase 23 — Authorization scope and resource isolation contract/source reconciliation (2026-11-30)

- Baseline: main `1a61ce5b561dc2d52c53ef5ab21225bc41d3d522`; PR #2381 checked open/unmerged. Targeted source search and contracts reconciliation focused on self/own, organization/IP scope, delegation, entitlement, resource ownership and role/layer distinction.
- Canonical contracts require authorization to consider account state, identity, permission, scope, role, entitlement, organization/IP membership, delegation, resource ownership and resource state; client payload must not select/elevate layer or owner scope. Deny-by-default and authenticated-subject derivation are specified. Layer is not equivalent to role.
- AUTH-010 reconciliation states permissions are present on base user role but runtime effective-assignment and self/own scope evidence remain required. W03 selected internal boundary evidence rejects requests missing caller marker/version/correlation or carrying Authorization/Cookie for a delegated W05 caller. This demonstrates a narrow boundary check only, not complete route/resource authorization coverage.
- W08 CASL has CI/source references but its README/reconciliation context previously identified evaluator integration/admission limitations; policy evaluation alone is not proof of ownership/workflow/business-state authorization. Contract matrices and code searches are not full execution evidence.
- This phase found no new source-backed exploit and created no duplicate finding IDs. Scope isolation remains NOT GREEN where runtime route-to-resource ownership and organization/IP/delegation checks are not evidenced; avoid broad claims of universal bypass.
- Required evidence matrix per mutation/read route: actor principal; account state; permission; scope (self/own/org/IP); resource owner; membership/grant status and version; delegation expiry; entitlement; resource lifecycle state; field allowlist; cross-scope deny; revoked/stale authorization; and audit/correlation. Negative tests must include guessed IDs, altered owner/scope fields, inactive memberships, revoked grants, expired delegation, account restrictions and cross-tenant/IP attempts.
- No tests executed, no live data/routes queried, no business source code changed, no PR merged. Phase 23 is contract/source reconciliation, not runtime acceptance.


## Phase 24 — Privacy, cache freshness and stale projection review (2026-11-30)

- Main baseline for selected review: `1a61ce5b561dc2d52c53ef5ab21225bc41d3d522`; PR #2381 remains open and unmerged.
- Reviewed selected W04 search trend Cache API projection, W03 public content list/search PostgreSQL adapter, W04 AUTH-013 projection handler, W01 notification-preference authorization/audit route, and W05 Social entry/rate-key handling.
- Search-trend implementation explicitly limits normalized aggregate terms, rejects numeric-only/identifier-like/punctuation-heavy and long input, bounds term count and retention, hides terms below count threshold, and treats the edge cache as approximate/non-authoritative. The read-modify-write remains non-atomic and POP-local/evictable, already tracked by AUD-W04-001/002; no new finding duplicated.
- W03 selected public-content list/search adapter limits to PUBLISHED and parameterizes query/cursor/limit, but this selected adapter itself does not enforce block/mute or viewer-specific audience filtering. Existing AUD-W03-001/002 remain VERIFYING because filtering may be supplied by other layers; no exposure is asserted without cross-layer evidence.
- AUTH-013 KV projection is version-guarded and deindexes selected restricted account states, but is a projection with stale window and cannot replace authoritative W02 authorization or privacy checks. Existing lifecycle/account projection findings and event consistency gates remain applicable.
- W01 notification-preference route derives principal via cookie-social resolver, calls W08 permission check and requires exact ALLOW response fields/version/layer, then requires durable W06 mutation audit confirmation before delegated W05 mutation. Selected route evidence is not a complete privacy/settings API audit.
- W05 rate-key helper accepts supplied rate key/principal headers at this source location; correctness and spoof-resistance depend on caller boundary and route composition. This excerpt is insufficient to assert exploitability; Phase22 internal-boundary matrix remains a prerequisite.
- No new finding ID created. Risks remain cross-layer coverage and stale-projection validation rather than confirmed leakage. Required validation: cache headers/key scope and no-store on sensitive routes; viewer-aware cache keys; deletion/restriction invalidation; block/mute/audience cross-layer tests; stale AUTH-013 fail-safe behavior under queue delay; forged rate-key/principal header tests on public endpoints; cache POP behavior; query privacy and trend re-identification thresholds.
- No tests executed, no live cache/POP/database/routes queried, no business code changed, and no PR merged. Phase 24 is selected source review, not privacy/security runtime acceptance.


## Phase 25 — Final cross-phase audit closure and remediation readiness (2026-11-30)

- PR #2381 rechecked: open, unmerged, mergeable; only the two audit governance documents are changed. Latest observed head: `4d69254336bb354a20d63e6702dea2b1b69510f5`. Mapping 0 Structural Gate completed SUCCESS; Contract Admission CI was in progress at check time. No merge performed.
- Closure cross-check across phases 19–24 and earlier ledger entries: preserve distinct existing finding IDs and prevent duplicate findings; confirmed source observations are not elevated to live/runtime exploit claims. Areas still blocked/VERIFYING include AUTH-015 lifecycle orchestration and domain fan-out, credentials/push cleanup, org/IP ownership transfer, media retention and physical deletion, event/outbox/compensation delivery, authorization/resource scope, block/mute/audience filtering, feed/search paging and bounded candidate behavior, cache freshness and projection staleness, mobile/device/store evidence, creator payout/settlement mapping.
- Scope integrity: audit covers selected `app/` and `workers/` source plus relevant contracts. Historical 33-round transcripts were not independently recovered in this context; consolidated history remains a recoverable thematic reconstruction, not invented round-by-round proof. Selected source reviews cannot be represented as exhaustive coverage.
- Evidence integrity: tests/build/device/deployed route/production data/Neon/cache/provider state have not been executed or queried in this audit workflow. CI green applies only to the named documentation/mapping gates at the tested head and is not runtime acceptance.
- Remediation readiness criteria: (1) reconcile current main and contracts; (2) establish authoritative route/operation inventory and owner; (3) order remediation by security/privacy/data integrity and dependencies; (4) implement with stable finding IDs; (5) tests for negative, concurrency, idempotency, failure/replay and scope; (6) CI and deployment evidence at exact SHA; (7) controlled runtime verification where authorized; (8) close findings only with evidence; (9) keep unverified/blocked items open; (10) user-controlled PR merge.
- Phase 25 conclusion: no new finding ID and no finding closed merely by audit-document completion. Audit discovery is consolidated into the two documents, but technical remediation and acceptance are separate work. This phase ends the planned 25-phase audit sequence; further work should be remediation execution or targeted evidence gathering, not repetitive audit phases.
- No tests executed, production state queried, source code changed or PR merged.
