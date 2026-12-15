# Luckread Five-Database Neon Cutover Contract

- Contract ID: `LUCKREAD-DB-CUTOVER-NEON-5WAY`
- Version: 1.0.0
- Decision date: 2026-12-15
- Scope: Luckread Workers + Neon database runtime only
- Product status: pre-launch; no legacy D1 business-data migration is required
- Cutover mode: direct Neon-only switch; no dual-run, gray rollout, rollback window, or D1 runtime compatibility
- Rule: preserve existing Neon projects, schemas, roles, and records; initialize only missing objects after checking the migration ledger

## 1. Architecture decision

Use five independent Neon projects and five independent PostgreSQL compute endpoints. Keep the business domains isolated; communicate across domains through existing Worker service bindings and APIs. Do not introduce cross-database joins or distributed transactions.

| Domain | Neon project | Database | Decision | Current state |
|---|---|---|---|---|
| D1-01 Identity | `luckread` | `luckread` | Production core; migrate dedicated Workers | Existing schema retained; runtime role verified |
| D1-02 Content | `luckreadpro` | `luckreadpro` | Production core; migrate after reviewed schema apply | Project exists; schema apply still required |
| D1-03 Governance | `luckread_governance` | `luckread_governance` | Production core, but later gated phase | Project exists; schema is not ready for full cutover |
| D1-04 Finance | `luckread_finance` | `luckread_finance` | Production core; completed for W07 | Schema applied; W07 deployed; runtime privileges verified |
| D1-05 Analytics | `allluck` | `allluck` | **Provision, but do not cut over to production business writes yet** | Project retained; no production ingestion enabled |

Analytics is the one domain deliberately excluded from the current production cutover. It is not a transactional prerequisite for registration, content publishing, social interaction, membership, orders, or payments. Keeping it provisioned but idle avoids premature event collection, privacy/retention obligations, write amplification, and compute cost. Revisit it only after data purpose, consent, minimization, retention, erasure propagation, and aggregation policy are approved.

## 2. Runtime ownership and least privilege

- D1-01: W01 Payload, W02 Identity, W08 Creator, and W07 membership use the dedicated Identity Hyperdrive target. The runtime role has DML access to the 63 application tables; the append-only migration ledger is SELECT-only. Future tables default to SELECT until an approved migration grants required DML. The role cannot create schema objects or databases.
- D1-02: W03 Content and the D1-02 portion of W05 Social use the dedicated Content Hyperdrive target. The runtime role is separate from the migration/owner role. The remote schema must be applied and postflight-verified before deployment.
- D1-03: W06/W09/W10 ownership and physical schema definitions must be complete before changing their production bindings. Do not infer missing table fields or ownership.
- D1-04: W07 uses separate Identity and Finance Hyperdrive targets. The Finance runtime role may perform DML on the 29 W07 application tables; it has SELECT-only access to the append-only migration ledger. It cannot create objects in `public`, create databases, create roles, or act as superuser. Future tables/sequences created by `luckread_finance_migrator` inherit the approved runtime privileges.
- D1-05: no production business Worker may write to Analytics until its policy and deletion controls are approved.

Runtime roles must not perform schema DDL. Migration roles are separate, narrowly scoped, and used only by reviewed schema workflows. Hyperdrive caching remains disabled for database connections.

## 3. Production rollout order

1. **D1-04 Finance — complete for W07.** Keep the existing W07 deployment. Do not replay the 12 applied migrations. Preserve the separate Membership/Identity binding. Renewal remains disabled.
2. **D1-01 Identity — next.** Stage W01/W02/W08 on the dedicated Identity Hyperdrive target. Verify runtime grants, registration/session/identity rehearsals, and post-deploy health before moving traffic.
3. **D1-02 Content — after schema apply.** Run the reviewed schema-only workflow against the existing empty `luckreadpro` database. The workflow must verify its append-only ledger and exact catalog. Then validate W03/W05 runtime behavior before deploying their new bindings.
4. **D1-03 Governance — after ownership/schema closure.** Resolve missing or incomplete physical schema definitions and owner reconciliation first. Only then run its separately reviewed schema and runtime gates.
5. **D1-05 Analytics — deferred.** Keep the project and runtime credentials isolated; do not enable production event ingestion or move Worker bindings.

## 4. Non-negotiable safety controls

- Never delete or recreate a Neon project to make a migration pass.
- Before every schema apply, inspect the target project, branch, database, role, and existing migration ledger. Apply only missing ledger entries in exact order.
- Never replay already-applied migrations or import D1 business data as part of this pre-launch cutover.
- Never run SQLite/D1 migration files directly against PostgreSQL; use the reviewed PostgreSQL-native artifacts.
- Do not print, commit, or copy database passwords or full connection strings into chat, logs, artifacts, or source control.
- Keep old D1/shared Hyperdrive resources only until every dependent Worker has been switched to and independently verified on Neon; then delete the unused legacy resources in the same cleanup batch.
- A changed Wrangler file or green static CI is not proof of production deployment.
- A production cutover is complete only after the live Cloudflare binding, runtime-role privileges, database schema/ledger, Worker smoke tests, and health checks all agree.
- Do not enable membership renewal or execute real payment/refund flows as part of database cutover validation.

## 5. Acceptance checklist

A domain may be marked `CLOSED` only when all are true:

- [ ] Dedicated Neon project, branch, database, region, PostgreSQL major, and Hyperdrive ID match the approved contract.
- [ ] Runtime and migration roles are distinct; runtime has only required DML and no DDL/database/role administration.
- [ ] Existing schema and migration ledger are reconciled; only missing reviewed migrations were applied.
- [ ] Exact schema catalog, indexes, constraints, triggers, functions, and foreign keys pass postflight.
- [ ] Existing data is preserved; no unintended business rows were imported.
- [ ] Production Worker has zero D1 bindings for the cut-over domain and the intended Hyperdrive binding is live.
- [ ] Runtime smoke tests and domain-specific end-to-end checks pass.
- [ ] Forward-fix deployment and operational health checks pass; rollback planning is not part of this pre-launch cutover.

## 6. Current status vocabulary

Use only: `OPEN`, `IN_PROGRESS`, `BLOCKED`, `FIXED`, `VERIFIED`, `CLOSED`.

Current disposition:
- D1-01 Identity: `IN_PROGRESS` — schema and runtime role are present; dedicated Worker cutover remains staged.
- D1-02 Content: `BLOCKED` — source inventory is green; reviewed remote schema apply and runtime postflight remain.
- D1-03 Governance: `BLOCKED` — physical schema/ownership closure is incomplete.
- D1-04 Finance: `VERIFIED` — W07 production cutover and runtime-role privilege postflight completed.
- D1-05 Analytics: `OPEN` — intentionally deferred by architecture decision; retain project without enabling ingestion.
