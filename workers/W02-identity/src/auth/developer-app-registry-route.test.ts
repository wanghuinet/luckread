import { describe, expect, it, vi } from 'vitest'
import { handleDeveloperAppRegistryRequest } from './developer-app-registry-route.js'

const app = {
  id: '11111111-1111-4111-8111-111111111111',
  developerSubjectId: 'subject-1',
  developerOrganizationId: 'workspace-1',
  slug: 'sample-app',
  displayName: 'Sample App',
  appType: 'MINI_APP',
  status: 'DRAFT',
  version: 1,
  createdAt: '2026-12-20T00:00:00.000Z',
  updatedAt: '2026-12-20T00:00:00.000Z',
}
const headers = {
  'content-type': 'application/json',
  'X-LuckRead-Caller': 'W01',
  'X-LuckRead-Transport-Version': '1.0',
  authorization: 'Bearer session-fixture',
}
function request(path: string, method: string, body?: unknown, host = 'luckread-w02.internal', extraHeaders: Record<string,string> = {}) {
  return new Request(`https://${host}${path}`, {
    method,
    headers: { ...headers, ...extraHeaders },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}
function dependencies(overrides: Record<string,unknown> = {}) {
  return {
    resolvePrincipal: vi.fn(async () => ({
      userId: 'subject-1', email: 'developer@example.invalid', sessionId: 'session-1',
      accountState: 'ACTIVE', accountStateVersion: 1, layer: 'L4', roleAssignments: [],
    })),
    registry: {
      create: vi.fn(async () => app),
      listForOrganization: vi.fn(async () => [app]),
      getForOrganization: vi.fn(async () => app),
      updateMetadataForOrganization: vi.fn(async () => ({ ...app, slug: 'renamed-app', version: 2 })),
    },
    ...overrides,
  }
}
describe('W02 internal DeveloperApp registry route', () => {
  it('rejects requests outside the W01 service binding before resolving a session', async () => {
    const deps = dependencies()
    const response = await handleDeveloperAppRegistryRequest(request('/internal/developer-apps','GET',undefined,'example.com'), deps as never)
    expect(response.status).toBe(403)
    expect(deps.resolvePrincipal).not.toHaveBeenCalled()
  })
  it('rejects a missing W01 caller marker', async () => {
    const deps = dependencies()
    const response = await handleDeveloperAppRegistryRequest(request('/internal/developer-apps','GET',undefined,'luckread-w02.internal',{'X-LuckRead-Caller':'W06'}), deps as never)
    expect(response.status).toBe(403)
  })
  it('requires an active Better Auth principal', async () => {
    const deps = dependencies({ resolvePrincipal: vi.fn(async () => ({ userId:'subject-1',accountState:'RESTRICTED' })) })
    const response = await handleDeveloperAppRegistryRequest(request('/internal/developer-apps','GET',undefined), deps as never)
    expect(response.status).toBe(403)
    expect(deps.registry.listForOrganization).not.toHaveBeenCalled()
  })
  it('requires L4 for app creation and update even on the private W01 transport', async () => {
    const deps = dependencies({ resolvePrincipal: vi.fn(async () => ({
      userId:'subject-1',email:'developer@example.invalid',sessionId:'session-1',
      accountState:'ACTIVE',accountStateVersion:1,layer:'L3',roleAssignments:[],
    })) })
    const response = await handleDeveloperAppRegistryRequest(request('/internal/developer-apps','POST',{
      organizationId:'workspace-1',slug:'sample-app',displayName:'Sample App',appType:'MINI_APP',
    }), deps as never)
    expect(response.status).toBe(403)
    expect(deps.registry.create).not.toHaveBeenCalled()
  })
  it('derives creator identity from the authenticated principal and rejects caller-supplied identity', async () => {
    const deps = dependencies()
    const response = await handleDeveloperAppRegistryRequest(request('/internal/developer-apps','POST',{
      organizationId:'workspace-1',slug:'sample-app',displayName:'Sample App',appType:'MINI_APP',
      developerSubjectId:'attacker-controlled',
    }), deps as never)
    expect(response.status).toBe(400)
    expect(deps.registry.create).not.toHaveBeenCalled()
  })
  it('creates an app using the W02-authenticated subject, never a body subject', async () => {
    const deps = dependencies()
    const response = await handleDeveloperAppRegistryRequest(request('/internal/developer-apps','POST',{
      organizationId:'workspace-1',slug:'sample-app',displayName:'Sample App',appType:'MINI_APP',
    }), deps as never)
    expect(response.status).toBe(201)
    expect(deps.registry.create).toHaveBeenCalledWith({
      developerSubjectId:'subject-1',developerOrganizationId:'workspace-1',
      slug:'sample-app',displayName:'Sample App',appType:'MINI_APP',
    })
  })
  it('lists and reads apps only through organization-scoped registry methods', async () => {
    const deps = dependencies()
    const list = await handleDeveloperAppRegistryRequest(request('/internal/developer-apps?organizationId=workspace-1','GET'), deps as never)
    const item = await handleDeveloperAppRegistryRequest(request('/internal/developer-apps/11111111-1111-4111-8111-111111111111?organizationId=workspace-1','GET'), deps as never)
    expect(list.status).toBe(200);expect(item.status).toBe(200)
    expect(deps.registry.listForOrganization).toHaveBeenCalledWith('workspace-1',50)
    expect(deps.registry.getForOrganization).toHaveBeenCalledWith(app.id,'workspace-1')
  })
  it('updates with an organization scope and optimistic version', async () => {
    const deps = dependencies()
    const response = await handleDeveloperAppRegistryRequest(request('/internal/developer-apps/11111111-1111-4111-8111-111111111111','PATCH',{
      organizationId:'workspace-1',expectedVersion:1,slug:'renamed-app',displayName:'Renamed App',
    }), deps as never)
    expect(response.status).toBe(200)
    expect(deps.registry.updateMetadataForOrganization).toHaveBeenCalledWith({
      id:app.id,developerOrganizationId:'workspace-1',expectedVersion:1,slug:'renamed-app',displayName:'Renamed App',
    })
  })
})
