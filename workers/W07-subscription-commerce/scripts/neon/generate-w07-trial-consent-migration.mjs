import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDirectory = dirname(fileURLToPath(import.meta.url))
const workerRoot = resolve(scriptDirectory, '../..')
const outputPath = resolve(workerRoot, 'src/neon-postgres-migrations/0009_w07_trial_consent_snapshots.sql')
const templatePath = resolve(scriptDirectory, 'templates/w07-trial-consent-postgres.sql')
const sourcePath = resolve(workerRoot, 'migrations/0009_trial_consent_snapshots.sql')
const source = readFileSync(sourcePath, 'utf8')
const template = readFileSync(templatePath, 'utf8')
const requiredSource = [
  'membership_trial_consent_snapshots',
  'membership_trial_consent_acceptances',
  'membership_trial_consent_snapshots_immutable_update',
  'membership_trial_consent_acceptances_immutable_update',
  'w06_audit_event_id',
  'buyer_market_code',
]
for (const token of requiredSource) {
  if (!source.includes(token)) throw new Error('W07 trial consent source migration missing: ' + token)
}
const requiredPostgres = [
  'CREATE TABLE membership_trial_consent_snapshots',
  'CREATE TABLE membership_trial_consent_acceptances',
  'w06_audit_event_id',
  'buyer_market_code',
  'ux_trial_consent_acceptances_subscription',
  'ux_trial_consent_acceptances_w06_event',
  'CREATE TRIGGER membership_trial_consent_snapshots_immutable_update',
  'CREATE TRIGGER membership_trial_consent_acceptances_immutable_update',
  'TIMESTAMPTZ',
  'jsonb_typeof',
]
for (const token of requiredPostgres) {
  if (!template.includes(token)) throw new Error('W07 trial consent PostgreSQL template missing: ' + token)
}
if (/PRAGMA|AUTOINCREMENT|strftime|julianday|RAISE\s*\(\s*ABORT|GLOB/i.test(template)) {
  throw new Error('W07 trial consent PostgreSQL template contains SQLite-only syntax')
}
mkdirSync(dirname(outputPath), { recursive: true })
const header = [
  '-- GENERATED FILE. Do not hand-edit.',
  '-- Regenerate with scripts/neon/generate-w07-trial-consent-migration.mjs.',
  '-- Source: migrations/0009_trial_consent_snapshots.sql.',
  '-- Template: scripts/neon/templates/w07-trial-consent-postgres.sql.',
  '',
].join('\n')
writeFileSync(outputPath, header + template)
console.log('W07_TRIAL_CONSENT_POSTGRES_MIGRATION_GENERATION_PASS')
