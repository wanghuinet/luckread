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

/** Read-only migration assessment; it never creates v2 evidence records. */
export function buildEvidenceV1MigrationPlan(registry) {
  if (!registry || typeof registry !== 'object' || Array.isArray(registry)) {
    throw new TypeError('v1 evidence registry must be an object')
  }
  if (registry.version !== '1.0') throw new Error('v1 evidence registry version must be 1.0')
  if (!Array.isArray(registry.records)) throw new Error('v1 evidence registry records must be an array')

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
      (!Array.isArray(sourceRecord.assertions) || sourceRecord.assertions.length === 0)) {
      reasonCodes.push('V2_TEST_ASSERTIONS_MISSING')
    }
    if (candidateEvidenceKind && ['CI_RUN', 'DEPLOYMENT', 'OBSERVABILITY'].includes(candidateEvidenceKind)) {
      if (typeof sourceRecord.environment !== 'string' || sourceRecord.environment.trim() === '') {
        reasonCodes.push('V2_RUNTIME_ENVIRONMENT_MISSING')
      }
      if (!Array.isArray(sourceRecord.assertions) || sourceRecord.assertions.length === 0) {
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
      const requiredContextField = contextRequirements[sourceRecord.subjectType]
      if (requiredContextField &&
        (typeof sourceRecord.subjectContext?.[requiredContextField] !== 'string' ||
          sourceRecord.subjectContext[requiredContextField].trim() === '')) {
        reasonCodes.push(`V2_SUBJECT_CONTEXT_${requiredContextField.replace(/[A-Z]/g, (letter) => `_${letter}`).toUpperCase()}_MISSING`)
      }
    }
    if (!/^[0-9a-f]{40}$/.test(sourceRecord.commitSha || '')) reasonCodes.push('V2_COMMIT_SHA_INVALID')
    const timestamp = sourceRecord.timestamp
    if (typeof timestamp !== 'string' ||
      !/^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d+)?(?:Z|[+-]\\d{2}:\\d{2})$/.test(timestamp) ||
      Number.isNaN(Date.parse(timestamp))) reasonCodes.push('V2_TIMESTAMP_INVALID')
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
      sourceRecordSha256: sha256(sourceRecord),
      sourceRecordKeySet: Object.keys(sourceRecord).sort(),
      sourceRecord: snapshot,
    }
  })

  const countsByLegacyType = {}
  const countsByDisposition = {}
  for (const record of records) {
    countsByLegacyType[record.legacyType] = (countsByLegacyType[record.legacyType] || 0) + 1
    countsByDisposition[record.disposition] = (countsByDisposition[record.disposition] || 0) + 1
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

async function main() {
  const inputPath = process.argv[2] || sourceRegistryPath
  const registry = JSON.parse(await readFile(inputPath, 'utf8'))
  const plan = buildEvidenceV1MigrationPlan(registry)
  process.stdout.write(JSON.stringify(plan, null, 2) + '\n')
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
