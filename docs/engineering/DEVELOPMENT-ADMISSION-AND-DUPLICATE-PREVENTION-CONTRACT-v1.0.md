# LuckRead Development Admission and Duplicate-Implementation Prevention Contract v1.0

**Status:** Proposed repository-wide mandatory development gate  
**Scope:** All LuckRead application, H5, Worker, API, contract, schema, test, CI and documentation changes.  
**Relationship:** Complements `docs/engineering/CI-GOVERNANCE-CONTRACT-v1.0.md`; it does not replace feature-specific contracts or existing capability/mapping admission gates.

## 1. Purpose

Prevent duplicate development, stale branches, competing implementations, unnecessary PRs and avoidable CI fan-out. A green CI result proves only that the executed checks passed; it does not prove that a feature was missing, that the PR is architecturally unique, or that the implementation is authorized.

No feature may enter implementation solely because a task description or old document says it is missing. The current `main` branch and all open PRs are the starting point of truth.

## 2. Mandatory pre-implementation admission

Before creating a feature branch or writing implementation code, the task owner must complete all checks below against the latest `main` SHA:

1. **Resolve the feature identity:** record the canonical feature/capability ID and governing contract. If no canonical ID exists, document the gap and use the applicable feature-admission process; do not invent a competing ID.
2. **Inspect current implementation:** search the complete relevant source roots, route/API registries, OpenAPI, DTOs, entity/persistence registries, tests and UI entry points. Search by user-visible behavior, route, operationId, DTO, domain term and known aliases.
3. **Inspect active work:** list open PRs and branches; inspect titles, changed paths, head/base SHAs and diffs for overlapping functionality. Check recently merged PRs when the branch may predate a merge.
4. **Build an overlap map:** list existing files and behavior, missing behavior, authoritative owner/Worker, consumers, and exact files expected to change.
5. **Choose one implementation owner:** identify one canonical PR/branch for the feature slice. Parallel PRs may proceed only when their boundaries are disjoint and written down (for example, backend API vs independently owned client UI); shared files require one coordinating branch.
6. **Check implementation authorization:** verify all existing feature/capability, API, DTO, entity, persistence, security, lifecycle and evidence gates. A primitive, schema field, route fragment, mock, or documentation entry is not proof of a complete feature or authorization to implement it.
7. **Define validation before coding:** list unit/integration/E2E tests and contract validators that demonstrate the missing behavior and protect existing behavior.

The admission record must include the inspected `main` SHA and timestamp. If `main` advances before the PR is opened, repeat the overlap check against the new head.

## 3. Duplicate-work decision

Every proposed change must be assigned one outcome:

- **NEW:** no existing implementation or active PR covers the required behavior; proceed within the admitted scope.
- **EXTEND:** an existing authoritative implementation is incomplete; extend it in place and preserve its ownership and contracts.
- **FIX:** behavior exists but is incorrect; repair the existing path rather than creating a parallel path.
- **REUSE:** the required behavior already exists; do not write duplicate code. Add only missing tests, documentation or wiring when justified.
- **SPLIT:** work can be divided into independent slices with non-overlapping files and explicit integration ownership.
- **BLOCKED:** capability mapping, authorization, security, persistence, policy or required evidence is incomplete; do not implement runtime code.

A PR must not claim NEW if its behavior already exists in `main` or an open PR. When an earlier PR is merged, all dependent branches must be re-diffed against the new `main` before further commits or merge.

## 4. Required PR admission record

Every implementation PR must state:

- Canonical feature/capability and governing contract.
- Base `main` SHA used for admission.
- Search locations/terms and existing implementation found.
- Open/merged PRs reviewed and any overlap decision.
- Outcome (NEW / EXTEND / FIX / REUSE / SPLIT / BLOCKED).
- Authoritative owner for API, data, authorization and runtime behavior.
- Exact planned and changed paths, with explanation for shared-file edits.
- Tests added/updated and exact commands/results.
- API/DTO/OpenAPI/registry changes, or explicit reason they are not applicable.
- Migration/persistence impact and explicit statement if no migration is required.
- Production/remote side effects; default is none and no production mutation is authorized by a PR.
- Remaining gaps and fail-closed conditions.

A blank or unsupported claim is not accepted as evidence. If the feature is blocked, the PR must be documentation/reconciliation-only and must not smuggle in runtime implementation.

