import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { buildEvidenceV1MigrationPlan, renderEvidenceV1MigrationPlanMarkdown } from './mapping-0-evidence-v1-migration-plan.mjs'

const base = (overrides = {}) => ({
  evidenceId: 'EVD-TEST-001',
  type: 'INTEGRATION_TEST',
  claimId: 'AUTH-001::TEST',
  subjectType: 'FEATURE',
  subjectId: 'AUTH-001',
  source: 'Node test',
  sourceRef: 'scripts/example.test.mjs',
  commitSha: 'a'.repeat(40),
  timestamp: '2026-12-06T00:00:00.000Z',
  producer: 'node:test',
  result: 'PASS',
  status: 'CREATED',
  ...overrides,
})
const validProvenance = () => ({
  sourceSnapshot: {
    kind: 'GIT_BLOB',
    ref: 'scripts/example.test.mjs',
    commitSha: 'a'.repeat(40),
    gitBlobSha1: 'b'.repeat(40),
    sha256: 'c'.repeat(64),
  },
  execution: {
    testedSourceCommitSha: 'a'.repeat(40),
    environmentClass: 'LOCAL_UNIT',
  },
})
const validArchiveProvenance = () => ({
  sourceSnapshot: {
    kind: 'DURABLE_ARCHIVE_OBJECT',
    ref: 'r2://luckread-evidence/test/evidence.zip',
    sha256: 'c'.repeat(64),
  },
  execution: {
    testedSourceCommitSha: 'a'.repeat(40),
    environmentClass: 'CONTROLLED_REMOTE_D1',
  },
  artifact: {
    provider: 'CLOUDFLARE_R2',
    artifactId: 'test/evidence.zip',
    artifactName: 'evidence.zip',
    bucket: 'luckread-evidence',
    objectKey: 'test/evidence.zip',
    sha256: 'c'.repeat(64),
    createdAt: '2026-12-06T00:00:00.000Z',
    retentionMode: 'IMMUTABLE',
  },
})
const validAssertionEvidence = () => [{
  assertionId: 'ASSERT-TEST-001',
  description: 'example assertion output',
  outcome: 'PASS',
  outputRef: 'artifacts/test-output/example.json',
  outputSha256: 'd'.repeat(64),
}]
const registry = (records) => ({ version: '1.0', status: 'NOT_GREEN', records })

test('keeps test evidence quarantined when v2 assertions are absent', () => {
  const plan = buildEvidenceV1MigrationPlan(registry([base()]))
  assert.equal(plan.records[0].candidateEvidenceKind, 'INTEGRATION_TEST')
  assert.equal(plan.records[0].disposition, 'QUARANTINED')
  assert.deepEqual(plan.records[0].reasonCodes, [
    'V2_TEST_ASSERTIONS_MISSING',
    'V2_PROVENANCE_SOURCE_SNAPSHOT_MISSING',
    'V2_TESTED_SOURCE_COMMIT_SHA_MISSING',
    'V2_ENVIRONMENT_CLASS_MISSING',
    'V2_ASSERTION_OUTPUT_EVIDENCE_MISSING',
  ])
  assert.equal(plan.v2RecordsCreated, 0)
})

test('does not infer deployment environment or assertions', () => {
  const plan = buildEvidenceV1MigrationPlan(registry([base({ type: 'DEPLOYMENT' })]))
  assert.equal(plan.records[0].candidateEvidenceKind, 'DEPLOYMENT')
  assert.deepEqual(plan.records[0].reasonCodes, [
    'V2_RUNTIME_ENVIRONMENT_MISSING',
    'V2_RUNTIME_ASSERTIONS_MISSING',
    'V2_PROVENANCE_SOURCE_SNAPSHOT_MISSING',
    'V2_TESTED_SOURCE_COMMIT_SHA_MISSING',
    'V2_ENVIRONMENT_CLASS_MISSING',
    'V2_ASSERTION_OUTPUT_EVIDENCE_MISSING',
  ])
})

test('quarantines SECURITY and DOCUMENT instead of guessing a v2 kind', () => {
  const plan = buildEvidenceV1MigrationPlan(registry([
    base({ evidenceId: 'EVD-SECURITY', type: 'SECURITY' }),
    base({ evidenceId: 'EVD-DOCUMENT', type: 'DOCUMENT' }),
  ]))
  assert.deepEqual(plan.records.map((record) => record.candidateEvidenceKind), [null, null])
  assert.ok(plan.records.every((record) =>
    record.reasonCodes.includes('LEGACY_TYPE_HAS_NO_DETERMINISTIC_V2_MAPPING')
  ))
})

