/**
 * Read-only, fail-closed Mapping 0 evidence subject resolver.
 *
 * This module deliberately does not mutate Evidence Registry v1 admission.
 * Callers provide parsed canonical registries; adapters never infer identity
 * from filenames, ID prefixes, or arbitrary repository paths.
 */
const asRecords = (value, keys = ['records']) => {
  for (const key of keys) if (Array.isArray(value?.[key])) return value[key]
  return []
}

const result = (status, details = {}) => ({ status, ...details })

const immutableSnapshot = (value) => {
  if (Array.isArray(value)) return Object.freeze(value.map(immutableSnapshot))
  if (value && typeof value === 'object') {
    return Object.freeze(Object.fromEntries(
      Object.entries(value).map(([key, child]) => [key, immutableSnapshot(child)])
    ))
  }
  return value
}

export function buildEvidenceSubjectResolver(registries = {}) {
  const features = asRecords(registries.featureInventory, ['features', 'records'])
  const entities = asRecords(registries.entityCatalog)
  const fieldContracts = asRecords(registries.entityFieldContract)
  const apiOperations = asRecords(registries.apiOperationRegistry)
  const dtos = asRecords(registries.dtoRegistry)
  const migrationManifests = Array.isArray(registries.migrationManifests)
    ? registries.migrationManifests
    : []
  const migrations = migrationManifests.flatMap((manifest) => asRecords(manifest, ['migrations', 'records']))
  const persistenceIdentities = asRecords(registries.persistenceIdentityRegistry)

  const exact = (records, key, value, predicate = () => true) => {
    if (typeof value !== 'string' || value.length === 0) return result('NOT_FOUND')
    const matches = records.filter((record) => record?.[key] === value && predicate(record))
    if (matches.length === 0) return result('NOT_FOUND')
    if (matches.length > 1) return result('AMBIGUOUS', { matchCount: matches.length })
    return result('RESOLVED', { record: immutableSnapshot(matches[0]) })
  }

  return Object.freeze({
    resolve(subjectType, subjectId, subjectContext = {}) {
      const context = subjectContext && typeof subjectContext === 'object' ? subjectContext : {}
      switch (subjectType) {
        case 'FEATURE':
          return exact(features, 'featureId', subjectId)
        case 'ENTITY':
          return exact(entities, 'entityId', subjectId)
        case 'FIELD': {
          const fields = fieldContracts.flatMap((entity) =>
            asRecords({ records: entity?.fields }).map((field) => ({ ...field, entityId: entity.entityId }))
          )
          if (typeof context.entityId !== 'string' || !subjectContext.entityId) {
            return result('CONTEXT_REQUIRED', { requiredContext: 'entityId' })
          }
          return exact(fields, 'fieldId', subjectId, (field) => field.entityId === subjectContext.entityId)
        }
        case 'API_OPERATION': {
          if (typeof context.featureId !== 'string' || !subjectContext.featureId) {
            return result('CONTEXT_REQUIRED', { requiredContext: 'featureId' })
          }
          return exact(apiOperations, 'operationId', subjectId, (operation) => operation.featureId === subjectContext.featureId)
        }
        case 'DTO':
          return exact(dtos, 'dtoId', subjectId)
        case 'MIGRATION':
          return exact(migrations, 'migrationId', subjectId)
        case 'PERSISTENCE':
          return exact(persistenceIdentities, 'persistenceId', subjectId, (identity) =>\n            identity.status === 'APPROVED' && identity.resourceType === 'PERSISTENCE' &&\n            ['authority', 'canonicalContractRef', 'owner', 'scope'].every((field) =>\n              typeof identity[field] === 'string' && identity[field].trim().length > 0))
        default:
          return result('UNSUPPORTED', { reason: 'Unknown subject type' })
      }
    }
  })
}
