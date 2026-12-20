import { callW02, getBetterAuthPrincipal, W02AuthClientError } from '../auth/w02-session-client.js'
import { callW08Creator, W08CreatorClientError } from '../auth/w08-creator-client.js'
import {
  enforcePublicReadRateLimit,
  enforceW01WriteAccountRateLimit,
  enforceW01WriteEndpointRateLimit,
  enforceW01WriteRateLimit,
  rateLimitResponse,
  TrafficLimitError,
} from '../auth/traffic-limit.js'
import type { ContentPrincipal } from '../content/w03-content-client.js'
import { callW06DeveloperAppAudit } from '../moderation/w06-moderation-client.js'

export type DeveloperAppType = 'MINI_APP' | 'GAME'
export type DeveloperAppRecord = {
  id: string
  developerSubjectId: string
  developerOrganizationId: string
  slug: string
  displayName: string
  appType: DeveloperAppType
  status: 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'PUBLISHED' | 'ARCHIVED'
  version: number
  createdAt: string
  updatedAt: string
}
type ApiPrincipal = ContentPrincipal & { userId: string; layer: string }
type Permission = 'developer_app.read' | 'developer_app.create' | 'developer_app.update'
type Dependencies = {
  resolvePrincipal(request: Request, mode: 'read' | 'write', endpoint?: string): Promise<ApiPrincipal | Response>
  authorize(request: Request, organizationId: string, permission: Permission): Promise<Response | null>
  callRegistry(request: Request, path: string, method: 'GET' | 'POST' | 'PATCH', body?: unknown): Promise<Response>
  auditCreated(request: Request, principal: ApiPrincipal, app: DeveloperAppRecord): Promise<Response | null>
  auditUpdateRequested(request: Request, principal: ApiPrincipal, app: DeveloperAppRecord, input: {
    expectedVersion: number; idempotencyKey: string; slug: string; displayName: string
  }): Promise<Response | null>
}

const uuid = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
const orgId = (value: unknown): value is string =>
  typeof value === 'string' && value === value.trim() && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value)
const slug = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/.test(value)
const displayName = (value: unknown): value is string =>
  typeof value === 'string' && value === value.trim() && value.length >= 1 && value.length <= 80
const exactKeys = (value: Record<string, unknown>, keys: string[]) =>
  Object.keys(value).length === keys.length && Object.keys(value).every(key => keys.includes(key))
const requestId = (request: Request) => {
  const value = request.headers.get('X-LuckRead-Request-Id')?.trim()
  return value && /^req_[A-Za-z0-9_-]{1,123}$/.test(value) ? value : 'req_' + crypto.randomUUID().replaceAll('-', '')
}
const error = (request: Request, status: number, code: string, message: string) =>
  Response.json({ error: { code, message, details: {} }, requestId: requestId(request) }, {
    status, headers: { 'cache-control': 'no-store' },
  })
async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  const length = Number(request.headers.get('content-length') ?? 0)
  if (Number.isFinite(length) && length > 8192) return null
  const bytes = await request.arrayBuffer()
  if (bytes.byteLength > 8192) return null
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null
  } catch { return null }
}
function parseApp(value: unknown): DeveloperAppRecord | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const v = value as Record<string, unknown>
  if (!uuid(v.id) || typeof v.developerSubjectId !== 'string' || typeof v.developerOrganizationId !== 'string' ||
      !slug(v.slug) || !displayName(v.displayName) || (v.appType !== 'MINI_APP' && v.appType !== 'GAME') ||
      !['DRAFT','SUBMITTED','APPROVED','PUBLISHED','ARCHIVED'].includes(String(v.status)) ||
      !Number.isSafeInteger(v.version) || Number(v.version) < 1 ||
      typeof v.createdAt !== 'string' || !Number.isFinite(Date.parse(v.createdAt)) ||
      typeof v.updatedAt !== 'string' || !Number.isFinite(Date.parse(v.updatedAt))) return null
  return v as unknown as DeveloperAppRecord
}
async function readEnvelope(response: Response): Promise<unknown> {
  try { return await response.json() } catch { return null }
}
async function upstreamError(request: Request, response: Response): Promise<Response> {
  const payload = await readEnvelope(response)
  const code = payload && typeof payload === 'object' && (payload as {error?:{code?:unknown}}).error &&
    typeof (payload as {error:{code?:unknown}}).error.code === 'string'
      ? (payload as {error:{code:string}}).error.code : 'UPSTREAM_FAILURE'
  const status = response.status === 400 || response.status === 401 || response.status === 403 ||
    response.status === 404 || response.status === 409 || response.status === 412 || response.status === 428
      ? response.status : 503
  return error(request, status, code, status >= 500 ? 'Developer app service unavailable' : 'Developer app request rejected')
}
async function dataFrom(response: Response): Promise<unknown> {
  const payload = await readEnvelope(response)
  return payload && typeof payload === 'object' && 'data' in payload ? (payload as {data:unknown}).data : null
}

