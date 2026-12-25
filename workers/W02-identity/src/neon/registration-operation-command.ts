import { randomUUID } from 'node:crypto'

import {
  RegistrationOperationStoreError,
  type RegistrationReservation,
  type RegistrationReservationInput,
  createPostgresRegistrationOperationStore,
} from './registration-operation-postgres.js'

type RegistrationOperationStore = ReturnType<typeof createPostgresRegistrationOperationStore>

export type RegistrationOperationCommandResult =
  | { kind: 'COMPLETED'; status: 201; body: { userId: string; accountState: 'PENDING_VERIFICATION' } }
  | { kind: 'REPLAY'; status: number; body: Record<string, unknown> }
  | { kind: 'IN_PROGRESS' | 'KEY_CONFLICT' | 'EXPIRED' }

export type RegistrationOperationCommandInput = {
  reservation: Omit<RegistrationReservationInput, 'operationId'>
  store: RegistrationOperationStore
  prepareIdentity: (input: { existingIdentityId: string | null }) => Promise<{
    userId: string
    accountState: string
  }>
  /**
   * Must durably write the W02-owned ACCOUNT_REGISTRATION consent evidence.
   * It must be idempotent for (userId, policyVersion), and must reject a
   * policy version that is not currently approved for this registration.
   */
  commitConsent: (input: { userId: string; operationId: string; createdAt: string }) => Promise<void>
  evaluateRisk: () => Promise<import('../auth/registration-abuse-guard.js').RegistrationRiskDecision>
}

/**
 * Runs the W02 registration operation lifecycle around the existing Better
 * Auth identity materializer. The caller supplies the W02 consent writer;
 * registration is completed after the W02 identity and consent evidence are
 * durable. W01 content stores only the stable W02 author user ID; no profile
 * projection is part of the registration transaction.
 */
function logRegistrationOperationStage(stage: string, state: 'started' | 'completed'): void {
  console.info(JSON.stringify({ event: 'auth.registration.operation_stage', stage, state }))
}

export async function executeRegistrationOperation(
  input: RegistrationOperationCommandInput,
): Promise<RegistrationOperationCommandResult> {
  const operationId = randomUUID()
  let reservation: RegistrationReservation
  logRegistrationOperationStage('reserve', 'started')
  try {
    reservation = await input.store.reserve({
      ...input.reservation,
      operationId,
    })
    logRegistrationOperationStage('reserve', 'completed')
  } catch (error) {
    if (error instanceof RegistrationOperationStoreError) throw error
    throw new RegistrationOperationStoreError('UNAVAILABLE', 'registration operation unavailable')
  }

  if (reservation.kind === 'REPLAY') {
    return { kind: 'REPLAY', status: reservation.status, body: reservation.body }
  }
  if (reservation.kind !== 'ACQUIRED') return reservation

  let identityCreated = reservation.state === 'IDENTITY_CREATED'
  const renewLease = async () => {
    const renewed = await input.store.renewLease({
      operationId: reservation.operationId,
      generation: reservation.generation,
      leaseToken: reservation.leaseToken,
      leaseSeconds: 90,
    })
    if (!renewed) throw new RegistrationOperationStoreError('FENCED', 'registration lease was fenced')
  }
  try {
    // Persist both allow and reject/indeterminate decisions before any identity
    // side effect. The journal is fenced to this operation lease generation.
    try {
      logRegistrationOperationStage('risk_evaluation', 'started')
      const decision = await input.evaluateRisk()
      logRegistrationOperationStage('risk_evaluation', 'completed')
      await input.store.recordRiskDecision({
        operationId: reservation.operationId,
        generation: reservation.generation,
        leaseToken: reservation.leaseToken,
        ...decision,
      })
      if (decision.outcome !== 'ALLOW') {
        throw new RegistrationOperationStoreError('UNAVAILABLE', 'registration risk policy did not allow identity creation')
      }
    } catch (error) {
      const decision = error && typeof error === 'object'
        ? (error as { decision?: import('../auth/registration-abuse-guard.js').RegistrationRiskDecision }).decision
        : undefined
      if (decision) {
        await input.store.recordRiskDecision({
          operationId: reservation.operationId,
          generation: reservation.generation,
          leaseToken: reservation.leaseToken,
          ...decision,
        })
      }
      throw error
    }

    // Better Auth identity materialization can approach its transport timeout.
    // Extend the initial reservation before starting that external operation.
    await renewLease()
    logRegistrationOperationStage('identity_preparation', 'started')
    const identity = await input.prepareIdentity({
      existingIdentityId: reservation.identityId,
    })
    logRegistrationOperationStage('identity_preparation', 'completed')
    if (!identity.userId || identity.accountState !== 'PENDING_VERIFICATION') {
      throw new RegistrationOperationStoreError('UNAVAILABLE', 'registration identity is not pending verification')
    }
    // A recovered lease is permanently bound to the identity already recorded
    // by the previous owner. Never let an email/password recovery callback
    // substitute a different identity under the same idempotency operation.
    if (reservation.identityId && identity.userId !== reservation.identityId) {
      throw new RegistrationOperationStoreError('FENCED', 'registration recovery identity does not match the reserved identity')
    }

    identityCreated = true
    // Journal the immutable W02 subject before the separate consent transaction.
    // If consent persistence or its acknowledgement is lost, the next fenced
    // owner resumes against this exact identity instead of rediscovering it by email.
    await renewLease()
    await input.store.recordIdentityMaterialized({
      operationId: reservation.operationId,
      generation: reservation.generation,
      leaseToken: reservation.leaseToken,
      identityId: identity.userId,
    })

    await renewLease()
    logRegistrationOperationStage('consent_commit', 'started')
    await input.commitConsent({ userId: identity.userId, operationId: reservation.operationId, createdAt: reservation.createdAt })
    logRegistrationOperationStage('consent_commit', 'completed')
    const body = { userId: identity.userId, accountState: 'PENDING_VERIFICATION' as const }
    await renewLease()
    logRegistrationOperationStage('operation_complete', 'started')
    await input.store.complete({
      operationId: reservation.operationId,
      generation: reservation.generation,
      leaseToken: reservation.leaseToken,
      responseStatus: 201,
      responseBody: body,
    })
    logRegistrationOperationStage('operation_complete', 'completed')
    return { kind: 'COMPLETED', status: 201, body }
  } catch (error) {
    // A materialized identity must remain recoverable. Marking it FAILED would
    // allow a retry to treat a committed identity as an unmaterialized attempt.
    if (!identityCreated) {
      try {
        await input.store.fail({
          operationId: reservation.operationId,
          generation: reservation.generation,
          leaseToken: reservation.leaseToken,
          failureCode: error instanceof RegistrationOperationStoreError ? error.code : 'IDENTITY_PREPARATION_FAILED',
        })
      } catch {
        // The lease may have expired; the next owner performs fenced recovery.
      }
    }
    throw error
  }
}
