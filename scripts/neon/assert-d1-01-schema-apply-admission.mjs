import fs from 'node:fs'
import assert from 'node:assert/strict'

const source = fs.readFileSync('.github/workflows/neon-d1-01-reviewed-remote-schema-apply.yml', 'utf8')
const apply = source.split(/\n  apply:\n/)[1]
assert.ok(apply, 'D1-01 apply job must exist')
for (const invariant of [
  "if: ${{ github.event_name == 'workflow_dispatch'",
  "inputs.confirm_target == 'APPLY_REVIEWED_SCHEMA_D1_01_REGISTRATION_LUCKREAD' || inputs.confirm_target == 'APPLY_REVIEWED_SCHEMA_D1_01_ORDER_860_RETIREMENT_LUCKREAD'",
  'environment: auth-mfa-rollout',
  'AUTH007_ROLLOUT_ENVIRONMENT: auth-mfa-rollout',
  'SOURCE_SHA: ${{ github.sha }}',
  'run: node scripts/verify-auth-007-rollout-admission.mjs',
  'node scripts/neon/assert-d1-01-migration-ledger-ready.mjs --assert-runner-ready',
  'node scripts/neon/run-schema-migrations.mjs --remote-neon --stop-after-order=860',
  'node scripts/neon/run-schema-migrations.mjs --remote-neon --stop-after-order="$STOP_AFTER_ORDER"',
  'APPLY_REVIEWED_SCHEMA_D1_01_ORDER_880_LOGIN_SPRAY_GRANTS_LUCKREAD',
  'APPLY_REVIEWED_SCHEMA_D1_01_ORDER_890_MFA_PENDING_RESTART_LUCKREAD',
  'APPLY_REVIEWED_SCHEMA_D1_01_ORDER_860_RETIREMENT_LUCKREAD',
  'APPLY_REVIEWED_SCHEMA_D1_01_REGISTRATION_LUCKREAD',
  'npm run neon:registration-operation:verify',
]) {
  assert.ok(apply.includes(invariant), 'protected D1-01 schema apply is missing: ' + invariant)
}
assert.ok(/fetch-depth:\s*0/.test(apply), 'protected admission requires complete git ancestry')
assert.ok(!/^\s+push:/m.test(apply), 'remote schema apply must remain workflow_dispatch only')
console.log('D1_01_SCHEMA_APPLY_PROTECTED_ENVIRONMENT=PASS')
console.log('AUTH007_DUAL_REVIEWER_ADMISSION=REQUIRED')

assert.ok(!apply.includes('workers/W07-subscription-commerce/scripts/neon/verify-d1-01-membership-postgres-schema.sql'), 'registration-prefix apply must not require postflight for later unrelated owner migrations')
