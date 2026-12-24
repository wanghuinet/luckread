# W02 Unverified Registration Lifecycle Contract

- Contract ID: AUTH-W02-UNVERIFIED-REGISTRATION-LIFECYCLE
- Version: 1.0.0
- Status: PROPOSED
- Owner: W02 Identity
- Applies to: Better Auth identities created by LuckRead registration
- Related contracts: AUTH-REGISTRATION-DIRECT-TO-W02, AUTH-013, AUTH-015, DATA-LIFECYCLE-RETENTION-ERASURE

## 1. Decision

W02 owns a dedicated lifecycle for identities that have been created but whose email address has not been verified. An identity that remains unverified for 30 days after its original creation time is eligible for automatic permanent removal.

This lifecycle is separate from AUTH-015. AUTH-015 governs deletion requested by an already-active user and its cooling-off/reactivation windows. This contract governs only system-managed cleanup of never-activated registration identities.

## 2. State and eligibility

An identity is eligible only when all of the following are true at the time of execution:

1. The canonical Better Auth user row still exists.
2. email_verified = false.
3. account_state = 'PENDING_VERIFICATION'.
4. The database-authoritative created_at is at least 30 * 24 hours before the W02 database clock at execution.
5. The identity has not been verified, activated, or otherwise transitioned since the candidate was selected.
6. No legal hold, security-investigation hold, or explicit retention hold applies.
7. The authoritative effective global permission layer is L0 or L1 (strictly below L2), resolved from current active global role assignments at execution time. The canonical layer contract defines L1 as RegisteredUnverified and L2 as VerifiedUser. Never infer the layer from cache, projection, client input, or stale data. If resolution is unavailable, ambiguous, or returns L2 or above, fail closed and leave the identity untouched.

The 30-day clock starts at the original identity created_at; retries, resend attempts, reminder sends, username changes, and updated_at changes MUST NOT extend it. Use database time (UTC) for eligibility, not a client or Worker wall clock.

The scheduled worker MUST re-check every predicate while holding a row lock (or equivalent concurrency-safe claim) immediately before deletion, including a fresh effective-layer resolution against authoritative active global role assignments. A concurrent verification, activation, or grant that raises the effective layer to L2 or above wins: the cleanup MUST abort without deleting that identity.

## 3. Reminder schedule

W02 sends one initial verification email as part of registration. While the identity remains eligible for verification, W02 schedules at most three automatic reminders:

- 24 hours after identity creation;
- 3 days after identity creation;
- 7 days after identity creation.

Each reminder is a durable, uniquely keyed scheduled action. It MUST be cancelled or made permanently ineligible as soon as the email is verified or the account leaves PENDING_VERIFICATION. A reminder MUST never be sent after the 30-day expiry point.

Automatic reminders and user-requested resend operations share the existing W02 email-verification send budget, cooldown, privacy-safe email fingerprinting, provider failure handling, and generic public response policy. A reminder that is suppressed by budget or provider failure remains retryable only while its scheduled window and the account's pending state remain valid; retries MUST use bounded backoff and MUST NOT create duplicate sends for one reminder key.

No raw email address, verification token, verification URL, password, session token, IP address, or provider secret may be stored in the reminder schedule or emitted in logs. Resolve the recipient from the canonical Better Auth identity only at send time.

## 4. Permanent cleanup semantics

After the 30-day eligibility boundary, W02 MUST permanently remove the unverified registration identity and identity-exclusive authentication material, including:

- the Better Auth user row;
- credential/provider account rows and password credential material;
- sessions and verification records/tokens owned by that identity;
- W02-owned registration-only reservations, reminder jobs, and retry state that are no longer required for idempotency or audit.

The implementation MUST inventory actual foreign keys and dependent tables before defining delete order. It MUST not assume that deleting the Better Auth user automatically cascades to every W02-owned credential or identity table. Where a transaction can safely cover the operation, identity deletion and cleanup-journal completion MUST be atomic. Where provider constraints require multiple steps, use a durable, fenced deletion operation with explicit progress, retry, and reconciliation; never leave a credential usable after the identity is considered deleted.

Do not delete or rewrite immutable security/audit evidence that must be retained by policy or law. Retained evidence MUST be minimized and pseudonymized; it MUST NOT retain raw passwords, verification tokens, session tokens, or unnecessary personal data.

This cleanup does not include cross-domain content deletion. Eligible L0/L1 pending identities have no W03/W05 business-content write permissions; therefore W03/W05 posts, comments, messages, creator assets, social records, and other user-generated business data are not expected to exist for eligible candidates. Do not add W03/W05 deletion adapters, cascades, or cross-domain mutation to this feature. If authorization/schema changes ever permit such writes for L0/L1 pending identities, treat that as a separate authorization invariant violation and block the candidate. W01 remains a content system and is not an identity lifecycle authority.

