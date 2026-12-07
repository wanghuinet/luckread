import test from 'node:test'
import assert from 'node:assert/strict'
import { validateEvidenceRegistries } from './mapping-0-evidence-registry-admission.mjs'

const persistence = {
  version: '1.0',
  status: 'NOT_GREEN',
  sourceOfTruth: 'contracts/persistence/persistence-identity-registry.v1.schema.json',
  records: [],
}
const v1 = { version: '1.0', status: 'NOT_GREEN', records: [{ evidenceId: 'LEGACY-001' }] }
const v2 = {
  version: '2.0',
  status: 'NOT_GREEN',
  sourceOfTruth: 'docs/176-EVIDENCE-REGISTRY-ACCEPTANCE-TRACEABILITY-CONTRACT-v1.0.md',
  records: [],
}

test('validates v2 separately while preserving the v1 registry', () => {
  assert.deepEqual(validateEvidenceRegistries({ v1, v2, persistence }), { valid: true, errors: [] })
  assert.equal(v1.version, '1.0')
  assert.equal(v1.records[0].evidenceId, 'LEGACY-001')
})

test('fails closed for executable v2 evidence missing provenance and assertion outputs', () => {
  const invalidV2 = { ...v2, records: [{
    evidenceId: 'EVD-INVALID', evidenceKind: 'UNIT_TEST', claimId: 'AUTH-001::SESSION',
    subjectType: 'FEATURE', subjectId: 'AUTH-001', source: 'Node test',
    sourceRef: 'scripts/example.test.mjs', commitSha: 'a'.repeat(40),
    timestamp: '2026-12-06T00:00:00.000Z', producer: 'node:test',
    result: 'PASS', status: 'VERIFIED', assertions: ['session works'],
  }] }
  const result = validateEvidenceRegistries({ v1, v2: invalidV2, persistence })
  assert.equal(result.valid, false)
  assert.ok(result.errors.some((error) => error.includes('provenance is required')))
  assert.ok(result.errors.some((error) => error.includes('assertionEvidence')))
})

test('rejects malformed v1 input without attempting a migration', () => {
  const result = validateEvidenceRegistries({ v1: { version: '2.0', records: [] }, v2, persistence })
  assert.equal(result.valid, false)
  assert.ok(result.errors.some((error) => error.includes('legacy registry must remain version 1.0')))
})
