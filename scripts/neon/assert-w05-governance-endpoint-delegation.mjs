import fs from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

export function assertW05GovernanceEndpointDelegation({ contract, currentTargetAudit, authorization, bootstrap }) {
  if (contract?.status !== 'APPROVED_FOR_W05_SCOPED_ENDPOINT_DELEGATION' ||
      contract?.worker !== 'W05' || contract?.primaryOwner !== 'W09' ||
      contract?.domainId !== 'D1-03' || contract?.databaseName !== 'luckread_governance' ||
      contract?.entity !== 'NotificationPushEndpoint' || contract?.table !== 'notification_push_endpoints') {
    throw new Error('W05 scoped W09 NotificationPushEndpoint delegation contract is absent or mismatched')
  }
  if (contract?.allowedOperations?.join(',') !== 'SELECT,UPDATE' ||
      contract?.rowScope?.recipientOwnerFilterRequired !== true ||
      contract?.rowScope?.endpointOwnerFilterRequired !== true ||
      contract?.prohibited?.generalGovernanceDomainAccess !== true ||
      contract?.prohibited?.externalPushSending !== true ||
      contract?.prohibited?.D1_03ProductionDomainCutover !== true ||
      contract?.prohibited?.businessDataImport !== true) {
    throw new Error('W05 Governance delegation exceeds the explicitly bounded endpoint-only scope')
  }
  if (contract?.hyperdriveBinding !== 'HYPERDRIVE_NEON_GOVERNANCE' ||
      contract?.hyperdriveConfigId !== 'c631df6c907b4664ab7863dbb31e5314') {
    throw new Error('W05 Governance Hyperdrive identity does not match the reviewed target')
  }
  const bootstrapDomain = bootstrap?.domains?.find(item => item.domainId === 'D1-03')
  if (!bootstrapDomain || bootstrapDomain.remoteSchemaApplied !== false ||
      bootstrapDomain.partialRemoteSchemaApplied !== true || bootstrapDomain.fullDomainSchemaComplete !== false ||
      bootstrapDomain.scopedDelegations?.W05?.entity !== 'NotificationPushEndpoint' ||
      bootstrapDomain.scopedDelegations?.W05?.schemaOwnership !== false) {
    throw new Error('Bootstrap contract does not preserve partial D1-03 schema and W05-only endpoint delegation')
  }
  const current = currentTargetAudit?.domains?.['D1-03']
  if (!current || current.databaseName !== contract.databaseName ||
      current.neonProjectId !== contract.currentTargetEvidence.projectId ||
      current.branchId !== contract.currentTargetEvidence.branchId ||
      current.postgresMajor !== 18 || current.schemaStatus !== 'SCHEMA_PRESENT_LEDGER_VERIFIED' ||
      current.fullDomainSchemaComplete !== false || current.notificationPushEndpointPresent !== true ||
      current.publicBaseTables < 1 || current.migrationLedgerPresent !== true ||
      current.migrationLedgerRows < 7 || current.tablePrivileges?.select < 1 ||
      current.tablePrivileges?.update < 1 || current.hyperdriveConfigId !== contract.hyperdriveConfigId) {
    throw new Error('Current D1-03 partial schema, endpoint table, runtime privileges or target identity is not verified')
  }
  if (authorization?.domains?.['D1-03']?.productionCutoverAuthorized !== false ||
      contract?.prohibited?.fullDomainSchemaCompletionClaim !== true) {
    throw new Error('W05 delegated endpoint access must not authorize or claim full D1-03 domain cutover')
  }
  if (contract.currentTargetEvidence.fullDomainSchemaComplete !== false ||
      contract.safety?.D1_03ProductionCutoverAuthorized !== false ||
      contract.safety?.PUSH_DELIVERY_ENABLED !== 'false') {
    throw new Error('W05 endpoint delegation safety boundary is not preserved')
  }
  return { worker:'W05', delegatedOwner:'W09', table:'notification_push_endpoints',
    allowedOperations:['SELECT','UPDATE'], fullD1_03DomainCutover:false, externalPushSending:false }
}

function main() {
  const contract = JSON.parse(fs.readFileSync('contracts/database/w05-governance-endpoint-delegation.v1.json', 'utf8'))
  const currentTargetAudit = JSON.parse(fs.readFileSync('contracts/database/neon-five-database-current-target-audit.v1.json', 'utf8'))
  const authorization = JSON.parse(fs.readFileSync('contracts/database/neon-production-cutover-authorization.v1.json', 'utf8'))
  const bootstrap = JSON.parse(fs.readFileSync('contracts/database/neon-five-domain-schema-bootstrap.v1.json', 'utf8'))
  const result = assertW05GovernanceEndpointDelegation({ contract, currentTargetAudit, authorization, bootstrap })
  process.stdout.write(JSON.stringify({ w05GovernanceDelegation:'PASS', ...result }) + String.fromCharCode(10))
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main()
