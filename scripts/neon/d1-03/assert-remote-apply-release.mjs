import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { validateD103RemoteRunnerReview, D103_REVIEW_REF } from './remote-runner-review.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const fail = (message) => { throw new Error('D1-03 partial remote release gate: ' + message) }

function readJson(base, path) {
  return JSON.parse(readFileSync(resolve(base, path), 'utf8'))
}

export function validateD103PartialReleaseState({ manifest, review } = {}) {
  const expectedIds = [
    'd1-03-w06-moderation-schema-v1',
    'd1-03-w06-merchant-market-review-v1',
    'd1-03-w06-jurisdiction-policy-review-v1',
    'd1-03-w06-provider-capability-review-v1',
    'd1-03-w06-rights-commercial-license-review-v1',
    'd1-03-w09-platform-schema-v1',
    'd1-03-w10-async-execution-schema-v1',
  ]
  const expectedOmitted = [
    'Appeal','PlatformRuntime','ReconciliationOperation',
    'RecoveryOperation','Campaign','GrowthOperation',
  ].sort()
  const omitted = [...(review?.scope?.omittedEntities ?? [])].sort()
  return manifest?.domainId === 'D1-03' &&
    manifest?.databaseName === 'luckread_governance' &&
    manifest?.cloudflareD1DatabaseUuid === 'bda1d247-a371-4244-91ae-aef96034db7f' &&
    manifest?.postgresMajor === 18 &&
    manifest?.remoteApplyReady === false &&
    manifest?.businessDataImport === false &&
    manifest?.productionCutoverAuthorized === false &&
    manifest?.expected?.tables === 27 &&
    manifest?.expected?.explicitIndexes === 34 &&
    manifest?.expected?.triggers === 10 &&
    manifest?.expected?.triggerFunctions === 5 &&
    manifest?.expected?.foreignKeys === 2 &&
    manifest?.expected?.businessRows === 0 &&
    manifest?.expected?.controlSeedRows === 0 &&
    manifest?.runtimeRole?.name === 'luckread_governance_runtime' &&
    manifest?.runtimeRole?.leastPrivilege?.tablePrivileges?.select === 28 &&
    manifest?.runtimeRole?.leastPrivilege?.tablePrivileges?.insert === 27 &&
    manifest?.runtimeRole?.leastPrivilege?.tablePrivileges?.update === 27 &&
    manifest?.runtimeRole?.leastPrivilege?.tablePrivileges?.delete === 27 &&
    manifest?.runtimeRole?.leastPrivilege?.tablePrivileges?.ledgerWrite === false &&
    manifest?.runtimeRole?.leastPrivilege?.databaseConnect === true &&
    manifest?.runtimeRole?.leastPrivilege?.publicSchemaOwner === false &&
    manifest?.runtimeRole?.leastPrivilege?.roleMembershipCount === 0 &&
    manifest?.runtimeRole?.leastPrivilege?.ownedPublicObjects === 0 &&
    manifest?.runtimeRole?.leastPrivilege?.sequencePrivileges === 'USAGE_AND_SELECT_ON_ALL_PUBLIC_SEQUENCES' &&
    JSON.stringify(manifest?.entries?.map((entry) => entry.migrationId)) === JSON.stringify(expectedIds) &&
    review?.target?.domainId === 'D1-03' &&
    review?.target?.databaseName === 'luckread_governance' &&
    review?.target?.scope === 'schema-only' &&
    review?.target?.neonProjectId === manifest?.currentTarget?.neonProjectId &&
    review?.target?.branchId === manifest?.currentTarget?.branchId &&
    review?.target?.neonHost === manifest?.currentTarget?.neonHost &&
    review?.target?.hyperdriveConfigId === manifest?.currentTarget?.hyperdriveConfigId &&
    review?.target?.runtimeRole === manifest?.runtimeRole?.name &&
    review?.scope?.kind === 'ADMITTED_MANIFEST_ENTRIES_ONLY' &&
    review?.scope?.migrationCount === 7 &&
    review?.scope?.tables === 27 &&
    review?.scope?.explicitIndexes === 34 &&
    review?.scope?.triggers === 10 &&
    review?.scope?.triggerFunctions === 5 &&
    review?.scope?.foreignKeys === 2 &&
    review?.scope?.businessRows === 0 &&
    review?.scope?.controlSeedRows === 0 &&
    review?.scope?.runtimeRolePrivileges?.name === manifest?.runtimeRole?.name &&
    review?.scope?.runtimeRolePrivileges?.loginRequired === true &&
    review?.scope?.runtimeRolePrivileges?.superuser === false &&
    review?.scope?.runtimeRolePrivileges?.createRole === false &&
    review?.scope?.runtimeRolePrivileges?.createDatabase === false &&
    review?.scope?.runtimeRolePrivileges?.replication === false &&
    review?.scope?.runtimeRolePrivileges?.bypassRls === false &&
    review?.scope?.runtimeRolePrivileges?.databaseConnect === true &&
    review?.scope?.runtimeRolePrivileges?.publicSchemaUsage === true &&
    review?.scope?.runtimeRolePrivileges?.publicSchemaCreate === false &&
    review?.scope?.runtimeRolePrivileges?.publicSchemaOwner === false &&
    review?.scope?.runtimeRolePrivileges?.roleMembershipCount === 0 &&
    review?.scope?.runtimeRolePrivileges?.ownedPublicObjects === 0 &&
    review?.scope?.runtimeRolePrivileges?.tablePrivileges?.total === 28 &&
    review?.scope?.runtimeRolePrivileges?.tablePrivileges?.select === 28 &&
    review?.scope?.runtimeRolePrivileges?.tablePrivileges?.insert === 27 &&
    review?.scope?.runtimeRolePrivileges?.tablePrivileges?.update === 27 &&
    review?.scope?.runtimeRolePrivileges?.tablePrivileges?.delete === 27 &&
    review?.scope?.runtimeRolePrivileges?.tablePrivileges?.migrationLedgerWrite === false &&
    review?.scope?.runtimeRolePrivileges?.sequencePrivileges === 'USAGE_AND_SELECT_ON_ALL_PUBLIC_SEQUENCES' &&
    review?.scope?.fullDomainSchemaComplete === false &&
    review?.scope?.omittedEntitiesRemainUnadmitted === true &&
    JSON.stringify(omitted) === JSON.stringify(expectedOmitted) &&
    review?.remoteApplyReady === false &&
    review?.businessDataImport === false &&
    review?.productionCutoverAuthorized === false
}

