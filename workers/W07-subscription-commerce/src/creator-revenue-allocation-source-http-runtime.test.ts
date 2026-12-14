import { describe, expect, it, vi } from 'vitest'
import { handleCreatorRevenueAllocationSourceRequest } from './creator-revenue-allocation-source-http-runtime.js'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'

const d20Authority={ip:{ipId:'ip-1',state:'ACTIVE',version:4,owners:[{beneficiaryId:'creator-1',state:'ACTIVE',version:2,effectiveFrom:'2026-01-01T00:00:00.000Z',effectiveTo:null,evidenceRef:'owner-evidence'}]},license:{licenseId:'license-1',state:'ACTIVE',version:'3',licensorId:'creator-1',licenseeId:'luckread',agreementVersion:'agreement-1',territory:'SG',channel:'WEB',workType:'ARTICLE',effectiveFrom:'2026-01-01T00:00:00.000Z',effectiveTo:null,evidenceRef:'license-evidence'},allocationRules:[],disputeOpen:false}
const w06={fetch:vi.fn(async()=>new Response(JSON.stringify({data:d20Authority}),{status:200}))}
const snapshot={sourceType:'SINGLE_CONTENT_PURCHASE',offerId:'offer-1',offerVersion:2,contentId:'content-1',creatorId:'creator-1',sellerRole:'CREATOR',sellerId:'creator-1',priceMinor:1000,currency:'USD',rightsDecisionId:'rights-1',rightsDecisionVersion:2,priceDecisionRef:'price-1',territoryCodes:['SG'],territory:'SG',ipId:'ip-1',ipAuthoritySnapshots:[{territory:'SG',snapshot:d20Authority}],ipAuthorityConfirmation:{buyerTerritory:'SG',authorityTerritory:'SG',verifiedAt:'2026-12-01T09:59:00.000Z'}}
const row={order_id:'ord_1',order_status:'CONFIRMED',currency:'USD',confirmed_at:'2026-12-01T10:00:00Z',order_line_id:'line-1',item_type:'CONTENT',item_ref:'offer-1',item_version:'2',quantity:1,unit_amount_minor:1000,line_subtotal_minor:1000,line_discount_minor:0,line_tax_minor:0,line_total_minor:1000,item_snapshot_json:JSON.stringify(snapshot)}
const pool={query:vi.fn(async()=>({rows:[row]}))} as unknown as W07WebhookPostgresPool
const deps=()=>({enabled:true,assertTransport:vi.fn(),requirePrincipal:vi.fn(()=>'creator-user-1'),requireVerifiedCreatorId:vi.fn(()=>'creator-1'),applyRateLimit:vi.fn(async()=>undefined),getPool:()=>pool,w06})
describe('PAY-007 W07 creator order source endpoint',()=>{
 it('returns only confirmed single-article lines belonging to the verified creator',async()=>{
  const d=deps(),request=new Request('https://w07.internal/internal/creator-revenue-allocation-sources/orders/ord_1')
  const response=await handleCreatorRevenueAllocationSourceRequest(request,d)
  const body=await response!.json() as any
  expect(response?.status).toBe(200)
  expect(body.data.sources[0]).toMatchObject({creatorId:'creator-1',territory:'SG',payableBaseMinor:'1000',reportingPeriod:'MONTHLY'})
  expect(d.requireVerifiedCreatorId).toHaveBeenCalled()
 })
 it('does not expose order lines for another creator',async()=>{
  const d=deps(),other={...row,item_snapshot_json:JSON.stringify({...snapshot,creatorId:'other-creator',sellerId:'other-creator'})}
  ;(pool.query as any).mockResolvedValueOnce({rows:[other]})
  const response=await handleCreatorRevenueAllocationSourceRequest(new Request('https://w07.internal/internal/creator-revenue-allocation-sources/orders/ord_1'),d)
  expect(response?.status).toBe(404)
 })
 it('fails closed when disabled or transport is invalid',async()=>{
  const disabled={...deps(),enabled:false}
  expect((await handleCreatorRevenueAllocationSourceRequest(new Request('https://w07.internal/internal/creator-revenue-allocation-sources/orders/ord_1'),disabled))?.status).toBe(503)
  const bad={...deps(),assertTransport:()=>{throw Object.assign(new Error('denied'),{status:403})}}
  expect((await handleCreatorRevenueAllocationSourceRequest(new Request('https://w07.internal/internal/creator-revenue-allocation-sources/orders/ord_1'),bad))?.status).toBe(403)
 })
})
