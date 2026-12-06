import {
  TrafficLimitError,
  enforceW01WriteAccountRateLimit,
  enforceW01WriteEndpointRateLimit,
  enforceW01WriteRateLimit,
  rateLimitResponse,
} from '../../../../../../auth/traffic-limit.js'
import {
  resolveCookieSubscriptionPrincipal,
  callW07Subscription,
  W07SubscriptionClientError,
} from '../../../../../../subscription/w07-subscription-client.js'

const errorResponse=(status:number,code:string,message:string)=>Response.json(
 {error:{code,message,details:{}},requestId:'req_'+crypto.randomUUID().replaceAll('-','')},
 {status,headers:{'cache-control':'no-store'}},
)

export async function POST(request:Request):Promise<Response>{
 try{
  await enforceW01WriteRateLimit(request)
  const principal=await resolveCookieSubscriptionPrincipal(request)
  if(principal instanceof Response)return principal
  await enforceW01WriteAccountRateLimit(principal.userId)
  await enforceW01WriteEndpointRateLimit('claimMembershipGift')
  const idempotencyKey=request.headers.get('Idempotency-Key')?.trim()??''
  if(!/^[A-Za-z0-9_-]{1,128}$/.test(idempotencyKey))
   return errorResponse(428,'PRECONDITION_REQUIRED','A valid idempotency key is required')
  const declared=Number(request.headers.get('content-length')??'0')
  if(Number.isFinite(declared)&&declared>2048)return errorResponse(400,'VALIDATION_FAILED','Gift claim request is too large')
  let body:unknown
  try{body=await request.json()}catch{return errorResponse(400,'VALIDATION_FAILED','A valid gift claim token is required')}
  if(!body||typeof body!=='object'||Array.isArray(body)||
    Object.keys(body as Record<string,unknown>).length!==1||
    typeof (body as Record<string,unknown>).claimToken!=='string'||
    !/^[a-f0-9]{64}$/.test((body as Record<string,unknown>).claimToken as string))
   return errorResponse(400,'VALIDATION_FAILED','A valid gift claim token is required')
  const response=await callW07Subscription({
   request,pathname:'/commerce/membership-gifts/claim',method:'POST',principal,body,
  })
  if(!response.ok)return response
  const value:unknown=await response.clone().json().catch(()=>null)
  const data=value&&typeof value==='object'&&!Array.isArray(value)
   ?(value as {data?:unknown}).data:undefined
  if(!data||typeof data!=='object'||Array.isArray(data)||
    typeof (data as {giftId?:unknown}).giftId!=='string'||
    typeof (data as {grantId?:unknown}).grantId!=='string')
   return errorResponse(503,'GIFT_CLAIM_RESPONSE_INVALID','Gift claim could not be verified')
  return response
 }catch(error){
  if(error instanceof TrafficLimitError)return rateLimitResponse(request)
  if(error instanceof W07SubscriptionClientError)return errorResponse(error.status,error.code,error.message)
  return errorResponse(503,'GIFT_CLAIM_UNAVAILABLE','Gift claim service is unavailable')
 }
}