export function validateD103CurrentTargetIdentity({ review, currentTargetAudit } = {}) {
  const errors = []
  const reviewed = review?.target ?? {}
  const current = currentTargetAudit?.domains?.['D1-03']
  if (!current) errors.push('current D1-03 Neon target audit is missing')
  else {
    if (reviewed.domainId !== 'D1-03' || reviewed.databaseName !== current.databaseName) {
      errors.push('reviewed D1-03 database identity differs from the current target')
    }
    if (reviewed.neonProjectId !== current.neonProjectId) {
      errors.push('reviewed Neon project ID does not match the current D1-03 project')
    }
    if (reviewed.branchId !== current.branchId) {
      errors.push('reviewed Neon branch ID does not match the current D1-03 branch')
    }
    if (reviewed.neonHost !== current.neonHost) {
      errors.push('reviewed Neon host does not match the current D1-03 endpoint')
    }
    if (reviewed.hyperdriveConfigId !== current.hyperdriveConfigId) {
      errors.push('reviewed Hyperdrive ID does not match the current D1-03 runtime target')
    }
    if (reviewed.runtimeRole !== current.runtimeRole) {
      errors.push('reviewed runtime role does not match the current D1-03 runtime role')
    }
  }
  return { valid: errors.length === 0, errors }
}

export function assertD103RemoteApplyReady({ repositoryRoot = root, currentHead } = {}) {
  const review = readJson(repositoryRoot, D103_REVIEW_REF)
  const manifest = readJson(repositoryRoot, 'contracts/database/neon-d1-03-shared-migration-manifest.v1.json')
  const currentTargetAudit = readJson(repositoryRoot, 'contracts/database/neon-five-database-current-target-audit.v1.json')
  if (!validateD103PartialReleaseState({ manifest, review })) {
    fail('D1-03 manifest/release record do not bind the exact seven-entry partial schema scope and current target identity')
  }
  const sourceReview = validateD103RemoteRunnerReview({
    root: repositoryRoot,
    review,
    currentHead,
  })
  if (!sourceReview.valid) {
    fail('source-pinned D1-03 release review is invalid: ' + sourceReview.errors.join('; '))
  }
  const targetIdentity = validateD103CurrentTargetIdentity({ review, currentTargetAudit })
  if (!targetIdentity.valid) {
    fail('reviewed D1-03 remote target is not the current Neon project: ' + targetIdentity.errors.join('; '))
  }
  return {
    ready: true,
    partialRemoteApplyReady: true,
    remoteApplyReady: false,
    migrationCount: 7,
    tables: 27,
    explicitIndexes: 34,
    triggers: 10,
    triggerFunctions: 5,
    fullDomainSchemaComplete: false,
    remoteNeonDdlExecuted: false,
  }
}

