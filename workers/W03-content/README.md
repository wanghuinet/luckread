# W03 — Content / Article / Media / Translation

Canonical Worker role: **Content / Article / Media / Translation**.

The directory `workers/W03-content` is the canonical physical path for W03; Worker authority remains defined by the Worker Master.

Current authoritative ownership:
- Primary Tasks: T05, T06, T07, T15
- Primary D1 authority: D1-02
- Canonical source of responsibility: `docs/04-WORKER-MASTER-v1.0.md`
- Canonical feature mapping: `docs/02-FINAL-MAPPING-v1.0.md`

Content implementation boundary:
- Content/article/media/translation authoritative writes belong to W03 / D1-02.
- W04 owns feed/recommendation/search derived projections and is not the content source of truth.
- W01 remains the public API / Gateway boundary.
- No new Worker or D1 is introduced by this role reconciliation.

The previous README description of W03 as a feed/read-model boundary was a stale physical-path description and is superseded by the current canonical Worker Master. No historical document or topology is deleted or rewritten by this change.


## Current Neon target and cutover verification

- W03's live deployment has completed the controlled D1-02 Neon cutover and uses the dedicated `luckread-content-neon` Hyperdrive.
- Production cutover validation now requires the current-target audit in `contracts/database/neon-five-database-current-target-audit.v1.json`, including the exact Neon project/branch, endpoint, migration ledger, runtime role and Hyperdrive identity. Historical remote-schema evidence alone is not sufficient.
- The current `luckreadpro` target is verified with 29 public tables and 4 migration-ledger rows. No legacy D1 business-data import was performed or authorized.
