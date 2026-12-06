# Evidence Registry v2 Provenance Contract v1.0

Status: DRAFT_FOR_REVIEW  
Applies to: `contracts/evidence/mapping-0-evidence-registry.v2.schema.json`  
Migration policy: read-only assessment only; no v1 record is promoted by this contract.

## 1. Problem this contract closes

Historical evidence review found that one SHA field and one source URL are insufficient to describe the chain between:
- the implementation commit actually tested;
- the workflow/event commit that started the run;
- the source commit checked out by the test job;
- a separately checked-out test harness;
- one or more deployed Workers or other runtime components;
- the exact evidence payload bytes and their retention window.

A GitHub Actions run can have a run-level `head_sha` different from the commit checked out by the job. A multi-worker test can use different commits for W01, W03, W05 and W06. A test harness can be fetched from a third commit. An artifact may be uploaded successfully and later expire. A run URL does not identify which artifact payload was used.

v2 must represent these as separate provenance facts. No field may silently stand in for another.

## 2. Required provenance envelope

Every v2 evidence record MUST include a `provenance` object with a `sourceSnapshot`.

### 2.1 sourceSnapshot

`sourceSnapshot` identifies the exact evidence source bytes.

Required:
- `kind`: one of `GIT_BLOB`, `GITHUB_ACTIONS_ARTIFACT`, `GITHUB_ACTIONS_JOB_LOG`, `DURABLE_ARCHIVE_OBJECT`, `EXTERNAL_URI`, `MANUAL_REVIEW`.
- `ref`: immutable or versioned locator for the bytes.
- `sha256`: SHA-256 of the exact payload bytes.

Optional when applicable:
- `commitSha`: commit containing the payload.
- `gitBlobSha1`: Git blob SHA-1, distinct from SHA-256.
- `path`: repository-relative path.
- `createdAt`: source/payload creation time.

A path without a snapshot commit/blob hash is a locator, not immutable evidence. A URL to an Actions run without an artifact ID is a run locator, not an artifact locator.

### 2.2 execution

Executable evidence kinds (`UNIT_TEST`, `INTEGRATION_TEST`, `SMOKE_TEST`, `CI_RUN`, `DEPLOYMENT`, `OBSERVABILITY`) MUST include `provenance.execution` with:
- `testedSourceCommitSha`: implementation source actually under test;
- `environmentClass`: exact environment category.