## 5. Durable execution and concurrency

- The lifecycle is executed by the existing W02 scheduled handler and its existing minute-level Cron trigger; do not add a second Worker, Queue, D1/KV/Redis authority, or process-local timer.
- Persist reminder schedule and cleanup claims/outcomes in the existing W02 Neon database using an append-only migration and least-privilege runtime grants.
- Use bounded batches, deterministic ordering, row locking with SKIP LOCKED or an equivalent fenced claim, and compare-and-set state predicates.
- Every action has a stable idempotency key. Repeated Cron ticks, retries, Worker restarts, and overlapping invocations MUST NOT send duplicate reminders or delete a different identity.
- A failure in this lifecycle MUST be isolated from existing W02 account-state, session-revocation, MFA, and email-budget maintenance tasks. One failed row MUST NOT abort unrelated scheduled work.
- Emit privacy-safe counters and structured error codes for due, sent, suppressed, deleted, blocked, retried, and failed actions. Do not log raw identifiers or row payloads.
- Scheduled execution MUST have a bounded per-tick work budget and backoff for transient Neon/provider failures.

## 5.1 First runtime slice: read-only dry run

The first runtime implementation slice is intentionally non-destructive and does not require a schema migration:

- A missing, malformed, or non-`true` `W02_UNVERIFIED_REGISTRATION_LIFECYCLE_DRY_RUN` flag disables the scan. The committed Wrangler default is `false`.
- When explicitly enabled, the existing minute-level W02 Cron reads at most 50 pending, unverified identities older than 30 days using PostgreSQL `NOW()`.
- Each candidate's effective global layer is resolved from current PostgreSQL role assignments using the canonical W02 role-layer resolver. Only L0/L1 are counted as eligible; L2+ are counted as excluded; DENY, missing, malformed, or failed resolution is counted as unresolved and never treated as eligible.
- The scan emits aggregate counts only. It MUST NOT log candidate IDs, email addresses, usernames, tokens, or row contents.
- This slice performs no claims, writes, reminders, sends, identity changes, or deletion. It does not require or imply that the future durable reminder/cleanup tables exist.
- A scan failure is caught and logged with a fixed error code and MUST NOT prevent account-state, session-audit, or MFA-audit scheduled tasks from running.

Persistent reminder scheduling, fenced cleanup claims, and deletion remain separate subsequent implementation slices requiring their own reviewed migration, tests, and exact-head acceptance. The dry-run flag MUST remain false until explicitly enabled for read-only observation.

## 6. Compatibility and authority

- W02/Better Auth remains the sole authority for identity, credentials, email verification, account state, and identity deletion.
- ACTIVE and email_verified = true identities are categorically excluded.
- Effective L2 and above identities are categorically excluded, regardless of email/account-state anomalies.
- AUTH-015 user-requested deletion and its 15-day/30-day windows remain unchanged.
- Existing verification send limits and anti-abuse controls remain enabled. Automatic reminders do not bypass them.
- No new public registration endpoint or operator/test gateway is introduced.
- No change to Better Auth Core or Payload CMS Core is permitted.

## 7. Existing production identities and rollout

This contract does not authorize immediate deletion of any existing production identity. The current historical pending-verification population must be inventoried read-only, classified, and handled under a separately reviewed rollout decision. The new 30-day rule MUST NOT be applied retroactively to delete existing identities merely because their created_at is already older than 30 days.

Rollout order:

1. Merge the reviewed contract and implementation.
2. Apply only the reviewed append-only W02 Neon migration through the existing D1-01 migration runner after its exact-manifest, readiness, and environment gates pass.
3. Deploy W02 only after required CI, runtime schema readiness, and migration evidence pass.
4. Start reminder scheduling and expiry cleanup behind a fail-closed feature gate with dry-run/read-only candidate counts first.
5. Verify reminder idempotency, budget enforcement, verification-race protection, retention holds, and deletion behavior in isolated tests.
6. Enable automatic deletion only after a separately reviewed production candidate report confirms that no existing account will be retroactively deleted. The feature gate must remain off until this approval is recorded.

## 8. Required acceptance evidence

