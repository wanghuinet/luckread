import test from 'node:test'
import assert from 'node:assert/strict'
import { buildEvidenceV1ClaimSubstantiationReport } from './mapping-0-evidence-v1-claim-substantiation.mjs'

const sha = 'a'.repeat(40)
const repository = 'wanghuinet/luckread'
const registry = (overrides = {}) => ({
  version: '1.0',
  records: [{
    evidenceId: 'EVD-1',
    claimId: 'AUTH-001::RUNTIME',
    sourceRef: 'https://github.com/wanghuinet/luckread/actions/runs/101/artifacts/201',
    checkId: '501',
    commitSha: sha,
    ...overrides,
  }],
})
const jobAudit = (jobOverrides = {}, runId = '101') => ({
  mode: 'READ_ONLY_V1_JOB_LOG_CHECKOUT_PROVENANCE_AUDIT',
  runs: [{
    runId,
    jobs: [{
      jobId: '501',
      checkRunId: '901',
      jobName: 'runtime',
      conclusion: 'success',
      logStatus: 'LOG_RECOVERED',
      logSha256: 'b'.repeat(64),
      checkoutEvidence: { finalCheckoutSha: sha },
      ...jobOverrides,
    }],
  }],
})

test('binds evidence to the exact successful job and checkout SHA in its source run', () => {
  const result = buildEvidenceV1ClaimSubstantiationReport(registry(), jobAudit(), { repository })
  const record = result.records[0]
  assert.equal(record.provenanceStatus, 'SUCCESSFUL_CHECKOUT_PROVENANCE_MATCH')
  assert.equal(record.claimSubstantiation, 'NOT_ASSESSED')
  assert.equal(record.migrationDisposition, 'QUARANTINED')
  assert.equal(record.matchedJob.jobId, '501')
  assert.equal(record.matchedJob.matchedBy, 'JOB_ID')
})

test('rejects a checkId job that belongs to a different run', () => {
  const result = buildEvidenceV1ClaimSubstantiationReport(registry(), jobAudit({}, '999'), { repository })
  assert.equal(result.records[0].provenanceStatus, 'RUN_NOT_RECOVERED')
})

test('rejects unsuccessful jobs and checkout SHA mismatches', () => {
  const failed = buildEvidenceV1ClaimSubstantiationReport(registry(), jobAudit({ conclusion: 'failure' }), { repository })
  assert.equal(failed.records[0].provenanceStatus, 'JOB_NOT_SUCCESSFUL')
  const mismatch = buildEvidenceV1ClaimSubstantiationReport(registry(), jobAudit({
    checkoutEvidence: { finalCheckoutSha: 'c'.repeat(40) },
  }), { repository })
  assert.equal(mismatch.records[0].provenanceStatus, 'CHECKOUT_SHA_MISMATCH')
})

test('does not infer claim substantiation or promote records even when provenance matches', () => {
  const result = buildEvidenceV1ClaimSubstantiationReport(registry(), jobAudit(), { repository })
  assert.equal(result.claimSubstantiation, 'NOT_ASSESSED')
  assert.equal(result.migrationDisposition, 'QUARANTINED')
  assert.equal(result.safeguards.evidencePromoted, false)
  assert.equal(result.safeguards.v2RegistryModified, false)
})

test('requires a valid registry, audit and repository', () => {
  assert.throws(() => buildEvidenceV1ClaimSubstantiationReport({}, jobAudit(), { repository }), /v1 evidence registry/)
  assert.throws(() => buildEvidenceV1ClaimSubstantiationReport(registry(), {}, { repository }), /job-log checkout provenance audit/)
})

test('matches a check-run id only to a job in the exact source run', () => {
  const result = buildEvidenceV1ClaimSubstantiationReport(registry({ checkId: '901' }), jobAudit(), { repository })
  assert.equal(result.records[0].provenanceStatus, 'SUCCESSFUL_CHECKOUT_PROVENANCE_MATCH')
  assert.equal(result.records[0].registeredCheckIdKind, 'CHECK_RUN_ID')
  assert.equal(result.records[0].matchedJob.matchedBy, 'CHECK_RUN_ID')
})

test('does not mistake the workflow run id for a job id', () => {
  const result = buildEvidenceV1ClaimSubstantiationReport(registry({ checkId: '101' }), jobAudit(), { repository })
  assert.equal(result.records[0].provenanceStatus, 'CHECK_ID_IS_WORKFLOW_RUN_ID')
  assert.equal(result.records[0].registeredCheckIdKind, 'WORKFLOW_RUN_ID')
  assert.equal(result.records[0].matchedJob, null)
})

