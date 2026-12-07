import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const DEFAULTS = [
  'contracts/evidence/mapping-0-evidence-registry.v1.json',
  'artifacts/current-head/1.1/evidence-artifact-payload-audit.json',
  'artifacts/current-head/1.1/evidence-job-log-recovery-audit.json',
  'artifacts/current-head/1.1/evidence-claim-substantiation-precheck.json',
]

const explicitEvidenceKinds = Object.freeze({
  INTEGRATION_TEST: 'INTEGRATION_TEST',
  UNIT_TEST: 'UNIT_TEST',
  DEPLOYMENT: 'DEPLOYMENT',
})

function requireObject(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(label + ' must be an object')
  }
  return value
}

function requireArray(value, label) {
  if (!Array.isArray(value)) throw new TypeError(label + ' must be an array')
  return value
}

function assertAuditIdentity(report, label, mode, repository) {
  requireObject(report, label)
  if (report.mode !== mode) throw new Error(label + ' has an unexpected audit mode')
  if (report.repository !== repository) throw new Error(label + ' repository does not match the requested repository')
  if (report.sourceRegistryVersion !== '1.0') throw new Error(label + ' must refer to the v1 registry')
}

function assertSafeguards(report, label, fields) {
  const safeguards = requireObject(report.safeguards, label + '.safeguards')
  for (const field of fields) {
    if (safeguards[field] !== false) {
      throw new Error(label + ' must prove ' + field + '=false')
    }
  }
}

function uniqueRecordMap(records, label) {
  const result = new Map()
  for (const [index, recordValue] of records.entries()) {
    const record = requireObject(recordValue, label + '[' + index + ']')
    if (typeof record.evidenceId !== 'string' || record.evidenceId.trim() === '') {
      throw new Error(label + '[' + index + '] has no evidenceId')
    }
    if (result.has(record.evidenceId)) throw new Error(label + ' contains duplicate evidenceId ' + record.evidenceId)
    result.set(record.evidenceId, record)
  }
  return result
}

function buildArtifactIndex(artifactAudit) {
  const index = new Map()
  for (const [artifactIndex, artifactValue] of requireArray(artifactAudit.artifacts, 'artifactAudit.artifacts').entries()) {
    const artifact = requireObject(artifactValue, 'artifactAudit.artifacts[' + artifactIndex + ']')
    for (const [recordIndex, evidenceValue] of requireArray(artifact.evidenceRecords, 'artifact evidenceRecords').entries()) {
      const evidence = requireObject(evidenceValue, 'artifact evidenceRecords[' + recordIndex + ']')
      if (typeof evidence.evidenceId !== 'string' || evidence.evidenceId.trim() === '') {
        throw new Error('artifact evidence reference has no evidenceId')
      }
      const entries = index.get(evidence.evidenceId) ?? []
      entries.push({
        artifactId: String(artifact.artifactId),
        runId: String(artifact.runId),
        status: artifact.status,
        referenceSource: evidence.referenceSource ?? null,
        noteSha256Conflict: evidence.noteSha256Conflict === true,
        manifest: artifact.manifest ? {
          artifact: artifact.manifest.artifact ?? null,
          payload: artifact.manifest.payload ?? null,
          assessment: artifact.manifest.assessment ? {
            payloadIntegrity: artifact.manifest.assessment.payloadIntegrity ?? null,
            claimSubstantiation: artifact.manifest.assessment.claimSubstantiation ?? null,
            sourceCommitApplicability: artifact.manifest.assessment.sourceCommitApplicability ?? null,
            migrationDisposition: artifact.manifest.assessment.migrationDisposition ?? null,
          } : null,
        } : null,
      })
      index.set(evidence.evidenceId, entries)
    }
  }
  return index
}

