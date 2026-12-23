import { createProblemResponse } from './problem-response.js'
import type { EmailVerificationSendBudgetResult } from './email-verification-send-budget.js'

/**
 * Enforce the resend budget at the W02 Better Auth ingress boundary.
 * The provider callback is unreachable on exhausted or unavailable budgets.
 */
export async function handleEmailVerificationSendBudgetGate(
  request: Request,
  enforce: () => Promise<EmailVerificationSendBudgetResult>,
  forwardToBetterAuth: () => Promise<Response>,
): Promise<Response> {
  const url = new URL(request.url)
  if (request.method !== 'POST' || url.pathname !== '/api/auth/send-verification-email') {
    return forwardToBetterAuth()
  }

  try {
    const budget = await enforce()
    if (budget.applicable && !budget.allowed) {
      return new Response(null, {
        status: 202,
        headers: { 'cache-control': 'no-store' },
      })
    }
  } catch {
    return createProblemResponse({
      code: 'SERVICE_UNAVAILABLE',
      status: 503,
      detail: 'verification email service unavailable',
      instance: '/api/v1/auth/verification/send',
    })
  }

  return forwardToBetterAuth()
}
