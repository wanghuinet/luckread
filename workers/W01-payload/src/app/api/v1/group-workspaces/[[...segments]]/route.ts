import { callW08Creator, creatorServiceUnavailable } from '../../../../../auth/w08-creator-client.js'
import { resolveCookieSubscriptionPrincipal } from '../../../../../subscription/w07-subscription-client.js'
import { callW06GroupWorkspaceOperationRequestAudit } from '../../../../../moderation/w06-moderation-client.js'

type RouteContext = { params: Promise<{ segments?: string[] }> }
type GroupWorkspaceOperation =
  | 'WORKSPACE_CREATE'
  | 'INVITATION_CREATE'
  | 'INVITATION_ACCEPT'
  | 'INVITATION_REVOKE'
  | 'MEMBER_ROLE_CHANGE'
  | 'MEMBER_REMOVE'

const validPathId = (value: string | undefined): value is string =>
  !!value && /^[A-Za-z0-9_-]{1,128}$/.test(value)

function resolvePath(method: string, segments: string[] | undefined): string | null {
  const parts = segments ?? []
  if (parts.length === 0 && method === 'POST') return '/api/v1/group-workspaces'
  if (parts.length === 2 && parts[0] === 'invitations' && parts[1] === 'accept' && method === 'POST') {
    return '/api/v1/group-workspaces/invitations/accept'
  }
  if (parts.length === 2 && parts[1] === 'invitations' && method === 'POST' && validPathId(parts[0])) {
    return '/api/v1/group-workspaces/' + encodeURIComponent(parts[0]) + '/invitations'
  }
  if (parts.length === 3 && parts[1] === 'invitations' && method === 'DELETE' &&
    validPathId(parts[0]) && validPathId(parts[2])) {
    return '/api/v1/group-workspaces/' + encodeURIComponent(parts[0]) + '/invitations/' + encodeURIComponent(parts[2])
  }
  if (parts.length === 2 && parts[1] === 'members' && method === 'GET' && validPathId(parts[0])) {
    return '/api/v1/group-workspaces/' + encodeURIComponent(parts[0]) + '/members'
  }
  if (parts.length === 4 && parts[1] === 'members' && parts[3] === 'role' && method === 'POST' &&
    validPathId(parts[0]) && validPathId(parts[2])) {
    return '/api/v1/group-workspaces/' + encodeURIComponent(parts[0]) + '/members/' +
      encodeURIComponent(parts[2]) + '/role'
  }
  if (parts.length === 3 && parts[1] === 'members' && method === 'DELETE' &&
    validPathId(parts[0]) && validPathId(parts[2])) {
    return '/api/v1/group-workspaces/' + encodeURIComponent(parts[0]) + '/members/' + encodeURIComponent(parts[2])
  }
  return null
}

async function digestHex(value: string): Promise<string> {
  const result = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(result), byte => byte.toString(16).padStart(2, '0')).join('')
}

function parseStrongEtag(value: string | null): number | null {
  const match = value ? /^"([1-9][0-9]*)"$/.exec(value.trim()) : null
  if (!match) return null
  const version = Number(match[1])
  return Number.isSafeInteger(version) ? version : null
}

