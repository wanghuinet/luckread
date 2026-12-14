import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  gitBlobSha1,
  verifyD104SharedRunnerReview,
} from './review-d1-04-shared-runner-independent.mjs'

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const readRawSource = (relativePath) => readFileSync(path.join(repositoryRoot, relativePath), 'utf8')
const reviewPath = 'contracts/database/neon-d1-04-shared-runner-independent-review.v1.json'
const receiptContractPath = 'contracts/database/neon-d1-04-w07-jurisdiction-policy-admission-receipts-schema.v1.json'
const receiptContractFixture = (() => {
  const contract = JSON.parse(readRawSource(receiptContractPath))
  contract.status = 'W07_JURISDICTION_POLICY_ADMISSION_RECEIPTS_POSTGRES18_REHEARSAL_PASSED_TEST_FIXTURE'
  contract.verification.localRehearsalEvidence = {
    status: 'LOCAL_POSTGRES18_REHEARSAL_PASSED',
    postgresVersion: '18.6',
    workflowRunId: 123456789,
    verifiedHeadSha: 'a'.repeat(40),
    artifactId: 123456789,
    artifactSha256: 'sha256:' + 'a'.repeat(64),
    catalog: { tables: 28, explicitIndexes: 49, constraintIndexes: 50, triggers: 110, triggerFunctions: 10, foreignKeys: 0, businessRows: 0 },
    fixtureRowsAfterRollback: 0,
    remoteNeonTouched: false,
    cloudflareD1Touched: false,
    businessDataImported: false,
    productionCutoverAuthorized: false,
  }
  return JSON.stringify(contract, null, 2) + '\n'
})()
const singleArticleContractPath = 'contracts/database/neon-d1-04-w07-single-article-order-line-type-schema.v1.json'
const singleArticleContractFixture = (() => {
  const contract = JSON.parse(readRawSource(singleArticleContractPath))
  contract.status = 'W07_SINGLE_ARTICLE_ORDER_LINE_TYPE_POSTGRES18_REHEARSAL_PASSED_TEST_FIXTURE'
  contract.verification.localRehearsalEvidence = {
    status: 'LOCAL_POSTGRES18_REHEARSAL_PASSED',
    postgresVersion: '18.6',
    workflowRunId: 123456790,
    verifiedHeadSha: 'b'.repeat(40),
    artifactId: 123456790,
    artifactSha256: 'sha256:' + 'b'.repeat(64),
    catalog: { tables: 28, businessRows: 0 },
    fixtureRowsAfterRollback: 0,
    remoteNeonTouched: false,
    cloudflareD1Touched: false,
    businessDataImported: false,
    productionCutoverAuthorized: false,
  }
  return JSON.stringify(contract, null, 2) + '\n'
})()
const creatorRevenueContractPath = 'contracts/database/neon-d1-04-w07-creator-revenue-allocation-schema.v1.json'
const creatorRevenueContractFixture = (() => {
  const contract = JSON.parse(readRawSource(creatorRevenueContractPath))
  contract.status = 'W07_CREATOR_REVENUE_ALLOCATION_POSTGRES18_REHEARSAL_PASSED_TEST_FIXTURE'
  contract.verification.localRehearsalEvidence = {
    status: 'LOCAL_POSTGRES18_REHEARSAL_PASSED', postgresVersion: '18.6', workflowRunId: 123456791,
    verifiedHeadSha: 'c'.repeat(40),
    catalog: { tables: 3, explicitIndexes: 6, constraintIndexes: 7, triggers: 5, triggerFunctions: 2, foreignKeys: 3, businessRows: 0 },
    fixtureRowsAfterRollback: 0, remoteNeonTouched: false, cloudflareD1Touched: false,
    businessDataImported: false, productionCutoverAuthorized: false,
  }
  contract.verification.cumulativeLocalRehearsalEvidence = {
    status: 'CUMULATIVE_D1_04_POSTGRES18_REHEARSAL_PASSED', postgresVersion: '18.6', workflowRunId: 123456792,
    verifiedHeadSha: 'd'.repeat(40),
    catalog: { tables: 27, explicitIndexes: 50, constraintIndexes: 48, triggers: 109, triggerFunctions: 11, foreignKeys: 3, businessRows: 0 },
    fixtureRowsAfterRollback: 0, remoteNeonTouched: false, cloudflareD1Touched: false,
    businessDataImported: false, productionCutoverAuthorized: false,
  }
  return JSON.stringify(contract, null, 2) + '\n'
})()
const reviewFixture = (() => {
  const review = JSON.parse(readRawSource(reviewPath))
  const creatorPin = review.review.reviewedSourcePins.find((item) => item.path === creatorRevenueContractPath)
  if (!creatorPin) throw new Error('creator revenue schema contract must be pinned')
  creatorPin.gitBlobSha1 = gitBlobSha1(creatorRevenueContractFixture)
  const pin = review.review.reviewedSourcePins.find((item) => item.path === receiptContractPath)
  if (!pin) throw new Error('receipt schema contract must be pinned')
  pin.gitBlobSha1 = gitBlobSha1(receiptContractFixture)
  const singleArticlePin = review.review.reviewedSourcePins.find((item) => item.path === singleArticleContractPath)
  if (!singleArticlePin) throw new Error('single article schema contract must be pinned')
  singleArticlePin.gitBlobSha1 = gitBlobSha1(singleArticleContractFixture)
  return JSON.stringify(review, null, 2) + '\n'
})()
const readSource = (relativePath) => relativePath === creatorRevenueContractPath
  ? creatorRevenueContractFixture
  : relativePath === receiptContractPath
    ? receiptContractFixture
    : relativePath === singleArticleContractPath
    ? singleArticleContractFixture
    : relativePath === reviewPath
      ? reviewFixture
      : readRawSource(relativePath)

