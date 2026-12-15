# W05 — Social / Community / Messaging / Notification

Canonical Worker identity: **W05**
Canonical responsibility: **Social / Community / Messaging / Notification**
Primary Tasks: **T11, T12, T13, T14**
Staged Neon source runtime: **D1-02** for W05 social data and **D1-03** for the scoped W09-owned push endpoint registry. The live W05 deployment has not yet been cut over: it still uses the legacy-named Hyperdrive aliases `HYPERDRIVE_D1_02` (`c55183e1cc3446409c9c1075832c6615`) and `HYPERDRIVE_D1_03` (`7c8831416c18494faee04b96aa551cb9`). The staged Wrangler config targets the least-privilege runtime Hyperdrives `HYPERDRIVE_NEON_SOCIAL` (`f178312bbb3d4c53ae54f7de1984dbb8`) and `HYPERDRIVE_NEON_GOVERNANCE` (`c631df6c907b4664ab7863dbb31e5314`). Both remote Neon schemas are now applied and read-verified; production remains blocked on the controlled W05 binding/deployment and post-deploy runtime/E2E gates.
- Scoped D1-03 write delegation: W09 owns `notification_push_endpoints` and its schema migration; W05/T14 may only register/delete the current user's Expo routing endpoint. W05 does not own the D1-03 migration directory.
- Scoped D1-03 entity: `notification_push_endpoints` (Expo routing endpoints only; separate `migrations-d1-03/` directory).

Canonical repository path: `workers/W05-social`.

Current boundary:
- Social/community relationship and interaction work belongs to W05 under approved Contracts and Mapping.
- Transaction / monetization authority belongs to W07 / D1-04.
- No unrestricted cross-D1 writes.
- No business implementation is admitted solely by directory presence.

Any new W05 runtime capability requires the applicable Task, Contract, Mapping, authorization, tests, and Evidence gates.

Neon D1-02 runtime closure:

- All W05 D1-02 social HTTP routes are composed from explicit Neon PostgreSQL Store ports. Missing required Stores fail closed; production source has no Cloudflare D1 database handle, D1 adapter, or D1 runtime fallback.
- The scheduled notification workflow composes W05-owned push outbox, delivery-claim, send-result and receipt Stores from the D1-02 Neon pool.
- `notification_push_endpoints` remains owned by W09 in the D1-03 logical domain. W05 only performs the contractually scoped current-user registration/deletion operations through a separate Governance Hyperdrive; it never reads or writes this entity through the D1-02 social pool.
- `src/entry.ts` injects the complete Neon social-store composition and the separately scoped W09 endpoint executor. The staged Wrangler config declares no Cloudflare D1 bindings and pins the least-privilege D1-02/D1-03 runtime Hyperdrives. Historical SQLite/D1 migration files are retained as source history and are not production runtime adapters; the live Worker remains on its prior deployment until the controlled cutover gate passes.
- D1-03 remains a separate, partially admitted domain. W05 production deployment must continue to honor the D1-03 schema and authorization gate; do not infer full-domain cutover from the W05 D1-02 PostgreSQL rehearsal.
- Push delivery remains explicitly disabled in the production config until its separately authorized operational rollout.
- Remote D1-02 Neon schema apply is complete and read-verified on PostgreSQL 18.7: 35 public base tables (34 business tables plus the migration ledger), 12 migration-ledger entries, all six messaging tables present, and luckreadpro_runtime has SELECT/INSERT/UPDATE/DELETE on every public base table. The eight W05 messaging migration entries (0002–0009) are present remotely. This proves schema readiness only; it does not prove W05 production runtime or end-to-end messaging behavior.

## W05 Following-feed Author Read

- Following-feed author candidates now require the explicitly injected Neon PostgreSQL `FollowingAuthorIdsReadStore`; missing composition returns 503 and never falls back to `env.DB`.
- Removed the D1 query executor and `createD1FollowingAuthorIdsReadStore` adapter.
- Preserved the bounded 500-author candidate window, author-ID-only contract, bidirectional Block exclusion, viewer-directed Mute exclusion, deterministic ordering, and W03 authority over published content selection.
- Runtime and route tests use Store fixtures; PostgreSQL adapter tests continue to verify the SQL semantics.

## W05 Follower / Following List Read

- Follower and following list routes now require the explicitly injected Neon PostgreSQL `FollowListReadStore`; missing composition returns 503 and never falls back to `env.DB`.
- Removed `FollowListD1Database` and `createD1FollowListReadStore`; the PostgreSQL adapter is the only production database implementation for this read path.
- Preserved public-read transport policy, bidirectional Block filtering, deterministic timestamp/relationship cursor pagination, bounded page size, separate filtered aggregate count, and count-cache behavior.
- Runtime and route tests use Store fixtures; PostgreSQL adapter tests continue to verify SQL behavior.

## W05 Follow / Unfollow Write

- Follow and Unfollow mutation routes now require the explicitly injected Neon PostgreSQL `FollowStore`; missing composition returns 503 and never falls back to `env.DB`.
- Removed `createD1FollowStore`; the PostgreSQL adapter is the only production database implementation for these mutations.
- Preserved atomic bidirectional Block guard, existing-relationship identity/timestamp, idempotent Unfollow, relationship-graph cache invalidation, and best-effort notification enqueue.
- Follow status read remains a separately tracked D1 cleanup item; this slice does not make all W05 follow functionality Neon-only.

