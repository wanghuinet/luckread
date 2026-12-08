import type { Pool, PoolClient } from 'pg'

export type GroupWorkspaceInvitationRow = Readonly<{
  invitation_id:string; membership_id:string; organization_id:string; invitee_subject_id:string
  role:'admin'|'member'; status:'PENDING'|'ACCEPTED'|'REVOKED'|'EXPIRED'; version:number
  expires_at:string; accepted_at:string|null; revoked_at:string|null; created_at:string; updated_at:string
}>
export type GroupWorkspaceInvitationInput = Readonly<{
  invitationId:string; membershipId:string; organizationId:string; inviteeSubjectId:string
  role:'admin'|'member'; invitedBySubjectId:string; tokenDigest:string; idempotencyKey:string
  expiresAt:string; now:string
}>
export interface W08GroupWorkspaceInvitationStore {
  create(input:GroupWorkspaceInvitationInput):Promise<{invitation:GroupWorkspaceInvitationRow;replayed:boolean}>
  accept(input:Readonly<{tokenDigest:string;actorSubjectId:string;now:string}>):Promise<boolean>
  revoke(input:Readonly<{organizationId:string;invitationId:string;actorSubjectId:string;expectedVersion:number;now:string}>):Promise<boolean>
  expire(input:Readonly<{now:string;limit?:number}>):Promise<number>
}
async function tx<T>(pool:Pool,work:(client:PoolClient)=>Promise<T>):Promise<T>{
 const c=await pool.connect();let open=false
 try{await c.query('BEGIN');open=true;const result=await work(c);await c.query('COMMIT');open=false;return result}
 catch(e){if(open)await c.query('ROLLBACK').catch(()=>undefined);throw e}finally{c.release()}
}
const cols='invitation_id,membership_id,organization_id,invitee_subject_id,role,status,version,'+
 'expires_at::text AS expires_at,accepted_at::text AS accepted_at,revoked_at::text AS revoked_at,'+
 'created_at::text AS created_at,updated_at::text AS updated_at'
