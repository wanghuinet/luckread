import { describe, expect, it } from 'vitest'
import type { Pool, PoolClient } from 'pg'
import { createW08GroupWorkspaceStore } from './group-workspace-store.js'

class FakeClient {
  calls: Array<{ sql: string; values: unknown[] }> = []
  released = false
  async query(sql: string, values: unknown[] = []): Promise<any> {
    this.calls.push({ sql, values })
    if (sql.includes('INSERT INTO organizations')) return { rows: [{
      organization_id: 'workspace-1', type: 'GROUP_WORKSPACE', name: 'Research team',
      status: 'ACTIVE', version: 1, created_at: '2026-12-08T00:00:00Z', updated_at: '2026-12-08T00:00:00Z',
    }], rowCount: 1 }
    if (sql.includes('SELECT membership_id FROM organization_memberships')) return { rows: [{ membership_id: 'membership-owner' }], rowCount: 1 }
    return { rows: [], rowCount: 1 }
  }
  release() { this.released = true }
}
class FakePool {
  client = new FakeClient()
  async query(): Promise<any> { return { rows: [], rowCount: 0 } }
  async connect() { return this.client }
}
const input = {
  organizationId: 'workspace-1', membershipId: 'membership-owner', ownerSubjectId: 'subject-1',
  name: 'Research team', idempotencyKey: 'create-workspace-001', now: '2026-12-08T00:00:00Z',
}
describe('W08 Group Workspace PostgreSQL store', () => {
  it('creates the workspace and Owner membership in one transaction', async () => {
    const pool = new FakePool()
    const store = createW08GroupWorkspaceStore(pool as unknown as Pool)
    await expect(store.create(input)).resolves.toMatchObject({ organization_id: 'workspace-1', type: 'GROUP_WORKSPACE' })
    expect(pool.client.calls.map(call => call.sql)).toEqual([
      'BEGIN', expect.stringContaining('INSERT INTO organizations'),
      expect.stringContaining('INSERT INTO organization_memberships'),
      expect.stringContaining('SELECT membership_id FROM organization_memberships'), 'COMMIT',
    ])
    expect(pool.client.calls[2]?.values).toEqual([
      'membership-owner', 'workspace-1', 'subject-1', input.now,
    ])
    expect(pool.client.released).toBe(true)
  })

  it('uses a versioned compare-and-set and locks the organization before changing roles', async () => {
    const pool = new FakePool()
    pool.client.query = async (sql: string, values: unknown[] = []) => {
      pool.client.calls.push({ sql, values })
      if (sql.includes('SELECT role, status FROM organization_memberships')) return { rows: [{ role: 'member', status: 'ACTIVE' }], rowCount: 1 }
      if (sql.includes('UPDATE organization_memberships SET role')) return { rows: [], rowCount: 1 }
      return { rows: [], rowCount: 1 }
    }
    const store = createW08GroupWorkspaceStore(pool as unknown as Pool)
    await expect(store.changeMemberRole({
      organizationId: 'workspace-1', membershipId: 'membership-2', role: 'admin',
      expectedVersion: 4, now: input.now,
    })).resolves.toBe(true)
    expect(pool.client.calls[1]?.sql).toContain('FOR UPDATE')
    expect(pool.client.calls.at(-2)?.sql).toContain('version = $5')
  })

  it('prevents removing or demoting the last Owner', async () => {
    const pool = new FakePool()
    pool.client.query = async (sql: string, values: unknown[] = []) => {
      pool.client.calls.push({ sql, values })
      if (sql.includes('SELECT role, status FROM organization_memberships')) return { rows: [{ role: 'owner', status: 'ACTIVE' }], rowCount: 1 }
      if (sql.includes('count(*)')) return { rows: [{ count: '1' }], rowCount: 1 }
      return { rows: [], rowCount: 1 }
    }
    const store = createW08GroupWorkspaceStore(pool as unknown as Pool)
    await expect(store.changeMemberRole({
      organizationId: 'workspace-1', membershipId: 'owner-1', role: 'admin',
      expectedVersion: 1, now: input.now,
    })).resolves.toBe(false)
    expect(pool.client.calls.some(call => call.sql.includes('UPDATE organization_memberships SET role'))).toBe(false)
  })

  it('prevents self-leave of the last Owner and enforces actor identity', async () => {
    const pool = new FakePool()
    pool.client.query = async (sql: string, values: unknown[] = []) => {
      pool.client.calls.push({ sql, values })
      if (sql.includes('SELECT role, subject_id, status')) return { rows: [{ role: 'owner', subject_id: 'subject-1', status: 'ACTIVE' }], rowCount: 1 }
      if (sql.includes('count(*)')) return { rows: [{ count: '1' }], rowCount: 1 }
      return { rows: [], rowCount: 1 }
    }
    const store = createW08GroupWorkspaceStore(pool as unknown as Pool)
    await expect(store.endMembership({
      organizationId: 'workspace-1', membershipId: 'owner-1', actorSubjectId: 'subject-1',
      status: 'LEFT', expectedVersion: 1, now: input.now,
    })).resolves.toBe(false)
    expect(pool.client.calls.some(call => call.sql.includes('UPDATE organization_memberships SET status'))).toBe(false)
  })
})
