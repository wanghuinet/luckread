/**
 * Credentialed CORS for the direct W02 browser identity surface.
 * Call only after the route has validated the Origin against Better Auth's
 * trusted-origin policy; this helper never decides whether an origin is safe.
 */
export function withCredentialedCors(response: Response, origin: string | null): Response {
  if (!origin) return response
  const headers = new Headers(response.headers)
  headers.set('access-control-allow-origin', origin)
  headers.set('access-control-allow-credentials', 'true')
  headers.set('vary', 'Origin')
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}
