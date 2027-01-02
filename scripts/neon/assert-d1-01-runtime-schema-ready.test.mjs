import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { evaluateD101RuntimeReadiness } from './assert-d1-01-runtime-schema-ready.mjs'

const manifest = JSON.parse(fs.readFileSync('contracts/database/neon-d1-01-migration-manifest.v1.json', 'utf8'))
const currentAudit = JSON.parse(fs.readFileSync('contracts/database/neon-five-database-current-target-audit.v1.json', 'utf8'))

function readyAudit(throughOrder = Math.max(...manifest.entries.map((entry) => entry.order))) {
  const applied = manifest.entries.filter((entry) => entry.order <= throughOrder)
  const deferred = manifest.entries.filter((entry) => entry.order > throughOrder)
  const expectedByOwner = Object.fromEntries(['W01', 'W02', 'W07', 'W08'].map((owner) => [
    owner, applied.filter((entry) => entry.ownerWorker === owner).length,
  ]))
  return {
    domains: {
      'D1-01': {
        databaseName: 'luckread',
        schemaStatus: 'SCHEMA_PRESENT_LEDGER_VERIFIED',
        migrationManifestEntries: manifest.entries.length,
        migrationLedgerRows: applied.length,
        maximumAppliedMigrationOrder: Math.max(...applied.map((entry) => entry.order)),
        missingManifestMigrationOrders: Object.fromEntries(deferred.map((entry) => [entry.migrationId, entry.order])),
        ownerMigrationRows: expectedByOwner,
        missingManifestMigrations: deferred.map((entry) => entry.migrationId),
        w02RuntimeSchema: {
          table: 'public.auth_username_change_state',
          presentColumns: ['redirect_eligible'],
          missingColumns: [],
        },
        registrationRuntimeSchema: {
          developerAppsTablePresent: throughOrder >= 840,
          loginAccountSprayBudgetTablePresent: throughOrder >= 850,
          registrationRuntimeDmlGrantsPresent: throughOrder >= 855,
          registrationRuntimeDeleteDenied: throughOrder >= 855,
          emailVerificationBudgetDmlAndRetentionPresent: throughOrder >= 855,
          lifecycleActionsTablePresent: throughOrder >= 870,
          lifecycleActionsDeleteDenied: throughOrder >= 870,
        },
      },
    },
  }
}

const order840 = manifest.entries.find((entry) => entry.order === 840)
const order850 = manifest.entries.find((entry) => entry.order === 850)
const order855 = manifest.entries.find((entry) => entry.order === 855)
const order860 = manifest.entries.find((entry) => entry.order === 860)
const order870 = manifest.entries.find((entry) => entry.order === 870)
const order880 = manifest.entries.find((entry) => entry.order === 880)
const order890 = manifest.entries.find((entry) => entry.order === 890)
assert.ok(order840 && order850 && order855 && order860 && order870 && order880 && order890, 'the applied prefix and deferred order-880/890 migrations must remain in the manifest')

test('current production evidence admits the fully applied prefix through order 870', () => {
  const result = evaluateD101RuntimeReadiness({ manifest, audit: currentAudit, owners: ['W02'], throughOrder: 870 })
  assert.equal(result.ready, true, result.errors.join('; '))
  assert.equal(result.expectedMigrationRows, 41)
  assert.deepEqual(result.expectedOwnerRows, { W01: 2, W02: 21, W07: 14, W08: 4 })
  assert.deepEqual(result.deferredMigrationIds, [order880.migrationId, order890.migrationId])
})

test('rejects an unapplied migration ordered before the applied ledger maximum', () => {
  const audit = readyAudit(850)
  audit.domains['D1-01'].missingManifestMigrations.push(order850.migrationId)
  audit.domains['D1-01'].missingManifestMigrationOrders[order850.migrationId] = 615
  const result = evaluateD101RuntimeReadiness({ manifest, audit, owners: ['W02'], throughOrder: 850 })
  assert.equal(result.ready, false)
  assert.ok(result.errors.some((error) => error.includes('required prefix migrations')))
  assert.ok(result.errors.some((error) => error.includes('must append after applied ledger maximum 850')))
})

test('admits the applied registration prefix through 860 while deferring lifecycle persistence order 870', () => {
  const result = evaluateD101RuntimeReadiness({ manifest, audit: readyAudit(860), owners: ['W02'], throughOrder: 860 })
  assert.equal(result.ready, true, result.errors.join('; '))
  assert.equal(result.expectedMigrationRows, 40)
  assert.deepEqual(result.deferredMigrationIds, [order870.migrationId, order880.migrationId, order890.migrationId])
})

