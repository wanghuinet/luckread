import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
const scriptDirectory=dirname(fileURLToPath(import.meta.url))
const workerRoot=resolve(scriptDirectory,'../..')
const outputPath=resolve(workerRoot,'src/neon-postgres-migrations/0005_w07_d1_01_entitlement_grants.sql')
const templatePath=resolve(scriptDirectory,'templates/w07-entitlement-grants-postgres.sql')
const sql=readFileSync(templatePath,'utf8')
const required=['CREATE TABLE membership_entitlement_grants','membership_entitlement_grants_source_identity_unique','ADMIN_COMPLIMENTARY','w06_audit_event_id','CREATE TABLE membership_entitlement_grant_events','membership_entitlement_grant_events_version_unique','membership_entitlement_grant_events_idempotency_unique','membership_entitlement_grant_events_immutable_update','BEGIN;','COMMIT;','FOR EACH ROW EXECUTE FUNCTION w07_reject_entitlement_grant_event_mutation()']
for(const token of required) if(!sql.includes(token)) throw new Error('W07 entitlement grant migration template missing: '+token)
if(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:public\.)?(?:orders?|payments?|refunds?|ledger_entries)\b/i.test(sql)) throw new Error('D1-04 finance tables cannot be added to D1-01')
mkdirSync(dirname(outputPath),{recursive:true})
writeFileSync(outputPath,'-- GENERATED FILE. Do not hand-edit.\n-- Regenerate with scripts/neon/generate-w07-entitlement-grants-postgres-migration.mjs.\n-- Source template: scripts/neon/templates/w07-entitlement-grants-postgres.sql.\n\n'+sql)
console.log('W07_ENTITLEMENT_GRANTS_POSTGRES_MIGRATION_GENERATION_PASS')
