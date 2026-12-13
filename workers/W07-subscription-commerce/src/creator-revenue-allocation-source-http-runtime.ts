import { listCreatorRevenueAllocationOrderSources, CreatorRevenueAllocationSourceError } from './creator-revenue-allocation-source-postgres.js'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import type { Pay007D20AuthorityFetcher } from './pay007-d20-commercial-snapshot.js'
type Dependencies=Readonly<{
 enabled:boolean
 assertTransport:(request:Request)=>void
 requirePrincipal:(request:Request)=>string
 requireVerifiedCreatorId:(request:Request)=>string
 applyRateLimit:()=>Promise<void>
 getPool:()=>W07WebhookPostgresPool
 w06:Pay007D20AuthorityFetcher|undefined
}>
const json=(body:unknown,status=200)=>Response.json(body,{status,headers:{'cache-control':'no-store'}})
export async function handleCreatorRevenueAllocationSourceRequest(request:Request,deps:Dependencies):Promise<Response|null>{
 const match=new URL(request.url).pathname.match(/^\/internal\/creator-revenue-allocation-sources\/orders\/([^/]+)$/)
 if(!match)return null
 if(request.method!=='GET')return new Response(null,{status:405,headers:{Allow:'GET'}})
 const requestId=request.headers.get('X-LuckRead-Request-Id')?.trim()||crypto.randomUUID()
 try{
  deps.assertTransport(request)
  if(!deps.enabled)return json({error:{code:'SERVICE_UNAVAILABLE',message:'Creator revenue allocation is disabled',details:{}},requestId},503)
  await deps.applyRateLimit()
  deps.requirePrincipal(request)
  const creatorId=deps.requireVerifiedCreatorId(request)
  const orderId=decodeURIComponent(match[1]!)
  if(!/^[A-Za-z0-9:_-]{1,128}$/.test(orderId))return json({error:{code:'VALIDATION_FAILED',message:'Invalid order ID',details:{}},requestId},400)
  const sources=await listCreatorRevenueAllocationOrderSources(deps.getPool(),creatorId,orderId,deps.w06)
  return json({data:{orderId,sources},requestId})
 }catch(error){
  if(error instanceof CreatorRevenueAllocationSourceError)return json({error:{code:error.code,message:'Creator revenue source could not be resolved',details:{}},requestId},error.status)
  const status=typeof error==='object'&&error!==null&&'status'in error?Number((error as {status:unknown}).status):503
  return json({error:{code:'SERVICE_UNAVAILABLE',message:'Creator revenue source unavailable',details:{}},requestId},Number.isInteger(status)&&status>=400&&status<=599?status:503)
 }
}
