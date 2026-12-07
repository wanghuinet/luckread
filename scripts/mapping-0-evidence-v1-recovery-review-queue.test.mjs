import test from 'node:test'
import assert from 'node:assert/strict'
import { buildEvidenceV1RecoveryReviewQueue } from './mapping-0-evidence-v1-recovery-review-queue.mjs'

const repository = 'wanghuinet/luckread'
const sha = 'a'.repeat(40)
const digest = 'b'.repeat(64)

function fixture() {
  const registry = {
    version: '1.0',
    records: [
      { evidenceId: 'EVD-EXACT', type: 'INTEGRATION_TEST', claimId: 'AUTH-001::RUNTIME', subjectType: 'FEATURE', subjectId: 'AUTH-001', sourceRef: 'https://github.com/wanghuinet/luckread/actions/runs/100' },
      { evidenceId: 'EVD-UNIQUE', type: 'SECURITY', claimId: 'AUTH-002::SECURITY', subjectType: 'FEATURE', subjectId: 'AUTH-002', sourceRef: 'https://github.com/wanghuinet/luckread/actions/runs/101' },
      { evidenceId: 'EVD-AMBIGUOUS', type: 'DOCUMENT', claimId: 'AUTH-003::REVIEW', subjectType: 'FEATURE', subjectId: 'AUTH-003', sourceRef: 'https://github.com/wanghuinet/luckread/actions/runs/102' },
    ],
  }
  const artifactAudit = {
    mode: 'READ_ONLY_V1_ARTIFACT_PAYLOAD_RECOVERY_AUDIT',
    repository,
    sourceRegistryVersion: '1.0',
    referencedArtifactCount: 1,
    runOnlyReferenceCount: 2,
    noteArtifactReferenceCount: 0,
    noteDigestMismatchCount: 0,
    statusCounts: { ARCHIVE_DIGEST_MATCH: 1 },
    artifacts: [{
      artifactId: '900',
      runId: '100',
      status: 'ARCHIVE_DIGEST_MATCH',
      evidenceRecords: [{ evidenceId: 'EVD-EXACT', referenceSource: 'SOURCE_REF', noteSha256Conflict: false }],
      manifest: {
        artifact: { artifactId: '900', workflowRunId: '100', expectedArchiveSha256: digest, observedArchiveSha256: digest, archiveDigestMatches: true },
        payload: { extractedFileCount: 1, files: [{ path: 'test-results.json', sizeBytes: 12, sha256: digest }] },
        assessment: { payloadIntegrity: 'VERIFIED', claimSubstantiation: 'NOT_ASSESSED', sourceCommitApplicability: 'NOT_ASSESSED', migrationDisposition: 'QUARANTINED' },
      },
    }],
    safeguards: { v2EvidenceRecordsCreated: false, v1RegistryModified: false, writesPerformed: false },
  }
  const jobAudit = {
    mode: 'READ_ONLY_V1_JOB_LOG_CHECKOUT_PROVENANCE_AUDIT',
    repository,
    sourceRegistryVersion: '1.0',
    uniqueActionsRunCount: 1,
    evidenceRecordCount: 1,
    jobLogCounts: { recovered: 1, unavailable: 0 },
    countsByAuditStatus: { SUCCESSFUL_JOB_CHECKOUT_MATCH: 1 },
    runs: [{
      runId: '100',
      status: 'RUN_RECOVERED',
      runConclusion: 'success',
      workflowHeadSha: sha,
      records: [{
        evidenceId: 'EVD-EXACT',
        auditStatus: 'SUCCESSFUL_JOB_CHECKOUT_MATCH',
        matchingSuccessfulJobs: [{ jobId: '501', jobName: 'test', checkoutSha: sha }],
      }],
    }],
    safeguards: {
      evidenceRecordsCreated: false, evidenceStatusesChanged: false,
      v1RegistryModified: false, v2RegistryModified: false, writesPerformed: false,
    },
  }
  const claimSubstantiation = {
    mode: 'READ_ONLY_V1_CLAIM_SUBSTANTIATION_PRECHECK',
    repository,
    sourceRegistryVersion: '1.0',
    evidenceRecordCount: 3,
    countsByProvenanceStatus: {},
    claimSubstantiation: 'NOT_ASSESSED',
    migrationDisposition: 'QUARANTINED',
    records: [
      {
        evidenceId: 'EVD-EXACT',
        provenanceStatus: 'SUCCESSFUL_CHECKOUT_PROVENANCE_MATCH',
        checkoutCandidateStatus: 'EXACT_CHECK_ID_MATCH',
        matchedJob: { jobId: '501', jobName: 'test', conclusion: 'success', checkoutSha: sha, logSha256: digest },
        checkoutCandidates: [],
      },
      {
        evidenceId: 'EVD-UNIQUE',
        provenanceStatus: 'CHECK_ID_MISSING_OR_INVALID',
        checkoutCandidateStatus: 'UNIQUE_SUCCESSFUL_CHECKOUT_CANDIDATE',
        matchedJob: null,
        checkoutCandidates: [{ jobId: '601', checkRunId: '601', jobName: 'runtime', conclusion: 'success', checkoutSha: sha, logSha256: digest }],
      },
      {
        evidenceId: 'EVD-AMBIGUOUS',
        provenanceStatus: 'CHECK_ID_IS_WORKFLOW_RUN_ID',
        checkoutCandidateStatus: 'AMBIGUOUS_SUCCESSFUL_CHECKOUT_CANDIDATES',
        matchedJob: null,
        checkoutCandidates: [
          { jobId: '701', checkRunId: '701', jobName: 'unit', conclusion: 'success', checkoutSha: sha, logSha256: digest },
          { jobId: '702', checkRunId: '702', jobName: 'runtime', conclusion: 'success', checkoutSha: sha, logSha256: digest },
        ],
      },
    ],
    safeguards: { v1RegistryModified: false, v2RegistryModified: false, evidencePromoted: false, writesPerformed: false },
  }
  return { registry, artifactAudit, jobAudit, claimSubstantiation }
}

