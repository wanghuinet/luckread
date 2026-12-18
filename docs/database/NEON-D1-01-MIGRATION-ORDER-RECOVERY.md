# D1-01 append-only migration order recovery

## Finding

The production `luckread` database records its original D1-01 schema application under source commit `fc2172e3eced7cb1bca318f775469678a021af2a`. That commit's manifest contained 14 ordered entries, ending with `D1-01-W08-CREATOR-AUTHORIZATION-0001` at order 600.

The current production ledger contains those exact 14 entries, including their original artifact checksums, manifest-entry checksums, source commit and execution ID. Later migrations were subsequently inserted into the manifest at orders 510–590. That changed the historical ordered prefix even though those older migrations had already been applied. The shared runner correctly rejects a ledger that is no longer an exact manifest prefix.

## Recovery rule

- Keep the first 14 applied entries and their orders immutable: 100–600.
- Append every migration introduced after the original production run at an order greater than 600.
- Preserve each migration ID, owner, artifact, checksum source, and dependency edge. Only the manifest order of the later, not-yet-applied entries changes.
- The resulting order is: W08 group workspace and invitations (610–620), W07 subscription and offer chain (630–710), W07 group-seat and ArticleOffer authority migrations (720–740), W08 MCN representation (750), W01 AUTH-001 registration (760), W07 renewal-cycle receipt table (770), W01 AUTH-001 stale-reservation lease fencing (780), and W02 username redirect eligibility (790). The renewal-cycle table was found missing because its DDL had been inserted into the already-applied order-500 artifact; it is now a separate additive migration.
- Keep the shared runner's exact-prefix validation. Do not weaken it to accept gaps or out-of-order ledger rows.
- A later review found that W02 username redirect eligibility had been placed at order 615 after order 620 was already applied. That placement would break the exact-prefix invariant. Move only this not-yet-applied manifest entry to order 790, after the current applied maximum of 770; preserve its migration ID, SQL artifact and dependencies. The other missing W01 lease migration remains order 780. Never rewrite the 31 existing production ledger rows.
- Do not edit, delete, backfill, or rewrite production ledger rows. Do not drop, recreate, truncate, or replay existing schema.
- Keep remote apply blocked until the full current-source review, local PostgreSQL 18 rehearsal, and required CI evidence are regenerated on the exact merged main commit.

## Production evidence

The existing D1-01 ledger was inspected read-only. It has 14 rows, from order 100 through 600, all stamped with source commit `fc2172e3eced7cb1bca318f775469678a021af2a` and execution ID `github-42466398715-1`. The 14 IDs match the historical manifest at that exact commit. This is the basis for the immutable prefix in `neon-d1-01-migration-manifest.v1.json`.

No production DDL, data writes, import, or ledger mutation is part of this recovery change.

## Current-source release review — 2026-12-15

- PR #2578 restores the already-applied order-500 W07 artifact and appends the renewal-cycle receipt table as order 770; the production migration ledger is not rewritten.
- PR #2579 completes the 31-entry disposable PostgreSQL 18 rehearsal workflow.
- PR #2580 refreshes the D1-01 shared-runner review evidence and source blob pins, and enables only the protected, manually dispatched D1-01 schema-only workflow.
- PR validation must assert that the reviewed D1-01 runner is ready while keeping the remote apply job skipped. A ready-state CI assertion is not a remote database execution.
- D1-01 release remains schema-only: no business-data import and no production application-runtime cutover. The shared ledger's global remoteApplyReady remains false; D1-03, D1-04 and D1-05 remain blocked.
- Remote Neon DDL requires the protected main workflow_dispatch input `APPLY_REVIEWED_SCHEMA_D1_01_LUCKREAD`. Production postflight must be inspected before any Worker binding/runtime cutover.

Admission evidence for PR #2580: Main SHA inspected is `d74a8c582621074b8b0f430289639cb20b598182`; existing shared runner was updated from a stale 30-entry review to the 31-entry append-only schema manifest. Reviewed PRs #2577, #2578 and #2579. Canonical owner is the D1-01 shared Neon schema migration runner and W01/W02/W07/W08 owner postflights. Updated evidence includes 27 runner/target tests, full PostgreSQL 18 rehearsal, shared ledger PostgreSQL 18 verification, W02 Better Auth PostgreSQL 18 verification, contract admission, and PR guard validation with remote apply skipped.

## Append-only correction — 2026-12-18

The live D1-01 ledger was re-read and found to contain 31 rows through order 770. Two manifest entries are not yet applied: W01 AUTH-001 stale-reservation lease fencing at order 780 and W02 username redirect eligibility at order 790. The W02 entry was moved from its former order 615 because inserting it before already-applied order 620 would violate the exact manifest-prefix requirement. The shared runner remains unchanged and strict; the next reviewed apply must append only orders 780 and 790.

## Protected production apply admission — 2026-12-18

The D1-01 remote schema apply workflow now runs only from protected `main` with the exact confirmation token and requires the protected `auth-mfa-rollout` GitHub Environment. Before any Neon connection or DDL, it invokes the shared AUTH-007 rollout admission verifier against the exact dispatched `github.sha`; that verifier checks the configured human reviewers, self-review prevention, protected-branch policy, and immutable source ancestry. PR/push validation continues to skip the remote apply job. This is an approval-control change only; it does not execute Neon DDL.
