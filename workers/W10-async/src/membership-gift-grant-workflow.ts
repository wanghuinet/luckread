import {WorkflowEntrypoint,type WorkflowEvent,type WorkflowStep} from 'cloudflare:workers'
import {runMembershipGiftGrantWorkflow,type MembershipGiftGrantWorkflowEnv} from './membership-gift-grant-workflow-runtime.js'
export class MembershipGiftGrantWorkflow extends WorkflowEntrypoint<MembershipGiftGrantWorkflowEnv,unknown>{
 async run(event:WorkflowEvent<unknown>,step:WorkflowStep){
  return runMembershipGiftGrantWorkflow(this.env,event.schedule,(name,options,callback)=>step.do(name,options,callback))
 }
}
