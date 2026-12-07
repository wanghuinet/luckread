import test from 'node:test'
import assert from 'node:assert/strict'
import { isExecutableEvidenceKind, validateEvidenceRegistryV2, validatePersistenceIdentityRegistry } from './evidence-registry-v2-compatibility.mjs'

const sha = 'a'.repeat(40)

const baseRecord = (overrides = {}) => ({
  evidenceId: 'EVD-V2-001',
  evidenceKind: 'UNIT_TEST',
  claimId: 'AUTH-001::SESSION',
  subjectType: 'FEATURE',
  subjectId: 'AUTH-001',
  source: 'Node test runner',
  sourceRef: 'scripts/example.test.mjs',
  commitSha: 'a'.repeat(40),
  timestamp: '2026-12-06T00:00:00.000Z',
  producer: 'node:test',
  result: 'PASS',
  status: 'VERIFIED',
  assertions: ['session create/read/delete behavior'],
  assertionEvidence: [{
    assertionId: 'ASSERT-SESSION-001',
    description: 'session create/read/delete behavior',
    outcome: 'PASS',
    outputRef: 'artifacts/test-output/session.json',
    outputSha256: 'd'.repeat(64),
  }],
  provenance: {
    sourceSnapshot: {
      kind: 'GIT_BLOB',
      ref: 'scripts/example.test.mjs',
      commitSha: sha,
      gitBlobSha1: 'b'.repeat(40),
      sha256: 'c'.repeat(64),
    },
    execution: {
      testedSourceCommitSha: sha,
      environmentClass: 'LOCAL_UNIT',
    },
  },
  ...overrides,
})
const persistenceRegistry = (records) => ({
  version: '1.0',
  status: 'NOT_GREEN',
  sourceOfTruth: 'contracts/persistence/persistence-identity-registry.v1.schema.json',
  records,
})
const registry = (records) => ({
  version: '2.0',
  status: 'NOT_GREEN',
  sourceOfTruth: 'docs/176-EVIDENCE-REGISTRY-ACCEPTANCE-TRACEABILITY-CONTRACT-v1.0.md',
  records,
})

