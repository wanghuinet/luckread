import layers from '../../../../contracts/authz/layers.json'
import type { LayerId, ScopedRoleAssignment } from './casl-policy.js'

export type RoleAssignmentRow = {
  roleId: string
  scopeType: string
  scopeId: string | null
}

type LayerDefinition = { id: string; roles?: string[] }
const layerDefinitions = (layers as unknown as { 'x-layers': LayerDefinition[] })['x-layers']
const roleToLayer = new Map<string, LayerId>()
for (const layer of layerDefinitions) {
  for (const role of layer.roles ?? []) {
    if (/^L[0-8]$/.test(layer.id)) roleToLayer.set(role, layer.id as LayerId)
  }
}

export type PermissionContext = {
  layer: LayerId
  scopedRoleAssignments: ScopedRoleAssignment[]
}

function mapPermissionContext(rows: RoleAssignmentRow[]): PermissionContext | null {
  const globalLayers: LayerId[] = []
  const scopedRoleAssignments: ScopedRoleAssignment[] = []

  for (const row of rows) {
    if (row.scopeType === 'global') {
      const layer = roleToLayer.get(row.roleId)
      // A global role unknown to the canonical L0-L8 contract fails closed.
      if (!layer) return null
      globalLayers.push(layer)
      continue
    }

    if (
      typeof row.scopeId === 'string' &&
      ((row.roleId === 'ip_principal' && row.scopeType === 'ip') ||
        ((row.roleId === 'mcn_admin' || row.roleId === 'mcn_editor') &&
          row.scopeType === 'organization'))
    ) {
      scopedRoleAssignments.push({
        roleId: row.roleId,
        scopeType: row.scopeType as 'organization' | 'ip',
        scopeId: row.scopeId,
      })
    }
  }

  if (globalLayers.length === 0) return null
  const layer = globalLayers.reduce((highest, current) =>
    Number(current.slice(1)) > Number(highest.slice(1)) ? current : highest,
  )

  return { layer, scopedRoleAssignments }
}

function validPermissionLookup(subjectId: string, now: string): boolean {
  return Boolean(subjectId && subjectId.length <= 128 && !Number.isNaN(Date.parse(now)))
}

/** Neon PostgreSQL equivalent; remains read-only and preserves the same validity window and ordering. */
export async function resolvePermissionContextPostgres(
  query: (sql: string, values: unknown[]) => Promise<RoleAssignmentRow[]>,
  subjectId: string,
  now = new Date().toISOString(),
): Promise<PermissionContext | null> {
  if (!validPermissionLookup(subjectId, now)) return null

  const rows = await query(
    'SELECT role_id AS "roleId", scope_type AS "scopeType", scope_id AS "scopeId" ' +
    "FROM role_assignments " +
    "WHERE subject_id = $1 AND status = 'ACTIVE' " +
    "AND valid_from <= $2 AND (valid_until IS NULL OR $3 < valid_until) " +
    "ORDER BY role_id ASC, id ASC",
    [subjectId, now, now],
  )
  return mapPermissionContext(rows)
}

export type W08RoleAuthorizationFacts = {
  layer: LayerId
  roleAssignments: RoleAssignmentRow[]
}

/** Returns the exact W02-owned active assignments for the canonical W08 ability builder. */
export async function resolveW08RoleAuthorizationFactsPostgres(
  query: (sql: string, values: unknown[]) => Promise<RoleAssignmentRow[]>,
  subjectId: string,
  now = new Date().toISOString(),
): Promise<W08RoleAuthorizationFacts | null> {
  if (!validPermissionLookup(subjectId, now)) return null
  const rows = await query(
    'SELECT role_id AS "roleId", scope_type AS "scopeType", scope_id AS "scopeId" ' +
    'FROM role_assignments ' +
    "WHERE subject_id = $1 AND status = 'ACTIVE' " +
    'AND valid_from <= $2 AND (valid_until IS NULL OR $3 < valid_until) ' +
    'ORDER BY role_id ASC, id ASC',
    [subjectId, now, now],
  )
  const resolved = mapPermissionContext(rows)
  if (!resolved) return null
  return { layer: resolved.layer, roleAssignments: rows }
}

export type W08RoleAuthorizationFacts = {
  layer: LayerId
  roleAssignments: RoleAssignmentRow[]
}

/** Returns exact active W02 assignments for the canonical W08 ability builder. */
export async function resolveW08RoleAuthorizationFactsPostgres(
  query: (sql: string, values: unknown[]) => Promise<RoleAssignmentRow[]>,
  subjectId: string,
  now = new Date().toISOString(),
): Promise<W08RoleAuthorizationFacts | null> {
  if (!validPermissionLookup(subjectId, now)) return null
  const rows = await query(
    'SELECT role_id AS "roleId", scope_type AS "scopeType", scope_id AS "scopeId" ' +
    'FROM role_assignments ' +
    "WHERE subject_id = $1 AND status = 'ACTIVE' " +
    'AND valid_from <= $2 AND (valid_until IS NULL OR $3 < valid_until) ' +
    'ORDER BY role_id ASC, id ASC',
    [subjectId, now, now],
  )
  const resolved = mapPermissionContext(rows)
  if (!resolved) return null
  return { layer: resolved.layer, roleAssignments: rows }
}
