import assert from 'node:assert/strict'
import test from 'node:test'
import {
  assertManifestPrefixRows,
  assertRemoteApplyConfirmation,
  assertRemoteApplyScope,
  assertLegacyEnvelopeRetirementPreflight,
  assertPreservedExistingBusinessTableCounts,
  classifyOwnerTables,
  enforceVerifiedNeonConnectionString,
  extractSqlEffects,
  isRemoteApplyReleased,
  stripOuterTransaction,
  resolveLocalStopAfterOrder,
  validateLocalTarget,
  validateRemoteNeonTarget,
} from './run-schema-migrations.mjs'

const manifestEntries = [
  { order: 100, ownerWorker: 'W01', migrationId: 'W01-BASELINE', kind: 'PAYLOAD_NATIVE' },
  { order: 200, ownerWorker: 'W02', migrationId: 'W02-CORE', kind: 'GENERATED_POSTGRESQL_SQL' },
]
const checksums = [
  { migrationId: 'W01-BASELINE', artifactSha256: 'a'.repeat(64), manifestEntrySha256: '1'.repeat(64) },
  { migrationId: 'W02-CORE', artifactSha256: 'b'.repeat(64), manifestEntrySha256: '2'.repeat(64) },
]
const rows = [
  {
    domain_id: 'D1-01', database_name: 'luckread', owner_worker: 'W01',
    migration_id: 'W01-BASELINE', migration_order: 100, migration_kind: 'PAYLOAD_NATIVE',
    artifact_sha256: 'a'.repeat(64), manifest_entry_sha256: '1'.repeat(64),
    source_commit_sha: 'c'.repeat(40),
  },
  {
    domain_id: 'D1-01', database_name: 'luckread', owner_worker: 'W02',
    migration_id: 'W02-CORE', migration_order: 200, migration_kind: 'GENERATED_POSTGRESQL_SQL',
    artifact_sha256: 'b'.repeat(64), manifest_entry_sha256: '2'.repeat(64),
    source_commit_sha: 'd'.repeat(40),
  },
]


test('allows local prefix rehearsal and only the reviewed remote migration scopes', () => {
  assert.deepEqual(
    resolveLocalStopAfterOrder(['--local-only', '--stop-after-order=100'], true, manifestEntries),
    { order: 100, count: 1 },
  )
  assert.equal(resolveLocalStopAfterOrder(['--local-only'], true, manifestEntries), null)
  assert.throws(
    () => resolveLocalStopAfterOrder(['--stop-after-order=150'], true, manifestEntries),
    /exact D1-01 manifest order/,
  )
  assert.throws(
    () => resolveLocalStopAfterOrder(['--stop-after-order=abc'], true, manifestEntries),
    /exact positive manifest order/,
  )
  assert.throws(
    () => resolveLocalStopAfterOrder(['--stop-after-order=100', '--stop-after-order=200'], true, manifestEntries),
    /only once/,
  )
  assert.throws(
    () => resolveLocalStopAfterOrder(['--stop-after-order=100'], false, manifestEntries),
    /requires local rehearsal or the reviewed remote registration scope/,
  )
  const registrationEntries = [
    { order: 770 }, { order: 790 }, { order: 800 }, { order: 810 }, { order: 820 }, { order: 830 },
    { order: 840 }, { order: 850 }, { order: 855 }, { order: 860 }, { order: 870 }, { order: 880 }, { order: 890 },
  ]
  assert.deepEqual(
    resolveLocalStopAfterOrder(['--remote-neon', '--stop-after-order=855'], false, registrationEntries, true),
    { order: 855, count: 9 },
  )
  assert.throws(
    () => resolveLocalStopAfterOrder(['--remote-neon', '--stop-after-order=850'], false, registrationEntries, true),
    /individually confirmed reviewed prefixes at orders 855, 860, 870, 880 and 890/,
  )
  assert.deepEqual(
    resolveLocalStopAfterOrder(['--remote-neon', '--stop-after-order=860'], false, registrationEntries, true),
    { order: 860, count: 10 },
  )
  assert.deepEqual(
    resolveLocalStopAfterOrder(['--remote-neon', '--stop-after-order=870'], false, registrationEntries, true),
    { order: 870, count: 11 },
  )
  assert.deepEqual(
    resolveLocalStopAfterOrder(['--remote-neon', '--stop-after-order=880'], false, registrationEntries, true),
    { order: 880, count: 12 },
  )
  assert.deepEqual(
    resolveLocalStopAfterOrder(['--remote-neon', '--stop-after-order=890'], false, registrationEntries, true),
    { order: 890, count: 13 },
  )
})
test('remote apply runtime scope accepts only individually reviewed orders 855, 860, 870, 880 and 890', () => {
  for (const order of [855, 860, 870, 880, 890]) {
    assert.equal(assertRemoteApplyScope({ order }), true)
  }
  for (const order of [850, 865, 875, 885, 895, undefined]) {
    assert.throws(() => assertRemoteApplyScope({ order }), /exact separately confirmed reviewed prefix through order 855, 860, 870, 880 or 890/)
  }
})

