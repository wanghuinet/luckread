import { describe, expect, it, vi } from 'vitest'

import { resolveOrgMembershipAuthorizationFactsPostgres } from './org-membership-layer.js'

describe('W08 Neon GROUP_WORKSPACE membership resolver', () => {
  it('returns no local grants when the organization schema has not been admitted', async () => {
    const query = vi.fn(async () => ({ rows: [{ organizationsTable: null, membershipsTable: null }] }))
    await expect(resolveOrgMembershipAuthorizationFactsPostgres(query, 'subject-1')).resolves.toEqual([])
    expect(query).toHaveBeenCalledTimes(1)
  })

  it('loads only active GROUP_WORKSPACE memberships for the exact subject', async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [{ organizationsTable: 'organizations', membershipsTable: 'organization_memberships' }] })
      .mockResolvedValueOnce({ rows: [{
        organizationId: 'workspace-1',
        organizationType: 'GROUP_WORKSPACE',
        subjectId: 'subject-1',
        role: 'owner',
        status: 'ACTIVE',
      }] })

    await expect(resolveOrgMembershipAuthorizationFactsPostgres(query, 'subject-1')).resolves.toEqual([{
      organizationId: 'workspace-1',
      organizationType: 'GROUP_WORKSPACE',
      subjectId: 'subject-1',
      role: 'owner',
      status: 'ACTIVE',
    }])
    expect(query).toHaveBeenCalledTimes(2)
    expect(query.mock.calls[1][0]).toContain("om.status = 'ACTIVE'")
    expect(query.mock.calls[1][0]).toContain("o.type = 'GROUP_WORKSPACE'")
    expect(query.mock.calls[1][0]).toContain("o.status = 'ACTIVE'")
    expect(query.mock.calls[1][1]).toEqual(['subject-1'])
  })

  it('fails closed on malformed, duplicate or non-local membership facts', async () => {
    const available = { rows: [{ organizationsTable: 'organizations', membershipsTable: 'organization_memberships' }] }
    for (const rows of [
      [{ organizationId: 'workspace-1', organizationType: 'ENTERPRISE', subjectId: 'subject-1', role: 'owner', status: 'ACTIVE' }],
      [{ organizationId: 'workspace-1', organizationType: 'GROUP_WORKSPACE', subjectId: 'subject-2', role: 'owner', status: 'ACTIVE' }],
      [{ organizationId: 'workspace-1', organizationType: 'GROUP_WORKSPACE', subjectId: 'subject-1', role: 'manager', status: 'ACTIVE' }],
      [
        { organizationId: 'workspace-1', organizationType: 'GROUP_WORKSPACE', subjectId: 'subject-1', role: 'owner', status: 'ACTIVE' },
        { organizationId: 'workspace-1', organizationType: 'GROUP_WORKSPACE', subjectId: 'subject-1', role: 'member', status: 'ACTIVE' },
      ],
    ]) {
      const query = vi.fn()
        .mockResolvedValueOnce(available)
        .mockResolvedValueOnce({ rows })
      await expect(resolveOrgMembershipAuthorizationFactsPostgres(query, 'subject-1')).resolves.toBeNull()
    }
  })

  it('does not query with an invalid subject identifier', async () => {
    const query = vi.fn()
    await expect(resolveOrgMembershipAuthorizationFactsPostgres(query, '')).resolves.toBeNull()
    expect(query).not.toHaveBeenCalled()
  })

  it('propagates database errors so the caller can fail closed', async () => {
    const query = vi.fn().mockRejectedValue(new Error('database unavailable'))
    await expect(resolveOrgMembershipAuthorizationFactsPostgres(query, 'subject-1')).rejects.toThrow('database unavailable')
  })
})