test('blocks runtime deployment until order 840, 850 and registration grants order 855 are applied', () => {
  const audit = readyAudit(830)
  const result = evaluateD101RuntimeReadiness({ manifest, audit, owners: ['W02'], throughOrder: 855 })
  assert.equal(result.ready, false)
  assert.ok(result.errors.some((error) => error.includes('expected 39, observed 36')))
  assert.ok(result.errors.some((error) => error.includes(order840.migrationId)))
  assert.ok(result.errors.some((error) => error.includes(order850.migrationId)))
  assert.ok(result.errors.some((error) => error.includes(order855.migrationId)))
})

test('rejects a deployment audit if deferred lifecycle order 870 has already been applied', () => {
  const result = evaluateD101RuntimeReadiness({ manifest, audit: readyAudit(870), owners: ['W02'], throughOrder: 860 })
  assert.equal(result.ready, false)
  assert.ok(result.errors.some((error) => error.includes('applied migration prefix must end at order 860')))
  assert.ok(result.errors.some((error) => error.includes('deferred manifest suffix')))
})

test('default full-manifest mode requires all 43 migrations including deferred orders 880 and 890', () => {
  const result = evaluateD101RuntimeReadiness({ manifest, audit: readyAudit(850), owners: ['W02'] })
  assert.equal(result.ready, false)
  assert.ok(result.errors.some((error) => error.includes('expected 43, observed 38')))
})

test('admits coordinated W01/W02 deployment from the applied registration prefix after order 860 retirement', () => {
  const result = evaluateD101RuntimeReadiness({ manifest, audit: readyAudit(860), owners: ['W01', 'W02'], throughOrder: 860 })
  assert.equal(result.ready, true, result.errors.join('; '))
})

test('rejects W02 runtime readiness when order 840 is ledgered but developer_apps is absent', () => {
  const audit = readyAudit(850)
  audit.domains['D1-01'].registrationRuntimeSchema.developerAppsTablePresent = false
  const result = evaluateD101RuntimeReadiness({ manifest, audit, owners: ['W02'], throughOrder: 850 })
  assert.equal(result.ready, false)
  assert.ok(result.errors.some((error) => error.includes('public.developer_apps')))
})

test('rejects W02 runtime readiness when order 850 is ledgered but login spray budget table is absent', () => {
  const audit = readyAudit(850)
  audit.domains['D1-01'].registrationRuntimeSchema.loginAccountSprayBudgetTablePresent = false
  const result = evaluateD101RuntimeReadiness({ manifest, audit, owners: ['W02'], throughOrder: 850 })
  assert.equal(result.ready, false)
  assert.ok(result.errors.some((error) => error.includes('public.auth_login_account_spray_budgets')))
})

test('rejects W02 runtime readiness when order 855 is ledgered but registration DML grants are absent', () => {
  const audit = readyAudit(855)
  audit.domains['D1-01'].registrationRuntimeSchema.registrationRuntimeDmlGrantsPresent = false
  const result = evaluateD101RuntimeReadiness({ manifest, audit, owners: ['W02'], throughOrder: 855 })
  assert.equal(result.ready, false)
  assert.ok(result.errors.some((error) => error.includes('registration runtime INSERT/UPDATE and row-lock privileges')))
})

test('rejects W02 runtime readiness when registration DELETE remains granted', () => {
  const audit = readyAudit(855)
  audit.domains['D1-01'].registrationRuntimeSchema.registrationRuntimeDeleteDenied = false
  const result = evaluateD101RuntimeReadiness({ manifest, audit, owners: ['W02'], throughOrder: 855 })
  assert.equal(result.ready, false)
  assert.ok(result.errors.some((error) => error.includes('registration runtime DELETE denial')))
})

test('rejects W02 runtime readiness when email verification budget DML and retention privileges are absent', () => {
  const audit = readyAudit(855)
  audit.domains['D1-01'].registrationRuntimeSchema.emailVerificationBudgetDmlAndRetentionPresent = false
  const result = evaluateD101RuntimeReadiness({ manifest, audit, owners: ['W02'], throughOrder: 855 })
  assert.equal(result.ready, false)
  assert.ok(result.errors.some((error) => error.includes('email verification budget INSERT/UPDATE and 30-day retention DELETE privileges')))
})

