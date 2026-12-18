# AUTH-013 W01/W04 Public Profile Account-State Gate

Status: IMPLEMENTED IN PR REVIEW
Scope: W02 identity authority, W04 derived projection, W01 public profile reads.
No database migration, Cloudflare resource creation/deletion, or Worker deployment is part of this change.

## Authority and responsibilities

- W02 is the sole authority for account state. It reads `account_state` and `account_state_version` from the Better Auth `user` row in Neon.
- W04 stores only the derived AUTH-013 projection in the existing `AUTH013_W04_DERIVED_PROJECTION` KV namespace.
- W01 checks account eligibility before returning either ID-based public-profile cache entries or username-based public profiles.
- Payload Users are not queried and are not made an account-state authority.

## Request flow

1. W01 asks W04 for the user's projection.
2. A valid, unexpired projection is used without a Neon query. Public profile eligibility requires the exact state `ACTIVE`.
3. A missing, malformed, expired, or unavailable projection is not treated as ACTIVE. W04 queries W02 through its service binding; W01 never supplies account-state data.
4. W02 returns only `userId`, `accountState`, and `accountStateVersion` to W04.
5. W04 returns the authoritative result to W01 and enqueues a versioned refresh for both ACTIVE and non-ACTIVE states. The existing single-concurrency consumer serializes refreshes with canonical state-change events.
6. W01 denies non-ACTIVE accounts using the same not-found response as an unavailable public profile.
7. The refresh consumer uses the same monotonic source-version check as event application. Older refreshes cannot overwrite a newer projection when processed serially.

## Failure behavior

- W04 unavailable or unable to reach W02 for a stale/missing projection: W01 returns 503 and does not return cached profile data.
- W02 unavailable or malformed: W04 returns 503; W01 does not return cached profile data.
- W02 says non-ACTIVE or identity missing: W01 returns NOT_FOUND and does not return cached profile data.
- Refresh enqueue failure does not override a successful authoritative W02 result. W04 returns that result for the current request; the next request retries the authoritative fallback.
- Username lookup resolves the current identity through W02 before returning a profile; it intentionally does not reuse a username cache entry that could belong to a previous identity after a username change.

## Cost and consistency

- Fresh ID-based profile reads use W04 KV plus the existing W01 response cache; they do not query Neon.
- A stale/missing projection causes one small W02 Neon read through W04. W01 uses a bounded 2-second per-isolate memo to coalesce repeated state checks.
- Refreshes reuse the existing W04 projection queue and KV. No new queue, KV namespace, Worker, Durable Object, or database is provisioned.
- The W02 generic account-transition route now attempts best-effort immediate publication of its committed AUTH-013 journal row to the existing audit and projection queues; the scheduled publisher remains the durable retry path. Queue delivery and KV propagation are still asynchronous. This change makes stale/missing projections fail closed and refreshable; it does **not** claim zero propagation delay between a committed W02 state transition and delivery of its canonical event to W04. Strict zero-lag revocation would require synchronous transition-to-projection acknowledgement and runtime evidence.

## Version and ordering rules

- W02's `account_state_version` is the source version.
- Both canonical events and refresh commands carry that version.
- W04 ignores any command whose source version is less than or equal to the stored version.
- The refresh command is validated against the canonical account-state enum.
- Cloudflare Queues does not guarantee delivery order. The monotonic `sourceVersion` comparison is the correctness mechanism for rejecting stale refreshes/events; `max_concurrency: 1` additionally serializes consumer batches and KV writes. No direct KV refresh write is permitted from the HTTP request path.

## Verification required before merge

- W02 account-state reader unit tests.
- W04 refresh parser and monotonic-version tests.
- W04 internal endpoint authorization, stale projection, and queue-enqueue tests.
- W01 public-profile tests proving the state gate precedes cache return and username identity resolution does not use stale cache.
- CI must be green. This PR does not authorize a production migration or deployment.
