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

async function readBoundedClaimBody(request:Request):Promise<unknown>{
 const contentType=request.headers.get('content-type')?.split(';',1)[0]?.trim().toLowerCase()
 if(contentType!=='application/json')throw new Error('INVALID_CONTENT_TYPE')
 const declared=request.headers.get('content-length')
 if(declared!==null&&(!/^[0-9]+$/.test(declared)||Number(declared)>2048))throw new Error('BODY_TOO_LARGE')
 if(!request.body)throw new Error('EMPTY_BODY')
 const reader=request.body.getReader()
 const chunks:Uint8Array[]=[]
 let size=0
 try{
  while(true){
   const {done,value}=await reader.read()
   if(done)break
   size+=value.byteLength
   if(size>2048){await reader.cancel();throw new Error('BODY_TOO_LARGE')}
   chunks.push(value)
  }
 }finally{reader.releaseLock()}
 const bytes=new Uint8Array(size)
 let offset=0
 for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength}
 const source=new TextDecoder('utf-8',{fatal:true}).decode(bytes)
 return JSON.parse(source) as unknown
}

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
  let body:unknown
  try{body=await readBoundedClaimBody(request)}catch{return errorResponse(400,'VALIDATION_FAILED','A valid bounded JSON gift claim token is required')}
  if(!body||typeof body!=='object'||Array.isArray(body)||
    Object.keys(body as Record<string,unknown>).length!==1||
    typeof (body as Record<string,unknown>).claimToken!=='string'||
    !/^[a-f0-9]{64}$/.test((body as Record<string,unknown>).claimToken as string))
   return errorResponse(400,'VALIDATION_FAILED','A valid gift claim token is required')
  const response=await callW07Subscription({
   request,pathname:'/commerce/membership-gifts/claim',method:'POST',principal,body,
  })
  if(!response.ok)return response
  const value:unknown=await response.clone().json().catch(():null=>null)
  const data=value&&typeof value==='object'&&!Array.isArray(value)
   ?(value as {data?:unknown}).data:undefined
  if(!data||typeof data!=='object'||Array.isArray(data)||
    typeof (data as {giftId?:unknown}).giftId!=='string'||
    !/^gift_[a-f0-9]{64}$/.test((data as {giftId:string}).giftId)||
    typeof (data as {grantId?:unknown}).grantId!=='string'||
    !/^giftgrant_[a-f0-9]{64}$/.test((data as {grantId:string}).grantId))
   return errorResponse(503,'GIFT_CLAIM_RESPONSE_INVALID','Gift claim could not be verified')
  return response
 }catch(error){
  if(error instanceof TrafficLimitError)return rateLimitResponse(request)
  if(error instanceof W07SubscriptionClientError)return errorResponse(error.status,error.code,error.message)
  return errorResponse(503,'GIFT_CLAIM_UNAVAILABLE','Gift claim service is unavailable')
 }
}
