import {describe,it,expect,vi} from 'vitest'
import {runMembershipGiftGrantWorkflow} from './membership-gift-grant-workflow-runtime.js'
const schedule={cron:'* * * * *',scheduledTime:1_797_000_000_000}
function env(enabled='true',response:unknown={data:{delivered:3,outcome:'DRAINED'}}){
 const fetch=vi.fn(async(input:RequestInfo|URL)=>{
  const request=input instanceof Request?input:new Request(input)
  expect([\n   'https://luckread-w07.internal/internal/membership-gifts/w10/grant-outbox',\n   'https://luckread-w07.internal/internal/membership-gifts/w10/maintenance',\n  ]).toContain(request.url)
  expect(request.headers.get('X-LuckRead-Caller')).toBe('W10')
  expect(request.headers.get('X-LuckRead-Transport-Version')).toBe('1.0')
  expect(await request.text()).toBe('{}')
  return Response.json(request.url.endsWith('/maintenance')?{data:{expired:2,requeued:1}}:response)
 })
 return {env:{W07_COMMERCE:{fetch} as unknown as Fetcher,MEMBERSHIP_GIFT_GRANT_ENABLED:enabled},fetch}
}
describe('W10 membership gift grant workflow',()=>{
 it('stays disabled until the deployment flag is explicitly enabled',async()=>{
  const f=env('false')
  await expect(runMembershipGiftGrantWorkflow(f.env,schedule,async(_n,_o,cb)=>cb())).resolves.toEqual({status:'DISABLED'})
  expect(f.fetch).not.toHaveBeenCalled()
 })
 it('invokes only the bounded W07 outbox endpoint and reports delivered work',async()=>{
  const f=env()
  const result=await runMembershipGiftGrantWorkflow(f.env,schedule,async(_name,options,callback)=>{
   expect(options.retries).toEqual({limit:3,delay:'5 seconds',backoff:'exponential'})
   return callback()
  })
  expect(result).toEqual({status:'COMPLETED',delivered:3})
  expect(f.fetch).toHaveBeenCalledTimes(2)
 })
 it('asks Workflow retry when W07 reports a partial drain',async()=>{
  const f=env('true',{data:{delivered:1,outcome:'RETRY_REQUIRED'}})
  await expect(runMembershipGiftGrantWorkflow(f.env,schedule,async(_n,_o,cb)=>cb()))
   .rejects.toThrow('W07_GIFT_GRANT_RETRY_REQUIRED')
 })
 it('rejects malformed scheduler metadata before calling W07',async()=>{
  const f=env()
  await expect(runMembershipGiftGrantWorkflow(f.env,undefined,async(_n,_o,cb)=>cb()))
   .rejects.toThrow('W10_GIFT_GRANT_SCHEDULE_REQUIRED')
  expect(f.fetch).not.toHaveBeenCalled()
 })
})
