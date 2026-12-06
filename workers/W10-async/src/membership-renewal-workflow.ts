import {
  WorkflowEntrypoint,
  type WorkflowEvent,
  type WorkflowStep,
} from 'cloudflare:workers'
import {
  runMembershipRenewalWorkflow,
  type MembershipRenewalWorkflowEnv,
} from './membership-renewal-workflow-runtime.js'
import { runMembershipGiftGrantWorkflow } from './membership-gift-grant-workflow-runtime.js'

export class MembershipRenewalWorkflow extends WorkflowEntrypoint<
  MembershipRenewalWorkflowEnv,
  unknown
> {
  async run(event: WorkflowEvent<unknown>, step: WorkflowStep) {
    const runStep = <T,>(
      name: string,
      options: Readonly<{ retries: Readonly<{ limit: number; delay: '5 seconds'; backoff: 'exponential' }> }>,
      callback: () => Promise<T>,
    ): Promise<T> =>
      step.do(name, options, callback as never) as unknown as Promise<T>
    const renewal = await runMembershipRenewalWorkflow(this.env, event.schedule, runStep)
    if (this.env.MEMBERSHIP_GIFT_GRANT_ENABLED !== 'true') return renewal
    const giftGrant = await runMembershipGiftGrantWorkflow(this.env, event.schedule, runStep)
    return { renewal, giftGrant }
  }
}
