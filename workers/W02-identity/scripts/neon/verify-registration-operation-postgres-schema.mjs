import { Pool } from 'pg'
import { resolveExpectedSchemaDatabase } from './verify-schema-database-target.mjs'

const connectionString = process.env.W02_SCHEMA_DATABASE_URL
if (!connectionString) throw new Error('W02_SCHEMA_DATABASE_URL is required')
const expectedDatabase = resolveExpectedSchemaDatabase()
const pool = new Pool({ connectionString, max: 2, connectionTimeoutMillis: 5000 })

const assert = (condition, message) => {
  if (!condition) throw new Error('W02_REGISTRATION_SCHEMA_ASSERTION_FAILED: ' + message)
}
const expectedColumns = {
  auth_registration_operations: [
    'operation_id', 'idempotency_scope', 'endpoint', 'idempotency_key',
    'request_fingerprint', 'state', 'lease_generation', 'lease_token',
    'lease_expires_at', 'identity_id', 'response_status', 'response_body',
    'failure_code', 'created_at', 'updated_at', 'expires_at',
  ],
  auth_registration_projection_outbox: [
    'event_id', 'operation_id', 'identity_id', 'event_type', 'payload',
    'status', 'attempt_count', 'available_at', 'lease_token',
    'lease_expires_at', 'last_error_code', 'created_at', 'updated_at',
    'delivered_at',
  ],
  auth_registration_risk_decisions: [
    'decision_id', 'operation_id', 'lease_generation', 'policy_version', 'outcome',
    'reason_codes', 'decided_at', 'expires_at', 'created_at',
  ],
  auth_email_verification_send_budgets: [
    'email_key', 'policy_version', 'last_sent_at', 'hour_window_started_at', 'hour_send_count',
    'day_window_started_at', 'day_send_count', 'created_at', 'updated_at',
  ],
  auth_registration_global_budgets: [
    'budget_name', 'policy_version', 'window_seconds', 'window_started_at',
    'request_count', 'max_requests', 'updated_at',
  ],
}
const expectedIndexes = [
  'auth_registration_operations_pkey',
  'auth_registration_operations_lease_idx',
  'auth_registration_operations_expiry_idx',
  'auth_registration_projection_outbox_pkey',
  'auth_registration_projection_outbox_claim_idx',
  'auth_registration_risk_decisions_pkey',
  'auth_registration_risk_decisions_operation_idx',
  'auth_registration_risk_decisions_expiry_idx',
  'auth_email_verification_send_budgets_pkey',
  'auth_email_verification_send_budgets_updated_idx',
  'auth_registration_global_budgets_pkey',
]