function buildJobAuditIndex(jobAudit) {
  const index = new Map()
  for (const runValue of requireArray(jobAudit.runs, 'jobAudit.runs')) {
    const run = requireObject(runValue, 'jobAudit run')
    for (const recordValue of requireArray(run.records, 'jobAudit run.records')) {
      const record = requireObject(recordValue, 'jobAudit run record')
      if (typeof record.evidenceId !== 'string' || record.evidenceId.trim() === '') continue
      const entries = index.get(record.evidenceId) ?? []
      entries.push({
        runId: String(run.runId),
        runStatus: run.status ?? null,
        runConclusion: run.runConclusion ?? null,
        workflowHeadSha: run.workflowHeadSha ?? null,
        auditStatus: record.auditStatus ?? null,
        artifactId: record.artifactId == null ? null : String(record.artifactId),
        workflowHeadMatchesRegisteredCommit: record.workflowHeadMatchesRegisteredCommit === true,
        matchingSuccessfulJobs: (record.matchingSuccessfulJobs ?? []).map(job => ({
          jobId: String(job.jobId),
          jobName: job.jobName ?? null,
          checkoutSha: job.checkoutSha ?? null,
        })),
      })
      index.set(record.evidenceId, entries)
    }
  }
  return index
}

function buildArtifactPayloadFileCandidates(artifacts) {
  return artifacts.flatMap(artifact => {
    if (artifact.status !== 'ARCHIVE_DIGEST_MATCH' || !artifact.manifest?.payload) return []
    const files = Array.isArray(artifact.manifest.payload.files) ? artifact.manifest.payload.files : []
    return files.map(file => ({
      artifactId: artifact.artifactId,
      runId: artifact.runId,
      path: file.path ?? null,
      sizeBytes: Number.isSafeInteger(file.sizeBytes) ? file.sizeBytes : null,
      sha256: file.sha256 ?? null,
      reviewOnly: true,
      assertionMeaning: 'NOT_ASSESSED',
      assertionEvidenceCreated: false,
    }))
  })
}

function classifyRecovery(record, claim, artifacts, jobAudits) {
  const exactJob = claim.checkoutCandidateStatus === 'EXACT_CHECK_ID_MATCH' && claim.matchedJob
  const uniqueCandidate = claim.checkoutCandidateStatus === 'UNIQUE_SUCCESSFUL_CHECKOUT_CANDIDATE'
  const ambiguousCandidate = claim.checkoutCandidateStatus === 'AMBIGUOUS_SUCCESSFUL_CHECKOUT_CANDIDATES'
  const digestMatchedArtifacts = artifacts.filter(item => item.status === 'ARCHIVE_DIGEST_MATCH')
  const missingArtifacts = artifacts.filter(item => item.status === 'ARTIFACT_NOT_FOUND')
  const hasVerifiedArtifactPayload = digestMatchedArtifacts.length > 0
  const hasJobLog = jobAudits.some(item => item.auditStatus === 'SUCCESSFUL_JOB_CHECKOUT_MATCH')
  let recoveryStatus = 'UNRESOLVED'
  if (exactJob && hasVerifiedArtifactPayload) recoveryStatus = 'JOB_AND_ARTIFACT_RECOVERED'
  else if (exactJob && hasJobLog) recoveryStatus = 'JOB_PROVENANCE_ONLY'
  else if (uniqueCandidate && hasVerifiedArtifactPayload) recoveryStatus = 'ARTIFACT_AND_UNIQUE_JOB_CANDIDATE'
  else if (uniqueCandidate) recoveryStatus = 'UNIQUE_JOB_CANDIDATE_ONLY'
  else if (ambiguousCandidate) recoveryStatus = 'AMBIGUOUS_JOB_CANDIDATE'
  else if (hasVerifiedArtifactPayload) recoveryStatus = 'ARTIFACT_PAYLOAD_ONLY'
  else if (missingArtifacts.length > 0) recoveryStatus = 'ARTIFACT_PAYLOAD_MISSING'
  else if (claim.provenanceStatus === 'SOURCE_REF_NOT_ACTIONS_RUN') recoveryStatus = 'NON_ACTIONS_SOURCE_REQUIRES_REVIEW'
  return {
    recoveryStatus,
    exactJob: exactJob ? {
      jobId: String(claim.matchedJob.jobId),
      jobName: claim.matchedJob.jobName ?? null,
      conclusion: claim.matchedJob.conclusion ?? null,
      checkoutSha: claim.matchedJob.checkoutSha ?? null,
      logSha256: claim.matchedJob.logSha256 ?? null,
    } : null,
    uniqueJobCandidates: uniqueCandidate ? (claim.checkoutCandidates ?? []) : [],
    ambiguousJobCandidates: ambiguousCandidate ? (claim.checkoutCandidates ?? []) : [],
  }
}

