import test from 'node:test'
import assert from 'node:assert/strict'
import { createPostgresDeveloperAppRegistry, DeveloperAppRegistryError } from './developer-app-registry-postgres.js'
import type { Pool } from 'pg'
const row = { id:'11111111-1111-4111-8111-111111111111', developer_subject_id:'user-1',
 developer_organization_id:'org-1', slug:'my-mini-app', display_name:'My Mini App',
 app_type:'MINI_APP' as const, status:'DRAFT' as const, version:1,
 created_at:new Date('2026-12-20T00:00:00.000Z'), updated_at:new Date('2026-12-20T00:00:00.000Z') }
function fakePool(fn:(sql:string,values?:unknown[])=>Promise<{rows:unknown[]}>):Pool {
 return {query:fn} as unknown as Pool
}
test('create persists validated app metadata',async()=>{
 let values:unknown[]|undefined
 const store=createPostgresDeveloperAppRegistry(fakePool(async(_sql,p)=>{values=p;return {rows:[row]}}))
 const app=await store.create({developerSubjectId:'user-1',developerOrganizationId:'org-1',slug:'my-mini-app',displayName:' My Mini App ',appType:'MINI_APP'})
 assert.equal(app.id,row.id);assert.equal(app.status,'DRAFT');assert.deepEqual(values,['user-1','org-1','my-mini-app','My Mini App','MINI_APP'])
})
test('duplicate organization slug is a conflict, never an overwrite',async()=>{
 const store=createPostgresDeveloperAppRegistry(fakePool(async()=>({rows:[]})))
 await assert.rejects(store.create({developerSubjectId:'user-1',developerOrganizationId:'org-1',slug:'my-mini-app',displayName:'App',appType:'MINI_APP'}),
  (e:unknown)=>e instanceof DeveloperAppRegistryError&&e.code==='SLUG_CONFLICT')
})
test('owner lookup is scoped by both app id and subject id',async()=>{
 let values:unknown[]|undefined
 const store=createPostgresDeveloperAppRegistry(fakePool(async(_sql,p)=>{values=p;return {rows:[row]}}))
 await store.getForOwner(row.id,'user-1');assert.deepEqual(values,[row.id,'user-1'])
})
test('metadata update uses optimistic version and immutable type/org',async()=>{
 let values:unknown[]|undefined
 const store=createPostgresDeveloperAppRegistry(fakePool(async(_sql,p)=>{values=p;return {rows:[row]}}))
 await store.updateMetadata({id:row.id,developerSubjectId:'user-1',expectedVersion:1,slug:'renamed-app',displayName:'Renamed App'})
 assert.deepEqual(values,[row.id,'user-1',1,'renamed-app','Renamed App'])
})
test('invalid slug fails before database access',async()=>{
 let calls=0;const store=createPostgresDeveloperAppRegistry(fakePool(async()=>{calls++;return {rows:[]}}))
 await assert.rejects(store.create({developerSubjectId:'user-1',developerOrganizationId:'org-1',slug:'../bad',displayName:'Bad',appType:'MINI_APP'}),
  (e:unknown)=>e instanceof DeveloperAppRegistryError&&e.code==='INVALID_INPUT')
 assert.equal(calls,0)
})
