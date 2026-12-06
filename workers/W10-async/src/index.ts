import { MembershipRenewalWorkflow } from './membership-renewal-workflow.js'
import { MembershipGiftGrantWorkflow } from './membership-gift-grant-workflow.js'

export { MembershipRenewalWorkflow, MembershipGiftGrantWorkflow }

export default {
  // W10 is invoked by its scheduled Workflow binding and is not a public API.
  async fetch(): Promise<Response> {
    return new Response(null, { status: 404 })
  },
}
