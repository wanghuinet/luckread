import test from 'node:test'
import assert from 'node:assert/strict'
import { validateD1_02RemoteRunnerReview } from './remote-runner-review.mjs'

const reviewedFiles = [
  ".github/workflows/neon-d1-02-full-local-rehearsal.yml",
  ".github/workflows/neon-w03-d1-02-postgres-schema.yml",
  "contracts/database/neon-d1-02-combined-schema.v1.json",
  "contracts/database/neon-d1-02-schema-sources.v1.json",
  "scripts/neon/d1-02/assert-remote-apply-release.test.mjs",
  "scripts/neon/d1-02/verify-combined-schema-contract.test.mjs",
  "workers/W03-content/src/neon-postgres-migrations/0002_w03_d1_02_content_snowflake_timestamp_bigint.sql",
  "workers/W03-content/scripts/neon/verify-d1-02-content-postgres-schema.sql",
  "workers/W03-content/migrations/0012_content_snowflake_id_allocator.sql",
  "workers/W03-content/src/content-snowflake-id.ts",
  ".github/workflows/neon-d1-02-reviewed-remote-schema-apply.yml",
  "contracts/database/neon-d1-02-migration-manifest.v1.json",
  "contracts/database/neon-schema-migration-ledger.v1.json",
  "scripts/neon/d1-02/assert-remote-apply-release.mjs",
  "scripts/neon/d1-02/schema-only-runner.mjs",
  "scripts/neon/d1-02/schema-only-runner.test.mjs",
  "scripts/neon/d1-01/0001_schema_migration_ledger.sql",
  "workers/W03-content/src/neon-postgres-migrations/0001_w03_d1_02_content_schema.sql",
  "workers/W05-social/src/neon-postgres-migrations/0001_w05_d1_02_social_schema.sql",
  "scripts/neon/d1-02/verify-combined-postgres-schema.sql",
  "scripts/neon/d1-02/verify-combined-schema-contract.mjs",
  "scripts/neon/run-schema-migrations.mjs",
  "scripts/neon/run-schema-migrations.test.mjs",
  "scripts/neon/d1-01-migration-manifest.mjs",
  "scripts/neon/plan-d1-01-schema-migrations.mjs",
  "scripts/neon/assert-d1-01-migration-ledger-ready.mjs",
  "contracts/database/neon-d1-01-remote-runner-review.v1.json",
  "workers/W03-content/src/neon-postgres-migrations/0003_w03_content_quote_post_relationship.sql",
  "workers/W03-content/src/neon-postgres-migrations/0005_w03_content_translations.sql",
  "contracts/database/W03-CONTENT-TRANSLATIONS-NEON-SCHEMA-v1.0.md",
  "workers/W05-social/scripts/neon/generate-d1-02-postgres-migration.mjs",
  "workers/W05-social/scripts/neon/generate-d1-02-postgres-migration.test.mjs",
  "scripts/neon/d1-02/remote-runner-review.test.mjs",
  "scripts/neon/d1-02/remote-runner-review.mjs",
  "workers/W05-social/src/neon-postgres-migrations/0002_w05_messaging_core.sql",
  "workers/W05-social/src/neon-postgres-migrations/0003_w05_message_requests.sql",
  "workers/W05-social/src/neon-postgres-migrations/0004_w05_messaging_attachments.sql",
  "workers/W05-social/src/neon-postgres-migrations/0005_w05_messaging_lifecycle.sql",
  "workers/W05-social/src/neon-postgres-migrations/0006_w05_messaging_groups.sql",
  "workers/W05-social/src/neon-postgres-migrations/0007_w05_messaging_transactional_outbox.sql",
  "workers/W05-social/src/neon-postgres-migrations/0008_w05_messaging_group_outbox.sql",
  "workers/W05-social/src/neon-postgres-migrations/0009_w05_messaging_membership_fencing.sql"
]
const sha = 'a'.repeat(40)
const review = {
  status: 'AI_REVIEW_PASS_NO_BLOCKING_FINDINGS',
  repository: 'wanghuinet/luckread',
  target: { domainId:'D1-02', databaseName:'luckreadpro', databaseUuid:'6c342634-97f6-4248-9f4a-85772af4f22c', neonHost:'ep-falling-breeze-bi4ggthe.c-5.ap-southeast-1.aws.neon.tech', postgresMajor:18, scope:'schema-only', businessDataImport:false, productionCutoverAuthorized:false },
  review: {
    reviewer:'GPT-6',
    reviewType:'GPT-6 code-path audit plus current-main SHA and CI evidence reconciliation',
    reviewedAt:'2026-12-29',
    reviewedMainSha:'a8cd2fd6a76cd5307ed32b4d2da769c829eb48b4',
    implementationMergeSha:'a8cd2fd6a76cd5307ed32b4d2da769c829eb48b4',
    result:'NO_BLOCKING_FINDINGS',
    formalGitHubReviewSubmissions:0,
    findings:[],
    limitations:[
      'PR #1643 had no submitted GitHub review records; this is a GPT-6 review record, not a human approval.',
      'Remote Neon DDL has not been executed.',
      'GitHub repository secrets cannot be enumerated by this review tool.',
      'The database UUID is pinned as user-provided Neon metadata; the PostgreSQL protocol does not expose this UUID as a SQL identity field.'
    ],
    reviewedFiles:reviewedFiles.map(path=>({path,gitBlobSha1:sha})),
  },
  verificationEvidence:{
    fullD1_02LocalPostgres18Rehearsal:{runId:52371134703,headSha:'a8cd2fd6a76cd5307ed32b4d2da769c829eb48b4',conclusion:'success',url:'https://github.com/wanghuinet/luckread/actions/runs/52371134703'},
    remoteRunnerGuardsNoCredentials:{runId:52370616886,headSha:'49694ed01371115267277096cb7b13acd68daeb5',conclusion:'success',url:'https://github.com/wanghuinet/luckread/actions/runs/52370616886',remoteApplyJob:'skipped'},
    contractAdmission:{runId:49608242457,headSha:'eb272dc006ba2e565bb10e8aac1553ce2bce26b4',conclusion:'success',url:'https://github.com/wanghuinet/luckread/actions/runs/49608242457'},
    mapping0StructuralGate:{runId:49540461032,headSha:'32256cfbeff0f05036a8b26d3be89fcefe170999',conclusion:'success',url:'https://github.com/wanghuinet/luckread/actions/runs/49540461032'},
    featureInventory:{runId:49608242470,headSha:'eb272dc006ba2e565bb10e8aac1553ce2bce26b4',conclusion:'success',url:'https://github.com/wanghuinet/luckread/actions/runs/49608242470'},
    w05PostgresRuntimeRehearsal:{runId:49538678358,headSha:'eb272dc006ba2e565bb10e8aac1553ce2bce26b4',conclusion:'success',url:'https://github.com/wanghuinet/luckread/actions/runs/49538678358'}
  },
  safety:{remoteNeonDdlExecuted:false,cloudflareD1Touched:false,businessDataImported:false,productionCutoverAuthorized:false,manualWorkflowDispatchRequired:true,exactConfirmationRequired:'APPLY_REVIEWED_SCHEMA_D1_02_LUCKREADPRO'}
}

