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

## Read-only production refresh — 2026-12-22

The 2026-12-18 section above is retained as historical evidence. A new read-only inspection of the current production branch on 2026-12-22 supersedes its old ledger counts:

| Owner | Current production rows | Highest applied order |
|---|---:|---:|
| W01 | 2 | 760 |
| W02 | 16 | 830 |
| W07 | 14 | 770 |
| W08 | 4 | 750 |
| **Total** | **36** | **830** |

The committed D1-01 manifest contains 39 entries. The exact unapplied suffix is:

1. Order 840 — `D1-01-W02-0016_DEVELOPER_APP_REGISTRY`
2. Order 850 — `D1-01-W02-0017_AUTH_LOGIN_ACCOUNT_SPRAY_BUDGET`
3. Order 860 — `D1-01-W02-0018_RETIRE_LEGACY_W01_REGISTRATION_ENVELOPES`

Read-only schema/catalog checks also confirmed:

- `public.auth_username_change_state.redirect_eligible` is present.
- `public.auth_login_account_spray_budgets` is absent.
- `public.developer_apps` is absent.
- `public.auth_registration_envelopes` remains present with 2 rows; the Better Auth `user` table has 10 rows. No row contents or personal identifiers were read.

### Safe runtime prefix policy

The controlled registration/manual-test deployment requires the exact reviewed D1-01 schema prefix through order 850. Order 860 is a separate legacy-envelope retirement migration and is deliberately excluded from the deployment prerequisite. It must remain unapplied while the existing envelope rows and any recovery/rollback obligations are being preserved.

The runtime-readiness gate now accepts only an exact contiguous prefix through the explicitly supplied order, checks the full manifest identity and per-owner ledger counts, and rejects both missing order 840/850 and accidental application of order 860. The W01, W02, and coordinated W01/W02 deployment workflows must all request prefix 850.

This code change does **not** apply order 840 or 850 and does not authorize production DDL. The current live ledger still ends at 830. After the separately protected schema workflow applies the reviewed prefix through 850, the read-only current-target audit must be refreshed again before deployment readiness can pass.

### Internal-only registration manual-test gate

The production W01 Wrangler config now pins `REGISTRATION_INGRESS_MODE=internal`. The new W01 ingress gate defaults to `disabled` if the mode is absent, and rejects registration creation/resend requests unless the operator supplies the W01 Cloudflare secret `REGISTRATION_INTERNAL_TEST_TOKEN` in `X-LuckRead-Internal-Registration-Token`. W01 consumes the secret locally and strips it before forwarding; it is never sent to W02 or logged.

The Better Auth email callback now emits a versioned W01 verification link at `/api/v1/auth/verification/complete`. W01 validates the one-time token and proxies it to W02 over the existing private Service Binding; raw Better Auth verification URLs remain blocked by the generic W01 auth proxy. The completion route rate-limits by IP, rejects external redirects, and does not forward cookies or Authorization.

Before any W01/W02 production deployment, the protected deployment preflight requires the W01 internal-test secret to exist and verifies that the checked-in production mode remains `internal`. The operator must configure the secret directly in Cloudflare; never place its value in source, a browser bundle, workflow output, or chat. Public registration requires a separate explicit user authorization and a deliberate mode change to `public`.



## Superseding order-860 disposition — 2026-12-24

The earlier order-860 preservation statements above are retained as historical evidence and are superseded for the narrowly approved retirement described in `AUTH-REGISTRATION-DIRECT-TO-W02-CONTRACT.md` §11.3. The product owner approved the W02-owned order-860 migration after a read-only production inspection reported exactly two `auth_registration_envelopes` rows, both `IN_PROGRESS` and expired. No row identifiers or payloads were read or disclosed.

The approval is conditional: the protected D1-01 Runner must re-check immediately before DDL that the table still contains exactly two rows, every row is `IN_PROGRESS`, and every `expires_at` is no later than database `NOW()`. Any mismatch, dependency, stale evidence, or failed prerequisite stops execution. The migration may run only as the exact contiguous manifest prefix through order 860, using the existing reviewed Runner and protected manual workflow. No other production table or row is in scope; no user identity/account/session/verification or consent data may be deleted. No Worker deployment or public cutover is authorized.

Current state: contract amendment committed on the feature branch; Runner preflight/guard changes, independent review, exact-head CI, and production migration execution remain pending.
