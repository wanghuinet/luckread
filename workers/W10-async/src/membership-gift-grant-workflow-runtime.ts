export interface MembershipGiftGrantWorkflowEnv {
  readonly W07_COMMERCE: Fetcher
  readonly MEMBERSHIP_GIFT_GRANT_ENABLED?: string
}
export type GiftGrantWorkflowSchedule = Readonly<{cron:string;scheduledTime:number}>
export type GiftGrantWorkflowStepRunner = (
  name:string,
  options:Readonly<{retries:Readonly<{limit:number;delay:'5 seconds';backoff:'exponential'}>}>,
  callback:()=>Promise<Readonly<{delivered:number;outcome:'DRAINED'}>>,
)=>Promise<Readonly<{delivered:number;outcome:'DRAINED'}>>
const isRecord=(value:unknown):value is Record<string,unknown>=>typeof value==='object'&&value!==null&&!Array.isArray(value)
export async function runMembershipGiftGrantWorkflow(
 env:MembershipGiftGrantWorkflowEnv,
 schedule:GiftGrantWorkflowSchedule|undefined,
 runStep:GiftGrantWorkflowStepRunner,
):Promise<Readonly<{status:'DISABLED'|'COMPLETED';delivered?:number}>>{
 if(env.MEMBERSHIP_GIFT_GRANT_ENABLED!=='true')return {status:'DISABLED'}
 if(!schedule||!Number.isSafeInteger(schedule.scheduledTime)||schedule.scheduledTime<0||
   typeof schedule.cron!=='string'||schedule.cron.length===0||schedule.cron.length>128)
  throw new Error('W10_GIFT_GRANT_SCHEDULE_REQUIRED')
 const correlationId='membership-gift-grant-workflow-'+String(schedule.scheduledTime)
 const result=await runStep('invoke-w07-membership-gift-grant-outbox',
  {retries:{limit:3,delay:'5 seconds',backoff:'exponential'}},
  async()=>{
   const response=await env.W07_COMMERCE.fetch(new Request('https://luckread-w07.internal/internal/membership-gifts/w10/grant-outbox',{
    method:'POST',
    headers:{'content-type':'application/json','X-LuckRead-Caller':'W10','X-LuckRead-Transport-Version':'1.0','X-LuckRead-Correlation-Id':correlationId},
    body:'{}',
   }))
   if(!response.ok)throw new Error('W07_GIFT_GRANT_TRANSPORT_HTTP_'+String(response.status))
   let envelope:unknown
   try{envelope=await response.json()}catch{throw new Error('W07_GIFT_GRANT_RESPONSE_INVALID')}
   if(!isRecord(envelope)||!isRecord(envelope.data)||
     !Number.isSafeInteger(envelope.data.delivered)||Number(envelope.data.delivered)<0||
     (envelope.data.outcome!=='DRAINED'&&envelope.data.outcome!=='RETRY_REQUIRED'))
    throw new Error('W07_GIFT_GRANT_RESPONSE_INVALID')
   if(envelope.data.outcome!=='DRAINED')throw new Error('W07_GIFT_GRANT_RETRY_REQUIRED')
   const maintenance=await env.W07_COMMERCE.fetch(new Request('https://luckread-w07.internal/internal/membership-gifts/w10/maintenance',{
    method:'POST',
    headers:{'content-type':'application/json','X-LuckRead-Caller':'W10','X-LuckRead-Transport-Version':'1.0','X-LuckRead-Correlation-Id':correlationId},
    body:'{}',
   }))
   if(!maintenance.ok)throw new Error('W07_GIFT_MAINTENANCE_TRANSPORT_HTTP_'+String(maintenance.status))
   let maintenanceEnvelope:unknown
   try{maintenanceEnvelope=await maintenance.json()}catch{throw new Error('W07_GIFT_MAINTENANCE_RESPONSE_INVALID')}
   if(!isRecord(maintenanceEnvelope)||!isRecord(maintenanceEnvelope.data)||
    !Number.isSafeInteger(maintenanceEnvelope.data.expired)||Number(maintenanceEnvelope.data.expired)<0||
    !Number.isSafeInteger(maintenanceEnvelope.data.requeued)||Number(maintenanceEnvelope.data.requeued)<0)
    throw new Error('W07_GIFT_MAINTENANCE_RESPONSE_INVALID')
   return {delivered:Number(envelope.data.delivered),outcome:'DRAINED' as const}
  })
 return {status:'COMPLETED',delivered:result.delivered}
}
