# LuckRead App + Workers Audit Ledger and Remediation Contract

- Date: 2026-11-29
- Scope: `app/` and `workers/` only, unless a finding explicitly requires a contract/configuration reference outside scope.
- Mode: audit first; read-only during discovery; remediation only after audit findings and acceptance criteria are documented and reviewed.
- Evidence rule: source presence is not runtime verification. Never claim tests/build/device/runtime passed without current-SHA evidence.
- Ledger status: `OPEN`, `VERIFYING`, `CONFIRMED`, `FIXED`, `VERIFIED`, `BLOCKED`, `NOT_A_BUG`, `SUPERSEDED`.

## 1. Workflow contract

1. Audit in substantial phases, not fragmented micro-tasks.
2. During audit, continuously record each finding here with a stable ID, severity, affected paths, evidence, impact, reproduction/verification requirements, remediation recommendation, dependencies, and status.
3. Before every new phase, review this ledger and prior phase checkpoint; correlate new evidence with existing IDs and avoid duplicate findings.
4. Findings may be revised, but preserve history and state why. A fix, PR, merge, or test-source existence alone is not verification.
5. Once audit scope is completed, derive remediation work from this ledger and referenced contracts. Correct deficiencies and add missing coverage. Avoid unrelated refactors.
6. Remediation must map commits/PRs and tests to finding IDs. Retest at the current target SHA. Keep blocked and not-run items explicit.
7. Do not merge PRs unless the user explicitly instructs it. Do not change repository code during the discovery-only phase.
8. If evidence conflicts, reconcile it against the current main SHA and current source before conclusions.
9. Scope boundaries: focus `app/` and `workers/`; contract files may be read and this ledger is documentation governance, not permission to modify unrelated code.

## 2. Severity guide

- `P0`: severe exploitable security, data loss, or critical production outage.
- `P1`: high-impact authorization/privacy/integrity or major core journey failure.
- `P2`: significant correctness, reliability, performance, or coverage gap.
- `P3`: minor/limited issue or maintainability improvement.

Severity is provisional until evidence and impact are confirmed.

## 3. Findings register

| ID | Severity | Status | Finding | Evidence / paths | Required closure evidence |
|---|---|---|---|---|---|
| AUD-APP-001 | P2 provisional | VERIFYING | Cursor-invalid recovery behavior for feed/search paging, clearing stale pages, preventing infinite retry and mixed scope remains unverified. | `app/lib` and feed UI source review; ACC-FEED-003 in acceptance matrix | Current-SHA automated tests plus targeted recovery behavior; device evidence where applicable |
| AUD-W04-001 | P2 provisional | CONFIRMED | Trending uses Cache API read-modify-write; concurrent increments may be lost and POP-local/cache eviction may cause approximate divergence. | `workers/W04-feed-search/src/search-trends.ts` | Document approximation semantics; if product requires global durable counts, design/verify durable aggregation |
| AUD-W03-001 | P1/P2 provisional | VERIFYING | Search Block filtering at content search candidate/read layer not fully established; absence at one layer is not proof of exposure. | `workers/W03-content/src/public-content-list-read-store-postgres.ts`, W03/W04/W01 search paths | Cross-layer test for block relationships, no unauthorized result/details; verify alternate filtering layers |
| AUD-W03-002 | P1/P2 provisional | VERIFYING | Search Mute filtering at content search candidate/read layer not fully established. | Same search path and W05 relation filtering dependencies | Current-SHA integration evidence for muted-owner exclusion and consistent details |
| AUD-ARCH-001 | P2 provisional | CONFIRMED | Search implementation is title/slug substring search, not demonstrated full-text/tokenized/semantic/correction/ranking capability; product capability gap unless contract requires more. | `workers/W03-content/src/public-content-list-read-store-postgres.ts`; `strpos(lower(title/slug), lower(query))` | Product/contract alignment and tests for any required search capabilities |
| AUD-W04-002 | P2 provisional | VERIFYING | Trending counts successful first-page nonempty search requests, not unique users or engagement/quality signals; current aggregation is approximate. | `workers/W04-feed-search/src/search-trends.ts` | Verify product definition, privacy, manipulation limits, expected semantics |
| AUD-FEED-001 | P2 provisional | VERIFYING | Following feed author candidate list is bounded to 500; users following more authors may have coverage/recall limitations. | W05 candidate retrieval and W04 projection flow | Explicit policy, truncation semantics, tests and user-facing behavior for >500 |
| AUD-FEED-002 | P2 provisional | VERIFYING | Following feed cursor is scope-bound; scope change invalidates cursor, but app recovery behavior has not been fully evidenced. | W03 cursor scope hash; app feed paging | Current-SHA tests for invalid cursor/scope reset and safe refresh |
| AUD-W01-001 | P3 provisional | CONFIRMED | Provider webhook body reader implementation duplicated across W01 and W07. | `workers/W01-payload/src/subscription/provider-webhook-body.ts`; `workers/W07-subscription-commerce/src/provider-webhook-body.ts` | Shared implementation proposal plus tests for raw signature bytes, 1MB limit, stream cancellation, cross-worker build compatibility |
| AUD-W03-003 | P3 provisional | CONFIRMED | Series and Collections CRUD/member protocols have substantial structural similarity, but domain state machines should remain distinct. | `content-series*`, `content-collection*` runtime paths | Extract only proven shared pure/protocol helpers; preserve distinct domain logic and tests |

## 4. Cross-phase checklist

- [ ] Search Block/Mute filtering and permission consistency end-to-end
- [ ] Deleted/unpublished/moderated content propagation and search index/read-store/cache lifecycle
- [ ] Search vs detail permission consistency
- [ ] App stale search-result/cache cleanup after permission or lifecycle changes
- [ ] Search cursor invalidation and recovery
- [ ] Trending consistency, approximation, abuse/manipulation protections, product semantics
- [ ] Feed author-candidate truncation and pagination/scope recovery
- [ ] Review old audit findings and reconcile duplicates/status
- [ ] Complete file coverage inventory for app/ and workers/; report exclusions and denominator clearly
- [ ] Derive remediation and verification plan from findings; no unrelated changes

## 5. Phase checkpoint

### Phase in progress: Search lifecycle / filtering / cursor / trending

Known evidence baseline is summarized in this ledger; individual conclusions must be rechecked against the current main SHA before remediation. W01 search route uses public rate limiting and W04 service binding; W04 search routes to W03; W03 read store uses parameterized substring matching over published title/slug and stable keyset paging. W03 response projection excludes body and media references in the reviewed integration evidence. The existing integration test source is static/source-oriented; test execution is not claimed.

### Checkpoint requirements for each phase

- Target commit SHA and exact coverage
- Findings added, correlated, downgraded/upgraded, closed, or superseded
- Source evidence (paths and relevant symbols)
- Test source versus actual test execution distinction
- Remaining blocked/unverified items
- Next large phase

## 6. Remediation/verification policy

After the audit phase is sufficiently complete, implement ledger-linked fixes and contract amendments. Each remediation must:
- reference finding IDs;
- add/update automated tests for the regression and boundary conditions;
- preserve API contracts and W01-only client access where applicable;
- include current-SHA test/build evidence, clearly separating `NOT_RUN` and `BLOCKED`;
- avoid claiming runtime/device verification without evidence;
- be reviewed in PR; merge only with explicit user instruction.

This ledger is an evolving audit record and does not claim the full audit is complete.
