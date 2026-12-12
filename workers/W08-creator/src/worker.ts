import { admitCreatorDecision, creatorApplicationReplayMatches, parseExpectedVersion, validIdempotencyKey } from './policy.js'
import { evaluateCreatorApplicationPermission } from './authz/creator-application-permission.js'
import { handlePermissionCheck } from './authz/handler.js'
import { handleScheduledPublishPermission } from './authz/scheduled-publish.js'
import { evaluateCaslPermission, type LayerId } from './authz/casl-policy.js'
import { getW08CreatorStore, getW08GroupWorkspaceStore, getW08GroupWorkspaceInvitationStore, getW08CreatorRepresentationStore, type W08RuntimeEnv } from './neon/runtime.js'
import { handleCreatorRepresentationRequest } from './creator-representation-http-runtime.js'
import type { W08CreatorRepresentationStore } from './creator-representation-store.js'
import type { W08GroupWorkspaceStore } from './group-workspace-store.js'
import type { W08GroupWorkspaceInvitationStore } from './group-workspace-invitation-store.js'
import type { CreatorApplicationRow, W08CreatorStore } from './creator-store.js'

export interface W08Env extends W08RuntimeEnv {
  W02_AUTH: Fetcher
}

type Principal = {
  active: boolean
  userId: string
  email: string
  accountState?: string
  layer?: string
}

type ApplicationRow = CreatorApplicationRow

const json = (body: unknown, status = 200, extraHeaders?: HeadersInit) => {
  const headers = new Headers({ 'cache-control': 'no-store' })
  new Headers(extraHeaders).forEach((value, key) => headers.set(key, value))
  return Response.json({ data: body, requestId: crypto.randomUUID() }, { status, headers })
}

const errorResponse = (status: number, code: string, message: string) =>
  json({ error: { code, message, details: {} }, requestId: crypto.randomUUID() }, status)

const readBody = async (request: Request): Promise<Record<string, unknown> | null> => {
  try {
    const value: unknown = await request.json()
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
  } catch {
    return null
  }
}

async function principalFor(env: W08Env, request: Request): Promise<Principal | Response> {
  try {
    const headers = new Headers(request.headers)
    headers.delete('host')
    headers.delete('content-length')
    const response = await env.W02_AUTH.fetch(new Request('https://luckread-w02.internal/internal/auth/principal', {
      method: 'POST',
      headers,
    }))
    const value: unknown = await response.json().catch(() => null)
    if (
      response.ok && value && typeof value === 'object' &&
      (value as Principal).active === true &&
      typeof (value as Principal).userId === 'string' &&
      typeof (value as Principal).layer === 'string'
    ) {
      const principal = value as Principal
      if (principal.accountState !== 'ACTIVE') return errorResponse(403, 'ACCOUNT_NOT_ACTIVE', 'An active account is required')
      return principal
    }
    if (response.status === 401 || (value as { active?: unknown } | null)?.active === false) {
      return errorResponse(401, 'UNAUTHENTICATED', 'Authentication required')
    }
    return errorResponse(503, 'IDENTITY_SERVICE_UNAVAILABLE', 'Identity service unavailable')
  } catch {
    return errorResponse(503, 'IDENTITY_SERVICE_UNAVAILABLE', 'Identity service unavailable')
  }
}



async function callRoleGrant(
  env: W08Env,
  originalRequest: Request,
  input: {
    subjectId: string
    roleId: 'creator'
    scopeType: 'global'
    scopeId: string | null
    approvalRef: string
  },
): Promise<{ ok: true; replayed: boolean } | { ok: false; status: number; code: string }> {
  try {
    const headers = new Headers(originalRequest.headers)
    headers.delete('host')
    headers.delete('content-length')
    headers.set('X-LuckRead-Caller', 'W08')
    headers.set('X-LuckRead-Transport-Version', '1.0')
    headers.set('content-type', 'application/json; charset=utf-8')
    const response = await env.W02_AUTH.fetch(new Request('https://luckread-w02.internal/internal/authz/role-assignment', {
      method: 'POST',
      headers,
      body: JSON.stringify(input),
    }))
    const value: unknown = await response.json().catch(() => null)
    if (response.ok && value && typeof value === 'object' && typeof (value as { assignmentId?: unknown }).assignmentId === 'string') {
      return { ok: true, replayed: (value as { replayed?: unknown }).replayed === true }
    }
    const payload = value as { error?: { code?: unknown } } | null
    return {
      ok: false,
      status: response.status >= 400 && response.status < 600 ? response.status : 503,
      code: typeof payload?.error?.code === 'string' ? payload.error.code : 'ROLE_GRANT_FAILED',
    }
  } catch {
    return { ok: false, status: 503, code: 'ROLE_GRANT_UNAVAILABLE' }
  }
}