test('requires distinct exact confirmations for each reviewed D1-01 prefix', () => {
  assert.equal(assertRemoteApplyConfirmation({ order: 855 }, 'APPLY_REVIEWED_SCHEMA_D1_01_REGISTRATION_LUCKREAD'), true)
  assert.equal(assertRemoteApplyConfirmation({ order: 860 }, 'APPLY_REVIEWED_SCHEMA_D1_01_ORDER_860_RETIREMENT_LUCKREAD'), true)
  assert.equal(assertRemoteApplyConfirmation({ order: 870 }, 'APPLY_REVIEWED_SCHEMA_D1_01_ORDER_870_REGISTRATION_LIFECYCLE_LUCKREAD'), true)
  assert.equal(assertRemoteApplyConfirmation({ order: 880 }, 'APPLY_REVIEWED_SCHEMA_D1_01_ORDER_880_LOGIN_SPRAY_GRANTS_LUCKREAD'), true)
  assert.equal(assertRemoteApplyConfirmation({ order: 890 }, 'APPLY_REVIEWED_SCHEMA_D1_01_ORDER_890_MFA_PENDING_RESTART_LUCKREAD'), true)
  assert.throws(() => assertRemoteApplyConfirmation({ order: 860 }, 'APPLY_REVIEWED_SCHEMA_D1_01_REGISTRATION_LUCKREAD'), /does not match/)
  assert.throws(() => assertRemoteApplyConfirmation({ order: 855 }, 'APPLY_REVIEWED_SCHEMA_D1_01_ORDER_860_RETIREMENT_LUCKREAD'), /does not match/)
  assert.throws(() => assertRemoteApplyConfirmation({ order: 870 }, 'APPLY_REVIEWED_SCHEMA_D1_01_ORDER_860_RETIREMENT_LUCKREAD'), /does not match/)
  assert.throws(() => assertRemoteApplyConfirmation({ order: 880 }, 'APPLY_REVIEWED_SCHEMA_D1_01_ORDER_890_MFA_PENDING_RESTART_LUCKREAD'), /does not match/)
  assert.throws(() => assertRemoteApplyConfirmation({ order: 890 }, 'APPLY_REVIEWED_SCHEMA_D1_01_ORDER_880_LOGIN_SPRAY_GRANTS_LUCKREAD'), /does not match/)
  assert.throws(() => assertRemoteApplyConfirmation({ order: 850 }, 'anything'), /does not match/)
})

