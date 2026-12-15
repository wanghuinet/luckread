import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const contractPath = 'contracts/database/neon-finance-independent-project-target.v1.json'

export function validateFinanceIndependentTarget(contract) {
  const errors = []
  const target = contract?.neon ?? {}
  const source = contract?.schemaSource ?? {}
  if (target.schemaMigrationRole !== 'luckread_finance_migrator' || target.schemaMigrationRoleMayPerformDdl !== true || target.schemaMigrationRoleMayCreateDatabase !== false || target.schemaMigrationRoleMayCreateRoles !== false) {
    errors.push('schema migration role must be the dedicated least-privilege Finance migrator without database or role administration')
  }
  const gates = contract?.releaseGates ?? {}

  if (contract?.domainId !== 'D1-04' || contract?.databaseName !== 'luckread_finance') {
    errors.push('target must identify only D1-04 / luckread_finance')
  }
  if (target.projectId !== 'spring-grass-29936332' ||
      target.branchId !== 'br-solitary-voice-bi5hwp33' ||
      target.branchName !== 'main' ||
      target.regionId !== 'aws-ap-southeast-1' ||
      target.postgresMajor !== 18 ||
      target.directHost !== 'ep-shy-pine-biudhqmc.c-5.ap-southeast-1.aws.neon.tech' ||
      target.poolerHost !== 'ep-shy-pine-biudhqmc-pooler.c-5.ap-southeast-1.aws.neon.tech' ||
      target.schemaMigrationConnectionMode !== 'direct') {
    errors.push('Neon project, branch, region, PostgreSQL major or endpoint identity drifted')
  }
  if (target.runtimeRole !== 'luckread_finance_runtime' || target.runtimeRoleMayPerformDdl !== false) {
    errors.push('runtime role must remain least-privilege and must not perform schema DDL')
  }
  if (source.manifest !== 'contracts/database/neon-d1-04-shared-migration-manifest.v1.json' ||
      source.runner !== 'scripts/neon/d1-04-independent/independent-finance-schema-runner.mjs' ||
      source.expectedMigrationCount !== 12 ||
      source.legacyRunnerTargetMustNotBeReused !== true) {
    errors.push('independent target must use the current twelve-entry D1-04 manifest without reusing the legacy endpoint-pinned runner')
  }
  const expected = source.expectedCatalog ?? {}
  const exact = { tables: 29, explicitIndexes: 54, constraintIndexes: 52, triggers: 112,
    triggerFunctions: 13, foreignKeys: 4, businessRows: 0, controlSeedRows: 1 }
  for (const [key, value] of Object.entries(exact)) {
    if (expected[key] !== value) errors.push('expected catalog drift: ' + key)
  }
  if (contract?.preflight?.schemaMigrationRoleCreated !== true ||
      contract?.preflight?.schemaMigrationRoleLoginVerified !== true ||
      contract?.preflight?.schemaMigrationRoleLeastPrivilegeVerified !== true ||
      contract?.preflight?.schemaMigrationRolePublicCreateGranted !== true ||
      contract?.preflight?.schemaMigrationRolePasswordStoredOutsideRepository !== true) {
    errors.push('dedicated Finance migration role must exist, login successfully, remain least-privilege and keep its password outside the repository')
  }
  if (contract?.preflight?.publicSchemaObservedEmpty !== true ||
      contract?.preflight?.remoteDdlExecuted !== false ||
      contract?.preflight?.businessDataImport !== false ||
      contract?.preflight?.productionCutoverAuthorized !== false) {
    errors.push('preflight evidence must remain schema-empty and non-destructive')
  }
  if (gates.independentRunnerRequired !== true ||
      gates.localPostgres18RehearsalRequired !== true ||
      gates.sourcePinnedReviewRequired !== true ||
      gates.explicitWorkflowDispatchRequired !== true ||
      gates.newSecretName !== 'NEON_DATABASE_URL_FINANCE_ISOLATED' ||
      gates.secretValueMustBeConfiguredDirectlyInGitHubActions !== true ||
      gates.manualApplyWorkflow !== '.github/workflows/neon-finance-independent-schema-apply.yml' ||
      gates.requiredConfirmation !== 'APPLY_REVIEWED_SCHEMA_D1_04_FINANCE_ISOLATED' ||
      gates.githubEnvironment !== 'neon-finance-schema-apply' ||
      gates.remoteApplyRequiresUserDispatch !== true ||
      gates.runtimeBindingsMayChange !== false ||
      gates.oldSharedProjectMustRemainUntouched !== true) {
    errors.push('independent Finance release gates are incomplete or weakened')
  }
  return { valid: errors.length === 0, errors }
}

export function validateFinanceIsolatedConnectionString(connectionString, contract) {
  if (typeof connectionString !== 'string' || !connectionString) {
    return { valid: false, reason: 'NEON_DATABASE_URL_FINANCE_ISOLATED is required' }
  }
  let parsed
  try { parsed = new URL(connectionString) } catch {
    return { valid: false, reason: 'isolated Finance Neon URL is invalid' }
  }
  const target = contract?.neon ?? {}
  const database = decodeURIComponent(parsed.pathname.replace(/^\//, ''))
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol) ||
      parsed.hostname.toLowerCase() !== target.directHost ||
      !['', '5432'].includes(parsed.port) ||
      database !== contract.databaseName ||
      decodeURIComponent(parsed.username) !== target.schemaMigrationRole || !parsed.password) {
    return { valid: false, reason: 'connection URL does not match the isolated Finance direct migration target' }
  }
  if (parsed.searchParams.getAll('sslmode').length !== 1 ||
      !['require', 'verify-full'].includes(parsed.searchParams.get('sslmode')) ||
      parsed.searchParams.getAll('channel_binding').length !== 1 ||
      parsed.searchParams.get('channel_binding') !== 'require') {
    return { valid: false, reason: 'isolated Finance URL must require TLS and channel binding' }
  }
  return { valid: true, parsed }
}

export function hardenFinanceConnectionString(connectionString) {
  const parsed = new URL(connectionString)
  parsed.searchParams.set('sslmode', 'verify-full')
  parsed.searchParams.set('channel_binding', 'require')
  return parsed.toString()
}

export function readFinanceTargetContract() {
  return JSON.parse(readFileSync(resolve(root, contractPath), 'utf8'))
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = validateFinanceIndependentTarget(readFinanceTargetContract())
  if (!result.valid) {
    process.stderr.write(result.errors.join('\\n') + '\\n')
    process.exitCode = 1
  } else {
    process.stdout.write('FINANCE_INDEPENDENT_NEON_TARGET_CONTRACT_PASS\\n')
  }
}