async function retryCreatorGrant(
  env: W08Env,
  request: Request,
  store: W08CreatorStore,
  application: ApplicationRow,
): Promise<Response> {
  if (application.status !== 'APPROVED') {
    return json({ applicationId: application.application_id, status: application.status, grantState: application.grant_state, version: application.version })
  }
  if (application.grant_state === 'GRANTED') {
    return json({ applicationId: application.application_id, status: application.status, grantState: application.grant_state, version: application.version, replayed: true })
  }

  const creator = await store.findCreatorByUser(application.user_id)
  if (!creator || creator.application_id !== application.application_id) {
    return errorResponse(409, 'CREATOR_IDENTITY_CONFLICT', 'Creator identity is already linked to another application')
  }

  const grant = await callRoleGrant(env, request, {
    subjectId: application.user_id,
    roleId: 'creator',
    scopeType: 'global',
    scopeId: null,
    approvalRef: 'creator-application-' + application.application_id,
  })
  if (!grant.ok) {
    return errorResponse(503, 'ROLE_GRANT_PENDING', 'Approval was saved but creator authorization is pending; repeat the same decision to retry')
  }

  const now = new Date().toISOString()
  await store.completeCreatorGrant({
    applicationId: application.application_id,
    applicantId: application.user_id,
    creatorId: creator.creator_id,
    actorId: application.decided_by ?? 'system',
    idempotencyKey: application.decision_idempotency_key,
    correlationId: request.headers.get('X-LuckRead-Correlation-Id')?.trim().slice(0, 128) ||
      request.headers.get('cf-ray')?.trim().slice(0, 128) || null,
    now,
  })
  const latest = await store.readApplication(application.application_id)
  return json({
    applicationId: application.application_id,
    status: latest?.status ?? 'APPROVED',
    grantState: latest?.grant_state ?? 'GRANTED',
    version: latest?.version ?? application.version + 1,
    replayed: grant.replayed,
  })
}

async function handleApplicationCreate(env: W08Env, request: Request, store: W08CreatorStore): Promise<Response> {
  const principal = await principalFor(env, request)
  if (principal instanceof Response) return principal
  const key = request.headers.get('Idempotency-Key')
  if (!validIdempotencyKey(key)) return errorResponse(428, 'PRECONDITION_REQUIRED', 'A valid Idempotency-Key is required')

  const body = await readBody(request)
  if (!body) return errorResponse(400, 'VALIDATION_FAILED', 'A JSON application body is required')
  const creatorType = typeof body.creatorType === 'string' ? body.creatorType.toUpperCase() : ''
  const statement = typeof body.statement === 'string' ? body.statement.trim() : ''
  if (!['PERSONAL', 'WRITER', 'VIDEO_CREATOR', 'DEVELOPER', 'ARTIST', 'OTHER'].includes(creatorType)) {
    return errorResponse(400, 'VALIDATION_FAILED', 'Unsupported creator type')
  }
  if (statement.length > 2000) return errorResponse(400, 'VALIDATION_FAILED', 'Application statement is too long')

  const replay = await store.findApplicationByIdempotency(principal.userId, key)
  if (replay) {
    if (!creatorApplicationReplayMatches(replay, { creatorType, statement })) return errorResponse(409, 'IDEMPOTENCY_CONFLICT', 'Idempotency key was used with different application data')
    return json({ applicationId: replay.application_id, status: replay.status, grantState: replay.grant_state, version: replay.version, replayed: true })
  }
  if (evaluateCreatorApplicationPermission(principal, 'creator.application.apply', { ownerId: principal.userId }).decision !== 'ALLOW') return errorResponse(403, 'VERIFIED_USER_REQUIRED', 'Email verification and L2 access are required')

  const existingCreator = await store.findCreatorByUser(principal.userId)
  if (existingCreator) return errorResponse(409, 'CREATOR_ALREADY_EXISTS', 'This account already has a creator identity')

  const existingPending = await store.findPendingApplicationByUser(principal.userId)
  if (existingPending) return errorResponse(409, 'APPLICATION_ALREADY_PENDING', 'A creator application is already pending')

  const applicationId = crypto.randomUUID()
  const now = new Date().toISOString()
  try {
    await store.createApplication({
      applicationId,
      userId: principal.userId,
      creatorType,
      statement,
      idempotencyKey: key,
      correlationId: request.headers.get('X-LuckRead-Correlation-Id')?.trim().slice(0, 128) ||
        request.headers.get('cf-ray')?.trim().slice(0, 128) || null,
      now,
    })
  } catch {
    return errorResponse(409, 'APPLICATION_CONFLICT', 'Creator application could not be created; refresh and retry')
  }
  return json({ applicationId, status: 'PENDING', grantState: 'NOT_REQUESTED', version: 1 }, 201, { etag: '"1"' })
}

async function handleApplicationRead(env: W08Env, request: Request, store: W08CreatorStore): Promise<Response> {
  const principal = await principalFor(env, request)
  if (principal instanceof Response) return principal
  if (evaluateCreatorApplicationPermission(principal, 'creator.application.read.own', { ownerId: principal.userId }).decision !== 'ALLOW') {
    return errorResponse(403, 'PERMISSION_DENIED', 'You may only read your own creator application')
  }
  const row = await store.findOwnApplication(principal.userId)
  return json({ application: row ?? null }, 200, row ? { etag: '"' + row.version + '"' } : undefined)
}