## 5. PR review and merge gate

Reviewers must compare the PR against the current base branch and inspect the full changed-file list and diff. Reject or return for revision when any of these occurs:

- A second page, endpoint, service, DTO, schema, table or authority is introduced where an existing canonical one should be extended.
- A branch reimplements code already merged or being implemented in another open PR.
- A new API bypasses the designated public adapter, authorization boundary, audit path or authoritative Worker.
- A client creates its own price, entitlement, permission, identity or persistence authority.
- Contract/OpenAPI/DTO/registry updates are omitted when required by the existing contract.
- Tests prove only helper behavior while the advertised end-to-end path remains absent.
- A stale branch has not been reconciled with current `main`.
- A broad workflow trigger causes unrelated CI fan-out without a documented dependency.

Passing CI is necessary but not sufficient. Merge requires the latest head's required checks to be terminal and successful, unresolved review threads to be addressed, and a human reviewer to confirm no duplicate implementation. No automation or assistant may infer merge authorization from a request to continue development; merge only when explicitly authorized.

## 6. Branch and PR coordination

- One feature slice has one coordinating implementation PR.
- Do not create a second PR for the same feature merely to make progress in parallel.
- If parallel work is necessary, define file ownership and integration order before branches are created.
- Before every PR update after a related merge, compare the branch with the latest `main` and remove superseded work.
- When a PR is fully superseded, close it with a reason and link to the authoritative merged PR; do not merge it "for completeness".
- Never resolve overlap by blindly accepting one side. Reconcile behavior, tests, contracts and ownership.
- Keep PRs coherent and stage-sized; avoid micro-PR chains and repeated commits that trigger expensive unrelated workflows.

## 7. Repository-level change ledger

For each active major phase, maintain one authoritative implementation ledger in its governing phase document or a linked register. Each item records:

| Field | Required meaning |
|---|---|
| Feature/capability ID | Canonical identifier |
| Contract | Governing contract path/version |
| Owner | Authoritative component/Worker |
| Implementation PR | One coordinating PR, or explicit disjoint slice PRs |
| Source paths | Canonical implementation paths |
| State | OPEN / IN_PROGRESS / BLOCKED / FIXED / VERIFIED / CLOSED |
| Evidence | Tests, validators, review and commit SHA |
| Remaining gates | Concrete unmet acceptance criteria |

Update the ledger in the same PR that changes implementation status. Never mark VERIFIED/CLOSED based on a plan, code presence, a skipped check, or a successful unrelated workflow.

## 8. Required automated checks — staged rollout

The following automation is required, but must be introduced incrementally and must not produce another CI storm:

**Stage A — PR template and human gate**
- Require the admission record above in every implementation PR.
- Reviewers check for overlap with `main`, open PRs and recently merged PRs.
- This is a governance requirement, not yet an automated semantic duplicate detector.

**Stage B — Cheap deterministic preflight**
- One read-only PR preflight records exact base/head SHAs and changed paths.
- The preflight checks required admission fields for implementation PRs.
- It compares a bounded sample of up to 10 other open PRs and up to 10 recently merged PRs from the last 14 days. Separate quotas prevent a busy open-PR queue from crowding merged evidence out of the sample.
- Exact changed-path overlap is advisory and requires human review; it is never an automatic duplicate verdict or automatic failure.
- Stable identifiers are checked by the existing deterministic validators, not by a second regex-only validator:
  - API operation IDs and route/method collisions: existing API contract/OpenAPI validation.
  - DTO IDs and their operation/feature references: `scripts/verify-dto-registry-integrity.mjs`.
  - Feature-ID alignment: `scripts/verify-governance-feature-id-alignment.mjs` for its explicitly governed feature set; it is not a repository-wide uniqueness proof.
  - Migration IDs and ordering: `scripts/neon/d1-01-migration-manifest.mjs` for the D1-01 manifest; it is not a global migration-ID registry.
- Existing validators remain the authority and must run through their owning workflow when their source inputs change. This lightweight preflight does not duplicate those scans or claim to provide repository-wide semantic duplicate detection.
- Run once per PR update with PR-scoped concurrency. Do not trigger all App/Worker suites from this preflight.
- Coverage limitation: identifiers outside the canonical registries above, DTO/feature records not covered by those validators, and semantic duplicates across different paths remain a Stage C gap.
 