function buildReasonCodes(record, claim, artifacts, recovery) {
  const reasons = new Set()
  if (['SECURITY', 'DOCUMENT'].includes(record.type)) reasons.add('EVIDENCE_KIND_MAPPING_REQUIRES_APPROVAL')
  if (!record.provenance?.sourceSnapshot) reasons.add('IMMUTABLE_SOURCE_SNAPSHOT_NOT_REGISTERED')
  if (!record.provenance?.execution?.environmentClass) reasons.add('ENVIRONMENT_CLASS_REQUIRES_REVIEW')
  if (!Array.isArray(record.assertionEvidence) || record.assertionEvidence.length === 0) {
    reasons.add('STRUCTURED_ASSERTION_OUTPUT_REQUIRES_REVIEW')
  }
  if (recovery.recoveryStatus === 'UNIQUE_JOB_CANDIDATE_ONLY' ||
      recovery.recoveryStatus === 'ARTIFACT_AND_UNIQUE_JOB_CANDIDATE') {
    reasons.add('UNIQUE_JOB_BINDING_REQUIRES_HUMAN_REVIEW')
  }
  if (recovery.recoveryStatus === 'AMBIGUOUS_JOB_CANDIDATE') reasons.add('JOB_BINDING_IS_AMBIGUOUS')
  if (recovery.recoveryStatus === 'ARTIFACT_PAYLOAD_MISSING') reasons.add('ARTIFACT_PAYLOAD_UNAVAILABLE')
  if (recovery.recoveryStatus === 'NON_ACTIONS_SOURCE_REQUIRES_REVIEW') reasons.add('SOURCE_IS_NOT_A_GITHUB_ACTIONS_RUN')
  if (recovery.recoveryStatus === 'UNRESOLVED') reasons.add('JOB_AND_ARTIFACT_PROVENANCE_UNRESOLVED')
  if (artifacts.some(item => item.noteSha256Conflict)) reasons.add('EVIDENCE_NOTE_ARTIFACT_DIGEST_CONFLICT')
  if (claim.provenanceStatus !== 'SUCCESSFUL_CHECKOUT_PROVENANCE_MATCH' &&
      claim.checkoutCandidateStatus === 'NO_SUCCESSFUL_CHECKOUT_CANDIDATE') {
    reasons.add('SUCCESSFUL_JOB_CHECKOUT_NOT_RECOVERED')
  }
  if (record.validUntil && Date.parse(record.validUntil) <= Date.parse(record.timestamp)) {
    reasons.add('LEGACY_VALIDITY_WINDOW_INVALID')
  }
  return [...reasons].sort()
}

function buildHumanReviewActions(record, claim, artifacts, recovery, reasonCodes) {
  const actions = []
  if (reasonCodes.includes('EVIDENCE_KIND_MAPPING_REQUIRES_APPROVAL')) {
    actions.push('Approve an explicit v2 evidenceKind mapping for this SECURITY or DOCUMENT record, or retain it in quarantine.')
  }
  if (reasonCodes.includes('UNIQUE_JOB_BINDING_REQUIRES_HUMAN_REVIEW')) {
    actions.push('Inspect the unique successful checkout candidate and explicitly approve or reject its binding to this evidence record.')
  }
  if (reasonCodes.includes('JOB_BINDING_IS_AMBIGUOUS')) {
    actions.push('Review every successful checkout candidate and identify the exact job that executed the claimed assertions; do not choose by name alone.')
  }
  if (reasonCodes.includes('SUCCESSFUL_JOB_CHECKOUT_NOT_RECOVERED')) {
    actions.push('Recover the original successful job checkout or retain the record in quarantine.')
  }
  if (reasonCodes.includes('STRUCTURED_ASSERTION_OUTPUT_REQUIRES_REVIEW')) {
    actions.push('Map each claimed assertion to contemporaneous output and record its exact output reference and SHA-256 digest; do not reconstruct results.')
  }
  if (reasonCodes.includes('IMMUTABLE_SOURCE_SNAPSHOT_NOT_REGISTERED')) {
    actions.push('Bind the exact evidence payload to an immutable source snapshot reference and SHA-256 digest.')
  }
  if (reasonCodes.includes('ENVIRONMENT_CLASS_REQUIRES_REVIEW')) {
    actions.push('Confirm the precise execution environment from contemporaneous workflow and artifact evidence.')
  }
  if (reasonCodes.includes('ARTIFACT_PAYLOAD_UNAVAILABLE')) {
    actions.push('Recover the original artifact from an authoritative durable source or retain the record in quarantine.')
  }
  if (reasonCodes.includes('EVIDENCE_NOTE_ARTIFACT_DIGEST_CONFLICT')) {
    actions.push('Resolve the note-versus-GitHub artifact digest conflict from authoritative metadata before review.')
  }
  if (reasonCodes.includes('SOURCE_IS_NOT_A_GITHUB_ACTIONS_RUN')) {
    actions.push('Identify the authoritative non-Actions source and capture its exact payload bytes and integrity metadata.')
  }
  if (reasonCodes.includes('LEGACY_VALIDITY_WINDOW_INVALID')) {
    actions.push('Resolve the invalid historical validity window through an explicit review action; do not rewrite the historical timestamp.')
  }
  if (actions.length === 0) actions.push('Review the original evidence payload and approve a complete v2 provenance envelope before migration.')
  return actions
}

