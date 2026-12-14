import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import test from 'node:test'

test('repository-wide upstream dependency governance passes', () => {
  const result = spawnSync(process.execPath, ['scripts/upstream-governance-check.mjs'], {
    encoding: 'utf8',
    timeout: 30_000,
  })
  assert.equal(
    result.status,
    0,
    [result.stdout, result.stderr].filter(Boolean).join('\n'),
  )
  assert.match(result.stdout, /Upstream dependency governance CI GREEN/)
})

test('Hyperswitch RN 0.88 source patch remains pending remediation, not approved', () => {
  const registry = JSON.parse(readFileSync('contracts/dependencies/exception-registry.v1.json', 'utf8'))
  const exception = registry.exceptions.find((item) => item.id === 'UPG-001-HYPERSWITCH-RN088')
  assert.ok(exception)
  assert.equal(exception.status, 'PENDING_REMEDIATION')
  assert.equal(exception.approval, 'NOT_GRANTED')
  assert.equal(exception.version, '1.3.6')
})