**Stage C — Semantic coverage**
- Extend existing validators rather than creating duplicate validators.
- Current validator-to-trigger routing (verified against the workflow files on the PR base):
  - API contract operation IDs, method/path uniqueness, and API evidence mapping: `scripts/api-contract-ci.mjs`, triggered by `.github/workflows/api-contract-ci.yml` for `contracts/api/**` and `contracts/evidence/**`.
  - DTO definition IDs plus operation/Feature references on DTO records: `scripts/verify-dto-registry-integrity.mjs`. This validator was previously not invoked by a dedicated DTO-triggered workflow; this PR wires it into the existing focused API Contract CI for `contracts/dto/**`, the canonical feature inventory, OpenAPI, and the validator itself. It does not launch the full contract-admission matrix. Reusable requestDtoId/responseDtoId bindings are references, not definitions; repeated bindings are allowed, and inline OpenAPI schemas remain authoritative until separately promoted.
  - Governance Feature-ID mapping: `scripts/verify-governance-feature-id-alignment.mjs` and its tests, already run by `.github/workflows/api-inventory-reconciliation.yml` and `.github/workflows/contract-admission-v2.yml` when their declared source paths change.
  - D1-01 migration IDs, deterministic order, source/artifact references: `scripts/neon/d1-01-migration-manifest.mjs`, already run by `.github/workflows/neon-d1-01-migration-ledger.yml` on its declared migration manifest/source paths. This is a D1-01-specific check, not a global migration registry.
- Trigger footprint is deliberately bounded: DTO changes run the existing API contract job only; Feature/API alignment and migration changes continue to use their owning workflows. Do not add a catch-all `contracts/**` trigger to the lightweight preflight.
- Build explicit feature-to-contract-to-API-to-DTO-to-entity/persistence-to-runtime-to-test/evidence links.
- Detect multiple active authorities and duplicate public operations.
- Fail closed only on deterministic contract violations; ambiguous semantic overlap must request review, not make unsupported automatic decisions.
- Known remaining limitations: DTO validation currently uses a regex scan of OpenAPI `operationId` declarations rather than a YAML parser; it checks duplicate `dtoId` definitions and operation/Feature references, but does not resolve every requestDtoId/responseDtoId binding or compare full JSON Schema semantics, entity/persistence mapping, runtime coverage, or semantic duplicate behavior across different files. Feature alignment validator covers its explicitly governed feature set, and D1-01 migration validator covers only its own manifest. These are not repository-wide semantic uniqueness proofs.

**Stage D — Operational measurement**
- Track duplicate/superseded PRs, repeated changed paths, CI workflow fan-out per PR update, queue age and time-to-terminal checks.
- Compare equivalent change types before and after. Do not claim improvement from raw repository-wide queue counts without matching time windows and event classes.

## 9. Safety and non-goals

- No new Worker, database, queue, service binding or runtime authority is introduced by this contract.
- Do not modify Payload CMS core or Better Auth core.
- Do not restore D1 as a runtime database.
- No production deployment, remote DDL, payment, refund, entitlement mutation or cutover is authorized.
- Do not automatically close PRs based only on file overlap.
- Do not automatically merge PRs.
- Do not use an LLM similarity score as the sole basis for blocking or merging code.
- Existing feature/capability admission, security, data ownership and CI governance contracts remain authoritative.

## 10. Acceptance criteria

This contract is operational only when:

- Every implementation PR contains a complete admission record.
- The reviewer can identify the canonical feature, owner, contract and implementation PR without reconstructing chat history.
- No second PR is merged for behavior already delivered by a prior merged PR.
- Stale branches are reconciled after related merges.
- API/DTO/OpenAPI/registry changes remain aligned with runtime behavior.
- Duplicate stable identifiers are detected by deterministic validators.
- A cheap preflight runs once per PR update and does not trigger unrelated suites.
- Critical risk-based CI remains intact.
- The phase ledger reflects actual merged code and exact-head evidence.
- No production or remote mutation occurs without separate explicit authorization.

**Initial rollout:** apply this admission process immediately to all new LuckRead implementation PRs. Automated Stage B–D must be delivered as one separately reviewed CI change after its exact trigger/dependency footprint is mapped.
