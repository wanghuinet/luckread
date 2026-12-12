import test from 'node:test'
import assert from 'node:assert/strict'
import { handleD20IpRightsRequest } from './d20-ip-rights-http-runtime.js'

const calls:{method:string;input:unknown}[]=[]
const snapshot={ip:{ipId:'ip-1',state:'ACTIVE',owners:[]},license:null,allocationRules:[],disputeOpen:false}
const store={
 createIpRecord:async(input:unknown)=>{calls.push({method:'createIpRecord',input});return{ipId:'ip-1',state:'DRAFT',version:1}},
 activateIpRecord:async(input:unknown)=>{calls.push({method:'activateIpRecord',input});return{ipId:'ip-1',state:'ACTIVE',version:2}},
 recordOwnership:async(input:unknown)=>{calls.push({method:'recordOwnership',input});return{ownershipId:'owner-1',state:'PENDING',version:1}},
 activateOwnership:async(input:unknown)=>{calls.push({method:'activateOwnership',input});return{ownershipId:'owner-1',state:'ACTIVE',version:2}},
 recordLicense:async(input:unknown)=>{calls.push({method:'recordLicense',input});return{licenseId:'license-1',state:'PENDING',version:1}},
 activateLicense:async(input:unknown)=>{calls.push({method:'activateLicense',input});return{licenseId:'license-1',state:'ACTIVE',version:2}},
 recordAllocationRule:async(input:unknown)=>{calls.push({method:'recordAllocationRule',input});return{ruleId:'rule-1',ruleVersion:1,state:'PENDING'}},
 activateAllocationRule:async(input:unknown)=>{calls.push({method:'activateAllocationRule',input});return{ruleId:'rule-1',ruleVersion:1,state:'ACTIVE'}},
 openDispute:async(input:unknown)=>{calls.push({method:'openDispute',input});return{disputeId:'dispute-1',status:'OPEN',version:1}},
 resolveDispute:async(input:unknown)=>{calls.push({method:'resolveDispute',input});return{disputeId:'dispute-1',status:'RESOLVED',version:2}},
 getAuthoritySnapshot:async(input:unknown)=>{calls.push({method:'getAuthoritySnapshot',input});return snapshot}
}
const makeDeps=(body:unknown,user='W07')=>({
 requireW01Transport:()=>({userId:'admin-1',layer:'L7',correlationId:'corr-1',requestId:'req-1'}),
 requireW07Transport:()=>({userId:user,correlationId:'corr-1',requestId:'req-1'}),
 authorizeAdmin:()=>undefined,
 readBoundedJson:async()=>body,
 json:(value:unknown,status=200)=>Response.json(value,{status}),
 errorResponse:(error:unknown)=>Response.json({error:String(error)},{status:500}),
 store:()=>store as any
})
test('W07-only internal endpoint returns the IP authority snapshot for exact scope',async()=>{
 calls.length=0
 const response=await handleD20IpRightsRequest(new Request('https://w06.internal/internal/ip-rights/authority-snapshot',{method:'POST'}),makeDeps({ipId:'ip-1',territory:'SG',channel:'WEB',workType:'ARTICLE',at:'2026-06-01T00:00:00Z'}))
 assert.equal(response?.status,200)
 assert.deepEqual((await response!.json() as any).data,snapshot)
 assert.equal(calls[0]?.method,'getAuthoritySnapshot')
})
test('internal authority snapshot rejects callers other than W07',async()=>{
 const response=await handleD20IpRightsRequest(new Request('https://w06.internal/internal/ip-rights/authority-snapshot',{method:'POST'}),makeDeps({ipId:'ip-1',territory:'SG',channel:'WEB',workType:'ARTICLE',at:'2026-06-01T00:00:00Z'},'W01'))
 assert.equal(response?.status,403)
})
test('platform W01 admin route records an IP draft using the authenticated actor',async()=>{
 calls.length=0
 const response=await handleD20IpRightsRequest(new Request('https://w06.internal/admin/ip-rights',{method:'POST'}),makeDeps({ipId:'ip-1',ipType:'NOVEL',evidenceRefs:['evidence:ip']}))
 assert.equal(response?.status,201)
 assert.deepEqual(calls[0],{method:'createIpRecord',input:{ipId:'ip-1',ipType:'NOVEL',evidenceRefs:['evidence:ip'],actorRef:'admin-1',now:(calls[0]?.input as any)?.now}})
})
test('admin state transition requires If-Match before calling the store',async()=>{
 calls.length=0
 const response=await handleD20IpRightsRequest(new Request('https://w06.internal/admin/ip-rights/ip-1/activate',{method:'POST'}),makeDeps({expectedVersion:1,evidenceRef:'evidence:verified'}))
 assert.equal(response?.status,428)
 assert.equal(calls.length,0)
})
test('unmatched paths are left to the existing W06 router',async()=>{
 const response=await handleD20IpRightsRequest(new Request('https://w06.internal/health'),makeDeps({}))
 assert.equal(response,null)
})
