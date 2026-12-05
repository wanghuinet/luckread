# LuckRead GitHub Actions CI Governance Contract v1.0

**Status:** Phase 1 baseline and governance contract  
**Scope:** `.github/workflows/**`, CI-related repository policy and supporting documentation. This contract does not change application runtime behavior, Worker deployment configuration, Neon schemas, Payload core, Better Auth core, or restore D1 as a runtime database.

## 1. Why this governance exists

The CI system must provide fast, relevant, trustworthy feedback for development. It must not make every small change run unrelated App, Worker, database-migration, live-E2E, provisioning, and deployment workflows.

A workflow file is not automatically useful merely because it exists. Conversely, a workflow must not be deleted merely because it has not run recently: it may be manually dispatched, scheduled, reusable, a production release path, or a required status check.

## 2. Observed baseline (2026-12-05)

Read-only inspection of the current `main` branch found:

- **175** YAML workflow files under `.github/workflows/`.
- At the time of inspection, GitHub reported **581 queued** and **5 pending** workflow runs. These are repository-wide run counts, not job counts, and are time-sensitive.
- The queued sample contained many `pull_request` runs associated with the same head branch, `feat/phase5a-trial-consent`, spanning unrelated areas such as App, W04, W07, W01, moderation, and historical Neon/D1 migration rehearsal workflows.
- PR #2469 was previously observed to fan out to 34 workflows. This is a strong signal of excessive trigger fan-out, not proof that all 34 checks are redundant.
- The branch-protection endpoint could not be read with the current GitHub integration permissions (HTTP 403). Therefore required-check names are **not yet verified** and destructive retirement must remain blocked until they are inspected by an authorized repository administrator.

These observations justify a full CI governance pass. They do not justify deleting 175 workflows in bulk.

## 3. Design principles

1. **Change-aware execution:** ordinary source changes run only the checks for affected components plus a small, deliberately chosen set of cross-cutting checks.
2. **One authoritative check per concern:** duplicate lint, typecheck, contract, build, migration validation, and security checks should be consolidated or explicitly justified.
3. **Fast feedback first:** cheap static checks run before expensive integration, live E2E, provisioning, or deployment jobs.
4. **Risk-based expansion:** payment, subscription, ledger, auth/session, authorization, data migrations, security boundaries, and release changes receive additional mandatory checks when their actual paths or contracts change.
5. **No hidden skip success:** path-filtered workflows must expose stable check behavior. Required checks must not remain permanently pending when a workflow is skipped. Use a small always-running router/aggregator or stable required workflow where necessary.
6. **Concurrency with safety:** cancel superseded PR validation runs for the same PR/ref, but never cancel production deployments, release publication, migration apply, or other non-idempotent operations.
7. **Read-only by default:** CI validation must not mutate production resources. Provisioning/deployment/migration-apply workflows require explicit manual approval, protected environments, and narrowly scoped credentials.
8. **Historical migration evidence is not runtime authority:** D1-named workflows must be classified individually. Historical D1 migration/rehearsal evidence may be retained as archived/manual-only evidence; it must not silently reintroduce D1 runtime dependencies or execute automatically on unrelated PRs.
9. **One governance PR per coherent stage:** avoid dozens of micro-PRs and avoid triggering a full repository CI storm from CI-only edits.
10. **No unapproved merge:** this PR is a draft proposal and must not be merged without the user's explicit authorization.

## 4. Target workflow architecture

### A. Minimal routing layer

A small always-on PR router determines changed paths and publishes stable results. It should be cheap and should not build the App or deploy Workers. It must handle deleted/renamed files, shared contracts, lockfiles, root configuration, and changes spanning multiple components.

### B. Component validation

| Change area | Default validation |
|---|---|
| `app/**` | App lint/typecheck/unit tests and the appropriate native build validation |
| `workers/Wxx/**` or the actual Worker source roots | Only the affected Worker checks |
| shared Worker libraries/config | All directly dependent Worker checks, not every Worker by default |
| Neon schema/migrations | SQL/schema static validation and migration consistency; isolated PostgreSQL rehearsal only when relevant |
| API/OpenAPI/contracts | Contract/schema validation and consumers affected by the changed contract |
| H5 source (when present in the repository) | H5 lint/typecheck/build and shared-contract checks |
| docs-only changes | Markdown/link/contract lint only, unless a workflow definition or executable policy changed |
| release/deploy configuration | Dedicated release/deploy preflight; deployment remains protected |

The exact source roots and dependency graph must be discovered from the repository before implementing path filters. Do not assume all Worker code is under a single directory or that every shared file affects every Worker.

### C. Expensive and privileged workflows

Live E2E, external-service tests, infrastructure provisioning, schema apply, production deployment, release publication, and account/bootstrap workflows must not run on every ordinary PR. They should be triggered by explicit path/risk conditions, manual dispatch, protected release events, or a documented scheduled cadence.

## 5. Required workflow metadata and controls

Every active workflow must have:

- a clear unique purpose and owner/component;
- minimal `permissions` (default read-only; grant write only to the job that needs it);
- explicit triggers and path filters where appropriate;
- `concurrency` for supersedable PR validation only;
- pinned or controlled third-party actions according to repository security policy;
- bounded timeouts and sensible retry behavior;
- no production secrets in fork/untrusted PR contexts;
- documented reason when it intentionally runs broadly;
- clear separation between validation and deployment/mutation.

Avoid workflow-level broad `workers/**` and `app/**` filters when a narrower source or contract path is available. Do not add filters that omit root lockfiles, shared packages, code generators, worker manifests, or security policies.

## 6. Inventory classification rules

Each of the 175 current workflow files must be assigned exactly one status:

- **KEEP-REQUIRED:** unique, necessary check or protected release/security gate.
- **KEEP-ON-DEMAND:** manual, scheduled, live E2E, provisioning, migration rehearsal, or operational workflow.
- **CONSOLIDATE:** overlaps another workflow; merge responsibilities only after proving equivalent coverage.
- **RETIRE-ARCHIVE:** obsolete, superseded, or completed one-time workflow, with dependencies and required checks cleared.
- **INVESTIGATE:** unclear owner, trigger, run history, caller/callee relationship, or required-check status.

No file may be deleted until its trigger types, recent run history, reusable-workflow references, external callers, deployment/migration side effects, and required-check dependencies are checked.

When archiving, preserve the original file byte-for-byte under a dated directory outside `.github/workflows/`, for example `docs/archive/github-actions/2026-12/`. Archived YAML must not remain in the active workflow discovery directory.

## 7. Safety gates before retiring any workflow

Retirement is blocked until all are true:

1. Workflow file and full trigger configuration have been reviewed.
2. Recent run history and manual/scheduled usage have been checked.
3. `workflow_call` callers and local action/script dependencies have been searched.
4. Branch protection and ruleset required checks have been inspected by an authorized administrator.
5. Replacement coverage is identified and demonstrated.
6. The exact original file is preserved in the archive.
7. A representative PR confirms the replacement check reports a terminal success/failure rather than a permanently pending status.
8. Deployment, production mutation, and migration workflows are explicitly excluded from unsafe automatic execution.

## 8. Acceptance criteria

The governance is accepted only when:

- a normal App-only change does not start unrelated Worker, Neon, or live production workflows;
- a single Worker change does not start all Worker suites unless a documented shared dependency requires it;
- docs-only changes do not fan out to application builds and live E2E;
- shared-contract changes run the affected consumers, with the dependency reason visible;
- a PR update supersedes stale validation runs without cancelling protected release/deployment operations;
- critical auth, authorization, payment/subscription/ledger, migration, security, and release gates remain effective;
- all required checks are stable and do not remain pending because of path filtering;
- queued/pending run counts and per-PR workflow fan-out are measured before and after using comparable events;
- archived workflows cannot be executed by GitHub Actions;
- no D1 runtime is restored by CI governance.

## 9. Phased execution plan

### Phase 1 — Baseline and classification
- Freeze the current workflow inventory by commit SHA.
- Inspect all 175 workflow files, trigger filters, permissions, concurrency, callers, scripts, and run history.
- Produce a per-file KEEP / ON-DEMAND / CONSOLIDATE / RETIRE / INVESTIGATE matrix.
- Obtain required-check/ruleset visibility from an authorized administrator.

### Phase 2 — Trigger and concurrency repair
- Fix broad triggers and missing path filters for high-fan-out workflows.
- Introduce or normalize PR concurrency for safe validation workflows.
- Separate validation from live E2E, provisioning, deployment, and mutation.
- Preserve stable required status checks.

