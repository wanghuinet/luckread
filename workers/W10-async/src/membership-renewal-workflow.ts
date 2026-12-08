import {
  WorkflowEntrypoint,
  type WorkflowEvent,
  type WorkflowStep,
} from 'cloudflare:workers'
import {
  runMembershipRenewalWorkflow,
  type MembershipRenewalWorkflowEnv,
  type WorkflowStepRunner,
} from './membership-renewal-workflow-runtime.js'
import type { GiftGrantWorkflowStepRunner } from './membership-gift-grant-workflow-runtime.js'
import { runMembershipGiftGrantWorkflow } from './membership-gift-grant-workflow-runtime.js'
import { runPaidGroupSeatExpiryWorkflow, type PaidGroupSeatExpiryStepRunner } from './paid-group-seat-expiry-workflow-runtime.js'

export class MembershipRenewalWorkflow extends WorkflowEntrypoint<
  MembershipRenewalWorkflowEnv,
  unknown
> {
  async run(event: WorkflowEvent<unknown>, step: WorkflowStep) {
    const renewalStep: WorkflowStepRunner = (name, options, callback) =>
      step.do(name, options, callback) as unknown as ReturnType<WorkflowStepRunner>
    const giftGrantStep: GiftGrantWorkflowStepRunner = (name, options, callback) =>
      step.do(name, options, callback) as unknown as ReturnType<GiftGrantWorkflowStepRunner>
    const groupSeatExpiryStep: PaidGroupSeatExpiryStepRunner = (name, options, callback) =>
      step.do(name, options, callback) as unknown as ReturnType<PaidGroupSeatExpiryStepRunner>
    // Expire paid seats before any optional renewal batch so renewal failures
    // cannot indefinitely delay access revocation for already-expired pools.
    const groupSeatExpiryEnabled = this.env.PAID_GROUP_SEAT_EXPIRY_ENABLED === 'true'
    const groupSeatExpiry = groupSeatExpiryEnabled
      ? await runPaidGroupSeatExpiryWorkflow(this.env, event.schedule, groupSeatExpiryStep)
      : { status: 'DISABLED' as const }
    const renewal = await runMembershipRenewalWorkflow(this.env, event.schedule, renewalStep)
    if (this.env.MEMBERSHIP_GIFT_GRANT_ENABLED !== 'true') {
      return groupSeatExpiryEnabled ? { renewal, groupSeatExpiry } : renewal
    }
    const giftGrant = await runMembershipGiftGrantWorkflow(this.env, event.schedule, giftGrantStep)
    return groupSeatExpiryEnabled ? { renewal, groupSeatExpiry, giftGrant } : { renewal, giftGrant }
  }
}