let report
let failure
try {
  const identity = await pool.query(
    "SELECT current_database() AS database_name, current_setting('server_version_num')::integer AS version_num",
  )
  const postgresMajor = Math.floor(Number(identity.rows[0].version_num) / 10000)
  assert(postgresMajor === 18, 'PostgreSQL 18 is required')
  assert(identity.rows[0].database_name === expectedDatabase, 'unexpected database target')

  const columns = await pool.query(
    "SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = ANY($1::text[]) ORDER BY table_name, column_name",
    [Object.keys(expectedColumns)],
  )
  const actual = new Map(Object.keys(expectedColumns).map((table) => [table, []]))
  for (const row of columns.rows) actual.get(row.table_name)?.push(row.column_name)
  for (const [table, expected] of Object.entries(expectedColumns)) {
    assert(JSON.stringify(actual.get(table)) === JSON.stringify([...expected].sort()),
      table + ' columns do not match the registration authority/risk migrations')
  }

  const indexes = await pool.query(
    "SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename = ANY($1::text[])",
    [Object.keys(expectedColumns)],
  )
  const actualIndexes = new Set(indexes.rows.map((row) => row.indexname))
  for (const name of expectedIndexes) assert(actualIndexes.has(name), 'required index missing: ' + name)
  const hasUniqueIndex = (columns) => indexes.rows.some((row) =>
    /CREATE UNIQUE INDEX/i.test(row.indexdef) && row.indexdef.includes('(' + columns + ')'),
  )
  assert(hasUniqueIndex('idempotency_scope, endpoint, idempotency_key'),
    'operation idempotency unique index missing')
  assert(hasUniqueIndex('operation_id, event_type'),
    'outbox operation/event unique index missing')
  assert(hasUniqueIndex('operation_id, lease_generation'),
    'risk decision operation/generation unique index missing')

  const foreignKeys = await pool.query(
    `SELECT conrelid = 'public.auth_registration_operations'::regclass AS on_operations, confrelid = 'public."user"'::regclass AS targets_user, confrelid = 'public.auth_registration_operations'::regclass AS targets_operation FROM pg_constraint WHERE contype = 'f' AND conrelid IN ('public.auth_registration_operations'::regclass, 'public.auth_registration_projection_outbox'::regclass, 'public.auth_registration_risk_decisions'::regclass)`,
  )
  assert(foreignKeys.rows.length === 4, 'registration foreign-key count mismatch')
  assert(foreignKeys.rows.filter((row) => row.targets_user).length === 2,
    'both identity references must target Better Auth user')
  assert(foreignKeys.rows.filter((row) => row.targets_operation).length === 2,
    'outbox and risk journal must reference their owning registration operation')
  assert(foreignKeys.rows.filter((row) => row.on_operations && row.targets_user).length === 1,
    'operation identity must reference Better Auth user')

  const checks = await pool.query(
    "SELECT conrelid::regclass::text AS table_name, count(*)::int AS count FROM pg_constraint WHERE contype = 'c' AND conrelid IN ('public.auth_registration_operations'::regclass, 'public.auth_registration_projection_outbox'::regclass, 'public.auth_registration_risk_decisions'::regclass, 'public.auth_email_verification_send_budgets'::regclass, 'public.auth_registration_global_budgets'::regclass) GROUP BY conrelid",
  )
  const checkCounts = new Map(checks.rows.map((row) => [row.table_name, Number(row.count)]))
  assert(checkCounts.get('auth_registration_operations') === 4, 'operation state/lease/completion checks missing')
  assert(checkCounts.get('auth_registration_projection_outbox') === 5, 'outbox event/status/attempt/lease/delivery checks missing')
  assert(checkCounts.get('auth_registration_risk_decisions') === 5, 'risk decision outcome/reason/expiry checks missing')
  assert(checkCounts.get('auth_email_verification_send_budgets') === 4, 'email verification budget key/hour/day checks missing')
  assert(checkCounts.get('auth_registration_global_budgets') === 5, 'global registration budget name/window/counter checks missing')

  const runtimePrivileges = await pool.query(`
    SELECT
      has_table_privilege('luckread_runtime', 'public.auth_email_verification_send_budgets', 'INSERT') AS email_budgets_insert,
      has_table_privilege('luckread_runtime', 'public.auth_email_verification_send_budgets', 'UPDATE') AS email_budgets_update,
      has_table_privilege('luckread_runtime', 'public.auth_email_verification_send_budgets', 'DELETE') AS email_budgets_retention_delete,
      has_table_privilege('luckread_runtime', 'public.auth_registration_operations', 'INSERT') AS operations_insert,
      has_table_privilege('luckread_runtime', 'public.auth_registration_operations', 'UPDATE') AS operations_update,
      has_table_privilege('luckread_runtime', 'public.auth_registration_risk_decisions', 'INSERT') AS risk_decisions_insert,
      has_column_privilege('luckread_runtime', 'public.auth_registration_risk_decisions', 'decision_id', 'UPDATE') AS risk_decisions_row_lock,
      has_table_privilege('luckread_runtime', 'public.auth_registration_global_budgets', 'INSERT') AS global_budgets_insert,
      has_table_privilege('luckread_runtime', 'public.auth_registration_global_budgets', 'UPDATE') AS global_budgets_update,
      has_table_privilege('luckread_runtime', 'public.auth_registration_projection_outbox', 'INSERT') AS projection_outbox_insert,
      has_table_privilege('luckread_runtime', 'public.auth_registration_projection_outbox', 'UPDATE') AS projection_outbox_update,
      has_table_privilege('luckread_runtime', 'public.auth_registration_operations', 'DELETE') AS operations_delete,
      has_table_privilege('luckread_runtime', 'public.auth_registration_risk_decisions', 'DELETE') AS risk_decisions_delete,
      has_table_privilege('luckread_runtime', 'public.auth_registration_global_budgets', 'DELETE') AS global_budgets_delete,
      has_table_privilege('luckread_runtime', 'public.auth_registration_projection_outbox', 'DELETE') AS projection_outbox_delete
  `)
  const grants = runtimePrivileges.rows[0]
  for (const key of [
    'email_budgets_insert', 'email_budgets_update', 'email_budgets_retention_delete',
    'operations_insert', 'operations_update', 'risk_decisions_insert',
    'risk_decisions_row_lock', 'global_budgets_insert', 'global_budgets_update',
    'projection_outbox_insert', 'projection_outbox_update',
  ]) assert(grants[key] === true, 'luckread_runtime is missing required registration privilege: ' + key)
  for (const key of [
    'operations_delete', 'risk_decisions_delete', 'global_budgets_delete', 'projection_outbox_delete',
  ]) assert(grants[key] === false, 'luckread_runtime must not have registration DELETE privilege: ' + key)

  report = {
    status: 'W02_REGISTRATION_OPERATION_SCHEMA_VERIFY_PASS',
    postgresMajor,
    databaseTargetVerified: true,
    migrations: ['0012_auth_registration_authority.sql', '0013_auth_registration_risk_decisions.sql', '0014_auth_email_verification_send_budget.sql', '0015_auth_registration_global_budgets.sql'],
    checkedTables: Object.keys(expectedColumns),
    checks: {
      exactOperationColumns: true,
      exactOutboxColumns: true,
      exactRiskDecisionColumns: true,
      requiredIndexes: true,
      requiredUniqueIndexes: true,
      identityAndOperationForeignKeys: true,
      stateAndLeaseCheckConstraints: true,
      riskDecisionAppendOnlyJournal: true,
      emailVerificationSendBudget: true,
      globalRegistrationBudget: true,
      registrationRuntimeDmlGrants: true,
      registrationRuntimeDeleteDenied: true,
      emailVerificationBudgetDmlAndRetention: true,
    },
    readOnly: true,
    productionRowsRead: false,
    schemaMutated: false,
  }
} catch (error) {
  failure = error
} finally {
  await pool.end()
}
if (failure) throw failure
process.stdout.write(JSON.stringify(report, null, 2) + '\n')
