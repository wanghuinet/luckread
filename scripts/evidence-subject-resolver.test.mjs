import test from 'node:test'
import assert from 'node:assert/strict'
import { buildEvidenceSubjectResolver } from './evidence-subject-resolver.mjs'

const registries = () => ({
  featureInventory: { features: [{ featureId: 'AUTH-001' }] },
  entityCatalog: { records: [{ entityId: 'ENT-USER' }] },
  entityFieldContract: { records: [
    { entityId: 'ENT-USER', fields: [{ fieldId: 'FIELD-ID' }] },
    { entityId: 'ENT-SESSION', fields: [{ fieldId: 'FIELD-ID' }] }
  ] },
  apiOperationRegistry: { records: [
    { featureId: 'AUTH-001', operationId: 'login' },
    { featureId: 'AUTH-002', operationId: 'login' }
  ] },
  dtoRegistry: { records: [{ dtoId: 'DTO-LOGIN-REQUEST' }] },
  migrationManifests: [
    { migrations: [{ migrationId: 'MIG-AUTH-001-V1' }] },
    { migrations: [{ migrationId: 'MIG-AUTH-002-V1' }] }
  ],
  // Synthetic test fixture only; this is not an admitted LuckRead persistence ID.
  persistenceIdentityRegistry: { records: [
    { persistenceId: 'PERSISTENCE-TEST-ONLY-001', resourceType: 'PERSISTENCE', authority: 'test-fixture-only', status: 'APPROVED', canonicalContractRef: 'test-fixtures/persistence-contract.json', owner: 'test', scope: 'resolver-unit-test' },
    { persistenceId: 'PERSISTENCE-TEST-ONLY-DRAFT', resourceType: 'PERSISTENCE', authority: 'test-fixture-only', status: 'DRAFT', canonicalContractRef: 'test-fixtures/draft-persistence-contract.json', owner: 'test', scope: 'resolver-unit-test' }
  ] }
})

test('resolves canonical Feature, Entity, DTO and manifest-scoped Migration IDs', () => {
  const resolver = buildEvidenceSubjectResolver(registries())
  for (const [type, id] of [
    ['FEATURE', 'AUTH-001'],
    ['ENTITY', 'ENT-USER'],
    ['DTO', 'DTO-LOGIN-REQUEST'],
    ['MIGRATION', 'MIG-AUTH-002-V1']
  ]) assert.equal(resolver.resolve(type, id).status, 'RESOLVED')
})

test('requires parent Entity context for Field and rejects a wrong parent', () => {
  const resolver = buildEvidenceSubjectResolver(registries())
  assert.equal(resolver.resolve('FIELD', 'FIELD-ID').status, 'CONTEXT_REQUIRED')
  assert.equal(resolver.resolve('FIELD', 'FIELD-ID', { entityId: 'ENT-USER' }).status, 'RESOLVED')
  assert.equal(resolver.resolve('FIELD', 'FIELD-ID', { entityId: 'ENT-MISSING' }).status, 'NOT_FOUND')
})

test('requires Feature context for API operation and resolves composite identity', () => {
  const resolver = buildEvidenceSubjectResolver(registries())
  assert.equal(resolver.resolve('API_OPERATION', 'login').status, 'CONTEXT_REQUIRED')
  assert.equal(resolver.resolve('API_OPERATION', 'login', { featureId: 'AUTH-001' }).status, 'RESOLVED')
  assert.equal(resolver.resolve('API_OPERATION', 'login', { featureId: 'AUTH-999' }).status, 'NOT_FOUND')
})

test('fails closed for missing, duplicate and unsupported subjects', () => {
  const data = registries()
  data.entityCatalog.records.push({ entityId: 'ENT-USER' })
  const resolver = buildEvidenceSubjectResolver(data)
  assert.equal(resolver.resolve('ENTITY', 'ENT-USER').status, 'AMBIGUOUS')
  assert.equal(resolver.resolve('ENTITY', 'ENT-MISSING').status, 'NOT_FOUND')
  assert.equal(resolver.resolve('PERSISTENCE', 'PERSISTENCE-TEST-ONLY-001').status, 'RESOLVED')
  assert.equal(resolver.resolve('PERSISTENCE', 'PERSISTENCE-TEST-ONLY-DRAFT').status, 'NOT_FOUND')
  assert.equal(resolver.resolve('PERSISTENCE', 'PERSISTENCE-UNKNOWN').status, 'NOT_FOUND')
  assert.equal(resolver.resolve('UNKNOWN', 'anything').status, 'UNSUPPORTED')
})

test('does not promote request/response references to DTO definitions', () => {
  const resolver = buildEvidenceSubjectResolver({
    dtoRegistry: { records: [{ requestDtoId: 'DTO-LOGIN-REQUEST', responseDtoId: 'DTO-LOGIN-RESPONSE' }] }
  })
  assert.equal(resolver.resolve('DTO', 'DTO-LOGIN-REQUEST').status, 'NOT_FOUND')
})

test('does not expose mutable references to canonical registry records', () => {
  const data = registries()
  const resolver = buildEvidenceSubjectResolver(data)
  const resolved = resolver.resolve('ENTITY', 'ENT-USER')
  assert.equal(resolved.status, 'RESOLVED')
  assert.equal(Object.isFrozen(resolved.record), true)
  assert.throws(() => { resolved.record.entityId = 'ENT-CHANGED' }, TypeError)
  assert.equal(data.entityCatalog.records[0].entityId, 'ENT-USER')
})

test('normalizes null context without throwing and remains fail-closed', () => {
  const resolver = buildEvidenceSubjectResolver(registries())
  assert.equal(resolver.resolve('FIELD', 'FIELD-ID', null).status, 'CONTEXT_REQUIRED')
  assert.equal(resolver.resolve('API_OPERATION', 'login', null).status, 'CONTEXT_REQUIRED')
})
