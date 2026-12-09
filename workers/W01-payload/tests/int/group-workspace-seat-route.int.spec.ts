import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  events: [] as string[],
  w08Response: null as Response | null,
  denyAction: null as string | null,
  principal: { userId: 'workspace_admin_001', layer: 'L2', verified: true },
  members: [{
    membershipId: 'mem_member_001', subjectId: 'subject_member_001', role: 'member',
    status: 'ACTIVE', version: 3,
  }],
  w07Response: null as Response | null,
  w07Calls: 0,
  failW07CallNumber: null as number | null,
}))
vi.mock('../../src/auth/w08-creator-client.js', () => ({
  callW08Creator: vi.fn(async (_request: Request, path: string, method: string) => {
    mocks.events.push('W08:' + method + ':' + path)
    if (method === 'GET') return Response.json({ data: { organizationId: 'org_team_001', members: mocks.members } })
    return mocks.w08Response ?? new Response(null, { status: 204 })
  }),
  creatorServiceUnavailable: vi.fn(() => Response.json({ error: 'SERVICE_UNAVAILABLE' }, { status: 503 })),
}))
vi.mock('../../src/subscription/w07-subscription-client.js', () => ({
  resolveCookieSubscriptionPrincipal: vi.fn(async () => mocks.principal),
  callW07Subscription: vi.fn(async (input: { pathname: string }) => {
    mocks.events.push('W07:' + input.pathname)
    mocks.w07Calls += 1
    if (mocks.failW07CallNumber === mocks.w07Calls) return Response.json({ error: { code: 'TEMPORARY_FAILURE' } }, { status: 503 })
    return mocks.w07Response ?? Response.json({ data: { assigned: true, replayed: false } })
  }),
}))
vi.mock('../../src/commerce/w07-commerce-client.js', () => ({
  authorizeGroupWorkspacePermission: vi.fn(async (_request: Request, _workspaceId: string, action: string) => {
    mocks.events.push('AUTHZ:' + action)
    return mocks.denyAction === action ? Response.json({ error: { code: 'PERMISSION_DENIED' } }, { status: 403 }) : null
  }),
}))
vi.mock('../../src/moderation/w06-moderation-client.js', () => ({
  callW06GroupWorkspaceOperationRequestAudit: vi.fn(async () => {
    mocks.events.push('W06:AUDIT')
    return new Response(null, { status: 201 })
  }),
}))

import { DELETE, POST } from '../../src/app/api/v1/group-workspaces/[[...segments]]/route.js'
import { callW07Subscription } from '../../src/subscription/w07-subscription-client.js'

const params = (segments: string[]) => ({ params: Promise.resolve({ segments }) })

