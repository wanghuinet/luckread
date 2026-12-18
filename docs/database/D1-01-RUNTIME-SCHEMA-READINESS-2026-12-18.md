# D1-01 production runtime schema readiness — 2026-12-18

## Status

**BLOCKED — the current Neon production ledger and runtime schema do not yet match the committed D1-01 migration manifest.**

This is a read-only finding. No Neon DDL/DML, Cloudflare deployment, binding change, or resource mutation was performed.

## Exact production target inspected

- Neon project: `tiny-leaf-24641486` (`luckread`)
- Branch: `production` (`br-weathered-bonus-azcmei70`)
- Database: `luckread`
- PostgreSQL: 18
- D1-01 Hyperdrive identity: `f30f4ca1127042208ae7108722c1f531`

## Migration ledger reconciliation

The committed manifest contains 33 D1-01 migration entries. The live production ledger contains 31 rows:

| Owner | Expected | Observed |
|---|---:|---:|
| W01 | 3 | 2 |
| W02 | 12 | 11 |
| W07 | 14 | 14 |
| W08 | 4 | 4 |
| **Total** | **33** | **31** |

The exact missing manifest entries, in append-only order after the live ledger maximum 770, are:

1. `D1-01-W02-0011_AUTH_USERNAME_REDIRECT_ELIGIBILITY` (corrected append-only order 790; former order 615 would break the applied prefix)
2. `D1-01-W01-AUTH-001-STALE-RESERVATION-LEASE-0002` (order 780)

All 31 observed production ledger IDs matched entries in the committed manifest. No unexpected ledger IDs were observed. Existing applied ledger rows are immutable and must not be rewritten.

## Runtime schema mismatch

Read-only catalog inspection confirmed:

- `public.auth_username_change_state.redirect_eligible` is absent. Current W02 redirect resolution queries this column.
- `public.auth_registration_envelopes.fencing_generation`, `fencing_token`, and `lease_expires_at` are absent. The current W01 AUTH-001 stale-reservation lease implementation requires these fields.

The former W02 order 615 was corrected to 790 because production already contains order 620. The shared runner requires an exact ordered manifest prefix; it must never insert a migration before an applied row. These are additive forward migrations already represented in the committed manifest. They must be applied through the existing reviewed D1-01 shared migration runner, with append-only ledger semantics and exact checksums. Do not execute ad-hoc SQL, rewrite historical ledger rows, or rerun already-applied migrations.

## Release gates added

- W02 deployment requires complete D1-01 manifest/ledger parity and the W02 redirect eligibility column.
- W01 deployment requires complete D1-01 manifest/ledger parity and the three AUTH-001 lease fencing columns.
- Coordinated W01/W02 deployment requires both owner-specific schema checks.
- The readiness checks consume the current-target audit artifact and fail closed if evidence is missing, stale, partial, or inconsistent.

After the missing migrations are applied through the approved workflow, rerun a read-only production catalog/ledger audit and update the current-target evidence from observed results. Only then can the deployment gates pass.

## Change-control admission

The implementation change is tracked by PR #2643 with the canonical D1-01 capability, governing contracts, exact inspected main SHA, source paths, owner boundaries and validation evidence recorded in its admission section.
