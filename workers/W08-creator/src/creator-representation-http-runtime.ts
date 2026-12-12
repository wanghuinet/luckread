import { AUTHZ_POLICY_VERSION } from './authz/casl-policy.js'
import { parseExpectedVersion } from './policy.js'
import type { W08CreatorRepresentationStore, CreatorRepresentationRow } from './creator-representation-store.js'

const json=(body:unknown,status=200,extraHeaders?:HeadersInit)=>{const headers=new Headers({'content-type':'application/json; charset=utf-8','cache-control':'no-store'});new Headers(extraHeaders).forEach((value,key)=>headers.set(key,value));return Response.json(body,{status,headers})}
const error=(status:number,code:string,message:string)=>json({error:{code,message,details:{}},requestId:crypto.randomUUID()},status)
const identifier=(value:unknown,max=128):value is string=>typeof value==='string'&&/^[A-Za-z0-9:_-]{1,128}$/.test(value)&&value.length<=max
const iso=(value:unknown):value is string=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)&&Number.isFinite(Date.parse(value))
const exact=(body:Record<string,unknown>,keys:string[])=>Object.keys(body).length===keys.length&&Object.keys(body).every(k=>keys.includes(k))
const readBody=async(request:Request):Promise<Record<string,unknown>|null>=>{
 const size=Number(request.headers.get('content-length')??'0')
 if(Number.isFinite(size)&&size>16_384)return null
 try{const value:unknown=await request.json();return value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:null}catch{return null}
}
const validW01=(request:Request):boolean=>
 request.headers.get('X-LuckRead-Caller')==='W01'&&
 request.headers.get('X-LuckRead-Transport-Version')==='1.0'&&
 !!request.headers.get('X-LuckRead-Correlation-Id')?.trim()&&
 (request.headers.get('X-LuckRead-Correlation-Id')?.trim().length??0)<=128&&
 !request.headers.has('Cookie')&&!request.headers.has('Authorization')
const validAdminDecision=(request:Request,organizationRef:string):{actorId:string}|null=>{
 const actorId=request.headers.get('X-LuckRead-Authz-Subject-Id')??''
 if(request.headers.get('X-LuckRead-Authz-Decision')!=='ALLOW'||
    request.headers.get('X-LuckRead-Authz-Action')!=='org.manage.any'||
    request.headers.get('X-LuckRead-Authz-Resource-Type')!=='Organization'||
    request.headers.get('X-LuckRead-Authz-Policy-Version')!==AUTHZ_POLICY_VERSION||
    !['L7','L8'].includes(request.headers.get('X-LuckRead-Authz-Layer')??'')||
    request.headers.get('X-LuckRead-Authz-Resource-Id')!==organizationRef||
    !identifier(actorId))return null
 return {actorId}
}
const requestId=(request:Request)=>request.headers.get('X-LuckRead-Request-Id')?.trim()||crypto.randomUUID()