test('accepts the exact reviewed D1-02 schema-only implementation and current-main CI evidence', () => {
  const result = validateD1_02RemoteRunnerReview({ review, currentHead: 'b'.repeat(40), hashBlob:()=>sha, isAncestor:()=>true })
  assert.equal(result.valid, true)
  assert.deepEqual(result.errors, [])
})

test('rejects source drift, non-ancestor review and mismatched evidence', () => {
  assert.equal(validateD1_02RemoteRunnerReview({ review, currentHead:'b'.repeat(40), hashBlob:()=> 'f'.repeat(40), isAncestor:()=>true }).valid, false)
  assert.equal(validateD1_02RemoteRunnerReview({ review, currentHead:'b'.repeat(40), hashBlob:()=>sha, isAncestor:()=>false }).valid, false)
  const badEvidence=structuredClone(review)
  badEvidence.verificationEvidence.contractAdmission.runId=1
  assert.equal(validateD1_02RemoteRunnerReview({ review:badEvidence, currentHead:'b'.repeat(40), hashBlob:()=>sha, isAncestor:()=>true }).valid, false)
})

test('allows the PR-only no-credential guard evidence while requiring current-main ancestry for the other CI evidence', () => {
  const isAncestor = (ancestor, descendant) => ancestor !== '49694ed01371115267277096cb7b13acd68daeb5'
  const result = validateD1_02RemoteRunnerReview({ review, currentHead:'b'.repeat(40), hashBlob:()=>sha, isAncestor })
  assert.equal(result.valid, true, JSON.stringify(result.errors))
  const bad = structuredClone(review)
  bad.verificationEvidence.contractAdmission.headSha = '49694ed01371115267277096cb7b13acd68daeb5'
  assert.equal(validateD1_02RemoteRunnerReview({ review:bad, currentHead:'b'.repeat(40), hashBlob:()=>sha, isAncestor }).valid, false)
})

test('rejects any assertion that remote DDL or business data import already happened', () => {
  const bad=structuredClone(review)
  bad.safety.businessDataImported=true
  assert.equal(validateD1_02RemoteRunnerReview({ review:bad, currentHead:'b'.repeat(40), hashBlob:()=>sha, isAncestor:()=>true }).valid, false)
})