test('preserves every source field, value, and historical lifecycle state', () => {
  const source = base({
    status: 'SUPERSEDED',
    result: 'FAIL',
    note: 'Historical failure retained verbatim',
    validUntil: '2026-01-01T00:00:00.000Z',
    checkId: 'historical-check',
    workflowRef: 'https://example.invalid/run/1',
  })
  const before = JSON.stringify(source)
  const plan = buildEvidenceV1MigrationPlan(registry([source]))
  assert.equal(JSON.stringify(source), before)
  assert.deepEqual(plan.records[0].sourceRecord, source)
  assert.deepEqual(plan.records[0].sourceRecordKeySet, Object.keys(source).sort())
  assert.equal(plan.records[0].sourceRecordSha256.length, 64)
  assert.equal(plan.records[0].sourceRecord.status, 'SUPERSEDED')
  assert.equal(plan.records[0].sourceRecord.result, 'FAIL')
  assert.equal(plan.acceptance.everySourceRecordSnapshotted, true)
})

test('accepts a complete immutable durable-archive provenance envelope for review', () => {
  const plan = buildEvidenceV1MigrationPlan(registry([
    base({
      assertions: ['remote D1 schema query completed'],
      assertionEvidence: validAssertionEvidence(),
      provenance: validArchiveProvenance(),
    }),
  ]))
  assert.equal(plan.records[0].disposition, 'REVIEW_REQUIRED')
  assert.deepEqual(plan.records[0].reasonCodes, [])
})

test('quarantines mismatched tested-source and legacy commit SHAs', () => {
  const provenance = validProvenance()
  provenance.execution.testedSourceCommitSha = 'f'.repeat(40)
  const plan = buildEvidenceV1MigrationPlan(registry([
    base({
      assertions: ['test source assertion'],
      assertionEvidence: validAssertionEvidence(),
      provenance,
    }),
  ]))
  assert.equal(plan.records[0].disposition, 'QUARANTINED')
  assert.ok(plan.records[0].reasonCodes.includes('V2_TESTED_SOURCE_COMMIT_SHA_MISMATCH'))
})

test('quarantines assertion evidence without a valid immutable output digest', () => {
  const plan = buildEvidenceV1MigrationPlan(registry([
    base({
      assertions: ['assertion output is available'],
      provenance: validProvenance(),
      assertionEvidence: [{
        assertionId: 'ASSERT-BAD',
        description: 'bad output digest',
        outcome: 'PASS',
        outputRef: 'logs/result.json',
        outputSha256: 'not-a-sha256',
      }],
    }),
  ]))
  assert.equal(plan.records[0].disposition, 'QUARANTINED')
  assert.ok(plan.records[0].reasonCodes.includes('V2_ASSERTION_OUTPUT_EVIDENCE_INVALID'))
})

test('requires separate test-harness and multi-component deployment provenance', () => {
  const provenance = validProvenance()
  provenance.execution.environmentClass = 'MULTI_COMPONENT'
  provenance.execution.testHarness = {
    path: 'scripts/harness.mjs',
    sourceCommitSha: 'bad-sha',
    gitBlobSha1: 'also-bad',
  }
  const plan = buildEvidenceV1MigrationPlan(registry([
    base({
      assertions: ['multi-worker assertion'],
      assertionEvidence: validAssertionEvidence(),
      provenance,
    }),
  ]))
  assert.equal(plan.records[0].disposition, 'QUARANTINED')
  assert.ok(plan.records[0].reasonCodes.includes('V2_TEST_HARNESS_PROVENANCE_INCOMPLETE'))
  assert.ok(plan.records[0].reasonCodes.includes('V2_COMPONENT_PROVENANCE_INCOMPLETE'))
})

