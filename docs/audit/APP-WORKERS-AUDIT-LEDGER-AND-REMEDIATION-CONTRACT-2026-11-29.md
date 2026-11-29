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
| AUD-LIFECYCLE-001 | P1 provisional | VERIFYING | Lifecycle mutation → feed/search projection/deindex/cache invalidation delivery and retry/idempotency consistency is not evidenced end-to-end; contract specifies effects, current reviewed source slice does not establish complete consumer delivery. | `workers/W03-content/src/content-runtime.ts`; `workers/W03-content/src/index.ts`; `workers/W04-feed-search/src/index.ts`; `contracts/state-machines/content.json`; `contracts/api/content-operation-policy.v1.json` | Trace authoritative mutation/outbox, consumer routing, projection/index tombstone, cache invalidation and retry/dead-letter; automated integration tests covering publish/unpublish/archive/delete/restore and public list/detail/search/feed stale reads at current SHA. |
| AUD-LIFECYCLE-002 | P2 provisional | VERIFYING | Contract-to-implementation evidence for delete retention, restore-window, media-reference disposition and comment anonymization remains incomplete; state-machine JSON defines effects/soft-delete variants but source evidence reviewed does not yet establish all of them. | Same contract paths plus W03 delete/restore mutation stores | Confirm persistence schema and transactions, retention policy, restore boundary, media deletion/reference policy and comment anonymization; test boundary and rollback cases. |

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
| AUD-LIFECYCLE-001 | P1 provisional | VERIFYING | W03 content outbox dispatch/consumer path for lifecycle events (publish/unpublish/delete/moderation/archive) has not been located in current source evidence. Database transactional event creation exists; downstream propagation is unproven. | W03 mutation store, W03 Neon schema trigger source; W04 index has AUTH-013 account-state consumer but no identified content lifecycle consumer. | Locate canonical consumer/dispatch, destinations, event contract, version/idempotency/retry/DLQ/replay and feed/search/detail/cache projection; run controlled end-to-end evidence. |
| AUD-LIFECYCLE-002 | P2 provisional | VERIFYING | Delete-retention/restore-window/media disposition/comment anonymization not yet traced across persistence and consumer boundaries. | lifecycle contracts and W03 mutation paths | Inspect retention schema and actual mutation APIs, media lifecycle, restore policy and boundary tests. |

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
