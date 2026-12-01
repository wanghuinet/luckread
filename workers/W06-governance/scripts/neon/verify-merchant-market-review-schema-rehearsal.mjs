import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

const requireFromW02 = createRequire(new URL('../../../W02-identity/package.json', import.meta.url))
const { Pool } = requireFromW02('pg')
const connectionString = process.env.D1_03_W06_LOCAL_DATABASE_URL
if (!connectionString) throw new Error('D1_03_W06_LOCAL_DATABASE_URL is required')
const target = new URL(connectionString)
if (!['127.0.0.1','localhost','postgres'].includes(target.hostname) ||
    target.port !== '5432' || target.pathname !== '/luckread_d1_03_w06_rehearsal') {
  throw new Error('Refusing to rehearse outside disposable local PostgreSQL luckread_d1_03_w06_rehearsal')
}
const artifactPath = 'workers/W06-governance/src/neon-postgres-migrations/0002_w06_d1_03_merchant_market_review.sql'
const sourcePath = 'workers/W06-governance/migrations/0004_merchant_market_review_v1.sql'
const artifactSha256 = createHash('sha256').update(await readFile(new URL('../../../../'+artifactPath,import.meta.url))).digest('hex')
const sourceSha256 = createHash('sha256').update(await readFile(new URL('../../../../'+sourcePath,import.meta.url))).digest('hex')
const pool = new Pool({connectionString,max:2,connectionTimeoutMillis:5000})
const client = await pool.connect()
const checks = {exactThreeTables:false,threeExplicitIndexes:false,sixConstraintIndexes:false,twoAppendOnlyTriggers:false,oneTriggerFunction:false,noForeignKeys:false,updateRejected:false,deleteRejected:false,fixtureRollbackVerified:false,emptyBusinessTables:false}
const marker = 'mmr-pg18-' + randomUUID().replaceAll('-','')
try {
  const catalog = await client.query(`
    SELECT
      (SELECT count(*)::int FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('merchant_market_review_requests','merchant_market_review_decisions','merchant_market_review_idempotency')) AS tables,
      (SELECT count(*)::int FROM pg_indexes WHERE schemaname='public' AND indexname IN ('ix_merchant_market_review_requests_queue','ix_merchant_market_review_decisions_subject','ix_merchant_market_review_idempotency_expiry')) AS explicit_indexes,
      (SELECT count(*)::int FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid WHERE t.relname IN ('merchant_market_review_requests','merchant_market_review_decisions','merchant_market_review_idempotency') AND c.contype IN ('p','u')) AS constraint_indexes,
      (SELECT count(*)::int FROM pg_trigger tg JOIN pg_class t ON t.oid=tg.tgrelid WHERE NOT tg.tgisinternal AND t.relname='merchant_market_review_decisions') AS triggers,
      (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='w06_merchant_market_review_decision_immutable') AS trigger_functions,
      (SELECT count(*)::int FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid WHERE t.relname IN ('merchant_market_review_requests','merchant_market_review_decisions','merchant_market_review_idempotency') AND c.contype='f') AS foreign_keys,
      (SELECT (SELECT count(*) FROM merchant_market_review_requests)+(SELECT count(*) FROM merchant_market_review_decisions)+(SELECT count(*) FROM merchant_market_review_idempotency))::int AS business_rows
  `)
  const c = catalog.rows[0]
  checks.exactThreeTables = c.tables === 3
  checks.threeExplicitIndexes = c.explicit_indexes === 3
  checks.sixConstraintIndexes = c.constraint_indexes === 6
  checks.twoAppendOnlyTriggers = c.triggers === 2
  checks.oneTriggerFunction = c.trigger_functions === 1
  checks.noForeignKeys = c.foreign_keys === 0
  checks.emptyBusinessTables = c.business_rows === 0
  assert.deepEqual(checks,{exactThreeTables:true,threeExplicitIndexes:true,sixConstraintIndexes:true,twoAppendOnlyTriggers:true,oneTriggerFunction:true,noForeignKeys:true,emptyBusinessTables:true,updateRejected:false,deleteRejected:false,fixtureRollbackVerified:false})
  await client.query('BEGIN')
  await client.query(`INSERT INTO merchant_market_review_decisions
    (decision_id,review_request_id,merchant_id,creator_id,market_code,association_version,declaration_version,policy_version,outcome,reviewer_user_id,reviewer_scope,reason_code,evidence_refs_json,effective_at,expires_at,created_at)
    VALUES ($1,$2,$3,$4,'US-CA',1,1,'policy-v1','APPROVED','reviewer-v1','platform','MARKET_VERIFIED','[]'::jsonb,now(),NULL,now())`,
    [marker+'-decision',marker+'-request',marker+'-merchant',marker+'-creator'])
  await client.query('SAVEPOINT before_update')
  try { await client.query('UPDATE merchant_market_review_decisions SET reason_code=$1 WHERE decision_id=$2',['ALTERED',marker+'-decision']) }
  catch { checks.updateRejected=true; await client.query('ROLLBACK TO SAVEPOINT before_update') }
  await client.query('SAVEPOINT before_delete')
  try { await client.query('DELETE FROM merchant_market_review_decisions WHERE decision_id=$1',[marker+'-decision']) }
  catch { checks.deleteRejected=true; await client.query('ROLLBACK TO SAVEPOINT before_delete') }
  await client.query('ROLLBACK')
  const remaining = await client.query(`SELECT
    (SELECT count(*)::int FROM merchant_market_review_requests WHERE review_request_id LIKE $1) +
    (SELECT count(*)::int FROM merchant_market_review_decisions WHERE decision_id LIKE $1) +
    (SELECT count(*)::int FROM merchant_market_review_idempotency WHERE id LIKE $1) AS rows`,[marker+'%'])
  checks.fixtureRollbackVerified = remaining.rows[0].rows === 0
  assert.ok(checks.updateRejected && checks.deleteRejected && checks.fixtureRollbackVerified)
  const report = {
    status:'W06_MERCHANT_MARKET_REVIEW_SCHEMA_REHEARSAL_PASSED',
    sourceCommitSha:process.env.REHEARSAL_SOURCE_COMMIT_SHA ?? null,
    databaseName:target.pathname.slice(1),
    postgresMajor:Number((await client.query('SHOW server_version_num')).rows[0].server_version_num.toString().slice(0,2)),
    migrationArtifact:artifactPath,
    migrationArtifactSha256:artifactSha256,
    sourceMigration:sourcePath,
    sourceMigrationSha256:sourceSha256,
    catalog:{tables:c.tables,explicitIndexes:c.explicit_indexes,constraintIndexes:c.constraint_indexes,triggers:c.triggers,triggerFunctions:c.trigger_functions,foreignKeys:c.foreign_keys,businessRows:c.business_rows},
    ...checks,
    remainingFixtureRows:0,
    remoteNeonTouched:false,
    cloudflareD1Touched:false,
    businessDataImported:false,
    productionCutoverAuthorized:false,
  }
  const output=process.env.D1_03_W06_MARKET_REVIEW_POSTGRES_REPORT ?? 'artifacts/neon/d1-03-w06-merchant-market-review-postflight.json'
  await mkdir(dirname(output),{recursive:true})
  await writeFile(output,JSON.stringify(report,null,2)+'\n')
  process.stdout.write('W06_MERCHANT_MARKET_REVIEW_SCHEMA_REHEARSAL_PASSED '+JSON.stringify(report)+'\n')
} finally { client.release(); await pool.end() }
