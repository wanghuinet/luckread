import type { W06ModerationPostgresPool } from './moderation-postgres-pool.js'

export type D20IpScope = Readonly<{territories:readonly string[];channels:readonly string[];workTypes:readonly string[]}>
export type D20IpAuthoritySnapshot = Readonly<{
  ip: Readonly<{ipId:string;state:string;version:number;owners:readonly Readonly<{beneficiaryId:string;state:'ACTIVE';version:number;effectiveFrom:string;effectiveTo:string|null;evidenceRef:string}>[]}>
  license: Readonly<{licenseId:string;state:string;version:string;licensorId:string;licenseeId:string;agreementVersion:string;territory:string;channel:string;workType:string;effectiveFrom:string;effectiveTo:string|null;evidenceRef:string}> | null
  allocationRules: readonly Readonly<{ruleId:string;ruleVersion:number;agreementVersion:string;beneficiaryId:string;kind:'ROYALTY'|'REVENUE_SHARE'|'COMMISSION';basis:string;shareBps:number;effectiveFrom:string;effectiveTo:string|null;evidenceRef:string}>[]
  disputeOpen:boolean
}>
export type D20IpAuthorityStoreErrorCode='VALIDATION_FAILED'|'NOT_FOUND'|'CONFLICT'|'SERVICE_UNAVAILABLE'
export class D20IpAuthorityStoreError extends Error {
  constructor(readonly code:D20IpAuthorityStoreErrorCode,readonly status:number){super(code)}
}
const text=(v:unknown,max=256):v is string=>typeof v==='string'&&v.trim()===v&&v.length>0&&v.length<=max&&!/[\u0000-\u001f\u007f]/.test(v)
const id=(v:unknown):v is string=>text(v,128)&&/^[A-Za-z0-9:_-]+$/.test(v)
const stamp=(v:unknown):v is string=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&/^\d{4}-\d{2}-\d{2}T/.test(v)
const territory=(v:string)=>v==='WORLDWIDE'||/^[A-Z]{2}(?:-[A-Z0-9]{1,8})?$/.test(v)
const refs=(v:unknown):v is string[]=>Array.isArray(v)&&v.length>0&&v.length<=50&&v.every(x=>text(x,512))
const mapError=(e:unknown):never=>{if(e instanceof D20IpAuthorityStoreError)throw e;throw new D20IpAuthorityStoreError('SERVICE_UNAVAILABLE',503)}
const eventId=()=> 'ipevt_'+crypto.randomUUID().replaceAll('-','')
async function transaction<T>(pool:W06ModerationPostgresPool,fn:(db:Awaited<ReturnType<W06ModerationPostgresPool['connect']>>)=>Promise<T>):Promise<T>{
 const db=await pool.connect();let open=false
 try{await db.query('BEGIN');open=true;const result=await fn(db);await db.query('COMMIT');open=false;return result}
 catch(error){if(open)await db.query('ROLLBACK').catch(()=>undefined);throw error}
 finally{db.release()}
}
const eventSql=`INSERT INTO ip_rights_events(event_id,ip_id,entity_type,entity_ref,event_type,actor_ref,from_state,to_state,version,reason_code,evidence_ref,occurred_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`
export function createD20IpRightsAuthorityStore(pool:W06ModerationPostgresPool){
 return {
  async createIpRecord(input:{ipId:string;ipType:string;evidenceRefs:string[];actorRef:string;now:string}){
   if(!id(input.ipId)||!['PERSONAL_BRAND','CHARACTER','STORY','NOVEL','COMIC','GAME','VIDEO','SHOW','MUSIC','FRANCHISE'].includes(input.ipType)||!refs(input.evidenceRefs)||!id(input.actorRef)||!stamp(input.now))throw new D20IpAuthorityStoreError('VALIDATION_FAILED',400)
   const db=await pool.connect();let open=false
   try{await db.query('BEGIN');open=true
    const result=await db.query<Record<string,unknown>>("INSERT INTO ip_rights_records(ip_id,ip_type,state,evidence_refs_json,version,created_by,created_at,updated_at) VALUES($1,$2,'DRAFT',$3::jsonb,1,$4,$5,$5) ON CONFLICT(ip_id) DO NOTHING RETURNING ip_id,state,version",[input.ipId,input.ipType,JSON.stringify(input.evidenceRefs),input.actorRef,input.now])
    if(!result.rows[0])throw new D20IpAuthorityStoreError('CONFLICT',409)
    await db.query(eventSql,[eventId(),input.ipId,'IP',input.ipId,'IP_CREATED',input.actorRef,null,'DRAFT',1,'IP_REGISTERED',input.evidenceRefs[0],input.now])
    await db.query('COMMIT');open=false;return {ipId:input.ipId,state:'DRAFT',version:1}
   }catch(e){if(open)await db.query('ROLLBACK').catch(()=>undefined);mapError(e)}finally{db.release()}
  },
  async activateIpRecord(input:{ipId:string;actorRef:string;expectedVersion:number;evidenceRef:string;now:string}){
   if(!id(input.ipId)||!id(input.actorRef)||!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<1||!text(input.evidenceRef)||!stamp(input.now))throw new D20IpAuthorityStoreError('VALIDATION_FAILED',400)
   const db=await pool.connect();let open=false
   try{await db.query('BEGIN');open=true
    const r=await db.query<Record<string,unknown>>("UPDATE ip_rights_records SET state='ACTIVE',version=version+1,updated_at=$1 WHERE ip_id=$2 AND state='DRAFT' AND version=$3 RETURNING version",[input.now,input.ipId,input.expectedVersion])
    if(!r.rows[0])throw new D20IpAuthorityStoreError('CONFLICT',409)
    await db.query(eventSql,[eventId(),input.ipId,'IP',input.ipId,'IP_ACTIVATED',input.actorRef,'DRAFT','ACTIVE',Number(r.rows[0].version),'IP_ACTIVATED',input.evidenceRef,input.now])
    await db.query('COMMIT');open=false;return {ipId:input.ipId,state:'ACTIVE',version:Number(r.rows[0].version)}
   }catch(e){if(open)await db.query('ROLLBACK').catch(()=>undefined);mapError(e)}finally{db.release()}
  },
  async recordOwnership(input:{ownershipId:string;ipId:string;beneficiaryRef:string;beneficiaryType:'CREATOR'|'ORGANIZATION'|'CONTRIBUTOR';ownershipBps:number;effectiveFrom:string;effectiveTo:string|null;evidenceRef:string;actorRef:string;idempotencyKey:string;now:string}){
   if(!id(input.ownershipId)||!id(input.ipId)||!id(input.beneficiaryRef)||!['CREATOR','ORGANIZATION','CONTRIBUTOR'].includes(input.beneficiaryType)||!Number.isInteger(input.ownershipBps)||input.ownershipBps<1||input.ownershipBps>10000||!stamp(input.effectiveFrom)||(input.effectiveTo!==null&&(!stamp(input.effectiveTo)||Date.parse(input.effectiveTo)<=Date.parse(input.effectiveFrom)))||!text(input.evidenceRef)||!id(input.actorRef)||!id(input.idempotencyKey)||!stamp(input.now))throw new D20IpAuthorityStoreError('VALIDATION_FAILED',400)
   try{return await transaction(pool,async db=>{
    const r=await db.query<Record<string,unknown>>("INSERT INTO ip_ownership_records(ownership_id,ip_id,beneficiary_ref,beneficiary_type,ownership_bps,state,effective_from,effective_to,evidence_ref,version,idempotency_key,created_by,created_at,updated_at) SELECT $1,$2,$3,$4,$5,'PENDING',$6,$7,$8,1,$9,$10,$11,$11 WHERE EXISTS(SELECT 1 FROM ip_rights_records WHERE ip_id=$2 AND state='ACTIVE') ON CONFLICT(idempotency_key) DO NOTHING RETURNING ownership_id,state,version",[input.ownershipId,input.ipId,input.beneficiaryRef,input.beneficiaryType,input.ownershipBps,input.effectiveFrom,input.effectiveTo,input.evidenceRef,input.idempotencyKey,input.actorRef,input.now])
    if(!r.rows[0])throw new D20IpAuthorityStoreError('CONFLICT',409)
    await db.query(eventSql,[eventId(),input.ipId,'OWNERSHIP',input.ownershipId,'OWNERSHIP_RECORDED',input.actorRef,null,'PENDING',1,'OWNERSHIP_RECORDED',input.evidenceRef,input.now])
    return {ownershipId:input.ownershipId,state:'PENDING',version:1}
   })}catch(e){mapError(e)}
  },
  async activateOwnership(input:{ownershipId:string;actorRef:string;expectedVersion:number;reason:string;now:string}){
   if(!id(input.ownershipId)||!id(input.actorRef)||!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<1||!text(input.reason,128)||!stamp(input.now))throw new D20IpAuthorityStoreError('VALIDATION_FAILED',400)
   const db=await pool.connect();let open=false
   try{await db.query('BEGIN');open=true
    const q=await db.query<Record<string,unknown>>('SELECT ip_id,beneficiary_ref,ownership_bps,effective_from,effective_to FROM ip_ownership_records WHERE ownership_id=$1 AND state=$2 AND version=$3 FOR UPDATE',[input.ownershipId,'PENDING',input.expectedVersion])
    const row=q.rows[0];if(!row)throw new D20IpAuthorityStoreError('CONFLICT',409)
    const ipLock=await db.query<Record<string,unknown>>('SELECT state FROM ip_rights_records WHERE ip_id=$1 FOR UPDATE',[row.ip_id])
    if(ipLock.rows[0]?.state!=='ACTIVE')throw new D20IpAuthorityStoreError('CONFLICT',409)
    const at=Date.parse(input.now);if(Date.parse(String(row.effective_from))>at||(row.effective_to!==null&&Date.parse(String(row.effective_to))<=at))throw new D20IpAuthorityStoreError('CONFLICT',409)
    const total=await db.query<{total:number}>("SELECT COALESCE(sum(ownership_bps),0)::int AS total FROM ip_ownership_records WHERE ip_id=$1 AND state='ACTIVE' AND effective_from<=$2 AND (effective_to IS NULL OR effective_to>$2)",[row.ip_id,input.now])
    if(Number(total.rows[0]?.total??0)+Number(row.ownership_bps)>10000)throw new D20IpAuthorityStoreError('CONFLICT',409)
    const changed=await db.query<Record<string,unknown>>("UPDATE ip_ownership_records SET state='ACTIVE',version=version+1,updated_at=$1 WHERE ownership_id=$2 AND state='PENDING' AND version=$3 RETURNING version,evidence_ref",[input.now,input.ownershipId,input.expectedVersion])
    if(!changed.rows[0])throw new D20IpAuthorityStoreError('CONFLICT',409)
    await db.query(eventSql,[eventId(),String(row.ip_id),'OWNERSHIP',input.ownershipId,'OWNERSHIP_ACTIVATED',input.actorRef,'PENDING','ACTIVE',Number(changed.rows[0].version),input.reason,String(changed.rows[0].evidence_ref),input.now])
    await db.query('COMMIT');open=false;return {ownershipId:input.ownershipId,state:'ACTIVE',version:Number(changed.rows[0].version)}
   }catch(e){if(open)await db.query('ROLLBACK').catch(()=>undefined);mapError(e)}finally{db.release()}
  },
  async recordLicense(input:{licenseId:string;ipId:string;licensorRef:string;licenseeRef:string;contractRef:string;agreementVersion:string;scope:D20IpScope;effectiveFrom:string;effectiveTo:string|null;evidenceRefs:string[];actorRef:string;idempotencyKey:string;now:string}){
   if(!id(input.licenseId)||!id(input.ipId)||!id(input.licensorRef)||!id(input.licenseeRef)||!id(input.contractRef)||!text(input.agreementVersion,64)||!input.scope||!Array.isArray(input.scope.territories)||!input.scope.territories.length||!input.scope.territories.every(territory)||!Array.isArray(input.scope.channels)||!input.scope.channels.length||!input.scope.channels.every(x=>text(x,64))||!Array.isArray(input.scope.workTypes)||!input.scope.workTypes.length||!input.scope.workTypes.every(x=>text(x,64))||!stamp(input.effectiveFrom)||(input.effectiveTo!==null&&(!stamp(input.effectiveTo)||Date.parse(input.effectiveTo)<=Date.parse(input.effectiveFrom)))||!refs(input.evidenceRefs)||!id(input.actorRef)||!id(input.idempotencyKey)||!stamp(input.now))throw new D20IpAuthorityStoreError('VALIDATION_FAILED',400)
   try{return await transaction(pool,async db=>{const r=await db.query<Record<string,unknown>>("INSERT INTO ip_commercial_licenses(license_id,ip_id,licensor_ref,licensee_ref,contract_ref,agreement_version,scope_json,state,effective_from,effective_to,evidence_refs_json,version,idempotency_key,created_by,created_at,updated_at) SELECT $1,$2,$3,$4,$5,$6,$7::jsonb,'PENDING',$8,$9,$10::jsonb,1,$11,$12,$13,$13 WHERE EXISTS(SELECT 1 FROM ip_rights_records WHERE ip_id=$2 AND state='ACTIVE') AND EXISTS(SELECT 1 FROM ip_ownership_records WHERE ip_id=$2 AND beneficiary_ref=$3 AND state='ACTIVE' AND effective_from<=$13 AND (effective_to IS NULL OR effective_to>$13)) ON CONFLICT(idempotency_key) DO NOTHING RETURNING license_id,state,version",[input.licenseId,input.ipId,input.licensorRef,input.licenseeRef,input.contractRef,input.agreementVersion,JSON.stringify(input.scope),input.effectiveFrom,input.effectiveTo,JSON.stringify(input.evidenceRefs),input.idempotencyKey,input.actorRef,input.now])
    if(!r.rows[0])throw new D20IpAuthorityStoreError('CONFLICT',409)
    await db.query(eventSql,[eventId(),input.ipId,'LICENSE',input.licenseId,'LICENSE_RECORDED',input.actorRef,null,'PENDING',1,'LICENSE_RECORDED',input.evidenceRefs[0],input.now])
    return {licenseId:input.licenseId,state:'PENDING',version:1}
   })}catch(e){mapError(e)}
  },
  async activateLicense(input:{licenseId:string;actorRef:string;expectedVersion:number;reason:string;now:string}){
   if(!id(input.licenseId)||!id(input.actorRef)||!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<1||!text(input.reason,128)||!stamp(input.now))throw new D20IpAuthorityStoreError('VALIDATION_FAILED',400)
   const db=await pool.connect();let open=false
   try{await db.query('BEGIN');open=true
    const changed=await db.query<Record<string,unknown>>("UPDATE ip_commercial_licenses SET state='ACTIVE',version=version+1,updated_at=$1 WHERE license_id=$2 AND state='PENDING' AND version=$3 AND effective_from<=$1 AND (effective_to IS NULL OR effective_to>$1) AND EXISTS(SELECT 1 FROM ip_rights_records i WHERE i.ip_id=ip_commercial_licenses.ip_id AND i.state='ACTIVE') AND EXISTS(SELECT 1 FROM ip_ownership_records o WHERE o.ip_id=ip_commercial_licenses.ip_id AND o.beneficiary_ref=ip_commercial_licenses.licensor_ref AND o.state='ACTIVE' AND o.effective_from<=$1 AND (o.effective_to IS NULL OR o.effective_to>$1)) RETURNING ip_id,version,evidence_refs_json",[input.now,input.licenseId,input.expectedVersion])
    const row=changed.rows[0];if(!row)throw new D20IpAuthorityStoreError('CONFLICT',409)
    const evidence=JSON.parse(String(row.evidence_refs_json))[0]
    await db.query(eventSql,[eventId(),String(row.ip_id),'LICENSE',input.licenseId,'LICENSE_ACTIVATED',input.actorRef,'PENDING','ACTIVE',Number(row.version),input.reason,String(evidence),input.now])
    await db.query('COMMIT');open=false;return {licenseId:input.licenseId,state:'ACTIVE',version:Number(row.version)}
   }catch(e){if(open)await db.query('ROLLBACK').catch(()=>undefined);mapError(e)}finally{db.release()}
  },
  async recordAllocationRule(input:{ruleId:string;ruleVersion:number;ipId:string;licenseId:string;agreementVersion:string;beneficiaryRef:string;beneficiaryType:string;kind:'ROYALTY'|'REVENUE_SHARE'|'COMMISSION';basis:string;shareBps:number;effectiveFrom:string;effectiveTo:string|null;evidenceRef:string;actorRef:string;idempotencyKey:string;now:string}){
   if(!id(input.ruleId)||!Number.isSafeInteger(input.ruleVersion)||input.ruleVersion<1||!id(input.ipId)||!id(input.licenseId)||!text(input.agreementVersion,64)||!id(input.beneficiaryRef)||!['CREATOR','IP_OWNER','FOUNDER','ORGANIZATION','CONTRIBUTOR','PLATFORM','AGENCY','MCN','DISTRIBUTOR','PARTNER'].includes(input.beneficiaryType)||!['ROYALTY','REVENUE_SHARE','COMMISSION'].includes(input.kind)||!text(input.basis,128)||!Number.isInteger(input.shareBps)||input.shareBps<0||input.shareBps>10000||!stamp(input.effectiveFrom)||(input.effectiveTo!==null&&(!stamp(input.effectiveTo)||Date.parse(input.effectiveTo)<=Date.parse(input.effectiveFrom)))||!text(input.evidenceRef)||!id(input.actorRef)||!id(input.idempotencyKey)||!stamp(input.now))throw new D20IpAuthorityStoreError('VALIDATION_FAILED',400)
   try{return await transaction(pool,async db=>{const r=await db.query<Record<string,unknown>>("INSERT INTO ip_revenue_allocation_rules(rule_id,rule_version,ip_id,license_id,agreement_version,beneficiary_ref,beneficiary_type,rule_kind,basis,share_bps,state,effective_from,effective_to,evidence_ref,idempotency_key,created_by,created_at,updated_at) SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'PENDING',$11,$12,$13,$14,$15,$16,$16 WHERE EXISTS(SELECT 1 FROM ip_commercial_licenses WHERE license_id=$4 AND ip_id=$3 AND agreement_version=$5 AND state='ACTIVE') ON CONFLICT(idempotency_key) DO NOTHING RETURNING rule_id,rule_version,state",[input.ruleId,input.ruleVersion,input.ipId,input.licenseId,input.agreementVersion,input.beneficiaryRef,input.beneficiaryType,input.kind,input.basis,input.shareBps,input.effectiveFrom,input.effectiveTo,input.evidenceRef,input.idempotencyKey,input.actorRef,input.now])
    if(!r.rows[0])throw new D20IpAuthorityStoreError('CONFLICT',409)
    await db.query(eventSql,[eventId(),input.ipId,'ALLOCATION_RULE',input.ruleId,'ALLOCATION_RULE_RECORDED',input.actorRef,null,'PENDING',input.ruleVersion,'ALLOCATION_RULE_RECORDED',input.evidenceRef,input.now])
    return {ruleId:input.ruleId,ruleVersion:input.ruleVersion,state:'PENDING'}
   })}catch(e){mapError(e)}
  },
  async activateAllocationRule(input:{ruleId:string;ruleVersion:number;actorRef:string;reason:string;now:string}){
   if(!id(input.ruleId)||!Number.isSafeInteger(input.ruleVersion)||input.ruleVersion<1||!id(input.actorRef)||!text(input.reason,128)||!stamp(input.now))throw new D20IpAuthorityStoreError('VALIDATION_FAILED',400)
   const db=await pool.connect();let open=false
   try{await db.query('BEGIN');open=true
    const current=await db.query<Record<string,unknown>>('SELECT license_id FROM ip_revenue_allocation_rules WHERE rule_id=$1 AND rule_version=$2 FOR UPDATE',[input.ruleId,input.ruleVersion])
    if(!current.rows[0])throw new D20IpAuthorityStoreError('CONFLICT',409)
    await db.query('SELECT license_id FROM ip_commercial_licenses WHERE license_id=$1 FOR UPDATE',[current.rows[0].license_id])
    const r=await db.query<Record<string,unknown>>("UPDATE ip_revenue_allocation_rules SET state='ACTIVE',updated_at=$1 WHERE rule_id=$2 AND rule_version=$3 AND state='PENDING' AND effective_from<=$1 AND (effective_to IS NULL OR effective_to>$1) AND (SELECT COALESCE(sum(share_bps),0) FROM ip_revenue_allocation_rules active_rules WHERE active_rules.license_id=ip_revenue_allocation_rules.license_id AND active_rules.state='ACTIVE')+share_bps<=10000 AND EXISTS(SELECT 1 FROM ip_rights_records i WHERE i.ip_id=ip_revenue_allocation_rules.ip_id AND i.state='ACTIVE') AND EXISTS(SELECT 1 FROM ip_commercial_licenses l WHERE l.license_id=ip_revenue_allocation_rules.license_id AND l.state='ACTIVE' AND l.agreement_version=ip_revenue_allocation_rules.agreement_version AND l.effective_from<=$1 AND (l.effective_to IS NULL OR l.effective_to>$1)) RETURNING ip_id,rule_version,evidence_ref",[input.now,input.ruleId,input.ruleVersion])
    const row=r.rows[0];if(!row)throw new D20IpAuthorityStoreError('CONFLICT',409)
    await db.query(eventSql,[eventId(),String(row.ip_id),'ALLOCATION_RULE',input.ruleId,'ALLOCATION_RULE_ACTIVATED',input.actorRef,'PENDING','ACTIVE',Number(row.rule_version),input.reason,String(row.evidence_ref),input.now])
    await db.query('COMMIT');open=false;return {ruleId:input.ruleId,ruleVersion:input.ruleVersion,state:'ACTIVE'}
   }catch(e){if(open)await db.query('ROLLBACK').catch(()=>undefined);mapError(e)}finally{db.release()}
  },
  async openDispute(input:{disputeId:string;ipId:string;subjectType:'IP'|'OWNERSHIP'|'LICENSE'|'ALLOCATION_RULE';subjectRef:string;reasonCode:string;evidenceRefs:string[];actorRef:string;idempotencyKey:string;now:string}){
   if(!id(input.disputeId)||!id(input.ipId)||!['IP','OWNERSHIP','LICENSE','ALLOCATION_RULE'].includes(input.subjectType)||!id(input.subjectRef)||!text(input.reasonCode,128)||!refs(input.evidenceRefs)||!id(input.actorRef)||!id(input.idempotencyKey)||!stamp(input.now))throw new D20IpAuthorityStoreError('VALIDATION_FAILED',400)
   const db=await pool.connect();let open=false
   try{await db.query('BEGIN');open=true
    let previous='ACTIVE'
    if(input.subjectType==='IP'){const current=await db.query<Record<string,unknown>>('SELECT state FROM ip_rights_records WHERE ip_id=$1 FOR UPDATE',[input.ipId]);previous=String(current.rows[0]?.state??'');if(!['ACTIVE','RESTRICTED'].includes(previous))throw new D20IpAuthorityStoreError('NOT_FOUND',404);const r=await db.query("UPDATE ip_rights_records SET state='DISPUTED',version=version+1,updated_at=$1 WHERE ip_id=$2 AND state=$3",[input.now,input.ipId,previous]);if(!r.rowCount)throw new D20IpAuthorityStoreError('CONFLICT',409)}
    if(input.subjectType==='OWNERSHIP'){const current=await db.query<Record<string,unknown>>('SELECT state FROM ip_ownership_records WHERE ownership_id=$1 AND ip_id=$2 FOR UPDATE',[input.subjectRef,input.ipId]);previous=String(current.rows[0]?.state??'');if(previous!=='ACTIVE')throw new D20IpAuthorityStoreError('NOT_FOUND',404);const r=await db.query("UPDATE ip_ownership_records SET state='DISPUTED',version=version+1,updated_at=$1 WHERE ownership_id=$2 AND ip_id=$3 AND state=$4",[input.now,input.subjectRef,input.ipId,previous]);if(!r.rowCount)throw new D20IpAuthorityStoreError('CONFLICT',409)}
    if(input.subjectType==='LICENSE'){const current=await db.query<Record<string,unknown>>('SELECT state FROM ip_commercial_licenses WHERE license_id=$1 AND ip_id=$2 FOR UPDATE',[input.subjectRef,input.ipId]);previous=String(current.rows[0]?.state??'');if(previous!=='ACTIVE')throw new D20IpAuthorityStoreError('NOT_FOUND',404);const r=await db.query("UPDATE ip_commercial_licenses SET state='DISPUTED',version=version+1,updated_at=$1 WHERE license_id=$2 AND ip_id=$3 AND state=$4",[input.now,input.subjectRef,input.ipId,previous]);if(!r.rowCount)throw new D20IpAuthorityStoreError('CONFLICT',409)}
    if(input.subjectType==='ALLOCATION_RULE'){const current=await db.query<Record<string,unknown>>('SELECT rule_version,state FROM ip_revenue_allocation_rules WHERE rule_id=$1 AND ip_id=$2 ORDER BY rule_version DESC LIMIT 1 FOR UPDATE',[input.subjectRef,input.ipId]);previous=String(current.rows[0]?.state??'');if(previous!=='ACTIVE')throw new D20IpAuthorityStoreError('NOT_FOUND',404);const r=await db.query("UPDATE ip_revenue_allocation_rules SET state='DISPUTED',updated_at=$1 WHERE rule_id=$2 AND ip_id=$3 AND rule_version=$4 AND state=$5",[input.now,input.subjectRef,input.ipId,current.rows[0].rule_version,previous]);if(!r.rowCount)throw new D20IpAuthorityStoreError('CONFLICT',409)}
    const inserted=await db.query<Record<string,unknown>>("INSERT INTO ip_rights_disputes(dispute_id,ip_id,subject_type,subject_ref,previous_state,status,reason_code,evidence_refs_json,opened_by,version,idempotency_key,created_at,updated_at) VALUES($1,$2,$3,$4,$5,'OPEN',$6,$7::jsonb,$8,1,$9,$10,$10) ON CONFLICT(idempotency_key) DO NOTHING RETURNING dispute_id",[input.disputeId,input.ipId,input.subjectType,input.subjectRef,previous,input.reasonCode,JSON.stringify(input.evidenceRefs),input.actorRef,input.idempotencyKey,input.now])
    if(!inserted.rows[0])throw new D20IpAuthorityStoreError('CONFLICT',409)
    await db.query(eventSql,[eventId(),input.ipId,'DISPUTE',input.disputeId,'DISPUTE_OPENED',input.actorRef,previous,'OPEN',1,input.reasonCode,input.evidenceRefs[0],input.now])
    await db.query('COMMIT');open=false;return {disputeId:input.disputeId,status:'OPEN',version:1}
   }catch(e){if(open)await db.query('ROLLBACK').catch(()=>undefined);mapError(e)}finally{db.release()}
  },
  async resolveDispute(input:{disputeId:string;actorRef:string;expectedVersion:number;outcome:'RESOLVED'|'REJECTED';reasonCode:string;evidenceRef:string;now:string}){
   if(!id(input.disputeId)||!id(input.actorRef)||!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<1||!['RESOLVED','REJECTED'].includes(input.outcome)||!text(input.reasonCode,128)||!text(input.evidenceRef)||!stamp(input.now))throw new D20IpAuthorityStoreError('VALIDATION_FAILED',400)
   const db=await pool.connect();let open=false
   try{await db.query('BEGIN');open=true
    const q=await db.query<Record<string,unknown>>('SELECT ip_id,subject_type,subject_ref,previous_state,status FROM ip_rights_disputes WHERE dispute_id=$1 AND version=$2 AND status IN ($3,$4,$5,$6) FOR UPDATE',[input.disputeId,input.expectedVersion,'OPEN','UNDER_REVIEW','EVIDENCE_REQUIRED','ESCALATED'])
    const d=q.rows[0];if(!d)throw new D20IpAuthorityStoreError('CONFLICT',409)
    if(d.subject_type==='IP')await db.query("UPDATE ip_rights_records SET state=$1,version=version+1,updated_at=$2 WHERE ip_id=$3 AND state='DISPUTED'",[d.previous_state,input.now,d.ip_id])
    if(d.subject_type==='OWNERSHIP')await db.query("UPDATE ip_ownership_records SET state=$1,version=version+1,updated_at=$2 WHERE ownership_id=$3 AND state='DISPUTED'",[d.previous_state,input.now,d.subject_ref])
    if(d.subject_type==='LICENSE')await db.query("UPDATE ip_commercial_licenses SET state=$1,version=version+1,updated_at=$2 WHERE license_id=$3 AND state='DISPUTED'",[d.previous_state,input.now,d.subject_ref])
    if(d.subject_type==='ALLOCATION_RULE')await db.query("UPDATE ip_revenue_allocation_rules SET state=$1,updated_at=$2 WHERE rule_id=$3 AND rule_version=(SELECT max(rule_version) FROM ip_revenue_allocation_rules WHERE rule_id=$3 AND state='DISPUTED') AND state='DISPUTED'",[d.previous_state,input.now,d.subject_ref])
    const changed=await db.query<Record<string,unknown>>("UPDATE ip_rights_disputes SET status=$1,resolved_by=$2,version=version+1,updated_at=$3 WHERE dispute_id=$4 AND version=$5 RETURNING ip_id,version",[input.outcome,input.actorRef,input.now,input.disputeId,input.expectedVersion])
    if(!changed.rows[0])throw new D20IpAuthorityStoreError('CONFLICT',409)
    await db.query(eventSql,[eventId(),String(changed.rows[0].ip_id),'DISPUTE',input.disputeId,'DISPUTE_RESOLVED',input.actorRef,'OPEN',input.outcome,Number(changed.rows[0].version),input.reasonCode,input.evidenceRef,input.now])
    await db.query('COMMIT');open=false;return {disputeId:input.disputeId,status:input.outcome,version:Number(changed.rows[0].version)}
   }catch(e){if(open)await db.query('ROLLBACK').catch(()=>undefined);mapError(e)}finally{db.release()}
  },
  async getAuthoritySnapshot(input:{ipId:string;territory:string;channel:string;workType:string;at:string}):Promise<D20IpAuthoritySnapshot|null>{
   if(!id(input.ipId)||!territory(input.territory)||!text(input.channel,64)||!text(input.workType,64)||!stamp(input.at))throw new D20IpAuthorityStoreError('VALIDATION_FAILED',400)
   try{
    const ipResult=await pool.query<Record<string,unknown>>('SELECT ip_id,state,version FROM ip_rights_records WHERE ip_id=$1',[input.ipId])
    const ip=ipResult.rows[0];if(!ip)return null
    const owners=await pool.query<Record<string,unknown>>("SELECT beneficiary_ref,version,effective_from,effective_to,evidence_ref FROM ip_ownership_records WHERE ip_id=$1 AND state='ACTIVE' AND effective_from<=$2 AND (effective_to IS NULL OR effective_to>$2) ORDER BY beneficiary_ref,ownership_id",[input.ipId,input.at])
    const licenses=await pool.query<Record<string,unknown>>("SELECT license_id,state,version,licensor_ref,licensee_ref,agreement_version,scope_json,effective_from,effective_to,evidence_refs_json FROM ip_commercial_licenses WHERE ip_id=$1 AND state IN ('ACTIVE','EXPIRED','REVOKED','TERMINATED','DISPUTED') AND effective_from<=$2 AND (effective_to IS NULL OR effective_to>$2) ORDER BY version DESC,license_id",[input.ipId,input.at])
    const selected=licenses.rows.map(row=>({row,scope:typeof row.scope_json==='string'?JSON.parse(row.scope_json):row.scope_json as D20IpScope})).find(x=>x.scope.territories.includes(input.territory)||x.scope.territories.includes('WORLDWIDE') ? x.scope.channels.includes(input.channel)&&x.scope.workTypes.includes(input.workType) : false)
    const license=selected?{
      licenseId:String(selected.row.license_id),state:String(selected.row.state),version:String(selected.row.version),licensorId:String(selected.row.licensor_ref),licenseeId:String(selected.row.licensee_ref),
      agreementVersion:String(selected.row.agreement_version),territory:input.territory,channel:input.channel,workType:input.workType,
      effectiveFrom:new Date(String(selected.row.effective_from)).toISOString(),
      effectiveTo:selected.row.effective_to===null?null:new Date(String(selected.row.effective_to)).toISOString(),
      evidenceRef:((typeof selected.row.evidence_refs_json==='string'?JSON.parse(selected.row.evidence_refs_json):selected.row.evidence_refs_json) as string[])[0]??''
    }:null
    const rules=license?await pool.query<Record<string,unknown>>("SELECT DISTINCT ON(rule_id) rule_id,rule_version,agreement_version,beneficiary_ref,rule_kind,basis,share_bps,effective_from,effective_to,evidence_ref FROM ip_revenue_allocation_rules WHERE ip_id=$1 AND license_id=$2 AND agreement_version=$3 AND state='ACTIVE' AND effective_from<=$4 AND (effective_to IS NULL OR effective_to>$4) ORDER BY rule_id,rule_version DESC",[input.ipId,license.licenseId,license.agreementVersion,input.at]):{rows:[]}
    const disputes=await pool.query<{open_count:number}>("SELECT count(*)::int AS open_count FROM ip_rights_disputes WHERE ip_id=$1 AND status IN ('OPEN','UNDER_REVIEW','EVIDENCE_REQUIRED','ESCALATED')",[input.ipId])
    return {
      ip:{ipId:String(ip.ip_id),state:String(ip.state),version:Number(ip.version),owners:owners.rows.map(o=>({beneficiaryId:String(o.beneficiary_ref),state:'ACTIVE' as const,version:Number(o.version),effectiveFrom:new Date(String(o.effective_from)).toISOString(),effectiveTo:o.effective_to===null?null:new Date(String(o.effective_to)).toISOString(),evidenceRef:String(o.evidence_ref)}))},
      license,
      allocationRules:rules.rows.map(r=>({ruleId:String(r.rule_id),ruleVersion:Number(r.rule_version),agreementVersion:String(r.agreement_version),beneficiaryId:String(r.beneficiary_ref),kind:String(r.rule_kind) as 'ROYALTY'|'REVENUE_SHARE'|'COMMISSION',basis:String(r.basis),shareBps:Number(r.share_bps),effectiveFrom:new Date(String(r.effective_from)).toISOString(),effectiveTo:r.effective_to===null?null:new Date(String(r.effective_to)).toISOString(),evidenceRef:String(r.evidence_ref)})),
      disputeOpen:Number(disputes.rows[0]?.open_count??0)>0
    }
   }catch(e){return mapError(e)}
  }
 }
}
