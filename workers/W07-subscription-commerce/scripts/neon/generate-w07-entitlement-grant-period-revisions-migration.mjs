import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
const scriptDirectory=dirname(fileURLToPath(import.meta.url))
const workerRoot=resolve(scriptDirectory,'../..')
const templatePath=resolve(scriptDirectory,'templates/w07-entitlement-grant-period-revisions-postgres.sql')
const outputPath=resolve(workerRoot,'src/neon-postgres-migrations/0006_w07_entitlement_grant_period_revisions.sql')
const sql=readFileSync(templatePath,'utf8')
const required=['ALTER TABLE membership_entitlement_grant_events','expires_at_before','expires_at_after','BEGIN;','COMMIT;']
for(const token of required) if(!sql.includes(token)) throw new Error('W07 grant period revision migration template missing: '+token)
if(/DROP\s+TABLE|TRUNCATE\s+TABLE|DELETE\s+FROM/i.test(sql)) throw new Error('Grant history migration must be additive')
mkdirSync(dirname(outputPath),{recursive:true})
writeFileSync(outputPath,'-- GENERATED FILE. Do not hand-edit.\n-- Regenerate with scripts/neon/generate-w07-entitlement-grant-period-revisions-migration.mjs.\n-- Source template: scripts/neon/templates/w07-entitlement-grant-period-revisions-postgres.sql.\n\n'+sql)
console.log('W07_ENTITLEMENT_GRANT_PERIOD_REVISIONS_MIGRATION_GENERATION_PASS')