test('rejects W02 when the reviewed prefix is complete but redirect_eligible is absent', () => {
  const audit = readyAudit(850)
  audit.domains['D1-01'].w02RuntimeSchema.presentColumns = []
  audit.domains['D1-01'].w02RuntimeSchema.missingColumns = ['redirect_eligible']
  const result = evaluateD101RuntimeReadiness({ manifest, audit, owners: ['W02'], throughOrder: 850 })
  assert.equal(result.ready, false)
  assert.ok(result.errors.some((error) => error.includes('redirect_eligible')))
})

test('requires the canonical W02 runtime schema for coordinated W01/W02 deployment', () => {
  const audit = readyAudit(850)
  audit.domains['D1-01'].w02RuntimeSchema.presentColumns = []
  audit.domains['D1-01'].w02RuntimeSchema.missingColumns = ['redirect_eligible']
  const result = evaluateD101RuntimeReadiness({ manifest, audit, owners: ['W01', 'W02'], throughOrder: 850 })
  assert.equal(result.ready, false)
  assert.ok(result.errors.some((error) => error.includes('W02 runtime schema')))
})

test('D1-01 production runtime deployment workflows require their stage-specific reviewed schema prefixes', () => {
  const cases = [
    ['.github/workflows/w02-deploy.yml', 'node scripts/neon/assert-d1-01-runtime-schema-ready.mjs W02 870'],
    ['.github/workflows/w01-payload-app-deploy.yml', 'node scripts/neon/assert-d1-01-runtime-schema-ready.mjs W01_W02 870'],
    ['.github/workflows/w01-w02-binding-deploy.yml', 'node scripts/neon/assert-d1-01-runtime-schema-ready.mjs W01_W02 870'],
  ]
  for (const [workflowPath, command] of cases) {
    assert.ok(fs.readFileSync(workflowPath, 'utf8').includes(command), workflowPath + ' must execute ' + command)
  }
})


test('rejects W02 runtime readiness when order 870 is ledgered but lifecycle actions table is absent', () => {
  const audit = readyAudit(870)
  audit.domains['D1-01'].registrationRuntimeSchema.lifecycleActionsTablePresent = false
  const result = evaluateD101RuntimeReadiness({ manifest, audit, owners: ['W02'], throughOrder: 870 })
  assert.equal(result.ready, false)
  assert.ok(result.errors.some((error) => error.includes('public.auth_unverified_registration_lifecycle_actions')))
})


test('rejects W02 runtime readiness when lifecycle actions grants include DELETE', () => {
  const audit = readyAudit(870)
  audit.domains['D1-01'].registrationRuntimeSchema.lifecycleActionsDeleteDenied = false
  const result = evaluateD101RuntimeReadiness({ manifest, audit, owners: ['W02'], throughOrder: 870 })
  assert.equal(result.ready, false)
  assert.ok(result.errors.some((error) => error.includes('DELETE denial')))
})


test('current production audit records read-only order-870 lifecycle evidence and least-privilege grants', () => {
  const d1 = currentAudit.domains['D1-01']
  const evidence = currentAudit.currentEvidence
  assert.equal(currentAudit.status, 'READ_ONLY_CURRENT_TARGET_AUDIT_PASS_D1_01_RUNTIME_PREFIX_870')
  assert.equal(d1.neonProjectId, evidence.projectId)
  assert.equal(d1.branchId, evidence.branchId)
  assert.equal(d1.databaseName, evidence.databaseName)
  assert.equal(d1.migrationManifestEntries, 43)
  assert.equal(d1.migrationLedgerRows, 41)
  assert.equal(d1.maximumAppliedMigrationOrder, 870)
  assert.deepEqual(d1.ownerMigrationRows, { W01: 2, W02: 21, W07: 14, W08: 4 })
  assert.deepEqual(d1.missingManifestMigrations, [order880.migrationId, order890.migrationId])
  assert.deepEqual(d1.missingManifestMigrationOrders, { [order880.migrationId]: 880, [order890.migrationId]: 890 })
  assert.equal(d1.registrationRuntimeSchema.lifecycleActionsTablePresent, true)
  assert.equal(d1.registrationRuntimeSchema.lifecycleActionsDeleteDenied, true)
  assert.equal(evidence.exactLifecycleMigrationId, order870.migrationId)
  assert.equal(evidence.lifecycleActionsTableRows, 0)
  assert.deepEqual(evidence.lifecycleActionsRuntimePrivileges, {
    select: true, insert: true, update: true, delete: false,
  })
  assert.deepEqual(evidence.deferredManifestSuffix, [order880.migrationId, order890.migrationId])
  assert.equal(evidence.ddlExecuted, false)
  assert.equal(evidence.businessDataRead, false)
  assert.equal(evidence.businessDataWritten, false)
  assert.equal(evidence.legacyD1Touched, false)
})
