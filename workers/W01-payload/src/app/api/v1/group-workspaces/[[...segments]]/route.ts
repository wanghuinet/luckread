import { callW08Creator, creatorServiceUnavailable } from '../../../../../auth/w08-creator-client.js'
import { resolveCookieSubscriptionPrincipal, callW07Subscription } from '../../../../../subscription/w07-subscription-client.js'
import type { ContentPrincipal } from '../../../../../content/w03-content-client.js'
import { authorizeGroupWorkspacePermission } from '../../../../../commerce/w07-commerce-client.js'
import { callW06GroupWorkspaceOperationRequestAudit } from '../../../../../moderation/w06-moderation-client.js'
import { TrafficLimitError, enforcePublicReadRateLimit, enforceW01WriteAccountRateLimit, enforceW01WriteEndpointRateLimit, enforceW01WriteRateLimit, rateLimitResponse } from '../../../../../auth/traffic-limit.js'
import { readBoundedJsonBody } from '../../../../../lib/bounded-request-body.js'

type RouteContext = { params: Promise<{ segments?: string[] }> }
type GroupWorkspaceOperation =
  | 'WORKSPACE_CREATE'
  | 'INVITATION_CREATE'
  | 'INVITATION_ACCEPT'
  | 'INVITATION_REVOKE'
  | 'MEMBER_ROLE_CHANGE'
  | 'MEMBER_REMOVE'
  | 'MEMBER_SEAT_ASSIGN'
  | 'MEMBER_SEAT_TRANSFER'

type GroupWorkspaceMember = Readonly<{
  membershipId: string
  subjectId: string
  role: 'owner' | 'admin' | 'manager' | 'editor' | 'analyst' | 'billing' | 'member'
  status: 'INVITED' | 'JOINED' | 'ACTIVE' | 'SUSPENDED' | 'LEFT' | 'REMOVED'
  version: number
}>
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
  if (parts.length === 4 && parts[1] === 'members' && parts[3] === 'seat' && method === 'POST' &&
    validPathId(parts[0]) && validPathId(parts[2])) {
    return '/api/v1/group-workspaces/' + encodeURIComponent(parts[0]) + '/members/' +
      encodeURIComponent(parts[2]) + '/seat'
  }
  if (parts.length === 5 && parts[1] === 'members' && parts[3] === 'seat' && parts[4] === 'transfer' &&
    method === 'POST' && validPathId(parts[0]) && validPathId(parts[2])) {
    return '/api/v1/group-workspaces/' + encodeURIComponent(parts[0]) + '/members/' +
      encodeURIComponent(parts[2]) + '/seat/transfer'
  }
  if (parts.length === 3 && parts[1] === 'members' && method === 'DELETE' &&
    validPathId(parts[0]) && validPathId(parts[2])) {
    return '/api/v1/group-workspaces/' + encodeURIComponent(parts[0]) + '/members/' + encodeURIComponent(parts[2])
  }
  return null
}


