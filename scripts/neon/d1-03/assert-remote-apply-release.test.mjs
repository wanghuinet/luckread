import test from 'node:test'
import assert from 'node:assert/strict'
import { validateD103PartialReleaseState, validateD103CurrentTargetIdentity } from './assert-remote-apply-release.mjs'

const baseline = {
  domainId: 'D1-03', databaseName: 'luckread_governance',
  cloudflareD1DatabaseUuid: 'bda1d247-a371-4244-91ae-aef96034db7f',
  postgresMajor: 18, remoteApplyReady: false, businessDataImport: false,
  productionCutoverAuthorized: false,
  expected: { tables: 27, explicitIndexes: 34, triggers: 10, triggerFunctions: 5, foreignKeys: 2, businessRows: 0, controlSeedRows: 0 },
  entries: [
    { migrationId: 'd1-03-w06-moderation-schema-v1' },
    { migrationId: 'd1-03-w06-merchant-market-review-v1' },
    { migrationId: 'd1-03-w06-jurisdiction-policy-review-v1' },
    { migrationId: 'd1-03-w06-provider-capability-review-v1' },
    { migrationId: 'd1-03-w06-rights-commercial-license-review-v1' },
    { migrationId: 'd1-03-w09-platform-schema-v1' },
    { migrationId: 'd1-03-w10-async-execution-schema-v1' },
  ],
}
const review = {
  target: { domainId: 'D1-03', databaseName: 'luckread_governance', scope: 'schema-only' },
  scope: { kind: 'ADMITTED_MANIFEST_ENTRIES_ONLY', migrationCount: 7, tables: 27,
    fullDomainSchemaComplete: false, omittedEntitiesRemainUnadmitted: true,
    omittedEntities: ['Appeal','PlatformRuntime','ReconciliationOperation','RecoveryOperation','Campaign','GrowthOperation'] },
  remoteApplyReady: false, businessDataImport: false, productionCutoverAuthorized: false,
}

test('accepts only the exact previously reviewed three-entry partial scope', () => {
  assert.equal(validateD103PartialReleaseState({ manifest: baseline, review }), true)
})

test('keeps an expanded four-entry candidate blocked pending scope recertification', () => {
  const expanded = structuredClone(baseline)
  expanded.entries.push({ migrationId: 'd1-03-extra-unreviewed-schema-v1' })
  expanded.expected = { ...expanded.expected, tables: 28 }
  assert.equal(validateD103PartialReleaseState({ manifest: expanded, review }), false)
})

test('blocks the historical D1-03 runner review when its Neon target is not the current project', () => {
  const currentTargetAudit = {
    domains: {
      'D1-03': {
        databaseName: 'luckread_governance',
        neonProjectId: 'green-breeze-99154276',
        branchId: 'br-holy-base-bik2d9ym',
        neonHost: 'ep-super-frog-biems925-pooler.c-5.ap-southeast-1.aws.neon.tech',
        hyperdriveConfigId: 'c631df6c907b4664ab7863dbb31e5314',
      },
    },
  }
  const result = validateD103CurrentTargetIdentity({ review, currentTargetAudit })
  assert.equal(result.valid, false)
  assert.ok(result.errors.some((error) => error.includes('Neon project ID')))
  assert.ok(result.errors.some((error) => error.includes('Neon host')))
  assert.ok(result.errors.some((error) => error.includes('Hyperdrive ID')))
})

test('accepts a D1-03 review only after its project, branch, host and Hyperdrive are re-pinned', () => {
  const currentTargetAudit = {
    domains: {
      'D1-03': {
        databaseName: 'luckread_governance',
        neonProjectId: 'green-breeze-99154276',
        branchId: 'br-holy-base-bik2d9ym',
        neonHost: 'ep-super-frog-biems925-pooler.c-5.ap-southeast-1.aws.neon.tech',
        hyperdriveConfigId: 'c631df6c907b4664ab7863dbb31e5314',
      },
    },
  }
  const reviewed = structuredClone(review)
  Object.assign(reviewed.target, {
    neonProjectId: 'green-breeze-99154276',
    branchId: 'br-holy-base-bik2d9ym',
    neonHost: 'ep-super-frog-biems925-pooler.c-5.ap-southeast-1.aws.neon.tech',
    hyperdriveConfigId: 'c631df6c907b4664ab7863dbb31e5314',
  })
  assert.equal(validateD103CurrentTargetIdentity({ review: reviewed, currentTargetAudit }).valid, true)
})