test('joins exact job provenance and verified artifact bytes without promoting the record', () => {
  const result = buildEvidenceV1RecoveryReviewQueue(fixture())
  const record = result.records.find(item => item.evidenceId === 'EVD-EXACT')
  assert.equal(record.recoveryStatus, 'JOB_AND_ARTIFACT_RECOVERED')
  assert.equal(record.exactMatchedJob.jobId, '501')
  assert.equal(record.artifacts[0].manifest.assessment.payloadIntegrity, 'VERIFIED')
  assert.equal(record.reviewDisposition, 'QUARANTINED')
  assert.equal(record.promotionPermitted, false)
  assert.ok(record.reasonCodes.includes('IMMUTABLE_SOURCE_SNAPSHOT_NOT_REGISTERED'))
  assert.ok(record.reasonCodes.includes('STRUCTURED_ASSERTION_OUTPUT_REQUIRES_REVIEW'))
  assert.equal(result.safeguards.v2EvidenceRecordsCreated, false)
  assert.equal(result.safeguards.writesPerformed, false)
})

test('surfaces digest-verified artifact file references without interpreting assertion meaning', () => {
  const result = buildEvidenceV1RecoveryReviewQueue(fixture())
  const record = result.records.find(item => item.evidenceId === 'EVD-EXACT')
  assert.deepEqual(record.artifactPayloadFileCandidates, [{
    artifactId: '900',
    runId: '100',
    path: 'test-results.json',
    sizeBytes: 12,
    sha256: digest,
    reviewOnly: true,
    assertionMeaning: 'NOT_ASSESSED',
    assertionEvidenceCreated: false,
  }])
  assert.equal(record.reviewDisposition, 'QUARANTINED')
  assert.equal(record.promotionPermitted, false)
})

test('keeps a unique checkout candidate non-binding and requires explicit SECURITY mapping approval', () => {
  const result = buildEvidenceV1RecoveryReviewQueue(fixture())
  const record = result.records.find(item => item.evidenceId === 'EVD-UNIQUE')
  assert.equal(record.recoveryStatus, 'UNIQUE_JOB_CANDIDATE_ONLY')
  assert.equal(record.exactMatchedJob, null)
  assert.equal(record.uniqueJobCandidates.length, 1)
  assert.equal(record.candidateEvidenceKind, null)
  assert.equal(record.evidenceKindApprovalRequired, true)
  assert.ok(record.reasonCodes.includes('UNIQUE_JOB_BINDING_REQUIRES_HUMAN_REVIEW'))
  assert.ok(record.reasonCodes.includes('EVIDENCE_KIND_MAPPING_REQUIRES_APPROVAL'))
})

test('keeps multiple matching jobs ambiguous and never selects one automatically', () => {
  const result = buildEvidenceV1RecoveryReviewQueue(fixture())
  const record = result.records.find(item => item.evidenceId === 'EVD-AMBIGUOUS')
  assert.equal(record.recoveryStatus, 'AMBIGUOUS_JOB_CANDIDATE')
  assert.equal(record.ambiguousJobCandidates.length, 2)
  assert.equal(record.exactMatchedJob, null)
  assert.equal(record.promotionPermitted, false)
  assert.ok(record.reasonCodes.includes('JOB_BINDING_IS_AMBIGUOUS'))
  assert.ok(record.reasonCodes.includes('EVIDENCE_KIND_MAPPING_REQUIRES_APPROVAL'))
})

test('fails closed when any source audit reports a write or promotion', () => {
  const input = fixture()
  input.claimSubstantiation.safeguards.evidencePromoted = true
  assert.throws(() => buildEvidenceV1RecoveryReviewQueue(input), /evidencePromoted=false/)
})

test('requires exactly one claim-substantiation result for every source record', () => {
  const input = fixture()
  input.claimSubstantiation.records.pop()
  assert.throws(() => buildEvidenceV1RecoveryReviewQueue(input), /exactly one record/)
})

test('rejects cross-repository audit data', () => {
  const input = fixture()
  input.jobAudit.repository = 'someone-else/repo'
  assert.throws(() => buildEvidenceV1RecoveryReviewQueue(input), /repository does not match/)
})

test('rejects duplicate source evidence identifiers', () => {
  const input = fixture()
  input.registry.records.push({ ...input.registry.records[0] })
  assert.throws(() => buildEvidenceV1RecoveryReviewQueue(input), /duplicate evidenceId/)
})