async function handleAdminApplicationList(env: W08Env, request: Request, store: W08CreatorStore): Promise<Response> {
  const principal = await principalFor(env, request)
  if (principal instanceof Response) return principal
  if (evaluateCreatorApplicationPermission(principal, 'creator.application.review', {}).decision !== 'ALLOW') return errorResponse(403, 'PERMISSION_DENIED', 'L7 or L8 authorization is required')
  const url = new URL(request.url)
  const limitValue = Number(url.searchParams.get('limit') ?? '25')
  const limit = Number.isSafeInteger(limitValue) ? Math.max(1, Math.min(50, limitValue)) : 25
  const rows = await store.listReviewableApplications(principal.userId, limit)
  return json({ data: rows, limit })
}

async function handleAdminApplicationDecision(env: W08Env, request: Request, store: W08CreatorStore): Promise<Response> {
  const principal = await principalFor(env, request)
  if (principal instanceof Response) return principal
  if (evaluateCreatorApplicationPermission(principal, 'creator.application.review', {}).decision !== 'ALLOW') return errorResponse(403, 'PERMISSION_DENIED', 'L7 or L8 authorization is required')
  const idempotencyKey = request.headers.get('Idempotency-Key')
  if (!validIdempotencyKey(idempotencyKey)) return errorResponse(428, 'PRECONDITION_REQUIRED', 'A valid Idempotency-Key is required')
  const body = await readBody(request)
  if (!body || typeof body.applicationId !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(body.applicationId)) {
    return errorResponse(400, 'VALIDATION_FAILED', 'Invalid applicationId')
  }
  const decision = typeof body.decision === 'string' ? body.decision.toUpperCase() : ''
  if (decision !== 'APPROVED' && decision !== 'REJECTED') return errorResponse(400, 'VALIDATION_FAILED', 'Decision must be APPROVED or REJECTED')
  const reason = typeof body.reason === 'string' ? body.reason.trim() : ''
  if (reason.length > 500) return errorResponse(400, 'VALIDATION_FAILED', 'Decision reason is too long')

  let application = await store.readApplication(body.applicationId)
  if (!application) return errorResponse(404, 'NOT_FOUND', 'Creator application not found')
  const admission = admitCreatorDecision({
    applicationStatus: application.status,
    requestedDecision: decision,
    applicantId: application.user_id,
    actorId: principal.userId,
    storedDecision: application.status,
    storedActorId: application.decided_by,
    storedIdempotencyKey: application.decision_idempotency_key,
    requestIdempotencyKey: idempotencyKey,
  })
  if (admission === 'SELF_APPROVAL_DENIED') return errorResponse(403, 'SELF_APPROVAL_DENIED', 'An application cannot be approved by its own applicant')
  if (admission === 'DECISION_CONFLICT') return errorResponse(409, 'DECISION_CONFLICT', 'This application already has a different final decision')
  if (admission === 'REPLAY') return decision === 'APPROVED' ? retryCreatorGrant(env, request, store, application) : json({
    applicationId: application.application_id,
    status: application.status,
    grantState: application.grant_state,
    version: application.version,
    replayed: true,
  })

  const expectedVersion = parseExpectedVersion(request.headers.get('If-Match'))
  if (expectedVersion === null) return errorResponse(428, 'PRECONDITION_REQUIRED', 'If-Match with the current application version is required')
  if (expectedVersion !== application.version) return errorResponse(412, 'PRECONDITION_FAILED', 'Creator application changed; refresh before deciding')

  const correlationId = request.headers.get('X-LuckRead-Correlation-Id')?.trim().slice(0, 128) ||
    request.headers.get('cf-ray')?.trim().slice(0, 128) || null
  if (decision === 'APPROVED') {
    const existingCreator = await store.findCreatorByUser(application.user_id)
    if (existingCreator && existingCreator.application_id !== application.application_id) {
      return errorResponse(409, 'CREATOR_IDENTITY_CONFLICT', 'User already has a creator identity')
    }
    const now = new Date().toISOString()
    try {
      const changed = await store.approveApplication({
        applicationId: application.application_id,
        applicantId: application.user_id,
        creatorType: application.creator_type,
        actorId: principal.userId,
        idempotencyKey,
        reason,
        expectedVersion,
        correlationId,
        now,
      })
      if (!changed) {
        const current = await store.readApplication(application.application_id)
        if (!current || current.status !== 'APPROVED' || current.decided_by !== principal.userId || current.decision_idempotency_key !== idempotencyKey) {
          return errorResponse(412, 'PRECONDITION_FAILED', 'Creator application changed; refresh before deciding')
        }
      }
    } catch {
      return errorResponse(409, 'CREATOR_IDENTITY_CONFLICT', 'Creator identity could not be established')
    }
    application = (await store.readApplication(application.application_id)) ?? application
    return retryCreatorGrant(env, request, store, application)
  }

  const now = new Date().toISOString()
  const changed = await store.rejectApplication({
    applicationId: application.application_id,
    applicantId: application.user_id,
    creatorType: application.creator_type,
    actorId: principal.userId,
    idempotencyKey,
    reason,
    expectedVersion,
    correlationId,
    now,
  })
  if (!changed) return errorResponse(412, 'PRECONDITION_FAILED', 'Creator application changed; refresh before deciding')
  application = (await store.readApplication(application.application_id)) ?? application
  return json({ applicationId: application.application_id, status: application.status, grantState: application.grant_state, version: application.version })
}