function overrideSource(pathToChange, mutate, updatePin = true) {
  const original = readSource(pathToChange)
  const changed = mutate(original)
  const review = JSON.parse(readSource(reviewPath))
  if (updatePin) {
    const pin = review.review.reviewedSourcePins.find((item) => item.path === pathToChange)
    assert.ok(pin, 'changed source must be pinned by the independent review contract')
    pin.gitBlobSha1 = gitBlobSha1(changed)
  }
  const overrides = new Map([
    [pathToChange, changed],
    [reviewPath, JSON.stringify(review)],
  ])
  return (relativePath) => overrides.has(relativePath)
    ? overrides.get(relativePath)
    : readSource(relativePath)
}

test('independently verifies W07 D1-04 owners, seven source migrations, twelve PG artifacts and PG18 evidence', () => {
  const result = verifyD104SharedRunnerReview({ readSource })
  assert.equal(result.status, 'D1_04_SHARED_RUNNER_INDEPENDENT_LOCAL_REVIEW_PASS')
  assert.deepEqual(result.physicalTablesByWorker, { W07: 29 })
  assert.deepEqual(result.catalog, {
    tables: 27,
    explicitIndexes: 50,
    finalTriggers: 109,
    triggerFunctions: 11,
    foreignKeys: 3,
    controlSeedRows: 1,
    businessRows: 0,
  })
  assert.deepEqual(result.triggerReplacement.dropped, [{
    name: 'payment_provider_events_terminal_immutable',
    migration: 6,
  }])
  assert.deepEqual(result.triggerReplacement.initiallyCreated, [{
    name: 'payment_provider_events_terminal_immutable',
    migration: 1,
  }])
  assert.deepEqual(result.triggerReplacement.recreated, [{
    name: 'payment_provider_events_terminal_immutable',
    migration: 6,
  }])
  assert.equal(result.safety.remoteApplyReady, false)
})

test('fails closed if the single-article migration does not admit the contract item type', () => {
  const artifactPath = 'workers/W07-subscription-commerce/src/neon-postgres-migrations-d1-04/0010_w07_d1_04_single_article_order_line_type.sql'
  const source = overrideSource(artifactPath, (text) => text.replaceAll("'SINGLE_ARTICLE'", "'CONTENT_ONLY'"))
  assert.throws(
    () => verifyD104SharedRunnerReview({ readSource: source }),
    /SINGLE_ARTICLE slice must only extend the existing order_lines item_type check constraint/,
  )
})

