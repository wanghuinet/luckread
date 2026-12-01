import { assertW09AuditEventStatement } from '../../W09-platform/src/audit-event-postgres-adapter.js'
import type { W06ModerationPostgresPool } from './moderation-postgres-pool.js'
export type MerchantMarketReviewOutcome = 'APPROVED' | 'REJECTED' | 'NEEDS_INFORMATION' | 'REVOKED'
export type MerchantMarketReviewCommand = Readonly<{ reviewRequestId:string; reviewerUserId:string; reviewerLayer:string; reviewerScope:string; decisionId:string; outcome:MerchantMarketReviewOutcome; reasonCode:string; evidenceRefs:string[]; expectedVersion:number; ifMatch:string; idempotencyKey:string; requestHash:string; requestId:string; correlationId:string; effectiveAt:string; expiresAt:string|null; now:string; idempotencyExpiresAt:string }>
export type MerchantMarketReviewResult = Readonly<{ reviewRequestId:string; decisionId:string; outcome:MerchantMarketReviewOutcome; version:number; effectiveAt:string; replayed:boolean }>
export class MerchantMarketReviewStoreError extends Error { constructor(readonly code:string,readonly status:number){super(code)} }
type Req={review_request_id:string;merchant_id:string;creator_id:string;market_code:string;association_version:number|string;declaration_version:number|string;policy_version:string;applicant_user_id:string;status:string;version:number|string}
type Idem={request_hash:string;response_json:string;expires_at:string|Date}
type QR<R extends Record<string,unknown>>={rows:R[];rowCount:number|null}
const AUDIT_SQL='INSERT INTO audit_events (event_id,request_id,trace_id,actor_json,action,target_type,target_id,before_json,after_json,reason,ip,user_agent,occurred_at) VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,$8::jsonb,$9::jsonb,$10,NULL,NULL,$11)'
function count<R extends Record<string,unknown>>(r:QR<R>){return r.rowCount??r.rows.length}
function validEvidenceRefs(values:unknown,minimum=0):values is string[]{return Array.isArray(values)&&values.length>=minimum&&values.length<=50&&values.every(v=>typeof v==='string'&&v.trim().length>0&&v.length<=512&&!/[\u0000-\u001f\u007f]/.test(v))}
function decode(v:unknown):Omit<MerchantMarketReviewResult,'replayed'>{try{if(typeof v!=='string')throw 0;const x=JSON.parse(v);if(typeof x.reviewRequestId!=='string'||typeof x.decisionId!=='string'||!['APPROVED','REJECTED','NEEDS_INFORMATION','REVOKED'].includes(x.outcome)||!Number.isInteger(x.version)||typeof x.effectiveAt!=='string')throw 0;return x}catch{throw new MerchantMarketReviewStoreError('SERVICE_UNAVAILABLE',503)}}
export function createPostgresMerchantMarketReviewStore(pool:W06ModerationPostgresPool){
 if(!assertW09AuditEventStatement(AUDIT_SQL))throw new Error('W09_AUDIT_EVENT_APPEND_ONLY_STATEMENT_REQUIRED')
 return {
  async listPending(limit:number){
   if(!Number.isSafeInteger(limit)||limit<1||limit>50)throw new MerchantMarketReviewStoreError('VALIDATION_FAILED',400)
   try{
    const result=await pool.query<Record<string,unknown>>(
     "SELECT review_request_id,merchant_id,creator_id,market_code,association_version::text AS association_version,declaration_version::text AS declaration_version,policy_version,status,evidence_refs_json,created_at,updated_at,version::text AS version FROM merchant_market_review_requests WHERE status IN ('PENDING','NEEDS_INFORMATION') ORDER BY created_at ASC,review_request_id ASC LIMIT $1",
     [limit])
    return result.rows.map(row=>({
     reviewRequestId:String(row.review_request_id),merchantId:String(row.merchant_id),creatorId:String(row.creator_id),
     marketCode:String(row.market_code),associationVersion:Number(row.association_version),
     declarationVersion:Number(row.declaration_version),policyVersion:String(row.policy_version),
     status:String(row.status),evidenceRefs:Array.isArray(row.evidence_refs_json)?row.evidence_refs_json:
       typeof row.evidence_refs_json==='string'?JSON.parse(row.evidence_refs_json):[],
     createdAt:row.created_at instanceof Date?row.created_at.toISOString():String(row.created_at),
     updatedAt:row.updated_at instanceof Date?row.updated_at.toISOString():String(row.updated_at),
     version:Number(row.version)
    }))
   }catch(e){if(e instanceof MerchantMarketReviewStoreError)throw e;throw new MerchantMarketReviewStoreError('SERVICE_UNAVAILABLE',503)}
  },
  async submitRequest(input:{reviewRequestId:string;merchantId:string;creatorId:string;marketCode:string;associationVersion:number;declarationVersion:number;policyVersion:string;applicantUserId:string;evidenceRefs:string[];applicantLayer:string;requestId:string;correlationId:string;now:string}):Promise<{reviewRequestId:string;status:'PENDING';version:number;replayed:boolean}>{
    if(!/^mmrq_[A-Za-z0-9_-]{16,80}$/.test(input.reviewRequestId)||!/^mrc_[A-Za-z0-9]{26}$/.test(input.merchantId)||!input.creatorId||input.creatorId.length>128||!/^[A-Z]{2}(?:-[A-Z0-9]{1,8})?$/.test(input.marketCode)||!Number.isSafeInteger(input.associationVersion)||input.associationVersion<1||!Number.isSafeInteger(input.declarationVersion)||input.declarationVersion<1||!input.policyVersion||input.policyVersion.length>256||!input.applicantUserId||input.applicantUserId.length>256||!/^L[3-8]$/.test(input.applicantLayer)||!input.requestId||!input.correlationId||!Array.isArray(input.evidenceRefs)||input.evidenceRefs.length<1||input.evidenceRefs.length>50||input.evidenceRefs.some(v=>typeof v!=='string'||v.length<1||v.length>512||/[\\u0000-\\u001f\\u007f]/.test(v))||!Number.isFinite(Date.parse(input.now)))throw new MerchantMarketReviewStoreError('VALIDATION_FAILED',400)
    const db=await pool.connect();let open=false
    try{
      await db.query('BEGIN');open=true
      const inserted=await db.query(`INSERT INTO merchant_market_review_requests (review_request_id,merchant_id,creator_id,market_code,association_version,declaration_version,policy_version,applicant_user_id,status,evidence_refs_json,created_at,updated_at,version) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'PENDING',$9::jsonb,$10,$10,1) ON CONFLICT (merchant_id,creator_id,market_code,declaration_version) DO NOTHING RETURNING review_request_id`,[input.reviewRequestId,input.merchantId,input.creatorId,input.marketCode,input.associationVersion,input.declarationVersion,input.policyVersion,input.applicantUserId,JSON.stringify(input.evidenceRefs),input.now])
      const selected=await db.query<Record<string,unknown>>(`SELECT review_request_id,merchant_id,creator_id,market_code,association_version,declaration_version,policy_version,applicant_user_id,status,evidence_refs_json,version FROM merchant_market_review_requests WHERE merchant_id=$1 AND creator_id=$2 AND market_code=$3 AND declaration_version=$4 FOR UPDATE`,[input.merchantId,input.creatorId,input.marketCode,input.declarationVersion])
      const row=selected.rows[0],refs=Array.isArray(row?.evidence_refs_json)?row.evidence_refs_json:typeof row?.evidence_refs_json==='string'?JSON.parse(row.evidence_refs_json):null
      const same=!!row&&row.merchant_id===input.merchantId&&row.creator_id===input.creatorId&&row.market_code===input.marketCode&&Number(row.association_version)===input.associationVersion&&Number(row.declaration_version)===input.declarationVersion&&row.policy_version===input.policyVersion&&row.applicant_user_id===input.applicantUserId&&JSON.stringify(refs)===JSON.stringify(input.evidenceRefs)
      if(!row||!same||row.status!=='PENDING')throw new MerchantMarketReviewStoreError('CONFLICT',409)
      const created=(inserted.rowCount??0)===1
      if(created) await db.query(AUDIT_SQL,[
        'evt_market_qualification_'+input.reviewRequestId,input.requestId,input.correlationId,
        JSON.stringify({actorId:input.applicantUserId,actorType:'user',layer:input.applicantLayer}),
        'merchant.market.qualification_submitted','MerchantMarketReviewRequest',input.reviewRequestId,
        JSON.stringify({status:'NONE'}),
        JSON.stringify({status:'PENDING',merchantId:input.merchantId,marketCode:input.marketCode,declarationVersion:input.declarationVersion,evidenceReferenceCount:input.evidenceRefs.length}),
        'CREATOR_MARKET_QUALIFICATION_SUBMITTED',input.now,
      ])
      await db.query('COMMIT');open=false
      return {reviewRequestId:String(row.review_request_id),status:'PENDING',version:Number(row.version),replayed:!created}
    }catch(e){if(open)await db.query('ROLLBACK').catch(()=>undefined);if(e instanceof MerchantMarketReviewStoreError)throw e;throw new MerchantMarketReviewStoreError('SERVICE_UNAVAILABLE',503)}
    finally{db.release()}
  },
  async verifyApprovedDecision(input:{decisionId:string;creatorId:string;merchantId:string;marketCode:string;associationVersion:number;declarationVersion:number;policyVersion:string;now:string}):Promise<boolean>{
   if(!/^mmrd_[A-Za-z0-9_-]{1,120}$/.test(input.decisionId)||!input.creatorId||!input.merchantId||! /^[A-Z]{2}(?:-[A-Z0-9]{1,8})?$/.test(input.marketCode)||!Number.isSafeInteger(input.associationVersion)||!Number.isSafeInteger(input.declarationVersion)||!input.policyVersion) return false
   try{
    const result=await pool.query<Record<string,unknown>>(
     `SELECT d.decision_id FROM merchant_market_review_decisions d JOIN merchant_market_review_requests r ON r.review_request_id=d.review_request_id WHERE d.decision_id=$1 AND d.creator_id=$2 AND d.merchant_id=$3 AND d.market_code=$4 AND d.association_version=$5 AND d.declaration_version=$6 AND d.policy_version=$7 AND d.outcome='APPROVED' AND d.effective_at<=$8::timestamptz AND (d.expires_at IS NULL OR d.expires_at>$8::timestamptz) AND r.status='APPROVED' AND r.creator_id=d.creator_id AND r.merchant_id=d.merchant_id AND r.market_code=d.market_code AND r.association_version=d.association_version AND r.declaration_version=d.declaration_version AND r.policy_version=d.policy_version
       AND NOT EXISTS (
         SELECT 1 FROM merchant_market_review_decisions newer
         WHERE newer.review_request_id=d.review_request_id
           AND (newer.created_at>d.created_at
             OR (newer.created_at=d.created_at AND newer.decision_id>d.decision_id))
       )
       LIMIT 1`,
     [input.decisionId,input.creatorId,input.merchantId,input.marketCode,input.associationVersion,input.declarationVersion,input.policyVersion,input.now])
    return result.rows.length===1
   }catch{throw new MerchantMarketReviewStoreError('SERVICE_UNAVAILABLE',503)}
  },
  async decide(c:MerchantMarketReviewCommand):Promise<MerchantMarketReviewResult>{
  if(!validEvidenceRefs(c.evidenceRefs,c.outcome==='APPROVED'?1:0))throw new MerchantMarketReviewStoreError('VALIDATION_FAILED',400)
  const db=await pool.connect();let open=false
  try{
   await db.query('BEGIN');open=true
   const q=await db.query<Req>('SELECT review_request_id,merchant_id,creator_id,market_code,association_version,declaration_version,policy_version,applicant_user_id,status,version FROM merchant_market_review_requests WHERE review_request_id=$1 FOR UPDATE',[c.reviewRequestId])
   const r=q.rows[0];if(!r)throw new MerchantMarketReviewStoreError('NOT_FOUND',404)
   if(r.applicant_user_id===c.reviewerUserId)throw new MerchantMarketReviewStoreError('PERMISSION_DENIED',403)
   const ir=await db.query<Idem>('SELECT request_hash,response_json,expires_at FROM merchant_market_review_idempotency WHERE reviewer_user_id=$1 AND review_request_id=$2 AND idempotency_key=$3',[c.reviewerUserId,r.review_request_id,c.idempotencyKey])
   const old=ir.rows[0]
   if(old&&Date.parse(old.expires_at instanceof Date?old.expires_at.toISOString():old.expires_at)>Date.parse(c.now)){
    if(old.request_hash!==c.requestHash)throw new MerchantMarketReviewStoreError('IDEMPOTENCY_KEY_REUSE_CONFLICT',422)
    const result=decode(old.response_json);await db.query('COMMIT');open=false;return {...result,replayed:true}
   }
   if(old)await db.query('DELETE FROM merchant_market_review_idempotency WHERE reviewer_user_id=$1 AND review_request_id=$2 AND idempotency_key=$3 AND expires_at<=$4',[c.reviewerUserId,r.review_request_id,c.idempotencyKey,c.now])
    const version=Number(r.version),m=/^(?:W\/)?"?v?(\d+)"?$/.exec(c.ifMatch.trim())
   if(!m||Number(m[1])!==version||c.expectedVersion!==version)throw new MerchantMarketReviewStoreError('PRECONDITION_FAILED',412)
   if(c.outcome==='REVOKED' ? r.status!=='APPROVED' : !['PENDING','NEEDS_INFORMATION'].includes(r.status))throw new MerchantMarketReviewStoreError('INVALID_STATE',409)
   const exp=c.expiresAt===null?null:Date.parse(c.expiresAt),eff=Date.parse(c.effectiveAt)
   if(!Number.isSafeInteger(version)||version<1||!Number.isFinite(eff)||(exp!==null&&(!Number.isFinite(exp)||exp<=eff)))throw new MerchantMarketReviewStoreError('VALIDATION_FAILED',400)
   const response={reviewRequestId:r.review_request_id,decisionId:c.decisionId,outcome:c.outcome,version:version+1,effectiveAt:new Date(eff).toISOString()}
   await db.query('INSERT INTO merchant_market_review_decisions (decision_id,review_request_id,merchant_id,creator_id,market_code,association_version,declaration_version,policy_version,outcome,reviewer_user_id,reviewer_scope,reason_code,evidence_refs_json,effective_at,expires_at,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$15,$16)',[c.decisionId,r.review_request_id,r.merchant_id,r.creator_id,r.market_code,r.association_version,r.declaration_version,r.policy_version,c.outcome,c.reviewerUserId,c.reviewerScope,c.reasonCode,JSON.stringify(c.evidenceRefs),response.effectiveAt,c.expiresAt,c.now])
   const updated=await db.query('UPDATE merchant_market_review_requests SET status=$1,updated_at=$2,version=$3 WHERE review_request_id=$4 AND version=$5',[c.outcome,c.now,version+1,r.review_request_id,version])
   if(count(updated)!==1)throw new MerchantMarketReviewStoreError('PRECONDITION_FAILED',412)
   await db.query(AUDIT_SQL,['market_review_'+c.decisionId,c.requestId,c.correlationId,JSON.stringify({actorId:c.reviewerUserId,actorType:'user',layer:c.reviewerLayer}),'merchant.market.review_decided','MerchantMarketReview',r.review_request_id,JSON.stringify({status:r.status,version}),JSON.stringify({status:c.outcome,version:version+1,decisionId:c.decisionId,marketCode:r.market_code,merchantId:r.merchant_id}),c.reasonCode,response.effectiveAt])
   await db.query('INSERT INTO merchant_market_review_idempotency (id,reviewer_user_id,review_request_id,idempotency_key,request_hash,decision_id,response_status,response_json,created_at,expires_at) VALUES ($1,$2,$3,$4,$5,$6,200,$7,$8,$9)',['mmri_'+c.decisionId,c.reviewerUserId,r.review_request_id,c.idempotencyKey,c.requestHash,c.decisionId,JSON.stringify(response),c.now,c.idempotencyExpiresAt])
   await db.query('COMMIT');open=false;return {...response,replayed:false}
  }catch(e){if(open){try{await db.query('ROLLBACK')}catch{}}if(e instanceof MerchantMarketReviewStoreError)throw e;throw new MerchantMarketReviewStoreError('SERVICE_UNAVAILABLE',503)}
  finally{db.release()}
 }}
}
