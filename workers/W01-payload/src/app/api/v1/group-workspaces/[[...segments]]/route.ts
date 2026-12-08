import { callW08Creator, creatorServiceUnavailable } from '../../../../../auth/w08-creator-client.js'
import { resolveCookieSubscriptionPrincipal } from '../../../../../subscription/w07-subscription-client.js'
import { callW06GroupWorkspaceOperationRequestAudit } from '../../../../../moderation/w06-moderation-client.js'

type RouteContext = { params: Promise<{ segments?: string[] }> }

function resolvePath(method: string, segments: string[] | undefined): string | null {
  const parts = segments ?? []
  if (parts.length === 0 && method === 'POST') return '/api/v1/group-workspaces'
  if (parts.length === 2 && parts[0] === 'invitations' && parts[1] === 'accept' && method === 'POST') {
    return '/api/v1/group-workspaces/invitations/accept'
  }
  if (parts.length === 2 && parts[1] === 'invitations' && method === 'POST' && /^[A-Za-z0-9_-]{1,128}$/.test(parts[0]!)) {
    return '/api/v1/group-workspaces/' + encodeURIComponent(parts[0]!) + '/invitations'
  }
  if (parts.length === 3 && parts[1] === 'invitations' && method === 'DELETE' &&
    /^[A-Za-z0-9_-]{1,128}$/.test(parts[0]!) && /^[A-Za-z0-9_-]{1,128}$/.test(parts[2]!)) {
    return '/api/v1/group-workspaces/' + encodeURIComponent(parts[0]!) + '/invitations/' + encodeURIComponent(parts[2]!)
  }
  return null
}

async function digestHex(value: string): Promise<string> {
  const result = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(result), byte => byte.toString(16).padStart(2, '0')).join('')
}

async function forward(request: Request, context: RouteContext, method: 'POST' | 'DELETE'): Promise<Response> {
  try {
    const { segments } = await context.params
    const path = resolvePath(method, segments)
    if (!path) return Response.json({ error: { code: 'NOT_FOUND', message: 'Group Workspace endpoint not found', details: {} } }, { status: 404, headers: { 'cache-control': 'no-store' } })

    const principal = await resolveCookieSubscriptionPrincipal(request)
    if (principal instanceof Response) return principal

    const parts = segments ?? []
    let operation: 'WORKSPACE_CREATE' | 'INVITATION_CREATE' | 'INVITATION_ACCEPT' | 'INVITATION_REVOKE'
    let organizationId: string | null = null
    let invitationId: string | null = null
    let inviteeSubjectId: string | null = null
    let invitationTokenDigest: string | null = null
    let role: 'admin' | 'member' | null = null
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
    } else {
      operation = 'INVITATION_REVOKE'
      organizationId = parts[0]!
      invitationId = parts[2]!
      rawKey = request.headers.get('If-Match')
    }

    if (!rawKey || rawKey.trim().length === 0 || rawKey.length > 256) {
      return Response.json({ error: { code: 'PRECONDITION_REQUIRED', message: 'Idempotency-Key or If-Match is required', details: {} } }, { status: 428, headers: { 'cache-control': 'no-store' } })
    }
    const idempotencyKey = await digestHex('group-workspace-key|' + rawKey)
    const eventDigest = await digestHex(JSON.stringify([principal.userId, operation, idempotencyKey, organizationId, invitationId, inviteeSubjectId, invitationTokenDigest, role]))
    const audit = await callW06GroupWorkspaceOperationRequestAudit({
      request,
      principal,
      body: {
        eventId: 'evt_group_workspace_operation_requested_' + eventDigest,
        operation,
        organizationId,
        invitationId,
        inviteeSubjectId,
        invitationTokenDigest,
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

export async function POST(request: Request, context: RouteContext): Promise<Response> {
  return forward(request, context, 'POST')
}
export async function DELETE(request: Request, context: RouteContext): Promise<Response> {
  return forward(request, context, 'DELETE')
}
