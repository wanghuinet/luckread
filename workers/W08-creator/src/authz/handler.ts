import { subject as caslSubject } from '@casl/ability'
import {
  AUTHZ_POLICY_VERSION,
  SUPPORTED_AUTHZ_SUBJECTS,
} from './casl-policy.js'
import {
  resolveW08RoleAuthorizationFactsPostgres,
  type RoleAssignmentRow,
} from './role-layer.js'
import { resolveOrgMembershipAuthorizationFactsPostgres } from './org-membership-layer.js'
import {
  createW08AbilityForRoles,
  getW08PermissionDescriptor,
  type AccountState,
  type W08OrgMembershipAuthorizationFact,
  type W08RoleAssignment,
} from '../authorization.js'
import { getW08PostgresPool, type W08RuntimeEnv } from '../neon/runtime.js'
import type { Pool } from 'pg'

type Env = W08RuntimeEnv & { W02_AUTH: Fetcher }
type PermissionCheckDependencies = Readonly<{
  getPostgresPool?: (env: W08RuntimeEnv) => Pool
}>
type PermissionRequest = {
  action?: unknown
  resourceType?: unknown
  resourceAttributes?: unknown
}
type W02Principal = { active: true; userId: string; accountState?: string }

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
})

async function readJsonBody(request: Request): Promise<PermissionRequest | null> {
  const length = Number(request.headers.get('content-length') ?? '0')
  if (Number.isFinite(length) && length > 16_384) return null
  try {
    const value: unknown = await request.json()
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null
    return value as PermissionRequest
  } catch {
    return null
  }
}

function isSafeAttributes(value: unknown): value is Record<string, unknown> {
  if (value === undefined) return true
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const entries = Object.entries(value as Record<string, unknown>)
  if (entries.length > 32) return false
  return entries.every(([key, item]) =>
    key.length > 0 && key.length <= 64 &&
    !key.startsWith('$') && key !== '__proto__' && key !== 'prototype' && key !== 'constructor' &&
    (item === null || typeof item === 'string' || typeof item === 'boolean' ||
      (typeof item === 'number' && Number.isFinite(item))),
  )
}

function deny(reasonCode: string, status = 200) {
  return json({ decision: 'DENY', reasonCode, policyVersion: AUTHZ_POLICY_VERSION }, status)
}

function accountStateForAuthorization(value: string): AccountState | null {
  switch (value) {
    case 'ACTIVE': return 'active'
    case 'RESTRICTED': return 'restricted'
    case 'FROZEN': return 'frozen'
    case 'PENDING_VERIFICATION': return 'restricted'
    default: return null
  }
}

function canonicalResourceName(value: string): string {
  return value
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
}

async function resolveSubjectFromW02Session(
  request: Request,
  env: Env,
): Promise<{ userId: string } | null | Response> {
  if (!request.headers.has('cookie') && !request.headers.has('authorization')) return null
  try {
    const headers = new Headers(request.headers)
    headers.delete('host')
    headers.delete('content-length')
    const response = await env.W02_AUTH.fetch(new Request(
      'https://luckread-w02.internal/internal/auth/principal',
      { method: 'POST', headers },
    ))
    const value: unknown = await response.json().catch(() => null)
    if (
      response.ok && value && typeof value === 'object' &&
      (value as W02Principal).active === true &&
      typeof (value as W02Principal).userId === 'string' &&
      (value as W02Principal).userId.length > 0
    ) {
      return { userId: (value as W02Principal).userId }
    }
    if (response.status === 401 || (value as { active?: unknown } | null)?.active === false) return null
    return deny('IDENTITY_SERVICE_UNAVAILABLE', 503)
  } catch {
    return deny('IDENTITY_SERVICE_UNAVAILABLE', 503)
  }
}

/**
 * Internal-only permission endpoint. W02 authenticates the session and owns
 * RoleAssignment/global layer facts. W08 loads its own active local membership
 * facts from Neon and evaluates both sources through one canonical ability.
 * Caller-supplied subject, layer, role or membership claims are never trusted.
 */
