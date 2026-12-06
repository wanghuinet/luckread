import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const sourceRegistryPath = 'contracts/evidence/mapping-0-evidence-registry.v1.json'
const v2ExecutableKinds = new Set([
  'UNIT_TEST', 'INTEGRATION_TEST', 'SMOKE_TEST',
  'CI_RUN', 'DEPLOYMENT', 'OBSERVABILITY',
])

const explicitTypeMappings = Object.freeze({
  INTEGRATION_TEST: 'INTEGRATION_TEST',
  UNIT_TEST: 'UNIT_TEST',
  DEPLOYMENT: 'DEPLOYMENT',
})

function stableJson(value) {
  if (Array.isArray(value)) return '[' + value.map(stableJson).join(',') + ']'
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map((key) =>
      JSON.stringify(key) + ':' + stableJson(value[key])
    ).join(',') + '}'
  }
  return JSON.stringify(value)
}

function sha256(value) {
  return createHash('sha256').update(stableJson(value)).digest('hex')
}

function hasValidAssertions(value) {
  return Array.isArray(value) && value.length > 0 &&
    value.every((assertion) => typeof assertion === 'string' && assertion.length > 0)
}

const reviewActionByReason = Object.freeze({
  LEGACY_TYPE_HAS_NO_DETERMINISTIC_V2_MAPPING:
    'Human contract review: define and approve an explicit v2 evidenceKind mapping, or retain this record in quarantine.',
  V2_TEST_ASSERTIONS_MISSING:
    'Recover the original test assertions and immutable test output tied to this commit; do not reconstruct or invent assertions.',
  V2_RUNTIME_ENVIRONMENT_MISSING:
    'Recover the original deployment/runtime environment from contemporaneous artifacts; do not infer it.',
  V2_RUNTIME_ASSERTIONS_MISSING:
    'Recover the original runtime assertions and execution output tied to this commit; do not recreate historical results.',
  V2_SUBJECT_TYPE_UNSUPPORTED:
    'Review the original subject and approve a supported v2 subjectType mapping without changing the historical subject.',
  V2_SUBJECT_CONTEXT_INVALID:
    'Recover valid subject context from authoritative contemporaneous records; remove no historical source data.',
  V2_COMMIT_SHA_INVALID:
    'Locate and verify the exact 40-character source commit SHA from immutable repository history.',
  V2_TIMESTAMP_INVALID:
    'Recover a valid RFC 3339 timestamp from the original evidence source; do not substitute the review date.',
  V2_VALID_UNTIL_EXPIRED:
    'Mark the historical evidence STALE or EXPIRED; an elapsed validity window cannot satisfy current admission.',
  V2_VALID_UNTIL_INVALID:
    'Recover the original validUntil value or document that the optional field must be omitted in a separately reviewed v2 record.',
  V2_ASSERTIONS_INVALID:
    'Recover a non-empty list of original assertions from authoritative execution artifacts.',
  V2_PROVENANCE_SOURCE_SNAPSHOT_MISSING:
    'Capture an immutable source snapshot reference and SHA-256 digest; a path or run URL alone is not a payload snapshot.',
  V2_PROVENANCE_SNAPSHOT_INVALID:
    'Recover the exact payload reference and valid Git/SHA-256 identifiers from authoritative history.',
  V2_TESTED_SOURCE_COMMIT_SHA_MISSING:
    'Recover the implementation commit actually tested from the job checkout log; do not substitute workflow/event head SHA.',
  V2_TESTED_SOURCE_COMMIT_SHA_MISMATCH:
    'Reconcile the legacy commitSha with the exact implementation commit tested; keep workflow head, job checkout and component SHAs separate.',
  V2_ENVIRONMENT_CLASS_MISSING:
    'Classify the original execution environment precisely (local, remote D1, deployed Worker or live API) from contemporaneous evidence.',
  V2_ASSERTION_OUTPUT_EVIDENCE_INVALID:
    'Repair assertion IDs, outcomes, output references and SHA-256 digests using the original contemporaneous output.',
  V2_ASSERTION_OUTPUT_EVIDENCE_MISSING:
    'Attach each assertion to contemporaneous output with a SHA-256 digest; do not reconstruct missing results.',
  V2_TEST_HARNESS_PROVENANCE_INCOMPLETE:
    'Record the separately sourced test harness path, source commit and Git blob SHA; do not merge it with the implementation SHA.',
  V2_COMPONENT_PROVENANCE_INCOMPLETE:
    'Record every material Worker/database/Queue component with its own environment, source SHA, deployment run and deployed version.',
  V2_WORKFLOW_PROVENANCE_INCOMPLETE:
    'Recover workflow run head, job ID, job checkout SHA and job conclusion as separate provenance facts.',
  V2_ARTIFACT_PROVENANCE_INCOMPLETE:
    'Recover artifact ID, run association, ZIP digest, creation/expiry times and retention policy from GitHub metadata or a durable archive.',
  V2_FRESHNESS_MODE_UNSUPPORTED:
    'Obtain an explicitly approved v2 freshnessMode; do not infer freshness or inheritance.',
  V2_RESULT_UNSUPPORTED:
    'Map the original result only through an explicitly approved v2 enum mapping; preserve the v1 value.',
  V2_STATUS_UNSUPPORTED:
    'Map lifecycle state only through an explicitly approved v2 enum mapping; preserve the v1 status.',
})

