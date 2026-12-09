import { describe, expect, it, vi } from 'vitest'
import { createW08CreatorWorker } from './worker.js'
import type { W08GroupWorkspaceStore, GroupWorkspaceMemberRow } from './group-workspace-store.js'

const workspace = {
  organization_id: 'org_team_001',
  type: 'GROUP_WORKSPACE' as const,
  name: 'Research team',
  status: 'ACTIVE' as const,
  version: 1,
  created_at: '2026-12-08T00:00:00.000Z',
  updated_at: '2026-12-08T00:00:00.000Z',
}

const activeMember = (overrides: Partial<GroupWorkspaceMemberRow> = {}): GroupWorkspaceMemberRow => ({
  membership_id: 'mem_member_001',
  organization_id: workspace.organization_id,
  subject_id: 'subject_member_001',
  role: 'member',
  status: 'ACTIVE',
  version: 3,
  joined_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
  ended_at: null,
  created_at: '2026-12-01T00:00:00.000Z',
  ...overrides,
})

class MemoryGroupWorkspaceStore implements W08GroupWorkspaceStore {
  members: GroupWorkspaceMemberRow[] = [activeMember()]
  roleChanges: Array<Record<string, unknown>> = []
  removals: Array<Record<string, unknown>> = []
  async create(): Promise<never> { throw new Error('not used') }
  async findById(organizationId: string) { return organizationId === workspace.organization_id ? workspace : null }
  async listForSubject() { return [] }
  async listMembers(organizationId: string) { return this.members.filter((member) => member.organization_id === organizationId) }
  async changeMemberRole(input: { organizationId: string; membershipId: string; role: 'owner'|'admin'|'member'; expectedVersion: number; now: string }) {
    this.roleChanges.push(input)
    const target = this.members.find((member) => member.organization_id === input.organizationId && member.membership_id === input.membershipId)
    if (!target || target.status !== 'ACTIVE' || target.version !== input.expectedVersion) return false
    this.members = this.members.map((member) => member.membership_id === input.membershipId
      ? { ...member, role: input.role, version: member.version + 1, updated_at: input.now } : member)
    return true
  }
  async endMembership(input: { organizationId: string; membershipId: string; actorSubjectId: string; status: 'LEFT'|'REMOVED'; expectedVersion: number; now: string }) {
    this.removals.push(input)
    const target = this.members.find((member) => member.organization_id === input.organizationId && member.membership_id === input.membershipId)
    if (!target || target.status !== 'ACTIVE' || target.version !== input.expectedVersion) return false
    this.members = this.members.map((member) => member.membership_id === input.membershipId
      ? { ...member, status: input.status, version: member.version + 1, ended_at: input.now, updated_at: input.now } : member)
    return true
  }
}

const principal = {
  active: true,
  userId: 'subject_owner_001',
  email: 'owner@example.test',
  accountState: 'ACTIVE',
  layer: 'L2',
}