test('order 860 requires exactly two rows, all IN_PROGRESS and expired by database time', () => {
  assert.deepEqual(assertLegacyEnvelopeRetirementPreflight({
    totalRows: 2, inProgressRows: 2, expiredRows: 2, eligibleRows: 2,
  }), { status: 'EXACTLY_TWO_EXPIRED_IN_PROGRESS_ROWS', rowCount: 2 })
  for (const unsafe of [
    { totalRows: 1, inProgressRows: 1, expiredRows: 1, eligibleRows: 1 },
    { totalRows: 3, inProgressRows: 3, expiredRows: 3, eligibleRows: 3 },
    { totalRows: 2, inProgressRows: 1, expiredRows: 2, eligibleRows: 1 },
    { totalRows: 2, inProgressRows: 2, expiredRows: 1, eligibleRows: 1 },
    { totalRows: 2, inProgressRows: 2, expiredRows: 2, eligibleRows: 1 },
  ]) assert.throws(() => assertLegacyEnvelopeRetirementPreflight(unsafe), /exactly two IN_PROGRESS rows/)
  assert.throws(() => assertLegacyEnvelopeRetirementPreflight({}), /invalid aggregate/)
})

test('allows only the explicit order-860 retirement table exception in preserved-row postflight', () => {
  assert.equal(assertPreservedExistingBusinessTableCounts(
    { auth_registration_envelopes: 2, role_assignments: 5 },
    { role_assignments: 5 },
    ['auth_registration_envelopes'],
  ), true)
  assert.throws(() => assertPreservedExistingBusinessTableCounts(
    { auth_registration_envelopes: 2, role_assignments: 5 },
    { role_assignments: 5 },
  ), /missing from postflight/)
  assert.throws(() => assertPreservedExistingBusinessTableCounts(
    { auth_registration_envelopes: 2, role_assignments: 5 },
    { role_assignments: 4 },
    ['auth_registration_envelopes'],
  ), /row count decreased: role_assignments/)
})

test('accepts only the disposable local PostgreSQL target', () => {
  assert.equal(validateLocalTarget('postgresql://local:secret@127.0.0.1:5432/luckread_schema').valid, true)
  assert.equal(validateLocalTarget('postgresql://local:secret@postgres:5432/luckread_schema').valid, true)
  assert.equal(validateLocalTarget('postgresql://owner:secret@ep-example.neon.tech/luckread?sslmode=require').valid, false)
  assert.equal(validateLocalTarget('postgresql://local:secret@127.0.0.1:5433/luckread_schema').valid, false)
  assert.equal(validateLocalTarget('postgresql://local:secret@127.0.0.1:5432/other').valid, false)
})

test('accepts only the exact D1-01 Neon target with required channel binding', () => {
  const host = 'ep-example-pooler.c-3.ap-southeast-1.aws.neon.tech'
  const base = 'postgresql://owner:secret@' + host + '/luckread?channel_binding=require'
  const requireMode = base + '&sslmode=require'
  const verifyFull = base + '&sslmode=verify-full'
  assert.equal(validateRemoteNeonTarget(requireMode).valid, true)
  assert.equal(validateRemoteNeonTarget(verifyFull).valid, true)
  assert.equal(validateRemoteNeonTarget('postgresql://owner:secret@ep-example.neon.tech/luckread?sslmode=require&channel_binding=require').valid, true)
  assert.equal(validateRemoteNeonTarget(requireMode.replace('/luckread?', '/luckreadpro?')).valid, false)
  assert.equal(validateRemoteNeonTarget(requireMode.replace(host, 'db.example.com')).valid, false)
  assert.equal(validateRemoteNeonTarget(requireMode.replace('sslmode=require', 'sslmode=disable')).valid, false)
  assert.equal(validateRemoteNeonTarget(requireMode.replace('channel_binding=require&', '')).valid, false)
  assert.equal(validateRemoteNeonTarget(requireMode.replace('@' + host, '@' + host + ':6432')).valid, false)
  assert.equal(validateRemoteNeonTarget(requireMode.replace('channel_binding=require', 'channel_binding=prefer')).valid, false)
  const effective = new URL(enforceVerifiedNeonConnectionString(requireMode))
  assert.equal(effective.searchParams.get('sslmode'), 'verify-full')
  assert.equal(effective.searchParams.get('channel_binding'), 'require')
})

