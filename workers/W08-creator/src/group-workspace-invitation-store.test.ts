import {describe,expect,it} from 'vitest'
import type {Pool,PoolClient} from 'pg'
import {createW08GroupWorkspaceInvitationStore} from './group-workspace-invitation-store.js'
const inv={invitation_id:'inv-1',membership_id:'mem-1',organization_id:'org-1',invitee_subject_id:'invitee',role:'member' as const,status:'PENDING' as const,version:1,expires_at:'2026-12-15T00:00:00.000Z',accepted_at:null,revoked_at:null,created_at:'2026-12-08T00:00:00.000Z',updated_at:'2026-12-08T00:00:00.000Z'}
const input={invitationId:'inv-1',membershipId:'mem-1',organizationId:'org-1',inviteeSubjectId:'invitee',role:'member' as const,invitedBySubjectId:'owner',tokenDigest:'a'.repeat(64),idempotencyKey:'invite-1',expiresAt:inv.expires_at,now:inv.created_at}
class Client{
 calls:{sql:string;values:unknown[]}[]=[];released=false; invitationStatus='PENDING'; invitationVersion=1; membershipRole='owner'
 async query(sql:string,values:unknown[]=[]):Promise<any>{
  this.calls.push({sql,values})
  if(sql.includes('SELECT organization_id FROM organizations'))return{rows:[{organization_id:'org-1'}],rowCount:1}
  if(sql.includes('SELECT role FROM organization_memberships'))return{rows:[{role:this.membershipRole}],rowCount:1}
  if(sql.includes('FROM group_workspace_invitations WHERE organization_id'))return{rows:[],rowCount:0}
  if(sql.includes('SELECT membership_id FROM organization_memberships'))return{rows:[],rowCount:0}
  if(sql.includes('INSERT INTO group_workspace_invitations'))return{rows:[inv],rowCount:1}
  if(sql.includes('FROM group_workspace_invitations WHERE token_digest'))return{rows:[{...inv,status:this.invitationStatus,version:this.invitationVersion}],rowCount:1}
  if(sql.includes('SELECT status,version FROM group_workspace_invitations'))return{rows:[{status:this.invitationStatus,version:this.invitationVersion}],rowCount:1}
  if(sql.includes('UPDATE group_workspace_invitations SET status')){if(sql.includes(\"status='ACCEPTED'\"))this.invitationStatus='ACCEPTED';if(sql.includes(\"status='REVOKED'\")){this.invitationStatus='REVOKED';this.invitationVersion++}return{rows:[],rowCount:1}}
  return{rows:[],rowCount:1}
 }
 release(){this.released=true}
}
class FakePool{
 client=new Client()
 async connect(){return this.client}
 async query(sql:string,values:unknown[]=[]):Promise<any>{this.client.calls.push({sql,values});return{rows:[],rowCount:3}}
}
describe('W08 Group Workspace invitation store',()=>{
 it('creates a pending invite transactionally with only the token digest',async()=>{
  const p=new FakePool(),s=createW08GroupWorkspaceInvitationStore(p as unknown as Pool)
  await expect(s.create(input)).resolves.toMatchObject({invitation:{invitation_id:'inv-1',status:'PENDING'},replayed:false})
  const q=p.client.calls.find(x=>x.sql.includes('INSERT INTO group_workspace_invitations'))
  expect(q?.values).toContain(input.tokenDigest);expect(p.client.calls[0]?.sql).toBe('BEGIN')
  expect(p.client.calls.at(-1)?.sql).toBe('COMMIT');expect(p.client.released).toBe(true)
 })
 it('binds acceptance to the authenticated invitee',async()=>{
  const p=new FakePool(),s=createW08GroupWorkspaceInvitationStore(p as unknown as Pool)
  await expect(s.accept({tokenDigest:input.tokenDigest,actorSubjectId:'attacker',now:input.now})).resolves.toBe(false)
  expect(p.client.calls.some(x=>x.sql.includes('INSERT INTO organization_memberships'))).toBe(false)
 })
 it('consumes a matching unexpired invite and creates membership in the same transaction',async()=>{
  const p=new FakePool(),s=createW08GroupWorkspaceInvitationStore(p as unknown as Pool)
  await expect(s.accept({tokenDigest:input.tokenDigest,actorSubjectId:'invitee',now:input.now})).resolves.toBe(true)
  expect(p.client.calls.some(x=>x.sql.includes("status='ACCEPTED'"))).toBe(true)
  expect(p.client.calls.some(x=>x.sql.includes('INSERT INTO organization_memberships'))).toBe(true)
  expect(p.client.calls.at(-1)?.sql).toBe('COMMIT')
 })
 it('uses version CAS on revoke and SKIP LOCKED on expiry sweeps',async()=>{
  const p=new FakePool(),s=createW08GroupWorkspaceInvitationStore(p as unknown as Pool)
  await expect(s.revoke({organizationId:'org-1',invitationId:'inv-1',actorSubjectId:'owner',expectedVersion:1,now:input.now})).resolves.toBe(true)
  expect(p.client.calls.find(x=>x.sql.includes('UPDATE group_workspace_invitations SET status'))?.sql).toContain('version=$4')
  await expect(s.revoke({organizationId:'org-1',invitationId:'inv-1',actorSubjectId:'owner',expectedVersion:1,now:input.now})).resolves.toBe(true)
  expect(p.client.calls.filter(x=>x.sql.includes(\"status='REVOKED'\"))).toHaveLength(1)
  await expect(s.expire({now:input.now,limit:25})).resolves.toBe(3)
  expect(p.client.calls.at(-1)?.sql).toContain('FOR UPDATE SKIP LOCKED')
 })
})