### Phase 3 — Consolidation and retirement
- Merge proven duplicates.
- Archive and remove only workflows that pass every retirement safety gate.
- Keep historical migration evidence out of active automatic PR fan-out.

### Phase 4 — Verification and operational baseline
- Test representative App-only, Worker-only, shared-contract, Neon migration, docs-only, and release changes.
- Compare workflow fan-out, queue volume, runtime, and coverage.
- Publish the final inventory and ownership/maintenance rules.

## 10. Current limitations and explicit non-claims

This Phase 1 contract does not claim that all 175 files have already been semantically audited, that any workflow is safe to delete, or that branch-protection requirements are known. The current integration could not read branch protection. No workflow has been deleted, disabled, or moved by this change. No existing PR has been merged or rerun.

The next implementation stage must complete the per-file inventory and obtain the required-check list before making destructive changes.


## 11. Phase 1 targeted audit findings (2026-12-05)

The following high-impact workflows were inspected directly, including their actual verifier scripts. This is a targeted audit, not yet a semantic review of all 175 files.

| Workflow | Evidence from implementation | Disposition |
|---|---|---|
| `mapping-0-structural-ci.yml` | Ran on every push/PR to main without path filters; runs Mapping 0, entity, evidence freshness and Batch G scripts. It explicitly checks current `main`, not the PR checkout. | KEEP; path-filter to alignment/entity/evidence inputs and validator scripts; retain main/dispatch semantics pending required-check review. |
| `three-client-development-contract.yml` | Its verifier reads the three-client contract, `app/lib/api-client.ts`, the APP API-boundary checker and W01 UI source roots; it does not scan all Worker directories. | KEEP; replace broad `app/**` and `workers/**` with actual inputs. |
| `contract-admission-v2.yml` | Runs a multi-domain contract matrix, semantic validation, feature/entity/payload/alignment checks, R4/R5 and OpenAPI lint. Broad `docs/**` and `scripts/**` caused unrelated docs/scripts to launch this suite. | KEEP; retain `contracts/**` because the suite validates the contract graph, but replace generic docs/scripts globs with the explicit documents and validator scripts consumed by the workflow. |
| `security-hardening.yml` | Its script validates authz artifacts and recursively scans source files across app, workers, server, packages and related roots. | KEEP broad source coverage; add safe PR concurrency rather than weakening the security scan. |
| `worker-directory-drift-gate.yml` | Its script checks the exact canonical 12-Worker directory set. A new/deleted Worker can be represented by files anywhere under `workers/**`. | KEEP broad Worker path trigger for now; add PR concurrency. Narrowing this requires a reliable tracked Worker registry/manifest first. |
| `unified-cl-preflight-report.yml` | Read-only report; triggers only when its own validator/tests/package metadata change or manually. | KEEP-ON-DEMAND; not an implementation-admission or deployment gate. |
| `w03-content-runtime-ci.yml` | Uses W03 source plus explicit shared schema, transport and OpenAPI inputs. | KEEP; dependency-aware trigger, review exact shared-contract dependencies in full inventory. |
| `w07-subscription-runtime-ci.yml` | Covers W07 plus W01 payment/subscription adapters, W06 governance, W08 creator, transport contracts and subscription/payment evidence. It is an expensive risk-specific suite. | KEEP-REQUIRED for affected payment/subscription paths; do not remove cross-worker dependencies without consumer analysis. |

### 11.1 Changes applied in the governance branch

The following workflow changes are now part of this draft PR:

- Mapping 0 triggers only for alignment/entity/evidence inputs, its own validator scripts, the orphan disposition register, or its workflow definition.
- Three-client contract triggers now follow the verifier's actual inputs: its contract, APP API client/boundary checker, W01 UI roots and verifier.
- Contract Admission no longer uses catch-all `docs/**` and `scripts/**`; it keeps all contract changes in scope and names the documents and validator scripts used by the workflow.
- Safe PR concurrency was added to Mapping 0, Three Client, Security Hardening, Worker Directory Drift and Contract Admission. Superseded PR validation may be cancelled; push-to-main and non-PR runs are not cancelled by this setting.
- Security Hardening and Worker Directory Drift retain broad source/path coverage for documented reasons.

### 11.2 Known issues not changed yet

- Mapping 0 currently checks `main` even on its PR event. This is its documented behavior, but it is not a PR-head validation. Contract Admission separately performs Mapping 0 checks on the PR checkout. Changing this workflow's semantics requires checking required status rules first.
- The exact required-check/ruleset list remains unavailable to the current integration (branch-protection API returned HTTP 403).
- The 175-file inventory has not yet been fully reviewed for reusable workflow callers, scheduled/manual usage, external side effects, and run history. No retirement decisions are authorized by this sample audit.
- Historical D1-named migration/rehearsal workflows remain unclassified until each file's execution behavior and dependencies are checked. This governance does not restore D1 runtime usage.



## 12. Phase 2 — PR fan-out concurrency normalization (2026-12-05)

A run-history sample for PR #2469 showed the same 34 distinct workflow definitions were started again for successive commits. The first three observed commit groups contained 35, 35 and 30 run records respectively (the first group included one extra push-triggered run for Worker Directory Drift). This is approximately 100 workflow-run records across three successive PR commits, with old-commit work remaining queued.

The 34 distinct workflow paths in the first commit group were:

- `neon-d1-01-reviewed-remote-schema-apply.yml`
- `neon-d1-03-w06-moderation-postgres-rehearsal.yml`
- `neon-d1-01-migration-ledger.yml`
- `moderation-runtime-source-ci.yml`
- `w04-following-feed-ci.yml`
- `app-mobile-ci.yml`
- `w06-neon-entrypoint-postgres18-ci.yml`
- `w01-homepage-e2e.yml`
- `worker-directory-drift-gate.yml`
- `w07-subscription-runtime-ci.yml`
- `logical-data-authority-gate.yml`
- `w01-creator-center-admin-e2e.yml`
- `1.0-d1-traffic-guard-ci.yml`
- `neon-d1-01-w07-membership-schema.yml`
- `w03-content-runtime-ci.yml`
- `neon-d1-01-w08-creator-schema.yml`
- `worker-d1-access-boundary-gate.yml`
- `api-contract-ci.yml`
- `worker-terminal-routing-gate.yml`
- `w10-queue-batch-ci.yml`
- `contract-admission-v2.yml`
- `neon-d1-01-w02-better-auth-schema.yml`
- `neon-d1-04-w07-refunds-billing-postgres-rehearsal.yml`
- `payload-implementation-admission.yml`
- `w01-auth-me-import-verification.yml`
- `creator-authorization-path-ci.yml`
- `neon-d1-01-schema-source-inventory.yml`
- `api-inventory-reconciliation.yml`
- `payload-foundation-ci.yml`
- `security-hardening.yml`
- `w06-audit-event-source-ci.yml`
- `mapping-0-structural-ci.yml`
- `three-client-development-contract.yml`
- `neon-d1-01-full-local-rehearsal.yml`

### 12.1 Standard concurrency policy applied

All 34 workflow definitions in the observed PR fan-out now use a per-workflow, per-PR concurrency group. For `pull_request` events, a newer commit cancels superseded validation for the same PR. For `push` and `workflow_dispatch`, `cancel-in-progress` evaluates to false. This keeps manual operations and main-branch work isolated from PR cancellation.

For workflows that already had a concurrency group, the group was normalized to distinguish PR validation from main/manual operations. This includes the reviewed remote schema workflows: their PR path performs local/static validation, while the actual remote apply remains gated behind explicit `workflow_dispatch`, exact main ref, confirmation input and release checks. PR concurrency cannot cancel a manual remote apply.

### 12.2 Duplicate push trigger fixed

The Worker Directory Drift Gate previously had an unscoped `push` trigger, so the first PR #2469 commit produced both a `pull_request` run and a duplicate `push` run. Its push trigger is now limited to `main`; PR validation remains enabled.

### 12.3 Observed effect in the governance PR

After normalizing concurrency across the 34-workflow fan-out set, the governance branch's Actions history showed **61 superseded PR workflow runs automatically cancelled**. The latest governance commit still had checks queued/running; the repository-wide snapshot at that moment was **149 queued and 14 pending**. This is a live snapshot, not a final performance benchmark.

The old queued runs belonging to PR #2469 are not retroactively affected because these changes are still on the draft governance branch. They take effect for other PRs only after this governance change is reviewed and merged. No attempt was made to cancel another engineer's PR runs.

### 12.4 Remaining validation