async function defaultResolvePrincipal(request: Request, mode: 'read' | 'write', endpoint?: string): Promise<ApiPrincipal | Response> {
  try {
    if (mode === 'write') await enforceW01WriteRateLimit(request)
    else await enforcePublicReadRateLimit(request)
    const principal = await getBetterAuthPrincipal(request)
    if (!principal.active) return error(request, 401, 'UNAUTHENTICATED', 'Authentication required')
    const layer = principal.layer ?? ''
    if (mode === 'write' ? !/^L[4-8]$/.test(layer) : !/^L[3-8]$/.test(layer))
      return error(request, 403, 'PERMISSION_DENIED', 'Developer verification is required')
    if (mode === 'write') {
      await enforceW01WriteAccountRateLimit(principal.userId)
      await enforceW01WriteEndpointRateLimit(endpoint ?? 'developer-app.write')
    }
    return {
      userId: principal.userId,
      layer,
      verified: principal.roleAssignments?.some(role => role.roleId === 'verified_user') === true,
    }
  } catch (cause) {
    if (cause instanceof TrafficLimitError) return rateLimitResponse(request)
    if (cause instanceof W02AuthClientError && cause.status === 401)
      return error(request, 401, 'UNAUTHENTICATED', 'Authentication required')
    return error(request, 503, 'AUTHENTICATION_UNAVAILABLE', 'Authentication service unavailable')
  }
}

async function defaultAuthorize(request: Request, organizationId: string, permission: Permission): Promise<Response | null> {
  try {
    const authzHeaders = new Headers(request.headers)
    authzHeaders.delete('content-length')
    authzHeaders.set('content-type','application/json')
    const authzRequest = new Request(request.url, {
      method: 'POST',
      headers: authzHeaders,
      body: JSON.stringify({
        action: permission,
        resourceType: 'DeveloperApp',
        resourceAttributes: { organizationId },
      }),
    })
    const response = await callW08Creator(authzRequest, '/internal/authz/check-permission', 'POST')
    if (!response.ok) return error(request, response.status >= 500 ? 503 : 403,
      response.status >= 500 ? 'AUTHORIZATION_UNAVAILABLE' : 'PERMISSION_DENIED',
      'Developer organization permission denied')
    const payload = await readEnvelope(response)
    if (!payload || typeof payload !== 'object' || (payload as {decision?:unknown}).decision !== 'ALLOW')
      return error(request, 403, 'PERMISSION_DENIED', 'Developer organization permission denied')
    return null
  } catch (cause) {
    const status = cause instanceof W08CreatorClientError ? cause.status : 503
    return error(request, status >= 500 ? 503 : 403, 'AUTHORIZATION_UNAVAILABLE', 'Authorization service unavailable')
  }
}

async function defaultCallRegistry(request: Request, path: string, method: 'GET' | 'POST' | 'PATCH', body?: unknown) {
  return callW02(path, {
    request,
    method,
    ...(body === undefined ? {} : { body }),
    headers: { 'X-LuckRead-Caller': 'W01', 'X-LuckRead-Transport-Version': '1.0' },
  })
}

async function defaultAuditCreated(request: Request, principal: ApiPrincipal, app: DeveloperAppRecord): Promise<Response | null> {
  try {
    const response = await callW06DeveloperAppAudit({
      request, principal,
      body: {
        eventId: 'evt_developer_app_created_' + app.id,
        operation: 'CREATED',
        appId: app.id,
        organizationId: app.developerOrganizationId,
        appType: app.appType,
        slug: app.slug,
        displayName: app.displayName,
        status: 'DRAFT',
        version: app.version,
        occurredAt: app.createdAt,
      },
    })
    return response.ok ? null : error(request, response.status === 409 ? 409 : 503, 'AUDIT_CONFIRMATION_FAILED', 'Developer app audit confirmation failed')
  } catch {
    return error(request, 503, 'AUDIT_UNAVAILABLE', 'Developer app audit service unavailable')
  }
}

