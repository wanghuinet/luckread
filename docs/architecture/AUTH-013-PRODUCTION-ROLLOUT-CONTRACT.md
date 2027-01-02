# AUTH-013 Production Rollout Contract

Status: W04-only production deployment is separately owner-authorized; the full coordinated W02 → W04 → W01 rollout is not authorized by this document.
Scope: coordinated deployment contract for the W02 account-state authority, W04 derived projection runtime, and W01 public-profile gate.
Owners: W02 identity authority; W04 derived projection; W01 public-profile enforcement.

## 1. Authority and change boundary

- W02 / Better Auth is the sole source of account-state truth.
- W04 stores only the derived AUTH-013 projection in the already-existing KV namespace.
- W01 enforces the W02-derived eligibility result before returning public-profile data or cache entries.
- Payload Users are not an account-state authority.
- This contract defines repository and CI invariants. The separate artifact `artifacts/mapping-0/auth013-w04-runtime-release-authorization.v1.json` records the owner-approved W04-only production release, pinned to its exact source SHA and W02 production prerequisite.
- The W04-only approval does not authorize W02 or W01 deployment, coordinated full rollout, production database migration/DDL, Hyperdrive changes, or creation/deletion/replacement of Cloudflare resources. No production deployment outside that explicitly approved W04-only scope is authorized.
- Any later release beyond W04-only requires a separate explicit owner approval naming the exact source SHA, Workers, bindings, queue consumer changes, validation window, and rollback authority.

## 2. Immutable production resource identities

The rollout must reuse existing resources. Any mismatch is a hard stop; do not auto-create, rename, replace, or delete resources.

| Resource | Required identity |
|---|---|
| W02 Worker | `luckread-w02` |
| W02 production config | `workers/W02-identity/wrangler.neon.jsonc` |
| W02 Hyperdrive | `f30f4ca1127042208ae7108722c1f531` |
| W02 projection producer | `luckread-auth013-account-state-projection` |
| W04 Worker | `luckread-w04` |
| W04 authority Service Binding | `W02_AUTH -> luckread-w02` |
| W04 projection KV | `AUTH013_W04_DERIVED_PROJECTION -> 32f7e407128a43d59720d5d46736e084` |
| W04 projection queue | `luckread-auth013-account-state-projection` |
| W04 projection DLQ | `luckread-auth013-account-state-projection-dlq` |
| W01 Worker | `luckread-w01-payload` |
| W01 authority Service Binding | `W02_AUTH -> luckread-w02` |
| W01 feed Service Binding | `W04_FEED -> luckread-w04` |
| W01 Hyperdrive | `f30f4ca1127042208ae7108722c1f531` |

The legacy W02 `wrangler.jsonc` contains a different Hyperdrive identifier. Production release validation MUST use `wrangler.neon.jsonc`; never deploy W02 using the base config.

## 3. Deployment order and gates

The only permitted coordinated order is **W02 → W04 → W01**. Do not parallelize these deployments. The current approval executes only Gate C (W04), because the recorded W02 authority deployment is already live at 100%. Gate B is not re-run; Gate D is not authorized.

### Gate A — immutable source and preflight

1. Source SHA must be a full commit SHA already contained in protected `main`.
2. All relevant CI checks for that SHA must be successful; skipped checks must be reviewed and must not conceal required runtime tests.
3. Confirm the Better Auth and custom Neon schema preflight evidence already required by the W02 deployment workflow. This W04-only release does not run DDL or migrations.
4. Read current production topology for W02 and W04. Record deployment IDs, active version IDs, bindings, queue consumer, DLQ, KV namespace, and Hyperdrive IDs.
5. Compare actual topology with §2. Any unexpected resource, duplicate consumer, missing binding, or ID mismatch blocks release.

### Gate B — W02 authority prerequisite (already deployed; verify only)

1. Verify the recorded W02 deployment and version remain active at 100%.
2. Verify the internal account-state read contract returns the authoritative user ID, account state, and monotonic account-state version to authorized W04 callers.
3. Verify W02 publication continues to use the existing AUTH-013 queues.
4. Do not redeploy W02 under this W04-only authorization.

### Gate C — deploy W04 (the only currently authorized mutation)

1. Deploy the exact approved source SHA to the existing `luckread-w04` Worker, with the existing W02_AUTH Service Binding and the §2 queue/KV identities.
2. Confirm exactly one consumer is attached to the projection queue and that it is `luckread-w04`; preserve the existing DLQ.
3. Confirm the consumer's serialized processing setting remains `max_concurrency: 1` until per-user projection writes have atomic compare-and-set semantics.
4. Confirm W04 can call W02's internal account-state endpoint and validates source version before enqueueing refresh.
5. Do not treat a successful `/health` response as proof that the projection runtime is active.
6. Stop and roll back W04 if W02 authority calls, projection reads, queue consumption, or DLQ behavior fail.

### Gate D — deploy W01 last (not authorized by this approval)

