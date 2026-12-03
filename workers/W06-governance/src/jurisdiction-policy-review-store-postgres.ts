import { assertW09AuditEventStatement } from '../../W09-platform/src/audit-event-postgres-adapter.js'
import type { W06ModerationPostgresPool } from './moderation-postgres-pool.js'
import { isCatalogMarketCode } from '../../../contracts/market/global-jurisdiction-code-runtime.js'

export type PolicyEvidenceKind = 'LEGAL_REVIEW' | 'TAX_REVIEW' | 'PROVIDER_CAPABILITY'
export type PolicyEvidenceRef = Readonly<{ kind: PolicyEvidenceKind; reference: string }>
export type PolicyReviewOutcome = 'APPROVED' | 'REJECTED' | 'NEEDS_INFORMATION' | 'REVOKED'
export type PolicyReviewTuple = Readonly<{
  policyId: string; policyVersion: number; marketCode: string
  productType: 'PAID_ARTICLE' | 'PAID_VIDEO' | 'MEMBERSHIP' | 'SUBSCRIPTION'
  transactionType: 'INITIAL' | 'RENEWAL' | 'UPGRADE' | 'DOWNGRADE' | 'REFUND' | 'DISPUTE'
  policyHash: string
}>
export class JurisdictionPolicyReviewError extends Error {
  constructor(readonly code: string, readonly status: number) { super(code) }
}
const AUDIT_SQL = 'INSERT INTO audit_events (event_id,request_id,trace_id,actor_json,action,target_type,target_id,before_json,after_json,reason,ip,user_agent,occurred_at) VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,$8::jsonb,$9::jsonb,$10,NULL,NULL,$11)'
const validText = (v: unknown, max: number): v is string =>
  typeof v === 'string' && v.trim().length > 0 && v.length <= max && !/[\u0000-\u001f\u007f]/.test(v)
const validTuple = (v: PolicyReviewTuple) =>
  /^jpv_[A-Za-z0-9_-]{12,100}$/.test(v.policyId) &&
  Number.isSafeInteger(v.policyVersion) && v.policyVersion > 0 &&
  isCatalogMarketCode(v.marketCode) &&
  ['PAID_ARTICLE','PAID_VIDEO','MEMBERSHIP','SUBSCRIPTION'].includes(v.productType) &&
  ['INITIAL','RENEWAL','UPGRADE','DOWNGRADE','REFUND','DISPUTE'].includes(v.transactionType) &&
  /^[a-f0-9]{64}$/.test(v.policyHash)
