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
    return new Response(JSON.stringify({
      error: {
        code: 'SERVICE_UNAVAILABLE',
        message: 'verification email service unavailable',
      },
    }), {
      status: 503,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      },
    })
  }

  return forwardToBetterAuth()
}
