const persistenceRegistrySource = 'contracts/persistence/persistence-identity-registry.v1.schema.json'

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
}) {
  const errors = []
  const add = (message) => errors.push(message)
  if (!registry || typeof registry !== 'object' || Array.isArray(registry)) {
    return { valid: false, errors: ['registry must be an object'] }
  }
  if (registry.version !== '2.0') add('version must be 2.0')
  if (!['NOT_GREEN', 'GREEN'].includes(registry.status)) add('status is invalid')
  if (registry.sourceOfTruth !== 'docs/176-EVIDENCE-REGISTRY-ACCEPTANCE-TRACEABILITY-CONTRACT-v1.0.md') {
    add('sourceOfTruth mismatch')
  }
  if (!Array.isArray(registry.records)) {
    add('records must be an array')
    return { valid: false, errors }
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
    if (Number.isNaN(Date.parse(record.timestamp || ''))) add(`${label}: timestamp must be date-time`)
    if (!results.has(record.result)) add(`${label}: result is invalid`)
    if (!['CREATED', 'VERIFIED', 'ACTIVE', 'SUPERSEDED', 'EXPIRED', 'INVALIDATED'].includes(record.status)) {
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
    if (activeStatuses.has(record.status) && record.result === 'PASS' &&
        !isExecutableEvidenceKind(record.evidenceKind)) {
      add(`${label}: non-executable evidence cannot satisfy active PASS admission`)
    }
  }
  return { valid: errors.length === 0, errors }
}
