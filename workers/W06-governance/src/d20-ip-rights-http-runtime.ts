import type { createD20IpRightsAuthorityStore } from './d20-ip-rights-authority-store.js'

type Store = ReturnType<typeof createD20IpRightsAuthorityStore>
type W01Principal = any
type W07Principal = any
export type D20IpRightsHttpDependencies = Readonly<{
  requireW01Transport:(request:Request)=>W01Principal
  requireW07Transport:(request:Request)=>W07Principal
  authorizeAdmin:(principal:W01Principal,request:Request)=>void
  readBoundedJson:(request:Request,maxBytes:number)=>Promise<unknown>
  json:(body:unknown,status?:number)=>Response
  errorResponse:(error:unknown,requestId?:string)=>Response
  store:()=>Store
}>
const exactKeys=(body:Record<string,unknown>,keys:string[])=>Object.keys(body).sort().join(',')===[...keys].sort().join(',')
const parseBody=async(request:Request,deps:D20IpRightsHttpDependencies,keys:string[],max=16_384)=>{
 const body=await deps.readBoundedJson(request,max) as Record<string,unknown>
 if(!body||typeof body!=='object'||Array.isArray(body)||!exactKeys(body,keys))throw new Error('D20_IP_RIGHTS_VALIDATION_FAILED')
 return body
}
const idempotency=(request:Request)=>{
 const key=request.headers.get('Idempotency-Key')?.trim()??''
 if(!/^[A-Za-z0-9:_-]{1,128}$/.test(key))throw new Error('D20_IP_RIGHTS_PRECONDITION_REQUIRED')
 return key
}
const ifMatch=(request:Request,version:number)=>{
 const value=request.headers.get('If-Match')?.trim()??''
 if(!value)throw new Error('D20_IP_RIGHTS_PRECONDITION_REQUIRED')
 const accepted=new Set(['"v'+version+'"','v'+version,String(version),'"'+version+'"','W/"v'+version+'"'])
 if(!accepted.has(value))throw new Error('D20_IP_RIGHTS_PRECONDITION_FAILED')
}
const failure=(deps:D20IpRightsHttpDependencies,error:unknown,request:Request)=>deps.errorResponse(error,request.headers.get('X-LuckRead-Request-Id')?.trim())

