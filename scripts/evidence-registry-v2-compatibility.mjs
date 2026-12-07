import { readFileSync } from 'node:fs'\n\nconst persistenceRegistrySource = 'contracts/persistence/persistence-identity-registry.v1.schema.json'

export function validatePersistenceIdentityRegistry(registry) {
  const errors = []
  if (!registry || typeof registry !== 'object' || Array.isArray(registry)) {
    return { valid: false, errors: ['persistence identity registry must be an object'] }
  }
  if (registry.version !== '1.0') errors.push('persistence identity registry version must be 1.0')
  if (!['NOT_GREEN', 'GREEN'].includes(registry.status)) errors.push('persistence identity registry status is invalid')
  if (registry.sourceOfTruth !== persistenceRegistrySource) errors.push('persistence identity registry sourceOfTruth mismatch')
  if (!Array.isArray(registry.records)) {
    errors.push('persistence identity registry records must be an array')
    return { valid: false, errors }
  }
  if (registry.records.length === 0 && registry.status === 'GREEN') {
    errors.push('empty persistence identity registry cannot be GREEN')
  }
  const ids = new Set()
  for (const [index, record] of registry.records.entries()) {
    const label = record?.persistenceId || `records[${index}]`
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      errors.push(`${label}: record must be an object`)
      continue
    }
    if (typeof record.persistenceId !== 'string' || !/^PERSISTENCE-[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(record.persistenceId)) {
      errors.push(`${label}: persistenceId is invalid`)
    } else {
      if (ids.has(record.persistenceId)) errors.push(`${label}: duplicate persistenceId`)
      ids.add(record.persistenceId)
    }
    if (record.resourceType !== 'PERSISTENCE') errors.push(`${label}: resourceType must be PERSISTENCE`)
    for (const field of ['authority', 'canonicalContractRef', 'owner', 'scope']) {
      if (typeof record[field] !== 'string' || record[field].trim().length === 0) {
        errors.push(`${label}: ${field} is required`)
      }
    }
    if (!['DRAFT', 'APPROVED', 'RETIRED'].includes(record.status)) {
      errors.push(`${label}: status is invalid`)
    }
  }
  return { valid: errors.length === 0, errors }
}

const requiredRecordFields = [
  'evidenceId', 'evidenceKind', 'claimId', 'subjectType', 'subjectId',
  'source', 'sourceRef', 'commitSha', 'timestamp', 'producer', 'result', 'status'
]
const subjectTypes = new Set(['FEATURE', 'ENTITY', 'FIELD', 'API_OPERATION', 'DTO', 'PERSISTENCE', 'MIGRATION'])
const evidenceKinds = new Set([
  'CONTRACT', 'IMPLEMENTATION_SOURCE', 'SCHEMA_DEFINITION', 'MIGRATION_SOURCE',
  'UNIT_TEST', 'INTEGRATION_TEST', 'SMOKE_TEST', 'CI_RUN', 'DEPLOYMENT',
  'OBSERVABILITY', 'EXTERNAL_REVIEW'
])
const executableEvidenceKinds = new Set([
  'UNIT_TEST', 'INTEGRATION_TEST', 'SMOKE_TEST', 'CI_RUN', 'DEPLOYMENT', 'OBSERVABILITY'
])
const activeStatuses = new Set(['ACTIVE', 'VERIFIED'])
const results = new Set(['PASS', 'FAIL', 'BLOCKED', 'NOT_APPLICABLE'])
const shaPattern = /^[0-9a-f]{40}$/