1. Deploy only after a separate explicit W01 authorization.
2. Preserve existing W02_AUTH and W04_FEED bindings and existing Hyperdrive.
3. Confirm public profile reads consult the W04 account-state gate before returning cached profile data.
4. Confirm non-ACTIVE, missing, malformed, stale-with-authority-unavailable, and W04-unavailable cases fail closed; no stale cached profile is returned.
5. Confirm an ACTIVE account remains readable and ordinary profile/author routes remain healthy.
6. Stop and roll back W01 if registration, login, public profile, username resolution, or content author rendering regresses.

## 4. Runtime acceptance evidence

A release is not accepted on deployment status alone. Capture sanitized evidence for:

- W02 authority read: ACTIVE and non-ACTIVE states include a valid monotonic version.
- W04 authority fallback: missing/stale projection triggers W02 lookup; authority unavailable returns 503, never an ACTIVE assumption.
- W04 consumer: exactly one consumer, expected queue, expected DLQ, successful retry behavior, and no stale-version overwrite.
- W01 public profiles: ACTIVE succeeds; FROZEN/SUSPENDED/BANNED/DELETION_REQUESTED/DELETED do not expose cached profiles.
- Username change/redirect: identity resolution is current and does not reuse a prior identity's cached profile.
- Existing account registration, login, session, feed, author profile, and public content smoke tests pass.

The existing `scripts/auth013-w04-runtime-evidence.mjs` is fail-closed and requires `AUTH013_TEST_ENVIRONMENT=isolated`, a dedicated non-production queue and DLQ, a dedicated non-production KV namespace, and a dedicated non-production consumer Worker. It requires queue and DLQ names beginning `luckread-auth013-test-`, a consumer Worker beginning `luckread-w04-auth013-test-`, and a KV namespace whose actual account metadata title begins `luckread-auth013-test-`. It rejects the production AUTH-013 queue, DLQ, KV namespace ID, and `luckread-w04` consumer before sending test events. It uses a unique per-run test resource ID and only deletes that exact key from the configured isolated namespace. Required environment variables are `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `AUTH013_TEST_ENVIRONMENT`, `AUTH013_TEST_QUEUE_NAME`, `AUTH013_TEST_DLQ_NAME`, `AUTH013_TEST_KV_NAMESPACE_ID`, `AUTH013_TEST_CONSUMER_SCRIPT`, and `GITHUB_RUN_ID`. No production queue/KV/Worker may be supplied. The runner is not executed by ordinary CI; CI tests the fail-closed configuration guards only. Until dedicated isolated resources exist, do not run the live evidence script.

### CI coverage requirement

The AUTH-013 W04 consumer-binding CI MUST execute `workers/W04-feed-search/src/account-state-projection.test.ts` alongside the projection-consumer and feed tests. This suite covers the W02 authority fallback path for missing or stale derived projections, refresh enqueue/version handling, non-ACTIVE account handling, authority-unavailable fail-closed behavior, and caller authorization. A green workflow-definition lint or admission-only check is not a substitute for this runtime test suite.

## 5. Rollback

- Record the currently active version and deployment ID for W04 before deployment.
- Roll back only the W04 Worker version changed in this release, using the recorded prior immutable version; never delete the Worker or its resources.
- Do not roll back Neon schema, delete queue messages, purge KV namespaces, recreate bindings, or change Hyperdrive as part of Worker rollback.
- Preserve logs, deployment provenance, queue/DLQ metrics, and sanitized acceptance evidence.

## 6. Release stop conditions

Any one of the following blocks or halts rollout:

- Missing or mismatched explicit owner approval for the exact W04 source SHA and W04-only scope.
- Any source SHA not contained in protected `main`.
- Any required CI failure or unexplained skipped runtime check.
- Missing W04 → W02 binding or mismatched binding target.
- Wrong W02 Hyperdrive ID or any D1 binding in the production config.
- Missing/duplicate queue consumer, wrong queue/DLQ, or wrong KV namespace ID.
- Any evidence script that can mutate shared production account projections.
- Any auth, account-state, public-profile, registration, login, or session smoke failure.

## 7. Current known state

The repository contains the merged AUTH-013 implementation and W04 config declares W02_AUTH, the existing projection KV, queue, and DLQ. Cloudflare production inspection found the deployed W04 version lacks the W02_AUTH binding; the current repository configuration already declares it. The existing W04 provisioning authority artifact remains limited to creating a minimal /health bootstrap shell and forbids adding Service Bindings, queue consumers, projection stores, or public API behavior in that provisioning slice. The existing W04 provisioning workflow is validation-only and does not deploy the full runtime. The separate W04 runtime release authorization artifact now records the owner-approved W04-only change, exact source SHA, existing resource identities, and W02 100%-traffic prerequisite. W02 and W01 are not authorized for redeployment by this record. Repository readiness and production readiness remain separate states until W04 deployment and runtime acceptance evidence are complete.

No production deployment, binding mutation, queue/KV mutation, Hyperdrive change, or Neon operation is performed by this contract document itself.
