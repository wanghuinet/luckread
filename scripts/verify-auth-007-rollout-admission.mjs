import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

const root = process.cwd()
const repository = 'wanghuinet/luckread'
const environmentName = 'auth-mfa-rollout'
const expectedReviewerId = 190754094
const expectedReviewerLogins = ['wanghuinet', 'luckread']

const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), 'utf8')
const exists = (relativePath) => fs.existsSync(path.join(root, relativePath))
const blockers = []
const staticOnly = process.argv.includes('--static-only')
const readOnlyConfigPreflight = process.argv.includes('--read-only-config-preflight')
const protectedRefWorkflowPaths = [
  '.github/workflows/auth-mfa-rollout-preflight.yml',
  '.github/workflows/w02-deploy.yml',
  '.github/workflows/w01-w02-binding-deploy.yml',
  '.github/workflows/w02-role-assignment-migration.yml',
  '.github/workflows/w06-deploy.yml',
]
const protectedMutationWorkflowPaths = [
  '.github/workflows/w02-deploy.yml',
  '.github/workflows/w01-payload-app-deploy.yml',
  '.github/workflows/w01-w02-binding-deploy.yml',
  '.github/workflows/w02-role-assignment-migration.yml',
  '.github/workflows/w06-deploy.yml',
]

function requireSource(condition, message) {
  if (!condition) blockers.push(message)
}

async function githubGet(apiPath, token) {
  const response = await fetch('https://api.github.com' + apiPath, {
    headers: {
      accept: 'application/vnd.github+json',
      authorization: 'Bearer ' + token,
      'x-github-api-version': '2022-11-28',
      'user-agent': 'LuckRead-AUTH-007-Rollout-Admission',
    },
    cache: 'no-store',
  })
  if (!response.ok) {
    throw new Error('GitHub rollout configuration endpoint ' + apiPath + ' failed (HTTP ' + response.status + ')')
  }
  return response.json()
}

async function verifyProtectedEnvironment({ requireDistinctActor = true } = {}) {
  const token = process.env.GITHUB_TOKEN ?? ''
  const repo = process.env.GITHUB_REPOSITORY ?? ''
  const actor = (process.env.GITHUB_ACTOR ?? '').toLowerCase()
  const ref = process.env.GITHUB_REF ?? ''
  const eventName = process.env.GITHUB_EVENT_NAME ?? ''
  const refProtected = process.env.GITHUB_REF_PROTECTED ?? ''
  const configuredEnvironment = process.env.AUTH007_ROLLOUT_ENVIRONMENT ?? ''
  const sourceSha = process.env.SOURCE_SHA ?? ''
  const currentSha = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' })
  const sourceExists = /^[a-f0-9]{40}$/i.test(sourceSha) &&
    spawnSync('git', ['cat-file', '-e', sourceSha + '^{commit}']).status === 0
  const sourceIsMainAncestor = sourceExists &&
    spawnSync('git', ['merge-base', '--is-ancestor', sourceSha, 'origin/main']).status === 0

  if (
    token.length < 20 ||
    repo.toLowerCase() !== repository ||
    !actor ||
    ref !== 'refs/heads/main' ||
    eventName !== 'workflow_dispatch' ||
    refProtected !== 'true' ||
    configuredEnvironment !== environmentName ||
    !sourceExists ||
    !sourceIsMainAncestor ||
    currentSha.status !== 0 ||
    currentSha.stdout.trim().toLowerCase() !== sourceSha.toLowerCase()
  ) {
    throw new Error('Rollout must use an immutable source SHA already committed to protected main, explicitly dispatched there, with GitHub confirming the ref is protected')
  }

  const environment = await githubGet('/repos/' + repository + '/environments/' + environmentName, token)
  const rules = (environment.protection_rules ?? []).filter((rule) => rule.type === 'required_reviewers')
  const reviewers = rules[0]?.reviewers ?? []
  const reviewerLogins = reviewers.map((entry) => entry?.reviewer?.login?.toLowerCase() ?? '')
  const wanghuinetReviewer = reviewers.find((entry) => entry?.reviewer?.login?.toLowerCase() === 'wanghuinet')
  const luckreadReviewer = reviewers.find((entry) => entry?.reviewer?.login?.toLowerCase() === 'luckread')
  const exactReviewerSet =
    reviewers.length === expectedReviewerLogins.length &&
    reviewers.every((entry) =>
      entry?.type === 'User' &&
      typeof entry?.reviewer?.login === 'string' &&
      Number.isSafeInteger(entry?.reviewer?.id)
    ) &&
    new Set(reviewerLogins).size === expectedReviewerLogins.length &&
    expectedReviewerLogins.every((login) => reviewerLogins.includes(login)) &&
    wanghuinetReviewer?.reviewer?.id === expectedReviewerId

  if (
    environment.name !== environmentName ||
    environment.can_admins_bypass !== false ||
    rules.length !== 1 ||
    !exactReviewerSet ||
    rules[0]?.prevent_self_review !== true ||
    environment.deployment_branch_policy?.protected_branches !== true ||
    environment.deployment_branch_policy?.custom_branch_policies !== false
  ) {
    throw new Error('AUTH-007 rollout environment must disable admin bypass, require exactly the wanghuinet and luckread human reviewers, forbid self-review, and allow protected branches only')
  }

  // Pin the fallback reviewer to the actual public GitHub account identity, not
  // merely a display name. The environment reviewer ID must match this profile.
  const luckreadProfile = await githubGet('/users/luckread', token)
  if (
    luckreadProfile.login?.toLowerCase() !== 'luckread' ||
    !Number.isSafeInteger(luckreadProfile.id) ||
    luckreadReviewer?.reviewer?.id !== luckreadProfile.id
  ) {
    throw new Error('AUTH-007 fallback reviewer configuration does not match the current luckread GitHub account identity')
  }

  const reviewerPermissions = {}
  for (const reviewerLogin of expectedReviewerLogins) {
    const permission = await githubGet(
      '/repos/' + repository + '/collaborators/' + encodeURIComponent(reviewerLogin) + '/permission',
      token,
    )
    const permissionValue = String(permission.permission ?? '').toLowerCase()
    const roleName = String(permission.role_name ?? '').toLowerCase()
    const reviewerRole =
      permissionValue === 'admin' || roleName === 'admin' ? 'admin' :
      roleName === 'maintain' ? 'maintain' :
      roleName || permissionValue

    if (reviewerLogin === 'wanghuinet') {
      if (reviewerRole !== 'admin' && reviewerRole !== 'maintain') {
        throw new Error('AUTH-007 primary maintainer wanghuinet must have repository admin or maintain permission (role_name=' + (roleName || 'missing') + ')')
      }
    } else {
      // GitHub Environment reviewers only need repository read access to approve.
      // Keep the fallback account least-privileged; do not require or grant admin.
      const hasRepositoryReadAccess =
        ['read', 'write', 'admin'].includes(permissionValue) ||
        ['read', 'triage', 'write', 'maintain', 'admin'].includes(roleName)
      if (!hasRepositoryReadAccess) {
        throw new Error('AUTH-007 fallback reviewer ' + reviewerLogin + ' must retain at least repository read access')
      }
    }
    reviewerPermissions[reviewerLogin] = reviewerRole
  }

  if (requireDistinctActor && !expectedReviewerLogins.some((login) => login !== actor)) {
    throw new Error('AUTH-007 rollout must be initiated by an actor other than its configured environment reviewers')
  }

  return {
    environment: environmentName,
    protectedRef: true,
    reviewer: 'wanghuinet',
    reviewerRole: reviewerPermissions.wanghuinet,
    reviewers: expectedReviewerLogins.map((login) => ({ login, role: reviewerPermissions[login] })),
    selfReviewPrevented: true,
    protectedBranchesOnly: true,
    initiatorDiffersFromReviewer: expectedReviewerLogins.some((login) => login !== actor),
  }
}