function request(path: string, method: string, body?: unknown, headers?: HeadersInit) {
  const out = new Headers(headers)
  out.set('Authorization', 'Bearer test-session')
  if (body !== undefined) out.set('content-type', 'application/json')
  return new Request('https://luckread-w08-creator.internal' + path, {
    method, headers: out, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}

function harness(store = new MemoryGroupWorkspaceStore(), allowed = true, deniedAction: string | null = null) {
  const auth = {
    async fetch(incoming: Request) {
      if (new URL(incoming.url).pathname === '/internal/auth/principal') return Response.json(principal)
      throw new Error('Unexpected W02 request')
    },
  }
  const authorize = vi.fn(async (_request: Request, _env: unknown, action: string) => allowed && action !== deniedAction ? null : Response.json({
    error: { code: 'PERMISSION_DENIED', message: 'Organization permission required', details: {} },
  }, { status: 403 }))
  const worker = createW08CreatorWorker({
    getGroupWorkspaceStore: () => store,
    authorizeGroupWorkspaceAction: authorize as never,
  })
  const env = { W02_AUTH: auth as never } as never
  return { store, authorize, worker, env }
}

describe('W08 Group Workspace invitation expiry schedule', () => {
  it('expires a bounded batch using the scheduled timestamp through W08 ownership', async () => {
    const expire = vi.fn(async () => 7)
    const worker = createW08CreatorWorker({
      getGroupWorkspaceInvitationStore: () => ({ expire } as never),
    })
    await worker.scheduled!({ scheduledTime: Date.parse('2026-12-09T00:05:00.000Z') }, {} as never)
    expect(expire).toHaveBeenCalledWith({ now: '2026-12-09T00:05:00.000Z', limit: 100 })
  })

  it('rejects an invalid expiry count from the W08 store', async () => {
    const expire = vi.fn(async () => 101)
    const worker = createW08CreatorWorker({
      getGroupWorkspaceInvitationStore: () => ({ expire } as never),
    })
    await expect(worker.scheduled!({ scheduledTime: Date.parse('2026-12-09T00:05:00.000Z') }, {} as never))
      .rejects.toThrow('W08_GROUP_WORKSPACE_INVITATION_EXPIRY_RESULT_INVALID')
    expect(expire).toHaveBeenCalledTimes(1)
  })

  it('does not invoke the expiry store for an invalid scheduled timestamp', async () => {
    const expire = vi.fn(async () => 0)
    const worker = createW08CreatorWorker({
      getGroupWorkspaceInvitationStore: () => ({ expire } as never),
    })
    await expect(worker.scheduled!({ scheduledTime: Number.NaN }, {} as never))
      .rejects.toThrow('W08_GROUP_WORKSPACE_INVITATION_EXPIRY_TIME_INVALID')
    expect(expire).not.toHaveBeenCalled()
  })
})

describe('W08 Group Workspace member API', () => {
  it('lists only the requested workspace membership fields after exact-scope read authorization', async () => {
    const { store, worker, env, authorize } = harness()
    const response = await worker.fetch(request('/api/v1/group-workspaces/org_team_001/members', 'GET'), env)
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({
      data: { organizationId: workspace.organization_id, members: [{
        membershipId: 'mem_member_001', subjectId: 'subject_member_001', role: 'member',
        status: 'ACTIVE', version: 3,
      }] },
    })
    expect(authorize).toHaveBeenCalledWith(expect.any(Request), env, 'organization.member.read', 'Organization', { organizationId: workspace.organization_id })
    expect(store.members[0]?.subject_id).toBe('subject_member_001')
  })

  it('does not read membership data when the exact-organization permission is denied', async () => {
    const { store, worker, env } = harness(undefined, false)
    const read = vi.spyOn(store, 'listMembers')
    const response = await worker.fetch(request('/api/v1/group-workspaces/org_team_001/members', 'GET'), env)
    expect(response.status).toBe(403)
    expect(read).not.toHaveBeenCalled()
  })

  it('changes a member role using the strong membership ETag and returns the next version', async () => {
    const { store, worker, env } = harness()
    const response = await worker.fetch(request(
      '/api/v1/group-workspaces/org_team_001/members/mem_member_001/role',
      'POST', { role: 'admin' }, { 'If-Match': '"3"' },
    ), env)
    expect(response.status).toBe(200)
    expect(response.headers.get('etag')).toBe('"4"')
    await expect(response.json()).resolves.toMatchObject({ data: { membershipId: 'mem_member_001', role: 'admin', version: 4 } })
    expect(store.roleChanges).toHaveLength(1)
    expect(store.roleChanges[0]).toMatchObject({ expectedVersion: 3, role: 'admin' })
  })

  it('rejects a stale role ETag without changing the membership', async () => {
    const { store, worker, env } = harness()
    const response = await worker.fetch(request(
      '/api/v1/group-workspaces/org_team_001/members/mem_member_001/role',
      'POST', { role: 'admin' }, { 'If-Match': '"2"' },
    ), env)
    expect(response.status).toBe(412)
    expect(store.roleChanges).toHaveLength(0)
    expect(store.members[0]?.role).toBe('member')
  })

  it('removes a member with a version check and preserves the authenticated actor', async () => {
    const { store, worker, env } = harness()
    const response = await worker.fetch(request(
      '/api/v1/group-workspaces/org_team_001/members/mem_member_001',
      'DELETE', undefined, { 'If-Match': '"3"' },
    ), env)
    expect(response.status).toBe(204)
    expect(store.removals[0]).toMatchObject({
      organizationId: workspace.organization_id, membershipId: 'mem_member_001',
      actorSubjectId: principal.userId, status: 'REMOVED', expectedVersion: 3,
    })
  })

  it('requires the owner-only role permission to remove another Owner', async () => {
    const store = new MemoryGroupWorkspaceStore()
    store.members = [
      activeMember({ membership_id: 'mem_owner_002', subject_id: 'subject_owner_002', role: 'owner' }),
      activeMember({ membership_id: 'mem_owner_003', subject_id: 'subject_owner_003', role: 'owner' }),
    ]
    const { worker, env, authorize } = harness(store, true, 'organization.role.manage')
    const response = await worker.fetch(request(
      '/api/v1/group-workspaces/org_team_001/members/mem_owner_002',
      'DELETE', undefined, { 'If-Match': '"3"' },
    ), env)
    expect(response.status).toBe(403)
    expect(store.removals).toHaveLength(0)
    expect(authorize).toHaveBeenCalledWith(expect.any(Request), env, 'organization.role.manage', 'Organization', { organizationId: workspace.organization_id })
  })

  it('refuses to demote or remove the last active Owner', async () => {
    const store = new MemoryGroupWorkspaceStore()
    store.members = [activeMember({ membership_id: 'mem_owner_001', subject_id: 'subject_owner_001', role: 'owner' })]
    const { worker, env } = harness(store)
    const roleResponse = await worker.fetch(request(
      '/api/v1/group-workspaces/org_team_001/members/mem_owner_001/role',
      'POST', { role: 'admin' }, { 'If-Match': '"3"' },
    ), env)
    const removeResponse = await worker.fetch(request(
      '/api/v1/group-workspaces/org_team_001/members/mem_owner_001',
      'DELETE', undefined, { 'If-Match': '"3"' },
    ), env)
    expect(roleResponse.status).toBe(409)
    expect(removeResponse.status).toBe(409)
  })
})