async function handleActiveCreatorSelf(env: W08Env, request: Request, store: W08CreatorStore): Promise<Response> {
  const principal = await principalFor(env, request)
  if (principal instanceof Response) return principal

  const permission = evaluateCaslPermission({
    layer: (principal.layer ?? '') as LayerId,
    subjectId: principal.userId,
    accountState: principal.accountState ?? null,
    action: 'creator.read.self',
    resourceType: 'Creator',
    resourceAttributes: { ownerId: principal.userId },
  })
  if (permission.decision !== 'ALLOW') {
    return errorResponse(403, 'CREATOR_PERMISSION_REQUIRED', 'An active creator identity is required')
  }

  const creator = await store.findActiveCreator(principal.userId)
  if (!creator) return errorResponse(403, 'CREATOR_NOT_ACTIVE', 'An active creator identity is required')
  return json({ creatorId: creator.creator_id, status: 'ACTIVE' })
}


async function authorizeGroupWorkspaceAction(
  request: Request,
  env: W08Env,
  action: string,
  resourceType: 'Organization' | 'OrganizationInvitation',
  resourceAttributes: Record<string, unknown>,
): Promise<Response | null> {
  const headers = new Headers(request.headers)
  headers.delete('host')
  headers.delete('content-length')
  headers.set('content-type', 'application/json; charset=utf-8')
  const check = new Request('https://luckread-w08-creator.internal/internal/authz/check-permission', {
    method: 'POST',
    headers,
    body: JSON.stringify({ action, resourceType, resourceAttributes }),
  })
  const response = await handlePermissionCheck(check, env)
  const value: unknown = await response.json().catch(() => null)
  const decision = value && typeof value === 'object' ? (value as { decision?: unknown }).decision : undefined
  if (response.status >= 500) return errorResponse(503, 'AUTHORIZATION_UNAVAILABLE', 'Organization authorization unavailable')
  if (decision === 'ALLOW') return null
  if (decision === 'DENY') return errorResponse(403, 'PERMISSION_DENIED', 'Organization permission required')
  return errorResponse(503, 'AUTHORIZATION_UNAVAILABLE', 'Organization authorization response could not be verified')
}