test('quarantines GitHub artifact snapshots missing run and retention metadata', () => {
  const plan = buildEvidenceV1MigrationPlan(registry([
    base({
      assertions: ['remote runtime assertion'],
      assertionEvidence: validAssertionEvidence(),
      provenance: {
        sourceSnapshot: {
          kind: 'GITHUB_ACTIONS_ARTIFACT',
          ref: 'https://github.com/wanghuinet/luckread/actions/runs/123/artifacts/456',
          sha256: 'c'.repeat(64),
        },
        execution: {
          testedSourceCommitSha: 'a'.repeat(40),
          environmentClass: 'DEPLOYED_WORKER',
        },
        artifact: {
          provider: 'GITHUB_ACTIONS',
          artifactId: '456',
          artifactName: 'evidence.zip',
          workflowRunId: '123',
          sha256: 'c'.repeat(64),
          createdAt: '2026-12-06T00:00:00.000Z',
          retentionMode: 'EXPIRING',
        },
      },
    }),
  ]))
  assert.equal(plan.records[0].disposition, 'QUARANTINED')
  assert.ok(plan.records[0].reasonCodes.includes('V2_ARTIFACT_PROVENANCE_INCOMPLETE'))
  assert.ok(plan.records[0].reasonCodes.includes('V2_WORKFLOW_PROVENANCE_INCOMPLETE'))
})

test('marks a record review-required only when all v2 structural prerequisites exist', () => {
  const plan = buildEvidenceV1MigrationPlan(registry([
    base({ assertions: ['assertion exists'], assertionEvidence: validAssertionEvidence(), provenance: validProvenance() }),
  ]))
  assert.equal(plan.records[0].disposition, 'REVIEW_REQUIRED')
  assert.deepEqual(plan.records[0].reasonCodes, [])
  assert.equal(plan.acceptance.eligibleForAutomaticMigration, 0)
  assert.equal(plan.automaticPromotionPerformed, false)
})


test('quarantines records missing required v2 fields or subject context', () => {
  const missingFields = base({ assertions: ['assertion exists'], subjectId: '' })
  const missingContext = base({
    evidenceId: 'EVD-TEST-002',
    assertions: ['assertion exists'],
    subjectType: 'FIELD',
    subjectContext: {},
  })
  const plan = buildEvidenceV1MigrationPlan(registry([missingFields, missingContext]))
  assert.ok(plan.records[0].reasonCodes.includes('V2_REQUIRED_FIELD_SUBJECT_ID_MISSING'))
  assert.ok(plan.records[1].reasonCodes.includes('V2_SUBJECT_CONTEXT_ENTITY_ID_MISSING'))
  assert.ok(plan.records.every((record) => record.disposition === 'QUARANTINED'))
})

test('requires an RFC 3339 date-time rather than any Date.parse-compatible string', () => {
  const plan = buildEvidenceV1MigrationPlan(registry([
    base({ assertions: ['assertion exists'], timestamp: 'December 6, 2026' }),
  ]))
  assert.ok(plan.records[0].reasonCodes.includes('V2_TIMESTAMP_INVALID'))
  assert.equal(plan.records[0].disposition, 'QUARANTINED')
})

test('rejects impossible calendar dates and out-of-range time components', () => {
  const invalidTimestamps = [
    '2026-02-29T00:00:00.000Z', '2024-02-30T00:00:00.000Z',
    '2026-13-01T00:00:00.000Z', '2026-12-01T24:00:00.000Z',
    '2026-12-01T12:60:00.000Z', '2026-12-01T12:00:60.000Z',
    '2026-12-01T12:00:00+24:00', '2026-12-01T12:00:00+01:60',
  ]
  const plan = buildEvidenceV1MigrationPlan(registry(invalidTimestamps.map((timestamp, index) =>
    base({ evidenceId: `EVD-INVALID-DATE-${index}`, assertions: ['assertion exists'], timestamp })
  )))
  assert.ok(plan.records.every((record) =>
    record.reasonCodes.includes('V2_TIMESTAMP_INVALID') && record.disposition === 'QUARANTINED'
  ))
})

test('quarantines elapsed validUntil on non-superseded evidence', () => {
  const plan = buildEvidenceV1MigrationPlan(registry([
    base({
      status: 'VERIFIED',
      validUntil: '2026-12-05T23:59:59.000Z',
      assertions: ['historical assertion'],
      assertionEvidence: validAssertionEvidence(),
      provenance: validProvenance(),
    }),
    base({
      evidenceId: 'EVD-FUTURE-VALIDITY',
      status: 'VERIFIED',
      validUntil: '2026-12-07T00:00:00.000Z',
      assertions: ['future assertion'],
      assertionEvidence: validAssertionEvidence(),
      provenance: validProvenance(),
    }),
    base({
      evidenceId: 'EVD-SUPERSEDED-VALIDITY',
      status: 'SUPERSEDED',
      validUntil: '2026-12-05T23:59:59.000Z',
    }),
  ]), { now: '2026-12-06T00:00:00.000Z' })
  assert.ok(plan.records[0].reasonCodes.includes('V2_VALID_UNTIL_EXPIRED'))
  assert.ok(!plan.records[1].reasonCodes.includes('V2_VALID_UNTIL_EXPIRED'))
  assert.ok(!plan.records[2].reasonCodes.includes('V2_VALID_UNTIL_EXPIRED'))
})

