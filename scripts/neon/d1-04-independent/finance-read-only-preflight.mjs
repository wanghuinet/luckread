import { createRequire } from 'node:module'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import tls from 'node:tls'
import {
  readFinanceTargetContract,
  validateFinanceIndependentTarget,
} from './independent-target-contract.mjs'
import {
  validateRemoteNeonTarget,
  enforceVerifiedNeonConnectionString,
} from './independent-finance-schema-runner.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const requireFromW02 = createRequire(resolve(root, 'workers/W02-identity/package.json'))
const confirmation = 'CHECK_FINANCE_ISOLATED_CONNECTION_READ_ONLY'

function assert(condition, message) {
  if (!condition) throw new Error('Finance read-only preflight: ' + message)
}

export function getFinanceCredentialDiagnostics(rawUrl, contract = readFinanceTargetContract()) {
  const result = {
    urlParseable: false,
    poolerHostMatches: false,
    databaseMatches: false,
    usernameMatchesExpected: false,
    passwordPresent: false,
    tlsModeValid: false,
    channelBindingRequired: false,
  }
  if (typeof rawUrl !== 'string' || rawUrl.length === 0) return result
  try {
    const parsed = new URL(rawUrl)
    result.urlParseable = true
    result.poolerHostMatches = parsed.hostname.toLowerCase() === contract.neon.poolerHost
    result.databaseMatches = decodeURIComponent(parsed.pathname.replace(/^\\//, '')) === contract.databaseName
    result.usernameMatchesExpected = decodeURIComponent(parsed.username) === contract.neon.schemaMigrationRole
    result.passwordPresent = parsed.password.length > 0
    result.tlsModeValid = parsed.searchParams.getAll('sslmode').length === 1 &&
      ['require', 'verify-full'].includes(parsed.searchParams.get('sslmode'))
    result.channelBindingRequired = parsed.searchParams.getAll('channel_binding').length === 1 &&
      parsed.searchParams.get('channel_binding') === 'require'
  } catch {
    // Deliberately return booleans only; never expose the URL or its credentials.
  }
  return result
}

export async function runFinanceReadOnlyPreflight({ env = process.env, Pool } = {}) {
  assert(env.GITHUB_ACTIONS === 'true', 'must run inside GitHub Actions')
  assert(env.GITHUB_REF === 'refs/heads/main', 'must run from main')
  assert(env.GITHUB_EVENT_NAME === 'workflow_dispatch', 'must be manually dispatched')
  assert(env.D1_04_FINANCE_PREFLIGHT_CONFIRMATION === confirmation, 'exact read-only preflight confirmation is required')

  const contract = readFinanceTargetContract()
  const contractResult = validateFinanceIndependentTarget(contract)
  assert(contractResult.valid, 'independent Finance target contract is invalid')
  const rawUrl = env.NEON_DATABASE_URL_FINANCE_ISOLATED
  const diagnostics = getFinanceCredentialDiagnostics(rawUrl, contract)
  const target = validateRemoteNeonTarget(rawUrl)
  if (!target.valid) {
    const safeDiagnostics = Object.entries(diagnostics).map(([key, value]) => key + '=' + value).join(', ')
    assert(false, 'isolated Finance connection URL failed safe preflight (' + safeDiagnostics + '); verify the GitHub Secret uses the dedicated migrator role and a non-empty password. Secret value was not logged.')
  }
  const connectionString = enforceVerifiedNeonConnectionString(rawUrl)

  if (!Pool) {
    const { Pool: PgPool } = requireFromW02('pg')
    Pool = PgPool
  }
  const pool = new Pool({
    connectionString,
    max: 1,
    ssl: { rejectUnauthorized: true },
    connectionTimeoutMillis: 15000,
    idleTimeoutMillis: 1000,
  })
  let client
  try {
    client = await pool.connect()
    const socket = client?.connection?.stream
    const certificate = socket?.getPeerCertificate?.()
    const identityError = certificate ? tls.checkServerIdentity(target.parsed.hostname, certificate) : new Error('peer certificate unavailable')
    assert(socket?.encrypted === true && socket?.authorized === true && !identityError, 'TLS certificate or hostname verification failed')

    const identity = (await client.query(
      "SELECT current_database() AS database_name,current_user AS database_role,current_setting('server_version_num')::integer AS version_num",
    )).rows[0]
    assert(identity.database_name === contract.databaseName, 'connected database does not match the pinned Finance database')
    assert(identity.database_role === contract.neon.schemaMigrationRole, 'connection does not use the dedicated Finance migrator')
    assert(Math.floor(Number(identity.version_num) / 10000) === 18, 'PostgreSQL major version must be 18')

    const roles = await client.query(
      "SELECT rolname,rolcanlogin,rolsuper,rolcreatedb,rolcreaterole,rolbypassrls FROM pg_catalog.pg_roles WHERE rolname = ANY($1::text[]) ORDER BY rolname",
      [[contract.neon.schemaMigrationRole, contract.neon.runtimeRole]],
    )
    const byName = new Map(roles.rows.map((role) => [role.rolname, role]))
    const migrator = byName.get(contract.neon.schemaMigrationRole)
    const runtime = byName.get(contract.neon.runtimeRole)
    assert(migrator?.rolcanlogin === true && migrator.rolsuper === false &&
      migrator.rolcreatedb === false && migrator.rolcreaterole === false &&
      migrator.rolbypassrls === false, 'migrator role is missing or has excessive privileges')
    assert(runtime?.rolsuper === false && runtime.rolcreatedb === false &&
      runtime.rolcreaterole === false && runtime.rolbypassrls === false,
    'runtime role is missing or has excessive privileges')

    const privileges = (await client.query(
      "SELECT has_schema_privilege($1,'public','USAGE') AS migrator_usage,has_schema_privilege($1,'public','CREATE') AS migrator_create,has_schema_privilege($2,'public','CREATE') AS runtime_create",
      [contract.neon.schemaMigrationRole, contract.neon.runtimeRole],
    )).rows[0]
    assert(privileges.migrator_usage === true && privileges.migrator_create === true &&
      privileges.runtime_create === false, 'schema grants do not match the least-privilege contract')

    const objects = (await client.query(
      "SELECT (SELECT COUNT(*)::integer FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','S','f')) AS relations," +
      "(SELECT COUNT(*)::integer FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public') AS routines," +
      "(SELECT COUNT(*)::integer FROM pg_catalog.pg_type t JOIN pg_catalog.pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typtype IN ('c','d','e','r','m')) AS custom_types," +
      "(SELECT COUNT(*)::integer FROM pg_catalog.pg_extension WHERE extname <> 'plpgsql') AS non_default_extensions",
    )).rows[0]
    assert(objects.relations === 0 && objects.routines === 0 &&
      objects.custom_types === 0 && objects.non_default_extensions === 0,
    'Finance public schema is not empty; refusing to proceed without changing anything')

    return {
      status: 'FINANCE_READ_ONLY_CONNECTION_PREFLIGHT_PASS',
      databaseName: identity.database_name,
      databaseRole: identity.database_role,
      postgresMajor: 18,
      tlsVerified: true,
      migratorLeastPrivilege: true,
      runtimeDdlDenied: true,
      publicSchemaEmpty: true,
      remoteDdlExecuted: false,
      businessDataImported: false,
    }
  } finally {
    if (client) client.release()
    await pool.end()
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runFinanceReadOnlyPreflight().then((result) => {
    process.stdout.write(JSON.stringify(result) + '\\n')
  }).catch((error) => {
    process.stderr.write((error instanceof Error ? error.message : String(error)) + '\\n')
    process.exitCode = 1
  })
}
