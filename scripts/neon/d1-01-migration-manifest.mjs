import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, isAbsolute, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { validateRemoteRunnerReview } from './remote-runner-review.mjs'

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const manifestPath = resolve(repositoryRoot, 'contracts/database/neon-d1-01-migration-manifest.v1.json')
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
const ledgerContractPath = resolve(repositoryRoot, 'contracts/database/neon-schema-migration-ledger.v1.json')
const ledgerContract = JSON.parse(readFileSync(ledgerContractPath, 'utf8'))

const fail = (message) => {
  throw new Error('D1-01 migration manifest invalid: ' + message)
}
const canonicalize = (value) => {
  if (Array.isArray(value)) return value.map(canonicalize)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalize(value[key])]))
  }
  return value
}
export const hashManifestEntry = (entry) =>
  createHash('sha256').update(JSON.stringify(canonicalize(entry)), 'utf8').digest('hex')

const retiredHistoricalSourcePaths = new Map([
  ['D1-01-W01-AUTH-001-REGISTRATION-BATCH-0001', new Set([
    'workers/W01-payload/src/auth/registration-persistence.ts',
    'workers/W01-payload/src/app/auth/register/route.ts',
  ])],
])

export function isRetiredHistoricalSourcePath(entry, relativePath) {
  return retiredHistoricalSourcePaths.get(entry?.migrationId)?.has(relativePath) === true
}

export function hashArtifactBundle(artifactPaths) {
  if (!Array.isArray(artifactPaths) || artifactPaths.length === 0) {
    fail('artifactPaths must be a non-empty array')
  }
  const hash = createHash('sha256')
  for (const relativePath of [...artifactPaths].sort()) {
    if (typeof relativePath !== 'string' || isAbsolute(relativePath) || relativePath.split(/[\\/]/).includes('..')) {
      fail('artifact path must be a safe repository-relative path')
    }
    const absolutePath = resolve(repositoryRoot, relativePath)
    const file = readFileSync(absolutePath)
    const pathBytes = Buffer.from(relativePath.replaceAll(String.fromCharCode(92), '/'), 'utf8')
    const pathLength = Buffer.alloc(4)
    pathLength.writeUInt32BE(pathBytes.length)
    const fileLength = Buffer.alloc(8)
    fileLength.writeBigUInt64BE(BigInt(file.length))
    hash.update(pathLength).update(pathBytes).update(fileLength).update(file)
  }
  return hash.digest('hex')
}
const validHex = (value, length) => typeof value === 'string' && new RegExp('^[0-9a-f]{' + length + '}$').test(value)
const isSafeRepositoryPath = (path) => typeof path === 'string' &&
  path.startsWith('workers/') && !isAbsolute(path) && !path.split(/[\\/]/).includes('..')

const releaseBlocked =
  manifest.remoteApplyReady === false &&
  manifest.execution?.remoteApplyReady === false &&
  manifest.execution?.runnerStatus === 'IMPLEMENTED_NOT_REVIEWED' &&
  ledgerContract.remoteApplyReady === false &&
  ledgerContract.execution?.remoteApplyReady === false
const domainReadiness = ledgerContract.execution?.domainReadiness ?? {}
const expectedDomains = ['D1-01', 'D1-02', 'D1-03', 'D1-04', 'D1-05']
const d1Readiness = domainReadiness['D1-01']
const d1_02Readiness = domainReadiness['D1-02']
const d1_02ReviewRef = 'contracts/database/neon-d1-02-remote-runner-review.v1.json'
const d1_02Released = d1_02Readiness?.runnerStatus === 'IMPLEMENTED_AND_REVIEWED' &&
  d1_02Readiness?.remoteApplyReady === true &&
  d1_02Readiness?.reviewEvidenceRef === d1_02ReviewRef
const d1_02Blocked = d1_02Readiness?.runnerStatus === 'NOT_IMPLEMENTED' &&
  d1_02Readiness?.remoteApplyReady === false
const laterDomainsBlocked = ['D1-03', 'D1-04', 'D1-05'].every((domain) =>
  domainReadiness[domain]?.runnerStatus === 'NOT_IMPLEMENTED' &&
  domainReadiness[domain]?.remoteApplyReady === false)
const expectedSharedRunnerStatus = d1_02Released
  ? 'IMPLEMENTED_FOR_D1_01_AND_D1_02_ONLY'
  : 'IMPLEMENTED_FOR_D1_01_ONLY'
