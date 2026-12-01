import { describe,expect,it,vi } from 'vitest'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import { submitCreatorMarketQualificationPostgres } from './creator-market-qualification-postgres.js'
const command={creatorId:'creator_01',merchantId:'mrc_01234567890123456789012345',marketCode:'US-CA',applicantUserId:'creator_user_01',idempotencyKey:'qualification-key-01',input:{declarationVersion:3,evidenceRefs:['evidence:business:01','evidence:tax:02']}}
const row={admission_id:'mma_01',creator_id:'creator_01',merchant_id:command.merchantId,market_code:'US-CA',state:'SELECTED',admission_version:'1',association_version:'2',declaration_version:'3',current_association_version:'2',association_status:'ACTIVE',merchant_status:'ACTIVE',policy_id:'policy_us_ca_subscription_v4'}
function poolWith(rows:Record<string,unknown>[]){const query=vi.fn(async(sql:string,_values:unknown[] =[])=>sql.startsWith('UPDATE merchant_market_admissions')?({rows:[],rowCount:1}):({rows,rowCount:rows.length}));return {pool:{query,connect:vi.fn()} as unknown as W07WebhookPostgresPool,query}}
describe('W07 creator market qualification submission',()=>{
 it('submits only the current selected declaration with approved policy evidence to W06',async()=>{
  const f=poolWith([row]),submit=vi.fn(async()=>({reviewRequestId:'mmrq_1234567890abcdef',status:'PENDING',version:1,replayed:false}))
  await expect(submitCreatorMarketQualificationPostgres(f.pool,command,submit)).resolves.toMatchObject({status:'PENDING'})
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({creatorId:command.creatorId,merchantId:command.merchantId,marketCode:'US-CA',associationVersion:2,declarationVersion:3,policyVersion:'policy_us_ca_subscription_v4',evidenceRefs:command.input.evidenceRefs}))
  expect(f.query.mock.calls[0]![1]).toEqual([command.creatorId,command.merchantId,'US-CA',3])
 })
 it('rejects stale declaration versions before calling W06',async()=>{
  const f=poolWith([]),submit=vi.fn()
  await expect(submitCreatorMarketQualificationPostgres(f.pool,command,submit)).rejects.toMatchObject({code:'CONFLICT',status:409})
  expect(submit).not.toHaveBeenCalled()
 })
 it('rejects raw or malformed evidence values before database access',async()=>{
  const f=poolWith([row]),submit=vi.fn()
  await expect(submitCreatorMarketQualificationPostgres(f.pool,{...command,input:{...command.input,evidenceRefs:['https://private-document.example/file']}},submit)).rejects.toMatchObject({code:'VALIDATION_FAILED',status:400})
  expect(f.query).not.toHaveBeenCalled()
 })
 it('rejects non-selected market state',async()=>{
  const f=poolWith([{...row,state:'ACTIVE'}]),submit=vi.fn()
  await expect(submitCreatorMarketQualificationPostgres(f.pool,command,submit)).rejects.toMatchObject({code:'CONFLICT',status:409})
  expect(submit).not.toHaveBeenCalled()
 })
})