// Enforce the canonical schema's closed object shapes during runtime admission.
const evidenceRegistrySchema = JSON.parse(readFileSync(
  new URL('../contracts/evidence/mapping-0-evidence-registry.v2.schema.json', import.meta.url),
  'utf8'
))
function validateNoAdditionalProperties(value, schema, label, errors) {
  if (!schema || typeof schema !== 'object' || value === null || typeof value !== 'object') return
  if (Array.isArray(value)) {
    if (schema.items) value.forEach((item, index) =>
      validateNoAdditionalProperties(item, schema.items, `${label}[${index}]`, errors))
    return
  }
  const properties = schema.properties || {}
  if (schema.additionalProperties === false) {
    for (const key of Object.keys(value)) {
      if (!Object.hasOwn(properties, key)) errors.push(`${label}: unsupported field ${key}`)
    }
  }
  for (const [key, childSchema] of Object.entries(properties)) {
    if (Object.hasOwn(value, key)) {
      validateNoAdditionalProperties(value[key], childSchema, `${label}.${key}`, errors)
    }
  }
}
function isValidDateTime(value) {
  if (typeof value !== 'string') return false
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|([+-])(\d{2}):(\d{2}))$/.exec(value)
  if (!match) return false
  const [, yearText, monthText, dayText, hourText, minuteText, secondText, , , offsetHourText, offsetMinuteText] = match
  const year = Number(yearText), month = Number(monthText), day = Number(dayText)
  const hour = Number(hourText), minute = Number(minuteText), second = Number(secondText)
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const monthDays = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  if (month < 1 || month > 12 || day < 1 || day > monthDays[month - 1]) return false
  if (hour > 23 || minute > 59 || second > 59) return false
  if (offsetHourText !== undefined &&
      (Number(offsetHourText) > 23 || Number(offsetMinuteText) > 59)) return false
  return true
}

export function isExecutableEvidenceKind(kind) {
  return executableEvidenceKinds.has(kind)
}

/**
 * Structural/semantic guard for the v2 contract. This deliberately does not
 * mutate or reinterpret v1 records and does not claim that a source locator
 * proves runtime behavior.
 */