async function defaultAuditUpdateRequested(request: Request, principal: ApiPrincipal, app: DeveloperAppRecord, input: {
  expectedVersion: number; idempotencyKey: string; slug: string; displayName: string
}): Promise<Response | null> {
  try {
    const response = await callW06DeveloperAppAudit({
      request, principal,
      body: {
        eventId: 'evt_developer_app_update_' + app.id + '_v' + input.expectedVersion + '_' + input.idempotencyKey,
        operation: 'UPDATE_REQUESTED',
        appId: app.id,
        organizationId: app.developerOrganizationId,
        appType: app.appType,
        slug: input.slug,
        displayName: input.displayName,
        status: 'DRAFT',
        version: input.expectedVersion,
        expectedVersion: input.expectedVersion,
        idempotencyKey: input.idempotencyKey,
      },
    })
    return response.ok ? null : error(request, response.status === 409 ? 409 : 503, 'AUDIT_CONFIRMATION_FAILED', 'Developer app update audit confirmation failed')
  } catch {
    return error(request, 503, 'AUDIT_UNAVAILABLE', 'Developer app audit service unavailable')
  }
}

export function createDeveloperAppApi(overrides: Partial<Dependencies> = {}) {
  const deps: Dependencies = {
    resolvePrincipal: defaultResolvePrincipal,
    authorize: defaultAuthorize,
    callRegistry: defaultCallRegistry,
    auditCreated: defaultAuditCreated,
    auditUpdateRequested: defaultAuditUpdateRequested,
    ...overrides,
  }
  return {
    async list(request: Request): Promise<Response> {
      const organizationId = new URL(request.url).searchParams.get('organizationId')
      const limitRaw = new URL(request.url).searchParams.get('limit')
      const limit = limitRaw === null ? 50 : Number(limitRaw)
      if (!orgId(organizationId) || !Number.isSafeInteger(limit) || limit < 1 || limit > 100)
        return error(request, 400, 'VALIDATION_FAILED', 'organizationId and a valid limit are required')
      const principal = await deps.resolvePrincipal(request, 'read')
      if (principal instanceof Response) return principal
      const denied = await deps.authorize(request, organizationId, 'developer_app.read')
      if (denied) return denied
      let response: Response
      try { response = await deps.callRegistry(request, '/internal/developer-apps?organizationId=' + encodeURIComponent(organizationId) + '&limit=' + limit, 'GET') }
      catch { return error(request, 503, 'DEVELOPER_APP_SERVICE_UNAVAILABLE', 'Developer app service unavailable') }
      if (!response.ok) return upstreamError(request, response)
      const data = await dataFrom(response)
      const items = data && typeof data === 'object' && Array.isArray((data as {items?:unknown}).items)
        ? (data as {items:unknown[]}).items.map(parseApp) : null
      if (!items || items.some(item => item === null)) return error(request, 503, 'INVALID_UPSTREAM_RESPONSE', 'Developer app response invalid')
      return Response.json({ data: { items } }, { headers: { 'cache-control': 'no-store' } })
    },
    async get(request: Request, appId: string): Promise<Response> {
      const organizationId = new URL(request.url).searchParams.get('organizationId')
      if (!uuid(appId) || !orgId(organizationId)) return error(request, 400, 'VALIDATION_FAILED', 'appId and organizationId are required')
      const principal = await deps.resolvePrincipal(request, 'read')
      if (principal instanceof Response) return principal
      const denied = await deps.authorize(request, organizationId, 'developer_app.read')
      if (denied) return denied
      let response: Response
      try { response = await deps.callRegistry(request, '/internal/developer-apps/' + appId + '?organizationId=' + encodeURIComponent(organizationId), 'GET') }
      catch { return error(request, 503, 'DEVELOPER_APP_SERVICE_UNAVAILABLE', 'Developer app service unavailable') }
      if (!response.ok) return upstreamError(request, response)
      const app = parseApp(await dataFrom(response))
      return app ? Response.json({ data: app }, { headers: { 'cache-control': 'no-store' } })
        : error(request, 503, 'INVALID_UPSTREAM_RESPONSE', 'Developer app response invalid')
    },
    async create(request: Request): Promise<Response> {
      const body = await readBody(request)
      if (!body || !exactKeys(body,['organizationId','slug','displayName','appType']) ||
          !orgId(body.organizationId) || !slug(body.slug) || !displayName(body.displayName) ||
          (body.appType !== 'MINI_APP' && body.appType !== 'GAME'))
        return error(request, 400, 'VALIDATION_FAILED', 'Invalid developer app registration request')
      const principal = await deps.resolvePrincipal(request, 'write', 'developer-app.create')
      if (principal instanceof Response) return principal
      const denied = await deps.authorize(request, body.organizationId, 'developer_app.create')
      if (denied) return denied
      let response: Response
      try {
        response = await deps.callRegistry(request, '/internal/developer-apps', 'POST', {
          organizationId: body.organizationId, slug: body.slug, displayName: body.displayName, appType: body.appType,
        })
      } catch { return error(request, 503, 'DEVELOPER_APP_SERVICE_UNAVAILABLE', 'Developer app service unavailable') }
      if (!response.ok) return upstreamError(request, response)
      const app = parseApp(await dataFrom(response))
      if (!app) return error(request, 503, 'INVALID_UPSTREAM_RESPONSE', 'Developer app response invalid')
      const auditFailure = await deps.auditCreated(request, principal, app)
      if (auditFailure) return auditFailure
      return Response.json({ data: app }, { status: 201, headers: { 'cache-control': 'no-store' } })
    },
    async update(request: Request, appId: string): Promise<Response> {
      const body = await readBody(request)
      const idempotencyKey = request.headers.get('Idempotency-Key')?.trim() ?? ''
      if (!uuid(appId) || !body || !exactKeys(body,['organizationId','expectedVersion','slug','displayName']) ||
          !orgId(body.organizationId) || !Number.isSafeInteger(body.expectedVersion) || Number(body.expectedVersion) < 1 ||
          !slug(body.slug) || !displayName(body.displayName) || !/^[A-Za-z0-9_-]{16,128}$/.test(idempotencyKey))
        return error(request, 400, 'VALIDATION_FAILED', 'Invalid developer app update request')
      const principal = await deps.resolvePrincipal(request, 'write', 'developer-app.update')
      if (principal instanceof Response) return principal
      const denied = await deps.authorize(request, body.organizationId, 'developer_app.update')
      if (denied) return denied
      let currentResponse: Response
      try {
        currentResponse = await deps.callRegistry(request, '/internal/developer-apps/' + appId + '?organizationId=' + encodeURIComponent(body.organizationId), 'GET')
      } catch { return error(request, 503, 'DEVELOPER_APP_SERVICE_UNAVAILABLE', 'Developer app service unavailable') }
      if (!currentResponse.ok) return upstreamError(request, currentResponse)
      const current = parseApp(await dataFrom(currentResponse))
      if (!current) return error(request, 503, 'INVALID_UPSTREAM_RESPONSE', 'Developer app response invalid')
      if (current.version !== body.expectedVersion) return error(request, 409, 'VERSION_CONFLICT', 'Developer app changed; reload before updating')
      const auditFailure = await deps.auditUpdateRequested(request, principal, current, {
        expectedVersion: Number(body.expectedVersion), idempotencyKey, slug: body.slug, displayName: body.displayName,
      })
      if (auditFailure) return auditFailure
      let response: Response
      try {
        response = await deps.callRegistry(request, '/internal/developer-apps/' + appId, 'PATCH', {
          organizationId: body.organizationId, expectedVersion: Number(body.expectedVersion),
          slug: body.slug, displayName: body.displayName,
        })
      } catch { return error(request, 503, 'DEVELOPER_APP_SERVICE_UNAVAILABLE', 'Developer app service unavailable') }
      if (!response.ok) return upstreamError(request, response)
      const app = parseApp(await dataFrom(response))
      return app ? Response.json({ data: app }, { headers: { 'cache-control': 'no-store' } })
        : error(request, 503, 'INVALID_UPSTREAM_RESPONSE', 'Developer app response invalid')
    },
  }
}

const api = createDeveloperAppApi()
export const listDeveloperApps = (request: Request) => api.list(request)
export const getDeveloperApp = (request: Request, appId: string) => api.get(request, appId)
export const createDeveloperApp = (request: Request) => api.create(request)
export const updateDeveloperApp = (request: Request, appId: string) => api.update(request, appId)