test('accepts typed test evidence with explicit assertions', () => {
  assert.deepEqual(validateEvidenceRegistryV2(registry([baseRecord()])), { valid: true, errors: [] })
})
test('source and contract locators cannot satisfy active PASS evidence', () => {
  const result = validateEvidenceRegistryV2(registry([
    baseRecord({ evidenceKind: 'IMPLEMENTATION_SOURCE', assertions: undefined }),
  ]))
  assert.equal(result.valid, false)
  assert.ok(result.errors.some((error) => error.includes('non-executable evidence')))
  assert.equal(isExecutableEvidenceKind('IMPLEMENTATION_SOURCE'), false)
  assert.equal(isExecutableEvidenceKind('UNIT_TEST'), true)
})
test('FIELD, API_OPERATION and MIGRATION require explicit parent context', () => {
  const records = [
    baseRecord({ evidenceId: 'EVD-FIELD', subjectType: 'FIELD', subjectId: 'FIELD-1' }),
    baseRecord({ evidenceId: 'EVD-API', subjectType: 'API_OPERATION', subjectId: 'login' }),
    baseRecord({ evidenceId: 'EVD-MIG', subjectType: 'MIGRATION', subjectId: 'MIG-1' }),
  ]
  const result = validateEvidenceRegistryV2(registry(records))
  assert.equal(result.valid, false)
  assert.ok(result.errors.some((error) => error.includes('FIELD requires')))
  assert.ok(result.errors.some((error) => error.includes('API_OPERATION requires')))
  assert.ok(result.errors.some((error) => error.includes('MIGRATION requires')))
})
test('PERSISTENCE requires a separately approved canonical identity', () => {
  const record = baseRecord({
    subjectType: 'PERSISTENCE',
    subjectId: 'PERSISTENCE-TEST-ONLY-001',
    subjectContext: { persistenceId: 'PERSISTENCE-TEST-ONLY-001' },
  })
  assert.equal(validateEvidenceRegistryV2(registry([record])).valid, false)
  const identities = persistenceRegistry([{
    persistenceId: 'PERSISTENCE-TEST-ONLY-001',
    resourceType: 'PERSISTENCE',
    authority: 'test-fixture-only',
    canonicalContractRef: 'test-fixtures/persistence-contract.json',
    owner: 'test',
    scope: 'unit-test',
    status: 'APPROVED',
  }])
  assert.deepEqual(validateEvidenceRegistryV2(registry([record]), identities), { valid: true, errors: [] })
})
test('PERSISTENCE rejects mismatched and unapproved identities', () => {
  const record = baseRecord({
    subjectType: 'PERSISTENCE',
    subjectId: 'PERSISTENCE-TEST-ONLY-OTHER',
    subjectContext: { persistenceId: 'PERSISTENCE-TEST-ONLY-001' },
  })
  const identities = persistenceRegistry([{
    persistenceId: 'PERSISTENCE-TEST-ONLY-001',
    resourceType: 'PERSISTENCE',
    authority: 'test-fixture-only',
    canonicalContractRef: 'test-fixtures/persistence-contract.json',
    owner: 'test',
    scope: 'unit-test',
    status: 'DRAFT',
  }])
  const result = validateEvidenceRegistryV2(registry([record]), identities)
  assert.equal(result.valid, false)
  assert.ok(result.errors.some((error) => error.includes('subjectId must equal')))
  assert.ok(result.errors.some((error) => error.includes('not canonically APPROVED')))
})
test('runtime evidence requires environment and assertions', () => {
  const result = validateEvidenceRegistryV2(registry([
    baseRecord({ evidenceKind: 'CI_RUN', assertions: undefined }),
  ]))
  assert.equal(result.valid, false)
  assert.ok(result.errors.some((error) => error.includes('requires environment')))
  assert.ok(result.errors.some((error) => error.includes('requires explicit assertions')))
})
test('rejects duplicate evidence IDs and malformed commit hashes', () => {
  const result = validateEvidenceRegistryV2(registry([
    baseRecord(),
    baseRecord({ commitSha: 'not-a-sha' }),
  ]))
  assert.equal(result.valid, false)
  assert.ok(result.errors.some((error) => error.includes('duplicate evidenceId')))
  assert.ok(result.errors.some((error) => error.includes('commitSha')))
})
test('empty v2 evidence registry cannot be marked GREEN', () => {
  assert.deepEqual(validateEvidenceRegistryV2(registry([])), { valid: true, errors: [] })
  const result = validateEvidenceRegistryV2({ ...registry([]), status: 'GREEN' })
  assert.equal(result.valid, false)
  assert.ok(result.errors.some((error) => error.includes('empty evidence registry cannot be GREEN')))
})

test('empty persistence identity registry remains explicitly NOT_GREEN', () => {
  assert.deepEqual(validatePersistenceIdentityRegistry(persistenceRegistry([])), { valid: true, errors: [] })
  assert.equal(validatePersistenceIdentityRegistry({ ...persistenceRegistry([]), status: 'GREEN' }).valid, false)
})
test('persistence identity registry rejects duplicate IDs and incomplete records', () => {
  const identity = {
    persistenceId: 'PERSISTENCE-TEST-ONLY-001',
    resourceType: 'PERSISTENCE',
    authority: 'test-fixture-only',
    canonicalContractRef: 'test-fixtures/persistence-contract.json',
    owner: 'test',
    scope: 'unit-test',
    status: 'APPROVED',
  }
  const result = validatePersistenceIdentityRegistry(persistenceRegistry([identity, { ...identity }]))
  assert.equal(result.valid, false)
  assert.ok(result.errors.some((error) => error.includes('duplicate persistenceId')))
  const incomplete = validatePersistenceIdentityRegistry(persistenceRegistry([{ ...identity, authority: '' }]))
  assert.equal(incomplete.valid, false)
  assert.ok(incomplete.errors.some((error) => error.includes('authority is required')))
})


test('rejects expired ACTIVE/VERIFIED evidence and accepts explicit STALE status', () => {
  const expiredVerified = baseRecord({ validUntil: '2026-12-05T23:59:59.000Z' })
  const rejected = validateEvidenceRegistryV2(registry([expiredVerified]), undefined, {
    now: '2026-12-06T00:00:00.000Z',
  })
  assert.equal(rejected.valid, false)
  assert.ok(rejected.errors.some((error) => error.includes('expired validUntil')))
  const stale = baseRecord({
    status: 'STALE',
    validUntil: '2026-12-05T23:59:59.000Z',
  })
  assert.deepEqual(validateEvidenceRegistryV2(registry([stale]), undefined, {
    now: '2026-12-06T00:00:00.000Z',
  }), { valid: true, errors: [] })
})