function randomHex(bytes: Uint8Array): string {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

async function invitationTokenDigest(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  return randomHex(new Uint8Array(digest))
}

async function handleGroupWorkspaceCreate(
  env: W08Env,
  request: Request,
  store: W08GroupWorkspaceStore,
): Promise<Response> {
  const principal = await principalFor(env, request)
  if (principal instanceof Response) return principal
  const key = request.headers.get('Idempotency-Key')
  if (!validIdempotencyKey(key)) return errorResponse(428, 'PRECONDITION_REQUIRED', 'A valid Idempotency-Key is required')
  const body = await readBody(request)
  const name = typeof body?.name === 'string' ? body.name.trim() : ''
  if (!name || name.length > 160) return errorResponse(400, 'VALIDATION_FAILED', 'Workspace name must contain 1 to 160 characters')
  const denied = await authorizeGroupWorkspaceAction(request, env, 'organization.group_workspace.create', 'Organization', { ownerId: principal.userId })
  if (denied) return denied
  const now = new Date().toISOString()
  try {
    const workspace = await store.create({
      organizationId: 'org_' + crypto.randomUUID().replaceAll('-', ''),
      membershipId: 'mem_' + crypto.randomUUID().replaceAll('-', ''),
      ownerSubjectId: principal.userId,
      name,
      idempotencyKey: key,
      now,
    })
    return json({ organizationId: workspace.organization_id, type: workspace.type, name: workspace.name, status: workspace.status, version: workspace.version }, 201, { etag: '"' + workspace.version + '"' })
  } catch (error) {
    const code = error instanceof Error ? error.message : ''
    if (code === 'GROUP_WORKSPACE_IDEMPOTENCY_CONFLICT') return errorResponse(409, 'IDEMPOTENCY_CONFLICT', 'Idempotency key was used with different workspace data')
    return errorResponse(503, 'WORKSPACE_CREATE_UNAVAILABLE', 'Workspace could not be created')
  }
}

async function handleGroupWorkspaceInvitationCreate(
  env: W08Env,
  request: Request,
  organizationId: string,
  store: W08GroupWorkspaceInvitationStore,
): Promise<Response> {
  const principal = await principalFor(env, request)
  if (principal instanceof Response) return principal
  const key = request.headers.get('Idempotency-Key')
  if (!validIdempotencyKey(key)) return errorResponse(428, 'PRECONDITION_REQUIRED', 'A valid Idempotency-Key is required')
  const body = await readBody(request)
  const inviteeSubjectId = typeof body?.inviteeSubjectId === 'string' ? body.inviteeSubjectId.trim() : ''
  const role = typeof body?.role === 'string' ? body.role.toLowerCase() : 'member'
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(inviteeSubjectId) || inviteeSubjectId === principal.userId || !['admin', 'member'].includes(role)) {
    return errorResponse(400, 'VALIDATION_FAILED', 'A different invitee subject and a supported local role are required')
  }
  const permission = role === 'admin' ? 'organization.role.manage' : 'organization.member.manage'
  const denied = await authorizeGroupWorkspaceAction(request, env, permission, 'Organization', { organizationId })
  if (denied) return denied
  const now = new Date()
  const token = randomHex(crypto.getRandomValues(new Uint8Array(32)))
  try {
    const result = await store.create({
      invitationId: 'inv_' + crypto.randomUUID().replaceAll('-', ''),
      membershipId: 'mem_' + crypto.randomUUID().replaceAll('-', ''),
      organizationId,
      inviteeSubjectId,
      role: role as 'admin' | 'member',
      invitedBySubjectId: principal.userId,
      tokenDigest: await invitationTokenDigest(token),
      idempotencyKey: key,
      expiresAt: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      now: now.toISOString(),
    })
    const responseBody = {
      invitationId: result.invitation.invitation_id,
      organizationId: result.invitation.organization_id,
      inviteeSubjectId: result.invitation.invitee_subject_id,
      role: result.invitation.role,
      status: result.invitation.status,
      expiresAt: result.invitation.expires_at,
      replayed: result.replayed,
      ...(!result.replayed ? { invitationToken: token } : {}),
    }
    return json(responseBody, result.replayed ? 200 : 201, { etag: '"' + result.invitation.version + '"' })
  } catch (error) {
    const code = error instanceof Error ? error.message : ''
    if (code === 'GROUP_WORKSPACE_NOT_FOUND') return errorResponse(404, 'NOT_FOUND', 'Workspace not found')
    if (code === 'GROUP_WORKSPACE_INVITATION_IDEMPOTENCY_CONFLICT') return errorResponse(409, 'IDEMPOTENCY_CONFLICT', 'Idempotency key was used with different invitation data')
    if (code === 'GROUP_WORKSPACE_INVITEE_ALREADY_MEMBER') return errorResponse(409, 'INVITEE_ALREADY_MEMBER', 'Invitee already has a current membership')
    return errorResponse(409, 'INVITATION_CONFLICT', 'Invitation could not be created')
  }
}

async function handleGroupWorkspaceInvitationAccept(
  env: W08Env,
  request: Request,
  store: W08GroupWorkspaceInvitationStore,
): Promise<Response> {
  const principal = await principalFor(env, request)
  if (principal instanceof Response) return principal
  const body = await readBody(request)
  const idempotencyKey = request.headers.get('Idempotency-Key')
  if (!validIdempotencyKey(idempotencyKey)) return errorResponse(428, 'PRECONDITION_REQUIRED', 'A valid Idempotency-Key is required')
  const token = typeof body?.invitationToken === 'string' ? body.invitationToken : ''
  if (!/^[a-f0-9]{64}$/.test(token)) return errorResponse(400, 'VALIDATION_FAILED', 'A valid invitation token is required')
  const denied = await authorizeGroupWorkspaceAction(request, env, 'organization.invitation.accept.self', 'OrganizationInvitation', { inviteeSubjectId: principal.userId })
  if (denied) return denied
  try {
    const accepted = await store.accept({ tokenDigest: await invitationTokenDigest(token), actorSubjectId: principal.userId, now: new Date().toISOString() })
    if (!accepted) return errorResponse(409, 'INVITATION_UNAVAILABLE', 'Invitation is invalid, expired, revoked, or already consumed')
    return json({ accepted: true })
  } catch {
    return errorResponse(409, 'INVITATION_CONFLICT', 'Invitation could not be accepted')
  }
}

async function handleGroupWorkspaceInvitationRevoke(
  env: W08Env,
  request: Request,
  organizationId: string,
  invitationId: string,
  store: W08GroupWorkspaceInvitationStore,
): Promise<Response> {
  const principal = await principalFor(env, request)
  if (principal instanceof Response) return principal
  const expectedVersion = parseExpectedVersion(request.headers.get('If-Match'))
  if (expectedVersion === null) return errorResponse(428, 'PRECONDITION_REQUIRED', 'If-Match with the current invitation version is required')
  const denied = await authorizeGroupWorkspaceAction(request, env, 'organization.invitation.revoke', 'OrganizationInvitation', { organizationId })
  if (denied) return denied
  const revoked = await store.revoke({ organizationId, invitationId, actorSubjectId: principal.userId, expectedVersion, now: new Date().toISOString() })
  if (!revoked) return errorResponse(412, 'PRECONDITION_FAILED', 'Invitation changed or is no longer revocable')
  return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } })
}

