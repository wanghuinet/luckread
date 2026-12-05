import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDirectory = dirname(fileURLToPath(import.meta.url))
const workerRoot = resolve(scriptDirectory, '../..')
const sourcePath = resolve(workerRoot, 'migrations/0010_coupon_definitions_reservations.sql')
const templatePath = resolve(scriptDirectory, 'templates/w07-coupons-postgres.sql')
const outputPath = resolve(workerRoot, 'src/neon-postgres-migrations/0010_w07_coupons.sql')
const source = readFileSync(sourcePath, 'utf8')
const template = readFileSync(templatePath, 'utf8')
for (const token of [
  'coupon_definitions', 'coupon_versions', 'coupon_capacity_counters',
  'coupon_buyer_counters', 'coupon_reservations', 'issuer_type', 'discount_method', 'discount_value', 'refund_policy', 'coupon_operation_receipts',
  'w06_audit_event_id', 'coupon_reservations_update_guard', 'coupon_reservations_retained', 'coupon_definitions_update_guard', 'coupon_definitions_retained',
  'code_digest', 'idempotency_key_hash', 'ux_coupon_reservations_order',
]) {
  if (!source.includes(token)) throw new Error('W07 coupon source migration missing: ' + token)
  if (!template.includes(token)) throw new Error('W07 coupon PostgreSQL template missing: ' + token)
}
if (/PRAGMA|AUTOINCREMENT|strftime|julianday|RAISE\s*\(\s*ABORT|GLOB/i.test(template)) {
  throw new Error('W07 coupon PostgreSQL template contains SQLite-only syntax')
}
const lines = template.split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('--'))
if (lines[0] !== 'BEGIN;' || lines.at(-1) !== 'COMMIT;') {
  throw new Error('W07 coupon template must retain its exact outer transaction wrapper')
}
mkdirSync(dirname(outputPath), { recursive: true })
writeFileSync(outputPath, [
  '-- GENERATED FILE. Do not hand-edit.',
  '-- Regenerate with scripts/neon/generate-w07-coupons-postgres-migration.mjs.',
  '-- Source: migrations/0010_coupon_definitions_reservations.sql.',
  '-- Template: scripts/neon/templates/w07-coupons-postgres.sql.',
  '',
].join('\n') + template)
console.log('W07_COUPON_POSTGRES_MIGRATION_GENERATION_PASS')