test('rejects impossible RFC3339 evidence timestamp calendar dates', () => {
  const record = baseRecord({ timestamp: '2026-02-31T00:00:00.000Z' })
  const result = validateEvidenceRegistryV2(registry([record]), undefined, {
    now: new Date('2026-12-06T00:00:00.000Z'),
  })
  assert.equal(result.valid, false)
  assert.ok(result.errors.some((error) => error.includes('timestamp must be a valid RFC3339 date-time')))
})

test('rejects impossible RFC3339 validUntil calendar dates', () => {
  const record = baseRecord({ validUntil: '2026-02-31T00:00:00.000Z' })
  const result = validateEvidenceRegistryV2(registry([record]), undefined, {
    now: '2026-02-01T00:00:00.000Z',
  })
  assert.equal(result.valid, false)
  assert.ok(result.errors.some((error) => error.includes('validUntil must be a valid RFC3339 date-time')))
})

test('requires an immutable source snapshot for every v2 record', () => {
  const result = validateEvidenceRegistryV2(registry([
    baseRecord({ provenance: undefined }),
  ]))
  assert.equal(result.valid, false)
  assert.ok(result.errors.some((error) => error.includes('provenance is required')))
})

test('executable evidence requires a tested source SHA and assertion output references', () => {
  const result = validateEvidenceRegistryV2(registry([
    baseRecord({
      provenance: { sourceSnapshot: baseRecord().provenance.sourceSnapshot },
      assertionEvidence: undefined,
    }),
  ]))
  assert.equal(result.valid, false)
  assert.ok(result.errors.some((error) => error.includes('requires provenance.execution')))
  assert.ok(result.errors.some((error) => error.includes('requires assertionEvidence')))
})

test('keeps workflow event SHA, job checkout SHA and tested source SHA distinct', () => {
  const record = baseRecord({
    provenance: {
      sourceSnapshot: baseRecord().provenance.sourceSnapshot,
      execution: {
        testedSourceCommitSha: 'a'.repeat(40),
        environmentClass: 'DEPLOYED_WORKER',
        workflow: {
          runId: '47630000001',
          runHeadSha: 'b'.repeat(40),
          jobId: '146000000001',
          jobName: 'runtime-e2e',
          jobCheckoutSha: 'c'.repeat(40),
          jobConclusion: 'success',
          eventName: 'pull_request',
        },
      },
    },
  })
  const result = validateEvidenceRegistryV2(registry([record]))
  assert.deepEqual(result, { valid: true, errors: [] })
  assert.notEqual(record.provenance.execution.workflow.runHeadSha, record.provenance.execution.workflow.jobCheckoutSha)
  assert.notEqual(record.provenance.execution.testedSourceCommitSha, record.provenance.execution.workflow.jobCheckoutSha)
})

test('requires legacy commitSha to identify the tested implementation source', () => {
  const record = baseRecord({
    commitSha: 'f'.repeat(40),
    provenance: {
      ...baseRecord().provenance,
      execution: {
        ...baseRecord().provenance.execution,
        testedSourceCommitSha: 'a'.repeat(40),
      },
    },
  })
  const result = validateEvidenceRegistryV2(registry([record]))
  assert.equal(result.valid, false)
  assert.ok(result.errors.some((error) => error.includes('commitSha must equal execution.testedSourceCommitSha')))
})

