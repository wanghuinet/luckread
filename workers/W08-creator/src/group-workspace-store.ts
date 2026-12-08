import type { Pool, PoolClient } from 'pg'

export type GroupWorkspaceRow = Readonly<{
  organization_id: string
  type: 'GROUP_WORKSPACE'
  name: string
  status: 'ACTIVE' | 'SUSPENDED' | 'DELETED'
  version: number
  created_at: string
  updated_at: string
}>

export type GroupWorkspaceMemberRow = Readonly<{
  membership_id: string
  organization_id: string
  subject_id: string
  role: 'owner' | 'admin' | 'manager' | 'editor' | 'analyst' | 'billing' | 'member'
  status: 'INVITED' | 'JOINED' | 'ACTIVE' | 'SUSPENDED' | 'LEFT' | 'REMOVED'
  version: number
  joined_at: string | null
  updated_at: string
  ended_at: string | null
  created_at: string
}>

export type CreateGroupWorkspaceInput = Readonly<{
  organizationId: string
  membershipId: string
  ownerSubjectId: string
  name: string
  idempotencyKey: string
  now: string
}>

async function inTransaction<T>(pool: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect()
  let open = false
  try {
    await client.query('BEGIN')
    open = true
    const result = await work(client)
    await client.query('COMMIT')
    open = false
    return result
  } catch (error) {
    if (open) await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

const workspaceColumns =
  'organization_id, type, name, status, version, ' +
  'created_at::text AS created_at, updated_at::text AS updated_at'

export interface W08GroupWorkspaceStore {
  create(input: CreateGroupWorkspaceInput): Promise<GroupWorkspaceRow>
  findById(organizationId: string): Promise<GroupWorkspaceRow | null>
  listForSubject(subjectId: string): Promise<GroupWorkspaceRow[]>
  listMembers(organizationId: string): Promise<GroupWorkspaceMemberRow[]>
  changeMemberRole(input: Readonly<{
    organizationId: string; membershipId: string; role: 'owner' | 'admin' | 'member'
    expectedVersion: number; now: string
  }>): Promise<boolean>
  endMembership(input: Readonly<{
    organizationId: string; membershipId: string; actorSubjectId: string
    status: 'LEFT' | 'REMOVED'; expectedVersion: number; now: string
  }>): Promise<boolean>
}

export function createW08GroupWorkspaceStore(pool: Pool): W08GroupWorkspaceStore {
  return {
    async create(input) {
      return inTransaction(pool, async (client) => {
        const inserted = await client.query<GroupWorkspaceRow>(
          'INSERT INTO organizations ' +
          '(organization_id,type,name,status,created_by_subject_id,create_idempotency_key,version,created_at,updated_at) ' +
          "VALUES ($1,'GROUP_WORKSPACE',$2,'ACTIVE',$3,$4,1,$5,$5) " +
          'ON CONFLICT (created_by_subject_id,create_idempotency_key) DO NOTHING ' +
          'RETURNING ' + workspaceColumns,
          [input.organizationId, input.name, input.ownerSubjectId, input.idempotencyKey, input.now],
        )
        const workspace = inserted.rows[0] ?? (await client.query<GroupWorkspaceRow>(
          'SELECT ' + workspaceColumns +
          ' FROM organizations WHERE created_by_subject_id = $1 AND create_idempotency_key = $2 FOR UPDATE',
          [input.ownerSubjectId, input.idempotencyKey],
        )).rows[0]
        if (!workspace || workspace.type !== 'GROUP_WORKSPACE') {
          throw new Error('GROUP_WORKSPACE_IDEMPOTENCY_CONFLICT')
        }
        if (workspace.name !== input.name) throw new Error('GROUP_WORKSPACE_IDEMPOTENCY_CONFLICT')
        await client.query(
          'INSERT INTO organization_memberships ' +
          '(membership_id,organization_id,subject_id,role,status,version,joined_at,updated_at,created_at) ' +
          "VALUES ($1,$2,$3,'owner','ACTIVE',1,$4,$4,$4) " +
          'ON CONFLICT (organization_id,subject_id) WHERE status IN (\'INVITED\',\'JOINED\',\'ACTIVE\',\'SUSPENDED\') DO NOTHING',
          [input.membershipId, workspace.organization_id, input.ownerSubjectId, input.now],
        )
        const owner = await client.query<{ membership_id: string }>(
          "SELECT membership_id FROM organization_memberships WHERE organization_id = $1 AND subject_id = $2 AND role = 'owner' AND status = 'ACTIVE' LIMIT 1",
          [workspace.organization_id, input.ownerSubjectId],
        )
        if (owner.rows.length !== 1) throw new Error('GROUP_WORKSPACE_OWNER_MEMBERSHIP_CONFLICT')
        return workspace
      })
    },

    async findById(organizationId) {
      const result = await pool.query<GroupWorkspaceRow>(
        'SELECT ' + workspaceColumns +
        " FROM organizations WHERE organization_id = $1 AND type = 'GROUP_WORKSPACE' LIMIT 1",
        [organizationId],
      )
      return result.rows[0] ?? null
    },

    async listForSubject(subjectId) {
      const result = await pool.query<GroupWorkspaceRow>(
        'SELECT o.' + workspaceColumns.replaceAll(', ', ', o.') +
        ' FROM organizations o INNER JOIN organization_memberships om ' +
        'ON om.organization_id = o.organization_id ' +
        "WHERE om.subject_id = $1 AND om.status = 'ACTIVE' AND o.type = 'GROUP_WORKSPACE' AND o.status = 'ACTIVE' " +
        'ORDER BY o.created_at DESC LIMIT 100',
        [subjectId],
      )
      return result.rows
    },

    async listMembers(organizationId) {
      const result = await pool.query<GroupWorkspaceMemberRow>(
        'SELECT membership_id, organization_id, subject_id, role, status, version, ' +
        'joined_at::text AS joined_at, updated_at::text AS updated_at, ' +
        'ended_at::text AS ended_at, created_at::text AS created_at ' +
        "FROM organization_memberships WHERE organization_id = $1 AND status IN ('JOINED','ACTIVE','SUSPENDED','INVITED') " +
        'ORDER BY created_at ASC LIMIT 500',
        [organizationId],
      )
      return result.rows
    },

    async changeMemberRole(input) {
      return inTransaction(pool, async (client) => {
        const lockedOrganization = await client.query(
          'SELECT organization_id FROM organizations WHERE organization_id = $1 AND type = $2 AND status = $3 FOR UPDATE',
          [input.organizationId, 'GROUP_WORKSPACE', 'ACTIVE'],
        )
        if (lockedOrganization.rowCount !== 1) return false
        const target = await client.query<{ role: string; status: string }>(
          'SELECT role, status FROM organization_memberships WHERE organization_id = $1 AND membership_id = $2 FOR UPDATE',
          [input.organizationId, input.membershipId],
        )
        const current = target.rows[0]
        if (!current || current.status !== 'ACTIVE') return false
        if (current.role === 'owner' && input.role !== 'owner') {
          const owners = await client.query<{ count: string }>(
            "SELECT count(*)::text AS count FROM organization_memberships WHERE organization_id = $1 AND role = 'owner' AND status = 'ACTIVE'",
            [input.organizationId],
          )
          if (Number(owners.rows[0]?.count ?? 0) <= 1) return false
        }
        const changed = await client.query(
          'UPDATE organization_memberships SET role = $1, version = version + 1, updated_at = $2 ' +
          "WHERE organization_id = $3 AND membership_id = $4 AND status = 'ACTIVE' AND version = $5",
          [input.role, input.now, input.organizationId, input.membershipId, input.expectedVersion],
        )
        return changed.rowCount === 1
      })
    },

    async endMembership(input) {
      return inTransaction(pool, async (client) => {
        const lockedOrganization = await client.query(
          'SELECT organization_id FROM organizations WHERE organization_id = $1 AND type = $2 AND status = $3 FOR UPDATE',
          [input.organizationId, 'GROUP_WORKSPACE', 'ACTIVE'],
        )
        if (lockedOrganization.rowCount !== 1) return false
        const target = await client.query<{ role: string; subject_id: string; status: string }>(
          'SELECT role, subject_id, status FROM organization_memberships WHERE organization_id = $1 AND membership_id = $2 FOR UPDATE',
          [input.organizationId, input.membershipId],
        )
        const current = target.rows[0]
        if (!current || current.status !== 'ACTIVE') return false
        if (input.status === 'LEFT' && current.subject_id !== input.actorSubjectId) return false
        if (current.role === 'owner') {
          const owners = await client.query<{ count: string }>(
            "SELECT count(*)::text AS count FROM organization_memberships WHERE organization_id = $1 AND role = 'owner' AND status = 'ACTIVE'",
            [input.organizationId],
          )
          if (Number(owners.rows[0]?.count ?? 0) <= 1) return false
        }
        const changed = await client.query(
          'UPDATE organization_memberships SET status = $1, version = version + 1, ended_at = $2, updated_at = $2 ' +
          "WHERE organization_id = $3 AND membership_id = $4 AND status = 'ACTIVE' AND version = $5",
          [input.status, input.now, input.organizationId, input.membershipId, input.expectedVersion],
        )
        return changed.rowCount === 1
      })
    },
  }
}
