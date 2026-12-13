import { describe, expect, it } from 'vitest'
import { listCreatorRevenueAllocationOrderSources } from './creator-revenue-allocation-source-postgres.js'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
const authority=(territory='SG')=>({ip:{ipId:'ip-1',state:'ACTIVE',version:4,owners:[{beneficiaryId:'creator-1',state:'ACTIVE',version:2,effectiveFrom:'2026-01-01T00:00:00.000Z',effectiveTo:null,evidenceRef:'owner-evidence'}]},license:{licenseId:'license-1',state:'ACTIVE',version:'3',licensorId:'creator-1',licenseeId:'luckread',agreementVersion:'agreement-1',territory,channel:'WEB',workType:'ARTICLE',effectiveFrom:'2026-01-01T00:00:00.000Z',effectiveTo:null,evidenceRef:'license-evidence'},allocationRules:[],disputeOpen:false})
const w06=(territory='SG')=>({fetch:async()=>new Response(JSON.stringify({data:authority(territory)}),{status:200})})
const item={sourceType:'SINGLE_CONTENT_PURCHASE',offerId:'offer-1',offerVersion:2,contentId:'content-1',creatorId:'creator-1',sellerRole:'CREATOR',sellerId:'creator-1',priceMinor:1000,currency:'USD',rightsDecisionId:'rights-1',rightsDecisionVersion:2,priceDecisionRef:null,territoryCodes:['SG'],territory:'SG',ipId:'ip-1',ipAuthoritySnapshots:[{territory:'SG',snapshot:authority('SG')}],ipAuthorityConfirmation:{buyerTerritory:'SG',authorityTerritory:'SG',verifiedAt:'2026-12-01T09:59:00.000Z'}}
const row=(overrides:Record<string,unknown>={})=>({order_id:'ord_1',order_status:'CONFIRMED',currency:'USD',confirmed_at:'2026-12-01T10:00:00Z',order_line_id:'line-1',item_type:'CONTENT',item_ref:'offer-1',item_version:'2',quantity:1,unit_amount_minor:1000,line_subtotal_minor:1000,line_discount_minor:100,line_tax_minor:90,line_total_minor:990,item_snapshot_json:JSON.stringify(item),...overrides})
const pool=(rows:Record<string,unknown>[])=>({query:async()=>({rows})} as unknown as W07WebhookPostgresPool)
describe('listCreatorRevenueAllocationOrderSources',()=>{
 it('resolves a confirmed creator-owned article line using integer net sales and purchase territory',async()=>{
  const [source]=await listCreatorRevenueAllocationOrderSources(pool([row()]),'creator-1','ord_1',w06())
  expect(source).toMatchObject({sourceType:'ORDER',sourceId:'ord_1:line-1',creatorId:'creator-1',contentId:'content-1',territory:'SG',currency:'USD',payableBaseMinor:'900',grossSalesMinor:'1000',discountMinor:'100',taxMinor:'90',orderTotalMinor:'990',reportingPeriod:'MONTHLY',ipId:'ip-1',ipAuthoritySnapshot:{ip:{version:4}}})
  expect(source?.idempotencyKey).toContain('pay007:order:')
 })
 it('does not reveal another creator order line',async()=>{
  const other={...item,creatorId:'creator-2',sellerId:'creator-2'}
  await expect(listCreatorRevenueAllocationOrderSources(pool([row({item_snapshot_json:JSON.stringify(other)})]),'creator-1','ord_1',w06())).rejects.toMatchObject({code:'SOURCE_NOT_FOUND'})
 })
 it('accepts a sub-jurisdiction buyer market covered by its country-level territory grant',async()=>{
  const [source]=await listCreatorRevenueAllocationOrderSources(pool([row({item_snapshot_json:JSON.stringify({...item,territoryCodes:['US'],territory:'US-CA',ipAuthoritySnapshots:[{territory:'US',snapshot:authority('US')}],ipAuthorityConfirmation:{buyerTerritory:'US-CA',authorityTerritory:'US',verifiedAt:'2026-12-01T09:59:00.000Z'}})})]),'creator-1','ord_1',w06('US'))
  expect(source?.territory).toBe('US-CA')
 })
 it('rejects unpaid, unconfirmed and invalid source snapshots',async()=>{
  await expect(listCreatorRevenueAllocationOrderSources(pool([row({order_status:'PENDING_PAYMENT'})]),'creator-1','ord_1',w06())).rejects.toMatchObject({code:'SOURCE_MISMATCH'})
  await expect(listCreatorRevenueAllocationOrderSources(pool([row({confirmed_at:null})]),'creator-1','ord_1',w06())).rejects.toMatchObject({code:'SOURCE_MISMATCH'})
  await expect(listCreatorRevenueAllocationOrderSources(pool([row({item_snapshot_json:JSON.stringify({...item,territory:'GB'})})]),'creator-1','ord_1',w06())).rejects.toMatchObject({code:'SOURCE_MISMATCH'})
 })
 it('blocks allocation when D20 authority versions have changed since the immutable order snapshot',async()=>{
  const changed={fetch:async()=>new Response(JSON.stringify({data:{...authority('SG'),ip:{...authority('SG').ip,version:5}}}),{status:200})}
  await expect(listCreatorRevenueAllocationOrderSources(pool([row()]),'creator-1','ord_1',changed)).rejects.toMatchObject({code:'SOURCE_MISMATCH',status:409})
 })
 it('rejects inconsistent minor-unit totals and quantities',async()=>{
  await expect(listCreatorRevenueAllocationOrderSources(pool([row({line_total_minor:1001})]),'creator-1','ord_1',w06())).rejects.toMatchObject({code:'SOURCE_MISMATCH'})
  await expect(listCreatorRevenueAllocationOrderSources(pool([row({quantity:2})]),'creator-1','ord_1',w06())).rejects.toMatchObject({code:'SOURCE_MISMATCH'})
 })
})