test('requires structured artifact metadata and matching workflow run identity', () => {
  const base = baseRecord()
  const artifact = {
    provider: 'GITHUB_ACTIONS',
    artifactId: '15980233590',
    artifactName: 'evidence-proof',
    workflowRunId: '47630000001',
    workflowRunHeadSha: 'a'.repeat(40),
    sha256: 'c'.repeat(64),
    createdAt: '2026-12-06T00:00:00.000Z',
    expiresAt: '2027-01-05T00:00:00.000Z',
    retentionDays: 30,
    retentionMode: 'EXPIRING',
  }
  const valid = baseRecord({
    provenance: {
      sourceSnapshot: {
        kind: 'GITHUB_ACTIONS_ARTIFACT',
        ref: 'https://github.com/wanghuinet/luckread/actions/runs/47630000001/artifacts/15980233590',
        sha256: 'c'.repeat(64),
      },
      execution: {
        testedSourceCommitSha: sha,
        environmentClass: 'DEPLOYED_WORKER',
        workflow: {
          runId: '47630000001',
          runHeadSha: 'a'.repeat(40),
          jobId: '146000000001',
          jobName: 'runtime-e2e',
          jobCheckoutSha: sha,
          jobConclusion: 'success',
        },
      },
      artifact,
    },
  })
  assert.deepEqual(validateEvidenceRegistryV2(registry([valid])), { valid: true, errors: [] })
  const mismatch = baseRecord({
    provenance: {
      ...valid.provenance,
      artifact: { ...artifact, workflowRunId: '47630000002' },
    },
  })
  const mismatchResult = validateEvidenceRegistryV2(registry([mismatch]))
  assert.equal(mismatchResult.valid, false)
  assert.ok(mismatchResult.errors.some((error) => error.includes('artifact.workflowRunId must match')))
  const headMismatch = baseRecord({
    provenance: {
      ...valid.provenance,
      artifact: { ...artifact, workflowRunHeadSha: 'f'.repeat(40) },
    },
  })
  const headMismatchResult = validateEvidenceRegistryV2(registry([headMismatch]))
  assert.ok(headMismatchResult.errors.some((error) => error.includes('artifact.workflowRunHeadSha must match')))
  const expiredBeforeCreated = baseRecord({
    provenance: {
      ...valid.provenance,
      artifact: { ...artifact, expiresAt: '2026-12-05T00:00:00.000Z' },
    },
  })
  const expiryResult = validateEvidenceRegistryV2(registry([expiredBeforeCreated]))
  assert.ok(expiryResult.errors.some((error) => error.includes('expiresAt must be later')))
})

test('preserves multi-worker component commits and a separately sourced test harness', () => {
  const record = baseRecord({
    evidenceKind: 'INTEGRATION_TEST',
    provenance: {
      sourceSnapshot: baseRecord().provenance.sourceSnapshot,
      execution: {
        testedSourceCommitSha: 'a'.repeat(40),
        environmentClass: 'MULTI_COMPONENT',
        workflow: {
          runId: '47630000001',
          runHeadSha: 'b'.repeat(40),
          jobId: '146000000001',
          jobName: 'moderation-e2e',
          jobCheckoutSha: 'c'.repeat(40),
          jobConclusion: 'success',
        },
        testHarness: {
          path: 'scripts/moderation-e2e-harness.mjs',
          sourceCommitSha: 'd'.repeat(40),
          gitBlobSha1: 'e'.repeat(40),
        },
        components: [
          { componentId: 'W01', componentType: 'WORKER', environmentClass: 'DEPLOYED_WORKER', sourceCommitSha: '1'.repeat(40), deploymentRunId: '47630000002', deploymentRunHeadSha: '2'.repeat(40), deployedVersionId: 'w01-version' },
          { componentId: 'W03', componentType: 'WORKER', environmentClass: 'DEPLOYED_WORKER', sourceCommitSha: '3'.repeat(40), deploymentRunId: '47630000003', deploymentRunHeadSha: '4'.repeat(40), deployedVersionId: 'w03-version' },
          { componentId: 'W06', componentType: 'WORKER', environmentClass: 'DEPLOYED_WORKER', sourceCommitSha: '5'.repeat(40), deployedVersionId: 'w06-version' },
        ],
      },
    },
  })
  const result = validateEvidenceRegistryV2(registry([record]))
  assert.deepEqual(result, { valid: true, errors: [] })
})


test('requires workflow provenance for Actions job-log snapshots', () => {
  const record = baseRecord({
    provenance: {
      sourceSnapshot: {
        kind: 'GITHUB_ACTIONS_JOB_LOG',
        ref: 'https://github.com/wanghuinet/luckread/actions/runs/123/jobs/456/logs',
        sha256: 'c'.repeat(64),
      },
      execution: {
        testedSourceCommitSha: sha,
        environmentClass: 'CI_ONLY',
      },
    },
  })
  const result = validateEvidenceRegistryV2(registry([record]))
  assert.equal(result.valid, false)
  assert.ok(result.errors.some((error) => error.includes('GITHUB_ACTIONS_JOB_LOG requires execution.workflow')))
})