test('releases only D1-01 when its review is valid and keeps the other four domains blocked', () => {
  const reviewEvidenceRef = 'contracts/database/neon-d1-01-remote-runner-review.v1.json'
  const blockedManifest = {
    remoteApplyReady: false,
    execution: { runnerStatus: 'NOT_IMPLEMENTED', remoteApplyReady: false },
  }
  const blockedLedger = {
    remoteApplyReady: false,
    execution: { runnerStatus: 'NOT_IMPLEMENTED', remoteApplyReady: false },
  }
  assert.equal(isRemoteApplyReleased(blockedManifest, blockedLedger), false)

  const manifest = {
    remoteApplyReady: true,
    execution: {
      runnerStatus: 'IMPLEMENTED_AND_REVIEWED',
      remoteApplyReady: true,
      reviewEvidenceRef,
    },
  }
  const ledger = {
    remoteApplyReady: false,
    execution: {
      runnerStatus: 'IMPLEMENTED_FOR_D1_01_ONLY',
      remoteApplyReady: false,
      domainReadiness: {
        'D1-01': {
          runnerStatus: 'IMPLEMENTED_AND_REVIEWED',
          remoteApplyReady: true,
          reviewEvidenceRef,
        },
        'D1-02': { runnerStatus: 'NOT_IMPLEMENTED', remoteApplyReady: false },
        'D1-03': { runnerStatus: 'NOT_IMPLEMENTED', remoteApplyReady: false },
        'D1-04': { runnerStatus: 'NOT_IMPLEMENTED', remoteApplyReady: false },
        'D1-05': { runnerStatus: 'NOT_IMPLEMENTED', remoteApplyReady: false },
      },
    },
  }
  assert.equal(isRemoteApplyReleased(manifest, ledger), true)

  const unsafe = structuredClone(ledger)
  unsafe.execution.domainReadiness['D1-02'] = {
    runnerStatus: 'IMPLEMENTED_AND_REVIEWED',
    remoteApplyReady: true,
  }
  assert.equal(isRemoteApplyReleased(manifest, unsafe), false)

  const globallyEnabled = structuredClone(ledger)
  globallyEnabled.remoteApplyReady = true
  assert.equal(isRemoteApplyReleased(manifest, globallyEnabled), false)

  const wrongReview = structuredClone(manifest)
  wrongReview.execution.reviewEvidenceRef = 'contracts/other-review.json'
  assert.equal(isRemoteApplyReleased(wrongReview, ledger), false)
})
test('keeps D1-01 available when D1-02 is independently reviewed and released', () => {
  const d1Review = 'contracts/database/neon-d1-01-remote-runner-review.v1.json'
  const d2Review = 'contracts/database/neon-d1-02-remote-runner-review.v1.json'
  const d1Manifest = {
    remoteApplyReady: true,
    execution: { runnerStatus: 'IMPLEMENTED_AND_REVIEWED', remoteApplyReady: true, reviewEvidenceRef: d1Review },
  }
  const ledger = {
    remoteApplyReady: false,
    execution: {
      runnerStatus: 'IMPLEMENTED_FOR_D1_01_AND_D1_02_ONLY',
      remoteApplyReady: false,
      domainReadiness: {
        'D1-01': { runnerStatus: 'IMPLEMENTED_AND_REVIEWED', remoteApplyReady: true, reviewEvidenceRef: d1Review },
        'D1-02': { runnerStatus: 'IMPLEMENTED_AND_REVIEWED', remoteApplyReady: true, reviewEvidenceRef: d2Review },
        'D1-03': { runnerStatus: 'NOT_IMPLEMENTED', remoteApplyReady: false },
        'D1-04': { runnerStatus: 'NOT_IMPLEMENTED', remoteApplyReady: false },
        'D1-05': { runnerStatus: 'NOT_IMPLEMENTED', remoteApplyReady: false },
      },
    },
  }
  assert.equal(isRemoteApplyReleased(d1Manifest, ledger), true)
  const missingReview = structuredClone(ledger)
  delete missingReview.execution.domainReadiness['D1-02'].reviewEvidenceRef
  assert.equal(isRemoteApplyReleased(d1Manifest, missingReview), false)
  const globalReady = structuredClone(ledger)
  globalReady.remoteApplyReady = true
  assert.equal(isRemoteApplyReleased(d1Manifest, globalReady), false)
})
test('strips only an exact outer BEGIN/COMMIT wrapper', () => {
  const sql = '-- generated schema\n\nBEGIN;\nCREATE TABLE demo (id TEXT);\nCOMMIT;\n'
  assert.equal(stripOuterTransaction(sql, 'demo'), '-- generated schema\n\n\nCREATE TABLE demo (id TEXT);')
})