async function forward(request: Request, context: RouteContext, method: 'GET' | 'POST' | 'DELETE'): Promise<Response> {
  try {
    const { segments } = await context.params
    const path = resolvePath(method, segments)
    if (!path) return Response.json({ error: { code: 'NOT_FOUND', message: 'Group Workspace endpoint not found', details: {} } }, { status: 404, headers: { 'cache-control': 'no-store' } })

    const principal = await resolveCookieSubscriptionPrincipal(request)
    if (principal instanceof Response) return principal

    // Read-only membership listing is authorized by W08 against the exact workspace.
    if (method === 'GET') return await callW08Creator(request, path, method)

    const parts = segments ?? []
    let operation: GroupWorkspaceOperation
    let organizationId: string | null = null
    let invitationId: string | null = null
    let membershipId: string | null = null
    let inviteeSubjectId: string | null = null
    let invitationTokenDigest: string | null = null
    let expectedVersion: number | null = null
    let role: 'owner' | 'admin' | 'member' | null = null
    let rawKey: string | null

    if (parts.length === 0 && method === 'POST') {
      operation = 'WORKSPACE_CREATE'
      rawKey = request.headers.get('Idempotency-Key')
    } else if (parts.length === 2 && parts[0] === 'invitations' && parts[1] === 'accept' && method === 'POST') {
      operation = 'INVITATION_ACCEPT'
      inviteeSubjectId = principal.userId
      rawKey = request.headers.get('Idempotency-Key')
      const acceptBody = await request.clone().json().catch((_error: unknown): null => null) as { invitationToken?: unknown } | null
      if (typeof acceptBody?.invitationToken === 'string') invitationTokenDigest = await digestHex(acceptBody.invitationToken)
    } else if (parts.length === 2 && parts[1] === 'invitations' && method === 'POST') {
      operation = 'INVITATION_CREATE'
      organizationId = parts[0]!
      rawKey = request.headers.get('Idempotency-Key')
      const body = await request.clone().json().catch((_error: unknown): null => null) as { inviteeSubjectId?: unknown; role?: unknown } | null
      inviteeSubjectId = typeof body?.inviteeSubjectId === 'string' ? body.inviteeSubjectId : null
      role = body?.role === 'admin' ? 'admin' : body?.role === 'member' ? 'member' : null
    } else if (parts.length === 3 && parts[1] === 'invitations' && method === 'DELETE') {
      operation = 'INVITATION_REVOKE'
      organizationId = parts[0]!
      invitationId = parts[2]!
      rawKey = request.headers.get('If-Match')
    } else if (parts.length === 4 && parts[1] === 'members' && parts[3] === 'role' && method === 'POST') {
      operation = 'MEMBER_ROLE_CHANGE'
      organizationId = parts[0]!
      membershipId = parts[2]!
      rawKey = request.headers.get('If-Match')
      expectedVersion = parseStrongEtag(rawKey)
      const body = await request.clone().json().catch((_error: unknown): null => null) as { role?: unknown } | null
      if (body?.role !== 'owner' && body?.role !== 'admin' && body?.role !== 'member') {
        return Response.json({ error: { code: 'VALIDATION_FAILED', message: 'A supported local membership role is required', details: {} } }, { status: 400, headers: { 'cache-control': 'no-store' } })
      }
      role = body.role
    } else {
      operation = 'MEMBER_REMOVE'
      organizationId = parts[0]!
      membershipId = parts[2]!
      rawKey = request.headers.get('If-Match')
      expectedVersion = parseStrongEtag(rawKey)
    }

    if (!rawKey || rawKey.trim().length === 0 || rawKey.length > 256) {
      return Response.json({ error: { code: 'PRECONDITION_REQUIRED', message: 'Idempotency-Key or If-Match is required', details: {} } }, { status: 428, headers: { 'cache-control': 'no-store' } })
    }
    if ((operation === 'MEMBER_REMOVE' || operation === 'MEMBER_ROLE_CHANGE') && expectedVersion === null) {
      return Response.json({ error: { code: 'PRECONDITION_REQUIRED', message: 'If-Match with the current membership version is required', details: {} } }, { status: 428, headers: { 'cache-control': 'no-store' } })
    }
    const idempotencyKey = await digestHex('group-workspace-key|' + rawKey)
    const eventDigest = await digestHex(JSON.stringify([
      principal.userId, operation, idempotencyKey, organizationId, invitationId, membershipId,
      inviteeSubjectId, invitationTokenDigest, expectedVersion, role,
    ]))
    const audit = await callW06GroupWorkspaceOperationRequestAudit({
      request,
      principal,
      body: {
        eventId: 'evt_group_workspace_operation_requested_' + eventDigest,
        operation,
        organizationId,
        invitationId,
        membershipId,
        inviteeSubjectId,
        invitationTokenDigest,
        expectedVersion,
        role,
        idempotencyKey,
      },
    })
    if (!audit.ok) {
      return Response.json({ error: { code: 'AUDIT_CONFIRMATION_FAILED', message: 'Group Workspace audit intent was not durably confirmed', details: {} } }, { status: 503, headers: { 'cache-control': 'no-store' } })
    }

    return await callW08Creator(request, path, method)
  } catch (error) {
    return creatorServiceUnavailable(error)
  }
}

export async function GET(request: Request, context: RouteContext): Promise<Response> {
  return forward(request, context, 'GET')
}
export async function POST(request: Request, context: RouteContext): Promise<Response> {
  return forward(request, context, 'POST')
}
export async function DELETE(request: Request, context: RouteContext): Promise<Response> {
  return forward(request, context, 'DELETE')
}