When the execution was run by GitHub Actions, include a `workflow` object:
- `runId`;
- `runHeadSha` (the workflow/event SHA);
- `jobId`;
- `jobName`;
- `jobCheckoutSha` (the job's top-level checkout SHA);
- `jobConclusion`.

The workflow/event SHA MUST NOT be copied into `testedSourceCommitSha` unless the job checkout proves they are the same. A nested checkout or a separately deployed component is represented independently.

For executable evidence, the legacy top-level `commitSha` MUST equal `execution.testedSourceCommitSha`. It must not be silently repurposed as the workflow/event SHA, harness SHA, evidence-payload commit or deployed component SHA.

### 2.3 testHarness

When test harness code is sourced separately from the implementation under test, include `testHarness`:
- repository-relative `path`;
- `sourceCommitSha`;
- `gitBlobSha1`.

A test harness SHA is not the implementation SHA and must not overwrite it.

### 2.4 components

Multi-component runtime evidence MUST include one component entry per material runtime dependency, such as W01, W03, W05, W06, D1, Queue, R2 or API origin.

Each component records:
- stable `componentId` and `componentType`;
- `environmentClass`;
- component `sourceCommitSha` when source-controlled;
- `deploymentRunId` and `deploymentRunHeadSha` when deployed through Actions;
- `deployedVersionId` when the platform provides one;
- `resourceId` and `bindingName` when relevant.

The test-source commit, workflow head, job checkout and each deployed component SHA are independent facts.

### 2.5 artifact

When `sourceSnapshot.kind=GITHUB_ACTIONS_ARTIFACT`, an `artifact` object is REQUIRED:
- `provider=GITHUB_ACTIONS`;
- `artifactId` and `artifactName`;
- `workflowRunId` and `workflowRunHeadSha` from the artifact's workflow_run metadata;
- `sha256` of the downloaded ZIP;
- `createdAt`;
- `expiresAt`;
- `retentionDays`.

The artifact's `workflowRunId` must equal the referenced workflow run. If artifact metadata includes a run head SHA, record it as `workflowRunHeadSha`; do not infer it from the job checkout.

A payload whose retention expired remains historical evidence only. The digest proves identity of known bytes, not that unavailable bytes can still be inspected.

For a durable archive, use `sourceSnapshot.kind=DURABLE_ARCHIVE_OBJECT` and an `artifact` object with provider `CLOUDFLARE_R2` or `S3_COMPATIBLE`, plus bucket, objectKey, SHA-256, creation time and `retentionMode=IMMUTABLE` or `LEGAL_HOLD`. A durable archive is distinct from the original GitHub Actions artifact; retain both records when both copies exist.

## 3. Environment classes

Use one of:
- `LOCAL_UNIT`
- `LOCAL_WORKER_LOCAL_D1`
- `LOCAL_WORKER_REMOTE_D1`
- `CONTROLLED_REMOTE_D1`
- `DEPLOYED_WORKER`
- `LIVE_API`
- `MULTI_COMPONENT`
- `CI_ONLY`
- `DOCUMENT_REVIEW`
- `EXTERNAL_SERVICE`

Do not describe local D1 tests as remote D1 tests, a local Worker using remote D1 as a deployed Worker, or a Worker upload as an active traffic target deployment.

## 4. Assertion evidence

Executable evidence MUST include:
- existing human-readable `assertions`;
- structured `assertionEvidence` entries with `assertionId`, `description`, `outcome`, `outputRef` and `outputSha256`.

Allowed outcomes: `PASS`, `FAIL`, `SKIPPED`, `INCONCLUSIVE`.

Each assertion result must point to contemporaneous output. A source-code assertion or a workflow success badge is not proof that the assertion executed and passed. If the result payload is missing, record `INCONCLUSIVE` or keep the record quarantined; never reconstruct historical results.

## 5. Semantic validation rules

The compatibility validator MUST reject:
1. executable evidence without `provenance.execution.testedSourceCommitSha`;
2. runtime evidence without `environmentClass`;
3. executable evidence without non-empty `assertionEvidence`;
4. a GitHub Actions workflow object missing run head, job ID, checkout SHA or conclusion;
5. an artifact source without structured artifact ID, run association, ZIP SHA-256, creation/expiry times and retention days;
6. an artifact run ID that differs from its workflow run ID;
7. malformed SHA-1/SHA-256 values or malformed IDs;
8. a component deployment without its own source/version/run provenance;
9. a test harness reference that is merged into the implementation SHA;
10. a VERIFIED/ACTIVE PASS record with an expired validity window or unsupported freshness mode.

The validator must not require runHeadSha = jobCheckoutSha = testedSourceCommitSha. It must instead retain each value and require explicit component/harness mappings where they differ.

## 6. Freshness and lifecycle

- `validUntil` is a hard admission boundary, not a descriptive hint.
- Expired evidence may remain in the registry for historical traceability, but it cannot satisfy current admission.
- A record with an elapsed `validUntil` cannot remain `ACTIVE` or `VERIFIED`; transition it to `STALE` or `EXPIRED` through an explicit review action.
- `SUPERSEDED` records remain immutable history and cannot be revived by a later PASS.
- `FAIL` records remain preserved even when a later record supersedes them.
- `INHERITED_UNCHANGED_SCOPE` requires a specific inheritance reference and proof that the tested source scope is unchanged.
- Human approval remains separate from structural validation and freshness validation.

## 7. v1 migration rules

1. Preserve all 91 v1 records and their exact source snapshots.
2. Never infer `evidenceKind` for SECURITY or DOCUMENT without an approved mapping.
3. Do not reconstruct assertions from code, registry prose, or later test runs.
4. Do not turn missing/expired artifact payloads into VERIFIED v2 evidence based only on a successful run.
5. For historical runs with a different run head, store both run head and actual checkout SHA.
6. For mutable Markdown paths, store the historical commit/blob SHA and the current path separately.
7. For B11-003-style run URLs, require a structured artifact ID if an artifact is the actual proof payload.
8. No v2 record may be created until the human review action is explicitly approved and the schema/validator accepts the complete provenance envelope.

## 8. Acceptance criteria

- v2 JSON Schema validates the provenance object and conditional requirements.
- Semantic validator tests mismatched run/checkout/tested-source SHAs without collapsing them.
- Tests cover expired artifacts, wrong-run artifacts, missing artifact IDs, mismatched component deployment SHAs, separately sourced harnesses, and missing assertion outputs.
- Migration planner reports missing provenance as explicit quarantine reasons.
- v1 registry remains byte-for-byte unchanged.
- v2 registry remains empty and `NOT_GREEN` until explicit human approval.