- Boundary tests at 29 days 23:59:59, exactly 30 days, and after 30 days using database time.
- Negative tests for verified users, ACTIVE users, effective L2-or-higher assignments, non-pending states, legal holds, unresolved/ambiguous authorization layers, missing/malformed timestamps, and concurrent verification.
- Concurrency tests for overlapping Cron ticks and duplicate reminder/deletion claims.
- Reminder tests for 24h/3d/7d timing, cancellation after verification, no sends after expiry, provider failures, bounded retry, and shared resend-budget enforcement.
- PostgreSQL 18 integration tests for actual FK/delete order, credential erasure, transaction rollback, durable retries, and no orphaned W02 identity rows.
- Tests proving AUTH-015 paths and ordinary ACTIVE-account deletion semantics are unchanged.
- Privacy tests proving no raw email, token, password, session, IP, or provider secret appears in schedule rows, audit payloads, or logs.
- Exact-head CI and W02 deployment/runtime evidence. FIXED is not VERIFIED.

## 9. Explicit prohibitions

This contract does not authorize production data deletion, retroactive cleanup of existing pending accounts, production DDL/DML, secret/config changes, Worker deployment, public registration changes, or deletion of cross-domain business data. Each production mutation remains subject to the repository's existing explicit release and migration controls.


## 10. Repository baseline and implementation sequencing

The implementation MUST be based on the current deployed W02 composition, not on similarly named test-only helpers:

- The deployed W02 entrypoint already has a one-minute Cron and invokes the existing email-budget retention cleanup before independently scheduled account-state, session-audit, and MFA-audit publication tasks.
- The new lifecycle task MUST be added as an independently isolated scheduled task. Its failure MUST NOT prevent the existing retention or publication tasks from running. A database connection/bootstrap failure must be handled at the same isolation boundary and reported with a fixed, payload-free event.
- The existing AUTH-015 PostgreSQL lifecycle adapter is explicitly test-only and is not imported by the deployed W02 Worker. It MUST NOT be reused as proof of a production deletion path or silently promoted into this feature.
- The current repository records AUTH-015 production lifecycle gaps across domain consumers. This new registration cleanup MUST NOT call or imply completion of AUTH-015, and MUST NOT perform cross-domain deletion.
- The current D1-01 migration ledger is through order 855; order 860 is an intentionally deferred W02 legacy-registration-envelope retirement. A new migration MUST use the next available W02 order after the reviewed manifest state, explicitly depend on the current prefix and MUST NOT reorder, rewrite, or bypass order 860. Before selecting the order, implementation MUST refresh the canonical manifest, current-target audit, and runtime readiness assertions on the feature branch.
- The feature gate MUST default to disabled when the binding/configuration is absent, malformed, or unavailable. No migration may enable it implicitly. A dry-run mode may report bounded aggregate counts only; it MUST NOT emit email, alter identity rows, or expose account identifiers.
- The first runtime implementation slice is the read-only dry run defined in Section 5.1: bounded candidate selection, authoritative layer resolution, feature-gate parsing, privacy-safe aggregate telemetry, and adversarial tests. It MUST NOT create durable schedule/operation tables or perform writes. A subsequent persistence slice MUST add reviewed append-only tables and fenced claims before any reminder delivery or identity deletion. Hard deletion and automatic reminder delivery remain separate implementation slices and require their own acceptance evidence.

This sequencing prevents the new cleanup task from inheriting the known incomplete AUTH-015 workflow and prevents an unreviewed migration from bypassing the existing D1-01 ledger.


## 10.1 Order-860 dependency disposition — 2026-12-24

The product owner has separately approved resolution of the intentionally deferred D1-01 W02 order-860 legacy envelope retirement under §11.3 of `AUTH-REGISTRATION-DIRECT-TO-W02-CONTRACT.md`. This resolves the sequencing dependency only; it does not authorize any lifecycle reminder persistence, reminder delivery, identity deletion, dry-run enablement, or Worker deployment. The lifecycle dry-run remains read-only and disabled by default. No new lifecycle migration may bypass or reorder order 860.

## 10.2 Durable schedule and fenced-claim persistence — implementation slice

The next persistence slice is represented by D1-01 order 870, `D1-01-W02-0020_AUTH_UNVERIFIED_REGISTRATION_LIFECYCLE`. It is append-only and depends on the applied order-860 legacy W01 registration-envelope retirement.