export function validateEvidenceRegistryV2(registry, persistenceIdentityRegistry = {
  version: '1.0',
  status: 'NOT_GREEN',
  sourceOfTruth: persistenceRegistrySource,
  records: [],
}, options = {}) {
  const errors = []
  const nowValue = options?.now instanceof Date ? options.now.getTime() : Date.parse(options?.now ?? new Date().toISOString())
  const nowMs = Number.isFinite(nowValue) ? nowValue : Date.now()
  const add = (message) => errors.push(message)
  if (!registry || typeof registry !== 'object' || Array.isArray(registry)) {
    return { valid: false, errors: ['registry must be an object'] }
  }
  validateNoAdditionalProperties(registry, evidenceRegistrySchema, 'registry', errors)\n  if (registry.version !== '2.0') add('version must be 2.0')
  if (!['NOT_GREEN', 'GREEN'].includes(registry.status)) add('status is invalid')
  if (registry.sourceOfTruth !== 'docs/176-EVIDENCE-REGISTRY-ACCEPTANCE-TRACEABILITY-CONTRACT-v1.0.md') {
    add('sourceOfTruth mismatch')
  }
  if (!Array.isArray(registry.records)) {
    add('records must be an array')
    return { valid: false, errors }
  }
  if (registry.records.length === 0 && registry.status === 'GREEN') {
    add('empty evidence registry cannot be GREEN')
  }

  const ids = new Set()
  const persistenceValidation = validatePersistenceIdentityRegistry(persistenceIdentityRegistry)
  for (const error of persistenceValidation.errors) add(`persistence identity registry: ${error}`)
  const approvedPersistenceIds = new Set(
    (Array.isArray(persistenceIdentityRegistry?.records) ? persistenceIdentityRegistry.records : [])
      .filter((item) => item?.status === 'APPROVED' && item?.resourceType === 'PERSISTENCE' &&
        ['authority', 'canonicalContractRef', 'owner', 'scope'].every((field) =>
          typeof item[field] === 'string' && item[field].trim().length > 0))
      .map((item) => item.persistenceId)
      .filter((id) => typeof id === 'string')
  )

  for (const [index, record] of registry.records.entries()) {
    const label = record?.evidenceId || `records[${index}]`
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      add(`${label}: record must be an object`)
      continue
    }
    for (const field of requiredRecordFields) {
      if (typeof record[field] !== 'string' || record[field].length === 0) {
        add(`${label}: missing required field ${field}`)
      }
    }
    if (typeof record.evidenceId === 'string') {
      if (ids.has(record.evidenceId)) add(`${label}: duplicate evidenceId`)
      ids.add(record.evidenceId)
    }
    if (!evidenceKinds.has(record.evidenceKind)) add(`${label}: unsupported evidenceKind`)
    if (!subjectTypes.has(record.subjectType)) add(`${label}: unsupported subjectType`)
    if (!shaPattern.test(record.commitSha || '')) add(`${label}: commitSha must be 40 lowercase hex chars`)
    if (!isValidDateTime(record.timestamp)) add(`${label}: timestamp must be a valid RFC3339 date-time`)
    if (!results.has(record.result)) add(`${label}: result is invalid`)
    if (record.validUntil !== undefined) {
      if (!isValidDateTime(record.validUntil)) {
        add(`${label}: validUntil must be a valid RFC3339 date-time`)
      } else if (activeStatuses.has(record.status) && Date.parse(record.validUntil) <= nowMs) {
        add(`${label}: expired validUntil cannot retain ACTIVE or VERIFIED status; mark STALE or EXPIRED`)
      }
    }
    if (!['CREATED', 'VERIFIED', 'ACTIVE', 'SUPERSEDED', 'EXPIRED', 'INVALIDATED', 'STALE'].includes(record.status)) {
      add(`${label}: status is invalid`)
    }

    const context = record.subjectContext && typeof record.subjectContext === 'object'
      ? record.subjectContext
      : {}
    if (record.subjectType === 'FIELD' && !context.entityId) add(`${label}: FIELD requires subjectContext.entityId`)
    if (record.subjectType === 'API_OPERATION' && !context.featureId) add(`${label}: API_OPERATION requires subjectContext.featureId`)
    if (record.subjectType === 'MIGRATION' && !context.migrationManifestId) {
      add(`${label}: MIGRATION requires subjectContext.migrationManifestId`)
    }
    if (record.subjectType === 'PERSISTENCE') {
      if (!context.persistenceId) {
        add(`${label}: PERSISTENCE requires subjectContext.persistenceId`)
      } else {
        if (record.subjectId !== context.persistenceId) add(`${label}: subjectId must equal subjectContext.persistenceId`)
        if (!approvedPersistenceIds.has(context.persistenceId)) {
          add(`${label}: persistence identity is not canonically APPROVED`)
        }
      }
    }

    if (['UNIT_TEST', 'INTEGRATION_TEST', 'SMOKE_TEST'].includes(record.evidenceKind)) {
      if (!Array.isArray(record.assertions) || record.assertions.length === 0) {
        add(`${label}: test evidence requires explicit assertions`)
      }
    }
    if (['CI_RUN', 'DEPLOYMENT', 'OBSERVABILITY'].includes(record.evidenceKind)) {
      if (!record.environment) add(`${label}: runtime evidence requires environment`)
      if (!Array.isArray(record.assertions) || record.assertions.length === 0) {
        add(`${label}: runtime evidence requires explicit assertions`)
      }
    }
    const provenance = record.provenance
    if (!provenance || typeof provenance !== 'object' || Array.isArray(provenance)) {
      add(`${label}: provenance is required`)
    } else {
      const snapshot = provenance.sourceSnapshot
      const snapshotKinds = new Set([
        'GIT_BLOB', 'GITHUB_ACTIONS_ARTIFACT', 'GITHUB_ACTIONS_JOB_LOG', 'DURABLE_ARCHIVE_OBJECT',
        'EXTERNAL_URI', 'MANUAL_REVIEW',
      ])
      if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
        add(`${label}: provenance.sourceSnapshot is required`)
      } else {
        if (!snapshotKinds.has(snapshot.kind)) add(`${label}: provenance.sourceSnapshot.kind is invalid`)
        if (typeof snapshot.ref !== 'string' || snapshot.ref.trim() === '') {
          add(`${label}: provenance.sourceSnapshot.ref is required`)
        }
        if (!/^[0-9a-f]{64}$/.test(snapshot.sha256 || '')) {
          add(`${label}: provenance.sourceSnapshot.sha256 must be 64 lowercase hex chars`)
        }
        if (snapshot.commitSha !== undefined && !shaPattern.test(snapshot.commitSha)) {
          add(`${label}: provenance.sourceSnapshot.commitSha must be 40 lowercase hex chars`)
        }
        if (snapshot.gitBlobSha1 !== undefined && !shaPattern.test(snapshot.gitBlobSha1)) {
          add(`${label}: provenance.sourceSnapshot.gitBlobSha1 must be 40 lowercase hex chars`)
        }
        if (snapshot.kind === 'GIT_BLOB' &&
            (!shaPattern.test(snapshot.commitSha || '') || !shaPattern.test(snapshot.gitBlobSha1 || ''))) {
          add(`${label}: GIT_BLOB sourceSnapshot requires commitSha and gitBlobSha1`)
        }
      }

      const executable = executableEvidenceKinds.has(record.evidenceKind)
      const execution = provenance.execution
      if (executable && (!execution || typeof execution !== 'object' || Array.isArray(execution))) {
        add(`${label}: executable evidence requires provenance.execution`)
      }
      if (execution !== undefined) {
        if (!execution || typeof execution !== 'object' || Array.isArray(execution)) {
          add(`${label}: provenance.execution must be an object`)
        } else {
          if (!shaPattern.test(execution.testedSourceCommitSha || '')) {
            add(`${label}: execution.testedSourceCommitSha must be 40 lowercase hex chars`)
          }
          if (shaPattern.test(record.commitSha || '') &&
              shaPattern.test(execution.testedSourceCommitSha || '') &&
              record.commitSha !== execution.testedSourceCommitSha) {
            add(`${label}: commitSha must equal execution.testedSourceCommitSha for executable evidence`)
          }
          const environmentClasses = new Set([
            'LOCAL_UNIT', 'LOCAL_WORKER_LOCAL_D1', 'LOCAL_WORKER_REMOTE_D1',
            'CONTROLLED_REMOTE_D1', 'DEPLOYED_WORKER', 'LIVE_API',
            'MULTI_COMPONENT', 'CI_ONLY', 'DOCUMENT_REVIEW', 'EXTERNAL_SERVICE',
          ])
          if (!environmentClasses.has(execution.environmentClass)) {
            add(`${label}: execution.environmentClass is required and must be a supported class`)
          }
          const workflow = execution.workflow
          if (workflow !== undefined) {
            if (!workflow || typeof workflow !== 'object' || Array.isArray(workflow)) {
              add(`${label}: execution.workflow must be an object`)
            } else {
              if (!/^\d+$/.test(workflow.runId || '')) add(`${label}: workflow.runId is invalid`)
              if (!shaPattern.test(workflow.runHeadSha || '')) add(`${label}: workflow.runHeadSha is invalid`)
              if (!/^\d+$/.test(workflow.jobId || '')) add(`${label}: workflow.jobId is invalid`)
              if (typeof workflow.jobName !== 'string' || workflow.jobName.trim() === '') {
                add(`${label}: workflow.jobName is required`)
              }
              if (!shaPattern.test(workflow.jobCheckoutSha || '')) add(`${label}: workflow.jobCheckoutSha is invalid`)
              if (!['success', 'failure', 'cancelled', 'skipped', 'timed_out', 'action_required', 'neutral', 'stale', 'startup_failure'].includes(workflow.jobConclusion)) {
                add(`${label}: workflow.jobConclusion is invalid`)
              }
            }
          }
          const harness = execution.testHarness
          if (harness !== undefined) {
            if (!harness || typeof harness !== 'object' || Array.isArray(harness) ||
                typeof harness.path !== 'string' || harness.path.trim() === '' ||
                !shaPattern.test(harness.sourceCommitSha || '') ||
                !shaPattern.test(harness.gitBlobSha1 || '')) {
              add(`${label}: execution.testHarness requires path, sourceCommitSha and gitBlobSha1`)
            }
          }
          if (execution.components !== undefined) {
            if (!Array.isArray(execution.components)) {
              add(`${label}: execution.components must be an array`)
            } else {
              const componentIds = new Set()
              for (const [componentIndex, component] of execution.components.entries()) {
                const componentLabel = `${label}: component[${componentIndex}]`
                if (!component || typeof component !== 'object' || Array.isArray(component)) {
                  add(`${componentLabel} must be an object`)
                  continue
                }
                if (typeof component.componentId !== 'string' || component.componentId.trim() === '') {
                  add(`${componentLabel}.componentId is required`)
                } else if (componentIds.has(component.componentId)) {
                  add(`${componentLabel}.componentId must be unique`)
                } else componentIds.add(component.componentId)
                if (!['WORKER', 'D1_DATABASE', 'QUEUE', 'R2_BUCKET', 'API_ORIGIN', 'TEST_HARNESS', 'OTHER'].includes(component.componentType)) {
                  add(`${componentLabel}.componentType is invalid`)
                }
                if (!environmentClasses.has(component.environmentClass)) {
                  add(`${componentLabel}.environmentClass is invalid`)
                }
                if (component.sourceCommitSha !== undefined && !shaPattern.test(component.sourceCommitSha)) {
                  add(`${componentLabel}.sourceCommitSha is invalid`)
                }
                if (component.componentType === 'WORKER' && !shaPattern.test(component.sourceCommitSha || '')) {
                  add(`${componentLabel}: WORKER requires sourceCommitSha`)
                }
                if (component.deploymentRunId !== undefined) {
                  if (!/^\d+$/.test(component.deploymentRunId)) add(`${componentLabel}.deploymentRunId is invalid`)
                  if (!shaPattern.test(component.deploymentRunHeadSha || '')) {
                    add(`${componentLabel}: deploymentRunId requires deploymentRunHeadSha`)
                  }
                }
              }
            }
          }
        }
      }

      if (snapshot?.kind === 'GITHUB_ACTIONS_ARTIFACT' || snapshot?.kind === 'DURABLE_ARCHIVE_OBJECT') {
        if (snapshot.kind === 'GITHUB_ACTIONS_ARTIFACT' && !provenance.execution?.workflow) {
          add(`${label}: GITHUB_ACTIONS_ARTIFACT requires execution.workflow provenance`)
        }
        const artifact = provenance.artifact
        if (!artifact || typeof artifact !== 'object' || Array.isArray(artifact)) {
          add(`${label}: artifact sourceSnapshot requires provenance.artifact`)
        } else {
          const githubArtifact = artifact.provider === 'GITHUB_ACTIONS'
          const durableArchive = ['CLOUDFLARE_R2', 'S3_COMPATIBLE'].includes(artifact.provider)
          if (snapshot.kind === 'GITHUB_ACTIONS_ARTIFACT' && !githubArtifact) {
            add(`${label}: GITHUB_ACTIONS_ARTIFACT requires artifact.provider GITHUB_ACTIONS`)
          }
          if (snapshot.kind === 'DURABLE_ARCHIVE_OBJECT' && !durableArchive) {
            add(`${label}: DURABLE_ARCHIVE_OBJECT requires a durable archive provider`)
          }
          if (!githubArtifact && !durableArchive) add(`${label}: artifact.provider is invalid`)
          if (typeof artifact.artifactId !== 'string' || artifact.artifactId.trim() === '') {
            add(`${label}: artifact.artifactId is required`)
          }
          if (typeof artifact.artifactName !== 'string' || artifact.artifactName.trim() === '') {
            add(`${label}: artifact.artifactName is required`)
          }
          if (!/^[0-9a-f]{64}$/.test(artifact.sha256 || '')) add(`${label}: artifact.sha256 is invalid`)
          if (!isValidDateTime(artifact.createdAt)) add(`${label}: artifact.createdAt must be a valid date-time`)
          if (!['EXPIRING', 'IMMUTABLE', 'LEGAL_HOLD', 'UNSPECIFIED'].includes(artifact.retentionMode)) {
            add(`${label}: artifact.retentionMode is invalid`)
          }
          if (githubArtifact) {
            // GitHub artifact IDs are numeric; keep the field path in diagnostics for actionable reports.
            if (!/^\d+$/.test(artifact.artifactId || '')) add(`${label}: artifact.artifactId (GitHub artifact ID) must be numeric`)
            if (!/^\d+$/.test(artifact.workflowRunId || '')) add(`${label}: artifact.workflowRunId is invalid`)
            if (!shaPattern.test(artifact.workflowRunHeadSha || '')) add(`${label}: GitHub artifact workflowRunHeadSha is required`)
            if (!isValidDateTime(artifact.expiresAt)) add(`${label}: GitHub artifact expiresAt must be a valid date-time`)
            if (!Number.isInteger(artifact.retentionDays) || artifact.retentionDays < 1 || artifact.retentionDays > 3650) {
              add(`${label}: GitHub artifact retentionDays is invalid`)
            }
            if (artifact.retentionMode !== 'EXPIRING') {
              add(`${label}: GitHub Actions artifact retentionMode must be EXPIRING`)
            }
            if (isValidDateTime(artifact.createdAt) && isValidDateTime(artifact.expiresAt) &&
                Date.parse(artifact.expiresAt) <= Date.parse(artifact.createdAt)) {
              add(`${label}: artifact.expiresAt must be later than artifact.createdAt`)
            }
            if (provenance.execution?.workflow?.runId &&
                artifact.workflowRunId !== provenance.execution.workflow.runId) {
              add(`${label}: artifact.workflowRunId must match execution.workflow.runId`)
            }
          } else {
            if (typeof artifact.bucket !== 'string' || artifact.bucket.trim() === '' ||
                typeof artifact.objectKey !== 'string' || artifact.objectKey.trim() === '') {
              add(`${label}: durable archive requires bucket and objectKey`)
            }
            if (!['IMMUTABLE', 'LEGAL_HOLD'].includes(artifact.retentionMode)) {
              add(`${label}: durable archive must use IMMUTABLE or LEGAL_HOLD retention`)
            }
          }
          if (artifact.workflowRunHeadSha !== undefined && !shaPattern.test(artifact.workflowRunHeadSha)) {
            add(`${label}: artifact.workflowRunHeadSha is invalid`)
          }
          if (snapshot.sha256 && artifact.sha256 && snapshot.sha256 !== artifact.sha256) {
            add(`${label}: sourceSnapshot.sha256 must match artifact.sha256`)
          }
          if (artifact.workflowRunHeadSha && provenance.execution?.workflow?.runHeadSha &&
              artifact.workflowRunHeadSha !== provenance.execution.workflow.runHeadSha) {
            add(`${label}: artifact.workflowRunHeadSha must match execution.workflow.runHeadSha`)
          }
        }
      } else if (provenance.artifact !== undefined) {
        add(`${label}: provenance.artifact is only valid for artifact sourceSnapshot kinds`)
      }
      if (snapshot?.kind === 'GITHUB_ACTIONS_JOB_LOG' && !provenance.execution?.workflow) {
        add(`${label}: GITHUB_ACTIONS_JOB_LOG requires execution.workflow provenance`)
      }
    }

    if (executableEvidenceKinds.has(record.evidenceKind)) {
      if (!Array.isArray(record.assertionEvidence) || record.assertionEvidence.length === 0) {
        add(`${label}: executable evidence requires assertionEvidence output references`)
      } else {
        for (const [assertionIndex, assertion] of record.assertionEvidence.entries()) {
          const assertionLabel = `${label}: assertionEvidence[${assertionIndex}]`
          if (!assertion || typeof assertion !== 'object' || Array.isArray(assertion) ||
              typeof assertion.assertionId !== 'string' || assertion.assertionId.trim() === '' ||
              typeof assertion.description !== 'string' || assertion.description.trim() === '' ||
              !['PASS', 'FAIL', 'SKIPPED', 'INCONCLUSIVE'].includes(assertion.outcome) ||
              typeof assertion.outputRef !== 'string' || assertion.outputRef.trim() === '' ||
              !/^[0-9a-f]{64}$/.test(assertion.outputSha256 || '')) {
            add(`${assertionLabel} is incomplete or invalid`)
          }
        }
      }
    }

    if (activeStatuses.has(record.status) && record.result === 'PASS' &&
        !isExecutableEvidenceKind(record.evidenceKind)) {
      add(`${label}: non-executable evidence cannot satisfy active PASS admission`)
    }
  }
  return { valid: errors.length === 0, errors }
}
