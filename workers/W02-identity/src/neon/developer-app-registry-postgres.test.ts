import { describe, expect, it } from 'vitest'
import { createPostgresDeveloperAppRegistry } from './developer-app-registry-postgres.js'
import type { Pool } from 'pg'
const row = { id:'11111111-1111-4111-8111-111111111111', developer_subject_id:'user-1',
 developer_organization_id:'org-1', slug:'my-mini-app', display_name:'My Mini App',
 app_type:'MINI_APP' as const, status:'DRAFT' as const, version:1,
 created_at:new Date('2026-12-20T00:00:00.000Z'), updated_at:new Date('2026-12-20T00:00:00.000Z') }
function fakePool(fn:(sql:string,values?:unknown[])=>Promise<{rows:unknown[]}>):Pool { return {query:fn} as unknown as Pool }
describe('W02 developer app registry', () => {
it('create persists validated app metadata',async()=>{
 let values:unknown[]|undefined
 const store=createPostgresDeveloperAppRegistry(fakePool(async(_sql,p)=>{values=p;return {rows:[row]}}))
 const app=await store.create({developerSubjectId:'user-1',developerOrganizationId:'org-1',slug:'my-mini-app',displayName:' My Mini App ',appType:'MINI_APP'})
 expect(app.id).toBe(row.id);expect(app.status).toBe('DRAFT');expect(values).toEqual(['user-1','org-1','my-mini-app','My Mini App','MINI_APP'])
})

it('replays an exact create without creating a second app',async()=>{
 let calls=0
 const store=createPostgresDeveloperAppRegistry(fakePool(async()=>{calls++;return {rows:calls===1?[]:[row]}}))
 const app=await store.create({developerSubjectId:'user-1',developerOrganizationId:'org-1',slug:'my-mini-app',displayName:'My Mini App',appType:'MINI_APP'})
 expect(app.id).toBe(row.id);expect(calls).toBe(2)
})

it('duplicate organization slug is a conflict, never an overwrite',async()=>{
 const store=createPostgresDeveloperAppRegistry(fakePool(async()=>({rows:[]})))
 await expect(store.create({developerSubjectId:'user-1',developerOrganizationId:'org-1',slug:'my-mini-app',displayName:'App',appType:'MINI_APP'})).rejects.toMatchObject({code:'SLUG_CONFLICT'})
})
it('owner lookup is scoped by both app id and subject id',async()=>{
 let values:unknown[]|undefined
 const store=createPostgresDeveloperAppRegistry(fakePool(async(_sql,p)=>{values=p;return {rows:[row]}}))
 await store.getForOwner(row.id,'user-1');expect(values).toEqual([row.id,'user-1'])
})
it('metadata update uses optimistic version and immutable type/org',async()=>{
 let values:unknown[]|undefined
 const store=createPostgresDeveloperAppRegistry(fakePool(async(_sql,p)=>{values=p;return {rows:[row]}}))
 await store.updateMetadata({id:row.id,developerSubjectId:'user-1',expectedVersion:1,slug:'renamed-app',displayName:'Renamed App'})
 expect(values).toEqual([row.id,'user-1',1,'renamed-app','Renamed App'])
})

it('lists apps only inside the authorized organization scope',async()=>{
 let values:unknown[]|undefined
 const store=createPostgresDeveloperAppRegistry(fakePool(async(_sql,p)=>{values=p;return {rows:[row]}}))
 const apps=await store.listForOrganization('org-1')
 expect(apps).toHaveLength(1);expect(values).toEqual(['org-1',50])
})
it('reads an app using both id and organization scope',async()=>{
 let values:unknown[]|undefined
 const store=createPostgresDeveloperAppRegistry(fakePool(async(_sql,p)=>{values=p;return {rows:[row]}}))
 await store.getForOrganization(row.id,'org-1');expect(values).toEqual([row.id,'org-1'])
})
it('organization-scoped metadata update uses version fencing',async()=>{
 let values:unknown[]|undefined
 const updated={...row,slug:'renamed-app',display_name:'Renamed App',version:2}
 const store=createPostgresDeveloperAppRegistry(fakePool(async(_sql,p)=>{values=p;return {rows:[updated]}}))
 const app=await store.updateMetadataForOrganization({id:row.id,developerOrganizationId:'org-1',expectedVersion:1,slug:'renamed-app',displayName:'Renamed App'})
 expect(app.version).toBe(2);expect(values).toEqual([row.id,'org-1',1,'renamed-app','Renamed App'])
})
it('replays an organization update only when the next version already contains the same result',async()=>{
 let calls=0
 const updated={...row,slug:'renamed-app',display_name:'Renamed App',version:2}
 const store=createPostgresDeveloperAppRegistry(fakePool(async()=>{calls++;return {rows:calls===1?[]:[updated]}}))
 const app=await store.updateMetadataForOrganization({id:row.id,developerOrganizationId:'org-1',expectedVersion:1,slug:'renamed-app',displayName:'Renamed App'})
 expect(app.version).toBe(2);expect(calls).toBe(2)
})
\nit('invalid UUID lookup fails before database access',async()=>{
 let calls=0;const store=createPostgresDeveloperAppRegistry(fakePool(async()=>{calls++;return {rows:[]}}))
 await expect(store.getForOwner('not-a-uuid','user-1')).rejects.toMatchObject({code:'INVALID_INPUT'})
 expect(calls).toBe(0)
})
it('invalid slug fails before database access',async()=>{
 let calls=0;const store=createPostgresDeveloperAppRegistry(fakePool(async()=>{calls++;return {rows:[]}}))
 await expect(store.create({developerSubjectId:'user-1',developerOrganizationId:'org-1',slug:'../bad',displayName:'Bad',appType:'MINI_APP'})).rejects.toMatchObject({code:'INVALID_INPUT'})
 expect(calls).toBe(0)
})
})
