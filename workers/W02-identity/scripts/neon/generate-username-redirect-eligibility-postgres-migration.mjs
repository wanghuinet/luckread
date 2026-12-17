import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDirectory = dirname(fileURLToPath(import.meta.url))
const workerRoot = resolve(scriptDirectory, '../..')
const repositoryRoot = resolve(workerRoot, '../..')
const sourcePath = resolve(workerRoot, 'migrations/0011_auth_username_redirect_eligibility.sql')
const contractPath = resolve(repositoryRoot, 'docs/architecture/AUTH-USERNAME-REDIRECT-W02-CONTRACT.md')
const outputPath = resolve(workerRoot, 'src/neon-postgres-migrations/0011_auth_username_redirect_eligibility.sql')
const source = readFileSync(sourcePath, 'utf8')
const contract = readFileSync(contractPath, 'utf8')

if (!contract.includes('W02 stores one compact username-change state row per renamed account')) {
  throw new Error('W02 username redirect authority contract missing')
}
for (const token of [
  'ALTER TABLE auth_username_change_state',
  'ADD COLUMN redirect_eligible INTEGER NOT NULL DEFAULT 0',
  'CHECK (redirect_eligible IN (0, 1))',
]) {
  if (!source.includes(token)) throw new Error('W02 username redirect source migration missing: ' + token)
}
const sql = [
  '-- GENERATED FILE',
  '-- Source authority: workers/W02-identity/migrations/0011_auth_username_redirect_eligibility.sql',
  '-- Contract: docs/architecture/AUTH-USERNAME-REDIRECT-W02-CONTRACT.md',
  '-- Additive only; legacy rows default to no redirect until explicitly reconciled.',
  'ALTER TABLE auth_username_change_state',
  '  ADD COLUMN redirect_eligible BOOLEAN NOT NULL DEFAULT FALSE;',
  '',
].join('\\n')
writeFileSync(outputPath, sql)
console.log('W02_USERNAME_REDIRECT_POSTGRES_MIGRATION_GENERATION_PASS')