async function readEmptyRequestBody(request: Request): Promise<boolean> {
  const declaredLength = request.headers.get('content-length')
  if (declaredLength !== null && (!/^\\d+$/.test(declaredLength) || Number(declaredLength) !== 0)) return false
  if (!request.body) return true
  const reader = request.body.getReader()
  try {
    while (true) {
      const part = await reader.read()
      if (part.done) return true
      if (part.value.byteLength > 0) {
        await reader.cancel().catch((): void => undefined)
        return false
      }
    }
  } catch {
    await reader.cancel().catch((): void => undefined)
    return false
  } finally {
    reader.releaseLock()
  }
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

function errorResponse(status: number, code: string, message: string): Response {
  return Response.json({ error: { code, message, details: {} }, requestId: crypto.randomUUID() }, {
    status, headers: { 'cache-control': 'no-store' },
  })
}

async function readWorkspaceMembers(
  request: Request,
  organizationId: string,
): Promise<{ members: GroupWorkspaceMember[] } | Response> {
  const response = await callW08Creator(
    request,
    '/api/v1/group-workspaces/' + encodeURIComponent(organizationId) + '/members',
    'GET',
  )
  if (!response.ok) return errorResponse(503, 'MEMBERSHIP_SERVICE_UNAVAILABLE', 'Group Workspace membership is unavailable')
  const value: unknown = await response.json().catch((_error: unknown): null => null)
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return errorResponse(503, 'MEMBERSHIP_RESPONSE_INVALID', 'Group Workspace membership response is invalid')
  }
  const data = (value as Record<string, unknown>).data
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      (data as Record<string, unknown>).organizationId !== organizationId ||
      !Array.isArray((data as Record<string, unknown>).members)) {
    return errorResponse(503, 'MEMBERSHIP_RESPONSE_INVALID', 'Group Workspace membership response is invalid')
  }
  const members: GroupWorkspaceMember[] = []
  for (const item of (data as { members: unknown[] }).members) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return errorResponse(503, 'MEMBERSHIP_RESPONSE_INVALID', 'Group Workspace membership response is invalid')
    }
    const row = item as Record<string, unknown>
    if (typeof row.membershipId !== 'string' || typeof row.subjectId !== 'string' ||
        !['owner', 'admin', 'manager', 'editor', 'analyst', 'billing', 'member'].includes(String(row.role)) ||
        !['INVITED', 'JOINED', 'ACTIVE', 'SUSPENDED', 'LEFT', 'REMOVED'].includes(String(row.status)) ||
        typeof row.version !== 'number' || !Number.isSafeInteger(row.version) || row.version < 1) {
      return errorResponse(503, 'MEMBERSHIP_RESPONSE_INVALID', 'Group Workspace membership response is invalid')
    }
    members.push(row as unknown as GroupWorkspaceMember)
  }
  return { members }
}

async function callW07SeatMutation(input: {
  request: Request
  principal: ContentPrincipal
  pathname: string
  body: Record<string, string | boolean>
  idempotencyKey: string
}): Promise<Response> {
  const headers = new Headers(input.request.headers)
  headers.set('Idempotency-Key', input.idempotencyKey)
  const transportRequest = new Request(input.request.url, { method: 'POST', headers })
  return callW07Subscription({
    request: transportRequest,
    pathname: input.pathname,
    method: 'POST',
    principal: input.principal,
    body: input.body,
  })
}