type GroupWorkspaceActionAuthorizer = typeof authorizeGroupWorkspaceAction

async function handleGroupWorkspaceMembersList(
  env: W08Env,
  request: Request,
  organizationId: string,
  store: W08GroupWorkspaceStore,
  authorize: GroupWorkspaceActionAuthorizer,
): Promise<Response> {
  const principal = await principalFor(env, request)
  if (principal instanceof Response) return principal
  const denied = await authorize(request, env, 'organization.member.read', 'Organization', { organizationId })
  if (denied) return denied
  const workspace = await store.findById(organizationId)
  if (!workspace) return errorResponse(404, 'NOT_FOUND', 'Group Workspace not found')
  const members = await store.listMembers(organizationId)
  return json({
    organizationId,
    members: members.map((member) => ({
      membershipId: member.membership_id,
      subjectId: member.subject_id,
      role: member.role,
      status: member.status,
      version: member.version,
      joinedAt: member.joined_at,
      createdAt: member.created_at,
      updatedAt: member.updated_at,
    })),
  })
}

async function handleGroupWorkspaceMemberRoleChange(
  env: W08Env,
  request: Request,
  organizationId: string,
  membershipId: string,
  store: W08GroupWorkspaceStore,
  authorize: GroupWorkspaceActionAuthorizer,
): Promise<Response> {
  const principal = await principalFor(env, request)
  if (principal instanceof Response) return principal
  const expectedVersion = parseExpectedVersion(request.headers.get('If-Match'))
  if (expectedVersion === null) return errorResponse(428, 'PRECONDITION_REQUIRED', 'If-Match with the current membership version is required')
  const body = await readBody(request)
  if (!body || Object.keys(body).length !== 1 ||
      !['owner', 'admin', 'member'].includes(String(body.role))) {
    return errorResponse(400, 'VALIDATION_FAILED', 'A supported local membership role is required')
  }
  const role = body.role as 'owner' | 'admin' | 'member'
  const denied = await authorize(request, env, 'organization.role.manage', 'Organization', { organizationId })
  if (denied) return denied
  const workspace = await store.findById(organizationId)
  if (!workspace) return errorResponse(404, 'NOT_FOUND', 'Group Workspace not found')
  const members = await store.listMembers(organizationId)
  const target = members.find((member) => member.membership_id === membershipId)
  if (!target) return errorResponse(404, 'NOT_FOUND', 'Group Workspace membership not found')
  if (target.status !== 'ACTIVE') return errorResponse(409, 'MEMBERSHIP_NOT_ACTIVE', 'Only an active membership can change roles')
  if (target.version !== expectedVersion) return errorResponse(412, 'PRECONDITION_FAILED', 'Membership changed; refresh before retrying')
  if (target.role === role) return json({ membershipId, role, version: target.version }, 200, { etag: '"' + target.version + '"' })
  if (target.role === 'owner' && role !== 'owner' &&
      members.filter((member) => member.role === 'owner' && member.status === 'ACTIVE').length <= 1) {
    return errorResponse(409, 'LAST_OWNER_REQUIRED', 'A Group Workspace must retain at least one active Owner')
  }
  const changed = await store.changeMemberRole({
    organizationId, membershipId, role, expectedVersion, now: new Date().toISOString(),
  })
  if (!changed) return errorResponse(412, 'PRECONDITION_FAILED', 'Membership changed; refresh before retrying')
  return json({ membershipId, role, version: expectedVersion + 1 }, 200, { etag: '"' + (expectedVersion + 1) + '"' })
}

async function handleGroupWorkspaceMemberRemove(
  env: W08Env,
  request: Request,
  organizationId: string,
  membershipId: string,
  store: W08GroupWorkspaceStore,
  authorize: GroupWorkspaceActionAuthorizer,
): Promise<Response> {
  const principal = await principalFor(env, request)
  if (principal instanceof Response) return principal
  const expectedVersion = parseExpectedVersion(request.headers.get('If-Match'))
  if (expectedVersion === null) return errorResponse(428, 'PRECONDITION_REQUIRED', 'If-Match with the current membership version is required')
  const denied = await authorize(request, env, 'organization.member.manage', 'Organization', { organizationId })
  if (denied) return denied
  const workspace = await store.findById(organizationId)
  if (!workspace) return errorResponse(404, 'NOT_FOUND', 'Group Workspace not found')
  const members = await store.listMembers(organizationId)
  const target = members.find((member) => member.membership_id === membershipId)
  if (!target) return errorResponse(404, 'NOT_FOUND', 'Group Workspace membership not found')
  if (target.status !== 'ACTIVE') return errorResponse(409, 'MEMBERSHIP_NOT_ACTIVE', 'Only an active membership can be removed')
  if (target.role === 'owner') {
    const roleDenied = await authorize(request, env, 'organization.role.manage', 'Organization', { organizationId })
    if (roleDenied) return roleDenied
  }
  if (target.version !== expectedVersion) return errorResponse(412, 'PRECONDITION_FAILED', 'Membership changed; refresh before retrying')
  if (target.role === 'owner' &&
      members.filter((member) => member.role === 'owner' && member.status === 'ACTIVE').length <= 1) {
    return errorResponse(409, 'LAST_OWNER_REQUIRED', 'A Group Workspace must retain at least one active Owner')
  }
  const changed = await store.endMembership({
    organizationId, membershipId, actorSubjectId: principal.userId,
    status: 'REMOVED', expectedVersion, now: new Date().toISOString(),
  })
  if (!changed) return errorResponse(412, 'PRECONDITION_FAILED', 'Membership changed; refresh before retrying')
  return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } })
}

