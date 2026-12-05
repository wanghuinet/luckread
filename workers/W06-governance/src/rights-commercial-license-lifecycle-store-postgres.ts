import type { W06ModerationPostgresPool } from './moderation-postgres-pool.js'
import { assertW09AuditEventStatement } from '../../W09-platform/src/audit-event-postgres-adapter.js'

export type RightsLicenseRequestInput = Readonly<{
  requestId:string; workRef:string; contentVersion:number; licensorRef:string; applicantUserId:string;
  rightsBasis:'AUTHORSHIP'|'ASSIGNMENT'|'EXCLUSIVE_LICENSE'|'NON_EXCLUSIVE_LICENSE'|'PUBLIC_DOMAIN'|'OTHER_DOCUMENTED_BASIS';
  territoryCodes:string[]; effectiveAt:string; expiresAt:string|null; evidenceRefs:string[];
  idempotencyKey:string; requestHash:string; applicantLayer:string; transportRequestId:string; correlationId:string; now:string;
}>
export type RightsLicenseReviewInput = Readonly<{
  requestId:string; decisionId:string; reviewerUserId:string; reviewerLayer:string; outcome:'APPROVED'|'REJECTED'|'NEEDS_INFORMATION'|'DISPUTED'|'REVOKED'|'EXPIRED';
  reasonCode:string; evidenceRefs:string[]; expectedVersion:number; ifMatch:string; transportRequestId:string; correlationId:string; effectiveAt:string; expiresAt:string|null; now:string;
}>
export class RightsLicenseLifecycleError extends Error {
  constructor(readonly code:'VALIDATION_FAILED'|'PERMISSION_DENIED'|'NOT_FOUND'|'CONFLICT'|'PRECONDITION_FAILED'|'INVALID_STATE'|'IDEMPOTENCY_KEY_REUSE_CONFLICT'|'SERVICE_UNAVAILABLE',readonly status:number){super(code)}
}
const text=(v:unknown,max=256):v is string=>typeof v==='string'&&v.trim().length>0&&v.length<=max&&!/[\u0000-\u001f\u007f]/.test(v)
const territories=(v:unknown):v is string[]=>Array.isArray(v)&&v.length>0&&v.length<=250&&v.every(x=>typeof x==='string'&&(x==='WORLDWIDE'||/^[A-Z]{2}(?:-[A-Z0-9]{1,8})?$/.test(x)))&&new Set(v).size===v.length
const refs=(v:unknown,required:boolean)=>Array.isArray(v)&&v.length<=(50)&&(!required||v.length>0)&&v.every(x=>text(x,512))
const stamp=(v:string)=>Number.isFinite(Date.parse(v))
const mapError=(e:unknown):never=>{if(e instanceof RightsLicenseLifecycleError)throw e;throw new RightsLicenseLifecycleError('SERVICE_UNAVAILABLE',503)}
const AUDIT_SQL='INSERT INTO audit_events (event_id,request_id,trace_id,actor_json,action,target_type,target_id,before_json,after_json,reason,ip,user_agent,occurred_at) VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,$8::jsonb,$9::jsonb,$10,NULL,NULL,$11)'
export function createPostgresRightsLicenseLifecycleStore(pool:W06ModerationPostgresPool){
 if(!assertW09AuditEventStatement(AUDIT_SQL))throw new Error('W09_AUDIT_EVENT_APPEND_ONLY_STATEMENT_REQUIRED')
 return {
  async submit(input:RightsLicenseRequestInput){
   if(!/^rlrq_[A-Za-z0-9_-]{12,100}$/.test(input.requestId)||!text(input.workRef)||!Number.isSafeInteger(input.contentVersion)||input.contentVersion<1||!text(input.licensorRef)||!text(input.applicantUserId)||!['AUTHORSHIP','ASSIGNMENT','EXCLUSIVE_LICENSE','NON_EXCLUSIVE_LICENSE','PUBLIC_DOMAIN','OTHER_DOCUMENTED_BASIS'].includes(input.rightsBasis)||!territories(input.territoryCodes)||!stamp(input.effectiveAt)||(input.expiresAt!==null&&(!stamp(input.expiresAt)||Date.parse(input.expiresAt)<=Date.parse(input.effectiveAt)))||!refs(input.evidenceRefs,true)||!text(input.idempotencyKey,128)||! /^[a-f0-9]{64}$/.test(input.requestHash)||!/^L[0-8]$/.test(input.applicantLayer)||!text(input.transportRequestId)||!text(input.correlationId)||!stamp(input.now))throw new RightsLicenseLifecycleError('VALIDATION_FAILED',400)
   const db=await pool.connect();let open=false
   try{
    await db.query('BEGIN');open=true
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[input.applicantUserId+':'+input.idempotencyKey])
    const prior=await db.query<Record<string,unknown>>('SELECT request_hash,request_id FROM rights_commercial_license_request_idempotency WHERE applicant_user_id=$1 AND idempotency_key=$2 FOR UPDATE',[input.applicantUserId,input.idempotencyKey])
    if(prior.rows[0]){
     if(prior.rows[0].request_hash!==input.requestHash)throw new RightsLicenseLifecycleError('IDEMPOTENCY_KEY_REUSE_CONFLICT',422)
     const found=await db.query<Record<string,unknown>>('SELECT request_id,status,version FROM rights_commercial_license_requests WHERE request_id=$1',[prior.rows[0].request_id])
     if(!found.rows[0])throw new RightsLicenseLifecycleError('SERVICE_UNAVAILABLE',503)
     await db.query('COMMIT');open=false
     return {requestId:String(found.rows[0].request_id),status:String(found.rows[0].status),version:Number(found.rows[0].version),replayed:true}
    }
    await db.query(`INSERT INTO rights_commercial_license_requests(request_id,work_ref,content_version,licensor_ref,applicant_user_id,rights_basis,use_case,territory_codes_json,effective_at,expires_at,evidence_refs_json,status,version,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,'SINGLE_ARTICLE_SALE',$7::jsonb,$8,$9,$10::jsonb,'PENDING',1,$11,$11)`,[input.requestId,input.workRef,input.contentVersion,input.licensorRef,input.applicantUserId,input.rightsBasis,JSON.stringify(input.territoryCodes),input.effectiveAt,input.expiresAt,JSON.stringify(input.evidenceRefs),input.now])
    await db.query('INSERT INTO rights_commercial_license_request_idempotency(applicant_user_id,idempotency_key,request_hash,request_id,created_at) VALUES($1,$2,$3,$4,$5)',[input.applicantUserId,input.idempotencyKey,input.requestHash,input.requestId,input.now])
    await db.query(AUDIT_SQL,[
     'evt_rights_license_submitted_'+input.requestId,input.transportRequestId,input.correlationId,
     JSON.stringify({actorId:input.applicantUserId,actorType:'user',layer:input.applicantLayer}),
     'article_rights.submitted','RightsCommercialLicenseRequest',input.requestId,
     JSON.stringify({status:'NONE'}),
     JSON.stringify({status:'PENDING',workRef:input.workRef,contentVersion:input.contentVersion,licensorRef:input.licensorRef,rightsBasis:input.rightsBasis,useCase:'SINGLE_ARTICLE_SALE',territoryCodes:input.territoryCodes,evidenceReferenceCount:input.evidenceRefs.length,version:1}),
     'RIGHTS_COMMERCIAL_LICENSE_SUBMITTED',input.now,
    ])
    await db.query('COMMIT');open=false
    return {requestId:input.requestId,status:'PENDING',version:1,replayed:false}
   }catch(e){if(open)await db.query('ROLLBACK').catch(()=>undefined);mapError(e)}finally{db.release()}
  },
  async listPending(limit=25){
   if(!Number.isSafeInteger(limit)||limit<1||limit>100)throw new RightsLicenseLifecycleError('VALIDATION_FAILED',400)
   try{
    const result=await pool.query<Record<string,unknown>>(`SELECT request_id,work_ref,content_version,licensor_ref,applicant_user_id,rights_basis,use_case,territory_codes_json,effective_at,expires_at,evidence_refs_json,status,version,created_at,updated_at
      FROM rights_commercial_license_requests WHERE status IN ('PENDING','NEEDS_INFORMATION')
      ORDER BY created_at ASC,request_id ASC LIMIT $1`,[limit])
    return result.rows.map(row=>({requestId:String(row.request_id),workRef:String(row.work_ref),contentVersion:Number(row.content_version),licensorRef:String(row.licensor_ref),applicantUserId:String(row.applicant_user_id),rightsBasis:String(row.rights_basis),useCase:String(row.use_case),territoryCodes:row.territory_codes_json,effectiveAt:new Date(String(row.effective_at)).toISOString(),expiresAt:row.expires_at===null?null:new Date(String(row.expires_at)).toISOString(),evidenceRefs:row.evidence_refs_json,status:String(row.status),version:Number(row.version),createdAt:new Date(String(row.created_at)).toISOString(),updatedAt:new Date(String(row.updated_at)).toISOString()}))
   }catch(e){mapError(e)}
  },
  async verify(input:{workRef:string;contentVersion:number;licensorRef:string;territoryCode:string;at:string}){
   if(!text(input.workRef)||!Number.isSafeInteger(input.contentVersion)||input.contentVersion<1||!text(input.licensorRef)||!(/^[A-Z]{2}(?:-[A-Z0-9]{1,8})?$/.test(input.territoryCode)||input.territoryCode==='WORLDWIDE')||!stamp(input.at))throw new RightsLicenseLifecycleError('VALIDATION_FAILED',400)
   try{
    const result=await pool.query<Record<string,unknown>>(`SELECT d.decision_id,d.request_id,d.request_version,d.work_ref,d.content_version,d.licensor_ref,d.use_case,d.territory_codes_json,d.outcome,d.reviewer_user_id,d.effective_at,d.expires_at,r.status AS request_status,r.version AS current_request_version
      FROM rights_commercial_license_review_decisions d
      JOIN rights_commercial_license_requests r ON r.request_id=d.request_id
      WHERE d.work_ref=$1 AND d.content_version=$2 AND d.licensor_ref=$3
        AND d.use_case='SINGLE_ARTICLE_SALE' AND d.outcome='APPROVED'
        AND (d.territory_codes_json @> to_jsonb(ARRAY[$4]::text[]) OR d.territory_codes_json @> to_jsonb(ARRAY[split_part($4, '-', 1)]::text[]) OR d.territory_codes_json @> '["WORLDWIDE"]'::jsonb)
        AND r.status='APPROVED'
        AND d.request_version = r.version - 1
        AND d.effective_at <= $5::timestamptz
        AND (d.expires_at IS NULL OR d.expires_at > $5::timestamptz)
      ORDER BY d.created_at DESC,d.decision_id DESC LIMIT 1`,
      [input.workRef,input.contentVersion,input.licensorRef,input.territoryCode,input.at])
    const row=result.rows[0]
    if(!row)return {verified:false,reason:'NO_CURRENT_APPROVED_DECISION'}
    return {verified:true,decisionId:String(row.decision_id),requestId:String(row.request_id),requestVersion:Number(row.request_version),workRef:String(row.work_ref),contentVersion:Number(row.content_version),licensorRef:String(row.licensor_ref),useCase:String(row.use_case),territoryCode:input.territoryCode,effectiveAt:new Date(String(row.effective_at)).toISOString(),expiresAt:row.expires_at===null?null:new Date(String(row.expires_at)).toISOString()}
   }catch(e){mapError(e)}
  },
  async decide(input:RightsLicenseReviewInput){
   if(!/^rlrq_[A-Za-z0-9_-]{12,100}$/.test(input.requestId)||!/^rld_[A-Za-z0-9_-]{12,100}$/.test(input.decisionId)||!text(input.reviewerUserId)||input.reviewerLayer!=='L7'&&!['L8'].includes(input.reviewerLayer)||!['APPROVED','REJECTED','NEEDS_INFORMATION','DISPUTED','REVOKED','EXPIRED'].includes(input.outcome)||!text(input.reasonCode,128)||!refs(input.evidenceRefs,input.outcome==='APPROVED')||!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<1||!/^v?[1-9][0-9]*$/.test(input.ifMatch.replace(/^W\//,'').replaceAll('"',''))||!text(input.transportRequestId)||!text(input.correlationId)||!stamp(input.effectiveAt)||input.expiresAt!==null&&(!stamp(input.expiresAt)||Date.parse(input.expiresAt)<=Date.parse(input.effectiveAt))||!stamp(input.now))throw new RightsLicenseLifecycleError('VALIDATION_FAILED',400)
   const db=await pool.connect();let open=false
   try{
    await db.query('BEGIN');open=true
    const q=await db.query<Record<string,unknown>>('SELECT * FROM rights_commercial_license_requests WHERE request_id=$1 FOR UPDATE',[input.requestId])
    const row=q.rows[0];if(!row)throw new RightsLicenseLifecycleError('NOT_FOUND',404)
    if(row.applicant_user_id===input.reviewerUserId)throw new RightsLicenseLifecycleError('PERMISSION_DENIED',403)
    const replay=await db.query<Record<string,unknown>>('SELECT request_id,request_version,outcome,reviewer_user_id,reason_code,evidence_refs_json,effective_at,expires_at FROM rights_commercial_license_review_decisions WHERE decision_id=$1',[input.decisionId])
    if(replay.rows[0]){
     const prior=replay.rows[0]
     const same=prior.request_id===input.requestId&&prior.reviewer_user_id===input.reviewerUserId&&prior.outcome===input.outcome&&prior.reason_code===input.reasonCode&&JSON.stringify(prior.evidence_refs_json)===JSON.stringify(input.evidenceRefs)&&new Date(String(prior.effective_at)).toISOString()===new Date(input.effectiveAt).toISOString()&&(prior.expires_at===null?input.expiresAt===null:new Date(String(prior.expires_at)).toISOString()=== (input.expiresAt===null?null:new Date(input.expiresAt).toISOString()))
     if(!same)throw new RightsLicenseLifecycleError('IDEMPOTENCY_KEY_REUSE_CONFLICT',422)
     await db.query('COMMIT');open=false
     return {requestId:input.requestId,decisionId:input.decisionId,outcome:input.outcome,version:Number(prior.request_version)+1,replayed:true}
    }
    const version=Number(row.version),match=/^(?:W\/)?"?v?(\d+)"?$/.exec(input.ifMatch.trim())
    if(!match||Number(match[1])!==version||input.expectedVersion!==version)throw new RightsLicenseLifecycleError('PRECONDITION_FAILED',412)
    const allowed=input.outcome==='REVOKED'||input.outcome==='DISPUTED'||input.outcome==='EXPIRED'?row.status==='APPROVED':['PENDING','NEEDS_INFORMATION'].includes(String(row.status))
    if(!allowed)throw new RightsLicenseLifecycleError('INVALID_STATE',409)
    const next=version+1
    await db.query(`INSERT INTO rights_commercial_license_review_decisions(decision_id,request_id,request_version,work_ref,content_version,licensor_ref,use_case,territory_codes_json,outcome,reviewer_user_id,reason_code,evidence_refs_json,effective_at,expires_at,created_at) VALUES($1,$2,$3,$4,$5,$6,'SINGLE_ARTICLE_SALE',$7::jsonb,$8,$9,$10,$11::jsonb,$12,$13,$14)`,[input.decisionId,input.requestId,version,row.work_ref,row.content_version,row.licensor_ref,row.territory_codes_json,input.outcome,input.reviewerUserId,input.reasonCode,JSON.stringify(input.evidenceRefs),input.effectiveAt,input.expiresAt,input.now])
    const updated=await db.query('UPDATE rights_commercial_license_requests SET status=$1,version=$2,updated_at=$3 WHERE request_id=$4 AND version=$5',[input.outcome,next,input.now,input.requestId,version])
    if(updated.rowCount!==1)throw new RightsLicenseLifecycleError('PRECONDITION_FAILED',412)
    await db.query(AUDIT_SQL,[
     'evt_rights_license_decision_'+input.decisionId,input.transportRequestId,input.correlationId,
     JSON.stringify({actorId:input.reviewerUserId,actorType:'admin',layer:input.reviewerLayer}),
     input.outcome==='APPROVED'?'article_rights.approved':input.outcome==='REJECTED'?'article_rights.rejected':input.outcome==='DISPUTED'?'article_rights.disputed':input.outcome==='REVOKED'?'article_rights.revoked':input.outcome==='EXPIRED'?'article_rights.expired':'article_rights.needs_information','RightsCommercialLicenseRequest',input.requestId,
     JSON.stringify({status:String(row.status),version}),
     JSON.stringify({status:input.outcome,version:next,decisionId:input.decisionId,workRef:String(row.work_ref),contentVersion:Number(row.content_version),licensorRef:String(row.licensor_ref)}),
     input.reasonCode,input.now,
    ])
    await db.query('COMMIT');open=false
    return {requestId:input.requestId,decisionId:input.decisionId,outcome:input.outcome,version:next,replayed:false}
   }catch(e){if(open)await db.query('ROLLBACK').catch(()=>undefined);mapError(e)}finally{db.release()}
  },
 }
}
