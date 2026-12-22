# AUTH-REGISTRATION-CONSENT — Logical Authority and Historical Migration Stewardship

**Status:** CONTRACT-ALIGNED DECISION / OPERATIONAL ENFORCEMENT PARTIAL  
**Date:** 2026-12-22  
**Governing contract:** `docs/architecture/AUTH-REGISTRATION-DIRECT-TO-W02-CONTRACT.md` §§2, 3.1, 15.2, 15.5, 15.7  
**Related decision:** `docs/architecture/AUTH-REGISTRATION-W02-TERMINAL-AUTHORITY-DECISION.md` §§3–5  
**Entity/persistence contracts:** `contracts/entity/PRIV-002-consent-field-contract.v1.json`; `contracts/persistence/PRIV-002-consent-persistence-contract.v1.json`

## 1. Decision

For the canonical registration path, W02 is the sole logical authority and writer for the `ACCOUNT_REGISTRATION` consent record. W01 is a public ingress/proxy and content system; it stores only the authenticated immutable W02 author ID on content records. W01 must not make registration consent decisions, create or mutate registration consent evidence, or become a second registration authority.

This decision makes explicit the authority already required by the governing registration contract. It does not grant W02 new database privileges, change the PostgreSQL table owner, or authorize a production migration.

## 2. Separate the four ownership layers

| Layer | Current assignment | Meaning |
|---|---|---|
| Logical registration authority/writer | **W02** | Validates the approved PRIV-004 policy and writes the durable `ACCOUNT_REGISTRATION` consent evidence as part of the W02 registration state machine. |
| Historical migration author | **W01** | W01 authored and registered D1-01 order 760, which created `public.consents`. This historical fact is immutable and is not an ongoing runtime authority. |
| Forward migration stewardship | **W02 for future registration-consent schema changes** | Any future change to this table for W02 registration semantics must be a new append-only W02-owned D1-01 migration, reviewed and rehearsed before any remote apply. Do not edit or reassign order 760. |
| Physical PostgreSQL owner | `neondb_owner` | Database object owner only; not the product/domain authority. |
| Runtime database principal | `luckread_runtime` | Current shared DML role. Its ACL does not distinguish W01 from W02 and therefore does not itself enforce the logical ownership boundary. |

## 3. Canonical and legacy code paths

- Canonical W01 ingress: `workers/W01-payload/src/app/auth/register/route.ts` forwards one bounded request to W02 `POST /internal/auth/registration/execute`.
- Canonical W02 command: `workers/W02-identity/src/auth/registration-operation-route.ts` invokes the fenced registration coordinator and `workers/W02-identity/src/neon/registration-consent-postgres.ts`.
- The W02 consent writer persists and verifies the immutable registration evidence in its own PostgreSQL transaction. The admitted consistency model is a durable recoverable state machine; no shared SQL transaction with Better Auth is claimed.
- Legacy W01 writer: removed from current source along with its isolated rehearsal and recovery-only fencing migration. W01 no longer implements or stores registration idempotency, identity or consent state.
- The old `contracts/persistence/AUTH-001-stale-reservation-recovery-contract.v1.json` describes the former W01 envelope-based registration implementation. It remains historical compatibility evidence and does not override the newer canonical W02 authority contract. Do not delete it or its migration history as part of this decision.

## 4. Database enforcement boundary

The read-only production catalog snapshot dated 2026-12-22 found:

- `public.consents` has 16 columns and 14 indexes and currently contains zero rows.
- The table has its primary key and NOT NULL columns, but no CHECK, foreign-key, additional UNIQUE constraints, non-internal triggers, RLS policies or dependent views.
- `luckread_runtime` has DML ACL `arwd`; the physical table owner is `neondb_owner`.
- W01 and W02 currently share the same runtime database principal. Therefore source-level sole-writer behavior is not equivalent to database-principal isolation.

This decision does not pretend the above is stronger than it is. Database-level semantic enforcement, per-Worker database privilege isolation, deployed/external reader inventory, and retention/withdrawal/erasure execution remain separate acceptance items. No ACL, trigger, constraint, owner or row is changed by this source-only PR; the table drop is a separate forward-only order-860 migration and is not executed by this PR.

## 5. Consistency and lifecycle

- Registration consent is committed by the W02 coordinator after the W02 identity ID is durably journaled under the current lease.
- If consent commit acknowledgement is uncertain, the next fenced owner retries the same consent ID, identity ID, policy version, retention deadline and source authority. The process-restart PostgreSQL 18 rehearsal is recorded in REG-S2.
- The implementation uses a separate consent transaction. The governing terminal-authority decision permits this durable recoverable fallback when a single Better Auth/Neon transaction cannot be proven.
- This decision assigns the registration-time `ACCOUNT_REGISTRATION` write to W02 only. It does not claim that the broader PRIV-002 withdrawal, legal-hold, erasure, export or retention-purge lifecycle is implemented. Those operations require their own explicit lifecycle owner and acceptance evidence under the global data-lifecycle contract.

## 6. Migration and compatibility rules

1. Keep W01 order 760 and all applied migration history unchanged.
2. Retire W01 runtime persistence and recovery code. Preserve immutable order-760 migration history; remove the unapplied order-780 fencing migration from the forward manifest; drop the empty legacy envelope table through W02-owned order 860 after all W02 prerequisites.
3. Do not dual-write consent from W01 and W02 on any canonical registration request.
4. Future registration-consent schema changes are authored as append-only W02 D1-01 entries and must pass the exact shared runner, disposable PostgreSQL 18 rehearsal, independent remote-runner review, grant/rollback review, and explicit remote-apply approval.
5. Do not grant W02 new privileges, change database ownership, apply DDL/DML, deploy Workers, change secrets/configuration, or cut over traffic under this document.

## 7. Acceptance disposition

| Acceptance item | Status |
|---|---|
| Governing contract identifies W02 as registration consent authority | **CONTRACTED** |
| Current canonical source path writes consent through W02 | **SOURCE VERIFIED** |
| W01 public registration route has no active consent write callsite in current-main source | **SOURCE VERIFIED; deployed/external status unknown** |
| W01 historical migration provenance retained without rewriting order 760 | **VERIFIED** |
| Database principal isolation between W01 and W02 | **NOT ESTABLISHED** |
| Database-level consent semantic/immutability enforcement | **NOT ESTABLISHED** |
| Deployed/external reader and rollback inventory | **INCOMPLETE** |
| Withdrawal, legal hold, retention and erasure runtime | **NOT VERIFIED** |
| Production W02 schema/runtime migration and cutover | **NOT AUTHORIZED / NOT VERIFIED** |

**Result:** the logical authority versus historical migration authorship ambiguity is resolved at the contract level. REG-S1/S2/S6 remain IN_PROGRESS/BLOCKED until operational exclusivity, schema/lifecycle enforcement, deployed-reader compatibility, and production runtime gates are evidenced.