test('accepts valid leap days and valid timezone offsets', () => {
  const plan = buildEvidenceV1MigrationPlan(registry([
    base({ assertions: ['assertion exists'], assertionEvidence: validAssertionEvidence(), provenance: validProvenance(), timestamp: '2024-02-29T23:59:59.999Z' }),
    base({ evidenceId: 'EVD-TZ-VALID', assertions: ['assertion exists'], assertionEvidence: validAssertionEvidence(), provenance: validProvenance(), timestamp: '2026-12-06T12:30:00+05:30' }),
  ]))
  assert.ok(plan.records.every((record) => record.disposition === 'REVIEW_REQUIRED'))
})

test('enforces v2 assertion item and subject-context schema constraints', () => {
  const invalidAssertions = base({ assertions: [''] })
  const invalidPersistence = base({
    evidenceId: 'EVD-PERSISTENCE-INVALID',
    assertions: ['assertion exists'],
    subjectType: 'PERSISTENCE',
    subjectContext: { persistenceId: 'not-a-canonical-id' },
  })
  const unexpectedContext = base({
    evidenceId: 'EVD-CONTEXT-EXTRA',
    assertions: ['assertion exists'],
    subjectType: 'FIELD',
    subjectContext: { entityId: 'USER', extra: 'not-allowed' },
  })
  const plan = buildEvidenceV1MigrationPlan(registry([
    invalidAssertions, invalidPersistence, unexpectedContext,
  ]))
  assert.ok(plan.records[0].reasonCodes.includes('V2_TEST_ASSERTIONS_MISSING'))
  assert.ok(plan.records[1].reasonCodes.includes('V2_SUBJECT_CONTEXT_PERSISTENCE_ID_INVALID'))
  assert.ok(plan.records[2].reasonCodes.includes('V2_SUBJECT_CONTEXT_INVALID'))
  assert.ok(plan.records.every((record) => record.disposition === 'QUARANTINED'))
})

test('rejects duplicate IDs and malformed registries', () => {
  assert.throws(() => buildEvidenceV1MigrationPlan(registry([base(), base()])), /duplicate evidenceId/)
  assert.throws(() => buildEvidenceV1MigrationPlan({ version: '2.0', records: [] }), /version/)
  assert.throws(() => buildEvidenceV1MigrationPlan({ version: '1.0', records: null }), /records/)
})


test('validates optional v2 schema fields when legacy records provide them', () => {
  const plan = buildEvidenceV1MigrationPlan(registry([
    base({
      assertions: ['valid assertion'],
      validUntil: '2026-02-30T00:00:00Z',
      checkId: '',
      workflowRef: 42,
      freshnessMode: 'INFERRED',
      inheritanceRef: '',
    }),
  ]))
  const reasons = plan.records[0].reasonCodes
  assert.ok(reasons.includes('V2_VALID_UNTIL_INVALID'))
  assert.ok(reasons.includes('V2_OPTIONAL_FIELD_CHECK_ID_INVALID'))
  assert.ok(reasons.includes('V2_OPTIONAL_FIELD_WORKFLOW_REF_INVALID'))
  assert.ok(reasons.includes('V2_FRESHNESS_MODE_UNSUPPORTED'))
  assert.ok(reasons.includes('V2_OPTIONAL_FIELD_INHERITANCE_REF_INVALID'))
  assert.equal(plan.records[0].disposition, 'QUARANTINED')
})

test('validates all supplied subject-context values, not only the required key', () => {
  const plan = buildEvidenceV1MigrationPlan(registry([
    base({
      assertions: ['valid assertion'],
      subjectType: 'FIELD',
      subjectContext: { entityId: 'USER', featureId: 7 },
    }),
  ]))
  assert.ok(plan.records[0].reasonCodes.includes('V2_SUBJECT_CONTEXT_INVALID'))
  assert.equal(plan.records[0].disposition, 'QUARANTINED')
})