export type W08CreatorWorkerDependencies = Readonly<{
  getCreatorStore?: (env: W08Env) => W08CreatorStore
  getGroupWorkspaceStore?: (env: W08Env) => W08GroupWorkspaceStore
  getGroupWorkspaceInvitationStore?: (env: W08Env) => W08GroupWorkspaceInvitationStore
  getCreatorRepresentationStore?: (env: W08Env) => W08CreatorRepresentationStore
  authorizeGroupWorkspaceAction?: GroupWorkspaceActionAuthorizer
}>

export function createW08CreatorWorker(dependencies: W08CreatorWorkerDependencies = {}) {
  const getCreatorStore = dependencies.getCreatorStore ?? getW08CreatorStore
  const getGroupWorkspaceStore = dependencies.getGroupWorkspaceStore ?? getW08GroupWorkspaceStore
  const getGroupWorkspaceInvitationStore = dependencies.getGroupWorkspaceInvitationStore ?? getW08GroupWorkspaceInvitationStore
  const getCreatorRepresentationStore = dependencies.getCreatorRepresentationStore ?? getW08CreatorRepresentationStore
  const authorize = dependencies.authorizeGroupWorkspaceAction ?? authorizeGroupWorkspaceAction

  return {
    async scheduled(controller: { scheduledTime: number }, env: W08Env): Promise<void> {
      const scheduledTime = new Date(controller.scheduledTime)
      if (!Number.isFinite(scheduledTime.getTime())) throw new Error('W08_GROUP_WORKSPACE_INVITATION_EXPIRY_TIME_INVALID')
      const expired = await getGroupWorkspaceInvitationStore(env).expire({
        now: scheduledTime.toISOString(),
        limit: 100,
      })
      if (!Number.isSafeInteger(expired) || expired < 0 || expired > 100) {
        throw new Error('W08_GROUP_WORKSPACE_INVITATION_EXPIRY_RESULT_INVALID')
      }
    },

    async fetch(request: Request, env: W08Env): Promise<Response> {
      const url = new URL(request.url)
      const representationResponse = await handleCreatorRepresentationRequest(request, () => getCreatorRepresentationStore(env))
      if (representationResponse) return representationResponse

      if (request.method === 'POST' && url.pathname === '/api/v1/group-workspaces') {
        try { return await handleGroupWorkspaceCreate(env, request, getGroupWorkspaceStore(env)) }
        catch { return errorResponse(503, 'WORKSPACE_SERVICE_UNAVAILABLE', 'Workspace service unavailable') }
      }
      if (request.method === 'POST' && url.pathname === '/api/v1/group-workspaces/invitations/accept') {
        try { return await handleGroupWorkspaceInvitationAccept(env, request, getGroupWorkspaceInvitationStore(env)) }
        catch { return errorResponse(503, 'INVITATION_SERVICE_UNAVAILABLE', 'Invitation service unavailable') }
      }
      const pathParts = url.pathname.split('/')
      const validPathId = (value: string | undefined) => !!value && /^[A-Za-z0-9_-]{1,128}$/.test(value)
      const groupMembersRead = pathParts.length === 6 && pathParts[1] === 'api' && pathParts[2] === 'v1' &&
        pathParts[3] === 'group-workspaces' && validPathId(pathParts[4]) && pathParts[5] === 'members'
      if (request.method === 'GET' && groupMembersRead) {
        try { return await handleGroupWorkspaceMembersList(env, request, pathParts[4]!, getGroupWorkspaceStore(env), authorize) }
        catch { return errorResponse(503, 'MEMBERSHIP_SERVICE_UNAVAILABLE', 'Group Workspace members are unavailable') }
      }
      const groupMemberRoleChange = pathParts.length === 8 && pathParts[1] === 'api' && pathParts[2] === 'v1' &&
        pathParts[3] === 'group-workspaces' && validPathId(pathParts[4]) && pathParts[5] === 'members' &&
        validPathId(pathParts[6]) && pathParts[7] === 'role'
      if (request.method === 'POST' && groupMemberRoleChange) {
        try { return await handleGroupWorkspaceMemberRoleChange(env, request, pathParts[4]!, pathParts[6]!, getGroupWorkspaceStore(env), authorize) }
        catch { return errorResponse(503, 'MEMBERSHIP_SERVICE_UNAVAILABLE', 'Group Workspace membership is unavailable') }
      }
      const groupMemberRemove = pathParts.length === 7 && pathParts[1] === 'api' && pathParts[2] === 'v1' &&
        pathParts[3] === 'group-workspaces' && validPathId(pathParts[4]) && pathParts[5] === 'members' &&
        validPathId(pathParts[6])
      if (request.method === 'DELETE' && groupMemberRemove) {
        try { return await handleGroupWorkspaceMemberRemove(env, request, pathParts[4]!, pathParts[6]!, getGroupWorkspaceStore(env), authorize) }
        catch { return errorResponse(503, 'MEMBERSHIP_SERVICE_UNAVAILABLE', 'Group Workspace membership is unavailable') }
      }
      const invitationCreate = pathParts.length === 6 && pathParts[1] === 'api' && pathParts[2] === 'v1' &&
        pathParts[3] === 'group-workspaces' && validPathId(pathParts[4]) && pathParts[5] === 'invitations'
      if (request.method === 'POST' && invitationCreate) {
        try { return await handleGroupWorkspaceInvitationCreate(env, request, pathParts[4]!, getGroupWorkspaceInvitationStore(env)) }
        catch { return errorResponse(503, 'INVITATION_SERVICE_UNAVAILABLE', 'Invitation service unavailable') }
      }
      const invitationRevoke = pathParts.length === 7 && pathParts[1] === 'api' && pathParts[2] === 'v1' &&
        pathParts[3] === 'group-workspaces' && validPathId(pathParts[4]) && pathParts[5] === 'invitations' && validPathId(pathParts[6])
      if (request.method === 'DELETE' && invitationRevoke) {
        try { return await handleGroupWorkspaceInvitationRevoke(env, request, pathParts[4]!, pathParts[6]!, getW08GroupWorkspaceInvitationStore(env)) }
        catch { return errorResponse(503, 'INVITATION_SERVICE_UNAVAILABLE', 'Invitation service unavailable') }
      }

      if (request.method === 'POST' && url.pathname === '/internal/authz/check-permission') {
        try {
          return await handlePermissionCheck(request, env)
        } catch {
          return Response.json(
            { decision: 'DENY', reasonCode: 'AUTHORIZATION_INPUT_UNAVAILABLE', policyVersion: 'casl-l0-l8-v1' },
            { status: 503, headers: { 'cache-control': 'no-store' } },
          )
        }
      }

      if (request.method === 'POST' && url.pathname === '/internal/authz/check-scheduled-publish') {
        try {
          return await handleScheduledPublishPermission(request, env)
        } catch {
          return Response.json(
            { decision: 'DENY', reasonCode: 'AUTHORIZATION_INPUT_UNAVAILABLE', policyVersion: 'casl-l0-l8-v1' },
            { status: 503, headers: { 'cache-control': 'no-store' } },
          )
        }
      }

      if (url.pathname === '/internal/creator/self' && request.method === 'GET') {
        try {
          return await handleActiveCreatorSelf(env, request, getCreatorStore(env))
        } catch {
          return errorResponse(503, 'CREATOR_SERVICE_UNAVAILABLE', 'Creator service unavailable')
        }
      }

      if (url.pathname === '/api/v1/creator-applications' && request.method === 'POST') {
        try {
          return await handleApplicationCreate(env, request, getCreatorStore(env))
        } catch {
          return errorResponse(503, 'CREATOR_SERVICE_UNAVAILABLE', 'Creator application service unavailable')
        }
      }

      if (url.pathname === '/api/v1/creator-applications/me' && request.method === 'GET') {
        try {
          return await handleApplicationRead(env, request, getCreatorStore(env))
        } catch {
          return errorResponse(503, 'CREATOR_SERVICE_UNAVAILABLE', 'Creator application service unavailable')
        }
      }

      if (url.pathname === '/api/v1/admin/creator-applications' && request.method === 'GET') {
        try {
          return await handleAdminApplicationList(env, request, getCreatorStore(env))
        } catch {
          return errorResponse(503, 'CREATOR_SERVICE_UNAVAILABLE', 'Creator application service unavailable')
        }
      }

      if (url.pathname === '/api/v1/admin/creator-applications/decision' && request.method === 'POST') {
        try {
          return await handleAdminApplicationDecision(env, request, getCreatorStore(env))
        } catch {
          return errorResponse(503, 'CREATOR_SERVICE_UNAVAILABLE', 'Creator application service unavailable')
        }
      }

      return errorResponse(404, 'NOT_FOUND', 'Creator endpoint not found')
    },
  }
}

export default createW08CreatorWorker()
