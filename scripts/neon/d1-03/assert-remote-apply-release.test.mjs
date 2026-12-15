import test from 'node:test'
import assert from 'node:assert/strict'
import { validateD103PartialReleaseState, validateD103CurrentTargetIdentity } from './assert-remote-apply-release.mjs'

const currentTarget = {
  databaseName: 'luckread_governance',
  neonProjectId: 'green-breeze-99154276',
  branchId: 'br-holy-base-bik2d9ym',
  neonHost: 'ep-super-frog-biems925-pooler.c-5.ap-southeast-1.aws.neon.tech',
  hyperdriveConfigId: 'c631df6c907b4664ab7863dbb31e5314',
  runtimeRole: 'luckread_governance_runtime',
}
const migrationIds = [
  'd1-03-w06-moderation-schema-v1',
  'd1-03-w06-merchant-market-review-v1',
  'd1-03-w06-jurisdiction-policy-review-v1',
  'd1-03-w06-provider-capability-review-v1',
  'd1-03-w06-rights-commercial-license-review-v1',
  'd1-03-w09-platform-schema-v1',
  'd1-03-w10-async-execution-schema-v1',
]
const omittedEntities = ['Appeal','PlatformRuntime','ReconciliationOperation','RecoveryOperation','Campaign','GrowthOperation']
const baseline = {
  domainId: 'D1-03',
  databaseName: 'luckread_governance',
  cloudflareD1DatabaseUuid: 'bda1d247-a371-4244-91ae-aef96034db7f',
  postgresMajor: 18,
  remoteApplyReady: false,
  businessDataImport: false,
  productionCutoverAuthorized: false,
  currentTarget,
  runtimeRole: { name: 'luckread_governance_runtime', leastPrivilege: { databaseConnect: true, publicSchemaOwner: false, roleMembershipCount: 0, ownedPublicObjects: 0, sequencePrivileges: 'USAGE_AND_SELECT_ON_ALL_PUBLIC_SEQUENCES', tablePrivileges: { select: 28, insert: 27, update: 27, delete: 27, ledgerWrite: false } } },
  expected: { tables: 27, explicitIndexes: 34, triggers: 10, triggerFunctions: 5, foreignKeys: 2, businessRows: 0, controlSeedRows: 0 },
  entries: migrationIds.map(migrationId => ({ migrationId })),
}
const review = {
  target: {
    domainId: 'D1-03',
    databaseName: 'luckread_governance',
    scope: 'schema-only',
    ...currentTarget,
    runtimeRole: 'luckread_governance_runtime',
  },
  scope: {
    kind: 'ADMITTED_MANIFEST_ENTRIES_ONLY',
    migrationCount: 7,
    migrationIds,
    tables: 27,
    explicitIndexes: 34,
    triggers: 10,
    triggerFunctions: 5,
    foreignKeys: 2,
    businessRows: 0,
    controlSeedRows: 0,
    fullDomainSchemaComplete: false,
    omittedEntitiesRemainUnadmitted: true,
    runtimeRolePrivileges: { name: 'luckread_governance_runtime', loginRequired: true, superuser: false, createRole: false, createDatabase: false, replication: false, bypassRls: false, databaseConnect: true, publicSchemaUsage: true, publicSchemaCreate: false, publicSchemaOwner: false, roleMembershipCount: 0, ownedPublicObjects: 0, tablePrivileges: { total: 28, select: 28, insert: 27, update: 27, delete: 27, migrationLedgerWrite: false }, sequencePrivileges: 'USAGE_AND_SELECT_ON_ALL_PUBLIC_SEQUENCES' },
    omittedEntities,
  },
  remoteApplyReady: false,
  businessDataImport: false,
  productionCutoverAuthorized: false,
}

test('accepts only the exact seven-entry D1-03 partial schema scope bound to the current target', () => {
  assert.equal(validateD103PartialReleaseState({ manifest: baseline, review }), true)
})

test('rejects an eighth migration or any drift in the seven-entry object inventory', () => {
  const expanded = structuredClone(baseline)
  expanded.entries.splice(1, 0, { migrationId: 'd1-03-unreviewed-extra-v1' })
  expanded.expected = { ...expanded.expected, tables: 28 }
  assert.equal(validateD103PartialReleaseState({ manifest: expanded, review }), false)
})

test('blocks a historical D1-03 runner review when its Neon target is not the current project', () => {
  const historicalReview = structuredClone(review)
  historicalReview.target.neonProjectId = 'historical-project'
  historicalReview.target.branchId = 'historical-branch'
  historicalReview.target.neonHost = 'ep-icy-breeze-azdp8x8q-pooler.c-3.ap-southeast-1.aws.neon.tech'
  historicalReview.target.hyperdriveConfigId = '7c8831416c18494faee04b96aa551cb9'
  const currentTargetAudit = { domains: { 'D1-03': currentTarget } }
  const result = validateD103CurrentTargetIdentity({ review: historicalReview, currentTargetAudit })
  assert.equal(result.valid, false)
  assert.ok(result.errors.some(error => error.includes('Neon project ID')))
  assert.ok(result.errors.some(error => error.includes('Neon host')))
  assert.ok(result.errors.some(error => error.includes('Hyperdrive ID')))
})

test('accepts the current D1-03 project, branch, host and Hyperdrive identity', () => {
  const currentTargetAudit = { domains: { 'D1-03': currentTarget } }
  assert.equal(validateD103CurrentTargetIdentity({ review, currentTargetAudit }).valid, true)
})