function validInput(i:GroupWorkspaceInvitationInput):boolean{
 return !!i.invitationId&&i.invitationId.length<=128&&!!i.membershipId&&i.membershipId.length<=128&&
 !!i.organizationId&&i.organizationId.length<=256&&!!i.inviteeSubjectId&&i.inviteeSubjectId.length<=128&&
 !!i.invitedBySubjectId&&i.invitedBySubjectId.length<=128&&['admin','member'].includes(i.role)&&
 /^[a-f0-9]{64}$/.test(i.tokenDigest)&&!!i.idempotencyKey&&i.idempotencyKey.length<=256&&
 Number.isFinite(Date.parse(i.expiresAt))&&Number.isFinite(Date.parse(i.now))&&Date.parse(i.expiresAt)>Date.parse(i.now)
}
export function createW08GroupWorkspaceInvitationStore(pool:Pool):W08GroupWorkspaceInvitationStore{
 return{
  async create(input){
   if(!validInput(input))throw new Error('GROUP_WORKSPACE_INVITATION_INPUT_INVALID')
   return tx(pool,async c=>{
    const org=await c.query("SELECT organization_id FROM organizations WHERE organization_id=$1 AND type='GROUP_WORKSPACE' AND status='ACTIVE' FOR UPDATE",[input.organizationId])
    if(org.rowCount!==1)throw new Error('GROUP_WORKSPACE_NOT_FOUND')
    const inviter=await c.query<{role:string}>(
     "SELECT role FROM organization_memberships WHERE organization_id=$1 AND subject_id=$2 AND status='ACTIVE' FOR UPDATE",
     [input.organizationId,input.invitedBySubjectId])
    const inviterRole=inviter.rows[0]?.role
    if(!inviterRole||!['owner','admin'].includes(inviterRole)||(input.role==='admin'&&inviterRole!=='owner')) {
     throw new Error('GROUP_WORKSPACE_INVITER_PERMISSION_DENIED')
    }
    await c.query(\"UPDATE group_workspace_invitations SET status='EXPIRED',version=version+1,updated_at=$1 WHERE organization_id=$2 AND invitee_subject_id=$3 AND status='PENDING' AND expires_at<=$1\",[input.now,input.organizationId,input.inviteeSubjectId])
    const prior=await c.query<GroupWorkspaceInvitationRow>('SELECT '+cols+' FROM group_workspace_invitations WHERE organization_id=$1 AND invited_by_subject_id=$2 AND idempotency_key=$3 FOR UPDATE',[input.organizationId,input.invitedBySubjectId,input.idempotencyKey])
    if(prior.rows[0]){
     const old=prior.rows[0]
     if(old.invitee_subject_id!==input.inviteeSubjectId||old.role!==input.role)throw new Error('GROUP_WORKSPACE_INVITATION_IDEMPOTENCY_CONFLICT')
     return{invitation:old,replayed:true}
    }
    const member=await c.query("SELECT membership_id FROM organization_memberships WHERE organization_id=$1 AND subject_id=$2 AND status IN ('INVITED','JOINED','ACTIVE','SUSPENDED') LIMIT 1",[input.organizationId,input.inviteeSubjectId])
    if(member.rows.length)throw new Error('GROUP_WORKSPACE_INVITEE_ALREADY_MEMBER')
    const inserted=await c.query<GroupWorkspaceInvitationRow>(
     'INSERT INTO group_workspace_invitations (invitation_id,membership_id,organization_id,invitee_subject_id,role,invited_by_subject_id,token_digest,idempotency_key,status,version,expires_at,created_at,updated_at) '+
     "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'PENDING',1,$9,$10,$10) RETURNING "+cols,
     [input.invitationId,input.membershipId,input.organizationId,input.inviteeSubjectId,input.role,input.invitedBySubjectId,input.tokenDigest,input.idempotencyKey,input.expiresAt,input.now])
    if(inserted.rows.length!==1)throw new Error('GROUP_WORKSPACE_INVITATION_CREATE_FAILED')
    return{invitation:inserted.rows[0]!,replayed:false}
   })
  },
  async accept(input){
   if(!/^[a-f0-9]{64}$/.test(input.tokenDigest)||!input.actorSubjectId||input.actorSubjectId.length>128||!Number.isFinite(Date.parse(input.now)))return false
   return tx(pool,async c=>{
    const candidate=await c.query<GroupWorkspaceInvitationRow>('SELECT '+cols+' FROM group_workspace_invitations WHERE token_digest=$1',[input.tokenDigest])
    const discovered=candidate.rows[0]
    if(!discovered||discovered.invitee_subject_id!==input.actorSubjectId)return false
    const org=await c.query("SELECT organization_id FROM organizations WHERE organization_id=$1 AND type='GROUP_WORKSPACE' AND status='ACTIVE' FOR UPDATE",[discovered.organization_id])
    if(org.rowCount!==1)return false
    const locked=await c.query<GroupWorkspaceInvitationRow>('SELECT '+cols+' FROM group_workspace_invitations WHERE token_digest=$1 FOR UPDATE',[input.tokenDigest])
    const inv=locked.rows[0]
    if(!inv||inv.invitee_subject_id!==input.actorSubjectId)return false
    if(inv.status==='ACCEPTED')return true
    if(inv.status!=='PENDING'||Date.parse(inv.expires_at)<=Date.parse(input.now))return false
    const changed=await c.query("UPDATE group_workspace_invitations SET status='ACCEPTED',accepted_at=$1,version=version+1,updated_at=$1 WHERE invitation_id=$2 AND status='PENDING' AND version=$3 AND expires_at>$1",[input.now,inv.invitation_id,inv.version])
    if(changed.rowCount!==1)return false
    await c.query("INSERT INTO organization_memberships (membership_id,organization_id,subject_id,role,status,version,joined_at,updated_at,created_at) VALUES ($1,$2,$3,$4,'ACTIVE',1,$5,$5,$5)",[inv.membership_id,inv.organization_id,input.actorSubjectId,inv.role,input.now])
    return true
   })
  },
  async revoke(input){
   if(!input.organizationId||!input.invitationId||!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<1||!Number.isFinite(Date.parse(input.now)))return false
   return tx(pool,async c=>{
    const org=await c.query("SELECT organization_id FROM organizations WHERE organization_id=$1 AND type='GROUP_WORKSPACE' AND status='ACTIVE' FOR UPDATE",[input.organizationId])
    if(org.rowCount!==1)return false
    const actor=await c.query<{role:string}>(
     "SELECT role FROM organization_memberships WHERE organization_id=$1 AND subject_id=$2 AND status='ACTIVE' FOR UPDATE",
     [input.organizationId,input.actorSubjectId])
    if(!actor.rows[0]||!['owner','admin'].includes(actor.rows[0].role))return false
    const current=await c.query<{status:string;version:number}>(
     'SELECT status,version FROM group_workspace_invitations WHERE organization_id=$1 AND invitation_id=$2 FOR UPDATE',
     [input.organizationId,input.invitationId])
    const row=current.rows[0]
    if(row?.status==='REVOKED'&&row.version===input.expectedVersion+1)return true
    if(!row||row.status!=='PENDING'||row.version!==input.expectedVersion)return false
    const changed=await c.query("UPDATE group_workspace_invitations SET status='REVOKED',revoked_at=$1,version=version+1,updated_at=$1 WHERE organization_id=$2 AND invitation_id=$3 AND status='PENDING' AND version=$4",[input.now,input.organizationId,input.invitationId,input.expectedVersion])
    return changed.rowCount===1
   })
  },
  async expire(input){
   if(!Number.isFinite(Date.parse(input.now)))throw new Error('GROUP_WORKSPACE_INVITATION_TIME_INVALID')
   const limit=Number.isSafeInteger(input.limit)?Math.max(1,Math.min(500,input.limit!)):100
   const r=await pool.query("WITH due AS (SELECT invitation_id FROM group_workspace_invitations WHERE status='PENDING' AND expires_at<=$1 ORDER BY expires_at ASC FOR UPDATE SKIP LOCKED LIMIT $2) UPDATE group_workspace_invitations i SET status='EXPIRED',version=i.version+1,updated_at=$1 FROM due WHERE i.invitation_id=due.invitation_id",[input.now,limit])
   return r.rowCount??0
  }
 }
}
