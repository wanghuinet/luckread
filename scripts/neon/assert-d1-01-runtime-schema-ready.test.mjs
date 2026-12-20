import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { evaluateD101RuntimeReadiness } from './assert-d1-01-runtime-schema-ready.mjs'

const manifest = JSON.parse(fs.readFileSync('contracts/database/neon-d1-01-migration-manifest.v1.json', 'utf8'))
const currentAudit = JSON.parse(fs.readFileSync('contracts/database/neon-five-database-current-target-audit.v1.json', 'utf8'))

function readyAudit() {
  const expectedByOwner = Object.fromEntries(['W01', 'W02', 'W07', 'W08'].map((owner) => [
    owner, manifest.entries.filter((entry) => entry.ownerWorker === owner).length,
  ]))
  const ids = manifest.entries.map((entry) => entry.migrationId)
  return {
    domains: {
      'D1-01': {
        databaseName: 'luckread',
        schemaStatus: 'SCHEMA_PRESENT_LEDGER_VERIFIED',
        migrationManifestEntries: manifest.entries.length,
        migrationLedgerRows: manifest.entries.length,
        maximumAppliedMigrationOrder: Math.max(...manifest.entries.map((entry) => entry.order)),
        missingManifestMigrationOrders: {},
        ownerMigrationRows: expectedByOwner,
        missingManifestMigrations: [],
        w02RuntimeSchema: {
          table: 'public.auth_username_change_state',
          presentColumns: ['redirect_eligible'],
          missingColumns: [],
        },
        w01RuntimeSchema: {
          table: 'public.auth_registration_envelopes',
          presentColumns: ['fencing_generation', 'fencing_token', 'lease_expires_at'],
          missingColumns: [],
        },
      },
    },
  }
}

test('current production evidence fails closed while the DeveloperApp migration remains unapplied', () => {
  const result = evaluateD101RuntimeReadiness({ manifest, audit: currentAudit, owners: ['W02'] })
  assert.equal(result.ready, false)
  assert.ok(result.errors.some((error) => error.includes('expected 38, observed 31')))
  assert.ok(result.errors.some((error) => error.includes('D1-01 production ledger still has unapplied manifest migrations')))
  assert.ok(result.errors.some((error) => error.includes('W02 runtime schema is missing')))
  assert.ok(result.errors.some((error) => error.includes('unapplied manifest migrations')))
})

test('rejects an unapplied migration ordered before the already-applied ledger maximum', () => {
  const audit = structuredClone(currentAudit)
  audit.domains['D1-01'].missingManifestMigrationOrders['D1-01-W02-0011_AUTH_USERNAME_REDIRECT_ELIGIBILITY'] = 615
  const result = evaluateD101RuntimeReadiness({ manifest, audit, owners: ['W02'] })
  assert.equal(result.ready, false)
  assert.ok(result.errors.some((error) => error.includes('must append after applied ledger maximum 770')))
})

test('admits W02 only when the complete manifest and redirect eligibility column are verified', () => {
  const result = evaluateD101RuntimeReadiness({ manifest, audit: readyAudit(), owners: ['W02'] })
  assert.equal(result.ready, true, result.errors.join('; '))
})

test('admits W01 only when the complete manifest and stale-reservation fencing columns are verified', () => {
  const result = evaluateD101RuntimeReadiness({ manifest, audit: readyAudit(), owners: ['W01'] })
  assert.equal(result.ready, true, result.errors.join('; '))
})

test('rejects W02 when the migration ledger is complete but redirect_eligible is absent', () => {
  const audit = readyAudit()
  audit.domains['D1-01'].w02RuntimeSchema.presentColumns = []
  audit.domains['D1-01'].w02RuntimeSchema.missingColumns = ['redirect_eligible']
  const result = evaluateD101RuntimeReadiness({ manifest, audit, owners: ['W02'] })
  assert.equal(result.ready, false)
  assert.ok(result.errors.some((error) => error.includes('redirect_eligible')))
})

test('rejects W01 when the migration ledger is complete but lease fencing columns are absent', () => {
  const audit = readyAudit()
  audit.domains['D1-01'].w01RuntimeSchema.presentColumns = []
  audit.domains['D1-01'].w01RuntimeSchema.missingColumns = ['fencing_generation', 'fencing_token', 'lease_expires_at']
  const result = evaluateD101RuntimeReadiness({ manifest, audit, owners: ['W01'] })
  assert.equal(result.ready, false)
  assert.ok(result.errors.some((error) => error.includes('stale-reservation lease fencing')))
})

test('requires both W01 and W02 schema readiness for the coordinated binding deployment', () => {
  const audit = readyAudit()
  audit.domains['D1-01'].w01RuntimeSchema.presentColumns = []
  const result = evaluateD101RuntimeReadiness({ manifest, audit, owners: ['W01', 'W02'] })
  assert.equal(result.ready, false)
  assert.ok(result.errors.some((error) => error.includes('W01 runtime schema')))
})

test('all D1-01 production runtime deployment workflows execute the matching readiness gate', () => {
  const cases = [
    ['.github/workflows/w02-deploy.yml', 'node scripts/neon/assert-d1-01-runtime-schema-ready.mjs W02'],
    ['.github/workflows/w01-payload-app-deploy.yml', 'node scripts/neon/assert-d1-01-runtime-schema-ready.mjs W01'],
    ['.github/workflows/w01-w02-binding-deploy.yml', 'node scripts/neon/assert-d1-01-runtime-schema-ready.mjs W01_W02'],
  ]
  for (const [path, command] of cases) {
    assert.ok(fs.readFileSync(path, 'utf8').includes(command), path + ' must execute ' + command)
  }
})