export async function handleCreatorRepresentationRequest(
 request:Request,
 getStore:()=>W08CreatorRepresentationStore,
):Promise<Response|null>{
 const url=new URL(request.url)
 const path=url.pathname
 const effectiveRead=request.method==='GET'&&path==='/internal/creator-representations/effective'
 const create=request.method==='POST'&&path==='/internal/creator-representations'
 const transition=path.match(/^\/internal\/creator-representations\/([^/]+)\/(activate|terminate)$/)
 if(!effectiveRead&&!create&&!(request.method==='POST'&&transition))return null
 if(!validW01(request))return error(403,'INVALID_SERVICE_CALLER','W01 service transport is required')
 try{
  const store=getStore()
  if(effectiveRead){
   const creatorId=url.searchParams.get('creatorId')??''
   const at=url.searchParams.get('at')??''
   const territory=url.searchParams.get('territory')??''
   const contentType=url.searchParams.get('contentType')??''
   if(!identifier(creatorId,256)||!iso(at)||!(/^[A-Z]{2}(?:-[A-Z0-9]{1,8})?$/.test(territory))||!identifier(contentType,64)){
    return error(400,'VALIDATION_FAILED','A valid creator, timestamp and commercial scope are required')
   }
   const row=await store.findEffectiveForCreator(creatorId,at)
   if(!row||row.representation_type!=='MCN'||!row.scope_json.permissions.includes('REVENUE_ALLOCATION')||
      !(row.scope_json.territoryCodes.includes(territory)||row.scope_json.territoryCodes.includes('WORLDWIDE'))||
      !row.scope_json.contentTypes.includes(contentType)){
    return json({data:{representation:null},requestId:requestId(request)})
   }
   return json({data:{representation:{
    representationId:row.representation_id,creatorId:row.creator_id,mcnId:row.organization_ref,
    status:row.status,agreementVersion:row.contract_version,effectiveFrom:new Date(row.effective_from).toISOString(),
    effectiveTo:row.effective_to===null?null:new Date(row.effective_to).toISOString(),evidenceRef:row.evidence_ref,version:row.version,
    contractRef:row.contract_ref,scope:row.scope_json,
   }},requestId:requestId(request)})
  }
  if(create){
   if(request.headers.has('Cookie')||request.headers.has('Authorization'))return error(403,'INVALID_SERVICE_CALLER','Session credentials are not accepted on the internal write route')
   const body=await readBody(request)
   if(!body||!exact(body,['representationId','creatorId','organizationRef','representationType','contractRef','contractVersion','scope','evidenceRef','effectiveFrom','effectiveTo']))return error(400,'VALIDATION_FAILED','Invalid representation create request')
   if(!identifier(body.organizationRef)||!identifier(body.creatorId,256))return error(400,'VALIDATION_FAILED','Invalid creator or organization reference')
   const auth=validAdminDecision(request,String(body.organizationRef))
   if(!auth)return error(403,'PERMISSION_DENIED','An organization management authorization decision is required')
   const key=request.headers.get('Idempotency-Key')?.trim()??''
   if(!identifier(key,128))return error(428,'PRECONDITION_REQUIRED','Idempotency-Key is required')
   const row=await store.createPending({
    representationId:String(body.representationId),creatorId:String(body.creatorId),organizationRef:String(body.organizationRef),
    representationType:body.representationType as 'MCN'|'AGENT'|'STUDIO'|'ORGANIZATION',
    contractRef:String(body.contractRef),contractVersion:String(body.contractVersion),
    scope:body.scope as {contentTypes:string[];territoryCodes:string[];permissions:('CONTENT_MANAGEMENT'|'LICENSING'|'REVENUE_REPORTING'|'REVENUE_ALLOCATION')[]},
    evidenceRef:String(body.evidenceRef),effectiveFrom:String(body.effectiveFrom),effectiveTo:body.effectiveTo as string|null,
    actorId:auth.actorId,idempotencyKey:key,now:new Date().toISOString(),
   })
   return json({data:row,requestId:requestId(request)},201)
  }
  if(transition){
   if(request.headers.has('Cookie')||request.headers.has('Authorization'))return error(403,'INVALID_SERVICE_CALLER','Session credentials are not accepted on the internal write route')
   const representationId=decodeURIComponent(transition[1]!)
   if(!identifier(representationId))return error(400,'VALIDATION_FAILED','Invalid representation ID')
   const row=await store.findById(representationId)
   if(!row)return error(404,'NOT_FOUND','Creator representation not found')
   const auth=validAdminDecision(request,row.organization_ref)
   if(!auth)return error(403,'PERMISSION_DENIED','An organization management authorization decision is required')
   const expectedVersion=parseExpectedVersion(request.headers.get('If-Match'))
   if(expectedVersion===null)return error(428,'PRECONDITION_REQUIRED','If-Match is required')
   if(expectedVersion!==row.version)return error(412,'PRECONDITION_FAILED','Creator representation version changed')
   const body=await readBody(request)
   if(!body||!exact(body,['reason'])||typeof body.reason!=='string'||body.reason.trim().length===0||body.reason.length>256)return error(400,'VALIDATION_FAILED','A transition reason is required')
   const command={representationId,actorId:auth.actorId,expectedVersion,reason:body.reason,now:new Date().toISOString()}
   const changed=transition[2]==='activate'?await store.activate(command):await store.terminate(command)
   if(!changed)return error(412,'PRECONDITION_FAILED','Creator representation version changed')
   return json({data:changed,requestId:requestId(request)},200,{etag:'"'+changed.version+'"'})
  }
  return null
 }catch{
  return error(503,'CREATOR_REPRESENTATION_SERVICE_UNAVAILABLE','Creator representation authority is unavailable')
 }
}