test('fails closed if D1-04 shared manifest enables remote apply', () => {
  const manifestPath = 'contracts/database/neon-d1-04-shared-migration-manifest.v1.json'
  const source = overrideSource(manifestPath, (text) => {
    const manifest = JSON.parse(text)
    manifest.remoteApplyReady = true
    return JSON.stringify(manifest)
  })
  assert.throws(
    () => verifyD104SharedRunnerReview({ readSource: source }),
    /manifest target, local rehearsal, empty-business-data or remote-apply restrictions drifted/,
  )
})

test('fails closed if any D1-04 ledger entry is attributed to another Worker', () => {
  const manifestPath = 'contracts/database/neon-d1-04-shared-migration-manifest.v1.json'
  const source = overrideSource(manifestPath, (text) => {
    const manifest = JSON.parse(text)
    manifest.entries[2].ownerWorker = 'W10'
    return JSON.stringify(manifest)
  })
  assert.throws(
    () => verifyD104SharedRunnerReview({ readSource: source }),
    /ordered W07 schema\/ledger owner mapping drifted/,
  )
})

test('fails closed if W07 D1-04 historical source UUID is retargeted in its finance contract', () => {
  const financeContractPath = 'contracts/database/neon-d1-04-w07-order-payment-schema.v1.json'
  const source = overrideSource(financeContractPath, (text) => {
    const finance = JSON.parse(text)
    finance.target.cloudflareD1DatabaseUuid = '00000000-0000-4000-8000-000000000000'
    return JSON.stringify(finance)
  })
  assert.throws(
    () => verifyD104SharedRunnerReview({ readSource: source }),
    /schema contract target or safety declaration drifted/,
  )
})

test('fails closed if the PAY-004 scheduler seed values drift in the manifest', () => {
  const manifestPath = 'contracts/database/neon-d1-04-shared-migration-manifest.v1.json'
  const source = overrideSource(manifestPath, (text) => {
    const manifest = JSON.parse(text)
    manifest.seedRows[0].rows[0].state_id = 'other-scheduler'
    return JSON.stringify(manifest)
  })
  assert.throws(
    () => verifyD104SharedRunnerReview({ readSource: source }),
    /PAY-004 scheduler control seed must match its exact W07 contract row/,
  )
})

test('fails closed if an artifact adds another INSERT beyond the one scheduler control row', () => {
  const artifactPath = 'workers/W07-subscription-commerce/src/neon-postgres-migrations-d1-04/0006_w07_d1_04_payment_method_revocation.sql'
  const source = overrideSource(artifactPath, (text) =>
    text + "\nINSERT INTO payment_method_revocation_requests(request_id) VALUES ('unapproved');\n",
  )
  assert.throws(
    () => verifyD104SharedRunnerReview({ readSource: source }),
    /only the PAY-004 scheduler control metadata row may be inserted/,
  )
})

test('fails closed if the payment-provider trigger replacement DROP is removed', () => {
  const artifactPath = 'workers/W07-subscription-commerce/src/neon-postgres-migrations-d1-04/0006_w07_d1_04_payment_method_revocation.sql'
  const source = overrideSource(artifactPath, (text) =>
    text.replace(
      'DROP TRIGGER IF EXISTS payment_provider_events_terminal_immutable ON payment_provider_events;',
      '-- removed unapproved trigger drop',
    ),
  )
  assert.throws(
    () => verifyD104SharedRunnerReview({ readSource: source }),
    /trigger is recreated without a preceding DROP/,
  )
})

test('fails closed if a cross-domain foreign key is added', () => {
  const artifactPath = 'workers/W07-subscription-commerce/src/neon-postgres-migrations-d1-04/0006_w07_d1_04_payment_method_revocation.sql'
  const source = overrideSource(artifactPath, (text) =>
    text.replace(
      'request_id TEXT PRIMARY KEY NOT NULL',
      'request_id TEXT PRIMARY KEY NOT NULL REFERENCES public.users(user_id)',
    ),
  )
  assert.throws(
    () => verifyD104SharedRunnerReview({ readSource: source }),
    /foreign keys must remain empty except for PAY-007 allocation self-references and the settlement statement-version reference/,
  )
})