const mfaMigrationPath = 'workers/W02-identity/migrations/0006_better_auth_two_factor.sql'
const bootstrapMigrationPath = 'workers/W02-identity/migrations/0007_l8_genesis_bootstrap_audit.sql'
const mfaAuditOutboxMigrationPath = 'workers/W02-identity/migrations/0008_auth_007_mfa_publication_journal.sql'
const mfaAuditReceiptMigrationPath = 'workers/W02-identity/migrations/0009_auth_007_mfa_operation_receipts.sql'
const mfaPendingRestartMigrationPath = 'workers/W02-identity/migrations/0014_auth_mfa_pending_restart_grants.sql'
const mfaPendingRestartContractPath = 'contracts/migration/AUTH-007-mfa-pending-restart-grant.v1.json'
const mfaPendingRestartStorePath = 'workers/W02-identity/src/neon/mfa-pending-restart-grant-postgres.ts'
const mfaPendingRestartHandlerPath = 'workers/W02-identity/src/auth/mfa-pending-restart.ts'
const mfaAuditReceiptContractPath = 'contracts/migration/AUTH-007-mfa-operation-receipt.v1.json'
const mfaAuditBindingPath = 'contracts/events/AUTH-007-mfa-audit-binding.v1.json'
const mfaAuditOutboxContractPath = 'contracts/migration/AUTH-007-mfa-publication-journal.v1.json'
const logicalDataAuthorityPath = 'contracts/transport/logical-data-authority.v1.json'
const authContractPath = 'contracts/api/AUTH-007-mfa-totp-contract.v1.json'
const factorContractPath = 'contracts/entity/AUTH-007-mfa-factor-field-contract.v1.json'
const lifecyclePath = 'contracts/state-machines/AUTH-007-mfa-lifecycle.v1.json'
const reconciliationPath = 'contracts/alignment/mapping-batches/AUTH-007-real-evidence-reconciliation.v1.md'
const betterAuthPath = 'workers/W02-identity/src/auth/better-auth.ts'
const mfaReceiptPostgresStorePath = 'workers/W02-identity/src/neon/mfa-audit-operation-receipts-postgres.ts'
const mfaAuditOutboxPostgresPath = 'workers/W02-identity/src/neon/mfa-audit-publication-journal-postgres.ts'
const replayGuardPath = 'workers/W02-identity/src/neon/mfa-factor-state-postgres.ts'
const policyPath = 'contracts/api/auth-operation-policy.v1.json'
const rawAuthProxyRoutePath = 'workers/W01-payload/src/app/api/auth/[...segments]/route.ts'