export function validPolicyEvidenceRefs(value: unknown, requireAll = false): value is PolicyEvidenceRef[] {
  if (!Array.isArray(value) || value.length > 30) return false
  const kinds = new Set<string>()
  for (const item of value) {
    if (!item || typeof item !== 'object' || !['LEGAL_REVIEW','TAX_REVIEW','PROVIDER_CAPABILITY'].includes(item.kind) ||
      !validText(item.reference, 512)) return false
    if (kinds.has(item.kind)) return false
    kinds.add(item.kind)
  }
  return !requireAll || ['LEGAL_REVIEW','TAX_REVIEW','PROVIDER_CAPABILITY'].every(k => kinds.has(k))
}
export function createPostgresJurisdictionPolicyReviewStore(pool: W06ModerationPostgresPool) {
  if (!assertW09AuditEventStatement(AUDIT_SQL)) throw new Error('W09_AUDIT_EVENT_APPEND_ONLY_STATEMENT_REQUIRED')
  return {
    async submit(input: PolicyReviewTuple & {
      reviewRequestId: string; applicantUserId: string; evidenceRefs: PolicyEvidenceRef[]
      requestId: string; correlationId: string; now: string
    }) {
      if (!validTuple(input) || !/^jpr_[A-Za-z0-9_-]{12,100}$/.test(input.reviewRequestId) ||
        !validText(input.applicantUserId, 256) || !validPolicyEvidenceRefs(input.evidenceRefs) ||
        input.evidenceRefs.length < 1 || !/^req_[A-Za-z0-9_-]{1,123}$/.test(input.requestId) ||
        !validText(input.correlationId, 128) || !Number.isFinite(Date.parse(input.now))) {
        throw new JurisdictionPolicyReviewError('VALIDATION_FAILED', 400)
      }
      const db = await pool.connect(); let open = false
      try {
        await db.query('BEGIN'); open = true
        const inserted = await db.query(
          `INSERT INTO jurisdiction_policy_review_requests
           (review_request_id,policy_id,policy_version,market_code,product_type,transaction_type,policy_hash,applicant_user_id,status,evidence_refs_json,created_at,updated_at,version)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'PENDING',$9::jsonb,$10,$10,1)
           ON CONFLICT (policy_id,policy_version) DO NOTHING RETURNING review_request_id`,
          [input.reviewRequestId,input.policyId,input.policyVersion,input.marketCode,input.productType,input.transactionType,input.policyHash,input.applicantUserId,JSON.stringify(input.evidenceRefs),input.now],
        )
        const selected = await db.query<Record<string, unknown>>(
          'SELECT review_request_id,policy_hash,applicant_user_id,status,version,evidence_refs_json FROM jurisdiction_policy_review_requests WHERE policy_id=$1 AND policy_version=$2 FOR UPDATE',
          [input.policyId,input.policyVersion],
        )
        const row = selected.rows[0]
        const refs = Array.isArray(row?.evidence_refs_json) ? row.evidence_refs_json :
          typeof row?.evidence_refs_json === 'string' ? JSON.parse(row.evidence_refs_json) : null
        if (!row || row.policy_hash !== input.policyHash || row.applicant_user_id !== input.applicantUserId ||
          JSON.stringify(refs) !== JSON.stringify(input.evidenceRefs) || row.status !== 'PENDING') {
          throw new JurisdictionPolicyReviewError('CONFLICT', 409)
        }
        if (inserted.rowCount === 1) {
          await db.query(AUDIT_SQL, [
            'evt_policy_review_submit_' + input.reviewRequestId,input.requestId,input.correlationId,
            JSON.stringify({actorId:input.applicantUserId,actorType:'user'}),
            'jurisdiction.policy.review_submitted','JurisdictionPolicyReviewRequest',input.reviewRequestId,
            JSON.stringify({status:'NONE'}),
            JSON.stringify({status:'PENDING',policyId:input.policyId,policyVersion:input.policyVersion,marketCode:input.marketCode,evidenceKinds:input.evidenceRefs.map(x=>x.kind)}),
            'JURISDICTION_POLICY_REVIEW_SUBMITTED',input.now,
          ])
        }
        await db.query('COMMIT'); open = false
        return { reviewRequestId: String(row.review_request_id), status: 'PENDING' as const, version: Number(row.version), replayed: inserted.rowCount !== 1 }
      } catch (error) {
        if (open) await db.query('ROLLBACK').catch(() => undefined)
        if (error instanceof JurisdictionPolicyReviewError) throw error
        throw new JurisdictionPolicyReviewError('SERVICE_UNAVAILABLE', 503)
      } finally { db.release() }
    },
    async listPending(limit: number) {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new JurisdictionPolicyReviewError('VALIDATION_FAILED', 400)
      try {
        const result = await pool.query<Record<string, unknown>>(
          `SELECT review_request_id,policy_id,policy_version::text AS policy_version,market_code,product_type,transaction_type,policy_hash,applicant_user_id,status,evidence_refs_json,created_at,updated_at,version::text AS version
           FROM jurisdiction_policy_review_requests WHERE status IN ('PENDING','NEEDS_INFORMATION')
           ORDER BY created_at ASC,review_request_id ASC LIMIT $1`, [limit],
        )
        return result.rows.map(r => ({
          reviewRequestId:String(r.review_request_id),policyId:String(r.policy_id),policyVersion:Number(r.policy_version),
          marketCode:String(r.market_code),productType:String(r.product_type),transactionType:String(r.transaction_type),
          policyHash:String(r.policy_hash),applicantUserId:String(r.applicant_user_id),status:String(r.status),
          evidenceRefs:Array.isArray(r.evidence_refs_json)?r.evidence_refs_json:
            typeof r.evidence_refs_json==='string'?JSON.parse(r.evidence_refs_json):[],
          createdAt:r.created_at instanceof Date?r.created_at.toISOString():String(r.created_at),
          updatedAt:r.updated_at instanceof Date?r.updated_at.toISOString():String(r.updated_at),version:Number(r.version),
        }))
      } catch { throw new JurisdictionPolicyReviewError('SERVICE_UNAVAILABLE', 503) }
    },
    async decide(input: {
      reviewRequestId:string; reviewerUserId:string; reviewerScope:string; decisionId:string
      outcome:PolicyReviewOutcome; reasonCode:string; evidenceRefs:PolicyEvidenceRef[]
      expectedVersion:number; ifMatch:string; idempotencyKey:string; requestHash:string
      requestId:string; correlationId:string; now:string; idempotencyExpiresAt:string
    }) {
      if (!/^jpr_[A-Za-z0-9_-]{12,100}$/.test(input.reviewRequestId) ||
        !validText(input.reviewerUserId,256) || input.reviewerScope!=='platform' ||
        !/^jprd_[A-Za-z0-9_-]{12,100}$/.test(input.decisionId) ||
        !['APPROVED','REJECTED','NEEDS_INFORMATION','REVOKED'].includes(input.outcome) ||
        !validText(input.reasonCode,128) || !validPolicyEvidenceRefs(input.evidenceRefs,input.outcome==='APPROVED') ||
        !Number.isSafeInteger(input.expectedVersion) || input.expectedVersion<1 ||
        !/^[A-Za-z0-9._:-]{1,128}$/.test(input.idempotencyKey) ||
        !/^[a-f0-9]{64}$/.test(input.requestHash) || !Number.isFinite(Date.parse(input.now)) ||
        !Number.isFinite(Date.parse(input.idempotencyExpiresAt))) throw new JurisdictionPolicyReviewError('VALIDATION_FAILED',400)
      const db=await pool.connect(); let open=false
      try {
        await db.query('BEGIN'); open=true
        const selected=await db.query<Record<string,unknown>>(
          'SELECT * FROM jurisdiction_policy_review_requests WHERE review_request_id=$1 FOR UPDATE',[input.reviewRequestId])
        const row=selected.rows[0]; if(!row) throw new JurisdictionPolicyReviewError('NOT_FOUND',404)
        if(row.applicant_user_id===input.reviewerUserId) throw new JurisdictionPolicyReviewError('PERMISSION_DENIED',403)
        const old=await db.query<Record<string,unknown>>(
          'SELECT request_hash,response_json,expires_at FROM jurisdiction_policy_review_idempotency WHERE reviewer_user_id=$1 AND review_request_id=$2 AND idempotency_key=$3',
          [input.reviewerUserId,input.reviewRequestId,input.idempotencyKey])
        const idem=old.rows[0]
        if(idem && Date.parse(String(idem.expires_at))>Date.parse(input.now)) {
          if(idem.request_hash!==input.requestHash) throw new JurisdictionPolicyReviewError('IDEMPOTENCY_KEY_REUSE_CONFLICT',422)
          const replay=JSON.parse(String(idem.response_json)); await db.query('COMMIT'); open=false
          return {...replay,replayed:true}
        }
        if(Number(row.version)!==input.expectedVersion || !new RegExp('^(?:W/)?"?v?'+input.expectedVersion+'"?$').test(input.ifMatch.trim()))
          throw new JurisdictionPolicyReviewError('PRECONDITION_FAILED',412)
        if (idem) await db.query(
          'DELETE FROM jurisdiction_policy_review_idempotency WHERE reviewer_user_id=$1 AND review_request_id=$2 AND idempotency_key=$3 AND expires_at<=$4',
          [input.reviewerUserId,input.reviewRequestId,input.idempotencyKey,input.now])
        const status=String(row.status)
        if(input.outcome==='REVOKED' ? status!=='APPROVED' : !['PENDING','NEEDS_INFORMATION'].includes(status))
          throw new JurisdictionPolicyReviewError('INVALID_STATE',409)
        const response={reviewRequestId:input.reviewRequestId,decisionId:input.decisionId,outcome:input.outcome,version:input.expectedVersion+1}
        await db.query(
          `INSERT INTO jurisdiction_policy_review_decisions
           (decision_id,review_request_id,policy_id,policy_version,market_code,product_type,transaction_type,policy_hash,outcome,reviewer_user_id,reviewer_scope,reason_code,evidence_refs_json,effective_at,created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$14)`,
          [input.decisionId,input.reviewRequestId,row.policy_id,row.policy_version,row.market_code,row.product_type,row.transaction_type,row.policy_hash,input.outcome,input.reviewerUserId,input.reviewerScope,input.reasonCode,JSON.stringify(input.evidenceRefs),input.now])
        await db.query('UPDATE jurisdiction_policy_review_requests SET status=$2,updated_at=$3,version=version+1 WHERE review_request_id=$1 AND version=$4',
          [input.reviewRequestId,input.outcome,input.now,input.expectedVersion])
        await db.query(
          'INSERT INTO jurisdiction_policy_review_idempotency (reviewer_user_id,review_request_id,idempotency_key,request_hash,response_json,created_at,expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7)',
          [input.reviewerUserId,input.reviewRequestId,input.idempotencyKey,input.requestHash,JSON.stringify(response),input.now,input.idempotencyExpiresAt])
        await db.query(AUDIT_SQL,[
          'evt_policy_review_decision_'+input.decisionId,input.requestId,input.correlationId,
          JSON.stringify({actorId:input.reviewerUserId,actorType:'user'}),
          'jurisdiction.policy.review_decided','JurisdictionPolicyReviewRequest',input.reviewRequestId,
          JSON.stringify({status:row.status,version:input.expectedVersion}),
          JSON.stringify({status:input.outcome,version:input.expectedVersion+1,decisionId:input.decisionId,evidenceKinds:input.evidenceRefs.map(x=>x.kind)}),
          'JURISDICTION_POLICY_REVIEW_DECIDED',input.now])
        await db.query('COMMIT'); open=false
        return {...response,replayed:false}
      } catch(error) {
        if(open) await db.query('ROLLBACK').catch(()=>undefined)
        if(error instanceof JurisdictionPolicyReviewError) throw error
        const code=(error as {code?:string}|null)?.code
        if(code==='23505') throw new JurisdictionPolicyReviewError('CONFLICT',409)
        throw new JurisdictionPolicyReviewError('SERVICE_UNAVAILABLE',503)
      } finally {db.release()}
    },
    async verifyApprovedDecision(input: PolicyReviewTuple & {decisionId:string; now:string}) {
      if(!validTuple(input)||!/^jprd_[A-Za-z0-9_-]{12,100}$/.test(input.decisionId)||!Number.isFinite(Date.parse(input.now))) return false
      try {
        const result=await pool.query<Record<string,unknown>>(
          `SELECT d.decision_id FROM jurisdiction_policy_review_decisions d
           JOIN jurisdiction_policy_review_requests r ON r.review_request_id=d.review_request_id
           WHERE d.decision_id=$1 AND d.policy_id=$2 AND d.policy_version=$3 AND d.market_code=$4
             AND d.product_type=$5 AND d.transaction_type=$6 AND d.policy_hash=$7 AND d.outcome='APPROVED'
             AND d.effective_at<=$8::timestamptz AND r.status='APPROVED'
             AND r.policy_id=d.policy_id AND r.policy_version=d.policy_version AND r.policy_hash=d.policy_hash
             AND NOT EXISTS (SELECT 1 FROM jurisdiction_policy_review_decisions newer
               WHERE newer.review_request_id=d.review_request_id
                 AND (newer.created_at>d.created_at OR (newer.created_at=d.created_at AND newer.decision_id>d.decision_id)))
           LIMIT 1`,
          [input.decisionId,input.policyId,input.policyVersion,input.marketCode,input.productType,input.transactionType,input.policyHash,input.now])
        return result.rows.length===1
      } catch {throw new JurisdictionPolicyReviewError('SERVICE_UNAVAILABLE',503)}
    },
  }
}
