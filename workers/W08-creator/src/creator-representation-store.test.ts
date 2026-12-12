import { describe, expect, it } from 'vitest'
import type { Pool } from 'pg'
import { createW08CreatorRepresentationStore } from './creator-representation-store.js'

class Client {
  calls:{sql:string;values:unknown[]}[]=[]
  released=false
  async query(sql:string,values:unknown[]=[]):Promise<any>{
    this.calls.push({sql,values})
    if(sql.includes('SELECT creator_id FROM creators')) return {rows:[{creator_id:'creator-1'}],rowCount:1}
    if(sql.includes('SELECT status FROM creator_representations')) return {rows:[{status:'ACTIVE'}],rowCount:1}
    if(sql.includes('INSERT INTO creator_representations')) return {rows:[{
      representation_id:'rep-1',creator_id:'creator-1',organization_ref:'org-mcn-1',representation_type:'MCN',
      contract_ref:'contract-1',contract_version:'v1',scope_json:{contentTypes:['ARTICLE'],territoryCodes:['US'],permissions:['REVENUE_ALLOCATION']},
      evidence_ref:'evidence-1',status:'PENDING',effective_from:'2026-01-01T00:00:00Z',effective_to:null,
      version:1,created_by:'admin-1',activated_by:null,terminated_by:null,created_at:'2026-01-01T00:00:00Z',updated_at:'2026-01-01T00:00:00Z'
    }],rowCount:1}
    if(sql.includes('UPDATE creator_representations')) return {rows:[{
      representation_id:'rep-1',creator_id:'creator-1',organization_ref:'org-mcn-1',representation_type:'MCN',
      contract_ref:'contract-1',contract_version:'v1',scope_json:{contentTypes:['ARTICLE'],territoryCodes:['US'],permissions:['REVENUE_ALLOCATION']},
      evidence_ref:'evidence-1',status:sql.includes("status='ACTIVE'")?'ACTIVE':'TERMINATED',
      effective_from:'2026-01-01T00:00:00Z',effective_to:null,version:2,created_by:'admin-1',
      activated_by:'admin-2',terminated_by:'admin-2',created_at:'2026-01-01T00:00:00Z',updated_at:'2026-06-01T00:00:00Z'
    }],rowCount:1}
    return {rows:[],rowCount:1}
  }
  release(){this.released=true}
}
class FakePool {
  client=new Client()
  async connect(){return this.client}
  async query():Promise<any>{return {rows:[],rowCount:0}}
}
const input={
  representationId:'rep-1',creatorId:'creator-1',organizationRef:'org-mcn-1',representationType:'MCN' as const,
  contractRef:'contract-1',contractVersion:'v1',scope:{contentTypes:['ARTICLE'],territoryCodes:['US'],permissions:['REVENUE_ALLOCATION' as const]},
  evidenceRef:'evidence-1',effectiveFrom:'2026-01-01T00:00:00Z',effectiveTo:null,actorId:'admin-1',
  idempotencyKey:'create-rep-1',now:'2026-01-01T00:00:00Z'
}
describe('W08 Creator representation authority store',()=>{
  it('creates a PENDING contract-backed representation and audit event transactionally',async()=>{
    const pool=new FakePool(); const store=createW08CreatorRepresentationStore(pool as unknown as Pool)
    const row=await store.createPending(input)
    expect(row).toMatchObject({status:'PENDING',representation_type:'MCN',contract_version:'v1',version:1})
    expect(pool.client.calls.some(c=>c.sql.includes("'CREATED'"))).toBe(true)
    expect(pool.client.calls[0]?.sql).toBe('BEGIN')
    expect(pool.client.calls.some(c=>c.sql.includes('SELECT creator_id FROM creators'))).toBe(true)
    expect(pool.client.calls.at(-1)?.sql).toBe('COMMIT')
    expect(pool.client.released).toBe(true)
  })
  it('activates only the expected pending version and records the transition',async()=>{
    const pool=new Pool(); const store=createW08CreatorRepresentationStore(pool as unknown as Pool & {connect:()=>Promise<PoolClient>})
    const row=await store.activate({representationId:'rep-1',actorId:'admin-2',expectedVersion:1,reason:'Contract verified',now:'2026-06-01T00:00:00Z'})
    expect(row).toMatchObject({status:'ACTIVE',version:2})
    expect(pool.client.calls.some(c=>c.sql.includes("'ACTIVATED'"))).toBe(true)
  })
  it('terminates through compare-and-set and preserves an event',async()=>{
    const pool=new Pool(); const store=createW08CreatorRepresentationStore(pool as unknown as Pool & {connect:()=>Promise<PoolClient>})
    const row=await store.terminate({representationId:'rep-1',actorId:'admin-2',expectedVersion:1,reason:'Agreement ended',now:'2026-06-01T00:00:00Z'})
    expect(row).toMatchObject({status:'TERMINATED',version:2})
    expect(pool.client.calls.some(c=>c.sql.includes("'TERMINATED'"))).toBe(true)
    expect(pool.client.calls.some(c=>c.values.includes('ACTIVE'))).toBe(true)
  })
  it('rejects malformed scopes and non-monotonic contract dates',async()=>{
    const pool=new Pool(); const store=createW08CreatorRepresentationStore(pool as unknown as Pool & {connect:()=>Promise<PoolClient>})
    await expect(store.createPending({...input,scope:{contentTypes:[],territoryCodes:['US'],permissions:['REVENUE_ALLOCATION']}})).rejects.toThrow('CREATOR_REPRESENTATION_VALIDATION_FAILED')
    await expect(store.createPending({...input,effectiveTo:'2025-01-01T00:00:00Z'})).rejects.toThrow('CREATOR_REPRESENTATION_VALIDATION_FAILED')
    expect(pool.client.calls).toHaveLength(0)
  })
  it('returns only an effective ACTIVE representation and treats absent records as no affiliation',async()=>{
    const pool=new Pool(); const store=createW08CreatorRepresentationStore(pool as unknown as Pool & {connect:()=>Promise<PoolClient>})
    await expect(store.findEffectiveForCreator('creator-1','2026-06-01T00:00:00Z')).resolves.toBeNull()
  })
})
