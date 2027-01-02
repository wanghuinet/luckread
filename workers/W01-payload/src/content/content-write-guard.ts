import {
  TrafficLimitError,
  enforceW01WriteAccountRateLimit,
  enforceW01WriteEndpointRateLimit,
  enforceW01WriteRateLimit,
  rateLimitResponse,
} from '@/auth/traffic-limit'
import {
  resolveContentPrincipal,
  type ContentPrincipal,
} from '@/content/w03-content-client'

type PrincipalResolver = (request: Request) => Promise<ContentPrincipal | Response>

/** Apply write admission before identity and account/operation buckets before W03 work. */
export async function resolveContentWritePrincipal(
  request: Request,
  operation: string,
  resolvePrincipal: PrincipalResolver = resolveContentPrincipal,
): Promise<ContentPrincipal | Response> {
  await enforceW01WriteRateLimit(request)
  const principal = await resolvePrincipal(request)
  if (principal instanceof Response) return principal
  await enforceW01WriteAccountRateLimit(principal.userId)
  await enforceW01WriteEndpointRateLimit(operation)
  return principal
}

export function contentWriteRateLimitResponse(error: unknown, request: Request): Response | null {
  return error instanceof TrafficLimitError ? rateLimitResponse(request) : null
}