- Confirm all latest-head runs reach terminal states and pass/fail for meaningful reasons.
- Verify each workflow's branch/path behavior and ensure no remaining feature-branch push duplicates.
- Measure fan-out for representative App-only, single-Worker, contract-only and docs-only PRs after the policy is merged.
- Continue full 175-file classification; the 34-workflow sample is based on one payment/subscription PR and is not the entire repository inventory.


## 13. Repository-wide trigger-pattern scan

A repository-scoped code-search pass over the current default branch surfaced:

- **98** workflow files containing `pull_request` triggers.
- **98** workflow files containing `workflow_dispatch` triggers.
- **0** actual `on.schedule` triggers were found in the 175 workflow files. The earlier code-search hit for `schedule` in `w07-subscription-runtime-deploy.yml` was a string in its report payload, not a scheduled trigger.
- No `workflow_call` matches were returned by the search.
- Among the returned PR-trigger excerpts, Mapping 0 was the one clear no-path-filter case; its trigger was narrowed in this PR.

These are code-search counts, not a substitute for parsing every workflow file. In particular, the large manual-dispatch population means that "not recently run" is not sufficient evidence that a workflow is obsolete.

### 13.1 Broad path filters reviewed

The following broad filters were found and individually considered:

| Workflow | Broad input | Why it exists / decision |
|---|---|---|
| `security-hardening.yml` | `app/**`, `workers/**` and other code roots | The verifier recursively scans source files for authorization and mass-assignment hazards. KEEP broad security coverage. |
| `logical-data-authority-gate.yml` | `workers/**/src/**` | The gate verifies a repository-wide Worker data-authority invariant. KEEP broad coverage unless the verifier is redesigned around a proven dependency graph. |
| `worker-directory-drift-gate.yml` | `workers/**` | The check must notice new/deleted Worker directories, which can be represented by arbitrary files under a new/removed directory. KEEP broad path; its push event is now restricted to main. |
| `worker-d1-access-boundary-gate.yml` | `workers/**` | The verifier enforces a global no-D1 Worker access boundary. KEEP broad security coverage; do not mistake the historical D1 name for an active D1 runtime. |
| `neon-worker-hyperdrive-staging-ci.yml` | `workers/**/wrangler.jsonc` | This is a configuration-only pattern, not all Worker source. KEEP as a deployment-binding/configuration gate. |
| `three-client-development-contract.yml` | Previously `app/**` and `workers/**` | Its actual verifier has narrower inputs. Narrowed in this PR to the contract, APP API client/boundary checker and W01 UI roots. |
| `app-mobile-ci.yml` | `app/**` | Native App source changes generally require App validation. KEEP. |
| `contract-admission-v2.yml` | `contracts/**` | Its matrix validates shared contract domains and dependent registries. KEEP for contract changes; broad docs/scripts globs were removed and replaced with explicit consumed inputs. |

### 13.2 Why manual workflows are not automatically retired

The 98 manual-dispatch matches include one-time bootstrap, migration review/apply, live E2E, production release, operational diagnostics and resource provisioning. Their use may be infrequent by design. Each requires an owner, documented target, safety gate and evidence of whether the capability remains needed before any retirement decision.


## 7. Phase 3 — workflow inventory and retirement-candidate evidence (2026-12-05)

### 7.1 Inventory boundary

The default branch contains **175 workflow YAML files** under .github/workflows/. This phase adds an evidence-based classification of the first high-risk/one-time candidates; it does **not** claim that all 175 files have completed semantic review. Workflow API metadata confirms the sampled workflows are currently active; that only means enabled, not recently used or safe to remove.

The inventory must distinguish at least these operational classes:

1. Pull-request / push CI and required quality gates.
2. Production deployment and release workflows.
3. Remote database/schema migration and cutover workflows.
4. One-time identity, privilege, or resource bootstrap workflows.
5. Read-only diagnostics, inventory, and evidence collection.
6. Non-production connectivity / proof-of-concept workflows.
7. Legacy cleanup / destructive infrastructure operations.
8. Historical or superseded workflows awaiting dependency and evidence checks.

### 7.2 Sampled candidate classifications

| Workflow | Observed behavior / dependency | Phase 3 disposition |
|---|---|---|
| actions-execution-probe.yml | Manual dispatch plus a push trigger on edits to itself; checks only runner, checkout, repository instructions, contracts directory, and contract script. Workflow is enabled. | **RETIREMENT CANDIDATE — low-value probe.** First confirm no required status check, no operational runbook references, and no need for future runner diagnostics. If retired, move historical explanation to docs outside .github/workflows/. |
| admin-account-bootstrap.yml | Manual, read-only readiness audit. Runs scripts/verify-admin-account-bootstrap-readiness.mjs. The same readiness verifier is also referenced by L8 genesis bootstrap and other auth verification/CI workflows. | **KEEP — shared safety verifier entry point.** It does not grant an admin or access production by itself. Do not delete the shared verifier or this manual preflight merely because its name says bootstrap. |
| l8-genesis-bootstrap.yml | Protected-main and protected GitHub Environment approval gates, then calls readiness verifier and scripts/execute-l8-genesis-bootstrap.mjs to perform the one-time first L8 grant through W01/W02. | **BLOCKED / KEEP UNTIL VERIFIED COMPLETE.** Related change-control document states PR #1299 was proposed, not merged/deployed, and no production mutation had occurred; it explicitly says not to delete bootstrap code before the first L8 is granted and independently verified. Only after successful grant, read-back, MFA, and audit confirmation may a separate cleanup PR remove the temporary entry points. |
| luckread-2-0-one-time-launch.yml | Manual production launch workflow; deploys W02/W03/W01, applies remote D1-02 migrations, and smoke-tests production. Its W03 validation explicitly checks a D1_02 binding. | **BLOCKED — historical production launcher, not safe to re-run or delete by filename.** This workflow is not evidence that D1 was restored as the current runtime. Verify deployed W01/W02/W03 state, migration ledger, release provenance, and current production architecture first. Preserve as an auditable historical path until reconciliation is complete; do not use it for routine releases. |
| dependency-lock-bootstrap.yml | Push-to-main on package.json and manual dispatch; has contents: write, runs npm install --package-lock-only, then commits and pushes package-lock.json directly to main. The lockfile currently exists. | **FIXED IN THIS PR — read-only consistency validation.** Replaced the contents: write permission and direct-to-main npm lockfile commit/push with pull_request + main push + manual validation triggers, contents: read, PR-scoped concurrency, and npm ci --ignore-scripts. Regeneration is now a normal reviewed repository change rather than an automated main-branch mutation. |
| retire-legacy-cn-redirect.yml | Manual Cloudflare API operation that deletes one exact redirect rule after explicit typed confirmation and verifies deletion. | **KEEP AS CONTROLLED DESTRUCTIVE OPERATION until domain state is reconciled.** It is not a CI workflow. Confirm the live luckread.cn zone/rule and business decision before execution or retirement. Never auto-trigger it or delete the workflow while the legacy rule may still exist. |
| tidb-jim-db-connectivity-smoke.yml | Manual, explicitly non-production TiDB TLS/database connectivity smoke against jim_db; permissions are empty and the job requires a boolean confirmation. | **REVIEW / POSSIBLE ARCHIVE.** It is a POC-style external database diagnostic, not part of the current Worker/Neon production runtime. Verify whether TiDB/JIM is still an approved integration and whether any runbook requires it; if not, archive the procedure outside the workflow directory. |
| w05-w12-physical-provision.yml | Controlled Cloudflare provisioning of W05-W12 minimal Worker shells, gated by a specific authorization artifact; emits provisioning evidence. | **KEEP AS AUDIT EVIDENCE UNTIL RESOURCE RECONCILIATION.** Check actual Cloudflare inventory and authorization/evidence record before considering retirement. Re-running it is an infrastructure mutation, not ordinary CI. |
| w06-audit-event-migration.yml | Manual D1-03 remote migration, verifies source CI, exact database binding, local SQL, remote preflight, applies migration, and verifies post-state. | **BLOCKED / HISTORICAL D1 MIGRATION PATH.** Do not run or delete until W06's current data authority and Neon migration/cutover evidence are reconciled. Its existence is not proof of active D1 runtime. |
| w09-d1-03-push-endpoint-migration.yml | Manual D1-03 remote migration with exact source SHA/main ancestry and fixed database identity checks, then remote apply and schema verification. | **BLOCKED / HISTORICAL D1 MIGRATION PATH.** Reconcile actual W09 push endpoint store and Neon/current runtime authority before retirement. No remote migration was run by this governance work. |
| w06-audit-event-source-ci.yml | Source validation workflow referenced as an admission requirement by the W06 migration workflow. | **KEEP — migration source gate dependency.** Do not remove independently of the migration workflow and its historical evidence/retirement decision. |

