import fs from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { assertProductionCutoverAuthorized } from './assert-production-cutover-authorized.mjs'

function fixture(domainId = 'D1-01') {
  const databaseNames = {
    'D1-01': 'luckread',
    'D1-02': 'luckreadpro',
    'D1-03': 'luckread_governance',
    'D1-04': 'luckread_finance',
    'D1-05': 'allluck',
  }
  return {
    bootstrap: {
      domains: [{
        domainId,
        databaseName: databaseNames[domainId],
        remoteSchemaApplied: domainId !== 'D1-03',
        partialRemoteSchemaApplied: domainId === 'D1-03',
      }],
    },
    evidence: {
      businessDataImportAuthorized: false,
      domains: {
        [domainId]: {
          databaseName: databaseNames[domainId],
          schemaStatus: domainId === 'D1-03' ? 'REMOTE_PARTIAL_SCHEMA_APPLIED' : 'REMOTE_SCHEMA_APPLIED',
          businessDataImported: false,
          productionCutoverAuthorized: false,
        },
      },
    },
    authorization: {
      status: 'APPROVED_FOR_EMPTY_DATA_BASELINE_CUTOVER',
      productionCutoverAuthorized: true,
      businessDataImportRequired: false,
      legacyD1BusinessDataImportAuthorized: false,
      domains: {
        [domainId]: {
          databaseName: databaseNames[domainId],
          productionCutoverAuthorized: domainId !== 'D1-03' && domainId !== 'D1-05',
        },
      },
    },
    currentTargetAudit: {
      domains: {
        [domainId]: {
          databaseName: databaseNames[domainId],
          neonProjectId: 'project-' + domainId,
          branchId: 'branch-' + domainId,
          schemaStatus: domainId === 'D1-03' || domainId === 'D1-05' ? 'EMPTY_CURRENT_TARGET_SCHEMA_NOT_APPLIED' : 'SCHEMA_PRESENT_LEDGER_VERIFIED',
          publicBaseTables: domainId === 'D1-03' || domainId === 'D1-05' ? 0 : 1,
          migrationLedgerPresent: domainId !== 'D1-03' && domainId !== 'D1-05',
          migrationLedgerRows: domainId === 'D1-03' || domainId === 'D1-05' ? 0 : 1,
          runtimeRole: 'runtime_' + domainId,
          runtimeRoleCanLogin: true,
          runtimeRoleConnectionCheck: 'PASS',
          hyperdriveConfigId: 'hyperdrive-' + domainId,
          neonHost: 'endpoint-' + domainId + '.neon.tech',
        },
      },
    },
  }
}

test('authorizes a fully verified domain without importing legacy D1 business data', () => {
  const input = fixture('D1-01')
  assert.deepEqual(
    assertProductionCutoverAuthorized({ ...input, domainIds: ['D1-01'] }),
    [{
      domainId: 'D1-01',
      databaseName: 'luckread',
      businessDataImportRequired: false,
      businessDataImported: false,
      productionCutoverAuthorized: true,
      authorizationRef: 'contracts/database/neon-production-cutover-authorization.v1.json',
      currentTargetAuditRef: 'contracts/database/neon-five-database-current-target-audit.v1.json',
    }],
  )
})

test('rejects absent explicit empty-data-baseline production authorization', () => {
  const input = fixture()
  input.authorization.productionCutoverAuthorized = false
  assert.throws(
    () => assertProductionCutoverAuthorized({ ...input, domainIds: ['D1-01'] }),
    /Explicit empty-data-baseline production cutover authorization is absent/,
  )
})

test('rejects authorization that permits legacy D1 business-data import', () => {
  const input = fixture()
  input.authorization.legacyD1BusinessDataImportAuthorized = true
  assert.throws(
    () => assertProductionCutoverAuthorized({ ...input, domainIds: ['D1-01'] }),
    /must explicitly prohibit legacy D1 business-data import/,
  )
})