/**
 * Read-only, non-binding join of v1 artifact, job-log and claim-substantiation audits.
 * It produces a human review queue only; it never creates or promotes v2 evidence.
 */
export function buildEvidenceV1RecoveryReviewQueue({
  registry,
  artifactAudit,
  jobAudit,
  claimSubstantiation,
  repository = 'wanghuinet/luckread',
}) {
  requireObject(registry, 'v1 registry')
  if (registry.version !== '1.0') throw new Error('v1 evidence registry version must be 1.0')
  const sourceRecords = requireArray(registry.records, 'v1 registry.records')
  const sourceMap = uniqueRecordMap(sourceRecords, 'v1 registry.records')

  assertAuditIdentity(artifactAudit, 'artifactAudit', 'READ_ONLY_V1_ARTIFACT_PAYLOAD_RECOVERY_AUDIT', repository)
  assertAuditIdentity(jobAudit, 'jobAudit', 'READ_ONLY_V1_JOB_LOG_CHECKOUT_PROVENANCE_AUDIT', repository)
  assertAuditIdentity(claimSubstantiation, 'claimSubstantiation', 'READ_ONLY_V1_CLAIM_SUBSTANTIATION_PRECHECK', repository)
  assertSafeguards(artifactAudit, 'artifactAudit', ['v2EvidenceRecordsCreated', 'v1RegistryModified', 'writesPerformed'])
  assertSafeguards(jobAudit, 'jobAudit', ['evidenceRecordsCreated', 'evidenceStatusesChanged', 'v1RegistryModified', 'v2RegistryModified', 'writesPerformed'])
  assertSafeguards(claimSubstantiation, 'claimSubstantiation', ['v1RegistryModified', 'v2RegistryModified', 'evidencePromoted', 'writesPerformed'])

  const claimMap = uniqueRecordMap(requireArray(claimSubstantiation.records, 'claimSubstantiation.records'), 'claimSubstantiation.records')
  if (claimMap.size !== sourceMap.size || [...sourceMap.keys()].some(id => !claimMap.has(id))) {
    throw new Error('claimSubstantiation must contain exactly one record for every v1 evidenceId')
  }
  const artifactIndex = buildArtifactIndex(artifactAudit)
  const jobAuditIndex = buildJobAuditIndex(jobAudit)

  const records = sourceRecords.map(record => {
    const claim = claimMap.get(record.evidenceId)
    const artifacts = artifactIndex.get(record.evidenceId) ?? []
    const jobAudits = jobAuditIndex.get(record.evidenceId) ?? []
    const recovery = classifyRecovery(record, claim, artifacts, jobAudits)
    const reasonCodes = buildReasonCodes(record, claim, artifacts, recovery)
    const candidateEvidenceKind = explicitEvidenceKinds[record.type] ?? null
    return {
      evidenceId: record.evidenceId,
      claimId: record.claimId ?? null,
      subjectType: record.subjectType ?? null,
      subjectId: record.subjectId ?? null,
      legacyType: record.type ?? null,
      candidateEvidenceKind,
      evidenceKindApprovalRequired: candidateEvidenceKind === null,
      provenanceStatus: claim.provenanceStatus ?? 'NOT_ASSESSED',
      checkoutCandidateStatus: claim.checkoutCandidateStatus ?? 'NOT_ASSESSED',
      recoveryStatus: recovery.recoveryStatus,
      exactMatchedJob: recovery.exactJob,
      uniqueJobCandidates: recovery.uniqueJobCandidates,
      ambiguousJobCandidates: recovery.ambiguousJobCandidates,
      jobAudit: jobAudits,
      artifacts,
      artifactPayloadFileCandidates: buildArtifactPayloadFileCandidates(artifacts),
      reasonCodes,
      humanReviewActions: buildHumanReviewActions(record, claim, artifacts, recovery, reasonCodes),
      reviewDisposition: 'QUARANTINED',
      promotionPermitted: false,
    }
  })

  const countBy = selector => Object.fromEntries(
    [...new Set(records.map(selector))].sort().map(value => [value, records.filter(record => selector(record) === value).length]),
  )
  return {
    mode: 'READ_ONLY_V1_RECOVERY_REVIEW_QUEUE',
    repository,
    sourceRegistryVersion: '1.0',
    sourceRecordCount: sourceRecords.length,
    countsByRecoveryStatus: countBy(record => record.recoveryStatus),
    countsByLegacyType: countBy(record => record.legacyType),
    countsByReviewDisposition: countBy(record => record.reviewDisposition),
    countsByReasonCode: Object.fromEntries([...new Set(records.flatMap(record => record.reasonCodes))].sort().map(code => [
      code, records.filter(record => record.reasonCodes.includes(code)).length,
    ])),
    jobAuditSummary: {
      uniqueActionsRunCount: jobAudit.uniqueActionsRunCount,
      evidenceRecordCount: jobAudit.evidenceRecordCount,
      jobLogCounts: jobAudit.jobLogCounts,
      countsByAuditStatus: jobAudit.countsByAuditStatus,
    },
    artifactAuditSummary: {
      referencedArtifactCount: artifactAudit.referencedArtifactCount,
      runOnlyReferenceCount: artifactAudit.runOnlyReferenceCount,
      noteArtifactReferenceCount: artifactAudit.noteArtifactReferenceCount,
      noteDigestMismatchCount: artifactAudit.noteDigestMismatchCount,
      statusCounts: artifactAudit.statusCounts,
    },
    claimSubstantiationSummary: {
      evidenceRecordCount: claimSubstantiation.evidenceRecordCount,
      countsByProvenanceStatus: claimSubstantiation.countsByProvenanceStatus,
      claimSubstantiation: claimSubstantiation.claimSubstantiation,
      migrationDisposition: claimSubstantiation.migrationDisposition,
    },
    records,
    safeguards: {
      v1RegistryModified: false,
      v2RegistryModified: false,
      v2EvidenceRecordsCreated: false,
      evidenceStatusesChanged: false,
      evidencePromoted: false,
      writesPerformed: false,
      automaticJobBinding: false,
      automaticEvidenceKindMapping: false,
      assertionMeaningInferred: false,
      promotionPermitted: false,
      note: 'This queue is a non-binding review aid. All records remain QUARANTINED until an explicit human review action approves a complete v2 provenance envelope.',
    },
  }
}

async function main() {
  const args = process.argv.slice(2)
  const paths = DEFAULTS.map((fallback, index) => args[index] ?? fallback)
  const repository = process.env.GITHUB_REPOSITORY || 'wanghuinet/luckread'
  const [registry, artifactAudit, jobAudit, claimSubstantiation] = await Promise.all(
    paths.map(path => readFile(path, 'utf8').then(JSON.parse)),
  )
  const queue = buildEvidenceV1RecoveryReviewQueue({
    registry, artifactAudit, jobAudit, claimSubstantiation, repository,
  })
  process.stdout.write(JSON.stringify(queue, null, 2) + '\n')
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch(error => {
    process.stderr.write((error.stack || error) + '\n')
    process.exitCode = 1
  })
}
