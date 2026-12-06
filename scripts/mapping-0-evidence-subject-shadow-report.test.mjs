import test from 'node:test'
import assert from 'node:assert/strict'
import { summarizeShadowResolution } from './mapping-0-evidence-subject-shadow-report.mjs'

test('shadow report counts statuses and preserves unresolved provenance', () => {
  const resolver = {
    resolve(type, id, context = {}) {
      if (type === 'FEATURE' && id === 'AUTH-001') return { status: 'RESOLVED' }
      if (type === 'FIELD' && context.entityId === 'ENT-USER') return { status: 'RESOLVED' }
      if (type === 'FIELD') return { status: 'CONTEXT_REQUIRED', requiredContext: 'entityId' }
      return { status: 'UNSUPPORTED' }
    },
  }
  const report = summarizeShadowResolution([
    { evidenceId: 'EVD-1', subjectType: 'FEATURE', subjectId: 'AUTH-001' },
    { evidenceId: 'EVD-2', subjectType: 'FIELD', subjectId: 'FIELD-1' },
    { evidenceId: 'EVD-3', subjectType: 'FIELD', subjectId: 'FIELD-1', subjectContext: { entityId: 'ENT-USER' } },
    { evidenceId: 'EVD-4', subjectType: 'UNKNOWN', subjectId: 'X' },
  ], resolver)
  assert.equal(report.total, 4)
  // Unresolved historical references are reported, never promoted to a gate failure.
  assert.equal(report.blocking, false)
  assert.deepEqual({ ...report.counts }, { RESOLVED: 2, CONTEXT_REQUIRED: 1, UNSUPPORTED: 1 })
  assert.equal(report.unresolved[0].evidenceId, 'EVD-2')
  assert.equal(report.unresolved[0].requiredContext, 'entityId')
  assert.equal(report.unresolved[1].evidenceId, 'EVD-4')
  assert.equal(report.unresolved[1].status, 'UNSUPPORTED')
})