test('fails closed on a reviewed source Git blob mismatch', () => {
  const manifestPath = 'contracts/database/neon-d1-04-shared-migration-manifest.v1.json'
  const source = overrideSource(manifestPath, (text) => text + '\n', false)
  assert.throws(
    () => verifyD104SharedRunnerReview({ readSource: source }),
    /reviewed source drifted/,
  )
})


test('keeps the default W07 runtime D1-free with both existing Neon Hyperdrive domains', () => {
  const wrangler = JSON.parse(readSource('workers/W07-subscription-commerce/wrangler.jsonc'))
  assert.deepEqual(wrangler.d1_databases ?? [], [])
  assert.equal(wrangler.vars.W07_DATABASE_DRIVER, 'neon')
  assert.equal(wrangler.vars.W07_MEMBERSHIP_DATABASE_DRIVER, 'neon')
  assert.ok(wrangler.hyperdrive.some((binding) =>
    binding.binding === 'HYPERDRIVE_MEMBERSHIP_DB' && binding.id === '0c53a1bb9bc0484bac146e8ae2d3158b'))
  assert.ok(wrangler.hyperdrive.some((binding) =>
    binding.binding === 'HYPERDRIVE_FINANCE_DB' && binding.id === '3ae15e6dfb5e4b44979eee30e1d5ede4'))
  const result = verifyD104SharedRunnerReview({ readSource })
  assert.equal(result.status, 'D1_04_SHARED_RUNNER_INDEPENDENT_LOCAL_REVIEW_PASS')
})

test('admits W07 Neon runtime selection after D1-04 remote schema application', () => {
  const wranglerPath = 'workers/W07-subscription-commerce/wrangler.jsonc'
  const source = overrideSource(wranglerPath, (text) => {
    const wrangler = JSON.parse(text)
    wrangler.vars.W07_DATABASE_DRIVER = 'neon'
    return JSON.stringify(wrangler)
  })
  const result = verifyD104SharedRunnerReview({ readSource: source })
  assert.equal(result.status, 'D1_04_SHARED_RUNNER_INDEPENDENT_LOCAL_REVIEW_PASS')
})

test('fails closed if W07 Neon runtime is selected before D1-04 remote schema application', () => {
  const wranglerPath = 'workers/W07-subscription-commerce/wrangler.jsonc'
  const bootstrapPath = 'contracts/database/neon-five-domain-schema-bootstrap.v1.json'
  const withNeon = overrideSource(wranglerPath, (text) => {
    const wrangler = JSON.parse(text)
    wrangler.vars.W07_DATABASE_DRIVER = 'neon'
    return JSON.stringify(wrangler)
  })
  const source = (relativePath) => {
    if (relativePath !== bootstrapPath) return withNeon(relativePath)
    const bootstrap = JSON.parse(readSource(bootstrapPath))
    const finance = bootstrap.domains.find((domain) => domain.domainId === 'D1-04')
    finance.remoteSchemaApplied = false
    finance.status = 'D1_04_SCHEMA_NOT_APPLIED'
    return JSON.stringify(bootstrap)
  }
  assert.throws(
    () => verifyD104SharedRunnerReview({ readSource: source }),
    /W07 Neon runtime cannot be selected before D1-04 remote schema application is recorded/,
  )
})

test('rejects a Merchant/Seller ledger entry attributed outside W07', () => {
  const manifestPath = 'contracts/database/neon-d1-04-shared-migration-manifest.v1.json'
  const source = overrideSource(manifestPath, (text) => {
    const manifest = JSON.parse(text)
    manifest.entries[6].ownerWorker = 'W10'
    return JSON.stringify(manifest)
  })
  assert.throws(() => verifyD104SharedRunnerReview({ readSource: source }), new RegExp('ordered W07 schema/ledger owner mapping drifted'))
})