test('accepts immutable Cloudflare R2 evidence archives with matching payload digest', () => {
  const record = baseRecord({
    provenance: {
      sourceSnapshot: {
        kind: 'DURABLE_ARCHIVE_OBJECT',
        ref: 'r2://luckread-evidence/2026/12/evidence.zip',
        sha256: 'c'.repeat(64),
      },
      execution: {
        testedSourceCommitSha: sha,
        environmentClass: 'CONTROLLED_REMOTE_D1',
      },
      artifact: {
        provider: 'CLOUDFLARE_R2',
        artifactId: '2026/12/evidence.zip',
        artifactName: 'evidence.zip',
        bucket: 'luckread-evidence',
        objectKey: '2026/12/evidence.zip',
        sha256: 'c'.repeat(64),
        createdAt: '2026-12-06T00:00:00.000Z',
        retentionMode: 'IMMUTABLE',
      },
    },
  })
  assert.deepEqual(validateEvidenceRegistryV2(registry([record])), { valid: true, errors: [] })
})

test('rejects malformed artifact hashes, expiry, retention and assertion output digest', () => {
  const record = baseRecord({
    provenance: {
      sourceSnapshot: {
        kind: 'GITHUB_ACTIONS_ARTIFACT',
        ref: 'artifact://123',
        sha256: 'not-a-sha256',
      },
      execution: {
        testedSourceCommitSha: sha,
        environmentClass: 'CONTROLLED_REMOTE_D1',
      },
      artifact: {
        provider: 'GITHUB_ACTIONS',
        artifactId: 'not-numeric',
        artifactName: 'artifact',
        workflowRunId: '123',
        sha256: 'bad',
        createdAt: 'not-a-date',
        expiresAt: 'also-not-a-date',
        retentionDays: 0,
      },
    },
    assertionEvidence: [{
      assertionId: 'ASSERT-1',
      description: 'sample',
      outcome: 'PASS',
      outputRef: 'logs/run.txt',
      outputSha256: 'bad',
    }],
  })
  const result = validateEvidenceRegistryV2(registry([record]))
  assert.equal(result.valid, false)
  assert.ok(result.errors.some((error) => error.includes('sourceSnapshot.sha256')))
  assert.ok(result.errors.some((error) => error.includes('artifact.artifactId')))
  assert.ok(result.errors.some((error) => error.includes('artifact.sha256')))
  assert.ok(result.errors.some((error) => error.includes('retentionDays')))
  assert.ok(result.errors.some((error) => error.includes('assertionEvidence[0]')))
})

test('rejects fields outside the canonical v2 JSON Schema at every object level', () => {
  const extraRoot = validateEvidenceRegistryV2({ ...registry([baseRecord()]), unexpected: true })
  assert.equal(extraRoot.valid, false)
  assert.ok(extraRoot.errors.some((error) => error.includes('registry: unsupported field unexpected')))

  const extraExecution = baseRecord({
    provenance: {
      ...baseRecord().provenance,
      execution: { ...baseRecord().provenance.execution, unrecognized: 'value' },
    },
  })
  const nested = validateEvidenceRegistryV2(registry([extraExecution]))
  assert.equal(nested.valid, false)
  assert.ok(nested.errors.some((error) => error.includes('provenance.execution: unsupported field unrecognized')))

  const extraAssertion = baseRecord({
    assertionEvidence: [{ ...baseRecord().assertionEvidence[0], debugOnly: true }],
  })
  const assertion = validateEvidenceRegistryV2(registry([extraAssertion]))
  assert.equal(assertion.valid, false)
  assert.ok(assertion.errors.some((error) => error.includes('assertionEvidence[0]: unsupported field debugOnly')))
})

test('enforces canonical JSON Schema types, formats and conditional requirements at runtime', () => {
  const malformedRoot = validateEvidenceRegistryV2({
    ...registry([baseRecord()]),
    testedCommitSha: 'not-a-commit-sha',
  })
  assert.equal(malformedRoot.valid, false)
  assert.ok(malformedRoot.errors.some((error) => error.includes('testedCommitSha')))

  const malformedAssertion = baseRecord({ assertions: ['valid assertion', 42] })
  const assertionResult = validateEvidenceRegistryV2(registry([malformedAssertion]))
  assert.equal(assertionResult.valid, false)
  assert.ok(assertionResult.errors.some((error) => error.includes('assertions[1]')))

  const missingConditionalContext = baseRecord({ subjectType: 'FIELD', subjectContext: {} })
  const conditionalResult = validateEvidenceRegistryV2(registry([missingConditionalContext]))
  assert.equal(conditionalResult.valid, false)
  assert.ok(conditionalResult.errors.some((error) => error.includes('entityId')))
})


