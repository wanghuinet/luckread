import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const scriptDirectory = dirname(fileURLToPath(import.meta.url))
const workerRoot = resolve(scriptDirectory, '../..')
const generator = resolve(scriptDirectory, 'generate-w07-coupons-postgres-migration.mjs')
const sourcePath = resolve(workerRoot, 'migrations/0010_coupon_definitions_reservations.sql')
const templatePath = resolve(scriptDirectory, 'templates/w07-coupons-postgres.sql')
const outputPath = resolve(workerRoot, 'src/neon-postgres-migrations/0010_w07_coupons.sql')

test('coupon PostgreSQL migration generator emits the checked-in artifact', () => {
  const output = execFileSync(process.execPath, [generator], { cwd: workerRoot, encoding: 'utf8' })
  assert.match(output, /W07_COUPON_POSTGRES_MIGRATION_GENERATION_PASS/)
  const source = readFileSync(sourcePath, 'utf8')
  const template = readFileSync(templatePath, 'utf8')
  const generated = readFileSync(outputPath, 'utf8')
  for (const token of ['coupon_definitions', 'coupon_versions', 'coupon_capacity_counters',
    'coupon_buyer_counters', 'coupon_reservations', 'coupon_operation_receipts',
    'coupon_reservations_update_guard', 'coupon_reservations_retained', 'ux_coupon_reservations_order', 'coupon_definitions_update_guard', 'coupon_definitions_retained']) {
    assert.ok(source.includes(token), 'source migration missing ' + token)
    assert.ok(template.includes(token), 'PostgreSQL template missing ' + token)
    assert.ok(generated.includes(token), 'generated artifact missing ' + token)
  }
  assert.match(template, /^BEGIN;/m)
  assert.match(template, /COMMIT;\s*$/)
  assert.doesNotMatch(template, /PRAGMA|AUTOINCREMENT|strftime|julianday|RAISE\s*\(\s*ABORT/i)
  assert.match(generated, /code_digest TEXT NOT NULL UNIQUE/)
  assert.match(generated, /issuer_type TEXT NOT NULL CHECK \\(issuer_type IN \\('CREATOR', 'PLATFORM'\\)\\)/)
  assert.match(generated, /coupon_versions_immutable_update/)
  assert.match(generated, /coupon_operation_receipts_immutable_update/)
})
