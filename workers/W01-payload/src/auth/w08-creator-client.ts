import { getCloudflareContext } from '@opennextjs/cloudflare'

type W08CreatorService = {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>
}

export class W08CreatorClientError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

async function getW08Service(): Promise<W08CreatorService> {
  const context = await getCloudflareContext({ async: true })
  const service = (context.env as unknown as { W08_CREATOR?: W08CreatorService }).W08_CREATOR
  if (!service) throw new W08CreatorClientError(503, 'W08 creator service unavailable')
  return service
}

/** Proxy only fixed, caller-authored W08 paths; never accept a client path. */
export async function callW08Creator(request: Request, path: string, method: 'GET' | 'POST' | 'DELETE'): Promise<Response> {
  // Only fixed, reviewed creator identity, qualification, and CASL operations may cross this proxy.
  // Strip query/hash for route matching but retain query parameters for GET.
  const pathname = path.split(/[?#]/, 1)[0]
  const allowedPaths = new Set([
    '/api/v1/creator-applications',
    '/api/v1/creator-applications/me',
    '/api/v1/admin/creator-applications',
    '/api/v1/admin/creator-applications/decision',
    '/internal/creator/self',
    '/internal/authz/check-permission',
    '/internal/creator-representations',
    '/internal/creator-representations/effective',
  ])
  const pathParts = pathname.split('/')
  const validPathId = (value: string | undefined) => !!value && /^[A-Za-z0-9_-]{1,128}$/.test(value)
  const representationPath = pathParts.length === 5 && pathParts[1] === 'internal' && pathParts[2] === 'creator-representations' &&
    !!pathParts[3] && /^[A-Za-z0-9:_-]{1,128}$/.test(pathParts[3]) &&
    (pathParts[4] === 'activate' || pathParts[4] === 'terminate')
  const groupWorkspacePath =
    (pathParts.length === 4 && pathParts[1] === 'api' && pathParts[2] === 'v1' && pathParts[3] === 'group-workspaces') ||
    (pathParts.length === 6 && pathParts[1] === 'api' && pathParts[2] === 'v1' && pathParts[3] === 'group-workspaces' &&
      pathParts[4] === 'invitations' && pathParts[5] === 'accept') ||
    (pathParts.length === 6 && pathParts[1] === 'api' && pathParts[2] === 'v1' && pathParts[3] === 'group-workspaces' &&
      validPathId(pathParts[4]) && pathParts[5] === 'invitations') ||
    (pathParts.length === 7 && pathParts[1] === 'api' && pathParts[2] === 'v1' && pathParts[3] === 'group-workspaces' &&
      validPathId(pathParts[4]) && pathParts[5] === 'invitations' && validPathId(pathParts[6])) ||
    (pathParts.length === 6 && pathParts[1] === 'api' && pathParts[2] === 'v1' && pathParts[3] === 'group-workspaces' &&
      validPathId(pathParts[4]) && pathParts[5] === 'members') ||
    (pathParts.length === 7 && pathParts[1] === 'api' && pathParts[2] === 'v1' && pathParts[3] === 'group-workspaces' &&
      validPathId(pathParts[4]) && pathParts[5] === 'members' && validPathId(pathParts[6])) ||
    (pathParts.length === 8 && pathParts[1] === 'api' && pathParts[2] === 'v1' && pathParts[3] === 'group-workspaces' &&
      validPathId(pathParts[4]) && pathParts[5] === 'members' && validPathId(pathParts[6]) && pathParts[7] === 'role')
  if (!allowedPaths.has(pathname) && !groupWorkspacePath && !representationPath) {
    throw new W08CreatorClientError(400, 'invalid creator service path')
  }
  const service = await getW08Service()
  // Forward canonical browser-cookie or native Bearer session credentials unchanged.
  // W01 does not interpret credentials; W08 forwards them to W02 for validation.
  const headers = new Headers(request.headers)
  headers.delete('host')
  headers.delete('content-length')
  let body: BodyInit | undefined
  if (method === 'POST') {
    body = await request.arrayBuffer()
    headers.set('content-type', request.headers.get('content-type') ?? 'application/json; charset=utf-8')
  }
  const response = await service.fetch(new Request('https://luckread-w08-creator.internal' + path, {
    method,
    headers,
    body,
  }))
  const outHeaders = new Headers()
  const contentType = response.headers.get('content-type')
  if (contentType) outHeaders.set('content-type', contentType)
  const etag = response.headers.get('etag')
  if (etag) outHeaders.set('etag', etag)
  outHeaders.set('cache-control', 'no-store')
  return new Response(await response.arrayBuffer(), { status: response.status, headers: outHeaders })
}

export function creatorServiceUnavailable(error: unknown): Response {
  const status = error instanceof W08CreatorClientError ? error.status : 503
  return Response.json(
    { error: { code: status === 400 ? 'VALIDATION_FAILED' : 'SERVICE_UNAVAILABLE', message: 'Creator service unavailable', details: {} }, requestId: crypto.randomUUID() },
    { status, headers: { 'cache-control': 'no-store' } },
  )
}
