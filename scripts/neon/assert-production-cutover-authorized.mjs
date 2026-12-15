import fs from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export function assertProductionCutoverAuthorized({ bootstrap, evidence, authorization, currentTargetAudit, domainIds }) {
  if (!Array.isArray(domainIds) || domainIds.length === 0) {
    throw new Error('At least one logical database domain is required')
  }
  if (authorization?.status !== 'APPROVED_FOR_EMPTY_DATA_BASELINE_CUTOVER' ||
      authorization?.productionCutoverAuthorized !== true) {
    throw new Error('Explicit empty-data-baseline production cutover authorization is absent')
  }
  if (authorization?.businessDataImportRequired !== false ||
      authorization?.legacyD1BusinessDataImportAuthorized !== false) {
    throw new Error('Authorization must explicitly prohibit legacy D1 business-data import')
  }
  if (evidence?.businessDataImportAuthorized !== false) {
    throw new Error('Historical schema evidence must continue to record that business-data import was not authorized')
  }

  const results = []
  for (const domainId of domainIds) {
    const domain = bootstrap?.domains?.find((item) => item.domainId === domainId)
    const remote = evidence?.domains?.[domainId]
    const approved = authorization?.domains?.[domainId]
    if (!domain || !remote || !approved) {
      throw new Error(domainId + ': bootstrap, remote evidence or authorization record is missing')
    }
    if (approved.productionCutoverAuthorized !== true) {
      throw new Error(domainId + ': domain production cutover is not explicitly authorized')
    }
    const currentTarget = currentTargetAudit?.domains?.[domainId]
    if (!currentTarget) {
      throw new Error(domainId + ': current Neon target audit is missing')
    }
    if (currentTarget.databaseName !== domain.databaseName) {
      throw new Error(domainId + ': current Neon target database identity does not match bootstrap')
    }
    if (
      currentTarget.schemaStatus !== 'SCHEMA_PRESENT_LEDGER_VERIFIED' ||
      typeof currentTarget.neonProjectId !== 'string' || currentTarget.neonProjectId.length === 0 ||
      typeof currentTarget.branchId !== 'string' || currentTarget.branchId.length === 0 ||
      !Number.isInteger(currentTarget.publicBaseTables) || currentTarget.publicBaseTables < 1 ||
      currentTarget.migrationLedgerPresent !== true ||
      !Number.isInteger(currentTarget.migrationLedgerRows) || currentTarget.migrationLedgerRows < 1 ||
      currentTarget.runtimeRoleCanLogin !== true ||
      currentTarget.runtimeRoleConnectionCheck !== 'PASS' ||
      typeof currentTarget.runtimeRole !== 'string' || currentTarget.runtimeRole.length === 0 ||
      typeof currentTarget.hyperdriveConfigId !== 'string' || currentTarget.hyperdriveConfigId.length === 0 ||
      typeof currentTarget.neonHost !== 'string' || currentTarget.neonHost.length === 0
    ) {
      throw new Error(domainId + ': current Neon target schema, migration ledger, runtime role or Hyperdrive identity is not verified')
    }
    if (approved.databaseName !== domain.databaseName || remote.databaseName !== domain.databaseName) {
      throw new Error(domainId + ': database identity does not match across authorization and schema evidence')
    }
    if (domain.remoteSchemaApplied !== true || domain.partialRemoteSchemaApplied === true ||
        remote.schemaStatus !== 'REMOTE_SCHEMA_APPLIED' || remote.fullDomainSchemaComplete === false) {
      throw new Error(domainId + ': complete remote Neon schema is not verified; partial schemas cannot cut over')
    }
    if (domain.businessDataImported === true || remote.businessDataImported !== false) {
      throw new Error(domainId + ': unexpected legacy business-data import state; manual reconciliation required')
    }
    if (domain.productionCutoverAuthorized === true || remote.productionCutoverAuthorized !== false) {
      throw new Error(domainId + ': historical schema evidence must remain immutable and separate from cutover authorization')
    }
    results.push({
      domainId,
      databaseName: domain.databaseName,
      businessDataImportRequired: false,
      businessDataImported: false,
      productionCutoverAuthorized: true,
      authorizationRef: 'contracts/database/neon-production-cutover-authorization.v1.json',
      currentTargetAuditRef: 'contracts/database/neon-five-database-current-target-audit.v1.json',
    })
  }
  return results
}

function main() {
  const domainIds = process.argv.slice(2)
  const bootstrap = JSON.parse(fs.readFileSync('contracts/database/neon-five-domain-schema-bootstrap.v1.json', 'utf8'))
  const evidence = JSON.parse(fs.readFileSync('contracts/database/neon-five-database-remote-schema-evidence.v1.json', 'utf8'))
  const authorization = JSON.parse(fs.readFileSync('contracts/database/neon-production-cutover-authorization.v1.json', 'utf8'))
  const currentTargetAudit = JSON.parse(fs.readFileSync('contracts/database/neon-five-database-current-target-audit.v1.json', 'utf8'))
  const result = assertProductionCutoverAuthorized({ bootstrap, evidence, authorization, currentTargetAudit, domainIds })
  process.stdout.write(JSON.stringify({ productionCutover: 'AUTHORIZED_EMPTY_DATA_BASELINE', domains: result }) + String.fromCharCode(10))
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main()
}
