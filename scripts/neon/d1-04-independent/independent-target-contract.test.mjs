import test from 'node:test'
import assert from 'node:assert/strict'
import {
  readFinanceTargetContract,
  validateFinanceIndependentTarget,
  validateFinanceIsolatedConnectionString,
  hardenFinanceConnectionString,
} from './independent-target-contract.mjs'

const contract = readFinanceTargetContract()
const host = contract.neon.directHost
const url = (suffix = '') =>
  'postgresql://luckread_finance_migrator:test-only@' + host +
  '/luckread_finance?sslmode=require&channel_binding=require' + suffix

test('pins the new independent Finance Neon project and the complete D1-04 migration contract', () => {
  assert.deepEqual(validateFinanceIndependentTarget(contract), { valid: true, errors: [] })
  assert.equal(contract.neon.projectId, 'spring-grass-29936332')
  assert.equal(contract.neon.branchId, 'br-solitary-voice-bi5hwp33')
  assert.equal(contract.schemaSource.expectedMigrationCount, 12)
  assert.equal(contract.schemaSource.runner, 'scripts/neon/d1-04-independent/independent-finance-schema-runner.mjs')
  assert.equal(contract.status, 'INDEPENDENT_RUNNER_AND_POSTGRES18_REHEARSAL_PASSED_REMOTE_REVIEW_PENDING')
  assert.equal(contract.neon.schemaMigrationRole, 'luckread_finance_migrator')
  assert.equal(contract.releaseGates.manualApplyWorkflow, '.github/workflows/neon-finance-independent-schema-apply.yml')
  assert.equal(contract.releaseGates.remoteApplyRequiresUserDispatch, true)
  assert.equal(contract.schemaSource.expectedCatalog.tables, 29)
  assert.equal(contract.schemaSource.expectedCatalog.businessRows, 0)
})

test('fails closed on project, branch, host, migration and authorization drift', () => {
  for (const mutated of [
    { ...contract, neon: { ...contract.neon, projectId: 'wrong-project' } },
    { ...contract, neon: { ...contract.neon, branchId: 'wrong-branch' } },
    { ...contract, neon: { ...contract.neon, poolerHost: 'wrong.example' } },
    { ...contract, schemaSource: { ...contract.schemaSource, expectedMigrationCount: 6 } },
    { ...contract, releaseGates: { ...contract.releaseGates, runtimeBindingsMayChange: true } },
    { ...contract, preflight: { ...contract.preflight, productionCutoverAuthorized: true } },
    { ...contract, preflight: { ...contract.preflight, schemaMigrationRoleLeastPrivilegeVerified: false } },
  ]) assert.equal(validateFinanceIndependentTarget(mutated).valid, false)
})

test('accepts only the independent Finance direct migration endpoint, exact database, TLS and channel binding', () => {
  const result = validateFinanceIsolatedConnectionString(url(), contract)
  assert.equal(result.valid, true)
  assert.equal(result.parsed.hostname, host)
  assert.equal(validateFinanceIsolatedConnectionString(url('&application_name=luckread'), contract).valid, true)
})

test('rejects shared endpoint, wrong database, missing credentials and unsafe TLS', () => {
  assert.equal(validateFinanceIsolatedConnectionString('', contract).valid, false)
  assert.equal(validateFinanceIsolatedConnectionString(url().replace(host, contract.neon.poolerHost), contract).valid, false)
  assert.equal(validateFinanceIsolatedConnectionString(url().replace('/luckread_finance?', '/luckread?'), contract).valid, false)
  assert.equal(validateFinanceIsolatedConnectionString(url().replace('sslmode=require', 'sslmode=disable'), contract).valid, false)
  assert.equal(validateFinanceIsolatedConnectionString(url().replace('channel_binding=require', 'channel_binding=prefer'), contract).valid, false)
  assert.equal(validateFinanceIsolatedConnectionString(url().replace('luckread_finance_migrator:test-only@', 'luckread_finance_runtime:test-only@'), contract).valid, false)
  assert.equal(validateFinanceIsolatedConnectionString(url().replace('luckread_finance_migrator:test-only@', '@'), contract).valid, false)
})

test('hardens connection URL to full hostname verification and required channel binding', () => {
  const hardened = new URL(hardenFinanceConnectionString(url()))
  assert.equal(hardened.searchParams.get('sslmode'), 'verify-full')
  assert.equal(hardened.searchParams.get('channel_binding'), 'require')
  assert.equal(hardened.hostname, host)
  assert.equal(hardened.pathname, '/luckread_finance')
})