const otherDomainsBlocked = (d1_02Released || d1_02Blocked) &&
  laterDomainsBlocked &&
  ledgerContract.execution?.runnerStatus === expectedSharedRunnerStatus
const releaseReady =
  manifest.remoteApplyReady === true &&
  manifest.execution?.remoteApplyReady === true &&
  manifest.execution?.runnerStatus === 'IMPLEMENTED_AND_REVIEWED' &&
  ledgerContract.remoteApplyReady === false &&
  ledgerContract.execution?.remoteApplyReady === false &&
  ledgerContract.execution?.runnerStatus === expectedSharedRunnerStatus &&
  JSON.stringify(Object.keys(domainReadiness).sort()) === JSON.stringify(expectedDomains) &&
  d1Readiness?.runnerStatus === 'IMPLEMENTED_AND_REVIEWED' &&
  d1Readiness?.remoteApplyReady === true &&
  otherDomainsBlocked
if (manifest.domainId !== 'D1-01' || manifest.databaseName !== 'luckread' ||
    manifest.postgresMajor !== 18 || manifest.businessDataImport !== false ||
    manifest.productionCutoverAuthorized !== false || (!releaseBlocked && !releaseReady)) {
  fail('manifest target, schema-only authorization or shared release-gate consistency drift')
}
if (releaseReady) {
  const reviewRef = 'contracts/database/neon-d1-01-remote-runner-review.v1.json'
  if (manifest.execution?.reviewEvidenceRef !== reviewRef ||
      d1Readiness?.reviewEvidenceRef !== reviewRef) {
    fail('D1-01 manifest and D1-01 domain readiness must reference the same reviewed evidence')
  }
  const review = validateRemoteRunnerReview({ root: repositoryRoot })
  if (!review.valid) fail('remote runner review evidence is invalid: ' + review.errors.join('; '))
}
const inventory = JSON.parse(readFileSync(
  resolve(repositoryRoot, 'contracts/database/neon-d1-01-schema-sources.v1.json'), 'utf8'
))
const bootstrap = JSON.parse(readFileSync(
  resolve(repositoryRoot, 'contracts/database/neon-five-domain-schema-bootstrap.v1.json'), 'utf8'
))
const w01Package = JSON.parse(readFileSync(resolve(repositoryRoot, 'workers/W01-payload/package.json'), 'utf8'))
const w02Package = JSON.parse(readFileSync(resolve(repositoryRoot, 'workers/W02-identity/package.json'), 'utf8'))
const d1Domain = bootstrap.domains?.find((domain) => domain.domainId === 'D1-01')
const inventoryOwners = inventory.owners?.map((owner) => owner.worker).filter((worker) =>
  ['W01', 'W02', 'W07', 'W08'].includes(worker)
).sort()
if (inventory.target?.domainId !== 'D1-01' ||
    inventory.target?.databaseName !== 'luckread' ||
    inventory.target?.postgresMajor !== 18 ||
    inventory.target?.businessDataImport !== false ||
    JSON.stringify(inventoryOwners) !== JSON.stringify(['W01', 'W02', 'W07', 'W08'])) {
  fail('canonical D1-01 source inventory target or four owner set drift')
}
if (!d1Domain ||
    d1Domain.databaseName !== 'luckread' ||
    JSON.stringify([...d1Domain.owners].sort()) !== JSON.stringify(['W01', 'W02', 'W07', 'W08']) ||
    bootstrap.authorization?.businessDataImportAuthorized !== false ||
    bootstrap.authorization?.productionCutoverAuthorized !== false ||
    bootstrap.authorization?.schemaOnlyInitializationAuthorized !== true) {
  fail('five-domain bootstrap contract no longer authorizes this exact schema-only D1-01 scope')
}
if (w01Package.dependencies?.payload !== '3.90.2' ||
    w01Package.devDependencies?.['@payloadcms/db-postgres'] !== '3.90.2') {
  fail('W01 Payload and official PostgreSQL adapter must remain pinned to 3.90.2')
}
const betterAuthVersionContract = JSON.parse(readFileSync(
  resolve(repositoryRoot, 'contracts/dependencies/better-auth-version.v1.json'), 'utf8'
))
if (w02Package.dependencies?.['better-auth'] !== betterAuthVersionContract.targetVersion ||
    w02Package.devDependencies?.auth !== betterAuthVersionContract.targetVersion ||
    w02Package.dependencies?.['@better-auth/utils'] !== betterAuthVersionContract.independentlyVersionedPackages?.['@better-auth/utils'] ||
    w02Package.devDependencies?.pg !== betterAuthVersionContract.postgresDriver) {
  fail('W02 Better Auth runtime/CLI, independently-versioned utils, or PostgreSQL driver pins drifted')
}
if (manifest.entries.length !== 43) {
  fail('D1-01 must contain exactly 43 ordered migration entries including W02 pending MFA restart grants')
}
const historicalAppliedPrefix = [
  [100, 'D1-01-W01-PAYLOAD-BASELINE-20261107'],
  [200, 'D1-01-W02-BETTER-AUTH-CORE-1.7.8'],
  [210, 'D1-01-W02-0001_ROLE_ASSIGNMENTS'],
  [220, 'D1-01-W02-0002_ROLE_AUTHORIZATION_VERSIONS'],
  [230, 'D1-01-W02-0003_AUTH_003_CREDENTIALS'],
  [240, 'D1-01-W02-0004_AUTH_013_PUBLICATION_JOURNAL'],
  [250, 'D1-01-W02-0005_AUTH_015_LIFECYCLE_WINDOWS'],
  [260, 'D1-01-W02-0006_AUTH_010_SESSION_REVOCATION_JOURNAL'],
  [270, 'D1-01-W02-0007_AUTH_007_MFA_LIFECYCLE'],
  [280, 'D1-01-W02-0008_AUTH_USERNAME_CHANGE_STATE'],
  [290, 'D1-01-W02-0009_AUTH_007_MFA_PUBLICATION_JOURNAL'],
  [300, 'D1-01-W02-0010_AUTH_007_MFA_OPERATION_RECEIPTS'],
  [500, 'D1-01-W07-MEMBERSHIP-SCHEMA-0001'],
  [600, 'D1-01-W08-CREATOR-AUTHORIZATION-0001'],
]
const historicalAppliedArtifactSha256 = new Map([
  ['D1-01-W01-PAYLOAD-BASELINE-20261107', '273284357aebf797b7edf06942947a6a296efee1d17be30e8d2c5a5eae616fc0'],
  ['D1-01-W02-BETTER-AUTH-CORE-1.7.8', 'd1f195f039c19f8d471eeee4c9f7f4cb6e257a964ab25fed2963ed571f2ac83f'],
  ['D1-01-W02-0001_ROLE_ASSIGNMENTS', 'fce1ffd40f4538876831f93c5daf7a8289ce453ae7e50a0d356caf3881c33243'],
  ['D1-01-W02-0002_ROLE_AUTHORIZATION_VERSIONS', 'bf971f08a64540e39e28626cf04423d466485d4f9cbbd116d0f60b2d4a8e696e'],
  ['D1-01-W02-0003_AUTH_003_CREDENTIALS', '69bf26e91895c6aeab655e7fd55548a713bffe3db016cc577ee764ba6ca97117'],
  ['D1-01-W02-0004_AUTH_013_PUBLICATION_JOURNAL', 'fa105038aa47fb7f8cc1e1f400f487cb6bdfebd433e4672b6900938194c9226c'],
  ['D1-01-W02-0005_AUTH_015_LIFECYCLE_WINDOWS', 'daf6b0edac1667ccd8f60e2776506228ca49e1ea91ea7249415b3acc0d27ba19'],
  ['D1-01-W02-0006_AUTH_010_SESSION_REVOCATION_JOURNAL', '51855eccbe267c313b7dc552820c4aa8328885965e18611383128b13d663486c'],
  ['D1-01-W02-0007_AUTH_007_MFA_LIFECYCLE', 'ce7cfae4f65a8beed1472c1120df889389ffb75ebd37a73d095a47575f946605'],
  ['D1-01-W02-0008_AUTH_USERNAME_CHANGE_STATE', '114db02e536145d131ca9a4ae7cb1c80683a4e1c4f40e6ece0d6b3cf59d3d4b7'],
  ['D1-01-W02-0009_AUTH_007_MFA_PUBLICATION_JOURNAL', '5f35dfa29c55cd7836d1173b9adb50a88a5c45fcdf9043e2922caf70782e02ce'],
  ['D1-01-W02-0010_AUTH_007_MFA_OPERATION_RECEIPTS', 'e28e994c9eee69163c68266ecf65bf06390d7837f43a45d5e5d424ee38a98554'],
  ['D1-01-W07-MEMBERSHIP-SCHEMA-0001', '91bc0da704edba98f88444c05f55c9faed01c5af4828dcfef4a007a1a169ccce'],
  ['D1-01-W08-CREATOR-AUTHORIZATION-0001', '6c953b02765a2e15ebe5c8d424f310d4794ed33ef1250609729f8a86e31125ac'],
])

