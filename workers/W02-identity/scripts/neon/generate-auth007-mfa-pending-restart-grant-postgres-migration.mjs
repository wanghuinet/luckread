import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDirectory = dirname(fileURLToPath(import.meta.url))
const workerRoot = resolve(scriptDirectory, '../..')
const sourcePath = resolve(workerRoot, 'migrations/0014_auth_mfa_pending_restart_grants.sql')
const outputPath = resolve(workerRoot, 'src/neon-postgres-migrations/0022_auth_mfa_pending_restart_grants.sql')
const source = readFileSync(sourcePath, 'utf8')
const required = [
  'CREATE TABLE IF NOT EXISTS auth_mfa_pending_restart_grants',
  'grant_id TEXT PRIMARY KEY',
  'user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE',
  'session_id TEXT NOT NULL',
  'factor_id TEXT NOT NULL',
  'factor_fingerprint TEXT NOT NULL CHECK (length(factor_fingerprint) = 64)',
  'grant_hash TEXT NOT NULL UNIQUE CHECK (length(grant_hash) = 64)',
  'expires_at TEXT NOT NULL',
  'consumed_at TEXT',
  'created_at TEXT NOT NULL',
  'idx_auth_mfa_pending_restart_grants_user_expiry',
]
for (const token of required) {
  if (!source.includes(token)) throw new Error('MFA pending restart migration source drift: ' + token)
}
const sql = [
  '-- GENERATED FILE',
  '-- Source authority: workers/W02-identity/migrations/0014_auth_mfa_pending_restart_grants.sql',
  '-- Migration contract: contracts/migration/AUTH-007-mfa-pending-restart-grant.v1.json',
  '-- Append-only D1-01 migration order 890; no historical migration is modified.',
  '-- The grant stores only opaque token hashes and encrypted-factor fingerprints.',
  '-- It is not an audit receipt and contains no password, session token, TOTP secret or recovery code.',
  '-- Generator: workers/W02-identity/scripts/neon/generate-auth007-mfa-pending-restart-grant-postgres-migration.mjs',
  '-- Do not hand-edit. Regenerate from the canonical migration and contract.',
  '',
  'CREATE TABLE IF NOT EXISTS public.auth_mfa_pending_restart_grants (',
  '  grant_id TEXT PRIMARY KEY,',
  '  user_id TEXT NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,',
  '  session_id TEXT NOT NULL,',
  '  factor_id TEXT NOT NULL,',
  "  factor_fingerprint TEXT NOT NULL CHECK (factor_fingerprint ~ '^[0-9a-f]{64}$'),",
  "  grant_hash TEXT NOT NULL UNIQUE CHECK (grant_hash ~ '^[0-9a-f]{64}$'),",
  '  expires_at TIMESTAMPTZ NOT NULL,',
  '  consumed_at TIMESTAMPTZ,',
  '  created_at TIMESTAMPTZ NOT NULL DEFAULT now()',
  ');',
  '',
  'CREATE INDEX IF NOT EXISTS idx_auth_mfa_pending_restart_grants_user_expiry',
  '  ON public.auth_mfa_pending_restart_grants (user_id, expires_at);',
  '',
  'GRANT SELECT, INSERT, UPDATE, DELETE',
  '  ON TABLE public.auth_mfa_pending_restart_grants',
  '  TO luckread_runtime;',
  '',
].join('\n')
writeFileSync(outputPath, sql)
console.log('W02_AUTH007_MFA_PENDING_RESTART_GRANT_POSTGRES_MIGRATION_GENERATION_PASS')
