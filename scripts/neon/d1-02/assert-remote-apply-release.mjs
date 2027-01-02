import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { validateD1_02RemoteRunnerReview, D1_02_REVIEW_EVIDENCE_REF } from './remote-runner-review.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const manifest = JSON.parse(readFileSync(resolve(root, 'contracts/database/neon-d1-02-migration-manifest.v1.json'), 'utf8'))
const ledgerContract = JSON.parse(readFileSync(resolve(root, 'contracts/database/neon-schema-migration-ledger.v1.json'), 'utf8'))
const fail = (message) => { throw new Error('D1-02 remote release gate: ' + message) }

export function validateD1_02ReleaseState({ manifest: manifestValue, ledgerContract: ledgerValue, reviewValid } = {}) {
  const domains = ledgerValue?.execution?.domainReadiness ?? {}
  const expectedDomains = ['D1-01', 'D1-02', 'D1-03', 'D1-04', 'D1-05']
  const d1_01 = domains['D1-01']
  const d1_02 = domains['D1-02']
  const laterDomainsBlocked = ['D1-03', 'D1-04', 'D1-05'].every((domain) =>
    domains[domain]?.runnerStatus === 'NOT_IMPLEMENTED' && domains[domain]?.remoteApplyReady === false)
  return reviewValid === true &&
    manifestValue?.status === 'REMOTE_RUNNER_REVIEWED_REMOTE_APPLY_READY' &&
    manifestValue?.domainId === 'D1-02' &&
    manifestValue?.databaseName === 'luckreadpro' &&
    manifestValue?.databaseUuid === '6c342634-97f6-4248-9f4a-85772af4f22c' &&
    manifestValue?.postgresMajor === 18 &&
    manifestValue?.businessDataImport === false &&
    manifestValue?.productionCutoverAuthorized === false &&
    manifestValue?.remoteApplyReady === true &&
    manifestValue?.execution?.runnerStatus === 'IMPLEMENTED_AND_REVIEWED' &&
    manifestValue?.execution?.remoteApplyReady === true &&
    manifestValue?.execution?.reviewEvidenceRef === D1_02_REVIEW_EVIDENCE_REF &&
    ledgerValue?.databaseMap?.['D1-02'] === 'luckreadpro' &&
    ledgerValue?.remoteApplyReady === false &&
    ledgerValue?.execution?.remoteApplyReady === false &&
    ledgerValue?.execution?.runnerStatus === 'IMPLEMENTED_FOR_D1_01_AND_D1_02_ONLY' &&
    JSON.stringify(Object.keys(domains).sort()) === JSON.stringify(expectedDomains) &&
    d1_01?.runnerStatus === 'IMPLEMENTED_AND_REVIEWED' &&
    d1_01?.remoteApplyReady === true &&
    d1_01?.reviewEvidenceRef === 'contracts/database/neon-d1-01-remote-runner-review.v1.json' &&
    d1_02?.runnerStatus === 'IMPLEMENTED_AND_REVIEWED' &&
    d1_02?.remoteApplyReady === true &&
    d1_02?.reviewEvidenceRef === D1_02_REVIEW_EVIDENCE_REF &&
    laterDomainsBlocked
}

