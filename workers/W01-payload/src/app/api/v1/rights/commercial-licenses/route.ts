import { resolveCookieContentPrincipal } from '../../../../../content/w03-content-client.js'
import { callW08Creator } from '../../../../../auth/w08-creator-client.js'
import { callW06Moderation, W06ModerationClientError } from '../../../../../moderation/w06-moderation-client.js'

const errorResponse=(status:number,code:string,message:string)=>Response.json(
 {error:{code,message,details:{}},requestId:`req_${crypto.randomUUID()}`},
 {status,headers:{'cache-control':'no-store'}}
)

async function readBoundedJson(request:Request):Promise<unknown|Response>{
 const length=Number(request.headers.get('content-length')??'0')
 if(Number.isFinite(length)&&length>16_384)return errorResponse(400,'VALIDATION_FAILED','Rights application is too large')
 if(!request.body)return errorResponse(400,'VALIDATION_FAILED','A JSON rights application is required')
 const reader=request.body.getReader(),chunks:Uint8Array[]=[]
 let size=0
 try{while(true){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>16_384){await reader.cancel();return errorResponse(400,'VALIDATION_FAILED','Rights application is too large')}chunks.push(part.value)}}catch{return errorResponse(400,'VALIDATION_FAILED','A valid JSON rights application is required')}
 const bytes=new Uint8Array(size);let offset=0
 for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength}
 try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)) as unknown}catch{return errorResponse(400,'VALIDATION_FAILED','A valid JSON rights application is required')}
}

export async function POST(request:Request){
 const principal=await resolveCookieContentPrincipal(request)
 if(principal instanceof Response)return principal
 if(!principal.userId||!principal.layer)return errorResponse(401,'UNAUTHENTICATED','Authentication required')
 const idempotencyKey=request.headers.get('Idempotency-Key')?.trim()??''
 if(!/^[A-Za-z0-9_-]{1,128}$/.test(idempotencyKey))return errorResponse(428,'PRECONDITION_REQUIRED','Idempotency-Key is required')
 const body=await readBoundedJson(request)
 if(body instanceof Response)return body
 if(!body||typeof body!=='object'||Array.isArray(body))return errorResponse(422,'VALIDATION_FAILED','Invalid rights application')
 const headers=new Headers(request.headers)
 headers.delete('host');headers.delete('content-length')
 headers.set('content-type','application/json; charset=utf-8')
 const authorization=await callW08Creator(new Request(request.url,{method:'POST',headers,body:JSON.stringify({
  action:'rights.commercial-license.submit.own',
  resourceType:'RightsCommercialLicenseRequest',
  resourceAttributes:{ownerId:principal.userId},
 })}),'/internal/authz/check-permission','POST')
 if(!authorization.ok)return errorResponse(503,'SERVICE_UNAVAILABLE','Authorization service unavailable')
 const authValue:unknown=await authorization.json().catch(():null=>null)
 const auth=authValue&&typeof authValue==='object'?(authValue as {data?:Record<string,unknown>}).data:undefined
 if(!auth||auth.decision!=='ALLOW'||auth.action!=='rights.commercial-license.submit.own'||
    auth.resourceType!=='RightsCommercialLicenseRequest'||auth.policyVersion!=='casl-l0-l8-v1'||
    auth.layer!==principal.layer)return errorResponse(403,'PERMISSION_DENIED','Creator rights application permission required')
 try{
  return await callW06Moderation({
   request,pathname:'/internal/rights-commercial-licenses/submit',method:'POST',principal,body,
   permissionContext:{
    decision:'ALLOW',permission:'rights.commercial-license.submit.own',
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
