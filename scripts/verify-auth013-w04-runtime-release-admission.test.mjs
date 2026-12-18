import test from 'node:test'
import assert from 'node:assert/strict'
import { verifyAuthorization } from './verify-auth013-w04-runtime-release-admission.mjs'

const sourceSha = 'a'.repeat(40)
const valid = {
  version:'1.0.0', status:'APPROVED_FOR_W04_RUNTIME_DEPLOYMENT', approvedSourceSha:sourceSha,
  approvalReference:'https://github.com/wanghuinet/luckread/issues/1', approvedBy:'wanghuinet',
  approvedAt:'2026-12-18T00:00:00Z', worker:'luckread-w04', deploymentScope:'W04_ONLY',
  deploymentOrder:['W02','W04','W01'],
  w02Prerequisite:{worker:'luckread-w02',sourceSha:'c'.repeat(40),deploymentId:'11111111-1111-4111-8111-111111111111',versionId:'22222222-2222-4222-8222-222222222222',trafficPercentage:100,requiredCapability:'/internal/identity/account-state/:userId'},
  resources:{w02ServiceBinding:{binding:'W02_AUTH',service:'luckread-w02'},projectionKv:{binding:'AUTH013_W04_DERIVED_PROJECTION',id:'32f7e407128a43d59720d5d46736e084'},queue:'luckread-auth013-account-state-projection',deadLetterQueue:'luckread-auth013-account-state-projection-dlq',hyperdrive:'NONE'},
  prohibited:['Neon DDL or migrations','create/delete/replace Cloudflare resources','W02 deployment','W01 deployment']
}
test('accepts exact scoped authorization',()=>assert.deepEqual(verifyAuthorization(valid,sourceSha),[]))
test('rejects minimal bootstrap authorization',()=>assert.ok(verifyAuthorization({...valid,status:'NOT_AUTHORIZED'},sourceSha).some(x=>x.includes('separate owner-approved'))))
test('rejects missing W02 deployed runtime prerequisite',()=>{
 const changed=structuredClone(valid); changed.w02Prerequisite.versionId=null
 assert.ok(verifyAuthorization(changed,sourceSha).some(x=>x.includes('W02 production version ID')))
})
test('rejects source SHA mismatch',()=>assert.ok(verifyAuthorization(valid,'b'.repeat(40)).some(x=>x.includes('exact immutable source SHA'))))
test('rejects widened scope and changed resource IDs',()=>{
 const changed=structuredClone(valid); changed.deploymentScope='ALL_WORKERS'; changed.resources.projectionKv.id='wrong'
 const errors=verifyAuthorization(changed,sourceSha)
 assert.ok(errors.some(x=>x.includes('W04_ONLY'))); assert.ok(errors.some(x=>x.includes('KV identity mismatch')))
})
test('rejects missing approver metadata',()=>{
 const changed=structuredClone(valid); changed.approvedBy=null; changed.approvalReference=null
 const errors=verifyAuthorization(changed,sourceSha)
 assert.ok(errors.some(x=>x.includes('Approver identity'))); assert.ok(errors.some(x=>x.includes('Approval reference')))
})