### 7.3 Important findings and required controls

- The L8 bootstrap is not an expendable one-time script yet. The repository's own change-control record says the first L8 grant had not been completed at the time of that record and explicitly conditions cleanup on successful production grant plus independent verification. The readiness script is also shared by other auth checks.
- The dependency-lock-bootstrap workflow was a concrete CI-noise and governance risk: it wrote directly to main after a package.json push. This PR removes that write path and converts the workflow into read-only PR/main/manual consistency validation using npm ci --ignore-scripts. A lockfile change must now be generated and reviewed as part of the normal PR.
- The 2.0 launch workflow and the W06/W09 D1 migration workflows are operationally dangerous historical paths. They contain explicit remote deployment or D1 mutation commands. Do not infer current production state from their filenames, and do not execute them as part of CI governance.
- The legacy CN redirect workflow is also a destructive infrastructure operation. It must remain manual and explicitly confirmed until the actual zone state is known.
- A workflow being enabled, old, manually dispatched, or apparently unused is not sufficient evidence for deletion. The Actions workflow metadata endpoint returned state=active for all sampled workflows; this says nothing about last successful run.
- Attempts to read per-workflow run history through the available GitHub fetch route were rejected by the endpoint allow-list. Therefore no last-run date or last-run conclusion is asserted in this phase.
- Branch protection required-check visibility remains blocked by the integration's 403 response. No candidate may be deleted until required-check names are confirmed through an authorized repository settings view.
- No workflow was deleted, disabled, dispatched, or used to mutate Cloudflare, D1, Neon, or production resources in this phase.

### 7.4 Next actions

1. Complete a structured 175-file inventory, recording trigger type, branch/path filters, concurrency, permissions, environment approvals, deploy/migration/provisioning side effects, referenced scripts, and required-check status.
2. Verify the new dependency-lock consistency workflow passes on PR and main; maintainers regenerate package-lock.json in a normal reviewed PR when dependencies change.
3. Verify L8 genesis state against production and the change-control approval before creating the explicitly conditioned cleanup PR.
4. Reconcile deployed Worker and database authority before retiring any D1-named migration or launch workflow.
5. Confirm required status checks with repository administration access before any deletion.
6. Only then retire proven one-time probes and obsolete workflows in one controlled PR; preserve non-YAML historical records under docs/archive/github-actions/, never under .github/workflows/.


## 8. Phase 4 — separate infrastructure provisioning and production deployment from CI (2026-12-05)

### 8.1 Newly verified unsafe trigger coupling

The next targeted review found three workflows where a protected-main push could previously perform a real infrastructure or production operation rather than only validate source:

| Workflow | Previous trigger-to-effect coupling | Remediation in this PR |
|---|---|---|
| neon-d1-03-hyperdrive-provision.yml | A matching push to main (workflow/script changes) ran the provision job and could create/reuse the D1-03 governance Hyperdrive resource using Cloudflare and Neon credentials. | Split into credential-free PR/main validation and a manual workflow_dispatch provision job. Manual path requires protected main and exact CREATE_D1_03_NEON_HYPERDRIVE confirmation. Script receives workflow_dispatch, matching its existing safety contract. |
| auth-013-w04-projection-queue-provision.yml | Merging the exact authorization artifact to main automatically called Cloudflare Queues create operations for the W04 projection queue and DLQ. | Split into credential-free PR/main authorization validation and a manual workflow_dispatch provision job. Manual path requires protected main and exact CREATE_W04_AUTH013_PROJECTION_QUEUES confirmation; the authorization artifact is revalidated before any API operation. |
| neon-runtime-cutover-deploy.yml (W05 Social) | A matching push to main changing workers/W05-social/wrangler.jsonc automatically deployed W05 and promoted the new version to 100% traffic after cutover evidence checks. | Split into PR/main/dispatch validation and a deployment job that only runs on workflow_dispatch, protected main, an exact source SHA contained in main, and explicit DEPLOY_W05_NEON_CUTOVER confirmation. Validation checks imported-data/cutover evidence, D1-free Neon config, expected Hyperdrive identities, schema admission, and lockfile install before deployment. |

These changes do not run the provisioning or deployment jobs. They only change future execution controls. No Cloudflare resources were created, no queue was provisioned, and no Worker version was deployed or promoted by this governance PR.

### 8.2 Related workflows classified, not changed

- neon-d1-01-hyperdrive-provision.yml already separates PR/main credential-free validation from manual protected-main provisioning; it is the reference pattern used for D1-03.
- neon-runtime-cutover-w03.yml already separates PR validation from manual deployment, requires an exact source SHA contained in protected main, and requires explicit DEPLOY confirmation.
- neon-runtime-cutover-w07-d101.yml, moderation-runtime-deploy.yml, and w07-subscription-runtime-deploy.yml are already manual-dispatch operations with protected-main and typed confirmation gates.
- auth-013-w04-derived-projection-destination-provision.yml is named “provision” but the inspected job verifies/adopts an existing KV destination and uploads evidence; it is not the same as the W04 queue-creation workflow. Keep its classification as a read/verification operation unless its API calls are shown to mutate.
- auth-013 queue resource provisioning, W06 synthetic DLQ purge, and W06 queue runtime evidence are manual operational workflows, not ordinary CI. Preserve their dispatch-only nature and synthetic-target constraints.

### 8.3 Operating rule adopted

A merge to main may run source validation, schema-plan validation, contract checks, and read-only resource inventory. It must not, by itself, create infrastructure, change a production Worker version, promote traffic, purge a queue, apply a remote schema, or change production routing. Those actions require a separate manual dispatch from protected main, an immutable source SHA where relevant, a typed target/action confirmation, and the existing change-control/readiness evidence.

This is a governance rule, not blanket permission to add manual buttons without safeguards. Each dispatch workflow must still constrain the exact target, credentials, operation scope, and post-operation evidence. No dispatch was invoked in this phase.


### 8.4 Physical Worker provisioning and authorization-scope reconciliation

Further review found two more push-triggered Cloudflare mutation paths:

| Workflow | Previous behavior | Current disposition in this PR |
|---|---|---|
| w05-w12-physical-provision.yml | A push of the provisioning authorization artifact to main could create missing W05-W12 Worker resources by deploying minimal health-compatible shells. | **Converted to explicit manual provisioning.** PR/main runs validate the exact authorization and Worker list without Cloudflare credentials. Actual creation requires workflow_dispatch from protected main, a source SHA contained in main, and PROVISION_W05_W12_PHYSICAL_WORKERS confirmation. Existing Workers are inventoried and not redeployed by this operation. |
| w04-physical-provision.yml | A push of the authorization artifact or W04 source to main could deploy the full W04 source, verify the AUTH-013 queue consumer, and invoke live runtime evidence. | **Provision/deploy job removed and replaced with read-only admission.** The authorization artifact's scope permits only a minimal /health bootstrap shell. The old workflow's full-runtime deployment, queue-consumer activation, and live evidence exceeded that stated scope. This PR blocks those mutations until a separate owner-approved change-control record authorizes the full W04 runtime and AUTH-013 activation. |

The W04 authorization record is not silently broadened. Its original authority remains limited to a minimal bootstrap shell with no D1, Service Binding, route, queue consumer, projection store, or public API behavior. A future full W04 deployment must have a new explicit approval and a separate deployment workflow.

The W05-W12 artifact authorizes only missing physical Worker resources with minimal health-compatible shells and explicitly excludes D1 bindings, Service Bindings, routes, queue consumers, projection stores, and public API behavior. The new manual workflow preserves that limited scope. It does not deploy the full W05-W12 application implementations.

### 8.5 Deployment-path sample

A targeted sample of eight other deployment/release workflows found W01 Payload, W02, W03 content, W06, Moderation, and W07 subscription deployments are already manual-dispatch operations with protected-main and typed confirmation gates (some also require exact source SHA and GitHub Environment approval). App production release, Android beta release, and OTA update are also manual-dispatch workflows with explicit build/publish/environment inputs. The W05 Social push-to-production workflow was the outlier in this sample and is now corrected. This is a sample, not a complete review of every deployment workflow in the repository.


### 8.6 Validation-vs-deployment gate correction

The first PR run of the revised W05 workflow failed at the production cutover authorization assertion because the global production authorization is intentionally absent. This was the correct safety result for a non-deployment PR, but the assertion had initially been placed in the shared validation job, incorrectly making ordinary PR validation require production cutover approval.

