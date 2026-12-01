import test from 'node:test'
import assert from 'node:assert/strict'
import { validateD103PartialReleaseState } from './assert-remote-apply-release.mjs'

const baseline = {
  domainId: 'D1-03', databaseName: 'luckread_governance',
  cloudflareD1DatabaseUuid: 'bda1d247-a371-4244-91ae-aef96034db7f',
  postgresMajor: 18, remoteApplyReady: false, businessDataImport: false,
  productionCutoverAuthorized: false,
  expected: { tables: 15, explicitIndexes: 22, triggers: 2, triggerFunctions: 1, foreignKeys: 2, businessRows: 0, controlSeedRows: 0 },
  entries: [
    { migrationId: 'd1-03-w06-moderation-schema-v1' },
    { migrationId: 'd1-03-w09-platform-schema-v1' },
    { migrationId: 'd1-03-w10-async-execution-schema-v1' },
  ],
}
const review = {
  target: { domainId: 'D1-03', databaseName: 'luckread_governance', scope: 'schema-only' },
  scope: { kind: 'ADMITTED_MANIFEST_ENTRIES_ONLY', migrationCount: 3, tables: 15,
    fullDomainSchemaComplete: false, omittedEntitiesRemainUnadmitted: true,
    omittedEntities: ['Appeal','PlatformRuntime','ReconciliationOperation','RecoveryOperation','Campaign','GrowthOperation'] },
  remoteApplyReady: false, businessDataImport: false, productionCutoverAuthorized: false,
}

test('accepts only the exact previously reviewed three-entry partial scope', () => {
  assert.equal(validateD103PartialReleaseState({ manifest: baseline, review }), true)
})

test('keeps an expanded four-entry candidate blocked pending scope recertification', () => {
  const expanded = structuredClone(baseline)
  expanded.entries.splice(1, 0, { migrationId: 'd1-03-w06-merchant-market-review-v1' })
  expanded.expected = { ...expanded.expected, tables: 18, explicitIndexes: 25, triggers: 4, triggerFunctions: 2 }
  assert.equal(validateD103PartialReleaseState({ manifest: expanded, review }), false)
})
