import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDirectory = dirname(fileURLToPath(import.meta.url))
const workerRoot = resolve(scriptDirectory, '../..')
const outputPath = resolve(workerRoot, 'src/neon-postgres-migrations/0008_w07_single_article_offers.sql')
const templatePath = resolve(scriptDirectory, 'templates/w07-single-article-offers-postgres.sql')
const sql = readFileSync(templatePath, 'utf8')
const required = [
  'CREATE TABLE article_offers',
  'CREATE TABLE article_offer_versions',
  'CREATE TABLE article_offer_idempotency_receipts',
  'CREATE TABLE article_offer_audit',
  'article_offer_versions_no_update_delete',
  'article_offer_audit_no_update_delete',
  'article_offer_audit_no_truncate',
  'territory_codes_json',
  'ip_id',
  'ip_authority_snapshots_json',
  'rights_decision_id',
  'price_decision_ref',
]
for (const token of required) {
  if (!sql.includes(token)) throw new Error('W07 single-article offers template missing: ' + token)
}
const executableLines = sql.split(/\r?\n/).map(line => line.trim())
  .filter(line => line.length > 0 && !line.startsWith('--'))
if (executableLines[0] !== 'BEGIN;' || executableLines.at(-1) !== 'COMMIT;') {
  throw new Error('W07 single-article offers migration must retain one exact outer transaction wrapper')
}
if (/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:public\.)?(?:orders?|order_items?|payments?|refunds?|wallets?|ledger|ledger_entries)\b/i.test(sql)) {
  throw new Error('D1-04 financial/order tables must not enter W07 D1-01')
}
if (/REFERENCES\s+(?:w03_|w06_|content_|rights_)/i.test(sql)) {
  throw new Error('W07 D1-01 must not add cross-domain W03/W06 foreign keys')
}
mkdirSync(dirname(outputPath), { recursive: true })
const header = [
  '-- GENERATED FILE. Do not hand-edit.',
  '-- Regenerate with scripts/neon/generate-w07-single-article-offers-postgres-migration.mjs.',
  '-- Source template: scripts/neon/templates/w07-single-article-offers-postgres.sql.',
  '',
].join('\n')
writeFileSync(outputPath, header + '\n' + sql)
console.log('W07_SINGLE_ARTICLE_OFFERS_POSTGRES_MIGRATION_GENERATION_PASS')