The assertion was moved into the manual deploy job. PR/main validation continues to check source SHA (on dispatch), D1-free Neon configuration, Hyperdrive identities, schema admission metadata, and dependency installation. The production data-import/cutover authorization is now checked only after the explicit manual deployment gate is entered. The earlier failed run belongs to a superseded PR head; the corrected head must still complete its own CI before this PR is considered green.


## 9. Phase 7 — remote migration workflow safety sample (2026-12-05)

A targeted sample of ten migration workflows was inspected for trigger type, job-level execution conditions, source-SHA pinning, typed confirmation, and remote mutation commands.

### 9.1 Remote migration execution controls

- The sampled W01 user-profile, W01 Better Auth profile projection, W01 username redirect, W02 role assignment, Social-001 follow, Moderation D1-03, Report/Appeal D1-03, W06 audit-event, and W09 push-endpoint migration workflows are manual-dispatch operations. Their remote commands are not triggered by ordinary PR or main pushes.
- The reviewed Neon D1-01 through D1-05 remote schema apply workflows use PR/main events for credential-free validation and separate manual dispatch for remote apply. They require target-specific confirmation and release/readiness evidence. Local PostgreSQL 18 rehearsals are distinct from remote Neon apply.
- The remote migration commands found in these files include wrangler D1 remote reads and migration applies. They remain historical/controlled migration paths and must not be treated as proof that D1 is the current runtime database.
- This sample found no additional automatic remote D1 migration triggered by a normal main push. It is a targeted sample, not a complete proof for every migration workflow.

### 9.2 Disabled legacy migration entry point

w01-media-owner-migration-execution.yml is manual-dispatch only, but its execution job is explicitly disabled with if: false. The workflow's own comment states it targets legacy D1 while W01 now runs on Neon Hyperdrive, and it must not execute until a Neon-native migration workflow is reviewed and provisioned.

Disposition: **KEEP DISABLED / BLOCKED RETIREMENT.** Do not remove its historical migration plan or run it against D1. First establish whether the media-owner schema change has a Neon-native replacement and verify the production schema/migration ledger. Once replaced and independently verified, archive the D1 execution workflow and its evidence references in a dedicated cleanup PR.

### 9.3 Migration workflow policy

- PR and push events may run local SQL planning, source checks, schema validation, migration-ledger checks, and PostgreSQL rehearsals without production credentials.
- Remote D1 or Neon reads that disclose production data must be manually dispatched and narrowly scoped.
- Remote DDL, data mutation, and production cutover require a separate manual dispatch, protected-main source provenance, typed target confirmation, release/readiness evidence, and post-apply verification.
- A workflow whose job is intentionally disabled is not equivalent to a safely retired workflow: preserve its historical intent and dependency references until the replacement is proven.


## 14. Phase 3 — One-time, bootstrap and operational workflow disposition (2026-12-05)

A second targeted review inspected seven previously flagged workflows and the scripts called by the bootstrap paths. This is a risk/disposition review, not authorization to execute or retire them.

| Workflow | Verified behavior | Disposition / required action |
|---|---|---|
| `actions-execution-probe.yml` | Manual dispatch plus a push limited to changes to its own workflow file on main. Read-only runner/contract-baseline probe; no production credentials. | KEEP-ON-DEMAND. The self-file push is narrowly scoped and does not justify retirement by itself. |
| `admin-account-bootstrap.yml` | Manual-only readiness audit. Calls `verify-admin-account-bootstrap-readiness.mjs`; no production credentials or direct mutation in the workflow. The verifier checks W02/W08 code, AUTH-007 evidence, MFA/replay protections, protected-main admission and the L8 request. | KEEP-ON-DEMAND as a read-only preflight. Do not confuse this readiness audit with the separate grant workflow. |
| `l8-genesis-bootstrap.yml` | Manual-only, protected-main gate, serialized concurrency, dedicated GitHub Environment approval, OIDC audience-bound token, read-only production preflight followed by a one-time W01/W02 super-admin grant. The readiness verifier requires the request JSON to exist and be valid; that request file was not present at the audited governance head, so readiness is fail-closed. | KEEP-BLOCKED until the request artifact is present, valid, approved and independently rechecked. Never auto-trigger, bypass the Environment, or retry a failed grant blindly. No bootstrap was executed. |
| `dependency-lock-bootstrap.yml` | Active PR/main validation only for root package manifest/lockfile or its own workflow; uses `npm ci --ignore-scripts` and read-only permissions. | KEEP-REQUIRED. Despite its historical filename, this is current lockfile consistency CI, not a one-time bootstrap. |
| `luckread-2-0-one-time-launch.yml` | Manual launch path that can deploy W02, apply remote D1-02 migrations, deploy W03 and W01, then run production smoke checks. It relies on a historical launch marker and still asserts the W03 D1_02 binding/database ID. | HIGH-RISK / BLOCKED FOR RETIREMENT AND EXECUTION REVIEW. This is not a harmless historical check: it is a live production mutation path with legacy D1 coupling. Before any dispatch, reconcile the current W01/W02/W03 production architecture, D1 retirement/cutover state, migration ledger, and replacement release path. Do not run it as part of CI governance. A separate owner-approved change-control decision is required to disable/archive it or replace it with a current release workflow. |
| `retire-legacy-cn-redirect.yml` | Manual destructive Cloudflare Rulesets operation. It validates the exact zone ID, rule ref and full redirect shape before deleting one matching rule, then reads back to verify removal. It does not currently require protected-main dispatch or a GitHub Environment approval. | KEEP-ON-DEMAND / HARDEN BEFORE USE. Add protected-main admission and a protected Environment approval, and bind the target zone to trusted repository configuration rather than relying only on operator-supplied input. No redirect was changed. |
| `tidb-jim-db-connectivity-smoke.yml` | Manual-only, requires explicit non-production boolean, empty GitHub permissions, verifies TLS identity, restricts database to jim_db and uses a session-scoped temporary table. | KEEP-ON-DEMAND if the non-production TiDB POC remains in scope; otherwise INVESTIGATE ownership. It is not a production migration workflow and does not justify automatic PR execution. |

### 14.1 Critical distinction: historical launch marker is not current deployment authority

The 2.0 launch marker still contains `LAUNCH_2_0_R9=AUTHORIZED_BY_MAIN_MERGE`. That marker proves only that the historical launch was authorized at the time it was created. It does not prove that the present-day D1_02 binding, remote migration target, Worker deployment order, or production architecture remains valid. The one-time launch workflow therefore must not be treated as a reusable release button.

### 14.2 Retirement and execution blockers

- The current GitHub integration still cannot read branch-protection required checks (previous response: HTTP 403). No active workflow has been deleted, disabled or archived.
- The L8 request artifact is absent at this audited head; the existing readiness script therefore blocks the bootstrap. This is an observed fail-closed condition, not a request to create or approve the artifact.
- The legacy CN redirect workflow has an exact-target deletion guard but lacks a protected Environment gate; its next operational use should wait for hardening.
- The 2.0 one-time launch workflow needs a separate production architecture/cutover review before any decision to retire or replace it.

No production resource, Cloudflare rule, Worker, database, account role, queue, or migration was changed during this audit.


## 15. Phase 3 — Legacy D1-02 mutation workflow risk review (2026-12-05)

A focused source review inspected the nine Social D1-02 migration workflows and the Moderation D1-03 migration workflow. These are not ordinary CI checks: they contain Cloudflare credentials and remote D1 mutation commands.

### 15.1 Social D1-02 execution paths

The following workflows are all manual-dispatch workflows that can execute remote D1 migration/verification operations:

- `social-001-follow-d1-02-migration.yml`
- `social-003-like-d1-02-migration.yml`
- `social-004-comments-d1-02-migration.yml`
- `social-005-favorite-d1-02-migration.yml`
- `social-006-share-d1-02-migration.yml`
- `social-009-block-mute-d1-02-migration.yml`
- `social-011-social-closure-d1-02-migration.yml`
- `social-013-repost-pin-d1-02-migration.yml`
- `social-015-reply-audience-d1-02-migration.yml`
- `social-017-notification-push-d1-02-migration.yml`

The first nine in this list plus SOCIAL-017 are ten workflows total. All use explicit typed confirmation and source-SHA checkout/validation. However, the audit found a material inconsistency in dispatch admission:

| Workflow group | Exact-main ref guard | GitHub Environment approval declared |
|---|---:|---:|
| SOCIAL-001, 003, 004, 005, 006, 009 | Not found | Not found |
| SOCIAL-011, 013, 015, 017 | Present | Not found |