- W02 schedules four uniquely keyed actions immediately after Better Auth creates a new pending, unverified identity: `REMINDER_24H`, `REMINDER_3D`, `REMINDER_7D`, and `EXPIRE_30D`. Due times are derived from the canonical Better Auth `user.created_at` in PostgreSQL; retries and profile updates cannot extend the expiry clock.
- Scheduling is part of the mandatory post-commit user-create lifecycle. If the complete four-action schedule cannot be persisted, the existing guarded W02 identity compensation path runs; it does not replace or duplicate Better Auth's core transaction.
- Email verification activates the identity and attempts to cancel all scheduled or claimed lifecycle actions. Any future dispatcher MUST independently re-read canonical user verification/account state and effective layer immediately before side effects; cancellation alone is not the race-safety boundary.
- Claims use bounded batches, `FOR UPDATE SKIP LOCKED`, expiring leases, a monotonically increasing claim generation, and a random claim token. Completion/retry compare both token and generation, so a stale Worker cannot finalize work reclaimed by another invocation. Each action is capped at 12 claims; transient retry delay is bounded to 1–86,400 seconds, and an exhausted retry or expired twelfth lease moves to terminal `DEAD` state.
- The action table stores only opaque Better Auth user IDs and action metadata. Its same-owner FK uses `ON DELETE SET NULL`, preserving the minimal action completion record while clearing the identity identifier after a later identity deletion; compensation rollback first attempts to cancel scheduled/claimed actions; if that update is unavailable, the FK still clears the deleted identity ID and the claim reaper moves null-identity rows to terminal `DEAD` before they can be dispatched. It stores no email, verification URL/token, password, session token, IP, or provider secret.
- Runtime privileges are limited to SELECT/INSERT/UPDATE on the new table, with an explicit REVOKE DELETE to override any default privilege grants. The PostgreSQL 18 rehearsal and deployment-readiness gate verify effective DELETE denial.
- The production D1-01 target was rechecked read-only on 2026-12-25: order 860 is applied (40 ledger rows, maximum order 860), and `auth_registration_envelopes` is absent. Order 870 is the only deferred manifest suffix and has not been applied.
- This slice adds persistence and claim primitives only. It does NOT dispatch reminders, call Resend, perform expiry deletion, inventory or delete identity credentials, enable the lifecycle dry-run, or mutate production data. The existing dry-run flag remains false by default. The new migration remains unapplied until the reviewed migration workflow and exact runtime rehearsal pass.

Acceptance still requires PostgreSQL 18 execution of order 870, FK/credential delete-order rehearsal, transactional rollback and retry tests, actual Worker scheduled-handler isolation tests, reminder budget integration, verification races, legal/retention hold checks, and separate hard-delete implementation. Until those are complete, the lifecycle contract remains PROPOSED and V1 automatic reminders/deletion remain disabled.


## 10.3 Durable reminder delivery — implementation slice

The reminder dispatcher consumes only `REMINDER_24H`, `REMINDER_3D`, and `REMINDER_7D` actions. It does not claim or execute `EXPIRE_30D`; identity deletion remains a separate implementation and acceptance phase.

- Delivery uses the existing W02 Resend adapter. It does not create a second provider client, queue, Worker, or public endpoint.
- Before each send, W02 locks the canonical Better Auth user row and re-checks `email_verified = false`, `account_state = 'PENDING_VERIFICATION'`, the database-clock reminder window, and the current authoritative global role layer. Only ALLOW/L0 or ALLOW/L1 can receive a reminder. Verification or activation that commits first wins; an in-flight reminder holds the identity row lock until its single provider call completes.
- The recipient address is read from the canonical user row only at send time. It is never copied into the lifecycle action table, a log, or an idempotency key. The idempotency key uses the opaque action UUID plus a keyed HMAC recipient fingerprint.
- Reminder content contains no verification token or verification URL. It links to the public registration page and instructs the recipient to request a fresh verification link there. This avoids storing or reusing Better Auth verification secrets outside Better Auth.
- Scheduled reminders consume the same recipient-keyed W02 edge limiter and durable 60-second / five-per-hour / ten-per-day budget as user-requested resends. A Cron invocation has no end-user IP and therefore does not fabricate or consume a shared synthetic IP bucket.
- Resend receives a stable idempotency key and identical payload on retries. Retry backoff is bounded within the provider's 24-hour idempotency window. A claimed or scheduled retry that remains stale beyond the safe idempotency window is terminally dead-lettered rather than risking a duplicate email.
- One failed action is isolated from other claimed actions and from existing account-state, session-audit, MFA-audit, and email-budget maintenance tasks. Telemetry contains aggregate counts, action kind, and fixed/sanitized error codes only.
- The independent `W02_UNVERIFIED_REGISTRATION_REMINDERS_ENABLED` gate defaults to `false` in the committed production Wrangler configuration. Merging or deploying code does not enable reminder sends. The order-870 migration must first be applied through the reviewed migration workflow; runtime enablement remains a separate release decision.

This slice implements reminder delivery only. It does not enable the read-only lifecycle dry run, process expiry actions, delete identities, or authorize production migration/deployment.