async function forward(request: Request, context: RouteContext, method: 'GET' | 'POST' | 'DELETE'): Promise<Response> {
  try {
    const { segments } = await context.params
    const path = resolvePath(method, segments)
    if (!path) return errorResponse(404, 'NOT_FOUND', 'Group Workspace endpoint not found')

    // Read-only membership listing is authorized by W08 against the exact workspace.
    if (method === 'GET') {
      await enforcePublicReadRateLimit(request)
      const principal = await resolveCookieSubscriptionPrincipal(request)
      if (principal instanceof Response) return principal
      return await callW08Creator(request, path, method)
    }

    // Apply origin/IP admission before identity resolution; account and fixed-operation
    // buckets are applied immediately after the authenticated principal is established.
    await enforceW01WriteRateLimit(request)
    const principal = await resolveCookieSubscriptionPrincipal(request)
    if (principal instanceof Response) return principal
    await enforceW01WriteAccountRateLimit(principal.userId)
    await enforceW01WriteEndpointRateLimit('groupWorkspace.mutation')

    const parts = segments ?? []
    let operation: GroupWorkspaceOperation
    let organizationId: string | null = null
    let invitationId: string | null = null
    let membershipId: string | null = null
    let targetMembershipId: string | null = null
    let inviteeSubjectId: string | null = null
    let invitationTokenDigest: string | null = null
    let expectedVersion: number | null = null
    let role: 'owner' | 'admin' | 'member' | null = null
    let rawKey: string | null

    if (parts.length === 0 && method === 'POST') {
      operation = 'WORKSPACE_CREATE'
      rawKey = request.headers.get('Idempotency-Key')
      const parsed = await readBoundedJsonBody(request.clone(), 16 * 1024)
      if (parsed.ok === false) return errorResponse(parsed.status, parsed.code, 'Invalid workspace creation request')
    } else if (parts.length === 2 && parts[0] === 'invitations' && parts[1] === 'accept' && method === 'POST') {
      operation = 'INVITATION_ACCEPT'
      inviteeSubjectId = principal.userId
      rawKey = request.headers.get('Idempotency-Key')
      const parsed = await readBoundedJsonBody(request.clone(), 8 * 1024)
      if (parsed.ok === false || !parsed.value || typeof parsed.value !== 'object' || Array.isArray(parsed.value)) {
        return errorResponse(parsed.ok === false ? parsed.status : 422, parsed.ok === false ? parsed.code : 'VALIDATION_FAILED', 'Invalid invitation acceptance request')
      }
      const acceptBody = parsed.value as { invitationToken?: unknown }
      if (typeof acceptBody.invitationToken === 'string') invitationTokenDigest = await digestHex(acceptBody.invitationToken)
    } else if (parts.length === 2 && parts[1] === 'invitations' && method === 'POST') {
      operation = 'INVITATION_CREATE'
      organizationId = parts[0]!
      rawKey = request.headers.get('Idempotency-Key')
      const parsed = await readBoundedJsonBody(request.clone(), 16 * 1024)
      if (parsed.ok === false || !parsed.value || typeof parsed.value !== 'object' || Array.isArray(parsed.value)) {
        return errorResponse(parsed.ok === false ? parsed.status : 422, parsed.ok === false ? parsed.code : 'VALIDATION_FAILED', 'Invalid invitation request')
      }
      const body = parsed.value as { inviteeSubjectId?: unknown; role?: unknown }
      inviteeSubjectId = typeof body.inviteeSubjectId === 'string' ? body.inviteeSubjectId : null
      role = body.role === 'admin' ? 'admin' : body.role === 'member' ? 'member' : null
    } else if (parts.length === 3 && parts[1] === 'invitations' && method === 'DELETE') {
      operation = 'INVITATION_REVOKE'
      organizationId = parts[0]!
      invitationId = parts[2]!
      rawKey = request.headers.get('If-Match')
      if (!await readEmptyRequestBody(request.clone())) return errorResponse(400, 'VALIDATION_FAILED', 'Invitation revocation does not accept a request body')
    } else if (parts.length === 4 && parts[1] === 'members' && parts[3] === 'role' && method === 'POST') {
      operation = 'MEMBER_ROLE_CHANGE'
      organizationId = parts[0]!
      membershipId = parts[2]!
      rawKey = request.headers.get('If-Match')
      expectedVersion = parseStrongEtag(rawKey)
      const parsed = await readBoundedJsonBody(request.clone(), 4 * 1024)
      if (parsed.ok === false || !parsed.value || typeof parsed.value !== 'object' || Array.isArray(parsed.value)) {
        return errorResponse(parsed.ok === false ? parsed.status : 422, parsed.ok === false ? parsed.code : 'VALIDATION_FAILED', 'Invalid membership role request')
      }
      const body = parsed.value as { role?: unknown }
      if (body.role !== 'owner' && body.role !== 'admin' && body.role !== 'member') {
        return errorResponse(400, 'VALIDATION_FAILED', 'A supported local membership role is required')
      }
      role = body.role
    } else if (parts.length === 4 && parts[1] === 'members' && parts[3] === 'seat' && method === 'POST') {
      operation = 'MEMBER_SEAT_ASSIGN'
      organizationId = parts[0]!
      membershipId = parts[2]!
      rawKey = request.headers.get('If-Match')
      expectedVersion = parseStrongEtag(rawKey)
      if (!await readEmptyRequestBody(request.clone())) return errorResponse(400, 'VALIDATION_FAILED', 'Paid seat assignment does not accept a request body')
    } else if (parts.length === 5 && parts[1] === 'members' && parts[3] === 'seat' && parts[4] === 'transfer' && method === 'POST') {
      operation = 'MEMBER_SEAT_TRANSFER'
      organizationId = parts[0]!
      membershipId = parts[2]!
      rawKey = request.headers.get('Idempotency-Key')
      expectedVersion = parseStrongEtag(request.headers.get('If-Match'))
      const parsedTransfer = await readBoundedJsonBody(request.clone(), 4 * 1024)
      if (parsedTransfer.ok === false) return errorResponse(parsedTransfer.status, parsedTransfer.code, 'Invalid seat transfer request')
      const transferBody = parsedTransfer.value as { targetMembershipId?: unknown } | null
      if (!transferBody || typeof transferBody !== 'object' || Array.isArray(transferBody) ||
          Object.keys(transferBody).length !== 1 ||
          typeof transferBody.targetMembershipId !== 'string' || !validPathId(transferBody.targetMembershipId) ||
          transferBody.targetMembershipId === membershipId) {
        return errorResponse(400, 'VALIDATION_FAILED', 'A different active target membership is required')
      }
      targetMembershipId = transferBody.targetMembershipId
    } else {
      operation = 'MEMBER_REMOVE'
      organizationId = parts[0]!
      membershipId = parts[2]!
      rawKey = request.headers.get('If-Match')
      if (!await readEmptyRequestBody(request.clone())) return errorResponse(400, 'VALIDATION_FAILED', 'Member removal does not accept a request body')
      expectedVersion = parseStrongEtag(rawKey)
    }

    await enforceW01WriteEndpointRateLimit('groupWorkspace.' + operation.toLowerCase().replaceAll('_', '.'))

    if (!rawKey || rawKey.trim().length === 0 || rawKey.length > 128) {
      return errorResponse(428, 'PRECONDITION_REQUIRED', 'Idempotency-Key or If-Match is required')
    }
    if ((operation === 'MEMBER_REMOVE' || operation === 'MEMBER_ROLE_CHANGE' || operation === 'MEMBER_SEAT_ASSIGN' || operation === 'MEMBER_SEAT_TRANSFER') &&
        expectedVersion === null) {
      return errorResponse(428, 'PRECONDITION_REQUIRED', 'If-Match with the current membership version is required')
    }
    const idempotencyKey = await digestHex('group-workspace-key|' + rawKey)
    const eventDigest = await digestHex(JSON.stringify([
      principal.userId, operation, idempotencyKey, organizationId, invitationId, membershipId, targetMembershipId,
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
        targetMembershipId,
        inviteeSubjectId,
        invitationTokenDigest,
        expectedVersion,
        role,
        idempotencyKey,
      },
    })
    if (!audit.ok) {
      return errorResponse(503, 'AUDIT_CONFIRMATION_FAILED', 'Group Workspace audit intent was not durably confirmed')
    }

    if (operation === 'MEMBER_SEAT_ASSIGN' || operation === 'MEMBER_SEAT_TRANSFER' || operation === 'MEMBER_REMOVE') {
      const permission = await authorizeGroupWorkspacePermission(request, organizationId!, 'organization.member.manage')
      if (permission) return permission
      const workspaceMembers = await readWorkspaceMembers(request, organizationId!)
      if (workspaceMembers instanceof Response) return workspaceMembers
      const sourceMember = workspaceMembers.members.find(member => member.membershipId === membershipId)

      if (operation === 'MEMBER_SEAT_TRANSFER') {
        const targetMember = workspaceMembers.members.find(member => member.membershipId === targetMembershipId)
        const transferIdempotencyKey = 'group-seat-transfer:' + await digestHex(JSON.stringify([
          organizationId, membershipId, idempotencyKey,
        ]))
        // First resolve an earlier committed transfer. This replay-only call lets
        // retries recover a failed post-transfer reclaim even if W08 has since
        // marked either membership LEFT/REMOVED; it can never create a new transfer.
        const replay = await callW07SeatMutation({
          request,
          principal,
          pathname: '/internal/group-seat-pools/w01/transfer',
          body: {
            groupWorkspaceId: organizationId!,
            fromMembershipId: membershipId!,
            toMembershipId: targetMembershipId!,
            replayOnly: true,
          },
          idempotencyKey: transferIdempotencyKey,
        })
        if (!replay.ok) return replay
        const replayPayload = await replay.clone().json().catch((_error: unknown): null => null) as {
          data?: { transferred?: unknown; replayed?: unknown }
        } | null
        if (!replayPayload?.data || typeof replayPayload.data.transferred !== 'boolean' ||
            typeof replayPayload.data.replayed !== 'boolean' ||
            replayPayload.data.transferred !== replayPayload.data.replayed) {
          return errorResponse(503, 'GROUP_SEAT_TRANSFER_UNAVAILABLE', 'W07 did not confirm transfer replay state')
        }
        if (replayPayload.data.transferred && replayPayload.data.replayed) {
          const targetStillActive = targetMember?.status === 'ACTIVE'
          if (!targetStillActive) {
            const reclaimed = await callW07SeatMutation({
              request,
              principal,
              pathname: '/internal/group-seat-pools/w01/reclaim',
              body: { groupWorkspaceId: organizationId!, membershipId: targetMembershipId! },
              idempotencyKey: 'group-seat-transfer-race-reclaim:' + await digestHex(JSON.stringify([
                organizationId, membershipId, targetMembershipId, idempotencyKey,
              ])),
            })
            if (!reclaimed.ok) {
              return errorResponse(503, 'GROUP_SEAT_RECLAIM_UNAVAILABLE', 'Previously transferred seat still requires target-membership reconciliation')
            }
            return errorResponse(409, 'MEMBERSHIP_NOT_ACTIVE', 'Target membership is no longer active; the transferred seat was reclaimed')
          }
          return replay
        }

        if (!sourceMember || sourceMember.status !== 'ACTIVE') {
          return errorResponse(409, 'MEMBERSHIP_NOT_ACTIVE', 'The source membership must be active for a new seat transfer')
        }
        if (!targetMember || targetMember.status !== 'ACTIVE') {
          return errorResponse(409, 'MEMBERSHIP_NOT_ACTIVE', 'The target membership must be active for a new seat transfer')
        }
        if (targetMember.subjectId === sourceMember.subjectId) {
          return errorResponse(409, 'MEMBERSHIP_NOT_ACTIVE', 'A paid seat cannot be transferred between memberships for the same beneficiary')
        }
        if (sourceMember.version !== expectedVersion) {
          return errorResponse(412, 'PRECONDITION_FAILED', 'Source membership changed; refresh before retrying')
        }

        const transferred = await callW07SeatMutation({
          request,
          principal,
          pathname: '/internal/group-seat-pools/w01/transfer',
          body: {
            groupWorkspaceId: organizationId!,
            fromMembershipId: membershipId!,
            toMembershipId: targetMember.membershipId,
            toBeneficiaryUserId: targetMember.subjectId,
          },
          idempotencyKey: transferIdempotencyKey,
        })
        if (!transferred.ok) return transferred
        const confirmedMembers = await readWorkspaceMembers(request, organizationId!)
        const confirmedTarget = confirmedMembers instanceof Response ? null :
          confirmedMembers.members.find(member => member.membershipId === targetMember.membershipId &&
            member.subjectId === targetMember.subjectId && member.status === 'ACTIVE')
        if (!confirmedTarget) {
          const reclaimed = await callW07SeatMutation({
            request,
            principal,
            pathname: '/internal/group-seat-pools/w01/reclaim',
            body: { groupWorkspaceId: organizationId!, membershipId: targetMember.membershipId },
            idempotencyKey: 'group-seat-transfer-race-reclaim:' + await digestHex(JSON.stringify([
              organizationId, membershipId, targetMember.membershipId, idempotencyKey,
            ])),
          })
          if (!reclaimed.ok) return errorResponse(503, 'GROUP_SEAT_RECLAIM_UNAVAILABLE', 'Transferred seat could not be safely reclaimed after target membership changed')
          return confirmedMembers instanceof Response
            ? confirmedMembers
            : errorResponse(409, 'MEMBERSHIP_NOT_ACTIVE', 'Target membership changed before the seat transfer completed')
        }
        return transferred
      }

      if (!sourceMember) {
        return errorResponse(409, 'MEMBERSHIP_NOT_ACTIVE', 'The Group Workspace membership is unavailable')
      }

      // A prior removal may have committed in W08 while the final W07 reclaim
      // failed. Allow the same authorized removal request to retry that exact
      // cleanup even though W08 has already advanced the membership version.
      // Reclaim is source-scoped and idempotent in W07; this path never restores
      // or mutates the W08 membership.
      if (operation === 'MEMBER_REMOVE' && (sourceMember.status === 'REMOVED' || sourceMember.status === 'LEFT')) {
        const reclaimed = await callW07SeatMutation({
          request,
          principal,
          pathname: '/internal/group-seat-pools/w01/reclaim',
          body: { groupWorkspaceId: organizationId!, membershipId: sourceMember.membershipId },
          idempotencyKey: 'group-seat-reclaim:' + await digestHex(JSON.stringify([organizationId, membershipId, idempotencyKey])),
        })
        if (!reclaimed.ok) {
          return errorResponse(503, 'GROUP_SEAT_RECLAIM_UNAVAILABLE', 'Removed member paid seat still requires reconciliation')
        }
        return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } })
      }

      if (sourceMember.status !== 'ACTIVE') {
        return errorResponse(409, 'MEMBERSHIP_NOT_ACTIVE', 'Only an active Group Workspace membership can hold or release a paid seat')
      }
      if (sourceMember.version !== expectedVersion) {
        return errorResponse(412, 'PRECONDITION_FAILED', 'Membership changed; refresh before retrying')
      }

      if (operation === 'MEMBER_SEAT_ASSIGN') {
        const assigned = await callW07SeatMutation({
          request,
          principal,
          pathname: '/internal/group-seat-pools/w01/assign',
          body: { groupWorkspaceId: organizationId!, membershipId: sourceMember.membershipId, beneficiaryUserId: sourceMember.subjectId },
          idempotencyKey: 'group-seat-assign:' + await digestHex(JSON.stringify([organizationId, membershipId, idempotencyKey])),
        })
        if (!assigned.ok) return assigned
        // Close the cross-worker race with a concurrent member removal: if W08
        // no longer confirms this exact active membership, immediately reclaim.
        const confirmedMembers = await readWorkspaceMembers(request, organizationId!)
        const confirmed = confirmedMembers instanceof Response ? null :
          confirmedMembers.members.find(member => member.membershipId === sourceMember.membershipId &&
            member.subjectId === sourceMember.subjectId && member.status === 'ACTIVE')
        if (!confirmed) {
          const reclaimed = await callW07SeatMutation({
            request,
            principal,
            pathname: '/internal/group-seat-pools/w01/reclaim',
            body: { groupWorkspaceId: organizationId!, membershipId: sourceMember.membershipId },
            idempotencyKey: 'group-seat-reclaim:' + await digestHex(JSON.stringify([organizationId, membershipId, idempotencyKey])),
          })
          if (!reclaimed.ok) return errorResponse(503, 'GROUP_SEAT_RECLAIM_UNAVAILABLE', 'Paid Group Workspace seat could not be safely reclaimed')
          return confirmedMembers instanceof Response
            ? confirmedMembers
            : errorResponse(409, 'MEMBERSHIP_NOT_ACTIVE', 'The Group Workspace membership changed before the paid seat could be assigned')
        }
        return assigned
      }

      if (sourceMember.role === 'owner') {
        const activeOwners = workspaceMembers.members.filter(member => member.role === 'owner' && member.status === 'ACTIVE')
        if (activeOwners.length <= 1) {
          return errorResponse(409, 'LAST_OWNER_REQUIRED', 'A Group Workspace must retain at least one active Owner')
        }
        const rolePermission = await authorizeGroupWorkspacePermission(request, organizationId!, 'organization.role.manage')
        if (rolePermission) return rolePermission
      }
      // Revoke the entitlement before ending the W08 membership. If W08's CAS
      // version check loses a race, the seat is safely free rather than granting
      // creator access to a removed member.
      const reclaimed = await callW07SeatMutation({
        request,
        principal,
        pathname: '/internal/group-seat-pools/w01/reclaim',
        body: { groupWorkspaceId: organizationId!, membershipId: sourceMember.membershipId },
        idempotencyKey: 'group-seat-reclaim:' + await digestHex(JSON.stringify([organizationId, membershipId, idempotencyKey])),
      })
      if (!reclaimed.ok) return errorResponse(503, 'GROUP_SEAT_RECLAIM_UNAVAILABLE', 'Paid Group Workspace seat could not be safely reclaimed')
    }

    const removed = await callW08Creator(request, path, method)
    if (operation === 'MEMBER_REMOVE' && removed.ok) {
      // A second idempotent reclaim closes the race where an assignment began
      // after the pre-removal reclaim but before W08 committed the removal.
      const finalReclaim = await callW07SeatMutation({
        request,
        principal,
        pathname: '/internal/group-seat-pools/w01/reclaim',
        body: { groupWorkspaceId: organizationId!, membershipId: membershipId! },
        idempotencyKey: 'group-seat-reclaim:' + await digestHex(JSON.stringify([organizationId, membershipId, idempotencyKey])),
      })
      if (!finalReclaim.ok) return errorResponse(503, 'GROUP_SEAT_RECLAIM_UNAVAILABLE', 'Removed member paid seat requires reconciliation')
    }
    return removed
  } catch (error) {
    if (error instanceof TrafficLimitError) return rateLimitResponse(request)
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