if (JSON.stringify(manifest.historicalAppliedPrefix) !==
    JSON.stringify(historicalAppliedPrefix.map(([order, migrationId]) => ({ order, migrationId })))) {
  fail('historical applied prefix must remain immutable; append new migrations after order 600')
}
for (let i = 0; i < historicalAppliedPrefix.length; i++) {
  const [order, migrationId] = historicalAppliedPrefix[i]
  const entry = manifest.entries[i]
  if (entry?.order !== order || entry?.migrationId !== migrationId) {
    fail('historical applied prefix was reordered or a migration was inserted before it at position ' + i)
  }
}
const requiredEntries = [
  [100, 'W01', 'D1-01-W01-PAYLOAD-BASELINE-20261107', 'PAYLOAD_NATIVE'],
  [760, 'W01', 'D1-01-W01-AUTH-001-REGISTRATION-BATCH-0001', 'POSTGRESQL_SQL'],
  [770, 'W07', 'D1-01-W07-RENEWAL-CYCLE-APPLICATIONS-0015', 'POSTGRESQL_SQL'],
  [200, 'W02', 'D1-01-W02-BETTER-AUTH-CORE-1.7.8', 'GENERATED_POSTGRESQL_SQL'],
  [500, 'W07', 'D1-01-W07-MEMBERSHIP-SCHEMA-0001', 'POSTGRESQL_SQL'],
  [630, 'W07', 'D1-01-W07-SUBSCRIPTION-LIFECYCLE-0002', 'POSTGRESQL_SQL'],
  [640, 'W07', 'D1-01-W07-FLEXIBLE-OFFER-PRICING-0003', 'POSTGRESQL_SQL'],
  [650, 'W07', 'D1-01-W07-FOUNDING-OFFER-RESERVATIONS-0004', 'POSTGRESQL_SQL'],
  [660, 'W07', 'D1-01-W07-ENTITLEMENT-GRANTS-0005', 'POSTGRESQL_SQL'],
  [670, 'W07', 'D1-01-W07-ENTITLEMENT-GRANT-PERIOD-REVISIONS-0006', 'POSTGRESQL_SQL'],
  [680, 'W07', 'D1-01-W07-SUBSCRIPTION-EXPIRY-AUDIT-0007', 'POSTGRESQL_SQL'],
  [690, 'W07', 'D1-01-W07-SINGLE-ARTICLE-OFFERS-0008', 'POSTGRESQL_SQL'],
  [700, 'W07', 'D1-01-W07-TRIAL-CONSENT-SNAPSHOTS-0009', 'POSTGRESQL_SQL'],
  [710, 'W07', 'D1-01-W07-COUPON-DEFINITIONS-RESERVATIONS-0010', 'POSTGRESQL_SQL'],
  [720, 'W07', 'D1-01-W07-GROUP-SEAT-POOLS-0011', 'POSTGRESQL_SQL'],
  [730, 'W07', 'D1-01-W07-GROUP-SEAT-TRANSFER-0012', 'POSTGRESQL_SQL'],
  [740, 'W07', 'D1-01-W07-ARTICLE-OFFER-IP-AUTHORITY-SNAPSHOTS-0014', 'POSTGRESQL_SQL'],
  [600, 'W08', 'D1-01-W08-CREATOR-AUTHORIZATION-0001', 'POSTGRESQL_SQL'],
  [790, 'W02', 'D1-01-W02-0011_AUTH_USERNAME_REDIRECT_ELIGIBILITY', 'POSTGRESQL_SQL'],
  [800, 'W02', 'D1-01-W02-0012_AUTH_REGISTRATION_AUTHORITY', 'POSTGRESQL_SQL'],
  [810, 'W02', 'D1-01-W02-0013_AUTH_REGISTRATION_RISK_DECISIONS', 'POSTGRESQL_SQL'],
  [820, 'W02', 'D1-01-W02-0014_AUTH_EMAIL_VERIFICATION_SEND_BUDGET', 'POSTGRESQL_SQL'],
  [830, 'W02', 'D1-01-W02-0015_AUTH_REGISTRATION_GLOBAL_BUDGETS', 'POSTGRESQL_SQL'],
  [840, 'W02', 'D1-01-W02-0016_DEVELOPER_APP_REGISTRY', 'POSTGRESQL_SQL'],
  [850, 'W02', 'D1-01-W02-0017_AUTH_LOGIN_ACCOUNT_SPRAY_BUDGET', 'POSTGRESQL_SQL'],
  [860, 'W02', 'D1-01-W02-0018_RETIRE_LEGACY_W01_REGISTRATION_ENVELOPES', 'POSTGRESQL_SQL'],
  [870, 'W02', 'D1-01-W02-0020_AUTH_UNVERIFIED_REGISTRATION_LIFECYCLE', 'POSTGRESQL_SQL'],
  [880, 'W02', 'D1-01-W02-0021_AUTH_LOGIN_SPRAY_RUNTIME_DML_GRANTS', 'POSTGRESQL_SQL'],
  [890, 'W02', 'D1-01-W02-0022_AUTH_MFA_PENDING_RESTART_GRANTS', 'POSTGRESQL_SQL'],
  [855, 'W02', 'D1-01-W02-0019_AUTH_REGISTRATION_RUNTIME_DML_GRANTS', 'POSTGRESQL_SQL'],
  [610, 'W08', 'D1-01-W08-GROUP-WORKSPACE-0002', 'POSTGRESQL_SQL'],
  [620, 'W08', 'D1-01-W08-GROUP-WORKSPACE-INVITATIONS-0003', 'POSTGRESQL_SQL'],
  [750, 'W08', 'D1-01-W08-CREATOR-MCN-REPRESENTATION-0004', 'POSTGRESQL_SQL'],
]
for (const [order, owner, migrationId, kind] of requiredEntries) {
  if (!manifest.entries.some((entry) =>
    entry.order === order && entry.ownerWorker === owner &&
    entry.migrationId === migrationId && entry.kind === kind
  )) {
    fail('required owner baseline missing or reordered: ' + migrationId)
  }
}
const expectedOwners = ['W01', 'W02', 'W07', 'W08']
if (JSON.stringify([...new Set(manifest.entries.map((entry) => entry.ownerWorker))].sort()) !==
    JSON.stringify(expectedOwners)) {
  fail('manifest owner set must remain W01/W02/W07/W08')
}
const expectedW02Files = [
  '0001_role_assignments.sql',
  '0002_role_authorization_versions.sql',
  '0003_auth_003_credentials.sql',
  '0004_auth_013_publication_journal.sql',
  '0005_auth_015_lifecycle_windows.sql',
  '0006_auth_010_session_revocation_journal.sql',
  '0007_auth_007_mfa_lifecycle.sql',
  '0008_auth_username_change_state.sql',
  '0009_auth_007_mfa_publication_journal.sql',
  '0010_auth_007_mfa_operation_receipts.sql',
  '0011_auth_username_redirect_eligibility.sql',
  '0012_auth_registration_authority.sql',
  '0013_auth_registration_risk_decisions.sql',
  '0014_auth_email_verification_send_budget.sql',
  '0015_auth_registration_global_budgets.sql',
  '0016_developer_app_registry.sql',
  '0017_auth_login_account_spray_budget.sql',
  '0019_auth_registration_runtime_dml_grants.sql',
  '0018_retire_legacy_w01_registration_envelopes.sql',
  '0020_auth_unverified_registration_lifecycle.sql',
  '0021_auth_login_account_spray_runtime_dml_grants.sql',
  '0022_auth_mfa_pending_restart_grants.sql',
]
const actualW02Files = manifest.entries
  .filter((entry) => entry.ownerWorker === 'W02' && entry.migrationId !== 'D1-01-W02-BETTER-AUTH-CORE-1.7.8')
  .map((entry) => entry.artifactPaths[0]?.split('/').pop())
