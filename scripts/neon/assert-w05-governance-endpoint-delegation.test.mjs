import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { assertW05GovernanceEndpointDelegation } from './assert-w05-governance-endpoint-delegation.mjs'
const read = path => JSON.parse(fs.readFileSync(path, 'utf8'))
const input = () => ({
 contract:read('contracts/database/w05-governance-endpoint-delegation.v1.json'),
 currentTargetAudit:read('contracts/database/neon-five-database-current-target-audit.v1.json'),
 authorization:read('contracts/database/neon-production-cutover-authorization.v1.json'),
 bootstrap:read('contracts/database/neon-five-domain-schema-bootstrap.v1.json'),
})
test('allows only owner-scoped endpoint SELECT/UPDATE against verified partial D1-03', () => {
 const result=assertW05GovernanceEndpointDelegation(input())
 assert.deepEqual(result.allowedOperations,['SELECT','UPDATE'])
 assert.equal(result.fullD1_03DomainCutover,false)
 assert.equal(result.externalPushSending,false)
 assert.equal(result.deploymentReady,false)
 assert.equal(result.runtimeRole,'luckread_w05_push_runtime')
})
test('rejects broad Governance access or endpoint writes by W05', () => {
 const x=input(); x.contract.allowedOperations=['SELECT','INSERT','UPDATE','DELETE']
 assert.throws(()=>assertW05GovernanceEndpointDelegation(x),/exceeds the explicitly bounded endpoint-only scope/)
})
test('rejects stale or incomplete current D1-03 schema evidence', () => {
 const x=input(); x.currentTargetAudit.domains['D1-03'].notificationPushEndpointPresent=false
 assert.throws(()=>assertW05GovernanceEndpointDelegation(x),/not verified/)
})
test('does not open D1-03 logical domain cutover authorization', () => {
 const x=input(); x.authorization.domains['D1-03'].productionCutoverAuthorized=true
 assert.throws(()=>assertW05GovernanceEndpointDelegation(x),/must not authorize or claim full D1-03 domain cutover/)
})

test('blocks production deployment until the dedicated Hyperdrive is provisioned', () => {
 const x=input()
 assert.throws(()=>assertW05GovernanceEndpointDelegation({...x,requireProvisioned:true}),/dedicated endpoint-only Governance Hyperdrive is provisioned/)
})
