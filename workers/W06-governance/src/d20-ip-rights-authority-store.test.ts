import test from 'node:test'
import assert from 'node:assert/strict'
import type { W06ModerationPostgresPool } from './moderation-postgres-pool.js'
import { createD20IpRightsAuthorityStore, D20IpAuthorityStoreError } from './d20-ip-rights-authority-store.js'

class FakeClient {
  calls:{sql:string;values?:unknown[]}[]=[]
  async query(sql:string,values?:unknown[]):Promise<any>{
    this.calls.push({sql,values})
    if(sql.includes('INSERT INTO ip_rights_records'))return{rows:[{ip_id:'ip-1',state:'DRAFT',version:1}],rowCount:1}
    if(sql.includes('SELECT ip_id,beneficiary_ref,ownership_bps'))return{rows:[{ip_id:'ip-1',beneficiary_ref:'creator-1',ownership_bps:6000,effective_from:'2026-01-01T00:00:00Z',effective_to:null}],rowCount:1}
    if(sql.includes('SELECT COALESCE(sum(ownership_bps)'))return{rows:[{total:3000}],rowCount:1}
    if(sql.includes('SELECT ip_id FROM ip_rights_records'))return{rows:[{ip_id:'ip-1'}],rowCount:1}
    if(sql.includes('SELECT license_id FROM ip_revenue_allocation_rules'))return{rows:[{license_id:'license-1'}],rowCount:1}
    if(sql.includes('SELECT license_id FROM ip_commercial_licenses'))return{rows:[{license_id:'license-1'}],rowCount:1}
    if(sql.includes("SELECT state FROM ip_rights_records"))return{rows:[{state:'ACTIVE'}],rowCount:1}
    if(sql.includes("UPDATE ip_rights_records"))return{rows:[{state:'ACTIVE',version:2}],rowCount:1}
    if(sql.includes("UPDATE ip_ownership_records"))return{rows:[{version:2,evidence_ref:'evidence:owner'}],rowCount:1}
    if(sql.includes("UPDATE ip_revenue_allocation_rules"))return{rows:[],rowCount:0}
    if(sql.includes('INSERT INTO ip_rights_disputes'))return{rows:[{dispute_id:'dispute-1'}],rowCount:1}
    if(sql.includes('INSERT INTO ip_commercial_licenses'))return{rows:[{license_id:'license-1',state:'PENDING',version:1}],rowCount:1}
    return{rows:[],rowCount:1}
  }
  release(){}
}
class FakePool {
  client=new FakeClient()
  queries:{sql:string;values?:unknown[]}[]=[]
  async connect(){return this.client}
  async query(sql:string,values?:unknown[]):Promise<any>{
    this.queries.push({sql,values})
    if(sql.includes('FROM ip_rights_records WHERE ip_id=$1'))return{rows:[{ip_id:'ip-1',state:'ACTIVE',version:4}],rowCount:1}
    if(sql.includes('FROM ip_ownership_records WHERE ip_id=$1'))return{rows:[{beneficiary_ref:'creator-1',version:7,effective_from:'2026-01-01T00:00:00Z',effective_to:null,evidence_ref:'evidence:owner'}],rowCount:1}
    if(sql.includes('FROM ip_commercial_licenses WHERE ip_id=$1'))return{rows:[{license_id:'license-1',state:'ACTIVE',version:3,licensor_ref:'creator-1',licensee_ref:'platform-1',agreement_version:'agreement-v2',scope_json:{territories:['SG'],channels:['WEB'],workTypes:['ARTICLE']},effective_from:'2026-01-01T00:00:00Z',effective_to:null,evidence_refs_json:['evidence:license']}],rowCount:1}
    if(sql.includes('FROM ip_revenue_allocation_rules'))return{rows:[{rule_id:'rule-1',rule_version:2,agreement_version:'agreement-v2',beneficiary_ref:'creator-1',rule_kind:'ROYALTY',basis:'NET_SALES',share_bps:8000,effective_from:'2026-01-01T00:00:00Z',effective_to:null,evidence_ref:'evidence:rule'}],rowCount:1}
    if(sql.includes('FROM ip_rights_disputes'))return{rows:[{open_count:0}],rowCount:1}
    return{rows:[],rowCount:1}
  }
}
const pool=()=>new FakePool()
const base={ipId:'ip-1',actorRef:'admin-1',now:'2026-06-01T00:00:00Z'}
test('creates an IP record as DRAFT and commits its domain event atomically',async()=>{
 const p=pool();const result=await createD20IpRightsAuthorityStore(p as unknown as W06ModerationPostgresPool).createIpRecord({...base,ipType:'NOVEL',evidenceRefs:['evidence:ip']})
 assert.deepEqual(result,{ipId:'ip-1',state:'DRAFT',version:1})
 assert.equal(p.client.calls[0]?.sql,'BEGIN')
 assert.ok(p.client.calls.some(x=>x.values?.includes('IP_CREATED')))
 assert.equal(p.client.calls.at(-1)?.sql,'COMMIT')
})
test('activation uses compare-and-set and checks ownership share cap under an IP row lock',async()=>{
 const p=pool();const result=await createD20IpRightsAuthorityStore(p as unknown as W06ModerationPostgresPool).activateOwnership({ownershipId:'owner-1',actorRef:'admin-1',expectedVersion:1,reason:'Verified evidence',now:base.now})
 assert.deepEqual(result,{ownershipId:'owner-1',state:'ACTIVE',version:2})
 assert.ok(p.client.calls.some(x=>x.sql.includes('FOR UPDATE')&&x.sql.includes('ip_rights_records')))
 assert.ok(p.client.calls.some(x=>x.sql.includes('COALESCE(sum(ownership_bps)')))
})
test('creates a license only for an active IP and active licensor owner',async()=>{
 const p=pool();const result=await createD20IpRightsAuthorityStore(p as unknown as W06ModerationPostgresPool).recordLicense({
  licenseId:'license-1',ipId:'ip-1',licensorRef:'creator-1',licenseeRef:'platform-1',contractRef:'contract-1',
  agreementVersion:'agreement-v2',scope:{territories:['SG'],channels:['WEB'],workTypes:['ARTICLE']},
  effectiveFrom:'2026-06-01T00:00:00Z',effectiveTo:null,evidenceRefs:['evidence:license'],actorRef:'admin-1',
  idempotencyKey:'license-idem-1',now:base.now
 })
 assert.deepEqual(result,{licenseId:'license-1',state:'PENDING',version:1})
 assert.ok(p.client.calls.some(x=>x.sql.includes("beneficiary_ref=$3 AND state='ACTIVE'")))
 assert.ok(p.client.calls.some(x=>x.values?.includes('LICENSE_RECORDED')))
})
test('blocks allocation-rule activation if the active shares would exceed 10000 bps',async()=>{
 const p=pool();const store=createD20IpRightsAuthorityStore(p as unknown as W06ModerationPostgresPool)
 await assert.rejects(store.activateAllocationRule({ruleId:'rule-1',ruleVersion:1,actorRef:'admin-1',reason:'activate',now:base.now}),e=>e instanceof D20IpAuthorityStoreError&&e.code==='CONFLICT')
 assert.ok(p.client.calls.some(x=>x.sql.includes('sum(share_bps)')&&x.sql.includes('<=10000')))
})
test('opens an IP dispute and records the exact previous state',async()=>{
 const p=pool();const result=await createD20IpRightsAuthorityStore(p as unknown as W06ModerationPostgresPool).openDispute({
  disputeId:'dispute-1',ipId:'ip-1',subjectType:'IP',subjectRef:'ip-1',reasonCode:'OWNERSHIP_CONTESTED',
  evidenceRefs:['evidence:dispute'],actorRef:'admin-1',idempotencyKey:'dispute-idem-1',now:base.now
 })
 assert.deepEqual(result,{disputeId:'dispute-1',status:'OPEN',version:1})
 assert.ok(p.client.calls.some(x=>x.sql.includes("SET state='DISPUTED'")))
 assert.ok(p.client.calls.some(x=>x.values?.includes('ACTIVE')))
})
test('builds a fail-closed authority snapshot with effective ownership, license and versioned rules',async()=>{
 const p=pool();const result=await createD20IpRightsAuthorityStore(p as unknown as W06ModerationPostgresPool).getAuthoritySnapshot({
  ipId:'ip-1',territory:'SG',channel:'WEB',workType:'ARTICLE',at:base.now
 })
 assert.deepEqual(result?.ip,{ipId:'ip-1',state:'ACTIVE',version:4,owners:[{beneficiaryId:'creator-1',state:'ACTIVE',version:7,effectiveFrom:'2026-01-01T00:00:00.000Z',effectiveTo:null,evidenceRef:'evidence:owner'}]})
 assert.deepEqual(result?.license,{licenseId:'license-1',state:'ACTIVE',version:'3',licensorId:'creator-1',licenseeId:'platform-1',agreementVersion:'agreement-v2',territory:'SG',channel:'WEB',workType:'ARTICLE',effectiveFrom:'2026-01-01T00:00:00.000Z',effectiveTo:null,evidenceRef:'evidence:license'})
 assert.deepEqual(result?.allocationRules[0],{ruleId:'rule-1',ruleVersion:2,agreementVersion:'agreement-v2',beneficiaryId:'creator-1',kind:'ROYALTY',basis:'NET_SALES',shareBps:8000,effectiveFrom:'2026-01-01T00:00:00.000Z',effectiveTo:null,evidenceRef:'evidence:rule'})
 assert.equal(result?.disputeOpen,false)
})