describe('W01 Group Workspace paid seat orchestration', () => {
  beforeEach(() => {
    mocks.events.length = 0
    mocks.w08Response = null
    mocks.denyAction = null
    mocks.w07Response = null
    mocks.w07Calls = 0
    mocks.failW07CallNumber = null
    mocks.members = [{
      membershipId: 'mem_member_001', subjectId: 'subject_member_001', role: 'member',
      status: 'ACTIVE', version: 3,
    }]
    vi.mocked(callW07Subscription).mockClear()
  })

  it('assigns a paid seat only after exact-scope CASL authorization and W08 active membership/version checks', async () => {
    const request = new Request('https://luckread.example/api/v1/group-workspaces/org_team_001/members/mem_member_001/seat', {
      method: 'POST', headers: { 'If-Match': '"3"', 'X-LuckRead-Correlation-Id': 'seat-assign-correlation' },
    })
    const response = await POST(request, params(['org_team_001','members','mem_member_001','seat']))
    expect(response.status).toBe(200)
    expect(mocks.events.indexOf('W06:AUDIT')).toBeLessThan(mocks.events.indexOf('AUTHZ:organization.member.manage'))
    expect(mocks.events.indexOf('AUTHZ:organization.member.manage')).toBeLessThan(mocks.events.findIndex(x => x.startsWith('W08:GET:')))
    expect(mocks.events.findIndex(x => x.startsWith('W08:GET:'))).toBeLessThan(mocks.events.indexOf('W07:/internal/group-seat-pools/w01/assign'))
    expect(mocks.events.filter(x => x.startsWith('W08:GET:'))).toHaveLength(2)
    expect(callW07Subscription).toHaveBeenCalledWith(expect.objectContaining({
      pathname: '/internal/group-seat-pools/w01/assign',
      method: 'POST',
      body: {
        groupWorkspaceId: 'org_team_001',
        membershipId: 'mem_member_001',
        beneficiaryUserId: 'subject_member_001',
      },
    }))
  })

  it('does not assign when W08 CASL denies the exact workspace', async () => {
    mocks.denyAction = 'organization.member.manage'
    const response = await POST(new Request('https://luckread.example/api/v1/group-workspaces/org_team_001/members/mem_member_001/seat', {
      method: 'POST', headers: { 'If-Match': '"3"' },
    }), params(['org_team_001','members','mem_member_001','seat']))
    expect(response.status).toBe(403)
    expect(mocks.events.some(x => x.startsWith('W07:'))).toBe(false)
    expect(mocks.events.some(x => x.startsWith('W08:GET:'))).toBe(false)
  })

  it('rejects a stale membership version before W07 assignment', async () => {
    mocks.members = [{ ...mocks.members[0]!, version: 4 }]
    const response = await POST(new Request('https://luckread.example/api/v1/group-workspaces/org_team_001/members/mem_member_001/seat', {
      method: 'POST', headers: { 'If-Match': '"3"' },
    }), params(['org_team_001','members','mem_member_001','seat']))
    expect(response.status).toBe(412)
    expect(mocks.events.some(x => x.startsWith('W07:'))).toBe(false)
  })

  it('reclaims before W08 removal and repeats the idempotent reclaim after W08 commits', async () => {
    const response = await DELETE(new Request('https://luckread.example/api/v1/group-workspaces/org_team_001/members/mem_member_001', {
      method: 'DELETE', headers: { 'If-Match': '"3"', 'X-LuckRead-Correlation-Id': 'seat-remove-correlation' },
    }), params(['org_team_001','members','mem_member_001']))
    expect(response.status).toBe(204)
    const pre = mocks.events.indexOf('W07:/internal/group-seat-pools/w01/reclaim')
    const remove = mocks.events.indexOf('W08:DELETE:/api/v1/group-workspaces/org_team_001/members/mem_member_001')
    const post = mocks.events.lastIndexOf('W07:/internal/group-seat-pools/w01/reclaim')
    expect(pre).toBeGreaterThan(-1)
    expect(pre).toBeLessThan(remove)
    expect(remove).toBeLessThan(post)
    expect(mocks.events.filter(x => x === 'W07:/internal/group-seat-pools/w01/reclaim')).toHaveLength(2)
  })

  it('recovers a failed final seat reclaim on an idempotent retry after W08 removal committed', async () => {
    mocks.failW07CallNumber = 2
    const first = await DELETE(new Request('https://luckread.example/api/v1/group-workspaces/org_team_001/members/mem_member_001', {
      method: 'DELETE', headers: { 'If-Match': '"3"', 'X-LuckRead-Correlation-Id': 'seat-remove-recovery' },
    }), params(['org_team_001','members','mem_member_001']))
    expect(first.status).toBe(503)
    expect(mocks.events.filter(x => x === 'W07:/internal/group-seat-pools/w01/reclaim')).toHaveLength(2)

    // Model the committed W08 state after the failed final W07 call.
    mocks.members = [{ ...mocks.members[0]!, status: 'REMOVED', version: 4 }]
    mocks.w07Calls = 0
    mocks.failW07CallNumber = null
    mocks.events.length = 0
    const retry = await DELETE(new Request('https://luckread.example/api/v1/group-workspaces/org_team_001/members/mem_member_001', {
      method: 'DELETE', headers: { 'If-Match': '"3"', 'X-LuckRead-Correlation-Id': 'seat-remove-recovery' },
    }), params(['org_team_001','members','mem_member_001']))
    expect(retry.status).toBe(204)
    expect(mocks.events).toContain('W07:/internal/group-seat-pools/w01/reclaim')
    expect(mocks.events.some(x => x.startsWith('W08:DELETE:'))).toBe(false)
  })

  it('reclaims the paid seat when a departed LEFT membership is retried', async () => {
    mocks.members = [{ ...mocks.members[0]!, status: 'LEFT', version: 4 }]
    const response = await DELETE(new Request('https://luckread.example/api/v1/group-workspaces/org_team_001/members/mem_member_001', {
      method: 'DELETE', headers: { 'If-Match': '"3"', 'X-LuckRead-Correlation-Id': 'left-seat-recovery' },
    }), params(['org_team_001','members','mem_member_001']))
    expect(response.status).toBe(204)
    expect(mocks.events).toContain('W07:/internal/group-seat-pools/w01/reclaim')
    expect(mocks.events.some(x => x.startsWith('W08:DELETE:'))).toBe(false)
  })

  it('requires the separate Owner role permission before reclaiming an Owner seat', async () => {
    mocks.members = [
      { membershipId: 'mem_owner_001', subjectId: 'subject_owner_001', role: 'owner', status: 'ACTIVE', version: 3 },
      { membershipId: 'mem_owner_002', subjectId: 'subject_owner_002', role: 'owner', status: 'ACTIVE', version: 3 },
    ]
    mocks.denyAction = 'organization.role.manage'
    const response = await DELETE(new Request('https://luckread.example/api/v1/group-workspaces/org_team_001/members/mem_owner_001', {
      method: 'DELETE', headers: { 'If-Match': '"3"' },
    }), params(['org_team_001','members','mem_owner_001']))
    expect(response.status).toBe(403)
    expect(mocks.events).toContain('AUTHZ:organization.role.manage')
    expect(mocks.events.some(x => x.startsWith('W07:'))).toBe(false)
  })
})