test('enforces consistency between evidence result, assertion outcomes and workflow conclusion', () => {
  const failedAssertion = baseRecord({
    assertionEvidence: [{
      ...baseRecord().assertionEvidence[0],
      outcome: 'FAIL',
    }],
  })
  const failedAssertionResult = validateEvidenceRegistryV2(registry([failedAssertion]))
  assert.equal(failedAssertionResult.valid, false)
  assert.ok(failedAssertionResult.errors.some((error) => error.includes('every assertion outcome to be PASS')))

  const activeFailure = baseRecord({ result: 'FAIL' })
  const activeFailureResult = validateEvidenceRegistryV2(registry([activeFailure]))
  assert.equal(activeFailureResult.valid, false)
  assert.ok(activeFailureResult.errors.some((error) => error.includes('must have result PASS')))

  const falseFailure = baseRecord({
    result: 'FAIL',
    status: 'CREATED',
  })
  const falseFailureResult = validateEvidenceRegistryV2(registry([falseFailure]))
  assert.equal(falseFailureResult.valid, false)
  assert.ok(falseFailureResult.errors.some((error) => error.includes('at least one failed assertion')))

  const failedWorkflow = baseRecord({
    provenance: {
      ...baseRecord().provenance,
      execution: {
        ...baseRecord().provenance.execution,
        workflow: {
          runId: '47630000001',
          runHeadSha: 'b'.repeat(40),
          jobId: '146000000001',
          jobName: 'runtime-e2e',
          jobCheckoutSha: sha,
          jobConclusion: 'failure',
        },
      },
    },
  })
  const failedWorkflowResult = validateEvidenceRegistryV2(registry([failedWorkflow]))
  assert.equal(failedWorkflowResult.valid, false)
  assert.ok(failedWorkflowResult.errors.some((error) => error.includes('successful workflow job conclusion')))

  const passing = baseRecord({
    provenance: {
      ...baseRecord().provenance,
      execution: {
        ...baseRecord().provenance.execution,
        workflow: {
          runId: '47630000001',
          runHeadSha: 'b'.repeat(40),
          jobId: '146000000001',
          jobName: 'runtime-e2e',
          jobCheckoutSha: sha,
          jobConclusion: 'success',
        },
      },
    },
  })
  assert.deepEqual(validateEvidenceRegistryV2(registry([passing])), { valid: true, errors: [] })
})

test('requires unique assertion IDs and complete one-to-one coverage of declared assertions', () => {
  const missingEvidence = baseRecord({
    assertions: ['session create/read/delete behavior', 'session isolation behavior'],
  })
  const missingResult = validateEvidenceRegistryV2(registry([missingEvidence]))
  assert.equal(missingResult.valid, false)
  assert.ok(missingResult.errors.some((error) => error.includes('exactly cover declared assertions')))

  const extraEvidence = baseRecord({
    assertionEvidence: [
      ...baseRecord().assertionEvidence,
      { assertionId: 'ASSERT-SESSION-002', description: 'unlisted extra assertion', outcome: 'PASS',
        outputRef: 'artifacts/test-output/extra.json', outputSha256: 'e'.repeat(64) },
    ],
  })
  const extraResult = validateEvidenceRegistryV2(registry([extraEvidence]))
  assert.equal(extraResult.valid, false)
  assert.ok(extraResult.errors.some((error) => error.includes('exactly cover declared assertions')))

  const duplicateId = baseRecord({
    assertions: ['session create/read/delete behavior', 'session create/read/delete behavior'],
    assertionEvidence: [
      ...baseRecord().assertionEvidence,
      { ...baseRecord().assertionEvidence[0], description: 'session create/read/delete behavior' },
    ],
  })
  duplicateId.assertionEvidence[1].assertionId = duplicateId.assertionEvidence[0].assertionId
  const duplicateResult = validateEvidenceRegistryV2(registry([duplicateId]))
  assert.equal(duplicateResult.valid, false)
  assert.ok(duplicateResult.errors.some((error) => error.includes('duplicates assertionId')))
})
