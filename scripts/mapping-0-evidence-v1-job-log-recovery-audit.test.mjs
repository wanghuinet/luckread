import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildEvidenceV1JobLogRecoveryAudit,
  extractRepositoryCheckoutEvidence,
} from './mapping-0-evidence-v1-job-log-recovery-audit.mjs'

const shaA = 'a'.repeat(40)
const shaB = 'b'.repeat(40)
const repository = 'wanghuinet/luckread'
const makeRegistry = (records) => ({ version: '1.0', records })
const makeRecord = (evidenceId, commitSha = shaA) => ({
  evidenceId,
  commitSha,
  sourceRef: 'https://github.com/wanghuinet/luckread/actions/runs/101',
})

function checkoutLog(sha, repo = repository) {
  return [
    '2026-10-25T02:20:49.0000000Z Syncing repository: ' + repo,
    '2026-10-25T02:20:49.1000000Z ##[group]Checking out the ref',
    '2026-10-25T02:20:49.2000000Z [command]/usr/bin/git checkout --progress --force ' + sha,
    '2026-10-25T02:20:49.3000000Z [command]/usr/bin/git log -1 --format=%H',
    '2026-10-25T02:20:49.4000000Z ' + sha,
  ].join('\n')
}

test('extracts full checkout SHA only for the requested repository', () => {
  const log = [
    checkoutLog(shaB, 'actions/checkout'),
    checkoutLog(shaA, repository),
  ].join('\n')
  const evidence = extractRepositoryCheckoutEvidence(log, repository)
  assert.equal(evidence.checkoutCount, 1)
  assert.deepEqual(evidence.checkoutShas, [shaA])
  assert.equal(evidence.finalCheckoutSha, shaA)
  assert.equal(evidence.checkouts[0].checkoutShaSource, 'GIT_LOG_HEAD')
})

test('separates matching workflow head from a mismatching successful job checkout', async () => {
  const calls = []
  const jsonRequest = async (url) => {
    calls.push(url)
    if (url.endsWith('/actions/runs/101')) {
      return { id: 101, status: 'completed', conclusion: 'success', head_sha: shaA }
    }
    if (url.endsWith('/jobs?per_page=100')) {
      return { jobs: [{ id: 501, name: 'runtime-evidence', conclusion: 'success' }] }
    }
    return null
  }
  const audit = await buildEvidenceV1JobLogRecoveryAudit(makeRegistry([
    makeRecord('EVD-MISMATCH'),
  ]), {
    repository,
    token: 'test-token',
    jsonRequest,
    logRequest: async () => checkoutLog(shaB),
  })
  const record = audit.runs[0].records[0]
  assert.equal(record.workflowHeadMatchesRegisteredCommit, true)
  assert.equal(record.auditStatus, 'JOB_CHECKOUT_SHA_MISMATCH')
  assert.equal(audit.runs[0].jobs[0].checkoutEvidence.finalCheckoutSha, shaB)
  assert.equal(audit.safeguards.workflowHeadAndJobCheckoutSeparated, true)
  assert.equal(audit.safeguards.evidenceRecordsCreated, false)
  assert.equal(calls.length, 2)
})

test('accepts only a successful job whose repository checkout matches the registered SHA', async () => {
  const jsonRequest = async (url) => url.endsWith('/actions/runs/101')
    ? { id: 101, status: 'completed', conclusion: 'success', head_sha: shaB }
    : { jobs: [
      { id: 501, name: 'failed-test', conclusion: 'failure' },
      { id: 502, name: 'passing-test', conclusion: 'success' },
    ] }
  const logRequest = async (url) => url.endsWith('/501/logs')
    ? checkoutLog(shaA)
    : checkoutLog(shaA)
  const audit = await buildEvidenceV1JobLogRecoveryAudit(makeRegistry([
    makeRecord('EVD-MATCH'),
  ]), { repository, token: 'test-token', jsonRequest, logRequest })
  const record = audit.runs[0].records[0]
  assert.equal(record.workflowHeadMatchesRegisteredCommit, false)
  assert.equal(record.auditStatus, 'SUCCESSFUL_JOB_CHECKOUT_MATCH')
  assert.deepEqual(record.matchingSuccessfulJobs.map(job => job.jobId), ['502'])
})

test('reports unavailable logs without inventing checkout provenance', async () => {
  const jsonRequest = async (url) => url.endsWith('/actions/runs/101')
    ? { id: 101, status: 'completed', conclusion: 'success', head_sha: shaA }
    : { jobs: [{ id: 501, name: 'runtime-evidence', conclusion: 'success' }] }
  const audit = await buildEvidenceV1JobLogRecoveryAudit(makeRegistry([
    makeRecord('EVD-LOG-MISSING'),
  ]), { repository, token: 'test-token', jsonRequest, logRequest: async () => null })
  assert.equal(audit.runs[0].records[0].auditStatus, 'JOB_LOGS_UNAVAILABLE')
  assert.equal(audit.runs[0].jobs[0].checkoutEvidence, null)
})

test('requires a valid registry, repository, and token', async () => {
  await assert.rejects(() => buildEvidenceV1JobLogRecoveryAudit(makeRegistry([]), {
    repository, token: '',
  }), /GITHUB_TOKEN is required/)
  await assert.rejects(() => buildEvidenceV1JobLogRecoveryAudit({ version: '2.0', records: [] }, {
    repository, token: 'test-token',
  }), /v1 evidence registry/)
})

test('uses the final repository checkout when a job checks out the repository more than once', async () => {
  const jsonRequest = async (url) => url.endsWith('/actions/runs/101')
    ? { id: 101, status: 'completed', conclusion: 'success', head_sha: shaA }
    : { jobs: [{ id: 503, name: 'runtime-evidence', conclusion: 'success' }] }
  const logRequest = async () => [
    checkoutLog(shaA),
    checkoutLog(shaB),
  ].join('\n')
  const audit = await buildEvidenceV1JobLogRecoveryAudit(makeRegistry([
    makeRecord('EVD-FINAL-CHECKOUT'),
  ]), { repository, token: 'test-token', jsonRequest, logRequest })
  assert.equal(audit.runs[0].jobs[0].checkoutEvidence.checkoutCount, 2)
  assert.equal(audit.runs[0].jobs[0].checkoutEvidence.finalCheckoutSha, shaB)
  assert.equal(audit.runs[0].records[0].auditStatus, 'JOB_CHECKOUT_SHA_MISMATCH')
})

test('retains the GitHub check-run id separately from the workflow job id', async () => {
  const jsonRequest = async (url) => url.endsWith('/actions/runs/101')
    ? { id: 101, status: 'completed', conclusion: 'success', head_sha: shaA }
    : { jobs: [{ id: 501, name: 'runtime-evidence', conclusion: 'success', check_run_url: 'https://api.github.com/repos/wanghuinet/luckread/check-runs/901' }] }
  const audit = await buildEvidenceV1JobLogRecoveryAudit(makeRegistry([
    makeRecord('EVD-CHECK-RUN-ID'),
  ]), { repository, token: 'test-token', jsonRequest, logRequest: async () => checkoutLog(shaA) })
  assert.equal(audit.runs[0].jobs[0].jobId, '501')
  assert.equal(audit.runs[0].jobs[0].checkRunId, '901')
})
