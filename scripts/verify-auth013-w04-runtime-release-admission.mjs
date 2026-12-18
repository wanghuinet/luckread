import fs from 'node:fs'

const artifactPath = 'artifacts/mapping-0/auth013-w04-runtime-release-authorization.v1.json'
const sourceSha = process.env.SOURCE_SHA ?? ''

export function verifyAuthorization(artifact, expectedSourceSha) {
  const errors = []
  const requireValue = (condition, message) => { if (!condition) errors.push(message) }
  requireValue(/^[a-f0-9]{40}$/i.test(expectedSourceSha), 'SOURCE_SHA must be a full commit SHA')
  requireValue(artifact?.version === '1.0.0', 'Unsupported authorization artifact version')
  requireValue(artifact?.status === 'APPROVED_FOR_W04_RUNTIME_DEPLOYMENT', 'A separate owner-approved W04 runtime authorization is required')
  requireValue(artifact?.approvedSourceSha === expectedSourceSha, 'Authorization must name the exact immutable source SHA being deployed')
  requireValue(typeof artifact?.approvalReference === 'string' && artifact.approvalReference.trim().length > 0, 'Approval reference is required')
  requireValue(typeof artifact?.approvedBy === 'string' && artifact.approvedBy.trim().length > 0, 'Approver identity is required')
  requireValue(typeof artifact?.approvedAt === 'string' && !Number.isNaN(Date.parse(artifact.approvedAt)), 'A valid approval timestamp is required')
  requireValue(artifact?.worker === 'luckread-w04', 'Only luckread-w04 may be deployed')
  requireValue(artifact?.deploymentScope === 'W04_ONLY', 'Release scope must be W04_ONLY')
  requireValue(JSON.stringify(artifact?.deploymentOrder) === JSON.stringify(['W02','W04','W01']), 'Coordinated release order must remain W02 → W04 → W01')
  const w02 = artifact?.w02Prerequisite ?? {}
  requireValue(w02.worker === 'luckread-w02', 'W02 prerequisite worker mismatch')
  requireValue(/^[a-f0-9]{40}$/i.test(w02.sourceSha ?? ''), 'W02 prerequisite source SHA is required')
  requireValue(typeof w02.deploymentId === 'string' && /^[0-9a-f-]{36}$/i.test(w02.deploymentId), 'W02 production deployment ID is required')
  requireValue(typeof w02.versionId === 'string' && /^[0-9a-f-]{36}$/i.test(w02.versionId), 'W02 production version ID is required')
  requireValue(w02.trafficPercentage === 100, 'W02 authority prerequisite must serve 100% traffic')
  requireValue(w02.requiredCapability === '/internal/identity/account-state/:userId', 'W02 account-state capability contract mismatch')
  const resources = artifact?.resources ?? {}
  requireValue(resources.w02ServiceBinding?.binding === 'W02_AUTH' && resources.w02ServiceBinding?.service === 'luckread-w02', 'W02_AUTH target mismatch')
  requireValue(resources.projectionKv?.binding === 'AUTH013_W04_DERIVED_PROJECTION' && resources.projectionKv?.id === '32f7e407128a43d59720d5d46736e084', 'Projection KV identity mismatch')
  requireValue(resources.queue === 'luckread-auth013-account-state-projection', 'Projection queue identity mismatch')
  requireValue(resources.deadLetterQueue === 'luckread-auth013-account-state-projection-dlq', 'Projection DLQ identity mismatch')
  requireValue(resources.hyperdrive === 'NONE', 'W04 runtime release must not change Hyperdrive')
  requireValue(Array.isArray(artifact?.prohibited) && ['Neon DDL or migrations','create/delete/replace Cloudflare resources','W02 deployment','W01 deployment'].every(item => artifact.prohibited.includes(item)), 'Prohibited operations must remain out of scope')
  return errors
}

if (process.argv[1] && import.meta.url === new URL(process.argv[1], 'file:').href) {
  const artifact = JSON.parse(fs.readFileSync(artifactPath, 'utf8'))
  const errors = verifyAuthorization(artifact, sourceSha)
  if (errors.length) {
    for (const error of errors) console.error('AUTH013_W04_RELEASE_BLOCKED: ' + error)
    process.exit(1)
  }
  console.log('AUTH013_W04_RELEASE_AUTHORIZATION=PASS')
  console.log('W02_AUTHORITY_PREREQUISITE=RECORDED')
  console.log('DEPLOYMENT_SCOPE=W04_ONLY')
  console.log('PRODUCTION_RESOURCE_CREATION_OR_DELETION=PROHIBITED')
}