for (const file of [
  mfaMigrationPath,
  bootstrapMigrationPath,
  mfaAuditOutboxMigrationPath,
  mfaAuditReceiptMigrationPath,
  mfaPendingRestartMigrationPath,
  mfaPendingRestartContractPath,
  mfaPendingRestartStorePath,
  mfaPendingRestartHandlerPath,
  'workers/W02-identity/src/auth/mfa-pending-restart.test.ts',
  'workers/W02-identity/src/neon/mfa-pending-restart-grant-postgres.test.ts',
  mfaAuditReceiptContractPath,
  mfaAuditBindingPath,
  mfaAuditOutboxContractPath,
  logicalDataAuthorityPath,
  authContractPath,
  factorContractPath,
  lifecyclePath,
  reconciliationPath,
  betterAuthPath,
  replayGuardPath,
  mfaReceiptPostgresStorePath,
  mfaAuditOutboxPostgresPath,
  'workers/W02-identity/src/auth/mfa-challenge-verification.ts',
  'workers/W02-identity/src/auth/mfa-challenge-verification.test.ts',
  policyPath,
  '.github/workflows/auth-mfa-rollout-preflight.yml',
  ...protectedRefWorkflowPaths.filter((file) => file !== '.github/workflows/auth-mfa-rollout-preflight.yml'),
]) {
  requireSource(exists(file), 'Required reviewed rollout artifact is missing: ' + file)
}

const legacyConflictingMigration = 'workers/W02-identity/migrations/0006_auth_mfa_two_factor.sql'
requireSource(
  !exists(legacyConflictingMigration),
  'Conflicting second MFA migration exists; select one canonical D1-01 schema before rollout.',
)

let sourceChecks = {}
let auth007Status = null
let implementationAuthorization = null

