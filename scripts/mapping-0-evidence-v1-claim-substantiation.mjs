import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { parseExternalReference } from './mapping-0-evidence-v1-external-provenance-audit.mjs'

const DEFAULT_REGISTRY = 'contracts/evidence/mapping-0-evidence-registry.v1.json'
const DEFAULT_JOB_AUDIT = 'artifacts/current-head/1.1/evidence-job-log-recovery-audit.json'

function normalizeSha(value) {
  return typeof value === 'string' && /^[a-f0-9]{40}$/i.test(value) ? value.toLowerCase() : null
}

function extractDeclaredExecutionSha(note) {
  if (typeof note !== 'string') return null
  const match = note.match(/Exact execution source SHA is preserved as ([a-f0-9]{40})(?:[^a-f0-9]|$)/i)
  return normalizeSha(match?.[1])
}

/**
 * Correlates each legacy record with its explicitly registered checkId and the
 * exact workflow run/job that owns it. A successful checkout match proves
 * provenance only; assertion meaning remains NOT_ASSESSED.
 */
export function buildEvidenceV1ClaimSubstantiationReport(registry, jobAudit, { repository } = {}) {
  if (!registry || registry.version !== '1.0' || !Array.isArray(registry.records)) {
    throw new TypeError('a v1 evidence registry with a records array is required')
  }
  if (!jobAudit || jobAudit.mode !== 'READ_ONLY_V1_JOB_LOG_CHECKOUT_PROVENANCE_AUDIT' || !Array.isArray(jobAudit.runs)) {
    throw new TypeError('a v1 job-log checkout provenance audit is required')
  }
  if (typeof repository !== 'string' || repository.split('/').length !== 2 || repository.split('/').some(part => !part)) {
    throw new TypeError('repository must be owner/name')
  }

  const runsById = new Map(jobAudit.runs.map(run => [String(run.runId), run]))
  const records = registry.records.map(record => {
    const parsed = parseExternalReference(record.sourceRef, repository)
    const runId = parsed.kind === 'ACTIONS_RUN' ? String(parsed.runId) : null
    const run = runId ? runsById.get(runId) : null
    const checkId = typeof record.checkId === 'string' && /^\d+$/.test(record.checkId) ? record.checkId : null
    const checkIdIsRunId = Boolean(runId && checkId && checkId === runId)
    const job = run && checkId && !checkIdIsRunId
      ? (run.jobs ?? []).find(item => String(item.jobId) === checkId || (item.checkRunId && String(item.checkRunId) === checkId))
      : null
    const matchedBy = job && checkId
      ? (String(job.jobId) === checkId ? 'JOB_ID' : 'CHECK_RUN_ID')
      : null
    const registeredSha = normalizeSha(record.commitSha)
    const declaredExecutionSha = extractDeclaredExecutionSha(record.note)
    const expectedCheckoutSha = declaredExecutionSha ?? registeredSha
    const checkoutSha = normalizeSha(job?.checkoutEvidence?.finalCheckoutSha)
    const checkoutCandidates = !job && run && expectedCheckoutSha
      ? (run.jobs ?? []).filter(item =>
          item.conclusion === 'success'
          && item.logStatus === 'LOG_RECOVERED'
          && normalizeSha(item.checkoutEvidence?.finalCheckoutSha) === expectedCheckoutSha)
      : []
    const checkoutCandidateStatus = job
      ? 'EXACT_CHECK_ID_MATCH'
      : checkoutCandidates.length === 1
        ? 'UNIQUE_SUCCESSFUL_CHECKOUT_CANDIDATE'
        : checkoutCandidates.length > 1
          ? 'AMBIGUOUS_SUCCESSFUL_CHECKOUT_CANDIDATES'
          : 'NO_SUCCESSFUL_CHECKOUT_CANDIDATE'

    let provenanceStatus = 'NOT_ASSESSED'
    if (!runId) provenanceStatus = 'SOURCE_REF_NOT_ACTIONS_RUN'
    else if (!run) provenanceStatus = 'RUN_NOT_RECOVERED'
    else if (!checkId) provenanceStatus = 'CHECK_ID_MISSING_OR_INVALID'
    else if (checkIdIsRunId) provenanceStatus = 'CHECK_ID_IS_WORKFLOW_RUN_ID'
    else if (!job) provenanceStatus = 'CHECK_ID_JOB_OR_CHECK_RUN_NOT_FOUND_IN_RUN'
    else if (job.logStatus !== 'LOG_RECOVERED') provenanceStatus = 'JOB_LOG_UNAVAILABLE'
    else if (job.conclusion !== 'success') provenanceStatus = 'JOB_NOT_SUCCESSFUL'
    else if (!checkoutSha) provenanceStatus = 'CHECKOUT_SHA_NOT_OBSERVED'
    else if (!expectedCheckoutSha || checkoutSha !== expectedCheckoutSha) provenanceStatus = 'CHECKOUT_SHA_MISMATCH'
    else provenanceStatus = 'SUCCESSFUL_CHECKOUT_PROVENANCE_MATCH'

    return {
      evidenceId: record.evidenceId,
      claimId: record.claimId ?? null,
      sourceRunId: runId,
      registeredCheckId: checkId,
      registeredCheckIdKind: !checkId ? 'MISSING_OR_INVALID' : checkIdIsRunId ? 'WORKFLOW_RUN_ID' : job ? matchedBy : 'UNMATCHED_JOB_OR_CHECK_RUN_ID',
      registeredCommitSha: registeredSha,
      declaredExecutionSha,
      expectedCheckoutSha,
      checkoutShaBasis: declaredExecutionSha ? 'EXPLICIT_EVIDENCE_NOTE_EXECUTION_SHA' : 'REGISTERED_COMMIT_SHA_FALLBACK',
      checkoutCandidateStatus,
      checkoutCandidates: checkoutCandidates.map(candidate => ({
        jobId: String(candidate.jobId),
        checkRunId: candidate.checkRunId ?? null,
        jobName: candidate.jobName ?? null,
        conclusion: candidate.conclusion ?? null,
        checkoutSha: normalizeSha(candidate.checkoutEvidence?.finalCheckoutSha),
        logSha256: candidate.logSha256 ?? null,
      })),
      matchedJob: job ? {
        jobId: String(job.jobId),
        checkRunId: job.checkRunId ?? null,
        matchedBy,
        jobName: job.jobName ?? null,
        conclusion: job.conclusion ?? null,
        logSha256: job.logSha256 ?? null,
        checkoutSha,
      } : null,
      provenanceStatus,
      claimSubstantiation: 'NOT_ASSESSED',
      migrationDisposition: 'QUARANTINED',
      reason: provenanceStatus === 'SUCCESSFUL_CHECKOUT_PROVENANCE_MATCH'
        ? 'Job identity, successful conclusion and tested checkout SHA match. This does not prove that the job executed every assertion in the evidence note or that its outputs substantiate the claim.'
        : 'Required run/job/log/checkout provenance is missing, unsuccessful or inconsistent.',
    }
  })

  const counts = Object.fromEntries([...new Set(records.map(record => record.provenanceStatus))].sort().map(status => [
    status, records.filter(record => record.provenanceStatus === status).length,
  ]))
  return {
    mode: 'READ_ONLY_V1_CLAIM_SUBSTANTIATION_PRECHECK',
    repository,
    sourceRegistryVersion: registry.version,
    evidenceRecordCount: records.length,
    countsByProvenanceStatus: counts,
    claimSubstantiation: 'NOT_ASSESSED',
    migrationDisposition: 'QUARANTINED',
    records,
    safeguards: {
      exactCheckIdBoundToSourceRun: true,
      workflowRunIdRejectedAsJobIdentity: true,
      checkRunIdsMatchedOnlyWithinSourceRun: true,
      checkoutShaCandidateDiscoveryDoesNotBindOrPromote: true,
      successfulJobRequired: true,
      exactCheckoutShaRequired: true,
      explicitExecutionShaInEvidenceNoteTakesPrecedenceOverWorkflowCommitSha: true,
      assertionMeaningInferred: false,
      v1RegistryModified: false,
      v2RegistryModified: false,
      evidencePromoted: false,
      writesPerformed: false,
    },
  }
}

async function main() {
  const [registryPath = DEFAULT_REGISTRY, jobAuditPath = DEFAULT_JOB_AUDIT] = process.argv.slice(2)
  const repository = process.env.GITHUB_REPOSITORY || 'wanghuinet/luckread'
  const [registry, jobAudit] = await Promise.all([
    readFile(registryPath, 'utf8').then(JSON.parse),
    readFile(jobAuditPath, 'utf8').then(JSON.parse),
  ])
  process.stdout.write(JSON.stringify(buildEvidenceV1ClaimSubstantiationReport(registry, jobAudit, { repository }), null, 2) + '\n')
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch(error => {
    process.stderr.write(`${error.stack || error}\n`)
    process.exitCode = 1
  })
}
