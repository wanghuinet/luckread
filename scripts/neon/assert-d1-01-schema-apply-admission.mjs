import fs from 'node:fs'
import assert from 'node:assert/strict'

const source = fs.readFileSync('.github/workflows/neon-d1-01-reviewed-remote-schema-apply.yml', 'utf8')
const apply = source.split(/\n  apply:\n/)[1]
assert.ok(apply, 'D1-01 apply job must exist')
for (const invariant of [
  "if: ${{ github.event_name == 'workflow_dispatch'",
  "inputs.confirm_target == 'APPLY_REVIEWED_SCHEMA_D1_01_LUCKREAD'",
  'environment: auth-mfa-rollout',
  'AUTH007_ROLLOUT_ENVIRONMENT: auth-mfa-rollout',
  'SOURCE_SHA: ${{ github.sha }}',
  'run: node scripts/verify-auth-007-rollout-admission.mjs',
  'node scripts/neon/assert-d1-01-migration-ledger-ready.mjs --assert-runner-ready',
  'node scripts/neon/run-schema-migrations.mjs --remote-neon',
]) {
  assert.ok(apply.includes(invariant), 'protected D1-01 schema apply is missing: ' + invariant)
}
assert.ok(/fetch-depth:\s*0/.test(apply), 'protected admission requires complete git ancestry')
assert.ok(!/^\s+push:/m.test(apply), 'remote schema apply must remain workflow_dispatch only')
console.log('D1_01_SCHEMA_APPLY_PROTECTED_ENVIRONMENT=PASS')
console.log('AUTH007_DUAL_REVIEWER_ADMISSION=REQUIRED')