export async function handleD20IpRightsRequest(request:Request,deps:D20IpRightsHttpDependencies):Promise<Response|null>{
 const url=new URL(request.url)
 const method=request.method
 try{
  if(method==='POST'&&url.pathname==='/admin/ip-rights'){
   const principal=deps.requireW01Transport(request);deps.authorizeAdmin(principal,request)
   const body=await parseBody(request,deps,['ipId','ipType','evidenceRefs'])
   const result=await deps.store().createIpRecord({ipId:String(body.ipId),ipType:String(body.ipType),evidenceRefs:body.evidenceRefs as string[],actorRef:principal.userId,now:new Date().toISOString()})
   return deps.json({data:result,requestId:principal.requestId},201)
  }
  let match=url.pathname.match(/^\/admin\/ip-rights\/([^/]+)\/activate$/)
  if(method==='POST'&&match){
   const principal=deps.requireW01Transport(request);deps.authorizeAdmin(principal,request)
   const ipId=decodeURIComponent(match[1]!);const body=await parseBody(request,deps,['expectedVersion','evidenceRef'])
   if(typeof body.expectedVersion!=='number'||!Number.isSafeInteger(body.expectedVersion))throw new Error('D20_IP_RIGHTS_VALIDATION_FAILED')
   ifMatch(request,body.expectedVersion)
   const result=await deps.store().activateIpRecord({ipId,actorRef:principal.userId,expectedVersion:body.expectedVersion,evidenceRef:String(body.evidenceRef),now:new Date().toISOString()})
   return deps.json({data:result,requestId:principal.requestId})
  }
  match=url.pathname.match(/^\/admin\/ip-rights\/([^/]+)\/ownership$/)
  if(method==='POST'&&match){
   const principal=deps.requireW01Transport(request);deps.authorizeAdmin(principal,request)
   const ipId=decodeURIComponent(match[1]!);const body=await parseBody(request,deps,['ownershipId','beneficiaryRef','beneficiaryType','ownershipBps','effectiveFrom','effectiveTo','evidenceRef'])
   if(typeof body.ownershipBps!=='number'||!Number.isInteger(body.ownershipBps))throw new Error('D20_IP_RIGHTS_VALIDATION_FAILED')
   const result=await deps.store().recordOwnership({ownershipId:String(body.ownershipId),ipId,beneficiaryRef:String(body.beneficiaryRef),beneficiaryType:body.beneficiaryType as 'CREATOR'|'ORGANIZATION'|'CONTRIBUTOR',ownershipBps:body.ownershipBps,effectiveFrom:String(body.effectiveFrom),effectiveTo:body.effectiveTo as string|null,evidenceRef:String(body.evidenceRef),actorRef:principal.userId,idempotencyKey:idempotency(request),now:new Date().toISOString()})
   return deps.json({data:result,requestId:principal.requestId},201)
  }
  match=url.pathname.match(/^\/admin\/ip-rights\/ownership\/([^/]+)\/activate$/)
  if(method==='POST'&&match){
   const principal=deps.requireW01Transport(request);deps.authorizeAdmin(principal,request)
   const ownershipId=decodeURIComponent(match[1]!);const body=await parseBody(request,deps,['expectedVersion','reason'])
   if(typeof body.expectedVersion!=='number'||!Number.isSafeInteger(body.expectedVersion))throw new Error('D20_IP_RIGHTS_VALIDATION_FAILED')
   ifMatch(request,body.expectedVersion)
   const result=await deps.store().activateOwnership({ownershipId,actorRef:principal.userId,expectedVersion:body.expectedVersion,reason:String(body.reason),now:new Date().toISOString()})
   return deps.json({data:result,requestId:principal.requestId})
  }
  match=url.pathname.match(/^\/admin\/ip-rights\/([^/]+)\/licenses$/)
  if(method==='POST'&&match){
   const principal=deps.requireW01Transport(request);deps.authorizeAdmin(principal,request)
   const ipId=decodeURIComponent(match[1]!);const body=await parseBody(request,deps,['licenseId','licensorRef','licenseeRef','contractRef','agreementVersion','scope','effectiveFrom','effectiveTo','evidenceRefs'])
   const result=await deps.store().recordLicense({licenseId:String(body.licenseId),ipId,licensorRef:String(body.licensorRef),licenseeRef:String(body.licenseeRef),contractRef:String(body.contractRef),agreementVersion:String(body.agreementVersion),scope:body.scope as {territories:string[];channels:string[];workTypes:string[]},effectiveFrom:String(body.effectiveFrom),effectiveTo:body.effectiveTo as string|null,evidenceRefs:body.evidenceRefs as string[],actorRef:principal.userId,idempotencyKey:idempotency(request),now:new Date().toISOString()})
   return deps.json({data:result,requestId:principal.requestId},201)
  }
  match=url.pathname.match(/^\/admin\/ip-rights\/licenses\/([^/]+)\/activate$/)
  if(method==='POST'&&match){
   const principal=deps.requireW01Transport(request);deps.authorizeAdmin(principal,request)
   const licenseId=decodeURIComponent(match[1]!);const body=await parseBody(request,deps,['expectedVersion','reason'])
   if(typeof body.expectedVersion!=='number'||!Number.isSafeInteger(body.expectedVersion))throw new Error('D20_IP_RIGHTS_VALIDATION_FAILED')
   ifMatch(request,body.expectedVersion)
   const result=await deps.store().activateLicense({licenseId,actorRef:principal.userId,expectedVersion:body.expectedVersion,reason:String(body.reason),now:new Date().toISOString()})
   return deps.json({data:result,requestId:principal.requestId})
  }
  match=url.pathname.match(/^\/admin\/ip-rights\/([^/]+)\/allocation-rules$/)
  if(method==='POST'&&match){
   const principal=deps.requireW01Transport(request);deps.authorizeAdmin(principal,request)
   const ipId=decodeURIComponent(match[1]!);const body=await parseBody(request,deps,['ruleId','ruleVersion','licenseId','agreementVersion','beneficiaryRef','beneficiaryType','kind','basis','shareBps','effectiveFrom','effectiveTo','evidenceRef'])
   if(typeof body.ruleVersion!=='number'||!Number.isSafeInteger(body.ruleVersion)||typeof body.shareBps!=='number'||!Number.isInteger(body.shareBps))throw new Error('D20_IP_RIGHTS_VALIDATION_FAILED')
   const result=await deps.store().recordAllocationRule({ruleId:String(body.ruleId),ruleVersion:body.ruleVersion,ipId,licenseId:String(body.licenseId),agreementVersion:String(body.agreementVersion),beneficiaryRef:String(body.beneficiaryRef),beneficiaryType:String(body.beneficiaryType),kind:body.kind as 'ROYALTY'|'REVENUE_SHARE'|'COMMISSION',basis:String(body.basis),shareBps:body.shareBps,effectiveFrom:String(body.effectiveFrom),effectiveTo:body.effectiveTo as string|null,evidenceRef:String(body.evidenceRef),actorRef:principal.userId,idempotencyKey:idempotency(request),now:new Date().toISOString()})
   return deps.json({data:result,requestId:principal.requestId},201)
  }
  match=url.pathname.match(/^\/admin\/ip-rights\/allocation-rules\/([^/]+)\/([^/]+)\/activate$/)
  if(method==='POST'&&match){
   const principal=deps.requireW01Transport(request);deps.authorizeAdmin(principal,request)
   const ruleId=decodeURIComponent(match[1]!);const ruleVersion=Number(match[2]);const body=await parseBody(request,deps,['reason'])
   if(!Number.isSafeInteger(ruleVersion)||ruleVersion<1)throw new Error('D20_IP_RIGHTS_VALIDATION_FAILED')
   ifMatch(request,ruleVersion)
   const result=await deps.store().activateAllocationRule({ruleId,ruleVersion,actorRef:principal.userId,reason:String(body.reason),now:new Date().toISOString()})
   return deps.json({data:result,requestId:principal.requestId})
  }
  match=url.pathname.match(/^\/admin\/ip-rights\/([^/]+)\/disputes$/)
  if(method==='POST'&&match){
   const principal=deps.requireW01Transport(request);deps.authorizeAdmin(principal,request)
   const ipId=decodeURIComponent(match[1]!);const body=await parseBody(request,deps,['disputeId','subjectType','subjectRef','reasonCode','evidenceRefs'])
   const result=await deps.store().openDispute({disputeId:String(body.disputeId),ipId,subjectType:body.subjectType as 'IP'|'OWNERSHIP'|'LICENSE'|'ALLOCATION_RULE',subjectRef:String(body.subjectRef),reasonCode:String(body.reasonCode),evidenceRefs:body.evidenceRefs as string[],actorRef:principal.userId,idempotencyKey:idempotency(request),now:new Date().toISOString()})
   return deps.json({data:result,requestId:principal.requestId},201)
  }
  match=url.pathname.match(/^\/admin\/ip-rights\/disputes\/([^/]+)\/resolve$/)
  if(method==='POST'&&match){
   const principal=deps.requireW01Transport(request);deps.authorizeAdmin(principal,request)
   const disputeId=decodeURIComponent(match[1]!);const body=await parseBody(request,deps,['outcome','expectedVersion','reasonCode','evidenceRef'])
   if(typeof body.expectedVersion!=='number'||!Number.isSafeInteger(body.expectedVersion))throw new Error('D20_IP_RIGHTS_VALIDATION_FAILED')
   ifMatch(request,body.expectedVersion)
   const result=await deps.store().resolveDispute({disputeId,actorRef:principal.userId,expectedVersion:body.expectedVersion,outcome:body.outcome as 'RESOLVED'|'REJECTED',reasonCode:String(body.reasonCode),evidenceRef:String(body.evidenceRef),now:new Date().toISOString()})
   return deps.json({data:result,requestId:principal.requestId})
  }
  if(method==='POST'&&url.pathname==='/internal/ip-rights/authority-snapshot'){
   const transport=deps.requireW07Transport(request)
   if(transport.userId!=='W07')throw new Error('D20_IP_RIGHTS_PERMISSION_DENIED')
   const body=await parseBody(request,deps,['ipId','territory','channel','workType','at'])
   const data=await deps.store().getAuthoritySnapshot({ipId:String(body.ipId),territory:String(body.territory),channel:String(body.channel),workType:String(body.workType),at:String(body.at)})
   return deps.json({data,requestId:transport.requestId})
  }
  return null
 }catch(error){
  const requestId=request.headers.get('X-LuckRead-Request-Id')?.trim()||'req_unknown'
  if(error instanceof Error&&error.message==='D20_IP_RIGHTS_VALIDATION_FAILED')return deps.json({error:{code:'VALIDATION_FAILED',message:'Invalid IP rights request',details:{}},requestId},400)
  if(error instanceof Error&&error.message==='D20_IP_RIGHTS_PRECONDITION_REQUIRED')return deps.json({error:{code:'PRECONDITION_REQUIRED',message:'If-Match or Idempotency-Key is required',details:{}},requestId},428)
  if(error instanceof Error&&error.message==='D20_IP_RIGHTS_PRECONDITION_FAILED')return deps.json({error:{code:'PRECONDITION_FAILED',message:'IP rights version has changed',details:{}},requestId},412)
  if(error instanceof Error&&error.message==='D20_IP_RIGHTS_PERMISSION_DENIED')return deps.json({error:{code:'PERMISSION_DENIED',message:'Permission denied',details:{}},requestId},403)
  return failure(deps,error,request)
 }
}