test('surfaces one matching successful checkout as a non-binding recovery candidate', () => {
  const audit = jobAudit()
  audit.runs[0].jobs[0].jobId = '700'
  const result = buildEvidenceV1ClaimSubstantiationReport(registry({ checkId: '999' }), audit, { repository })
  const record = result.records[0]
  assert.equal(record.provenanceStatus, 'CHECK_ID_JOB_OR_CHECK_RUN_NOT_FOUND_IN_RUN')
  assert.equal(record.checkoutCandidateStatus, 'UNIQUE_SUCCESSFUL_CHECKOUT_CANDIDATE')
  assert.deepEqual(record.checkoutCandidates.map(item => item.jobId), ['700'])
  assert.equal(record.matchedJob, null)
  assert.equal(record.claimSubstantiation, 'NOT_ASSESSED')
  assert.equal(record.migrationDisposition, 'QUARANTINED')
})

test('keeps multiple matching successful checkout candidates ambiguous', () => {
  const audit = jobAudit()
  audit.runs[0].jobs.push({
    jobId: '702',
    checkRunId: '902',
    jobName: 'second-runtime',
    conclusion: 'success',
    logStatus: 'LOG_RECOVERED',
    logSha256: 'c'.repeat(64),
    checkoutEvidence: { finalCheckoutSha: sha },
  })
  const result = buildEvidenceV1ClaimSubstantiationReport(registry({ checkId: '999' }), audit, { repository })
  assert.equal(result.records[0].checkoutCandidateStatus, 'AMBIGUOUS_SUCCESSFUL_CHECKOUT_CANDIDATES')
  assert.deepEqual(result.records[0].checkoutCandidates.map(item => item.jobId), ['501', '702'])
  assert.equal(result.records[0].matchedJob, null)
})

test('does not surface failed or checkout-mismatched jobs as recovery candidates', () => {
  const audit = jobAudit({ conclusion: 'failure' })
  audit.runs[0].jobs.push({
    jobId: '702',
    checkRunId: '902',
    jobName: 'wrong-source',
    conclusion: 'success',
    logStatus: 'LOG_RECOVERED',
    logSha256: 'c'.repeat(64),
    checkoutEvidence: { finalCheckoutSha: 'd'.repeat(40) },
  })
  const result = buildEvidenceV1ClaimSubstantiationReport(registry({ checkId: '999' }), audit, { repository })
  assert.equal(result.records[0].checkoutCandidateStatus, 'NO_SUCCESSFUL_CHECKOUT_CANDIDATE')
  assert.deepEqual(result.records[0].checkoutCandidates, [])
})

test('uses the explicit execution source SHA in the evidence note instead of the workflow commit SHA', () => {
  const workflowSha = 'f'.repeat(40)
  const executionSha = 'e'.repeat(40)
  const result = buildEvidenceV1ClaimSubstantiationReport(registry({
    commitSha: workflowSha,
    note: `Fresh read-only evidence. Exact execution source SHA is preserved as ${executionSha}; target remains read-only.`,
  }), jobAudit({ checkoutEvidence: { finalCheckoutSha: executionSha } }), { repository })
  const record = result.records[0]
  assert.equal(record.registeredCommitSha, workflowSha)
  assert.equal(record.declaredExecutionSha, executionSha)
  assert.equal(record.expectedCheckoutSha, executionSha)
  assert.equal(record.checkoutShaBasis, 'EXPLICIT_EVIDENCE_NOTE_EXECUTION_SHA')
  assert.equal(record.provenanceStatus, 'SUCCESSFUL_CHECKOUT_PROVENANCE_MATCH')
})

test('does not use an invalid or partial execution SHA from an evidence note', () => {
  const result = buildEvidenceV1ClaimSubstantiationReport(registry({
    note: 'Exact execution source SHA is preserved as 1234.',
  }), jobAudit(), { repository })
  assert.equal(result.records[0].declaredExecutionSha, null)
  assert.equal(result.records[0].checkoutShaBasis, 'REGISTERED_COMMIT_SHA_FALLBACK')
  assert.equal(result.records[0].provenanceStatus, 'SUCCESSFUL_CHECKOUT_PROVENANCE_MATCH')
})