The presence of a typed confirmation and a 40-character source SHA is not equivalent to protected-main admission, independent approval, or proof that D1-02 remains the authorized production data plane. The remote commands target the legacy D1-02/W05 configuration. These workflows must not be treated as current Neon migration tooling.

**Disposition: BLOCKED FOR EXECUTION REVIEW; KEEP HISTORICAL EVIDENCE.** Before any future dispatch, an owner must establish whether D1-02 is still an approved live target, reconcile each migration against the Neon cutover and migration ledger, and approve the exact source SHA and target. The six workflows without an exact-main guard need stronger admission controls before any use. Do not bulk-delete these files: they may be the only historical record of migration procedures and evidence.

### 15.2 Moderation D1-03 migration

`moderation-d1-03-migration.yml` is also a manual remote D1 migration path. It accepts a source SHA, checks a typed `APPLY` confirmation, verifies the moderation source CI result and target D1 binding, and distinguishes APPLY from VERIFY_ONLY. The inspected workflow does not enforce an exact main ref or a protected GitHub Environment approval. It can run remote D1 preflight and, in APPLY mode, execute the migration.

**Disposition: BLOCKED FOR EXECUTION REVIEW.** Do not dispatch APPLY until the D1-03 authority, current W06 runtime data plane, migration ledger and target approval are independently reconciled. The workflow's current static guards are useful but do not replace protected operational approval.

### 15.3 Governance consequence

- Manual-only does not mean harmless or obsolete. These workflows are dormant production capabilities.
- The workflow names and D1 bindings alone do not prove whether a database is still live, retired, empty, or superseded.
- Do not add these workflows to PR automation; do not run them as a cleanup test.
- The next hardening change should introduce a common protected-main + GitHub Environment approval + source-SHA ancestry check for any retained remote D1 mutation workflow, or an explicit fail-closed retirement state after owners confirm the replacement Neon migration path.
- The required-check API remains unavailable (HTTP 403), so no workflow deletion/disablement is authorized by this audit.

No D1 command was dispatched and no remote database was read or changed during this review.


## 16. Phase 8 — 175-file first-pass census and additional PR concurrency controls (2026-12-05)

### 16.1 Full-directory source census

At baseline default-branch SHA `d1675021011dd97fb540705996e1b977dfb2ba43`, the `.github/workflows/` directory contained **175 YAML workflow files**. All 175 files were fetched and passed through a first-pass source scan for:

- `pull_request`, `push`, `workflow_dispatch`, `schedule`, and `workflow_call` triggers;
- top-level permissions and concurrency declarations;
- references to repository secrets;
- common Worker deployment, Cloudflare resource mutation, and remote database migration commands;
- local reusable-workflow references.

This is a complete *file-coverage first pass*, not a claim that every workflow's called script, run history, external caller, artifact retention, and production side effects have received a full semantic review. Files not covered by a specific evidence-backed disposition remain **INVESTIGATE**. No workflow is eligible for deletion based on this scan alone.

### 16.2 Corrections to the trigger census

- The actual workflow directory contains **zero** `on.schedule` triggers. The earlier code-search result for `w07-subscription-runtime-deploy.yml` was a literal `schedule` field in a diagnostic/report payload, not a GitHub Actions scheduled trigger.
- The first-pass scan found no `workflow_call` declarations and no local `uses: ./.github/workflows/...` references in the 175 active workflow files.
- The earlier code-search counts of 98 files containing `pull_request` and 98 containing `workflow_dispatch` are search-hit counts, not a substitute for the per-file trigger inventory. A file can contain both triggers and comments/strings can create false positives.

### 16.3 Remaining PR validation concurrency normalized

The first 34 workflow definitions observed in PR #2469's repeated fan-out were normalized in the earlier phase. This update adds the same per-PR cancellation policy to 13 additional PR-triggered validation workflows:

| Workflow | Why concurrency is safe |
|---|---|
| `1.1-p0-cache-hardening-ci.yml` | Superseded cache-contract and W01 source validation can be cancelled; main pushes are not cancelled. |
| `analytics-events-live-security-e2e.yml` | Only the PR syntax/guard validation is cancellable; live negative probes remain manual-dispatch only. |
| `d21-contract-validation.yml` | Contract validation is read-only and supersedable on PR updates. |
| `priv004-policy-instance-admission.yml` | PR admission validation is read-only; push/manual events are not cancelled. |
| `priv004-production-readiness.yml` | PR readiness validation is read-only; push/manual events are not cancelled. |
| `repository-sbom.yml` | PR SBOM generation is supersedable; main and manual evidence runs are not cancelled. |
| `stale-authz-d1-e2e-safety-ci.yml` | The safety test is read-only and supersedable. |
| `w01-analytics-ingest-admission-ci.yml` | W01 analytics admission tests are read-only and supersedable. |
| `w02-better-auth-validation.yml` | Package/version/import validation is read-only and supersedable. |
| `w05-messaging-lifecycle-postgres18.yml` | Disposable PostgreSQL 18 rehearsal is isolated and supersedable. |
| `w05-messaging-phase1-postgres18.yml` | Disposable PostgreSQL 18 rehearsal is isolated and supersedable. |
| `w05-social-runtime-ci.yml` | W05 source/contract validation is supersedable; it does not perform production deployment. |
| `w07-hyperswitch-client-ci.yml` | Client unit/contract validation is read-only and supersedable. |

The shared policy uses a workflow-and-PR-specific group and sets `cancel-in-progress` only for `pull_request`. Main-branch pushes and `workflow_dispatch` operations are not cancelled. Combined with the earlier 34-workflow fan-out repair, the observed fan-out set and these 13 additional PR workflows now have explicit per-PR concurrency. Remaining PR workflows must still be reviewed for whether they already have equivalent controls or require a distinct operational policy.

### 16.4 Additional production mutation and credential-boundary repairs

The following source-level defects were found and corrected in this governance PR:

| Workflow | Previous risk | Current behavior |
|---|---|---|
| `auth-013-w04-consumer-binding-ci.yml` | A W04 source push deployed the full Worker and ran live AUTH-013 consumer evidence, despite the current authorization permitting only a minimal `/health` shell. | PR/main validation only: tests, W04 entrypoint typecheck, and fixed binding checks. No Cloudflare credentials, deployment, or live queue evidence. |
| `w01-public-domain-binding.yml` | A W01 Wrangler config push performed Cloudflare API `PUT` operations for seven production hostnames. | PR/main static allowlist validation only. Actual binding requires manual dispatch, protected main, exact source-SHA ancestry, and typed confirmation. |
| `w01-auth-establish-retry-one-time-deploy.yml` | A push to the historical Change Control document could deploy W01 automatically; the source SHA and confirmation also had defaults. | Manual dispatch only, no default source SHA/confirmation, protected-main guard, exact source-SHA ancestry, and the immutable Change Control marker. |
| `cloudflare-resource-inventory.yml` | The PR path could run the live Cloudflare inventory job with repository secrets. | PR/push validation has no secrets. The authorized main Change Control push retains its read-only inventory behavior; manual inventory requires protected main, exact source SHA, and explicit confirmation. |
| W01 auth, Creator Center, and homepage validation | Local PR build/E2E jobs received production Cloudflare account credentials even though they do not deploy. | Removed Cloudflare account/token secrets from those local build and browser-test steps. |
| `auth-013-w04-projection-queue-provision.yml`, `w04-physical-provision.yml`, `w05-w12-physical-provision.yml`, `neon-d1-03-hyperdrive-provision.yml`, and `neon-runtime-cutover-deploy.yml` | Earlier push-triggered production resource/deployment paths were not cleanly separated from validation. | The PR changes split credential-free validation from explicit protected-main/manual mutation jobs; mutation jobs are skipped during PR validation. |

The W04 consumer workflow's original root-level `npx tsc --noEmit` command also failed because the repository-root TypeScript config has no inputs. It now typechecks the actual W04 entrypoint with explicit Worker TypeScript settings, matching the dedicated W04 admission check.

### 16.5 Production-safety verification and remaining blockers

- The PR validation runs for W01 domain binding, Cloudflare inventory, W04 queue provisioning, W05 cutover, D1-03 Hyperdrive, and W05-W12 provisioning execute only their read-only validation jobs. Their production bind/deploy/provision jobs are skipped on `pull_request`.
- No Cloudflare resource was created, updated, deleted, or deployed; no remote D1/Neon migration was applied; no production data was mutated by this governance work.
- The repository rulesets endpoint returned an empty list, while the branch-protection endpoint remains inaccessible to the current integration (HTTP 403). Required-check names therefore remain unverified and must be confirmed by an authorized repository administrator.
- The 175-file per-file semantic classification, ownership/caller/run-history audit, and post-merge representative fan-out measurements remain open. The current governance PR's broad first-pass CI wave is a one-time validation cost for changing workflow definitions; it is not proof of steady-state fan-out after merge.
- No workflow has been deleted or disabled. No production mutation workflow is authorized for execution or retirement by this census alone.

