import { resolveCookieContentPrincipal } from '../../../../../content/w03-content-client.js'
import { TrafficLimitError, enforceW01WriteAccountRateLimit, enforceW01WriteEndpointRateLimit, enforceW01WriteRateLimit, rateLimitResponse } from '../../../../../auth/traffic-limit.js'
import { readBoundedJson } from '../../../../../platform/http/bounded-json.js'
import { callW08Creator } from '../../../../../auth/w08-creator-client.js'
import { callW06Moderation, W06ModerationClientError } from '../../../../../moderation/w06-moderation-client.js'

const errorResponse=(status:number,code:string,message:string)=>Response.json(
 {error:{code,message,details:{}},requestId:`req_${crypto.randomUUID()}`},
 {status,headers:{'cache-control':'no-store'}}
)

export async function POST(request:Request){
 try{await enforceW01WriteRateLimit(request)}catch(error){
  if(error instanceof TrafficLimitError)return rateLimitResponse(request)
  return errorResponse(503,'SERVICE_UNAVAILABLE','Rights review service unavailable')
 }
 const principal=await resolveCookieContentPrincipal(request)
 if(principal instanceof Response)return principal
 if(!principal.userId||!principal.layer)return errorResponse(401,'UNAUTHENTICATED','Authentication required')
 try{await enforceW01WriteAccountRateLimit(principal.userId);await enforceW01WriteEndpointRateLimit('submitRightsCommercialLicense')}catch(error){
  if(error instanceof TrafficLimitError)return rateLimitResponse(request)
  return errorResponse(503,'SERVICE_UNAVAILABLE','Rights review service unavailable')
 }
 const idempotencyKey=request.headers.get('Idempotency-Key')?.trim()??''
 if(!/^[A-Za-z0-9_-]{1,128}$/.test(idempotencyKey))return errorResponse(428,'PRECONDITION_REQUIRED','Idempotency-Key is required')
 const parsed=await readBoundedJson(request,16_384,errorResponse,{
  tooLarge:'Rights application is too large',
  required:'A JSON rights application is required',
  invalid:'A valid JSON rights application is required',
 })
 if(parsed.ok===false)return parsed.response
 const body=parsed.value
 if(!body||typeof body!=='object'||Array.isArray(body))return errorResponse(422,'VALIDATION_FAILED','Invalid rights application')
 const headers=new Headers(request.headers)
 headers.delete('host');headers.delete('content-length')
 headers.set('content-type','application/json; charset=utf-8')
 const authorization=await callW08Creator(new Request(request.url,{method:'POST',headers,body:JSON.stringify({
  action:'rights_commercial_license.submit',
  resourceType:'RightsCommercialLicenseRequest',
  resourceAttributes:{ownerId:principal.userId},
 })}),'/internal/authz/check-permission','POST')
 if(!authorization.ok)return errorResponse(503,'SERVICE_UNAVAILABLE','Authorization service unavailable')
 const authValue:unknown=await authorization.json().catch(():null=>null)
 const auth=authValue&&typeof authValue==='object'?(authValue as {data?:Record<string,unknown>}).data:undefined
 if(!auth||auth.decision!=='ALLOW'||auth.action!=='rights_commercial_license.submit'||
    auth.resourceType!=='RightsCommercialLicenseRequest'||auth.policyVersion!=='casl-l0-l8-v1'||
    auth.layer!==principal.layer)return errorResponse(403,'PERMISSION_DENIED','Creator rights application permission required')
 try{
  return await callW06Moderation({
   request,pathname:'/internal/rights-commercial-licenses/submit',method:'POST',principal,body,
   permissionContext:{
    decision:'ALLOW',permission:'rights_commercial_license.submit',
    resourceType:'RightsCommercialLicenseRequest',policyVersion:'casl-l0-l8-v1',
    subjectId:principal.userId,layer:principal.layer,reviewerScope:'own',
   },
  })
 }catch(error){
  if(error instanceof W06ModerationClientError)return errorResponse(error.status,error.code,error.message)
  return errorResponse(503,'SERVICE_UNAVAILABLE','Rights review service unavailable')
 }
}

export const dynamic='force-dynamic'
