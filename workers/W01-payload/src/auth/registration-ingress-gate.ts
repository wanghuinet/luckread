export type RegistrationIngressGateInput = {
  mode?: string
  expectedToken?: string
  suppliedToken?: string | null
}

export type RegistrationIngressGateDecision =
  | { allowed: true; mode: 'public' | 'internal' }
  | { allowed: false; status: 404 | 503; code: 'NOT_FOUND' | 'SERVICE_UNAVAILABLE' }

const encoder = new TextEncoder()

function constantTimeTokenMatch(expected: string, supplied: string): boolean {
  const left = encoder.encode(expected)
  const right = encoder.encode(supplied)
  if (left.length === 0 || right.length === 0 || left.length > 512 || right.length > 512) return false

  let difference = left.length ^ right.length
  const maximumLength = Math.max(left.length, right.length)
  for (let index = 0; index < maximumLength; index += 1) {
    difference |= (left[index] ?? 0) ^ (right[index] ?? 0)
  }
  return difference === 0
}

/**
 * Production registration remains closed unless the deploy explicitly selects
 * public mode. Internal mode requires a separate operator-only secret header;
 * the secret is consumed at W01 and is never forwarded to W02 or logged.
 */
export function evaluateRegistrationIngressGate(
  input: RegistrationIngressGateInput,
): RegistrationIngressGateDecision {
  const mode = input.mode?.trim().toLowerCase() || 'disabled'
  if (mode === 'disabled') return { allowed: false, status: 404, code: 'NOT_FOUND' }
  if (mode === 'public') return { allowed: true, mode: 'public' }
  if (mode !== 'internal') return { allowed: false, status: 503, code: 'SERVICE_UNAVAILABLE' }

  const expected = input.expectedToken
  if (typeof expected !== 'string' || encoder.encode(expected).byteLength < 32 || encoder.encode(expected).byteLength > 512) {
    return { allowed: false, status: 503, code: 'SERVICE_UNAVAILABLE' }
  }
  const supplied = input.suppliedToken
  if (typeof supplied !== 'string' || !constantTimeTokenMatch(expected, supplied)) {
    return { allowed: false, status: 404, code: 'NOT_FOUND' }
  }
  return { allowed: true, mode: 'internal' }
}
