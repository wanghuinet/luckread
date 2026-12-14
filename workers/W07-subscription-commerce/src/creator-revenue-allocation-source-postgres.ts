import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import { Pay007D20CommercialAuthorityError, fetchPay007D20CommercialSnapshot, type Pay007D20AuthorityFetcher, type Pay007D20AuthoritySnapshot } from './pay007-d20-commercial-snapshot.js'
type Row=Record<string,unknown>
export type CreatorRevenueAllocationOrderSource=Readonly<{
 orderId:string;orderLineId:string;sourceType:'ORDER';sourceId:string;sourceReference:string
 allocationId:string;idempotencyKey:string;creatorId:string;contentId:string;offerId:string
 pricingVersion:string;currency:string;payableBaseMinor:string;grossSalesMinor:string
 discountMinor:string;taxMinor:string;orderTotalMinor:string;quantity:number
 ipId:string;ipAuthoritySnapshot:Pay007D20AuthoritySnapshot
 rightsDecisionId:string;rightsDecisionVersion:number;priceDecisionRef:string|null
 territoryCodes:readonly string[];territory:string;orderStatus:string;confirmedAt:string;reportingPeriod:'MONTHLY'
}>
export class CreatorRevenueAllocationSourceError extends Error{
 constructor(readonly code:'VALIDATION_FAILED'|'SOURCE_NOT_FOUND'|'SOURCE_MISMATCH'|'PERSISTENCE_FAILED',readonly status:number){super(code);this.name='CreatorRevenueAllocationSourceError'}
}
const clean=(v:unknown,max=255):v is string=>typeof v==='string'&&v.length>0&&v.length<=max&&v.trim()===v&&!/[\u0000-\u001f\u007f]/.test(v)
const minor=(v:unknown):bigint|null=>{try{const s=String(v);if(!/^(0|[1-9][0-9]*)$/.test(s))return null;const n=BigInt(s);return n<=9007199254740991n?n:null}catch{return null}}
async function digest(value:string):Promise<string>{const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));return [...new Uint8Array(hash)].map(x=>x.toString(16).padStart(2,'0')).join('')}
function snapshot(value:unknown):Record<string,unknown>|null{try{const parsed=typeof value==='string'?JSON.parse(value):value;return parsed&&typeof parsed==='object'&&!Array.isArray(parsed)?parsed as Record<string,unknown>:null}catch{return null}}
/** Resolves only confirmed single-article lines belonging to the verified creator. */
export async function listCreatorRevenueAllocationOrderSources(pool:W07WebhookPostgresPool,creatorId:string,orderId:string,w06:Pay007D20AuthorityFetcher|undefined):Promise<readonly CreatorRevenueAllocationOrderSource[]>{
 if(!clean(creatorId,256)||!clean(orderId))throw new CreatorRevenueAllocationSourceError('VALIDATION_FAILED',400)
 try{
  const result=await pool.query<Row>('SELECT o.order_id,o.status AS order_status,o.currency,o.confirmed_at,l.order_line_id,l.item_type,l.item_ref,l.item_version,l.quantity,l.unit_amount_minor,l.line_subtotal_minor,l.line_discount_minor,l.line_tax_minor,l.line_total_minor,l.item_snapshot_json FROM orders o JOIN order_lines l ON l.order_id=o.order_id WHERE o.order_id=$1 ORDER BY l.order_line_id',[orderId])
  if(!result.rows.length)throw new CreatorRevenueAllocationSourceError('SOURCE_NOT_FOUND',404)
  const header=result.rows[0]!
  if(!['CONFIRMED','COMPLETED'].includes(String(header.order_status))||!header.confirmed_at)throw new CreatorRevenueAllocationSourceError('SOURCE_MISMATCH',409)
  const currency=String(header.currency);if(!/^[A-Z]{3}$/.test(currency))throw new CreatorRevenueAllocationSourceError('SOURCE_MISMATCH',409)
  const confirmedAt=new Date(String(header.confirmed_at)).toISOString()
  const sources:CreatorRevenueAllocationOrderSource[]=[]
  for(const row of result.rows){
   if(row.item_type!=='CONTENT')continue
   const item=snapshot(row.item_snapshot_json)
   if(!item||item.creatorId!==creatorId)continue
   if(item.sourceType!=='SINGLE_CONTENT_PURCHASE'||item.sellerRole!=='CREATOR'||!clean(item.creatorId,256)||
      !clean(item.contentId)||!clean(item.offerId)||item.offerId!==row.item_ref||String(item.offerVersion)!==String(row.item_version)||
      (item.priceDecisionRef!==null&&!clean(item.priceDecisionRef,512))||!clean(item.rightsDecisionId,255)||
      !Number.isSafeInteger(Number(item.rightsDecisionVersion))||Number(item.rightsDecisionVersion)<1||
      !Array.isArray(item.territoryCodes)||item.territoryCodes.length===0||item.territoryCodes.some(x=>!clean(x,32))||
      !clean(item.territory,32)||(!item.territoryCodes.includes(item.territory)&&!item.territoryCodes.includes(item.territory.split('-')[0]!)&&!item.territoryCodes.includes('WORLDWIDE'))||
      !clean(item.currency,3)||item.currency!==currency||String(item.priceMinor)!==String(row.unit_amount_minor)||
      item.sellerId!==item.creatorId)throw new CreatorRevenueAllocationSourceError('SOURCE_MISMATCH',409)
   if(!clean(item.ipId,256)||!Array.isArray(item.ipAuthoritySnapshots))throw new CreatorRevenueAllocationSourceError('SOURCE_MISMATCH',409)
   const storedSnapshots=item.ipAuthoritySnapshots as unknown[]
   const authorityTerritory=storedSnapshots.find((entry:unknown)=>{
    if(!entry||typeof entry!=='object'||Array.isArray(entry))return false
    const value=entry as Record<string,unknown>
    return value.territory===item.territory||value.territory===String(item.territory).split('-')[0]||value.territory==='WORLDWIDE'
   })
   if(!authorityTerritory||typeof authorityTerritory!=='object'||Array.isArray(authorityTerritory))throw new CreatorRevenueAllocationSourceError('SOURCE_MISMATCH',409)
   const storedAuthority=(authorityTerritory as Record<string,unknown>).snapshot as Pay007D20AuthoritySnapshot|undefined
   const confirmation=snapshot(item.ipAuthorityConfirmation)
   const confirmedAuthorityAt=confirmation?.verifiedAt
   if(!storedAuthority||!w06||!confirmation||confirmation.buyerTerritory!==item.territory||
      confirmation.authorityTerritory!==(authorityTerritory as Record<string,unknown>).territory||
      !clean(confirmedAuthorityAt,64)||!Number.isFinite(Date.parse(confirmedAuthorityAt))||
      Date.parse(confirmedAuthorityAt)>Date.parse(confirmedAt))
    throw new CreatorRevenueAllocationSourceError('SOURCE_MISMATCH',409)
   let currentAuthority:Pay007D20AuthoritySnapshot
   try{
    currentAuthority=await fetchPay007D20CommercialSnapshot(w06,{ipId:item.ipId,creatorId,territory:String((authorityTerritory as Record<string,unknown>).territory),at:confirmedAt,correlationId:'pay007:'+orderId})
   }catch(error){
    if(error instanceof Pay007D20CommercialAuthorityError&&error.code==='SERVICE_UNAVAILABLE')
     throw new CreatorRevenueAllocationSourceError('PERSISTENCE_FAILED',503)
    throw new CreatorRevenueAllocationSourceError('SOURCE_MISMATCH',409)
   }
   const ownerAtSale=storedAuthority.ip.owners.find(owner=>owner.beneficiaryId===creatorId)
   const ownerCurrent=currentAuthority.ip.owners.find(owner=>owner.beneficiaryId===creatorId)
   const storedRules=storedAuthority.allocationRules.map(rule=>[rule.ruleId,rule.ruleVersion,rule.agreementVersion,rule.beneficiaryId,rule.kind,rule.basis,rule.shareBps]).sort((a,b)=>String(a[0]).localeCompare(String(b[0])))
   const currentRules=currentAuthority.allocationRules.map(rule=>[rule.ruleId,rule.ruleVersion,rule.agreementVersion,rule.beneficiaryId,rule.kind,rule.basis,rule.shareBps]).sort((a,b)=>String(a[0]).localeCompare(String(b[0])))
   if(storedAuthority.ip.version!==currentAuthority.ip.version||!ownerAtSale||!ownerCurrent||ownerAtSale.version!==ownerCurrent.version||
      !storedAuthority.license||!currentAuthority.license||storedAuthority.license.licenseId!==currentAuthority.license.licenseId||
      storedAuthority.license.version!==currentAuthority.license.version||storedAuthority.license.agreementVersion!==currentAuthority.license.agreementVersion||
      JSON.stringify(storedRules)!==JSON.stringify(currentRules))throw new CreatorRevenueAllocationSourceError('SOURCE_MISMATCH',409)
   const subtotal=minor(row.line_subtotal_minor),discount=minor(row.line_discount_minor),tax=minor(row.line_tax_minor),total=minor(row.line_total_minor)
   const quantity=Number(row.quantity)
   if(subtotal===null||discount===null||tax===null||total===null||quantity!==1||subtotal<discount||subtotal-discount+tax!==total)
    throw new CreatorRevenueAllocationSourceError('SOURCE_MISMATCH',409)
   const orderLineId=String(row.order_line_id),sourceId=orderId+':'+orderLineId
   if(sourceId.length>255)throw new CreatorRevenueAllocationSourceError('SOURCE_MISMATCH',409)
   const hash=await digest(sourceId)
   sources.push({orderId,orderLineId,sourceType:'ORDER',sourceId,sourceReference:'order:'+sourceId,
    allocationId:'alloc_'+hash.slice(0,48),idempotencyKey:'pay007:order:'+hash.slice(0,48),creatorId,
    contentId:String(item.contentId),offerId:String(item.offerId),pricingVersion:String(item.offerVersion),
    currency,payableBaseMinor:(subtotal-discount).toString(),grossSalesMinor:subtotal.toString(),
    discountMinor:discount.toString(),taxMinor:tax.toString(),orderTotalMinor:total.toString(),quantity,
    ipId:String(item.ipId),ipAuthoritySnapshot:currentAuthority,
    rightsDecisionId:String(item.rightsDecisionId),rightsDecisionVersion:Number(item.rightsDecisionVersion),
    priceDecisionRef:item.priceDecisionRef as string|null,territoryCodes:item.territoryCodes as string[],
    territory:String(item.territory),orderStatus:String(header.order_status),confirmedAt,reportingPeriod:'MONTHLY'})
  }
  if(!sources.length)throw new CreatorRevenueAllocationSourceError('SOURCE_NOT_FOUND',404)
  return sources
 }catch(error){if(error instanceof CreatorRevenueAllocationSourceError)throw error;throw new CreatorRevenueAllocationSourceError('PERSISTENCE_FAILED',503)}
}