test('provides a concrete non-inventive human review action for every quarantine reason', () => {
  const plan = buildEvidenceV1MigrationPlan(registry([
    base({ type: 'SECURITY' }),
    base({ evidenceId: 'EVD-TEST-NO-ASSERTIONS' }),
    base({ evidenceId: 'EVD-BAD-TIME', timestamp: 'not-a-date' }),
  ]))
  for (const record of plan.records) {
    assert.equal(record.disposition, 'QUARANTINED')
    assert.equal(record.humanReviewActions.length, record.reasonCodes.length)
    assert.ok(record.humanReviewActions.every((item) =>
      typeof item.action === 'string' && item.action.length > 20
    ))
  }
  assert.match(plan.records[0].humanReviewActions[0].action, /explicit v2 evidenceKind mapping/)
  assert.match(plan.records[1].humanReviewActions[0].action, /do not reconstruct or invent/)
})


test('aggregates exact per-reason review workload without changing source records', () => {
  const plan = buildEvidenceV1MigrationPlan(registry([
    base({ evidenceId: 'EVD-A' }),
    base({ evidenceId: 'EVD-B' }),
    base({ evidenceId: 'EVD-C', type: 'SECURITY' }),
    base({ evidenceId: 'EVD-D', type: 'DEPLOYMENT' }),
  ]))
  assert.equal(plan.humanReviewRequiredCount, 4)
  assert.equal(plan.countsByReasonCode.V2_TEST_ASSERTIONS_MISSING, 2)
  assert.equal(plan.countsByReasonCode.LEGACY_TYPE_HAS_NO_DETERMINISTIC_V2_MAPPING, 1)
  assert.equal(plan.countsByReasonCode.V2_RUNTIME_ENVIRONMENT_MISSING, 1)
  assert.equal(plan.countsByReasonCode.V2_RUNTIME_ASSERTIONS_MISSING, 1)
  assert.ok(plan.reviewActionsByReasonCode.V2_TEST_ASSERTIONS_MISSING.includes('do not reconstruct'))
  assert.equal(plan.v2RecordsCreated, 0)
  assert.equal(plan.writesPerformed, false)
})


test('renders a complete record-level Markdown review queue without migration side effects', () => {
  const plan = buildEvidenceV1MigrationPlan(registry([
    base({ evidenceId: 'EVD-REPORT-001' }),
    base({ evidenceId: 'EVD-REPORT-002', type: 'SECURITY' }),
    base({ evidenceId: 'EVD-REPORT-003', assertions: ['historical assertion'] }),
  ]))
  const report = renderEvidenceV1MigrationPlanMarkdown(plan)
  assert.match(report, /Record-by-record review queue/)
  assert.match(report, /\| Source ref \| Commit SHA \| Timestamp \| Producer \| Result \/ status \| Source SHA-256 \|/)
  assert.match(report, /EVD-REPORT-001/)
  assert.match(report, /EVD-REPORT-002/)
  assert.match(report, /EVD-REPORT-003/)
  assert.match(report, /scripts\/example\.test\.mjs/)
  assert.match(report, new RegExp('a'.repeat(40)))
  assert.match(report, /2026-12-06T00:00:00\.000Z/)
  assert.match(report, /node:test/)
  assert.match(report, /[a-f0-9]{64}/)
  assert.match(report, /V2_TEST_ASSERTIONS_MISSING/)
  assert.match(report, /LEGACY_TYPE_HAS_NO_DETERMINISTIC_V2_MAPPING/)
  assert.ok(report.includes('| v2 records created | 0 |'))
  assert.ok(report.includes('| Writes performed | No |'))
  assert.match(report, /not migration approval/)
  assert.equal(plan.v2RecordsCreated, 0)
  assert.equal(plan.writesPerformed, false)
})


test('renders the complete checked-in 91-record v1 registry through the Markdown CLI', () => {
  const registryPath = 'contracts/evidence/mapping-0-evidence-registry.v1.json'
  const source = JSON.parse(readFileSync(registryPath, 'utf8'))
  const cli = spawnSync(process.execPath, [
    'scripts/mapping-0-evidence-v1-migration-plan.mjs',
    '--format=markdown',
  ], { encoding: 'utf8' })

  assert.equal(cli.status, 0, cli.stderr)
  assert.equal(source.records.length, 91)
  assert.match(cli.stdout, /Record-by-record review queue/)
  for (const record of source.records) {
    assert.ok(cli.stdout.includes(record.evidenceId), `Markdown report omitted ${record.evidenceId}`)
  }
  assert.ok(cli.stdout.includes('| v2 records created | 0 |'))
  assert.ok(cli.stdout.includes('| Writes performed | No |'))
})
