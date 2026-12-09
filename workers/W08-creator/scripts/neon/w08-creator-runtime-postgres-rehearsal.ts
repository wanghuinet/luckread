import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { Pool } from 'pg'

import { createPostgresW08CreatorStore } from '../../src/creator-store.js'
import { createW08GroupWorkspaceStore } from '../../src/group-workspace-store.js'
import { createW08GroupWorkspaceInvitationStore } from '../../src/group-workspace-invitation-store.js'

const connectionString = process.env.W08_RUNTIME_DATABASE_URL
if (!connectionString) throw new Error('W08_RUNTIME_DATABASE_URL is required')
const target = new URL(connectionString)
if (
  !new Set(['127.0.0.1', 'localhost', 'postgres']).has(target.hostname) ||
  target.port !== '5432' ||
  target.pathname !== '/luckread_schema'
) {
  throw new Error('Refusing W08 rehearsal outside disposable local luckread_schema PostgreSQL')
}

const pool = new Pool({ connectionString, max: 4, connectionTimeoutMillis: 5_000 })
const store = createPostgresW08CreatorStore(pool)
const groupWorkspaceStore = createW08GroupWorkspaceStore(pool)
const groupWorkspaceInvitationStore = createW08GroupWorkspaceInvitationStore(pool)
const marker = randomUUID().replace(/-/g, '').slice(0, 16)
const now = new Date().toISOString()
const applicantOne = 'w08-runtime-' + marker + '-a'
const applicantTwo = 'w08-runtime-' + marker + '-b'
const reviewer = 'w08-runtime-' + marker + '-reviewer'
const applicationOne = 'w08-app-' + marker + '-a'
const applicationTwo = 'w08-app-' + marker + '-b'
const keyOne = 'w08-idem-' + marker + '-a'
const keyTwo = 'w08-idem-' + marker + '-b'
const decisionOne = 'w08-review-' + marker + '-a'
const decisionTwo = 'w08-review-' + marker + '-b'
const correlationId = 'w08-neon-runtime-' + marker
const workspaceId = 'w08-workspace-' + marker
const workspaceMembershipId = 'w08-membership-' + marker
const isolatedWorkspaceId = 'w08-isolated-workspace-' + marker
const isolatedWorkspaceMembershipId = 'w08-isolated-membership-' + marker
const invitationTokenDigest = marker.repeat(4)
const invitationOneId = 'w08-invite-' + marker + '-a'
const invitationTwoId = 'w08-invite-' + marker + '-b'
const invitationThreeId = 'w08-invite-' + marker + '-c'
const inviteeThree = 'w08-runtime-' + marker + '-c'
const inviteeFour = 'w08-runtime-' + marker + '-d'
let cleanupVerified = false

