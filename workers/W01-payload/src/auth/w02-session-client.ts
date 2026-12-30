import { getCloudflareContext } from '@opennextjs/cloudflare'

type W02ServiceBinding = {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>
}

type W02ErrorPayload = { error?: { code?: string } }

export class W02AuthClientError extends Error {
  constructor(readonly status: number, message: string, readonly code?: string) {
    super(message)
  }
}

async function getW02Service(): Promise<W02ServiceBinding> {
  const context = await getCloudflareContext({ async: true })
  const service = (context.env as unknown as { W02_AUTH?: W02ServiceBinding }).W02_AUTH
  if (!service) throw new W02AuthClientError(503, 'W02 identity service is unavailable')
  return service
}

const forwardedHeaders = (input: Headers): Headers => {
  const headers = new Headers(input)
  headers.delete('host')
  headers.delete('content-length')
  return headers
}

const errorCode = (value: unknown): string | null => {
  if (!value || typeof value !== 'object') return null
  const error = (value as W02ErrorPayload).error
  return error && typeof error.code === 'string' ? error.code : null
}

/**
 * W01 calls W02 internally to resolve the authenticated immutable principal,
 * read the same subject's W02-owned profile for the read-only Payload admin
 * compatibility projection, or execute a separately contracted business
 * operation. This transport helper is not a public identity or Better Auth proxy.
 */
export async function callW02(
  path: string,
  options: { request: Request; method?: string; body?: unknown; headers?: HeadersInit; timeoutMs?: number },
): Promise<Response> {
  const service = await getW02Service()
  const headers = forwardedHeaders(options.request.headers)
  new Headers(options.headers).forEach((value, key) => headers.set(key, value))
  let body: BodyInit | undefined
  if (options.body !== undefined) {
    headers.set('content-type', 'application/json; charset=utf-8')
    body = JSON.stringify(options.body)
  }
  return service.fetch(new Request('https://luckread-w02.internal' + path, {
    method: options.method ?? 'POST',
    headers,
    body,
    ...(options.timeoutMs ? { signal: AbortSignal.timeout(options.timeoutMs) } : {}),
  }))
}

export type BetterAuthPrincipal = {
  active: boolean
  userId: string
  email: string
  username?: string
  accountState?: string
  accountStateVersion?: number
  sessionId?: string
  layer?: string
  roleAssignments?: Array<{
    id: string
    roleId: string
    scopeType: 'global' | 'organization' | 'ip'
    scopeId: string | null
  }>
}

export async function getBetterAuthPrincipal(request: Request): Promise<BetterAuthPrincipal> {
  const response = await callW02('/internal/auth/principal', { request })
  let payload: unknown = null
  try { payload = await response.json() } catch {}
  if (
    response.ok && payload && typeof payload === 'object' &&
    (payload as BetterAuthPrincipal).active === true &&
    typeof (payload as BetterAuthPrincipal).userId === 'string' &&
    typeof (payload as BetterAuthPrincipal).email === 'string'
  ) return payload as BetterAuthPrincipal
  if (response.status === 401 || errorCode(payload) === 'UNAUTHENTICATED') {
    throw new W02AuthClientError(401, 'authentication denied')
  }
  throw new W02AuthClientError(503, 'authentication service unavailable')
}

export type W02SelfIdentityProfile = {
  id: string
  username: string
  email: string
  displayName: string
  bio: string | null
  avatar: string | null
  locale: string | null
  timezone: string | null
  updatedAt: string
}

/**
 * Read the authenticated subject's authoritative W02 profile for a narrowly
 * controlled W01 Payload projection repair. W02 remains the profile authority;
 * this route never accepts a caller-supplied user ID.
 */
export async function getW02SelfIdentityProfile(request: Request): Promise<W02SelfIdentityProfile> {
  const response = await callW02('/internal/identity/profile/me', {
    request,
    method: 'GET',
    headers: {
      'X-LuckRead-Caller': 'W01',
      'X-LuckRead-Transport-Version': '1.0',
    },
  })
  let payload: unknown = null
  try { payload = await response.json() } catch {}
  if (
    response.ok &&
    payload && typeof payload === 'object' &&
    (payload as { data?: unknown }).data &&
    typeof (payload as { data: W02SelfIdentityProfile }).data.id === 'string' &&
    typeof (payload as { data: W02SelfIdentityProfile }).data.username === 'string' &&
    typeof (payload as { data: W02SelfIdentityProfile }).data.email === 'string' &&
    typeof (payload as { data: W02SelfIdentityProfile }).data.displayName === 'string' &&
    typeof (payload as { data: W02SelfIdentityProfile }).data.updatedAt === 'string'
  ) return (payload as { data: W02SelfIdentityProfile }).data

  const code = errorCode(payload)
  const status =
    response.status === 401 || code === 'UNAUTHENTICATED' ? 401 :
    response.status === 403 || code === 'ACCOUNT_NOT_ELIGIBLE' ? 403 :
    response.status === 404 || code === 'NOT_FOUND' ? 404 : 503
  throw new W02AuthClientError(status, 'identity profile projection source is unavailable', code ?? undefined)
}

export type AccountStateTransitionResult = {
  from: string
  to: string
  auditEventId: string
}

export async function transitionAccountState(
  request: Request,
  body: {
    subjectId: string
    targetUserId: string
    to: string
    reason: string
    expectedVersion: number
  },
): Promise<AccountStateTransitionResult> {
  const response = await callW02('/internal/account/transition', { request, body })
  let payload: unknown = null
  try { payload = await response.json() } catch {}
  if (response.ok && payload && typeof payload === 'object') return payload as AccountStateTransitionResult
  const code = errorCode(payload)
  const status =
    response.status === 401 || code === 'UNAUTHENTICATED' ? 401 :
    response.status === 403 || code === 'PERMISSION_DENIED' ? 403 :
    response.status === 404 || code === 'NOT_FOUND' ? 404 :
    response.status === 409 || code === 'INVALID_STATE' ? 409 :
    response.status === 412 || code === 'PRECONDITION_FAILED' ? 412 :
    response.status === 400 || code === 'VALIDATION_FAILED' ? 400 : 503
  throw new W02AuthClientError(status, 'account-state transition failed')
}
