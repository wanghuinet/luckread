export type RegistrationRollbackCommand = {
  userId: string
  email: string
  username: string
}

export type RegistrationRollbackResult = {
  rolledBack: true
}

export type RegistrationIdentityConfirmationCommand = {
  userId: string
  email: string
}

export type RegistrationIdentity = {
  id: string
  email: string
  username: string | null
  accountState: string
  emailVerified: boolean
}

export type RegistrationIdentityConfirmation = {
  identityById: RegistrationIdentity | null
  identityByEmail: RegistrationIdentity | null
}

export type RegistrationRollbackErrorCode = 'INVALID_INPUT' | 'PRECONDITION_FAILED'

export class RegistrationRollbackStoreError extends Error {
  constructor(
    readonly code: RegistrationRollbackErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'RegistrationRollbackStoreError'
  }
}

export interface RegistrationRollbackStore {
  findIdentityByEmail(email: string): Promise<RegistrationIdentity | null>
  confirmIdentity(command: RegistrationIdentityConfirmationCommand): Promise<RegistrationIdentityConfirmation>
  rollback(command: RegistrationRollbackCommand): Promise<RegistrationRollbackResult>
}