if (blockers.length === 0) {
  const migration = read(mfaMigrationPath)
  const bootstrapMigration = read(bootstrapMigrationPath)
  const mfaAuditOutboxMigration = read(mfaAuditOutboxMigrationPath)
  const mfaAuditReceiptMigration = read(mfaAuditReceiptMigrationPath)
  const mfaPendingRestartMigration = read(mfaPendingRestartMigrationPath)
  const mfaPendingRestartContract = JSON.parse(read(mfaPendingRestartContractPath))
  const mfaPendingRestartStore = read(mfaPendingRestartStorePath)
  const mfaPendingRestartHandler = read(mfaPendingRestartHandlerPath)
  const mfaAuditReceiptMigrationNormalized = mfaAuditReceiptMigration.replace(/\s+/g, ' ')
  const mfaAuditReceiptContract = JSON.parse(read(mfaAuditReceiptContractPath))
  const mfaAuditBinding = JSON.parse(read(mfaAuditBindingPath))
  const mfaAuditOutboxContract = JSON.parse(read(mfaAuditOutboxContractPath))
  const logicalDataAuthority = JSON.parse(read(logicalDataAuthorityPath))
  const betterAuth = read(betterAuthPath)
  const mfaAuditReceiptStorePort = read('workers/W02-identity/src/auth/mfa-audit-operation-receipt-store.ts')
  const mfaAuditReceiptPostgresStore = read(mfaReceiptPostgresStorePath)
  const mfaAuditOutboxPostgres = read(mfaAuditOutboxPostgresPath)
  const replayGuard = read(replayGuardPath)
  const challengeVerification = read('workers/W02-identity/src/auth/mfa-challenge-verification.ts')
  const apiContract = JSON.parse(read(authContractPath))
  const factorContract = JSON.parse(read(factorContractPath))
  const lifecycle = JSON.parse(read(lifecyclePath))
  const policy = JSON.parse(read(policyPath))
  const reconciliation = read(reconciliationPath)
  // Resolve gate status before computing sourceEvidenceChecks below.
  auth007Status = reconciliation.match(/^- Status:\s*`([^`]+)`/m)?.[1] ?? null
  implementationAuthorization = reconciliation.match(/^- Implementation authorization:\s*`([^`]+)`/m)?.[1] ?? null
  const standaloneW01Workflow = read('.github/workflows/w01-payload-app-deploy.yml')
  const readOnlyPreflightWorkflow = read('.github/workflows/auth-mfa-rollout-preflight.yml')
  const w06DeployWorkflow = read('.github/workflows/w06-deploy.yml')
  // The W01 generic Better Auth proxy is retired, not merely deny-listed.
  // Static PR validation can proceed while production hostname cutover remains separately gated.
  const w01RawAuthProxyClosedByDefault = staticOnly || !exists(rawAuthProxyRoutePath)
  const protectedRefCallSitesConfigured = protectedRefWorkflowPaths.every((file) =>
    /GITHUB_REF_PROTECTED:\s*\$\{\{\s*github\.ref_protected\s*\}\}/.test(read(file))
  )
  const protectedMutationWorkflowJobsConfigured = protectedMutationWorkflowPaths.every((file) =>
    /^\s+if:\s*\$\{\{[^\n]*github\.ref_protected\s*==\s*true[^\n]*\}\}$/m.test(read(file))
  )

  const requiredMigrationTokens = [
    'two_factor_enabled',
    'mfa_enrolled_at',
    'CREATE TABLE "twoFactor"',
    'lastAcceptedTotpTimeStep',
    'user_mfa_enable_revoke_sessions',
    'user_mfa_disable_clear_enrollment',
  ]
  const requiredBootstrapTokens = [
    "bootstrap_key = 'first-l8'",
    'nonce_sha256',
    'request_merge_sha',
    'approved_reviewers_json',
    'workflow_run_id',
  ]
  const requiredMfaAuditOutboxTokens = [
    'CREATE TABLE auth_007_mfa_publication_journal',
    'event_id TEXT NOT NULL UNIQUE',
    'idempotency_key TEXT NOT NULL UNIQUE',
    "CHECK (schema_version = '1.0')",
    'json_valid(payload)',
    'auth.mfa.enrollment_started',
    'auth_007_mfa_publication_journal_status_next_attempt_idx',
  ]
  const requiredMfaAuditReceiptTokens = [
    'CREATE TABLE auth_007_mfa_operation_receipts',
    "CHECK (is_challenge IN (0, 1))",
    'json_valid(event_plan)',
    'CHECK (attempt >= 0)',
    'auth_007_mfa_operation_receipts_status_next_attempt_idx',
  ]
  const receiptStatusConstraintPresent =
    /CHECK\s*\(\s*status\s+IN\s*\(\s*'STARTED'\s*,\s*'READY'\s*,\s*'EMITTED'\s*,\s*'RESOLVED'\s*,\s*'UNKNOWN'\s*\)\s*\)/.test(mfaAuditReceiptMigration)
  const operations = [
    { id: 'authMfaStatus', route: 'workers/W02-identity/src/auth/public-mfa-route.ts', test: 'workers/W02-identity/src/auth/public-mfa-route.test.ts' },
    { id: 'authMfaEnrollmentStart', route: 'workers/W02-identity/src/auth/public-mfa-route.ts', test: 'workers/W02-identity/src/auth/public-mfa-route.test.ts' },
    { id: 'authMfaPendingRestartAuthorize', route: 'workers/W02-identity/src/auth/public-mfa-route.ts', test: 'workers/W02-identity/src/auth/mfa-pending-restart.test.ts' },
    { id: 'authMfaPendingRestart', route: 'workers/W02-identity/src/auth/public-mfa-route.ts', test: 'workers/W02-identity/src/auth/mfa-pending-restart.test.ts' },
    { id: 'authMfaEnrollmentConfirm', route: 'workers/W02-identity/src/auth/public-mfa-route.ts', test: 'workers/W02-identity/src/auth/public-mfa-route.test.ts' },
    { id: 'authMfaChallengeVerify', route: 'workers/W02-identity/src/auth/public-mfa-route.ts', test: 'workers/W02-identity/src/auth/public-mfa-route.test.ts' },
    { id: 'authMfaDisable', route: 'workers/W02-identity/src/auth/public-mfa-route.ts', test: 'workers/W02-identity/src/auth/public-mfa-route.test.ts' },
    { id: 'authMfaRecoveryCodesRotate', route: 'workers/W02-identity/src/auth/public-mfa-route.ts', test: 'workers/W02-identity/src/auth/public-mfa-route.test.ts' },
  ]
  const policyIds = new Set((policy.operations ?? []).map((operation) => operation.operationId))
  const canonicalOperationIds = new Set((apiContract.operations ?? []).map((operation) => operation.operationId))

  const sourceEvidenceChecks = {
    apiListsAllEightOperations: apiContract.evidenceStatus?.api?.includes('all eight canonical operationIds') === true,
    apiNoLongerClaimsRoutesMissing: !apiContract.evidenceStatus?.api?.includes('other five operations lack runtime adapters'),
    runtimeDescriptionAccurate:
      (apiContract.evidenceStatus?.runtime?.startsWith('SOURCE_IMPLEMENTED_TESTED_LOCALLY;') === true ||
       apiContract.evidenceStatus?.runtime?.startsWith('SOURCE_IMPLEMENTED_CI_PENDING;') === true ||
       ['PASS', 'VERIFIED'].includes(apiContract.evidenceStatus?.runtime)),
    apiSecurityAndMappingStatusesAllowed:
      ['MISSING', 'PASS', 'VERIFIED'].includes(apiContract.evidenceStatus?.securityE2E) &&
      ['MISSING', 'PASS', 'VERIFIED'].includes(apiContract.evidenceStatus?.mapping0),
    auth007StatusIsRecognized: ['BLOCKED_NOT_GREEN', 'GREEN'].includes(auth007Status),
    contractStatusesMatchReconciliation:
      apiContract.evidenceStatus?.auth007 === auth007Status &&
      factorContract.evidenceStatus?.auth007 === auth007Status,
    implementationAuthorizationMatchesStatus:
      auth007Status === 'GREEN'
        ? implementationAuthorization === 'true'
        : implementationAuthorization !== 'true',
    greenRequiresAllProductionEvidence: auth007Status !== 'GREEN' || (
      ['PASS', 'VERIFIED'].includes(apiContract.evidenceStatus?.securityE2E) &&
      ['PASS', 'VERIFIED'].includes(apiContract.evidenceStatus?.mapping0) &&
      ['PASS', 'VERIFIED'].includes(apiContract.evidenceStatus?.persistence) &&
      ['PASS', 'VERIFIED'].includes(factorContract.evidenceStatus?.totpReplayProtection) &&
      ['PASS', 'VERIFIED'].includes(factorContract.evidenceStatus?.runtime) &&
      ['PASS', 'VERIFIED'].includes(factorContract.evidenceStatus?.securityE2E) &&
      ['PASS', 'VERIFIED'].includes(factorContract.evidenceStatus?.evidenceRegistry) &&
      ['VERIFIED', 'GREEN'].includes(factorContract.status) &&
      ['PASS', 'VERIFIED'].includes(factorContract.evidenceStatus?.entity) &&
      ['PASS', 'VERIFIED'].includes(factorContract.evidenceStatus?.apiDto)
    ),
    factorMissingEvidenceStatusesAllowed:
      ['MISSING', 'PASS', 'VERIFIED'].includes(factorContract.evidenceStatus?.securityE2E) &&
      ['MISSING', 'PASS', 'VERIFIED'].includes(factorContract.evidenceStatus?.evidenceRegistry),
    noStaleReplayInvariant:
      !factorContract.securityInvariants.some((invariant) =>
        invariant.includes('current migration 0006 does not provide this field')),
  }

  sourceChecks = {
    reviewedMfaMigrationShape: requiredMigrationTokens.every((token) => migration.includes(token)),
    reviewedBootstrapAuditShape: requiredBootstrapTokens.every((token) => bootstrapMigration.includes(token)),
    reviewedMfaAuditOutboxMigrationShape: requiredMfaAuditOutboxTokens.every((token) => mfaAuditOutboxMigration.includes(token)),
    reviewedMfaAuditReceiptMigrationShape: requiredMfaAuditReceiptTokens.every((token) => mfaAuditReceiptMigrationNormalized.includes(token)) && receiptStatusConstraintPresent,
    mfaPendingRestartGrantContractMatchesMigration:
      mfaPendingRestartContract.featureId === 'AUTH-007' &&
      mfaPendingRestartContract.target?.physicalTable === 'auth_mfa_pending_restart_grants' &&
      mfaPendingRestartContract.target?.sourceMigration === mfaPendingRestartMigrationPath &&
      mfaPendingRestartContract.target?.manifestOrder === 890 &&
      mfaPendingRestartContract.rules?.opaqueGrantTokenStoredAsHashOnly === true &&
      mfaPendingRestartContract.rules?.singleUseAtomicConsumption === true &&
      mfaPendingRestartContract.rules?.noConcurrentRestartWithinGrantLifetime === true &&
      mfaPendingRestartContract.rules?.verifiedFactorCannotBeRestarted === true &&
      mfaPendingRestartContract.rules?.firstEnrollmentReservationSqlUnchanged === true &&
      mfaPendingRestartContract.remoteExecution?.mutation === 'NOT_EXECUTED',
    mfaPendingRestartGrantPersistenceIsBounded:
      mfaPendingRestartMigration.includes('CREATE TABLE IF NOT EXISTS auth_mfa_pending_restart_grants') &&
      mfaPendingRestartMigration.includes('grant_hash TEXT NOT NULL UNIQUE') &&
      mfaPendingRestartMigration.includes('factor_fingerprint TEXT NOT NULL') &&
      !mfaPendingRestartMigration.toLowerCase().includes('password') &&
      /FOR UPDATE/.test(mfaPendingRestartStore) &&
      /consumed_at IS NULL AND expires_at > \$1/.test(mfaPendingRestartStore) &&
      /consumed_at IS NOT NULL AND expires_at > \$2/.test(mfaPendingRestartStore) &&
      /factorFingerprint !== await fingerprint\(currentFactor.secret\)/.test(mfaPendingRestartStore),
    mfaPendingRestartUsesBetterAuthAndSessionBoundPasswordProof:
      /dependencies\.auth\.verifyPassword\(request\.headers/.test(mfaPendingRestartHandler) &&
      /auth\.getSession\(headers, \{ fresh: true \}\)/.test(mfaPendingRestartHandler) &&
      /sessionId: principal\.sessionId/.test(mfaPendingRestartHandler) &&
      /two-factor\/enable/.test(mfaPendingRestartHandler),
    mfaAuditReceiptContractMatchesMigration:
      mfaAuditReceiptContract.featureId === 'AUTH-007' &&
      mfaAuditReceiptContract.target?.physicalTable === 'auth_007_mfa_operation_receipts' &&
      mfaAuditReceiptContract.target?.sourceMigration === mfaAuditReceiptMigrationPath &&
      mfaAuditReceiptContract.target?.databaseBinding === 'workers/W02-identity/wrangler.jsonc:D1_01' &&
      mfaAuditReceiptContract.status === 'CONTRACTED_NOT_VERIFIED' &&
      mfaAuditReceiptContract.promotion === 'NOT_GREEN' &&
      mfaAuditReceiptContract.rules?.noNewWorkerD1QueueOrServiceBinding === true &&
      mfaAuditReceiptContract.rules?.secretsNeverEnterReceipt === true,
    mfaAuditOutboxContractMatchesMigration:
      mfaAuditOutboxContract.target?.physicalTable === 'auth_007_mfa_publication_journal' &&
      mfaAuditOutboxContract.target?.sourceMigration === mfaAuditOutboxMigrationPath &&
      mfaAuditOutboxContract.target?.databaseBinding === 'workers/W02-identity/wrangler.jsonc:D1_01' &&
      mfaAuditOutboxContract.promotion === 'NOT_GREEN',
    mfaAuditBindingUsesExistingQueueWithoutProductionClaim:
      mfaAuditBinding.delivery?.existingW02ToW06Binding === 'AUTH013_QUEUE' &&
      mfaAuditBinding.delivery?.existingQueueName === 'luckread-auth013-account-state' &&
      mfaAuditBinding.delivery?.newWorkerD1QueueOrServiceBindingAllowed === false &&
      mfaAuditBinding.delivery?.sourceImplementationStatus === 'IMPLEMENTED_IN_SOURCE_NOT_PRODUCTION_VERIFIED',
    mfaOutboxTableIsW02OwnedAndCrossWorkerReadRestricted:
      ['auth_013_publication_journal', 'auth_007_mfa_publication_journal', 'auth_007_mfa_operation_receipts', 'auth_mfa_pending_restart_grants'].every((tableName) =>
        (logicalDataAuthority.tables ?? []).some((table) =>
          table.name === tableName &&
          table.ownerWorker === 'W02' &&
          table.readPolicy === 'OWNER_ONLY_WITH_EXCEPTIONS' &&
          Array.isArray(table.readExceptions) &&
          table.readExceptions.length === 0
        )
      ),
    mfaAuditProducerCoverageRemainsExplicit:
      JSON.stringify(mfaAuditBinding.runtimeEmissionCoverage?.implementedInW02Source) ===
        JSON.stringify([
          'auth.mfa.enrollment_started',
          'auth.mfa.enrollment_verified',
          'auth.mfa.enrollment_failed',
          'auth.mfa.challenge_succeeded',
          'auth.mfa.challenge_failed',
          'auth.mfa.factor_disabled',
          'auth.mfa.recovery_codes_rotated',
          'auth.mfa.recovery_code_consumed',
          'auth.mfa.locked',
          'auth.mfa.replay_rejected',
        ]) &&
      Array.isArray(mfaAuditBinding.runtimeEmissionCoverage?.notYetEmittedByW02) &&
      mfaAuditBinding.runtimeEmissionCoverage.notYetEmittedByW02.length === 0 &&
      mfaAuditBinding.runtimeEmissionCoverage.consumerSupportsAllRegisteredEvents === true,
    mfaAuditLifecycleProducerHooksWired:
      /after:\s*createAuthMiddleware/.test(betterAuth) &&
      /classifyMfaAuditHookOutcome/.test(betterAuth) &&
      /effectiveMfaAuditReceiptStore!\.create\(/.test(betterAuth) &&
      /effectiveMfaAuditReceiptStore!\.append\(/.test(betterAuth) &&
      /finalizeMfaAuditOperationReceiptWithRetry\(effectiveMfaAuditReceiptStore!/.test(betterAuth) &&
      /effectiveMfaAuditReceiptStore!\.reconcile\(\)/.test(betterAuth) &&
      /auth\.mfa\.replay_rejected/.test(betterAuth) &&
      /mfaAuditOperationReceiptStore\?: MfaAuditOperationReceiptStore/.test(betterAuth) &&
      !/createD1MfaAuditOperationReceiptStore|D1Database|D1_01/.test(mfaAuditReceiptStorePort) &&
      /createPostgresMfaAuditOperationReceiptStore/.test(mfaAuditReceiptPostgresStore) &&
      /assertMfaAuditOperationReceiptOwnerPostgres/.test(mfaAuditReceiptPostgresStore) &&
      /createMfaAuditOperationReceiptPostgres/.test(mfaAuditReceiptPostgresStore) &&
      /appendMfaAuditOperationReceiptEventPostgres/.test(mfaAuditReceiptPostgresStore) &&
      /finalizeMfaAuditOperationReceiptPostgres/.test(mfaAuditReceiptPostgresStore) &&
      /reconcileMfaAuditOperationReceiptsPostgres/.test(mfaAuditReceiptPostgresStore) &&
      /recordMfaAuditEventOncePostgres/.test(mfaAuditOutboxPostgres),
    mfaChallengeExpiryIsFailClosedAndWired:
      /isUnexpiredMfaChallengeRecord\(challenge\)/.test(betterAuth) &&
      /Number\.isFinite\(expiresAt\) && expiresAt > nowMs/.test(challengeVerification) &&
      exists('workers/W02-identity/src/auth/mfa-challenge-verification.test.ts'),
    mfaAuditSourceAndTestsPresent:
      exists('workers/W02-identity/src/auth/mfa-audit-events.ts') &&
      exists('workers/W02-identity/src/auth/mfa-audit-events.test.ts') &&
      exists('workers/W02-identity/src/auth/mfa-audit-hooks.ts') &&
      exists('workers/W02-identity/src/auth/mfa-audit-hooks.test.ts') &&
      exists('workers/W02-identity/src/neon/mfa-audit-publication-journal-postgres.ts') &&
      exists('workers/W02-identity/src/neon/mfa-audit-publication-journal-publisher-postgres.ts') &&
      exists('workers/W02-identity/src/auth/mfa-audit-receipts.ts') &&
      exists('workers/W02-identity/src/auth/mfa-audit-receipts.test.ts') &&
      exists('workers/W02-identity/src/auth/mfa-challenge-verification.ts') &&
      exists('workers/W02-identity/src/auth/mfa-challenge-verification.test.ts') &&
      exists('scripts/auth-007-mfa-journal-migration-static-audit.mjs') &&
      exists('scripts/auth-007-mfa-operation-receipts-static-audit.mjs') &&
      exists('workers/W06-governance/src/mfa-audit-queue-consumer.ts') &&
      exists('workers/W06-governance/src/mfa-audit-queue-consumer.test.ts'),
    encryptedRecoveryCodes: /backupCodeOptions:\s*\{[^}]*storeBackupCodes:\s*['"]encrypted['"]/.test(betterAuth),
    privilegedTrustDeviceDisabled: /trustDeviceMaxAge:\s*0/.test(betterAuth),
    persistedTotpReplayGuard: /consumeTotpTimeStep/.test(betterAuth) &&
      /two-factor\/verify-totp/.test(betterAuth) &&
      /UPDATE "twoFactor" SET "lastAcceptedTotpTimeStep"/.test(replayGuard),
    canonicalContractsDeclareExplicitStatus: ['CONTRACTED_NOT_VERIFIED', 'VERIFIED', 'GREEN'].includes(apiContract.status) &&
      ['CONTRACTED_NOT_VERIFIED', 'VERIFIED', 'GREEN'].includes(factorContract.status) &&
      ['CONTRACTED_NOT_VERIFIED', 'VERIFIED', 'GREEN'].includes(lifecycle.status),
    sourceEvidenceIsAccurateAndPromotionConsistent: Object.values(sourceEvidenceChecks).every((passed) => passed === true),
    ...Object.fromEntries(Object.entries(sourceEvidenceChecks).map(([key, passed]) => ['evidence_' + key, passed])),
    allEightPublicRoutesAndTestsPresent: operations.every((operation) =>
      exists(operation.route) &&
      exists(operation.test) &&
      policyIds.has(operation.id) &&
      canonicalOperationIds.has(operation.id)
    ),
    w01RawAuthProxyClosedByDefault,
    w02ReplayAndEnrollmentTestsPresent: [
      'workers/W02-identity/src/auth/mfa-status.test.ts',
      'workers/W02-identity/src/auth/mfa-enrollment-start.test.ts',
      'workers/W02-identity/src/auth/mfa-pending-restart.test.ts',
      'workers/W02-identity/src/neon/mfa-pending-restart-grant-postgres.test.ts',
      'workers/W02-identity/src/auth/mfa-enrollment-confirm.test.ts',
      'workers/W02-identity/src/auth/totp-replay-guard.test.ts',
      'workers/W02-identity/src/auth/mfa-lifecycle-contract.test.ts',
    ].every(exists),
    finalGenesisGateRequiresExplicitGreenPromotion: exists('scripts/verify-admin-account-bootstrap-readiness.mjs') &&
      /auth007Status === 'GREEN'/.test(read('scripts/verify-admin-account-bootstrap-readiness.mjs')) &&
      /implementationAuthorization === 'true'/.test(read('scripts/verify-admin-account-bootstrap-readiness.mjs')) &&
      /!auth007PromotionVerified/.test(read('scripts/verify-admin-account-bootstrap-readiness.mjs')) &&
      /AUTH-007 must be GREEN with implementation authorization true/.test(read('scripts/verify-admin-account-bootstrap-readiness.mjs')),
    rolloutEnvironmentDisablesAdminBypass: read('scripts/verify-auth-007-rollout-admission.mjs').includes('environment.can_admins_bypass !== false'),
    l8EnvironmentDisablesAdminBypass: read('workers/W02-identity/src/authz/l8-genesis-bootstrap-approval.ts').includes('environment.can_admins_bypass !== false') &&
      /can_admins_bypass: true/.test(read('workers/W02-identity/src/authz/l8-genesis-bootstrap-approval.test.ts')) &&
      /rejects environments that permit administrator bypass of protection rules/.test(read('workers/W02-identity/src/authz/l8-genesis-bootstrap-approval.test.ts')),
    standaloneW01DeployIsIndependentOfAuth007:
      /workflow_dispatch:/.test(standaloneW01Workflow) &&
      /inputs\.confirm == 'DEPLOY'/.test(standaloneW01Workflow) &&
      /github\.ref == 'refs\/heads\/main'/.test(standaloneW01Workflow) &&
      /github\.ref_protected == true/.test(standaloneW01Workflow) &&
      /environment:\s*auth-mfa-rollout/.test(standaloneW01Workflow) &&
      /SOURCE_SHA:\s*\$\{\{\s*inputs\.source_sha\s*\}\}/.test(standaloneW01Workflow) &&
      /merge-base --is-ancestor/.test(standaloneW01Workflow) &&
      /run: pnpm run deploy:app/.test(standaloneW01Workflow) &&
      !/verify-auth-007-rollout-admission\.mjs/.test(standaloneW01Workflow) &&
      !/AUTH007_ROLLOUT_ENVIRONMENT/.test(standaloneW01Workflow),
    w06DeploymentUsesProtectedAdmission:
      /environment:\s*auth-mfa-rollout/.test(w06DeployWorkflow) &&
      /github\.ref == 'refs\/heads\/main'/.test(w06DeployWorkflow) &&
      /GITHUB_REF_PROTECTED:\s*\$\{\{\s*github\.ref_protected\s*\}\}/.test(w06DeployWorkflow) &&
      /verify-auth-007-rollout-admission\.mjs/.test(w06DeployWorkflow) &&
      w06DeployWorkflow.indexOf('verify-auth-007-rollout-admission.mjs') >= 0 &&
      w06DeployWorkflow.indexOf('verify-auth-007-rollout-admission.mjs') < w06DeployWorkflow.indexOf('npx --yes wrangler@4.156.0 deploy --config wrangler.neon.jsonc'),
    allRolloutWorkflowCallSitesRequireProtectedMain: protectedRefCallSitesConfigured,
    allMutationWorkflowJobsRequireProtectedMain: protectedMutationWorkflowJobsConfigured,
    readOnlyEnvironmentPreflightCannotMutateProduction:
      /workflow_dispatch:/.test(readOnlyPreflightWorkflow) &&
      /github\.ref == 'refs\/heads\/main'/.test(readOnlyPreflightWorkflow) &&
      /--read-only-config-preflight/.test(readOnlyPreflightWorkflow) &&
      /GITHUB_TOKEN:\s*\$\{\{\s*github\.token\s*\}\}/.test(readOnlyPreflightWorkflow) &&
      !/environment:\s*auth-mfa-rollout/.test(readOnlyPreflightWorkflow) &&
      !/wrangler\s+d1\s+(?:migrations\s+apply|execute)|CLOUDFLARE_API_TOKEN|wrangler[^\n]*\bdeploy\b/i.test(readOnlyPreflightWorkflow),
  }

  for (const [check, passed] of Object.entries(sourceChecks)) {
    if (!passed) blockers.push('AUTH-007 rollout source check failed: ' + check)
  }

  auth007Status = reconciliation.match(/^- Status:\s*`([^`]+)`/m)?.[1] ?? null
  implementationAuthorization = reconciliation.match(/^- Implementation authorization:\s*`([^`]+)`/m)?.[1] ?? null
}

let protectedEnvironment = null
if (blockers.length === 0 && !staticOnly) {
  try {
    protectedEnvironment = await verifyProtectedEnvironment({ requireDistinctActor: !readOnlyConfigPreflight })
  } catch (error) {
    blockers.push(error instanceof Error ? error.message : 'Protected rollout environment could not be verified')
  }
}

const report = {
  status: blockers.length > 0 ? 'BLOCKED_NOT_GREEN' : staticOnly ? 'STATIC_ROLLOUT_SOURCE_READY' : readOnlyConfigPreflight ? 'READ_ONLY_ENVIRONMENT_PREFLIGHT_COMPLETE' : 'ROLLOUT_ADMISSION_READY_NOT_FINAL_GREEN',
  gateMode: staticOnly ? 'STATIC_ONLY_NO_PRODUCTION_AUTHORIZATION' : readOnlyConfigPreflight ? 'READ_ONLY_ENVIRONMENT_CONFIGURATION_PREFLIGHT' : 'PROTECTED_MANUAL_ROLLOUT',
  rolloutEnvironment: protectedEnvironment,
  sourceChecks,
  finalAuth007Status: auth007Status,
  implementationAuthorization,
  finalAuth007PromotionAllowed: false,
  l8GenesisGrantAllowed: false,
  productionMutationPerformed: false,
  blockers,
}
console.log(JSON.stringify(report, null, 2))
if (blockers.length > 0) process.exitCode = 1