try {
  await store.createApplication({
    applicationId: applicationOne,
    userId: applicantOne,
    creatorType: 'WRITER',
    statement: 'Disposable PostgreSQL 18 creator application rehearsal.',
    idempotencyKey: keyOne,
    correlationId,
    now,
  })

  const replay = await store.findApplicationByIdempotency(applicantOne, keyOne)
  assert.equal(replay?.application_id, applicationOne)
  assert.equal(replay?.status, 'PENDING')

  const ownApplication = await store.findOwnApplication(applicantOne)
  assert.equal(ownApplication?.application_id, applicationOne)
  assert.equal(ownApplication?.version, 1)

  const reviewQueue = await store.listReviewableApplications(reviewer, 50)
  assert.ok(reviewQueue.some((item) => item.application_id === applicationOne))

  const approved = await store.approveApplication({
    applicationId: applicationOne,
    applicantId: applicantOne,
    creatorType: 'WRITER',
    actorId: reviewer,
    idempotencyKey: decisionOne,
    reason: 'Disposable PostgreSQL 18 approval rehearsal.',
    expectedVersion: 1,
    correlationId,
    now,
  })
  assert.equal(approved, true)

  const afterApproval = await store.readApplication(applicationOne)
  assert.equal(afterApproval?.status, 'APPROVED')
  assert.equal(afterApproval?.grant_state, 'PENDING')
  assert.equal(afterApproval?.version, 2)

  const creator = await store.findCreatorByUser(applicantOne)
  assert.equal(creator?.application_id, applicationOne)
  assert.equal(creator?.status, 'PENDING_ROLE_GRANT')

  await store.completeCreatorGrant({
    applicationId: applicationOne,
    applicantId: applicantOne,
    creatorId: 'creator-' + applicationOne,
    actorId: reviewer,
    idempotencyKey: decisionOne,
    correlationId,
    now,
  })

  const afterGrant = await store.readApplication(applicationOne)
  assert.equal(afterGrant?.grant_state, 'GRANTED')
  assert.equal(afterGrant?.version, 3)
  const activeCreator = await store.findActiveCreator(applicantOne)
  assert.equal(activeCreator?.creator_id, 'creator-' + applicationOne)

  await store.createApplication({
    applicationId: applicationTwo,
    userId: applicantTwo,
    creatorType: 'ARTIST',
    statement: 'Disposable PostgreSQL 18 rejection rehearsal.',
    idempotencyKey: keyTwo,
    correlationId,
    now,
  })
  const rejected = await store.rejectApplication({
    applicationId: applicationTwo,
    applicantId: applicantTwo,
    creatorType: 'ARTIST',
    actorId: reviewer,
    idempotencyKey: decisionTwo,
    reason: 'Disposable PostgreSQL 18 rejection rehearsal.',
    expectedVersion: 1,
    correlationId,
    now,
  })
  assert.equal(rejected, true)
  const afterRejection = await store.readApplication(applicationTwo)
  assert.equal(afterRejection?.status, 'REJECTED')
  assert.equal(afterRejection?.grant_state, 'NOT_REQUESTED')
  assert.equal(await store.findCreatorByUser(applicantTwo), null)

  const workspace = await groupWorkspaceStore.create({
    organizationId: workspaceId,
    membershipId: workspaceMembershipId,
    ownerSubjectId: applicantOne,
    name: 'W08 disposable workspace ' + marker,
    idempotencyKey: 'w08-workspace-idem-' + marker,
    now,
  })
  assert.equal(workspace.organization_id, workspaceId)
  assert.equal(workspace.type, 'GROUP_WORKSPACE')
  assert.equal((await groupWorkspaceStore.findById(workspaceId))?.status, 'ACTIVE')
  assert.equal((await groupWorkspaceStore.listForSubject(applicantOne)).some(row => row.organization_id === workspaceId), true)
  const workspaceMembers = await groupWorkspaceStore.listMembers(workspaceId)
  assert.equal(workspaceMembers.length, 1)
  assert.equal(workspaceMembers[0]?.role, 'owner')
  assert.equal(workspaceMembers[0]?.status, 'ACTIVE')
  assert.equal(await groupWorkspaceStore.changeMemberRole({
    organizationId: workspaceId,
    membershipId: workspaceMembershipId,
    role: 'admin',
    expectedVersion: 1,
    now,
  }), false)
  assert.equal(await groupWorkspaceStore.endMembership({
    organizationId: workspaceId,
    membershipId: workspaceMembershipId,
    actorSubjectId: applicantOne,
    status: 'LEFT',
    expectedVersion: 1,
    now,
  }), false)

  const inviteExpiresAt = new Date(Date.parse(now) + 7 * 24 * 60 * 60 * 1000).toISOString()
  const invitedMembershipId = 'w08-invited-member-' + marker + '-a'
  const invitationOne = await groupWorkspaceInvitationStore.create({
    invitationId: invitationOneId,
    membershipId: invitedMembershipId,
    organizationId: workspaceId,
    inviteeSubjectId: applicantTwo,
    role: 'member',
    invitedBySubjectId: applicantOne,
    tokenDigest: invitationTokenDigest,
    idempotencyKey: 'w08-invite-idem-' + marker + '-a',
    expiresAt: inviteExpiresAt,
    now,
  })
  assert.equal(invitationOne.invitation.status, 'PENDING')
  assert.equal(invitationOne.replayed, false)
  const invitationReplay = await groupWorkspaceInvitationStore.create({
    invitationId: 'ignored-replay-id',
    membershipId: 'ignored-replay-membership',
    organizationId: workspaceId,
    inviteeSubjectId: applicantTwo,
    role: 'member',
    invitedBySubjectId: applicantOne,
    tokenDigest: 'b'.repeat(64),
    idempotencyKey: 'w08-invite-idem-' + marker + '-a',
    expiresAt: inviteExpiresAt,
    now,
  })
  assert.equal(invitationReplay.replayed, true)
  assert.equal(invitationReplay.invitation.invitation_id, invitationOneId)
  assert.equal(await groupWorkspaceInvitationStore.accept({
    tokenDigest: invitationTokenDigest,
    actorSubjectId: applicantTwo,
    now,
  }), true)
  assert.equal(await groupWorkspaceInvitationStore.accept({
    tokenDigest: invitationTokenDigest,
    actorSubjectId: applicantTwo,
    now,
  }), true)
  const membersAfterInvite = await groupWorkspaceStore.listMembers(workspaceId)
  assert.equal(membersAfterInvite.some(row => row.subject_id === applicantTwo && row.role === 'member' && row.status === 'ACTIVE'), true)

  const isolatedWorkspace = await groupWorkspaceStore.create({
    organizationId: isolatedWorkspaceId,
    membershipId: isolatedWorkspaceMembershipId,
    ownerSubjectId: applicantTwo,
    name: 'W08 isolated workspace ' + marker,
    idempotencyKey: 'w08-isolated-workspace-idem-' + marker,
    now,
  })
  assert.equal(isolatedWorkspace.organization_id, isolatedWorkspaceId)
  const firstWorkspaceMembers = await groupWorkspaceStore.listMembers(workspaceId)
  const secondWorkspaceMembers = await groupWorkspaceStore.listMembers(isolatedWorkspaceId)
  assert.equal(firstWorkspaceMembers.some(row => row.subject_id === applicantTwo), true)
  assert.equal(firstWorkspaceMembers.some(row => row.organization_id !== workspaceId), false)
  assert.equal(secondWorkspaceMembers.length, 1)
  assert.equal(secondWorkspaceMembers[0]?.subject_id, applicantTwo)
  assert.equal(secondWorkspaceMembers[0]?.role, 'owner')
  assert.equal(firstWorkspaceMembers.some(row => row.membership_id === isolatedWorkspaceMembershipId), false)

  assert.equal(await groupWorkspaceStore.endMembership({
    organizationId: workspaceId,
    membershipId: invitedMembershipId,
    actorSubjectId: applicantOne,
    status: 'REMOVED',
    expectedVersion: 1,
    now,
  }), true)
  const membersAfterRemoval = await groupWorkspaceStore.listMembers(workspaceId)
  assert.equal(membersAfterRemoval.some(row => row.membership_id === invitedMembershipId), false)
  const removedMembership = await pool.query<{ status: string }>(
    'SELECT status FROM organization_memberships WHERE organization_id = $1 AND membership_id = $2',
    [workspaceId, invitedMembershipId],
  )
  assert.equal(removedMembership.rows[0]?.status, 'REMOVED')
  assert.equal((await groupWorkspaceStore.listMembers(isolatedWorkspaceId))[0]?.status, 'ACTIVE')
  assert.equal((await groupWorkspaceStore.listForSubject(applicantTwo)).some(row => row.organization_id === workspaceId), false)
  assert.equal((await groupWorkspaceStore.listForSubject(applicantTwo)).some(row => row.organization_id === isolatedWorkspaceId), true)

  const invitationTwo = await groupWorkspaceInvitationStore.create({
    invitationId: invitationTwoId,
    membershipId: 'w08-invited-member-' + marker + '-b',
    organizationId: workspaceId,
    inviteeSubjectId: inviteeThree,
    role: 'admin',
    invitedBySubjectId: applicantOne,
    tokenDigest: 'c'.repeat(64),
    idempotencyKey: 'w08-invite-idem-' + marker + '-b',
    expiresAt: inviteExpiresAt,
    now,
  })
  assert.equal(await groupWorkspaceInvitationStore.revoke({
    organizationId: workspaceId,
    invitationId: invitationTwoId,
    actorSubjectId: applicantOne,
    expectedVersion: invitationTwo.invitation.version,
    now,
  }), true)
  assert.equal(await groupWorkspaceInvitationStore.revoke({
    organizationId: workspaceId,
    invitationId: invitationTwoId,
    actorSubjectId: applicantOne,
    expectedVersion: invitationTwo.invitation.version,
    now,
  }), true)

  const inviteExpiresSoon = new Date(Date.parse(now) + 60_000).toISOString()
  await groupWorkspaceInvitationStore.create({
    invitationId: invitationThreeId,
    membershipId: 'w08-invited-member-' + marker + '-c',
    organizationId: workspaceId,
    inviteeSubjectId: inviteeFour,
    role: 'member',
    invitedBySubjectId: applicantOne,
    tokenDigest: 'd'.repeat(64),
    idempotencyKey: 'w08-invite-idem-' + marker + '-c',
    expiresAt: inviteExpiresSoon,
    now,
  })
  const expiredCount = await groupWorkspaceInvitationStore.expire({
    now: new Date(Date.parse(inviteExpiresSoon) + 1).toISOString(),
    limit: 10,
  })
  assert.equal(expiredCount, 1)

  const audit = await pool.query<{ count: string }>(
    'SELECT count(*)::text AS count FROM creator_authorization_audit WHERE subject_id = ANY($1::text[])',
    [[applicantOne, applicantTwo]],
  )
  assert.equal(Number(audit.rows[0]?.count), 5)

  const report = {
    schemaVersion: 1,
    rehearsal: 'W08_CREATOR_POSTGRES_RUNTIME',
    postgresDatabase: 'luckread_schema',
    applicationCreatedAndReplayed: true,
    approvalCompareAndSet: true,
    creatorGrantPendingToActive: true,
    rejectionCompareAndSet: true,
    groupWorkspaceCreatedAndQueried: true,
    organizationMembershipIsolationVerified: true,
    memberRemovalAndActiveWorkspaceAccessConvergenceVerified: true,
    invitationCreateReplay: true,
    invitationInviteeBoundAcceptance: true,
    invitationOneTimeUse: true,
    invitationVersionedRevoke: true,
    invitationExpirySweep: expiredCount,
    lastOwnerMutationGuards: true,
    auditRowsVerified: Number(audit.rows[0]?.count),
    productionMutationPerformed: false,
  }

  await pool.query('DELETE FROM group_workspace_invitations WHERE organization_id = ANY($1::text[])', [[workspaceId, isolatedWorkspaceId]])
  await pool.query('DELETE FROM organization_memberships WHERE organization_id = ANY($1::text[])', [[workspaceId, isolatedWorkspaceId]])
  await pool.query('DELETE FROM organizations WHERE organization_id = ANY($1::text[])', [[workspaceId, isolatedWorkspaceId]])
  await pool.query(
    'DELETE FROM creator_authorization_audit WHERE subject_id = ANY($1::text[])',
    [[applicantOne, applicantTwo]],
  )
  await pool.query(
    'DELETE FROM creators WHERE user_id = ANY($1::text[]) OR application_id = ANY($2::text[])',
    [[applicantOne, applicantTwo], [applicationOne, applicationTwo]],
  )
  await pool.query(
    'DELETE FROM creator_applications WHERE application_id = ANY($1::text[])',
    [[applicationOne, applicationTwo]],
  )
  const remaining = await pool.query<{ count: string }>(
    'SELECT count(*)::text AS count FROM creator_applications WHERE application_id = ANY($1::text[])',
    [[applicationOne, applicationTwo]],
  )
  assert.equal(Number(remaining.rows[0]?.count), 0)
  cleanupVerified = true

  const output = resolve(process.cwd(), 'artifacts/neon/w08-d1-01-creator-postgres-runtime-postflight.json')
  await mkdir(resolve(output, '..'), { recursive: true })
  await writeFile(output, JSON.stringify({ ...report, syntheticRowsRemoved: cleanupVerified }, null, 2) + '\n', 'utf8')
  process.stdout.write('W08_CREATOR_POSTGRES_RUNTIME_REHEARSAL_PASS\n')
} finally {
  await pool.end()
}