export async function handlePermissionCheck(
  request: Request,
  env: Env,
  dependencies: PermissionCheckDependencies = {},
): Promise<Response> {
  const url = new URL(request.url)
  if (request.method !== 'POST' || url.pathname !== '/internal/authz/check-permission') {
    return new Response(null, { status: 404, headers: { 'cache-control': 'no-store' } })
  }

  const body = await readJsonBody(request)
  if (!body) return deny('INVALID_AUTHORIZATION_REQUEST', 400)

  const allowedKeys = new Set(['action', 'resourceType', 'resourceAttributes'])
  if (Object.keys(body).some((key) => !allowedKeys.has(key))) {
    return deny('CALLER_SUPPLIED_AUTHORIZATION_CONTEXT', 400)
  }
  if (
    typeof body.action !== 'string' || body.action.trim().length === 0 || body.action.length > 128 ||
    typeof body.resourceType !== 'string' ||
    !(SUPPORTED_AUTHZ_SUBJECTS as readonly string[]).includes(body.resourceType) ||
    !isSafeAttributes(body.resourceAttributes)
  ) {
    return deny('INVALID_AUTHORIZATION_REQUEST', 400)
  }

  const permissionName = body.action
  const resourceType = body.resourceType
  const descriptor = getW08PermissionDescriptor(permissionName)
  if (!descriptor || descriptor.resource !== canonicalResourceName(resourceType)) {
    return deny('PERMISSION_RESOURCE_MISMATCH')
  }

  const resourceAttributes = { ...((body.resourceAttributes ?? {}) as Record<string, unknown>) }
  if (
    resourceAttributes.ownerId !== undefined &&
    resourceAttributes.owner_id !== undefined &&
    resourceAttributes.ownerId !== resourceAttributes.owner_id
  ) {
    return deny('AMBIGUOUS_RESOURCE_OWNERSHIP')
  }
  if (resourceAttributes.ownerId === undefined && typeof resourceAttributes.owner_id === 'string') {
    resourceAttributes.ownerId = resourceAttributes.owner_id
  }

  const actor = await resolveSubjectFromW02Session(request, env)
  if (actor instanceof Response) return actor
  const subjectId = actor?.userId ?? null

  try {
    let ability: ReturnType<typeof createW08AbilityForRoles>
    let layer: string
    if (subjectId === null) {
      layer = 'L0'
      ability = createW08AbilityForRoles({
        subjectId: null,
        layer: 'L0',
        accountState: 'anonymous',
        mfaVerified: false,
        roleAssignments: [],
      })
    } else {
      const pool = (dependencies.getPostgresPool ?? getW08PostgresPool)(env)
      const account = (await pool.query<{ accountState: string }>(
        'SELECT account_state AS "accountState" FROM "user" WHERE id = $1 LIMIT 1',
        [subjectId],
      )).rows[0] ?? null
      if (!account) return deny('SUBJECT_NOT_FOUND')
      const accountState = accountStateForAuthorization(account.accountState)
      if (!accountState) return deny('ACCOUNT_STATE_DENY')

      const roleFacts = await resolveW08RoleAuthorizationFactsPostgres(
        async (sql, values) => (await pool.query<RoleAssignmentRow>(sql, values as never)).rows,
        subjectId,
      )
      if (!roleFacts) return deny('LAYER_RESOLUTION_DENIED')

      const membershipFacts = await resolveOrgMembershipAuthorizationFactsPostgres(
        async (sql, values) => (await pool.query<Record<string, unknown>>(sql, values as never)).rows,
        subjectId,
      )
      if (!membershipFacts) return deny('ORG_MEMBERSHIP_RESOLUTION_DENIED', 503)

      layer = roleFacts.layer
      ability = createW08AbilityForRoles({
        subjectId,
        layer: roleFacts.layer,
        accountState,
        mfaVerified: false,
        roleAssignments: roleFacts.roleAssignments as W08RoleAssignment[],
        orgMemberships: membershipFacts as W08OrgMembershipAuthorizationFact[],
      })
    }

    const allowed = ability.can(descriptor.action, caslSubject(descriptor.resource, resourceAttributes))
    return json({
      decision: allowed ? 'ALLOW' : 'DENY',
      reasonCode: allowed ? 'PERMISSION_GRANTED' : 'PERMISSION_DENIED',
      policyVersion: AUTHZ_POLICY_VERSION,
      layer,
      action: permissionName,
      resourceType,
    })
  } catch {
    return deny('AUTHORIZATION_INPUT_UNAVAILABLE', 503)
  }
}