test('rejects a partial governance schema even if someone flips its domain approval', () => {
  const input = fixture('D1-03')
  input.authorization.domains['D1-03'].productionCutoverAuthorized = true
  assert.throws(
    () => assertProductionCutoverAuthorized({ ...input, domainIds: ['D1-03'] }),
    /complete remote Neon schema is not verified/,
  )
})

test('rejects analytics runtime while its domain authorization remains closed', () => {
  const input = fixture('D1-05')
  assert.throws(
    () => assertProductionCutoverAuthorized({ ...input, domainIds: ['D1-05'] }),
    /domain production cutover is not explicitly authorized/,
  )
})

test('rejects historical schema evidence when the current Neon target is empty', () => {
  const input = fixture('D1-01')
  Object.assign(input.currentTargetAudit.domains['D1-01'], {
    schemaStatus: 'EMPTY_CURRENT_TARGET_SCHEMA_NOT_APPLIED',
    publicBaseTables: 0,
    migrationLedgerPresent: false,
    migrationLedgerRows: 0,
  })
  assert.throws(
    () => assertProductionCutoverAuthorized({ ...input, domainIds: ['D1-01'] }),
    /current Neon target schema, migration ledger, runtime role or Hyperdrive identity is not verified/,
  )
})

test('rejects mismatched database identity', () => {
  const input = fixture()
  input.authorization.domains['D1-01'].databaseName = 'wrong_database'
  assert.throws(
    () => assertProductionCutoverAuthorized({ ...input, domainIds: ['D1-01'] }),
    /database identity does not match/,
  )
})

test('rejects historical evidence that claims business data was imported or cutover was previously authorized', () => {
  const input = fixture()
  input.evidence.domains['D1-01'].businessDataImported = true
  assert.throws(
    () => assertProductionCutoverAuthorized({ ...input, domainIds: ['D1-01'] }),
    /unexpected legacy business-data import state/,
  )
})