test('rejects a half-formed outer transaction wrapper', () => {
  assert.throws(() => stripOuterTransaction('BEGIN;\nCREATE TABLE demo (id TEXT);', 'broken'), /incomplete outer transaction/)
})

test('extracts created/altered/dropped table effects and required extensions', () => {
  assert.deepEqual(
    extractSqlEffects('CREATE EXTENSION IF NOT EXISTS btree_gist; CREATE TABLE "user" (id text); ALTER TABLE public."user" ADD COLUMN name text; GRANT INSERT ON TABLE public.auth_registration_operations TO luckread_runtime; GRANT UPDATE (decision_id) ON TABLE public.auth_registration_risk_decisions TO luckread_runtime; DROP TABLE IF EXISTS public.old_user;'),
    { tables: ['auth_registration_operations', 'auth_registration_risk_decisions', 'user'], droppedTables: ['old_user'], extensions: ['btree_gist'] },
  )
})

test('does not accept SQL comments as declared table effects', () => {
  assert.deepEqual(
    extractSqlEffects('-- GRANT INSERT ON TABLE public.fake_table TO luckread_runtime;'),
    { tables: [], droppedTables: [], extensions: [] },
  )
})

test('accepts an exact manifest prefix with artifact and manifest checksums', () => {
  assert.deepEqual(assertManifestPrefixRows(manifestEntries, checksums, rows), manifestEntries)
  assert.deepEqual(assertManifestPrefixRows(manifestEntries, checksums, rows.slice(0, 1)), manifestEntries.slice(0, 1))
})

test('rejects ledger rows that are missing, reordered, unknown or checksum-drifted', () => {
  assert.throws(() => assertManifestPrefixRows(manifestEntries, checksums, []), /non-empty ordered prefix/)
  assert.throws(() => assertManifestPrefixRows(manifestEntries, checksums, [rows[1]]), /does not exactly match/)
  const drifted = structuredClone(rows)
  drifted[0].artifact_sha256 = 'f'.repeat(64)
  assert.throws(() => assertManifestPrefixRows(manifestEntries, checksums, drifted), /does not exactly match/)
  assert.throws(() => assertManifestPrefixRows(manifestEntries, checksums, [...rows, rows[1]]), /non-empty ordered prefix/)
})


test('separates identity, empty business and explicitly preserved existing business tables', () => {
  assert.deepEqual(
    classifyOwnerTables([
      'account', 'consents', 'auth_007_mfa_publication_journal', 'auth_013_publication_journal', 'auth_email_verification_send_budgets', 'auth_registration_global_budgets', 'auth_registration_operations', 'auth_registration_risk_decisions', 'auth_registration_envelopes', 'auth_unverified_registration_lifecycle_actions', 'payload_migrations',
      'redirects', 'role_assignments', 'role_authorization_versions',
      'session', 'twoFactor', 'user', 'users', 'verification',
    ]),
    {
      identityTables: ['account', 'session', 'user', 'verification'],
      preservedExistingBusinessTables: [
        'consents', 'auth_007_mfa_publication_journal', 'auth_013_publication_journal', 'auth_email_verification_send_budgets', 'auth_registration_global_budgets', 'auth_registration_operations', 'auth_registration_risk_decisions', 'auth_registration_envelopes', 'auth_unverified_registration_lifecycle_actions', 'role_assignments', 'role_authorization_versions', 'twoFactor',
      ],
      businessTables: ['redirects', 'users'],
    },
  )
})