## W05 Follow Status Read

- The internal Follow Status helper now accepts only the injected Neon PostgreSQL `FollowStatusReadStore`; the D1 adapter and runtime fallback are removed.
- The helper is currently used by the Neon PostgreSQL rehearsal and focused runtime tests, not by a public production route; this change does not claim a user-facing endpoint migration.
- Preserved missing-relationship false status, either-direction Block suppression, and sanitized storage failure mapping.


## W05 Like Status Read

- Removed the D1 like-status query executor and `createD1LikeStatusReadStore`; the runtime no longer constructs a status reader from the legacy database argument.
- Like status and aggregate reads now require the injected Neon PostgreSQL `LikeStatusReadStore` on cache misses; missing composition fails closed with 503.
- Preserved W03 published-content validation, W05 Block preflight ordering, viewer-state and aggregate cache behavior, bounded safe counts, and the existing PostgreSQL adapter/rehearsal coverage.
- This slice removes only the like-status query adapter; like mutation and like-target context D1 paths remain separate cleanup items.


## W05 Like / Unlike and Like Target Context

- Removed the D1 like-mutation adapter and D1 target-context/Block-preflight adapter.
- Like, Unlike, and Like Status runtime paths now accept explicit Store ports only; Like/Unlike routes fail closed with 503 when required Neon Stores are not composed.
- The Neon runtime composes the existing PostgreSQL mutation and target-context Stores. No route passes `env.DB` into the Like runtime.
- Preserved W03 published-content authority, published-comment checks, bidirectional Block preflight, final PostgreSQL guarded Like insert (including W03 parent owner for comment likes), idempotent Like/Unlike behavior, sanitized storage errors, and viewer/aggregate cache invalidation.
- This is one Like business slice; it does not mean all W05 routes or the W05 Worker are D1-free.


## W05 Favorite / Unfavorite and Favorite Status / List

- Removed the D1 adapters for favorite mutation, favorite status reads, and actor-scoped favorite list reads.
- The Favorite runtime now accepts only the three Store ports; it no longer resolves D1-or-Store sources or constructs default D1 adapters.
- Favorite, Unfavorite, Favorite Status, and Favorite List routes require their injected Neon PostgreSQL Stores and fail closed with sanitized 503 when composition is missing.
- Preserved W03 publication validation before writes and reads, unpublished-content cache invalidation/false status, actor-scoped idempotent favorite upsert, idempotent removal, bounded keyset pagination with exact microsecond cursor precision, and status-cache invalidation after mutations.
- Existing PostgreSQL adapters, SQL tests, and rehearsal composition remain unchanged. This closes the Favorite business slice only, not all W05 D1-compatible routes.


## W05 Poll lifecycle (configuration, read, vote and draft deletion)

- Removed the D1 adapters from the Poll configuration, read, vote and draft-delete Store modules.
- Poll runtime APIs now accept explicit Store ports only; no D1 default Store construction or D1 database parameter remains in the poll runtime.
- Poll GET requires the Neon read Store; poll POST requires configuration + read Stores; vote POST requires vote + read Stores; draft DELETE requires the delete Store. Missing composition returns 503.
- Preserved W03 published/owned-post validation, owner-only draft preview and configuration, bidirectional Block filtering, option and duration validation, publication-based lazy expiry, vote aggregation and viewer choice, one-vote idempotency, closed-poll enforcement, and protection against deleting/reconfiguring polls after votes exist.
- Existing PostgreSQL adapters, SQL tests and local PostgreSQL 18 rehearsal scripts remain the storage verification path.
- This closes the Poll business slice only. Other W05 routes may still have separate legacy D1 adapters/fallbacks.


## W05 Profile Channel replies / likes

- Removed the D1 Profile Channel query executor and `createD1ProfileChannelReadStore` adapter.
- `listProfileReplies` and `listProfileLikedContents` now accept only the explicit `ProfileChannelReadStore` port; the runtime no longer detects a D1 database or constructs a fallback adapter.
- Both profile channel HTTP routes require the Neon PostgreSQL Store and return 503 when it is not composed; neither route falls back to `env.DB`.
- Preserved W03 published-content batch validation, profile-level Block/Mute visibility, reply-owner Block filtering, liked-content Block filtering for profile and viewer, viewer Mute filtering, bounded pagination, profile/viewer-scoped opaque cursors, and PostgreSQL microsecond timestamp precision.
- Existing PostgreSQL adapter and Neon runtime composition remain unchanged. This closes Profile Channel reads only; other W05 D1-compatible routes remain separate work.


## W05 Reply Audience policy persistence