export function validateD1_02BlockedReleaseState({ manifest: manifestValue = manifest } = {}) {
  return manifestValue?.status === 'W03_TRANSLATION_HARD_BUDGET_LOCAL_REHEARSAL_PASSED_REMOTE_REVIEW_PENDING' &&
    manifestValue?.domainId === 'D1-02' &&
    manifestValue?.databaseName === 'luckreadpro' &&
    manifestValue?.remoteApplyReady === false &&
    manifestValue?.businessDataImport === false &&
    manifestValue?.productionCutoverAuthorized === false &&
    manifestValue?.execution?.runnerStatus === 'IMPLEMENTED_LOCAL_REHEARSAL_PASSED_RELEASE_REVIEW_PENDING' &&
    manifestValue?.execution?.remoteApplyReady === false &&
    manifestValue?.execution?.reviewEvidenceRef === null &&
    manifestValue?.expected?.migrationLedgerRows === 14 &&
    manifestValue?.entries?.length === 14 &&
    manifestValue?.entries?.[2]?.migrationId === 'd1-02-w03-content-snowflake-timestamp-bigint-v1' &&
    manifestValue?.entries?.[2]?.ownerWorker === 'W03' &&
    manifestValue?.entries?.[2]?.kind === 'POSTGRESQL_SQL' &&
    manifestValue?.entries?.[2]?.expectedTableCount === 0 &&
    manifestValue?.entries?.[3]?.migrationId === 'd1-02-w03-content-quote-post-relationship-v1' &&
    manifestValue?.entries?.[3]?.ownerWorker === 'W03' &&
    manifestValue?.entries?.[3]?.kind === 'POSTGRESQL_SQL' &&
    manifestValue?.entries?.[3]?.expectedTableCount === 0 &&
    manifestValue?.entries?.slice(4, 12).every((entry, index) => entry.ownerWorker === 'W05' && entry.order === index + 5 && entry.kind === 'POSTGRESQL_SQL' && entry.expectedForeignKeyCount === [2,2,0,0,0,1,0,0][index]) &&
    manifestValue?.entries?.[12]?.migrationId === 'd1-02-w03-content-translations-v1' &&
    manifestValue?.entries?.[12]?.ownerWorker === 'W03' &&
    manifestValue?.entries?.[12]?.order === 13 &&
    manifestValue?.entries?.[12]?.expectedTableCount === 1 &&
    manifestValue?.entries?.[12]?.expectedForeignKeyCount === 0 &&
    manifestValue?.entries?.[13]?.migrationId === 'd1-02-w03-translation-hard-budget-v1' &&
    manifestValue?.entries?.[13]?.ownerWorker === 'W03' &&
    manifestValue?.entries?.[13]?.order === 14 &&
    manifestValue?.entries?.[13]?.expectedTableCount === 3 &&
    manifestValue?.entries?.[13]?.expectedForeignKeyCount === 0
}

export function assertD1_02RemoteApplyReady({ root: repositoryRoot = root, currentHead } = {}) {
  const evidence = validateD1_02RemoteRunnerReview({ root: repositoryRoot, currentHead })
  if (!evidence.valid) fail('review evidence invalid: ' + evidence.errors.join('; '))
  const ready = validateD1_02ReleaseState({ manifest, ledgerContract, reviewValid: evidence.valid })
  if (!ready) fail('manifest and shared ledger do not encode the exact reviewed D1-02 release state')
  return { ready, evidence: evidence.valid, remoteNeonDdlExecuted: false }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === '--assert-ready' || process.argv[2] === '--assert-configured') {
    const result = assertD1_02RemoteApplyReady({ currentHead: process.env.GITHUB_SHA || undefined })
    console.log('D1_02_REMOTE_SCHEMA_APPLY_RELEASED ' + JSON.stringify(result))
  } else if (process.argv[2] === '--expect-blocked') {
    if (!validateD1_02BlockedReleaseState()) {
      fail('D1-02 must remain blocked until the W03 translation migration passes local rehearsal and receives a refreshed release review')
    }
    console.log('D1_02_REMOTE_SCHEMA_APPLY_BLOCKED_REMOTE_REVIEW_PENDING')
  } else if (process.argv[2] === '--assert-state') {
    if (manifest.remoteApplyReady === true) {
      const result = assertD1_02RemoteApplyReady({ currentHead: process.env.GITHUB_SHA || undefined })
      console.log('D1_02_REMOTE_SCHEMA_APPLY_RELEASED ' + JSON.stringify(result))
    } else if (validateD1_02BlockedReleaseState()) {
      console.log('D1_02_REMOTE_SCHEMA_APPLY_BLOCKED_REMOTE_REVIEW_PENDING')
    } else {
      fail('D1-02 manifest must be either fully reviewed and ready or explicitly blocked for local rehearsal')
    }
  } else {
    fail('Select --assert-configured, --assert-ready, --assert-state or --expect-blocked')
  }
}
