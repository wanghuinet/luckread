import {
  TrafficLimitError,
  enforceW01ReadAccountRateLimit,
  enforceW01ReadEndpointRateLimit,
  enforceW01ReadRateLimit,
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

export async function GET(request:Request):Promise<Response>{
 try{
  await enforceW01ReadRateLimit(request)
  const principal=await resolveCookieSubscriptionPrincipal(request)
  if(principal instanceof Response)return principal
  await enforceW01ReadAccountRateLimit(principal.userId)
  await enforceW01ReadEndpointRateLimit('listMembershipGifts')
  const url=new URL(request.url)
  const limit=url.searchParams.get('limit')
  const cursor=url.searchParams.get('cursor')
  if((limit!==null&&!/^(?:[1-9]|[1-4][0-9]|50)$/.test(limit))||
    (cursor!==null&&(cursor.length<1||cursor.length>256||/[\\u0000-\\u001f\\u007f]/.test(cursor))))
   return errorResponse(400,'VALIDATION_FAILED','Invalid gift list pagination')
  const response=await callW07Subscription({
   request,pathname:'/commerce/membership-gifts',method:'GET',principal,
   query:{...(limit?{limit}:{}),...(cursor?{cursor}:{})},
  })
  if(!response.ok)return response
  const value:unknown=await response.clone().json().catch(():null=>null)
  const data=value&&typeof value==='object'&&!Array.isArray(value)?(value as {data?:unknown}).data:undefined
  if(!data||typeof data!=='object'||Array.isArray(data)||
    !Array.isArray((data as {items?:unknown}).items)||
    !((data as {nextCursor?:unknown}).nextCursor===null||typeof (data as {nextCursor?:unknown}).nextCursor==='string'))
   return errorResponse(503,'GIFT_LIST_RESPONSE_INVALID','Gift list could not be verified')
  for(const item of (data as {items:unknown[]}).items){
   if(!item||typeof item!=='object'||Array.isArray(item)||
    typeof (item as {giftId?:unknown}).giftId!=='string'||
    typeof (item as {status?:unknown}).status!=='string'||
    'claimToken' in item||'claimTokenDigest' in item)
    return errorResponse(503,'GIFT_LIST_RESPONSE_INVALID','Gift list could not be verified')
  }
  return response
 }catch(error){
  if(error instanceof TrafficLimitError)return rateLimitResponse(request)
  if(error instanceof W07SubscriptionClientError)return errorResponse(error.status,error.code,error.message)
  return errorResponse(503,'GIFT_LIST_UNAVAILABLE','Gift list service is unavailable')
 }
}
