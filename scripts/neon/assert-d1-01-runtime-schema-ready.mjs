import fs from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

const REQUIRED_W02_COLUMNS = ['redirect_eligible']
const REQUIRED_W02_TABLES_BY_ORDER = [
  { throughOrder: 840, field: 'developerAppsTablePresent', table: 'public.developer_apps' },
  { throughOrder: 850, field: 'loginAccountSprayBudgetTablePresent', table: 'public.auth_login_account_spray_budgets' },
  { throughOrder: 855, field: 'registrationRuntimeDmlGrantsPresent', table: 'W02 registration runtime INSERT/UPDATE and row-lock privileges' },
  { throughOrder: 855, field: 'registrationRuntimeDeleteDenied', table: 'W02 registration runtime DELETE denial' },
  { throughOrder: 855, field: 'emailVerificationBudgetDmlAndRetentionPresent', table: 'email verification budget INSERT/UPDATE and 30-day retention DELETE privileges' },
  { throughOrder: 870, field: 'lifecycleActionsTablePresent', table: 'public.auth_unverified_registration_lifecycle_actions' },
  { throughOrder: 870, field: 'lifecycleActionsDeleteDenied', table: 'public.auth_unverified_registration_lifecycle_actions DELETE denial' },
]

export function evaluateD101RuntimeReadiness({
  manifest,
  audit,
  owners = ['W02'],
  throughOrder = Number.MAX_SAFE_INTEGER,
}) {
  const errors = []
  const domain = audit?.domains?.['D1-01']
  const entries = manifest?.entries
  if (manifest?.domainId !== 'D1-01' || manifest?.databaseName !== 'luckread' || !Array.isArray(entries)) {
    errors.push('D1-01 migration manifest identity or entries are invalid')
    return { ready: false, errors }
  }
  if (!Number.isSafeInteger(throughOrder) || throughOrder < 1) {
    errors.push('runtime readiness requires a positive safe migration throughOrder')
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

  const requiredEntries = entries.filter((entry) => entry.order <= throughOrder)
  const deferredEntries = entries.filter((entry) => entry.order > throughOrder)
  if (requiredEntries.length === 0) errors.push('D1-01 runtime schema prefix is empty')
  const expectedMaximumOrder = requiredEntries.length
    ? Math.max(...requiredEntries.map((entry) => entry.order))
    : 0
  const expectedByOwner = Object.fromEntries(['W01', 'W02', 'W07', 'W08'].map((owner) => [
    owner, requiredEntries.filter((entry) => entry.ownerWorker === owner).length,
  ]))

  if (domain.migrationManifestEntries !== entries.length) {
    errors.push('current-target audit manifest entry count does not match the committed D1-01 manifest')
  }
  if (domain.migrationLedgerRows !== requiredEntries.length) {
    errors.push('D1-01 production migration ledger is incomplete for prefix through order ' +
      throughOrder + ': expected ' + requiredEntries.length + ', observed ' + domain.migrationLedgerRows)
  }
  for (const owner of ['W01', 'W02', 'W07', 'W08']) {
    if (domain.ownerMigrationRows?.[owner] !== expectedByOwner[owner]) {
      errors.push(owner + ' production migration ledger count does not match the required prefix through order ' + throughOrder)
    }
  }

  const observedMissing = domain.missingManifestMigrations
  if (!Array.isArray(observedMissing)) {
    errors.push('D1-01 exact missing-migration reconciliation is absent')
  } else {
    const requiredMissing = observedMissing.filter((id) =>
      requiredEntries.some((entry) => entry.migrationId === id))
    if (requiredMissing.length) {
      errors.push('D1-01 production ledger is missing required prefix migrations: ' + requiredMissing.join(', '))
    }
    const expectedDeferredIds = deferredEntries.map((entry) => entry.migrationId)
    if (JSON.stringify([...observedMissing].sort()) !== JSON.stringify([...expectedDeferredIds].sort())) {
      errors.push('D1-01 unapplied migrations do not exactly match the intentionally deferred manifest suffix')
    }
  }

  const maximumAppliedOrder = domain.maximumAppliedMigrationOrder
  const missingOrders = domain.missingManifestMigrationOrders
  if (!Number.isSafeInteger(maximumAppliedOrder) || !missingOrders || typeof missingOrders !== 'object') {
    errors.push('D1-01 append-only migration order evidence is missing')
  } else {
    if (maximumAppliedOrder !== expectedMaximumOrder) {
      errors.push('D1-01 applied migration prefix must end at order ' + expectedMaximumOrder +
        '; observed maximum is ' + maximumAppliedOrder)
    }
    for (const migrationId of observedMissing || []) {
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
    const registrationSchema = domain.registrationRuntimeSchema
    for (const requirement of REQUIRED_W02_TABLES_BY_ORDER) {
      if (throughOrder >= requirement.throughOrder && registrationSchema?.[requirement.field] !== true) {
        errors.push('W02 runtime schema is missing ' + requirement.table + ' required by migration prefix through order ' + requirement.throughOrder)
      }
    }
  }
  return {
    ready: errors.length === 0,
    errors,
    expectedMigrationRows: requiredEntries.length,
    expectedOwnerRows: expectedByOwner,
    throughOrder,
    deferredMigrationIds: deferredEntries.map((entry) => entry.migrationId),
    owners,
  }
}

function main() {
  const ownersArg = process.argv[2] || 'W02'
  const owners = ownersArg === 'W01_W02' ? ['W01', 'W02'] : [ownersArg]
  const throughOrderArg = process.argv[3]
  const throughOrder = throughOrderArg === undefined ? Number.MAX_SAFE_INTEGER : Number(throughOrderArg)
  const root = process.cwd()
  const manifest = JSON.parse(fs.readFileSync(resolve(root, 'contracts/database/neon-d1-01-migration-manifest.v1.json'), 'utf8'))
  const audit = JSON.parse(fs.readFileSync(resolve(root, 'contracts/database/neon-five-database-current-target-audit.v1.json'), 'utf8'))
  const result = evaluateD101RuntimeReadiness({ manifest, audit, owners, throughOrder })
  if (!result.ready) {
    for (const error of result.errors) process.stderr.write('BLOCKED: ' + error + String.fromCharCode(10))
    process.exitCode = 1
    return
  }
  process.stdout.write(JSON.stringify({ D1_01_RUNTIME_SCHEMA: 'READY', ...result }) + String.fromCharCode(10))
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main()
