# W02 Username Redirect Authority Contract

- ID: AUTH-USERNAME-REDIRECT-W02
- Status: IMPLEMENTATION_IN_PROGRESS / NO_PRODUCTION_CUTOVER
- Supersedes: the redirect-ownership clauses in `docs/change-control/CC-W02-USERNAME-CHANGE-AUTHORITY-2026-11-02.md`.
- Scope: username changes, previous-name reservation, username redirect eligibility, redirect resolution and legacy redirect compatibility.

## Authority

1. Better Auth on W02 is the sole authority for the current username, authenticated subject, account eligibility, username version, cooldown, previous-name reservation and redirect state.
2. W02 stores one compact username-change state row per renamed account. The row includes a 30-day previous-name lease and a redirect-eligibility bit captured at the successful rename. No permanent alias log is created.
3. W01 is a compatibility/API adapter only. It may rate-limit, call W03 for public-content eligibility, call W02, and invalidate existing response caches. It must not read or write Payload `users` for username changes.
4. W01's public redirect endpoint delegates new redirects to W02. During migration only, it may read old redirect documents from Payload's Redirects collection, but must validate destination ownership through W02 Better Auth profile data. It must never query Payload Users to validate identity.
5. W03 remains the sole authority for whether the identity has at least one already-published public post/article/video/short at rename time. Draft, scheduled, private, unlisted, deleted, removed and moderation-blocked items do not qualify.

## Policy retained

- Username format and reserved-name policy remain in `contracts/security/username-reservation-policy.v1.json`.
- Rename cooldown: 30 days.
- Previous username reservation: 30 days, then reusable.
- Redirect lifetime: 30 days from the rename, only if W03 says eligible at that moment.
- Redirect status: 301; preserve the full path suffix and query; response is `no-store`.
- A later rename does not extend an earlier redirect's expiry. Because rename cooldown and redirect lifetime are both 30 days, at most the immediately previous username is active under the canonical policy.
- Account state must be ACTIVE at lookup. A redirect must never point to a username no longer owned by the same Better Auth identity.

## Runtime contract

- W01 performs the W03 eligibility read before asking W02 to mutate the username. W03 failure blocks the rename before the W02 write.
- W01 sends the W03-derived boolean only over its authenticated W02 Service Binding call. W02 rejects calls without the existing W01 transport headers.
- W02 commits Better Auth username, username-version/lease/idempotency and redirect eligibility in the same Neon transaction.
- W02 internal redirect lookup resolves the previous normalized username only when the lease is live, redirect eligibility is true, account is ACTIVE and current Better Auth username still matches the committed changed username.
- W01 may use Payload Redirects only as a legacy read fallback until old rows have been reconciled. New redirect writes in Payload are prohibited.
- W01's Users collection is a transitional read projection. Username hooks are removed and the username projection field is read-only; no username mutation may update Payload Users.

## Migration and safety gates

- Add one additive W02-owned schema field; do not create a second identity database or a permanent alias table.
- Run W02 username tests, W01 redirect adapter tests, W01/W02 typecheck/build and PostgreSQL 18 schema/runtime rehearsal.
- Update D1-01 source manifest and local schema inventory; do not execute remote Neon DDL from this PR.
- Do not deploy W01/W02 or change Cloudflare bindings in this phase.
- Do not delete Payload Users or historical Redirects rows. Retire the legacy read fallback only after a reviewed data reconciliation proves no active legacy redirect rows remain.
- Production registration remains a separate blocked gate until W01 registration prerequisites are resolved.