- Removed the D1 Reply Audience Store adapter and the runtime's D1 database parameter/default Store construction.
- Reply Audience GET and PUT routes now require the injected Neon PostgreSQL `ReplyAudienceStore`; missing composition returns 503 instead of falling back to `env.DB`.
- Preserved W03 owner-context validation, owner-only policy changes, audience validation, bounded/deduplicated mention allowlists, default `everyone` behavior, owner-scoped reads, and sanitized persistence failures.
- Existing PostgreSQL Store and PostgreSQL 18 rehearsal remain. The separate Comment Create write path was completed in the subsequent W05 Comment Create / Update / Delete cleanup.


## W05 Comment Create / Update / Delete

- Removed the D1 Comment Create and Comment Mutation adapters and all runtime default construction for these write paths.
- Comment POST requires the injected Neon PostgreSQL `CommentCreateStore`; PATCH and DELETE require the injected Neon PostgreSQL `CommentMutationStore`. Missing Store composition returns sanitized 503 before comment writes.
- Removed the legacy D1 Reply Audience SQL predicate from the Reply Audience runtime. Comment creation now uses the PostgreSQL-native reply-audience predicate in its validation, final INSERT, and post-race recheck.
- Preserved W03 published-content authority, idempotent comment creation, rate limiting, parent ownership/state/depth constraints, bidirectional Block checks in the final PostgreSQL INSERT, reply-audience checks in the final INSERT, author-only deletion of published leaf comments, tombstone replay, and ETag compare-and-swap edits.
- Existing PostgreSQL adapters, SQL tests, and Neon runtime composition remain the production storage path. This closes Comment Create/Update/Delete writes only; comment list and other W05 modules are tracked separately.
- No production database/schema, Hyperdrive binding, Worker deployment, or traffic change.


## W05 Content Liker list

- Removed the D1 Content Liker read adapter and the runtime D1-or-Store resolver.
- The content likes list route now requires the injected Neon PostgreSQL `ContentLikerReadStore`; missing composition returns sanitized 503 and never falls back to `env.DB`.
- Existing PostgreSQL adapter and PostgreSQL 18 rehearsal remain composed through `workers/W05-social/src/neon/runtime.ts`.
- Preserved W03 published-content authority, content-owner bidirectional Block exclusion, viewer-to-owner and viewer-to-liker Block exclusion, anonymous-viewer behavior, bounded keyset pagination, and exact PostgreSQL microsecond cursor precision.
- Runtime and route tests now use provider-neutral Store fixtures; PostgreSQL SQL tests and the content-liker PostgreSQL rehearsal remain the database verification path.
- This closes the content liker list read only; W05 still has separate D1-compatible paths, including W09-owned push-endpoint scope. No production database/schema, Hyperdrive binding, Worker deployment, or traffic change.


## W05 orphaned D1 helper and stale test residue

- Removed the unreferenced legacy `block-policy.ts` D1 query helper and its standalone test; repository-wide references showed no production caller.
- Removed obsolete D1-only test files for Comment List Read and Comment Notification Context. Their production D1 adapters had already been removed; the PostgreSQL adapter tests remain the active storage verification.
- No production route, Store contract, migration, database schema, Hyperdrive binding, Worker deployment, or traffic behavior changed. W05 Block/Mute enforcement remains in the active PostgreSQL Store queries.


## W05 D1-02 runtime selection is Neon-only

- Removed the redundant database-driver selectors; W05 composition is unconditionally Neon-only and requires the approved `HYPERDRIVE_NEON_SOCIAL` binding.
- W09-owned push endpoint access uses the separately scoped `HYPERDRIVE_NEON_GOVERNANCE` binding; both bindings retain their existing Hyperdrive resource IDs.
- Notification push delivery composition follows the same Neon-only rule. The unused driver property was removed from its runtime contract.
- The production Wrangler config already selects Neon and pins the approved D1-02 and D1-03 Hyperdrive resources; this change does not deploy or alter either binding.
- W09-owned push endpoint state remains separately scoped to the D1-03-named Hyperdrive PostgreSQL connection. This change removes the W05 D1-02 runtime mode only; it does not change W09 ownership or the test/local D1-03 compatibility adapter.
- No schema, migration history, production database, Worker deployment, or traffic change.


## Current W05 Neon runtime audit

- Audited source baseline: `576907aad1013f2f9f4a244630975f427d781b67`.
- The production `Env` and entry composition use `HYPERDRIVE_NEON_SOCIAL` and the separately scoped `HYPERDRIVE_NEON_GOVERNANCE`; no D1 binding or D1 adapter is present in production TypeScript source. Test-only D1 type fixtures and historical migration sources are excluded from that runtime statement.
- PostgreSQL 18 disposable-database rehearsal: [run 49536206224](https://github.com/wanghuinet/luckread/actions/runs/49536206224) passed the W05 schema, trigger/rollback checks and all 29 listed W05 PostgreSQL runtime rehearsal steps.
- W05 Social Runtime CI: [run 49538678358](https://github.com/wanghuinet/luckread/actions/runs/49538678358) passed.
- W05 cutover workflow validation: [run 49538678098](https://github.com/wanghuinet/luckread/actions/runs/49538678098) passed validation only; its production deploy job was skipped because the event was a push, not the required protected-main workflow dispatch.
- Production cutover is still pending. The cutover workflow requires complete, authorized D1-02 and D1-03 domains; D1-03 remains partial and is not authorized for production cutover.