## 17. Phase 9 — sensitive read and destructive one-time workflow controls (2026-12-05)

A focused second-pass review of the remaining live/manual workflows found three controls that were too weak for their actual side effects.

### 17.1 Admin read-only audit: remove automatic production reads and personal data

**Finding: HIGH.** `admin-readonly-audit.yml` previously ran automatically on a documentation push, queried every user's email, username, account state, and role assignments from production D1, printed the result, and uploaded the full export as an artifact.

**Correction:**
- Removed the push trigger. The workflow is now manual-dispatch only, restricted to protected `main`, with a required exact source SHA and a default-`CANCEL` confirmation.
- The audit now emits only aggregate role counts and total user count. It does not select email, username, user ID, or subject ID.
- The uploaded artifact contains only the aggregate summary; raw user-level exports are no longer generated.
- The audit marker is checked in the R4 authorization file itself, rather than indirectly checking an older R3 file.

### 17.2 LuckRead 2.0 one-time launch: eliminate default production execution

**Finding: HIGH.** `luckread-2-0-one-time-launch.yml` had a `RUN` default and, when dispatched, could deploy W02/W03/W01 and apply pending remote D1-02 migrations.

**Correction:**
- Replaced the default `RUN` choice with `CANCEL`.
- Requires the explicit `RUN_LUCKREAD_2_0_PRODUCTION_LAUNCH` phrase, protected `main`, a required source SHA, and ancestry verification against current `origin/main`.
- Added a non-cancelling single-flight concurrency group to prevent overlapping production launch attempts.
- This is still a high-impact manual launch path. It has not been dispatched; the workflow's existence is not evidence that a D1 migration or deployment is currently approved.

### 17.3 Legacy CN redirect retirement: verify the exact Cloudflare zone

**Finding: HIGH.** `retire-legacy-cn-redirect.yml` accepted any syntactically valid 32-character zone ID and could delete a matching rule without requiring protected `main` or source provenance.

**Correction:**
- Requires protected `main`, a source SHA contained in `origin/main`, and a default-`CANCEL` confirmation.
- Performs a read-only Zone API lookup and requires the returned zone name to equal exactly `luckread.cn` before reading or deleting the redirect rule.
- Keeps the existing exact rule-shape check and post-delete verification.
- Added a single-flight concurrency group; no deletion was performed during this governance review.

### 17.4 Remaining verification boundaries

- These are source-level corrections only. No production D1 query, Cloudflare Zone API request, redirect deletion, Worker deployment, or remote migration was executed.
- The `admin-readonly-audit.yml` result format must be validated by its first explicitly authorized manual run before being treated as production evidence.
- The one-time LuckRead 2.0 launch remains a manual high-impact operation because its body still includes W02/W03/W01 deployments and a remote D1-02 migration. It must not be run merely because its workflow is available.
- The 175-file census remains a first-pass file-coverage inventory. The remaining live/security and migration workflows still require individual review of their called scripts, secret scopes, artifacts, and production impact before any deletion or broad disablement.

## 18. Phase 10 — production deployment and legacy migration admission hardening (2026-12-05)

A second targeted review covered manual deployment and D1 migration workflows. The review found that several workflows had a protected-main check but still used weak confirmation defaults, omitted source ancestry validation, or allowed a migration job to start without a protected-ref guard.

### 18.1 Default-safe confirmation and single-flight production deploys

The following deployment workflows now serialize production operations and do not cancel an in-progress deployment:

- `w02-deploy.yml`: single-flight W02 production deployment; its exact source SHA ancestry and existing Neon cutover gates remain in place.
- `w06-deploy.yml`: removed the embedded source-SHA default and `DEPLOY` default; requires a source SHA, protected-main ancestry verification, and the explicit `DEPLOY_W06_GOVERNANCE_RUNTIME` confirmation.
- `moderation-runtime-deploy.yml`: removed the embedded source-SHA default and changed its confirmation default to `CANCEL`; retains exact source ancestry and moderation source-CI admission.
- `w03-content-runtime-deploy.yml`: changed deployment confirmation to a `CANCEL`-default choice and serialized W03 production deployment; existing protected-main source ancestry gate remains.
- `w07-subscription-runtime-deploy.yml`: serialized the coordinated W07/W10 subscription deployment; existing exact-main SHA and two independent confirmation checks remain.
- `w01-w02-binding-deploy.yml`: changed the only deployment choice to default `CANCEL` and serialized the coordinated W01/W02/W08 deployment.
- `auth-013-w06-queue-slice-deploy.yml`: replaced generic `DEPLOY` with `DEPLOY_AUTH013_W06_QUEUE_SLICE`, default `CANCEL`, and serialized the operation; existing protected-main ancestry and exact-slice checks remain.
- `w09-d1-03-push-endpoint-migration.yml`: confirmation now defaults to `CANCEL`, the apply job also requires `github.ref_protected == true`, and migration execution is serialized. Its source ancestry and exact database UUID checks remain.
- `w01-username-redirect-migration.yml`: serialized the migration workflow; its existing preflight-only default and explicit apply phrase remain.

### 18.2 Legacy D1 migration workflows fail closed

Four D1 migration workflows received stronger admission boundaries:

- `moderation-d1-03-migration.yml`: removed the historical default source SHA and default `APPLY`; the workflow now defaults to `CANCEL`, requires protected `main` and a source SHA contained in main, and separates `VERIFY_ONLY` from the explicit `APPLY_MODERATION_D1_03_MIGRATION` path.
- `w06-audit-event-migration.yml`: requires protected `main`, exact source ancestry, and `APPLY_W06_AUDIT_EVENT_MIGRATION`; the default is `CANCEL`.
- `auth-015-lifecycle-window-migration.yml`: requires protected `main`, exact source ancestry, and `APPLY_AUTH015_LIFECYCLE_MIGRATION`; the default is `CANCEL`.
- `w01-ent-user-profile-migration-execution.yml`: the previous confirmation default matched the destructive migration phrase and the job had no protected-main condition. It now defaults to `CANCEL`, requires protected `main`, checks exact source ancestry, and serializes execution.

### 18.3 Execution boundary

- These changes only alter workflow definitions. No Worker was deployed, no D1 migration was applied, and no production database was queried or modified by this phase.
- The migration workflows remain manual and fail closed. Their presence does not authorize D1 restoration, production migration, or runtime cutover.
- The `CANCEL` defaults reduce accidental dispatch risk; they do not replace the required source review, business-data import evidence, change-control approval, or independent production readiness checks.
- The new PR validation wave is expected to be broader because this PR changes many workflow definitions. The run count must be observed after the exact head settles; do not interpret queued or skipped checks as green.

## 19. Phase 11 — SOCIAL D1-02 migration workflows: protected-ref and concurrency controls (2026-12-05)

A focused review of the ten SOCIAL migration workflows found a shared pattern: all can apply remote D1-02 migrations, but most relied only on a typed confirmation and did not require a protected `main` ref, source ancestry, or single-flight execution. SOCIAL-001 also carried old source and binding-evidence defaults.

### 19.1 Workflows hardened

The following ten workflows now require a protected `main` dispatch, a `CANCEL`-default explicit migration phrase, and a workflow-specific non-cancelling concurrency group:

- `social-001-follow-d1-02-migration.yml`
- `social-003-like-d1-02-migration.yml`
- `social-004-comments-d1-02-migration.yml`
- `social-005-favorite-d1-02-migration.yml`
- `social-006-share-d1-02-migration.yml`
- `social-009-block-mute-d1-02-migration.yml`
- `social-011-social-closure-d1-02-migration.yml`
- `social-013-repost-pin-d1-02-migration.yml`
- `social-015-reply-audience-d1-02-migration.yml`
- `social-017-notification-push-d1-02-migration.yml`

Where the workflow accepts a caller-supplied source SHA, the checked-out commit is now fetched with full history and verified as an ancestor of protected `origin/main`. Workflows that bind the source SHA to the workflow-dispatch commit retain that exact-commit check and additionally require `github.ref_protected == true`.

### 19.2 SOCIAL-001 stale defaults removed

`social-001-follow-d1-02-migration.yml` no longer defaults the migration source SHA, historical binding-evidence run ID, or binding-evidence source SHA. These values must be supplied explicitly and continue to be checked against the immutable expected provenance values before the remote preflight or apply steps.

