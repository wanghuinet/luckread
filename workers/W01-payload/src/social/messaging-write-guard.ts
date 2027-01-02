import {
  TrafficLimitError,
  enforceW01WriteAccountRateLimit,
  enforceW01WriteEndpointRateLimit,
  enforceW01WriteRateLimit,
  rateLimitResponse,
} from '@/auth/traffic-limit'
import { resolveCookieSocialPrincipal } from '@/social/w05-social-client'

/** Apply edge/origin admission before identity, then actor and fixed-operation buckets. */
export async function resolveMessagingWritePrincipal(request: Request, operation: string) {
  await enforceW01WriteRateLimit(request)
  const principal = await resolveCookieSocialPrincipal(request)
  if (principal instanceof Response) return principal
  await enforceW01WriteAccountRateLimit(principal.userId)
  await enforceW01WriteEndpointRateLimit(operation)
  return principal
}

export function messagingWriteRateLimitResponse(error: unknown, request: Request): Response | null {
  return error instanceof TrafficLimitError ? rateLimitResponse(request) : null
}
