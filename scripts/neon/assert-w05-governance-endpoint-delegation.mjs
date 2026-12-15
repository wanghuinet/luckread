import fs from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

export function assertW05GovernanceEndpointDelegation({ contract, currentTargetAudit, authorization, bootstrap, requireProvisioned = false }) {
  if (![ 'APPROVED_FOR_W05_SCOPED_ENDPOINT_DELEGATION', 'BLOCKED_AWAITING_DEDICATED_HYPERDRIVE', 'READY_FOR_PRODUCTION_CUTOVER' ].includes(contract?.status) ||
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
      contract?.runtimeRole !== 'luckread_w05_push_runtime' ||
      contract?.provisioning?.role?.status !== 'CREATED_AND_VERIFIED' ||
      contract?.provisioning?.role?.otherPublicTablePrivileges !== false ||
      contract?.provisioning?.role?.defaultPublicSchemaPrivileges !== false) {
    throw new Error('W05 dedicated endpoint-only database role is absent or over-privileged')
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
      current.tablePrivileges?.update < 1) {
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
  const roleAudit = currentTargetAudit?.w05GovernanceEndpointRole
  if (!roleAudit || roleAudit.roleName !== contract.runtimeRole || roleAudit.status !== 'CREATED_AND_VERIFIED' ||
      roleAudit.otherPublicTablePrivileges !== false || roleAudit.defaultPublicSchemaPrivileges !== false ||
      roleAudit.privileges?.length !== 1 || roleAudit.privileges[0]?.table !== 'notification_push_endpoints' ||
      roleAudit.privileges[0]?.select !== true || roleAudit.privileges[0]?.update !== true ||
      roleAudit.privileges[0]?.insert !== false || roleAudit.privileges[0]?.delete !== false) {
    throw new Error('Dedicated W05 endpoint-only database role privilege audit is missing or unsafe')
  }
  const hyperdriveReady = contract.status === 'READY_FOR_PRODUCTION_CUTOVER' &&
    contract.provisioning?.hyperdrive?.created === true &&
    typeof contract.hyperdriveConfigId === 'string' && contract.hyperdriveConfigId.length > 0 &&
    currentTargetAudit?.workerHyperdriveBindings?.W05?.governance?.hyperdriveConfigId === contract.hyperdriveConfigId &&
    currentTargetAudit?.workerHyperdriveBindings?.W05?.governance?.runtimeRole === contract.runtimeRole
  if (requireProvisioned && !hyperdriveReady) {
    throw new Error('W05 production cutover is blocked until the dedicated endpoint-only Governance Hyperdrive is provisioned and verified')
  }
  return { worker:'W05', delegatedOwner:'W09', table:'notification_push_endpoints',
    runtimeRole:contract.runtimeRole, allowedOperations:['SELECT','UPDATE'],
    fullD1_03DomainCutover:false, externalPushSending:false, deploymentReady:hyperdriveReady }
}

function main() {
  const contract = JSON.parse(fs.readFileSync('contracts/database/w05-governance-endpoint-delegation.v1.json', 'utf8'))
  const currentTargetAudit = JSON.parse(fs.readFileSync('contracts/database/neon-five-database-current-target-audit.v1.json', 'utf8'))
  const authorization = JSON.parse(fs.readFileSync('contracts/database/neon-production-cutover-authorization.v1.json', 'utf8'))
  const bootstrap = JSON.parse(fs.readFileSync('contracts/database/neon-five-domain-schema-bootstrap.v1.json', 'utf8'))
  const result = assertW05GovernanceEndpointDelegation({ contract, currentTargetAudit, authorization, bootstrap, requireProvisioned: process.argv.includes('--require-provisioned') })
  process.stdout.write(JSON.stringify({ w05GovernanceDelegation:'PASS', ...result }) + String.fromCharCode(10))
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main()