test('preserves existing business table row counts without importing or deleting rows', () => {
  assert.equal(assertPreservedExistingBusinessTableCounts(
    { consents: 2, auth_007_mfa_publication_journal: 1, auth_013_publication_journal: 1, auth_email_verification_send_budgets: 1, auth_registration_global_budgets: 3, auth_registration_operations: 3, auth_registration_risk_decisions: 3, auth_registration_envelopes: 2, role_assignments: 10, role_authorization_versions: 10 },
    { consents: 2, auth_007_mfa_publication_journal: 1, auth_013_publication_journal: 1, auth_email_verification_send_budgets: 1, auth_registration_global_budgets: 3, auth_registration_operations: 3, auth_registration_risk_decisions: 3, auth_registration_envelopes: 2, role_assignments: 10, role_authorization_versions: 10 },
  ), true)
  assert.throws(
    () => assertPreservedExistingBusinessTableCounts(
      { auth_013_publication_journal: 1 },
      { auth_013_publication_journal: 0 },
    ),
    /row count decreased: auth_013_publication_journal/,
  )
  assert.throws(
    () => assertPreservedExistingBusinessTableCounts(
      { auth_013_publication_journal: 1 },
      {},
    ),
    /missing from postflight: auth_013_publication_journal/,
  )
  assert.equal(assertPreservedExistingBusinessTableCounts(
    { auth_registration_envelopes: 2, role_assignments: 10, role_authorization_versions: 10 },
    { auth_registration_envelopes: 3, role_assignments: 11, role_authorization_versions: 10 },
  ), true)
  assert.throws(
    () => assertPreservedExistingBusinessTableCounts(
      { auth_registration_envelopes: 2, role_assignments: 10 },
      { auth_registration_envelopes: 1, role_assignments: 10 },
    ),
    /row count decreased: auth_registration_envelopes/,
  )
  assert.throws(
    () => assertPreservedExistingBusinessTableCounts(
      { role_assignments: 10 },
      {},
    ),
    /missing from postflight: role_assignments/,
  )
  assert.equal(assertPreservedExistingBusinessTableCounts(
    { auth_registration_envelopes: 0 },
    {},
  ), true)
  assert.throws(
    () => assertPreservedExistingBusinessTableCounts(
      { auth_registration_envelopes: 2 },
      {},
    ),
    /missing from postflight: auth_registration_envelopes/,
  )
})





test('preserves W02 registration operation rows and fails closed on loss', () => {
  assert.equal(assertPreservedExistingBusinessTableCounts(
    { auth_registration_operations: 3 },
    { auth_registration_operations: 3 },
  ), true)
  assert.throws(
    () => assertPreservedExistingBusinessTableCounts(
      { auth_registration_operations: 3 },
      { auth_registration_operations: 2 },
    ),
    /row count decreased: auth_registration_operations/,
  )
  assert.throws(
    () => assertPreservedExistingBusinessTableCounts(
      { auth_registration_operations: 3 },
      {},
    ),
    /missing from postflight: auth_registration_operations/,
  )
})

test('preserves existing AUTH-007 MFA publication journal rows and fails closed on loss', () => {
  assert.equal(assertPreservedExistingBusinessTableCounts(
    { auth_007_mfa_publication_journal: 1 },
    { auth_007_mfa_publication_journal: 1 },
  ), true)
  assert.throws(
    () => assertPreservedExistingBusinessTableCounts(
      { auth_007_mfa_publication_journal: 1 },
      { auth_007_mfa_publication_journal: 0 },
    ),
    /row count decreased: auth_007_mfa_publication_journal/,
  )
  assert.throws(
    () => assertPreservedExistingBusinessTableCounts(
      { auth_007_mfa_publication_journal: 1 },
      {},
    ),
    /missing from postflight: auth_007_mfa_publication_journal/,
  )
})

