import { describe, expect, it, vi } from 'vitest'
import { handleCreatorRepresentationRequest } from './creator-representation-http-runtime.js'
import type { CreatorRepresentationRow, W08CreatorRepresentationStore } from './creator-representation-store.js'

const row:CreatorRepresentationRow={
 representation_id:'repr-1',creator_id:'creator-1',organization_ref:'mcn-1',representation_type:'MCN',
 contract_ref:'contract-1',contract_version:'agreement-v3',
 scope_json:{contentTypes:['ARTICLE'],territoryCodes:['SG'],permissions:['REVENUE_ALLOCATION']},
 evidence_ref:'evidence:contract-1',status:'ACTIVE',effective_from:'2026-01-01T00:00:00Z',
 effective_to:null,version:1,created_by:'admin-1',activated_by:'admin-1',terminated_by:null,
 created_at:'2026-01-01T00:00:00Z',updated_at:'2026-01-01T00:00:00Z',
}
const serviceHeaders=()=>new Headers({
 'X-LuckRead-Caller':'W01','X-LuckRead-Transport-Version':'1.0','X-LuckRead-Correlation-Id':'corr-1',
})
const adminHeaders=()=>{
 const h=serviceHeaders()
 h.set('X-LuckRead-Authz-Decision','ALLOW')
 h.set('X-LuckRead-Authz-Action','org.manage.any')
 h.set('X-LuckRead-Authz-Resource-Type','Organization')
 h.set('X-LuckRead-Authz-Policy-Version','casl-l0-l8-v1')
 h.set('X-LuckRead-Authz-Layer','L7')
 h.set('X-LuckRead-Authz-Subject-Id','admin-1')
 h.set('X-LuckRead-Authz-Resource-Id','mcn-1')
 return h
}
function makeStore(overrides:Record<string,unknown>={}){
 return {
  createPending:vi.fn(async()=>row),
  activate:vi.fn(async()=>({...row,status:'ACTIVE' as const,version:2})),
  terminate:vi.fn(async()=>({...row,status:'TERMINATED' as const,version:2})),
  findById:vi.fn(async()=>row),
  findEffectiveForCreator:vi.fn(async()=>row),
  ...overrides,
 } as unknown as W08CreatorRepresentationStore
}

describe('W08 D20 Creator-MCN representation internal service',()=>{
 it('creates pending representation only with W01 transport and organization-scoped CASL decision',async()=>{
  const store=makeStore()
  const headers=adminHeaders();headers.set('content-type','application/json');headers.set('Idempotency-Key','repr-idem-1')
  const request=new Request('https://w08.internal/internal/creator-representations',{
   method:'POST',headers,
   body:JSON.stringify({representationId:'repr-1',creatorId:'creator-1',organizationRef:'mcn-1',representationType:'MCN',contractRef:'contract-1',contractVersion:'agreement-v3',scope:row.scope_json,evidenceRef:'evidence:contract-1',effectiveFrom:'2026-01-01T00:00:00Z',effectiveTo:null}),
  })
  const response=await handleCreatorRepresentationRequest(request,()=>store)
  expect(response?.status).toBe(201)
  expect(store.createPending).toHaveBeenCalledWith(expect.objectContaining({actorId:'admin-1',idempotencyKey:'repr-idem-1',organizationRef:'mcn-1'}))
 })
 it('returns only an effective MCN representation with revenue-allocation scope',async()=>{
  const store=makeStore()
  const request=new Request('https://w08.internal/internal/creator-representations/effective?creatorId=creator-1&at=2026-06-01T00%3A00%3A00Z&territory=SG&contentType=ARTICLE',{headers:serviceHeaders()})
  const response=await handleCreatorRepresentationRequest(request,()=>store)
  const body=await response!.json() as any
  expect(response?.status).toBe(200)
  expect(body.data.representation).toMatchObject({creatorId:'creator-1',mcnId:'mcn-1',agreementVersion:'agreement-v3',effectiveFrom:'2026-01-01T00:00:00.000Z'})
 })
 it('returns no representation when the agreement scope lacks revenue allocation',async()=>{
  const store=makeStore({findEffectiveForCreator:vi.fn(async()=>({...row,scope_json:{...row.scope_json,permissions:['LICENSING']}}))})
  const request=new Request('https://w08.internal/internal/creator-representations/effective?creatorId=creator-1&at=2026-06-01T00%3A00%3A00Z&territory=SG&contentType=ARTICLE',{headers:serviceHeaders()})
  const response=await handleCreatorRepresentationRequest(request,()=>store)
  expect((await response!.json() as any).data.representation).toBeNull()
 })
 it('activates only the matching organization contract version under If-Match',async()=>{
  const store=makeStore()
  const headers=adminHeaders();headers.set('If-Match','"1"');headers.set('content-type','application/json')
  const request=new Request('https://w08.internal/internal/creator-representations/repr-1/activate',{method:'POST',headers,body:JSON.stringify({reason:'Contract verified'})})
  const response=await handleCreatorRepresentationRequest(request,()=>store)
  expect(response?.status).toBe(200)
  expect(store.activate).toHaveBeenCalledWith(expect.objectContaining({representationId:'repr-1',expectedVersion:1,actorId:'admin-1'}))
 })
 it('rejects caller identity and CASL organization mismatch',async()=>{
  const noCaller=new Request('https://w08.internal/internal/creator-representations/effective?creatorId=creator-1&at=2026-06-01T00%3A00%3A00Z&territory=SG&contentType=ARTICLE')
  expect((await handleCreatorRepresentationRequest(noCaller,()=>makeStore()))?.status).toBe(403)
  const headers=adminHeaders();headers.set('X-LuckRead-Authz-Resource-Id','other-org');headers.set('content-type','application/json');headers.set('Idempotency-Key','repr-idem-2')
  const create=new Request('https://w08.internal/internal/creator-representations',{method:'POST',headers,body:JSON.stringify({representationId:'repr-2',creatorId:'creator-1',organizationRef:'mcn-1',representationType:'MCN',contractRef:'contract-2',contractVersion:'v1',scope:row.scope_json,evidenceRef:'evidence:2',effectiveFrom:'2026-01-01T00:00:00Z',effectiveTo:null})})
  expect((await handleCreatorRepresentationRequest(create,()=>makeStore()))?.status).toBe(403)
 })
 it('leaves unrelated W08 routes untouched',async()=>{
  expect(await handleCreatorRepresentationRequest(new Request('https://w08.internal/health'),()=>makeStore())).toBeNull()
 })
})