if (JSON.stringify(actualW02Files) !== JSON.stringify(expectedW02Files)) {
  fail('W02 custom PostgreSQL migrations must remain in the verified registration migrations with legacy cleanup deferred')
}
const seenIds = new Set()
const seenOrders = new Set()
let previousOrder = 0
for (const entry of manifest.entries) {
  if (!Number.isSafeInteger(entry.order) || entry.order <= previousOrder) {
    fail('migration order must be strictly increasing and deterministic: ' + entry.migrationId)
  }
  previousOrder = entry.order
  if (seenIds.has(entry.migrationId)) fail('duplicate migration id: ' + entry.migrationId)
  if (seenOrders.has(entry.order)) fail('duplicate order: ' + entry.order)
  seenIds.add(entry.migrationId)
  seenOrders.add(entry.order)
  if (!expectedOwners.includes(entry.ownerWorker) ||
      !['PAYLOAD_NATIVE', 'GENERATED_POSTGRESQL_SQL', 'POSTGRESQL_SQL'].includes(entry.kind) ||
      !Array.isArray(entry.artifactPaths) || entry.artifactPaths.length === 0 ||
      !Array.isArray(entry.sourcePaths) || entry.sourcePaths.length === 0) {
    fail('incomplete owner/kind/artifact/source declaration: ' + entry.migrationId)
  }
  if (entry.artifactState === 'COMMITTED') {
    for (const path of entry.artifactPaths) {
      if (!isSafeRepositoryPath(path) || !statSync(resolve(repositoryRoot, path)).isFile()) {
        fail('committed artifact missing: ' + path)
      }
    }
  } else if (entry.artifactState === 'GENERATED_AT_EXECUTION') {
    if (!entry.execution?.generatorCommand) fail('generated artifact requires a pinned generator command')
  } else {
    fail('unsupported artifact state for ' + entry.migrationId)
  }
  for (const path of entry.sourcePaths) {
    if (!isSafeRepositoryPath(path)) {
      fail('source input path is unsafe: ' + path)
    }
    // Applied migration provenance is immutable even after a source module is retired.
    // Keep the exact historical path in the manifest/checksum; allow only this explicit
    // retired source path for its owning already-applied migration, without restoring code.
    if (!existsSync(resolve(repositoryRoot, path)) && !isRetiredHistoricalSourcePath(entry, path)) {
      fail('source input missing or not a file: ' + path)
    }
    if (existsSync(resolve(repositoryRoot, path)) && !statSync(resolve(repositoryRoot, path)).isFile()) {
      fail('source input missing or not a file: ' + path)
    }
  }
  for (const dependency of entry.dependsOn) {
    if (!seenIds.has(dependency)) fail('dependency must appear earlier in manifest: ' + dependency)
  }
  if (!entry.execution?.executor) fail('execution adapter missing for ' + entry.migrationId)
  if (entry.artifactState === 'GENERATED_AT_EXECUTION' &&
      entry.kind !== 'GENERATED_POSTGRESQL_SQL') {
    fail('only generated PostgreSQL artifacts can be generated at execution')
  }
  const entryDigest = hashManifestEntry(entry)
  if (!validHex(entryDigest, 64)) fail('unable to compute manifest entry SHA-256')
  if (entry.artifactState === 'COMMITTED') {
    const digestForward = hashArtifactBundle(entry.artifactPaths)
    const digestReverse = hashArtifactBundle([...entry.artifactPaths].reverse())
    if (!validHex(digestForward, 64) || digestForward !== digestReverse) {
      fail('artifact bundle SHA-256 framing is not deterministic: ' + entry.migrationId)
    }
    const immutableDigest = historicalAppliedArtifactSha256.get(entry.migrationId)
    if (immutableDigest && digestForward !== immutableDigest) {
      fail('historically applied migration artifact is immutable; append a new migration instead: ' + entry.migrationId)
    }
  }
}

if (process.argv.includes('--print-checksums')) {
  console.log(JSON.stringify(manifest.entries.map((entry) => ({
    migrationId: entry.migrationId,
    artifactSha256: entry.artifactState === 'COMMITTED' ? hashArtifactBundle(entry.artifactPaths) : 'GENERATED_AT_EXECUTION',
    manifestEntrySha256: hashManifestEntry(entry),
  })), null, 2))
} else if (process.argv.includes('--print-order')) {
  console.log(JSON.stringify(manifest.entries.map(({ order, ownerWorker, migrationId, kind }) =>
    ({ order, ownerWorker, migrationId, kind })), null, 2))
} else {
  console.log('D1_01_MIGRATION_MANIFEST_VALID entries=' + manifest.entries.length)
}
