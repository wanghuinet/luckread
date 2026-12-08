import type { W08OrgMembershipAuthorizationFact } from '../authorization.js'

export type W08MembershipQuery = (
  sql: string,
  values: unknown[],
) => Promise<{ rows: Array<Record<string, unknown>> }>

const validSubjectId = (value: string): boolean =>
  typeof value === 'string' && value.length > 0 && value.length <= 128

/**
 * Loads only authoritative, active GROUP_WORKSPACE memberships from W08's
 * Neon-owned organization tables. Missing tables produce no local grants;
 * query errors are allowed to propagate so callers fail closed with 503.
 */
export async function resolveOrgMembershipAuthorizationFactsPostgres(
  query: W08MembershipQuery,
  subjectId: string,
): Promise<W08OrgMembershipAuthorizationFact[] | null> {
  if (!validSubjectId(subjectId)) return null

  const tables = await query(
    "SELECT to_regclass('public.organizations') AS \"organizationsTable\", " +
    "to_regclass('public.organization_memberships') AS \"membershipsTable\"",
    [],
  )
  const availability = tables.rows[0]
  if (!availability?.organizationsTable || !availability?.membershipsTable) return []

  const result = await query(
    'SELECT om.organization_id AS "organizationId", ' +
    'o.type AS "organizationType", ' +
    'om.subject_id AS "subjectId", ' +
    'om.role AS "role", ' +
    'om.status AS "status" ' +
    'FROM organization_memberships om ' +
    'INNER JOIN organizations o ON o.organization_id = om.organization_id ' +
    "WHERE om.subject_id = $1 AND om.status = 'ACTIVE' " +
    "AND o.type = 'GROUP_WORKSPACE' AND o.status = 'ACTIVE' " +
    'ORDER BY om.organization_id ASC',
    [subjectId],
  )
  if (result.rows.length > 500) return null

  const facts: W08OrgMembershipAuthorizationFact[] = []
  const seen = new Set<string>()
  for (const row of result.rows) {
    const organizationId = row.organizationId
    const role = row.role
    if (
      typeof organizationId !== 'string' || organizationId.length === 0 || organizationId.length > 256 ||
      row.organizationType !== 'GROUP_WORKSPACE' ||
      row.subjectId !== subjectId ||
      !['owner', 'admin', 'member'].includes(String(role)) ||
      row.status !== 'ACTIVE' ||
      seen.has(organizationId)
    ) return null
    seen.add(organizationId)
    facts.push({
      organizationId,
      organizationType: 'GROUP_WORKSPACE',
      subjectId,
      role: role as 'owner' | 'admin' | 'member',
      status: 'ACTIVE',
    })
  }
  return facts
}
