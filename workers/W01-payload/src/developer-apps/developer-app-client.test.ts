import { describe, expect, it, vi } from 'vitest'
import { createDeveloperAppApi } from './developer-app-client.js'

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
const principal = { userId: 'subject-1', layer: 'L4', verified: true }
const request = (method: string, path = '/api/v1/developer/apps', body?: unknown, headers: Record<string,string> = {}) =>
  new Request('https://luckread.test' + path, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
function dependencies(overrides: Record<string,unknown> = {}) {
  return {
    resolvePrincipal: vi.fn(async () => principal),
    authorize: vi.fn(async () => null),
    callRegistry: vi.fn(async (_request:Request,_path:string,method:string) =>
      method === 'GET'
        ? Response.json({data:{items:[app]}})
        : Response.json({data:app},{status:201})),
    auditCreated: vi.fn(async () => null),
    auditUpdateRequested: vi.fn(async () => null),
    ...overrides,
  }
}
describe('W01 DeveloperApp API orchestration', () => {
  it('authorizes organization read before listing through W02', async () => {
    const deps = dependencies()
    const api = createDeveloperAppApi(deps as never)
    const response = await api.list(request('GET','/api/v1/developer/apps?organizationId=workspace-1'))
    expect(response.status).toBe(200)
    expect(deps.authorize).toHaveBeenCalledWith(expect.any(Request),'workspace-1','developer_app.read')
    expect(deps.callRegistry).toHaveBeenCalledWith(expect.any(Request),'/internal/developer-apps?organizationId=workspace-1&limit=50','GET')
  })
  it('never calls W02 when W08 denies organization permission', async () => {
    const denied = Response.json({error:{code:'PERMISSION_DENIED'}},{status:403})
    const deps = dependencies({authorize:vi.fn(async()=>denied)})
    const api = createDeveloperAppApi(deps as never)
    const response = await api.create(request('POST',undefined,{
      organizationId:'workspace-1',slug:'sample-app',displayName:'Sample App',appType:'MINI_APP',
    }))
    expect(response.status).toBe(403)
    expect(deps.callRegistry).not.toHaveBeenCalled()
    expect(deps.auditCreated).not.toHaveBeenCalled()
  })
  it('writes through W02 and requires durable W06 creation audit before returning success', async () => {
    const order:string[]=[]
    const deps=dependencies({
      authorize:vi.fn(async()=>{order.push('W08');return null}),
      callRegistry:vi.fn(async()=>{order.push('W02');return Response.json({data:app},{status:201})}),
      auditCreated:vi.fn(async()=>{order.push('W06');return null}),
    })
    const api=createDeveloperAppApi(deps as never)
    const response=await api.create(request('POST',undefined,{
      organizationId:'workspace-1',slug:'sample-app',displayName:'Sample App',appType:'MINI_APP',
    }))
    expect(response.status).toBe(201)
    expect(order).toEqual(['W08','W02','W06'])
    expect(deps.auditCreated).toHaveBeenCalledWith(expect.any(Request),principal,app)
  })
  it('fails closed when W06 cannot durably confirm creation audit', async () => {
    const deps=dependencies({auditCreated:vi.fn(async()=>Response.json({error:{code:'AUDIT_UNAVAILABLE'}},{status:503}))})
    const api=createDeveloperAppApi(deps as never)
    const response=await api.create(request('POST',undefined,{
      organizationId:'workspace-1',slug:'sample-app',displayName:'Sample App',appType:'MINI_APP',
    }))
    expect(response.status).toBe(503)
  })
  it('records W06 update intent before the version-fenced W02 mutation', async () => {
    const order:string[]=[]
    const updated={...app,slug:'renamed-app',displayName:'Renamed App',version:2}
    const deps=dependencies({
      authorize:vi.fn(async()=>{order.push('W08');return null}),
      callRegistry:vi.fn(async(_request:Request,_path:string,method:string)=>{
        order.push(method==='GET'?'W02_READ':'W02_UPDATE')
        return method==='GET'?Response.json({data:app}):Response.json({data:updated})
      }),
      auditUpdateRequested:vi.fn(async()=>{order.push('W06_INTENT');return null}),
    })
    const api=createDeveloperAppApi(deps as never)
    const response=await api.update(request('PATCH','/api/v1/developer/apps/'+app.id,{
      organizationId:'workspace-1',expectedVersion:1,slug:'renamed-app',displayName:'Renamed App',
    },{'Idempotency-Key':'update_key_00000001'}),app.id)
    expect(response.status).toBe(200)
    expect(order).toEqual(['W08','W02_READ','W06_INTENT','W02_UPDATE'])
    expect(deps.auditUpdateRequested).toHaveBeenCalledWith(expect.any(Request),principal,app,{
      expectedVersion:1,idempotencyKey:'update_key_00000001',slug:'renamed-app',displayName:'Renamed App',
    })
  })
  it('rejects stale versions before writing an audit intent or mutation', async () => {
    const deps=dependencies({callRegistry:vi.fn(async()=>Response.json({data:{...app,version:2}}))})
    const api=createDeveloperAppApi(deps as never)
    const response=await api.update(request('PATCH','/api/v1/developer/apps/'+app.id,{
      organizationId:'workspace-1',expectedVersion:1,slug:'renamed-app',displayName:'Renamed App',
    },{'Idempotency-Key':'update_key_00000001'}),app.id)
    expect(response.status).toBe(409)
    expect(deps.auditUpdateRequested).not.toHaveBeenCalled()
    expect(deps.callRegistry).toHaveBeenCalledTimes(1)
  })
})