test('every Neon production deployment workflow continues to enforce the matching domain gate', () => {
  const workflows = new Map([
    ['.github/workflows/w01-payload-app-deploy.yml', 'D1-01'],
    ['.github/workflows/w02-deploy.yml', 'D1-01'],
    ['.github/workflows/w01-w02-binding-deploy.yml', 'D1-01'],
    ['.github/workflows/neon-runtime-cutover-w03.yml', 'D1-02'],
    ['.github/workflows/w03-content-runtime-deploy.yml', 'D1-02'],
    ['.github/workflows/neon-runtime-cutover-deploy.yml', 'D1-02'],
    ['.github/workflows/w06-deploy.yml', 'D1-03'],
    ['.github/workflows/w07-subscription-runtime-deploy.yml', 'D1-04'],
    ['.github/workflows/neon-runtime-cutover-w07-d101.yml', 'D1-01 D1-04'],
  ])
  for (const [path, domains] of workflows) {
    const source = fs.readFileSync(path, 'utf8')
    assert.ok(
      source.includes('node scripts/neon/assert-production-cutover-authorized.mjs ' + domains),
      path + ' must gate deployment on ' + domains,
    )
  }
  const w05 = fs.readFileSync('.github/workflows/neon-runtime-cutover-deploy.yml', 'utf8')
  assert.ok(w05.includes('node scripts/neon/assert-w05-governance-endpoint-delegation.mjs'))
  assert.ok(w05.includes('node scripts/neon/assert-production-cutover-authorized.mjs D1-02'))
  assert.ok(!w05.includes('assert-production-cutover-authorized.mjs D1-02 D1-03'))
  assert.ok(w05.includes('currentD103?.fullDomainSchemaComplete !== false'))
  assert.ok(w05.includes('currentD103?.notificationPushEndpointPresent !== true'))
  const w01 = fs.readFileSync('.github/workflows/w01-payload-app-deploy.yml', 'utf8')
  assert.ok(w01.includes('domain?.remoteSchemaApplicationEvidence?.ownerPostflight'))
  assert.ok(w01.includes("postflight?.W01?.status !== 'W01_PAYLOAD_NEON_SCHEMA_PASS'"))
  assert.ok(w01.includes("postflight?.W02?.status !== 'BETTER_AUTH_CORE_AND_ALL_CUSTOM_POSTFLIGHTS_PASS'"))
  const w02 = fs.readFileSync('.github/workflows/w02-deploy.yml', 'utf8')
  assert.ok(w02.includes('domain?.remoteSchemaApplicationEvidence?.ownerPostflight?.W02?.status'))
  assert.ok(!w02.includes('domain?.ownerPostflight?.W02?.status'))
  const coordinated = fs.readFileSync('.github/workflows/w01-w02-binding-deploy.yml', 'utf8')
  assert.ok(coordinated.includes("read('contracts/database/neon-production-cutover-authorization.v1.json')"))
  assert.ok(coordinated.includes("legacyD101?.historicalWorkerBindings?.W01 !== 'D1'"))
  assert.ok(coordinated.includes("legacyD101?.historicalWorkerBindings?.W02 !== 'D1_01'"))
  assert.ok(!coordinated.includes("read('workers/W01-payload/wrangler.jsonc')"))
  assert.ok(!coordinated.includes("read('workers/W02-identity/wrangler.jsonc')"))
  const cutoverAuthorization = JSON.parse(fs.readFileSync('contracts/database/neon-production-cutover-authorization.v1.json', 'utf8'))
  assert.deepEqual(cutoverAuthorization.domains['D1-01'].legacyD1SourceIdentity, {
    databaseName: 'luckread',
    databaseId: '2f80471e-3756-49f9-8db1-7707a433ad64',
    historicalWorkerBindings: { W01: 'D1', W02: 'D1_01' },
    purpose: 'Immutable historical source identity only; never reintroduced into Neon production Wrangler configs.',
    sourceEvidence: [
      'Historical W01 D1-01 mapping recorded in docs/change-control/CC-MAPPING-0-AUTH-002-REMOTE-EVIDENCE-AUTOMATION-2026-09-20.md',
      'Historical W02 D1-01 mapping recorded in docs/change-control/CC-MAPPING-0-AUTH-003-PHYSICAL-RUNTIME-TARGET-RECONCILIATION-2026-09-27.md',
    ],
  })
  const legacyW03 = fs.readFileSync('.github/workflows/w03-content-runtime-deploy.yml', 'utf8')
  assert.ok(legacyW03.includes("github.ref == 'refs/heads/main'"))
  assert.ok(legacyW03.includes("github.ref_protected == true"))
  assert.ok(legacyW03.includes('git merge-base --is-ancestor "$SOURCE_SHA" origin/main'))
})

test('repository contracts admit only fully verified D1-01, D1-02 and D1-04 for empty-baseline cutover', () => {
  const bootstrap = JSON.parse(fs.readFileSync('contracts/database/neon-five-domain-schema-bootstrap.v1.json', 'utf8'))
  const evidence = JSON.parse(fs.readFileSync('contracts/database/neon-five-database-remote-schema-evidence.v1.json', 'utf8'))
  const authorization = JSON.parse(fs.readFileSync('contracts/database/neon-production-cutover-authorization.v1.json', 'utf8'))
  const currentTargetAudit = JSON.parse(fs.readFileSync('contracts/database/neon-five-database-current-target-audit.v1.json', 'utf8'))
  for (const domainId of ['D1-01', 'D1-02', 'D1-04']) {
    assert.doesNotThrow(() => assertProductionCutoverAuthorized({
      bootstrap, evidence, authorization, currentTargetAudit, domainIds: [domainId],
    }), domainId + ' should pass the committed schema and authorization contracts')
  }
  for (const domainId of ['D1-03', 'D1-05']) {
    assert.throws(() => assertProductionCutoverAuthorized({
      bootstrap, evidence, authorization, currentTargetAudit, domainIds: [domainId],
    }), domainId + ' must remain blocked')
  }
})
