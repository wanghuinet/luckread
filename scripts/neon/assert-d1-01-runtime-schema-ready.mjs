import fs from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

const REQUIRED_W02_COLUMNS = ['redirect_eligible']
const REQUIRED_W01_COLUMNS = ['fencing_generation', 'fencing_token', 'lease_expires_at']

export function evaluateD101RuntimeReadiness({ manifest, audit, owners = ['W02'] }) {
  const errors = []
  const domain = audit?.domains?.['D1-01']
  const entries = manifest?.entries
  if (manifest?.domainId !== 'D1-01' || manifest?.databaseName !== 'luckread' || !Array.isArray(entries)) {
    errors.push('D1-01 migration manifest identity or entries are invalid')
    return { ready: false, errors }
  }
  if (!Array.isArray(owners) || owners.length === 0 || owners.some((owner) => !['W01', 'W02'].includes(owner))) {
    errors.push('runtime readiness owner scope must be W01, W02, or both')
    return { ready: false, errors }
  }
  if (!domain || domain.databaseName !== 'luckread' || domain.schemaStatus !== 'SCHEMA_PRESENT_LEDGER_VERIFIED') {
    errors.push('current D1-01 Neon target identity/schema evidence is missing')
    return { ready: false, errors }
  }

  const expectedIds = entries.map((entry) => entry.migrationId)
  const duplicateIds = expectedIds.filter((id, index) => expectedIds.indexOf(id) !== index)
  if (duplicateIds.length) errors.push('D1-01 manifest contains duplicate migration IDs: ' + [...new Set(duplicateIds)].join(', '))
  const expectedByOwner = Object.fromEntries(['W01', 'W02', 'W07', 'W08'].map((owner) => [
    owner, entries.filter((entry) => entry.ownerWorker === owner).length,
  ]))
  if (domain.migrationManifestEntries !== entries.length) {
    errors.push('current-target audit manifest entry count does not match the committed D1-01 manifest')
  }
  if (domain.migrationLedgerRows !== entries.length) {
    errors.push('D1-01 production migration ledger is incomplete: expected ' + entries.length + ', observed ' + domain.migrationLedgerRows)
  }
  for (const owner of ['W01', 'W02', 'W07', 'W08']) {
    if (domain.ownerMigrationRows?.[owner] !== expectedByOwner[owner]) {
      errors.push(owner + ' production migration ledger count does not match its committed manifest entries')
    }
  }
  if (!Array.isArray(domain.missingManifestMigrations) || domain.missingManifestMigrations.length !== 0) {
    errors.push('D1-01 production ledger still has unapplied manifest migrations: ' +
      (Array.isArray(domain.missingManifestMigrations) ? domain.missingManifestMigrations.join(', ') : 'missing exact-ID reconciliation'))
  }
  const maximumAppliedOrder = domain.maximumAppliedMigrationOrder
  const missingOrders = domain.missingManifestMigrationOrders
  if (!Number.isSafeInteger(maximumAppliedOrder) || !missingOrders || typeof missingOrders !== 'object') {
    errors.push('D1-01 append-only migration order evidence is missing')
  } else {
    for (const migrationId of domain.missingManifestMigrations || []) {
      const order = missingOrders[migrationId]
      const manifestEntry = entries.find((entry) => entry.migrationId === migrationId)
      if (!Number.isSafeInteger(order) || order <= maximumAppliedOrder || manifestEntry?.order !== order) {
        errors.push('unapplied migration must append after applied ledger maximum ' + maximumAppliedOrder + ': ' + migrationId)
      }
    }
  }

  if (owners.includes('W02')) {
    const schema = domain.w02RuntimeSchema
    if (schema?.table !== 'public.auth_username_change_state' ||
        !REQUIRED_W02_COLUMNS.every((column) => schema.presentColumns?.includes(column)) ||
        (schema.missingColumns || []).length !== 0) {
      errors.push('W02 runtime schema is missing auth_username_change_state.redirect_eligible')
    }
  }
  if (owners.includes('W01')) {
    const schema = domain.w01RuntimeSchema
    if (schema?.table !== 'public.auth_registration_envelopes' ||
        !REQUIRED_W01_COLUMNS.every((column) => schema.presentColumns?.includes(column)) ||
        (schema.missingColumns || []).length !== 0) {
      errors.push('W01 runtime schema is missing AUTH-001 stale-reservation lease fencing columns')
    }
  }
  return {
    ready: errors.length === 0,
    errors,
    expectedMigrationRows: entries.length,
    expectedOwnerRows: expectedByOwner,
    owners,
  }
}

function main() {
  const ownersArg = process.argv[2] || 'W02'
  const owners = ownersArg === 'W01_W02' ? ['W01', 'W02'] : [ownersArg]
  const root = process.cwd()
  const manifest = JSON.parse(fs.readFileSync(resolve(root, 'contracts/database/neon-d1-01-migration-manifest.v1.json'), 'utf8'))
  const audit = JSON.parse(fs.readFileSync(resolve(root, 'contracts/database/neon-five-database-current-target-audit.v1.json'), 'utf8'))
  const result = evaluateD101RuntimeReadiness({ manifest, audit, owners })
  if (!result.ready) {
    for (const error of result.errors) process.stderr.write('BLOCKED: ' + error + String.fromCharCode(10))
    process.exitCode = 1
    return
  }
  process.stdout.write(JSON.stringify({ D1_01_RUNTIME_SCHEMA: 'READY', ...result }) + String.fromCharCode(10))
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main()
