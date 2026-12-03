import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDirectory = dirname(fileURLToPath(import.meta.url))
const workerRoot = resolve(scriptDirectory, '../..')
const templatePath = resolve(scriptDirectory, 'templates/w07-subscription-expiry-audit-postgres.sql')
const outputPath = resolve(workerRoot, 'src/neon-postgres-migrations/0007_w07_subscription_expiry_audit.sql')
const sql = readFileSync(templatePath, 'utf8')
const required = [
  'ALTER TABLE membership_subscription_lifecycle_audit',
  'DROP CONSTRAINT membership_subscription_lifecycle_audit_operation_check',
  "'EXPIRE'",
  'BEGIN;',
  'COMMIT;',
]
for (const token of required) {
  if (!sql.includes(token)) throw new Error('W07 subscription expiry migration template missing: ' + token)
}
if (/DROP\\s+TABLE|TRUNCATE\\s+TABLE|DELETE\\s+FROM/i.test(sql)) {
  throw new Error('W07 subscription expiry migration must be additive')
}
const executableLines = sql.split(/\\r?\\n/).map((line) => line.trim())
  .filter((line) => line.length > 0 && !line.startsWith('--'))
if (executableLines[0] !== 'BEGIN;' || executableLines.at(-1) !== 'COMMIT;') {
  throw new Error('W07 subscription expiry migration must retain one outer transaction')
}
mkdirSync(dirname(outputPath), { recursive: true })
const header = [
  '-- GENERATED FILE. Do not hand-edit.',
  '-- Regenerate with scripts/neon/generate-w07-subscription-expiry-audit-migration.mjs.',
  '-- Source template: scripts/neon/templates/w07-subscription-expiry-audit-postgres.sql.',
  '',
].join('\\n')
writeFileSync(outputPath, header + '\\n' + sql)
console.log('W07_SUBSCRIPTION_EXPIRY_AUDIT_MIGRATION_GENERATION_PASS')