function buildHumanReviewActions(reasonCodes) {
  return reasonCodes.map((code) => ({
    reasonCode: code,
    action: reviewActionByReason[code] ??
      'Review the v2 schema constraint and recover authoritative source evidence; do not infer or mutate historical data.',
  }))
}

function isValidRfc3339DateTime(value) {
  if (typeof value !== 'string') return false
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|([+-])(\d{2}):(\d{2}))$/.exec(value)
  if (!match) return false
  const [, yearText, monthText, dayText, hourText, minuteText, secondText, zone, , offsetHourText, offsetMinuteText] = match
  const year = Number(yearText), month = Number(monthText), day = Number(dayText)
  const hour = Number(hourText), minute = Number(minuteText), second = Number(secondText)
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth[month - 1]) return false
  if (hour > 23 || minute > 59 || second > 59) return false
  if (zone !== 'Z' && (Number(offsetHourText) > 23 || Number(offsetMinuteText) > 59)) return false
  return true
}

/** Read-only migration assessment; it never creates v2 evidence records. */
export function buildEvidenceV1MigrationPlan(registry, options = {}) {
  if (!registry || typeof registry !== 'object' || Array.isArray(registry)) {
    throw new TypeError('v1 evidence registry must be an object')
  }
  if (registry.version !== '1.0') throw new Error('v1 evidence registry version must be 1.0')
  if (!Array.isArray(registry.records)) throw new Error('v1 evidence registry records must be an array')

  const nowValue = options?.now instanceof Date ? options.now.getTime() : Date.parse(options?.now ?? new Date().toISOString())
  const nowMs = Number.isFinite(nowValue) ? nowValue : Date.now()
  const seenIds = new Set()
  const records = registry.records.map((sourceRecord, index) => {
    if (!sourceRecord || typeof sourceRecord !== 'object' || Array.isArray(sourceRecord)) {
      throw new Error(`records[${index}] must be an object`)
    }
    const evidenceId = sourceRecord.evidenceId
    if (typeof evidenceId !== 'string' || evidenceId.length === 0) {
      throw new Error(`records[${index}] has no evidenceId`)
    }
    if (seenIds.has(evidenceId)) throw new Error(`duplicate evidenceId: ${evidenceId}`)
    seenIds.add(evidenceId)

    const candidateEvidenceKind = explicitTypeMappings[sourceRecord.type] ?? null
    const reasonCodes = []
    for (const field of ['claimId', 'subjectId', 'source', 'sourceRef', 'producer']) {
      if (typeof sourceRecord[field] !== 'string' || sourceRecord[field].trim() === '') {
        reasonCodes.push(`V2_REQUIRED_FIELD_${field.replace(/[A-Z]/g, (letter) => `_${letter}`).toUpperCase()}_MISSING`)
      }
    }
    if (!candidateEvidenceKind) {
      reasonCodes.push('LEGACY_TYPE_HAS_NO_DETERMINISTIC_V2_MAPPING')
    } else if (['UNIT_TEST', 'INTEGRATION_TEST', 'SMOKE_TEST'].includes(candidateEvidenceKind) &&
      !hasValidAssertions(sourceRecord.assertions)) {
      reasonCodes.push('V2_TEST_ASSERTIONS_MISSING')
    }
    if (candidateEvidenceKind && ['CI_RUN', 'DEPLOYMENT', 'OBSERVABILITY'].includes(candidateEvidenceKind)) {
      if (typeof sourceRecord.environment !== 'string' || sourceRecord.environment.trim() === '') {
        reasonCodes.push('V2_RUNTIME_ENVIRONMENT_MISSING')
      }
      if (!hasValidAssertions(sourceRecord.assertions)) {
        reasonCodes.push('V2_RUNTIME_ASSERTIONS_MISSING')
      }
    }
    const supportedSubjectTypes = ['FEATURE', 'ENTITY', 'FIELD', 'API_OPERATION', 'DTO', 'PERSISTENCE', 'MIGRATION']
    if (!supportedSubjectTypes.includes(sourceRecord.subjectType)) {
      reasonCodes.push('V2_SUBJECT_TYPE_UNSUPPORTED')
    } else {
      const contextRequirements = {
        FIELD: 'entityId',
        API_OPERATION: 'featureId',
        PERSISTENCE: 'persistenceId',
        MIGRATION: 'migrationManifestId',
      }
      const allowedContextFields = ['featureId', 'entityId', 'persistenceId', 'migrationManifestId']
      if (sourceRecord.subjectContext !== undefined) {
        const context = sourceRecord.subjectContext
        const invalidContext = !context || typeof context !== 'object' || Array.isArray(context) ||
          Object.keys(context).some((key) => !allowedContextFields.includes(key)) ||
          Object.entries(context).some(([key, value]) =>
            typeof value !== 'string' || value.length < 1 ||
            (key === 'persistenceId' && !/^PERSISTENCE-[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(value))
          )
        if (invalidContext) reasonCodes.push('V2_SUBJECT_CONTEXT_INVALID')
      }
      const requiredContextField = contextRequirements[sourceRecord.subjectType]
      if (requiredContextField &&
        (typeof sourceRecord.subjectContext?.[requiredContextField] !== 'string' ||
          sourceRecord.subjectContext[requiredContextField].trim() === '')) {
        reasonCodes.push(`V2_SUBJECT_CONTEXT_${requiredContextField.replace(/[A-Z]/g, (letter) => `_${letter}`).toUpperCase()}_MISSING`)
      } else if (sourceRecord.subjectType === 'PERSISTENCE' &&
        !/^PERSISTENCE-[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(sourceRecord.subjectContext.persistenceId)) {
        reasonCodes.push('V2_SUBJECT_CONTEXT_PERSISTENCE_ID_INVALID')
      }
    }
    const provenance = sourceRecord.provenance
    if (!provenance || typeof provenance !== 'object' || Array.isArray(provenance) ||
        !provenance.sourceSnapshot || typeof provenance.sourceSnapshot !== 'object') {
      reasonCodes.push('V2_PROVENANCE_SOURCE_SNAPSHOT_MISSING')
    } else {
      const snapshot = provenance.sourceSnapshot
      const snapshotKinds = ['GIT_BLOB', 'GITHUB_ACTIONS_ARTIFACT', 'GITHUB_ACTIONS_JOB_LOG', 'EXTERNAL_URI', 'MANUAL_REVIEW', 'DURABLE_ARCHIVE_OBJECT']
      if (!snapshotKinds.includes(snapshot.kind) ||
          typeof snapshot.ref !== 'string' || snapshot.ref.trim() === '' ||
          !/^[0-9a-f]{64}$/.test(snapshot.sha256 || '')) {
        reasonCodes.push('V2_PROVENANCE_SNAPSHOT_INVALID')
      }
      if (snapshot.kind === 'GIT_BLOB' &&
          (!/^[0-9a-f]{40}$/.test(snapshot.commitSha || '') ||
           !/^[0-9a-f]{40}$/.test(snapshot.gitBlobSha1 || ''))) {
        reasonCodes.push('V2_PROVENANCE_SNAPSHOT_INVALID')
      }
      if (snapshot.kind === 'GITHUB_ACTIONS_ARTIFACT') {
        const artifact = provenance.artifact
        if (!artifact || artifact.provider !== 'GITHUB_ACTIONS' ||
            !/^\d+$/.test(artifact.artifactId || '') ||
            !/^\d+$/.test(artifact.workflowRunId || '') ||
            !/^[0-9a-f]{40}$/.test(artifact.workflowRunHeadSha || '') ||
            !/^[0-9a-f]{64}$/.test(artifact.sha256 || '') ||
            !isValidRfc3339DateTime(artifact.createdAt) ||
            !isValidRfc3339DateTime(artifact.expiresAt) ||
            (isValidRfc3339DateTime(artifact.createdAt) && isValidRfc3339DateTime(artifact.expiresAt) &&
              Date.parse(artifact.expiresAt) <= Date.parse(artifact.createdAt)) ||
            artifact.retentionMode !== 'EXPIRING' ||
            !Number.isInteger(artifact.retentionDays) || artifact.retentionDays < 1) {
          reasonCodes.push('V2_ARTIFACT_PROVENANCE_INCOMPLETE')
        }
      }
      if (snapshot.kind === 'DURABLE_ARCHIVE_OBJECT') {
        const artifact = provenance.artifact
        if (!artifact || !['CLOUDFLARE_R2', 'S3_COMPATIBLE'].includes(artifact.provider) ||
            typeof artifact.bucket !== 'string' || artifact.bucket.trim() === '' ||
            typeof artifact.objectKey !== 'string' || artifact.objectKey.trim() === '' ||
            !/^[0-9a-f]{64}$/.test(artifact.sha256 || '') ||
            !isValidRfc3339DateTime(artifact.createdAt) ||
            !['IMMUTABLE', 'LEGAL_HOLD'].includes(artifact.retentionMode)) {
          reasonCodes.push('V2_ARTIFACT_PROVENANCE_INCOMPLETE')
        }
      }
      if (['GITHUB_ACTIONS_ARTIFACT', 'GITHUB_ACTIONS_JOB_LOG'].includes(snapshot.kind) &&
          !provenance.execution?.workflow) {
        reasonCodes.push('V2_WORKFLOW_PROVENANCE_INCOMPLETE')
      }
      const artifact = provenance.artifact
      if (artifact && snapshot.sha256 && artifact.sha256 && snapshot.sha256 !== artifact.sha256) {
        reasonCodes.push('V2_ARTIFACT_PROVENANCE_INCOMPLETE')
      }
      if (artifact?.workflowRunId && provenance.execution?.workflow?.runId &&
          artifact.workflowRunId !== provenance.execution.workflow.runId) {
        reasonCodes.push('V2_ARTIFACT_PROVENANCE_INCOMPLETE')
      }
      if (artifact?.workflowRunHeadSha && provenance.execution?.workflow?.runHeadSha &&
          artifact.workflowRunHeadSha !== provenance.execution.workflow.runHeadSha) {
        reasonCodes.push('V2_ARTIFACT_PROVENANCE_INCOMPLETE')
      }
    }
    if (candidateEvidenceKind && v2ExecutableKinds.has(candidateEvidenceKind)) {
      const execution = provenance?.execution
      if (!execution || typeof execution !== 'object' ||
          !/^[0-9a-f]{40}$/.test(execution.testedSourceCommitSha || '')) {
        reasonCodes.push('V2_TESTED_SOURCE_COMMIT_SHA_MISSING')
      }
      if (execution && /^[0-9a-f]{40}$/.test(sourceRecord.commitSha || '') &&
          /^[0-9a-f]{40}$/.test(execution.testedSourceCommitSha || '') &&
          sourceRecord.commitSha !== execution.testedSourceCommitSha) {
        reasonCodes.push('V2_TESTED_SOURCE_COMMIT_SHA_MISMATCH')
      }
      const environmentClasses = [
        'LOCAL_UNIT', 'LOCAL_WORKER_LOCAL_D1', 'LOCAL_WORKER_REMOTE_D1',
        'CONTROLLED_REMOTE_D1', 'DEPLOYED_WORKER', 'LIVE_API',
        'MULTI_COMPONENT', 'CI_ONLY', 'DOCUMENT_REVIEW', 'EXTERNAL_SERVICE',
      ]
      if (!environmentClasses.includes(execution?.environmentClass)) {
        reasonCodes.push('V2_ENVIRONMENT_CLASS_MISSING')
      }
      if (!Array.isArray(sourceRecord.assertionEvidence) || sourceRecord.assertionEvidence.length === 0) {
        reasonCodes.push('V2_ASSERTION_OUTPUT_EVIDENCE_MISSING')
      } else if (sourceRecord.assertionEvidence.some((assertion) =>
        !assertion || typeof assertion !== 'object' ||
        typeof assertion.assertionId !== 'string' || assertion.assertionId.trim() === '' ||
        typeof assertion.description !== 'string' || assertion.description.trim() === '' ||
        !['PASS', 'FAIL', 'SKIPPED', 'INCONCLUSIVE'].includes(assertion.outcome) ||
        typeof assertion.outputRef !== 'string' || assertion.outputRef.trim() === '' ||
        !/^[0-9a-f]{64}$/.test(assertion.outputSha256 || '')
      )) {
        reasonCodes.push('V2_ASSERTION_OUTPUT_EVIDENCE_INVALID')
      }
      if (execution?.workflow) {
        const workflow = execution.workflow
        if (!/^\d+$/.test(workflow.runId || '') ||
            !/^[0-9a-f]{40}$/.test(workflow.runHeadSha || '') ||
            !/^\d+$/.test(workflow.jobId || '') ||
            typeof workflow.jobName !== 'string' || workflow.jobName.trim() === '' ||
            !/^[0-9a-f]{40}$/.test(workflow.jobCheckoutSha || '') ||
            !['success', 'failure', 'cancelled', 'skipped', 'timed_out', 'action_required', 'neutral', 'stale', 'startup_failure'].includes(workflow.jobConclusion)) {
          reasonCodes.push('V2_WORKFLOW_PROVENANCE_INCOMPLETE')
        }
      }
      if (execution?.testHarness) {
        const harness = execution.testHarness
        if (typeof harness.path !== 'string' || harness.path.trim() === '' ||
            !/^[0-9a-f]{40}$/.test(harness.sourceCommitSha || '') ||
            !/^[0-9a-f]{40}$/.test(harness.gitBlobSha1 || '')) {
          reasonCodes.push('V2_TEST_HARNESS_PROVENANCE_INCOMPLETE')
        }
      }
      if (execution?.environmentClass === 'MULTI_COMPONENT' &&
          (!Array.isArray(execution.components) || execution.components.length === 0)) {
        reasonCodes.push('V2_COMPONENT_PROVENANCE_INCOMPLETE')
      }
      if (execution?.components !== undefined) {
        if (!Array.isArray(execution.components)) {
          reasonCodes.push('V2_COMPONENT_PROVENANCE_INCOMPLETE')
        } else {
          for (const component of execution.components) {
            if (!component || typeof component !== 'object' ||
                typeof component.componentId !== 'string' || component.componentId.trim() === '' ||
                !['WORKER', 'D1_DATABASE', 'QUEUE', 'R2_BUCKET', 'API_ORIGIN', 'TEST_HARNESS', 'OTHER'].includes(component.componentType) ||
                !environmentClasses.includes(component.environmentClass) ||
                (component.componentType === 'WORKER' && !/^[0-9a-f]{40}$/.test(component.sourceCommitSha || '')) ||
                (component.deploymentRunId !== undefined &&
                  (!/^\d+$/.test(component.deploymentRunId) || !/^[0-9a-f]{40}$/.test(component.deploymentRunHeadSha || '')))) {
              reasonCodes.push('V2_COMPONENT_PROVENANCE_INCOMPLETE')
              break
            }
          }
        }
      }
    }
    if (!/^[0-9a-f]{40}$/.test(sourceRecord.commitSha || '')) reasonCodes.push('V2_COMMIT_SHA_INVALID')
    if (!isValidRfc3339DateTime(sourceRecord.timestamp)) reasonCodes.push('V2_TIMESTAMP_INVALID')
    if (sourceRecord.validUntil !== undefined && !isValidRfc3339DateTime(sourceRecord.validUntil)) {
      reasonCodes.push('V2_VALID_UNTIL_INVALID')
    }
    if (sourceRecord.validUntil !== undefined &&
        isValidRfc3339DateTime(sourceRecord.validUntil) &&
        Date.parse(sourceRecord.validUntil) <= nowMs &&
        !['SUPERSEDED', 'EXPIRED', 'INVALIDATED'].includes(sourceRecord.status)) {
      reasonCodes.push('V2_VALID_UNTIL_EXPIRED')
    }
    for (const field of ['checkId', 'workflowRef', 'environment', 'inheritanceRef']) {
      if (sourceRecord[field] !== undefined &&
        (typeof sourceRecord[field] !== 'string' || sourceRecord[field].length < 1)) {
        reasonCodes.push(`V2_OPTIONAL_FIELD_${field.replace(/[A-Z]/g, (letter) => `_${letter}`).toUpperCase()}_INVALID`)
      }
    }
    if (sourceRecord.assertions !== undefined && !hasValidAssertions(sourceRecord.assertions)) {
      reasonCodes.push('V2_ASSERTIONS_INVALID')
    }
    if (sourceRecord.freshnessMode !== undefined &&
      !['EXECUTED_AT_TESTED_COMMIT', 'INHERITED_UNCHANGED_SCOPE'].includes(sourceRecord.freshnessMode)) {
      reasonCodes.push('V2_FRESHNESS_MODE_UNSUPPORTED')
    }
    if (!['PASS', 'FAIL', 'BLOCKED', 'NOT_APPLICABLE'].includes(sourceRecord.result)) reasonCodes.push('V2_RESULT_UNSUPPORTED')
    if (!['CREATED', 'VERIFIED', 'ACTIVE', 'SUPERSEDED', 'EXPIRED', 'INVALIDATED'].includes(sourceRecord.status)) {
      reasonCodes.push('V2_STATUS_UNSUPPORTED')
    }

    const snapshot = JSON.parse(JSON.stringify(sourceRecord))
    return {
      evidenceId,
      legacyType: sourceRecord.type,
      candidateEvidenceKind,
      disposition: reasonCodes.length === 0 ? 'REVIEW_REQUIRED' : 'QUARANTINED',
      reasonCodes,
      humanReviewActions: buildHumanReviewActions(reasonCodes),
      sourceRecordSha256: sha256(sourceRecord),
      sourceRecordKeySet: Object.keys(sourceRecord).sort(),
      sourceRecord: snapshot,
    }
  })

  const countsByLegacyType = {}
  const countsByDisposition = {}
  const countsByReasonCode = {}
  const reviewActionsByReasonCode = {}
  for (const record of records) {
    countsByLegacyType[record.legacyType] = (countsByLegacyType[record.legacyType] || 0) + 1
    countsByDisposition[record.disposition] = (countsByDisposition[record.disposition] || 0) + 1
    for (const action of record.humanReviewActions) {
      countsByReasonCode[action.reasonCode] = (countsByReasonCode[action.reasonCode] || 0) + 1
      reviewActionsByReasonCode[action.reasonCode] = action.action
    }
  }

  return {
    planVersion: '1.0',
    mode: 'READ_ONLY',
    sourceRegistryVersion: registry.version,
    sourceRegistryStatus: registry.status,
    sourceOfTruth: sourceRegistryPath,
    totalSourceRecords: registry.records.length,
    countsByLegacyType,
    countsByDisposition,
    countsByReasonCode,
    reviewActionsByReasonCode,
    humanReviewRequiredCount: records.filter((record) => record.disposition === 'QUARANTINED').length,
    v2RecordsCreated: 0,
    writesPerformed: false,
    automaticPromotionPerformed: false,
    executableEvidenceKinds: [...v2ExecutableKinds].sort(),
    records,
    acceptance: {
      sourceRecordCountPreserved: records.length === registry.records.length,
      everySourceRecordSnapshotted: records.every((item, index) =>
        item.sourceRecordSha256 === sha256(registry.records[index]) &&
        stableJson(item.sourceRecord) === stableJson(registry.records[index])
      ),
      eligibleForAutomaticMigration: 0,
      reason: 'Historical evidence requires explicit human review; missing assertions and runtime environment are never inferred.',
    },
  }
}

function markdownCell(value) {
  return String(value ?? '').split('|').join('\\|').replaceAll('\n', ' ').replaceAll('\r', ' ')
}

/** Render a human-readable review queue; this remains a read-only view of the plan. */
export function renderEvidenceV1MigrationPlanMarkdown(plan) {
  const lines = [
    '# Evidence Registry v1 to v2 Read-only Review Report',
    '',
    '> Generated assessment only. This report does not create v2 evidence, change v1 records, or approve migration.',
    '',
    '## Summary',
    '',
    '| Metric | Count |',
    '|---|---:|',
    '| Source records | ' + plan.totalSourceRecords + ' |',
    '| Quarantined / human review required | ' + plan.humanReviewRequiredCount + ' |',
    '| Review required (structurally eligible, not approved) | ' + (plan.countsByDisposition.REVIEW_REQUIRED || 0) + ' |',
    '| v2 records created | 0 |',
    '| Writes performed | No |',
    '| Automatic promotion | No |',
    '',
    '## Counts by legacy type',
    '',
    '| Legacy type | Count |',
    '|---|---:|',
    ...Object.entries(plan.countsByLegacyType).sort(([a], [b]) => a.localeCompare(b))
      .map(([type, count]) => '| ' + markdownCell(type) + ' | ' + count + ' |'),
    '',
    '## Counts by quarantine reason',
    '',
    '| Reason code | Records | Required action |',
    '|---|---:|---|',
    ...Object.entries(plan.countsByReasonCode).sort(([a], [b]) => a.localeCompare(b))
      .map(([reason, count]) => '| ' + markdownCell(reason) + ' | ' + count + ' | ' +
        markdownCell(plan.reviewActionsByReasonCode[reason]) + ' |'),
    '',
    '## Record-by-record review queue',
    '',
    '| Evidence ID | Legacy type | Subject | Source | Source ref | Commit SHA | Timestamp | Producer | Result / status | Source SHA-256 | Disposition | Reason codes | Human review actions |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|---|',
    ...plan.records.map((record) => {
      const source = record.sourceRecord
      return '| ' + [
        record.evidenceId,
        record.legacyType,
        `${source.subjectType ?? ''}:${source.subjectId ?? ''}`,
        source.source,
        source.sourceRef,
        source.commitSha,
        source.timestamp,
        source.producer,
        `${source.result ?? ''} / ${source.status ?? ''}`,
        record.sourceRecordSha256,
        record.disposition,
        record.reasonCodes.join('; ') || 'None - manual approval still required',
        record.humanReviewActions.map((item) => item.reasonCode + ': ' + item.action).join('; ') || 'Review v2 evidence provenance and approve explicitly',
      ].map(markdownCell).join(' | ') + ' |'
    }),
    '',
    '## Acceptance safeguards',
    '',
    '- Every v1 record is retained as an immutable source snapshot with a SHA-256 fingerprint.',
    '- Missing historical assertions, deployment environments, and mappings are not inferred.',
    '- REVIEW_REQUIRED means structurally eligible for human review only; it is not migration approval.',
    '- Any future v2 record must be created through a separately approved process.',
    '',
  ]
  return lines.join('\n')
}

async function main() {
  const args = process.argv.slice(2)
  const format = args.includes('--format=markdown') ? 'markdown' : 'json'
  const inputPath = args.find((arg) => !arg.startsWith('--')) || sourceRegistryPath
  const registry = JSON.parse(await readFile(inputPath, 'utf8'))
  const plan = buildEvidenceV1MigrationPlan(registry)
  process.stdout.write(format === 'markdown'
    ? renderEvidenceV1MigrationPlanMarkdown(plan) + '\n'
    : JSON.stringify(plan, null, 2) + '\n')
  if (!plan.acceptance.sourceRecordCountPreserved || !plan.acceptance.everySourceRecordSnapshotted) {
    process.exitCode = 1
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    process.stderr.write(`${error.stack || error}\n`)
    process.exitCode = 1
  })
}