export function assertD103RemoteApplyBlocked({
  review = readJson(root, D103_REVIEW_REF),
  manifest = readJson(root, 'contracts/database/neon-d1-03-shared-migration-manifest.v1.json'),
} = {}) {
  if (review?.status !== 'REMOTE_PARTIAL_SCHEMA_RELEASE_PENDING' ||
      review?.partialRemoteApplyReady !== false ||
      review?.remoteApplyReady !== false ||
      manifest?.domainId !== 'D1-03' ||
      manifest?.remoteApplyReady !== false ||
      review?.businessDataImport !== false ||
      review?.productionCutoverAuthorized !== false) {
    fail('D1-03 must remain blocked until the source-pinned partial remote release review is merged')
  }
  return { blocked: true, partialRemoteApplyReady: false, remoteNeonDdlExecuted: false }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const mode = process.argv[2]
  if (mode === '--assert-ready') {
    const result = assertD103RemoteApplyReady({ currentHead: process.env.GITHUB_SHA || undefined })
    console.log('D1_03_PARTIAL_REMOTE_SCHEMA_RELEASED ' + JSON.stringify(result))
  } else if (mode === '--expect-blocked') {
    const result = assertD103RemoteApplyBlocked()
    console.log('D1_03_PARTIAL_REMOTE_SCHEMA_APPLY_BLOCKED_AS_EXPECTED ' + JSON.stringify(result))
  } else if (mode === '--validate-current-state') {
    const review = readJson(root, D103_REVIEW_REF)
    const manifest = readJson(root, 'contracts/database/neon-d1-03-shared-migration-manifest.v1.json')
    const currentTargetAudit = readJson(root, 'contracts/database/neon-five-database-current-target-audit.v1.json')
    if (!validateD103PartialReleaseState({ manifest, review })) {
      console.log('D1_03_PARTIAL_REMOTE_SCHEMA_APPLY_BLOCKED_PENDING_SCOPE_RECERTIFICATION ' + JSON.stringify({
        blocked: true, remoteNeonDdlExecuted: false,
        reason: 'candidate manifest or current-target release record does not match the seven-entry partial schema scope',
      }))
    } else if (!validateD103CurrentTargetIdentity({ review, currentTargetAudit }).valid) {
      const targetIdentity = validateD103CurrentTargetIdentity({ review, currentTargetAudit })
      console.log('D1_03_PARTIAL_REMOTE_SCHEMA_APPLY_BLOCKED_PENDING_CURRENT_TARGET_RECERTIFICATION ' + JSON.stringify({
        blocked: true, remoteNeonDdlExecuted: false, reason: targetIdentity.errors.join('; '),
      }))
    } else if (review?.status === 'REMOTE_PARTIAL_SCHEMA_RELEASE_PENDING' &&
        review?.partialRemoteApplyReady === false) {
      const result = assertD103RemoteApplyBlocked()
      console.log('D1_03_PARTIAL_REMOTE_SCHEMA_APPLY_BLOCKED_AS_EXPECTED ' + JSON.stringify(result))
    } else {
      try {
        const result = assertD103RemoteApplyReady({ currentHead: process.env.GITHUB_SHA || undefined })
        console.log('D1_03_PARTIAL_REMOTE_SCHEMA_RELEASE_VALID ' + JSON.stringify(result))
      } catch (error) {
        if (!String(error?.message ?? error).includes('source-pinned D1-03 release review is invalid')) throw error
        console.log('D1_03_PARTIAL_REMOTE_SCHEMA_APPLY_BLOCKED_PENDING_SOURCE_RECERTIFICATION ' + JSON.stringify({ blocked: true, remoteNeonDdlExecuted: false, reason: String(error.message) }))
      }
    }
  } else {
    fail('select an explicit gate mode: --assert-ready, --expect-blocked or --validate-current-state')
  }
}
