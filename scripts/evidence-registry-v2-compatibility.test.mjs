import test from 'node:test'
import assert from 'node:assert/strict'
import { isExecutableEvidenceKind, validateEvidenceRegistryV2, validatePersistenceIdentityRegistry } from './evidence-registry-v2-compatibility.mjs'

const baseRecord = (overrides = {}) => ({
  evidenceId: 'EVD-V2-001',
  evidenceKind: 'UNIT_TEST',
  claimId: 'AUTH-001::SESSION',
  subjectType: 'FEATURE',
  subjectId: 'AUTH-001',
  source: 'Node test runner',
  sourceRef: 'scripts/example.test.mjs',
  commitSha: 'a'.repeat(40),
  timestamp: '2026-12-06T00:00:00.000Z',
  producer: 'node:test',
  result: 'PASS',
  status: 'VERIFIED',
  assertions: ['session create/read/delete behavior'],
  ...overrides,
})

const persistenceRegistry = (records) => ({\n  version: '1.0',\n  status: 'NOT_GREEN',\n  sourceOfTruth: 'contracts/persistence/persistence-identity-registry.v1.schema.json',\n  records,\n})\n\nconst registry = (records) => ({
  version: '2.0',
  status: 'NOT_GREEN',
  sourceOfTruth: 'docs/176-EVIDENCE-REGISTRY-ACCEPTANCE-TRACEABILITY-CONTRACT-v1.0.md',
  records,
})

test('accepts typed test evidence with explicit assertions', () => {
  assert.deepEqual(validateEvidenceRegistryV2(registry([baseRecord()])), { valid: true, errors: [] })
})

test('source and contract locators cannot satisfy active PASS evidence', () => {
  const result = validateEvidenceRegistryV2(registry([
    baseRecord({ evidenceKind: 'IMPLEMENTATION_SOURCE', assertions: undefined }),
  ]))
  assert.equal(result.valid, false)
  assert.ok(result.errors.some((error) => error.includes('non-executable evidence')))
  assert.equal(isExecutableEvidenceKind('IMPLEMENTATION_SOURCE'), false)
  assert.equal(isExecutableEvidenceKind('UNIT_TEST'), true)
})

test('FIELD, API_OPERATION and MIGRATION require explicit parent context', () => {
  const records = [
    baseRecord({ evidenceId: 'EVD-FIELD', subjectType: 'FIELD', subjectId: 'FIELD-1' }),
    baseRecord({ evidenceId: 'EVD-API', subjectType: 'API_OPERATION', subjectId: 'login' }),
    baseRecord({ evidenceId: 'EVD-MIG', subjectType: 'MIGRATION', subjectId: 'MIG-1' }),
  ]
  const result = validateEvidenceRegistryV2(registry(records))
  assert.equal(result.valid, false)
  assert.ok(result.errors.some((error) => error.includes('FIELD requires')))
  assert.ok(result.errors.some((error) => error.includes('API_OPERATION requires')))
  assert.ok(result.errors.some((error) => error.includes('MIGRATION requires')))
})

test('PERSISTENCE requires a separately approved canonical identity', () => {
  const record = baseRecord({
    subjectType: 'PERSISTENCE',
    subjectId: 'PERSISTENCE-AUTH-SESSION',
    subjectContext: { persistenceId: 'PERSISTENCE-AUTH-SESSION' },
  })
  assert.equal(validateEvidenceRegistryV2(registry([record])).valid, false)
  const identities = { records: [{ persistenceId: 'PERSISTENCE-AUTH-SESSION', status: 'APPROVED' }] }
  assert.deepEqual(validateEvidenceRegistryV2(registry([record]), identities), { valid: true, errors: [] })
})

test('PERSISTENCE rejects mismatched and unapproved identities', () => {
  const record = baseRecord({
    subjectType: 'PERSISTENCE',
    subjectId: 'PERSISTENCE-OTHER',
    subjectContext: { persistenceId: 'PERSISTENCE-AUTH-SESSION' },
  })
  const identities = persistenceRegistry([{ persistenceId: 'PERSISTENCE-TEST-ONLY-001', resourceType: 'PERSISTENCE', authority: 'test-fixture-only', canonicalContractRef: 'test-fixtures/persistence-contract.json', owner: 'test', scope: 'unit-test', status: 'DRAFT' }])
  const result = validateEvidenceRegistryV2(registry([record]), identities)
  assert.equal(result.valid, false)
  assert.ok(result.errors.some((error) => error.includes('subjectId must equal')))
  assert.ok(result.errors.some((error) => error.includes('not canonically APPROVED')))
})

test('runtime evidence requires environment and assertions', () => {
  const result = validateEvidenceRegistryV2(registry([
    baseRecord({ evidenceKind: 'CI_RUN', assertions: undefined }),
  ]))
  assert.equal(result.valid, false)
  assert.ok(result.errors.some((error) => error.includes('requires environment')))
  assert.ok(result.errors.some((error) => error.includes('requires explicit assertions')))
})

test('rejects duplicate evidence IDs and malformed commit hashes', () => {
  const result = validateEvidenceRegistryV2(registry([
    baseRecord(),
    baseRecord({ commitSha: 'not-a-sha' }),
  ]))
  assert.equal(result.valid, false)
  assert.ok(result.errors.some((error) => error.includes('duplicate evidenceId')))
  assert.ok(result.errors.some((error) => error.includes('commitSha')))
})

test('empty persistence identity registry remains explicitly NOT_GREEN', () => {
  assert.deepEqual(validatePersistenceIdentityRegistry({
    version: '1.0',
    status: 'NOT_GREEN',
    sourceOfTruth: 'contracts/persistence/persistence-identity-registry.v1.schema.json',
    records: [],
  }), { valid: true, errors: [] })
  assert.equal(validatePersistenceIdentityRegistry({
    version: '1.0',
    status: 'GREEN',
    sourceOfTruth: 'contracts/persistence/persistence-identity-registry.v1.schema.json',
    records: [],
  }).valid, false)
})

test('persistence identity registry rejects duplicate IDs and incomplete approved records', () => {
  const identity = {
    persistenceId: 'PERSISTENCE-TEST-ONLY-001',
    resourceType: 'PERSISTENCE',
    authority: 'test-fixture-only',
    canonicalContractRef: 'test-fixtures/persistence-contract.json',
    owner: 'test',
    scope: 'unit-test',
    status: 'APPROVED',
  }
  const result = validatePersistenceIdentityRegistry({
    version: '1.0',
    status: 'NOT_GREEN',
    sourceOfTruth: 'contracts/persistence/persistence-identity-registry.v1.schema.json',
    records: [identity, { ...identity }],
  })
  assert.equal(result.valid, false)
  assert.ok(result.errors.some((error) => error.includes('duplicate persistenceId')))
  const incomplete = validatePersistenceIdentityRegistry({
    version: '1.0',
    status: 'NOT_GREEN',
    sourceOfTruth: 'contracts/persistence/persistence-identity-registry.v1.schema.json',
    records: [{ ...identity, authority: '' }],
  })
  assert.equal(incomplete.valid, false)
  assert.ok(incomplete.errors.some((error) => error.includes('authority is required')))
})