test('preserves existing consent records and fails closed on loss', () => {
  assert.equal(assertPreservedExistingBusinessTableCounts(
    { consents: 2 },
    { consents: 2 },
  ), true)
  assert.throws(
    () => assertPreservedExistingBusinessTableCounts(
      { consents: 2 },
      { consents: 1 },
    ),
    /row count decreased: consents/,
  )
  assert.throws(
    () => assertPreservedExistingBusinessTableCounts(
      { consents: 2 },
      {},
    ),
    /missing from postflight: consents/,
  )
})

test('preserves W02 registration risk-decision rows and fails closed on loss', () => {
  assert.equal(assertPreservedExistingBusinessTableCounts(
    { auth_registration_risk_decisions: 3 },
    { auth_registration_risk_decisions: 3 },
  ), true)
  assert.throws(
    () => assertPreservedExistingBusinessTableCounts(
      { auth_registration_risk_decisions: 3 },
      { auth_registration_risk_decisions: 2 },
    ),
    /row count decreased: auth_registration_risk_decisions/,
  )
  assert.throws(
    () => assertPreservedExistingBusinessTableCounts(
      { auth_registration_risk_decisions: 3 },
      {},
    ),
    /missing from postflight: auth_registration_risk_decisions/,
  )
})

test('preserves W02 global registration budget rows and fails closed on loss', () => {
  assert.equal(assertPreservedExistingBusinessTableCounts(
    { auth_registration_global_budgets: 3 },
    { auth_registration_global_budgets: 3 },
  ), true)
  assert.throws(
    () => assertPreservedExistingBusinessTableCounts(
      { auth_registration_global_budgets: 3 },
      { auth_registration_global_budgets: 2 },
    ),
    /row count decreased: auth_registration_global_budgets/,
  )
  assert.throws(
    () => assertPreservedExistingBusinessTableCounts(
      { auth_registration_global_budgets: 3 },
      {},
    ),
    /missing from postflight: auth_registration_global_budgets/,
  )
})

test('preserves W02 email verification send-budget rows and fails closed on loss', () => {
  assert.equal(assertPreservedExistingBusinessTableCounts(
    { auth_email_verification_send_budgets: 1 },
    { auth_email_verification_send_budgets: 1 },
  ), true)
  assert.throws(
    () => assertPreservedExistingBusinessTableCounts(
      { auth_email_verification_send_budgets: 1 },
      { auth_email_verification_send_budgets: 0 },
    ),
    /row count decreased: auth_email_verification_send_budgets/,
  )
  assert.throws(
    () => assertPreservedExistingBusinessTableCounts(
      { auth_email_verification_send_budgets: 1 },
      {},
    ),
    /missing from postflight: auth_email_verification_send_budgets/,
  )
})

test('preserves W02 unverified-registration lifecycle action rows and fails closed on loss', () => {
  assert.equal(assertPreservedExistingBusinessTableCounts(
    { auth_unverified_registration_lifecycle_actions: 8 },
    { auth_unverified_registration_lifecycle_actions: 8 },
  ), true)
  assert.throws(
    () => assertPreservedExistingBusinessTableCounts(
      { auth_unverified_registration_lifecycle_actions: 8 },
      { auth_unverified_registration_lifecycle_actions: 7 },
    ),
    /row count decreased: auth_unverified_registration_lifecycle_actions/,
  )
  assert.throws(
    () => assertPreservedExistingBusinessTableCounts(
      { auth_unverified_registration_lifecycle_actions: 8 },
      {},
    ),
    /missing from postflight: auth_unverified_registration_lifecycle_actions/,
  )
})


test('preserves existing Better Auth two-factor enrollment rows and fails closed on loss', () => {
  assert.equal(assertPreservedExistingBusinessTableCounts(
    { twoFactor: 1 },
    { twoFactor: 1 },
  ), true)
  assert.throws(
    () => assertPreservedExistingBusinessTableCounts(
      { twoFactor: 1 },
      { twoFactor: 0 },
    ),
    /row count decreased: twoFactor/,
  )
  assert.throws(
    () => assertPreservedExistingBusinessTableCounts(
      { twoFactor: 1 },
      {},
    ),
    /missing from postflight: twoFactor/,
  )
})