### 19.3 Safety boundary

- These workflows remain manual-only. Their migration jobs are not dispatched by PR validation and no D1-02 migration was applied during this phase.
- No Cloudflare token was used and no remote D1-02 database was read or changed by this source review.
- The SOCIAL migration workflows remain **high-impact legacy D1 operations**. Protected-ref and confirmation controls do not authorize their execution; the current D1-to-Neon migration and data-retention decisions still govern whether any such migration may run.
- Before any future production migration, the owner must verify the exact migration ledger, target database UUID, source commit, import status, rollback/recovery evidence, and current change-control approval.

## 21. Phase 13 — AUTH-013 live evidence must never purge unrelated DLQ messages (2026-12-05)

A high-risk review of the live AUTH-013 evidence workflows found that the W06 queue runtime probe posted one synthetic invalid message but then ran `wrangler queues purge <DLQ> --force`. That command purged the entire DLQ, not just the probe created by the current run. The W04 side-effect matrix also had a default `RUN` selection despite performing queue POSTs and KV DELETE cleanup.

### 21.1 W06 queue runtime evidence correction

`auth-013-w06-queue-runtime-evidence.yml` now:
- Requires protected `main`, a default-`CANCEL` confirmation, and a dedicated `RUN_AUTH013_W06_QUEUE_RUNTIME_EVIDENCE` phrase.
- Verifies the referenced deployed W06 source SHA is a full commit contained in protected `origin/main`.
- Uses a non-cancelling single-flight concurrency group.
- After the synthetic probe reaches the DLQ, peeks the DLQ and requires exactly one message whose embedded `probeId` equals the current run's `PROBE_ID`.
- Purges only that message's Cloudflare Queue `ref` through the targeted messages/purge API. If any additional message is present or the probe ID does not match, cleanup fails closed and does not purge anything.

### 21.2 W04 side-effect matrix correction

`auth-013-w04-side-effect-matrix-evidence.yml` now defaults to `CANCEL`, requires the dedicated `RUN_AUTH013_W04_SIDE_EFFECT_MATRIX` phrase, requires protected `main`, re-verifies the admitted W04 source against protected main, and serializes the run. Its synthetic queue events and unique KV-key cleanup remain explicitly manual evidence operations.

### 21.3 Safety boundary

- Neither live evidence workflow was dispatched during this review. No queue message was posted, no DLQ was purged, and no KV key was deleted.
- The targeted DLQ purge is intentionally fail-closed if the DLQ contains more than the one current synthetic probe. An operator must investigate unexpected messages rather than broad-purge the queue.
- This correction does not authorize activating positive AUTH-013 business-event publication or changing the D1-to-Neon data authority boundary.

## 20. Phase 12 — remaining D1 mutation and production-read workflow admission (2026-12-05)

A further pass found additional one-time D1 and Cloudflare queue workflows that were manual but lacked a protected-ref gate, source ancestry, or a safe default. One schema-evidence workflow also performed production reads automatically on a push.

### 20.1 Additional migration and queue controls

- `report-appeal-d1-03-migration.yml`: now requires protected `main`, a source SHA contained in `origin/main`, a `CANCEL`-default choice, and the exact `APPLY_REPORT_APPEAL_MIGRATION` phrase; execution is serialized.
- `w01-better-auth-profile-projection-migration.yml`: the previous confirmation default matched the destructive apply phrase and the job had no protected-main condition. It now defaults to `CANCEL`, requires protected `main`, verifies source ancestry, and is serialized.
- `auth-013-w06-synthetic-dlq-cleanup.yml`: removed the default synthetic probe ID; added required source SHA, protected-main ancestry, `CANCEL`-default explicit cleanup phrase, and single-flight execution.
- `auth-013-queue-resource-provisioning.yml`: queue creation now requires an exact source SHA, protected-main ancestry, `CANCEL`-default `CREATE_AUTH013_QUEUES` confirmation, and single-flight execution.
- `auth-013-w04-derived-projection-destination-provision.yml`: changed automatic production KV inventory on push to an explicit protected-main manual verification with source ancestry and a `CANCEL`-default confirmation. It remains read-only.
- `w01-media-upload-idempotency-migration.yml`: removed the historical source-SHA default and serialized the existing preflight/apply workflow. Its preflight-only default and explicit apply phrase remain.

### 20.2 AUTH-002 post-migration evidence: manual and source-bound

`w01-auth-002-postmigration-evidence.yml` previously queried production D1 automatically when its workflow file was pushed to `main`. It is now manual-dispatch only, requires protected `main`, an exact source SHA contained in main, and a `CANCEL`-default confirmation. The workflow continues to collect schema and migration-ledger evidence only; no row-level user export is intended.

### 20.3 Reviewed Neon schema apply gates

The manual schema-only apply jobs for D1-01, D1-02, D1-04, and D1-05 now explicitly require `github.ref_protected == true` in addition to `workflow_dispatch`, `refs/heads/main`, and their distinct target confirmation phrases. D1-03 retains its original main-ref and target-specific confirmation gate because its workflow source is locked by an independent-review contract; the attempted extra condition caused that review's source-drift test to fail and was reverted. Any further D1-03 workflow change must first update and re-run the independent review contract, not bypass it.

### 20.4 Execution boundary and open verification

- No D1 migration, queue creation, DLQ cleanup, KV inventory request, or production schema query was executed by these source changes.
- The D1-01 through D1-05 reviewed schema apply workflows still require their existing target-specific approval, migration manifest, local rehearsal, and change-control evidence. Protected-main status alone is not production authorization.
- `w01-media-owner-migration-execution.yml` remains explicitly blocked by its existing `if: false` job condition; it was not re-enabled.
- The remaining 175-file semantic audit continues. Do not delete or broadly disable legacy workflows until callers, evidence dependencies, and data-retention obligations have been traced.

## 22. Phase 14 — W02 role migration and W06 audit evidence controls (2026-12-05)

- `w02-role-assignment-migration.yml`: retained its existing protected-main and source-ancestry gates, but replaced generic `APPLY` with `APPLY_W02_ROLE_ASSIGNMENT_MIGRATION`, default `CANCEL`, and a non-cancelling single-flight concurrency group.
- `w06-audit-event-d1-03-evidence.yml`: removed its historical source-SHA default, added protected-main source ancestry, a `CANCEL`-default `CAPTURE_W06_AUDIT_EVENT_D1_03_EVIDENCE` confirmation, and single-flight concurrency. Its remote queries remain limited to table/index/trigger metadata, aggregate row count, and migration ledger; no audit-event rows are selected.
- Neither workflow was dispatched. No D1 migration was applied and no production audit data was read during this source review.

## 23. Phase 15 — stop workflow-only PRs from fanning out into the full CI fleet (2026-12-05)

The latest governance-only PR head changed workflow definitions and this governance contract, yet launched 61 independent workflow runs. That is a configuration-change fan-out problem: most of those workflows were validating unrelated application code even though the PR changed only workflow definitions and this contract.

### 23.1 Workflow-specific PR path boundaries

- Added a negative path for each workflow's own YAML file to its existing `pull_request.paths` filter, while preserving any explicit cross-workflow dependencies and code paths. A workflow still runs when its tested code or a specifically referenced dependent workflow changes.
- Workflows without an existing `paths` list now ignore workflow-definition-only changes and this governance contract in their PR trigger, while retaining their existing behavior for non-governance source changes.
- The D1-03 reviewed partial schema apply workflow is deliberately excluded from this normalization because its exact source is locked by the independent-review contract. Its own source-drift check must be updated and re-approved before any further edit.

### 23.2 One centralized workflow-definition validator

Added `ci-workflow-definition-validation.yml`. It is the single PR entry point for `.github/workflows/**` and this governance contract. It installs `actionlint`, lints only the workflow YAML files changed by the PR, and runs `git diff --check`.

This means a workflow-only governance PR should run the centralized definition validator plus only those workflow-specific checks whose explicit path filters identify a real cross-workflow dependency. It should no longer start the entire 61-workflow application validation fleet merely because workflow YAML files changed.

### 23.3 Expected behavior and verification

- The path filters are designed to preserve source-driven checks: changing a W05 source file still triggers W05 Social Runtime CI; changing a workflow explicitly listed as another workflow's dependency still triggers that dependent safety check.
- The centralized validator must pass on the exact PR head before this fan-out reduction is considered verified.
- The expected run count for a workflow-only PR is one centralized validator plus any narrowly identified dependency checks, not 61 broad runs. This is an expected policy result, not yet a measured steady-state claim.
- No workflow was disabled or deleted. No production operation was executed.
