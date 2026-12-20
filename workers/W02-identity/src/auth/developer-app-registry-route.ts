import {
  DeveloperAppRegistryError,
  type CreateDeveloperAppInput,
  type DeveloperAppRecord,
  type DeveloperAppType,
  type UpdateDeveloperAppOrganizationInput,
} from '../neon/developer-app-registry-postgres.js'
import type { AuthenticatedPrincipal } from './principal.js'

type Registry = {
  create(input: CreateDeveloperAppInput): Promise<DeveloperAppRecord>
  listForOrganization(organizationId: string, limit?: number): Promise<DeveloperAppRecord[]>
  getForOrganization(id: string, organizationId: string): Promise<DeveloperAppRecord>
  updateMetadataForOrganization(input: UpdateDeveloperAppOrganizationInput): Promise<DeveloperAppRecord>
}
type Dependencies = {
  registry: Registry
  resolvePrincipal: () => Promise<AuthenticatedPrincipal | null>
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
})
const uuid = (v: unknown): v is string =>
  typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v)
const organizationId = (v: unknown): v is string =>
  typeof v === 'string' && v === v.trim() && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(v)
const slug = (v: unknown): v is string =>
  typeof v === 'string' && /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/.test(v)
const displayName = (v: unknown): v is string =>
  typeof v === 'string' && v === v.trim() && v.length >= 1 && v.length <= 80
const exactKeys = (v: Record<string, unknown>, keys: string[]) =>
  Object.keys(v).every(k => keys.includes(k)) && keys.every(k => Object.prototype.hasOwnProperty.call(v, k))
async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  const length = Number(request.headers.get('content-length') ?? 0)
  if (Number.isFinite(length) && length > 8192) return null
  const raw = await request.arrayBuffer()
  if (raw.byteLength > 8192) return null
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(raw))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null
  } catch { return null }
}
function errorResponse(error: unknown): Response {
  if (error instanceof DeveloperAppRegistryError) {
    const status = error.code === 'INVALID_INPUT' ? 400
      : error.code === 'NOT_FOUND' ? 404
      : error.code === 'SLUG_CONFLICT' || error.code === 'VERSION_CONFLICT' ? 409 : 503
    return json({ error: { code: error.code, message: error.message } }, status)
  }
  return json({ error: { code: 'SERVICE_UNAVAILABLE', message: 'developer app registry unavailable' } }, 503)
}

/** W01-only internal transport. Organization membership is checked by W08 before W01 calls this route. */
export async function handleDeveloperAppRegistryRequest(
  request: Request,
  dependencies: Dependencies,
): Promise<Response> {
  const url = new URL(request.url)
  if (
    url.hostname !== 'luckread-w02.internal' ||
    request.headers.get('X-LuckRead-Caller') !== 'W01' ||
    request.headers.get('X-LuckRead-Transport-Version') !== '1.0'
  ) return json({ error: { code: 'FORBIDDEN', message: 'authorized W01 service boundary required' } }, 403)

  const principal = await dependencies.resolvePrincipal()
  if (!principal) return json({ error: { code: 'UNAUTHENTICATED', message: 'authentication required' } }, 401)
  if (principal.accountState !== 'ACTIVE') return json({ error: { code: 'ACCOUNT_NOT_ELIGIBLE', message: 'account is not active' } }, 403)
  const layer = Number(String(principal.layer ?? '').replace(/^L/, ''))
  const requiredLayer = request.method === 'GET' ? 3 : 4
  if (!Number.isInteger(layer) || layer < requiredLayer) return json({ error: { code: 'PERMISSION_DENIED', message: 'developer verification layer is required' } }, 403)

  const collection = url.pathname === '/internal/developer-apps'
  const item = url.pathname.match(/^\/internal\/developer-apps\/([0-9a-f-]{36})$/i)
  if (collection && request.method === 'GET') {
    const org = url.searchParams.get('organizationId')
    const limitRaw = url.searchParams.get('limit')
    const limit = limitRaw === null ? 50 : Number(limitRaw)
    if (!organizationId(org) || !Number.isSafeInteger(limit) || limit < 1 || limit > 100)
      return json({ error: { code: 'VALIDATION_FAILED', message: 'invalid organization-scoped list request' } }, 400)
    try {
      const items = await dependencies.registry.listForOrganization(org, limit)
      return json({ data: { items } })
    } catch (error) { return errorResponse(error) }
  }
  if (item && request.method === 'GET') {
    const org = url.searchParams.get('organizationId')
    if (!organizationId(org)) return json({ error: { code: 'VALIDATION_FAILED', message: 'organizationId is required' } }, 400)
    try {
      return json({ data: await dependencies.registry.getForOrganization(item[1], org) })
    } catch (error) { return errorResponse(error) }
  }
  if (collection && request.method === 'POST') {
    const body = await readBody(request)
    if (!body || !exactKeys(body, ['organizationId','slug','displayName','appType']) ||
        !organizationId(body.organizationId) || !slug(body.slug) || !displayName(body.displayName) ||
        (body.appType !== 'MINI_APP' && body.appType !== 'GAME'))
      return json({ error: { code: 'VALIDATION_FAILED', message: 'invalid developer app registration request' } }, 400)
    try {
      const data = await dependencies.registry.create({
        developerSubjectId: principal.userId,
        developerOrganizationId: body.organizationId,
        slug: body.slug,
        displayName: body.displayName,
        appType: body.appType as DeveloperAppType,
      })
      return json({ data }, 201)
    } catch (error) { return errorResponse(error) }
  }
  if (item && request.method === 'PATCH') {
    const body = await readBody(request)
    if (!body || !exactKeys(body, ['organizationId','expectedVersion','slug','displayName']) ||
        !organizationId(body.organizationId) || !Number.isSafeInteger(body.expectedVersion) ||
        Number(body.expectedVersion) < 1 || !slug(body.slug) || !displayName(body.displayName))
      return json({ error: { code: 'VALIDATION_FAILED', message: 'invalid developer app update request' } }, 400)
    try {
      const data = await dependencies.registry.updateMetadataForOrganization({
        id: item[1],
        developerOrganizationId: body.organizationId,
        expectedVersion: Number(body.expectedVersion),
        slug: body.slug,
        displayName: body.displayName,
      })
      return json({ data })
    } catch (error) { return errorResponse(error) }
  }
  return json({ error: { code: 'NOT_FOUND', message: 'developer app route not found' } }, 404)
}
