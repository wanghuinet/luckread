import { describe, expect, it, vi } from 'vitest'

import {
  runPostCommitUserCreateLifecycle,
  type BetterAuthPostgresLifecycleAdapters,
} from './post-commit-user-create-lifecycle.js'

const user = { id: 'new-user-123', email: 'person@example.test', username: 'person123' }

function lifecycle(overrides: Partial<BetterAuthPostgresLifecycleAdapters> = {}): BetterAuthPostgresLifecycleAdapters {
  return {
    afterUserCreated: vi.fn(async () => undefined),
    rollbackUserCreated: vi.fn(async () => undefined),
    afterEmailVerified: async () => undefined,
    ...overrides,
  }
}

describe('Better Auth post-commit user lifecycle compensation', () => {
  it('does not compensate when base-role materialization succeeds', async () => {
    const adapters = lifecycle()

    await runPostCommitUserCreateLifecycle(user, adapters)

    expect(adapters.afterUserCreated).toHaveBeenCalledTimes(1)
    expect(adapters.afterUserCreated).toHaveBeenCalledWith(user.id)
    expect(adapters.rollbackUserCreated).not.toHaveBeenCalled()
  })

  it('compensates the exact newly-created pending identity when base-role materialization fails', async () => {
    const failure = new Error('base role store unavailable')
    const adapters = lifecycle({
      afterUserCreated: vi.fn(async () => { throw failure }),
    })

    await expect(runPostCommitUserCreateLifecycle(user, adapters)).rejects.toBe(failure)
    expect(adapters.rollbackUserCreated).toHaveBeenCalledTimes(1)
    expect(adapters.rollbackUserCreated).toHaveBeenCalledWith({
      userId: user.id,
      email: user.email,
      username: user.username,
    })
  })

  it('preserves the original role failure when guarded compensation also fails', async () => {
    const failure = new Error('base role store unavailable')
    const rollbackFailure = new Error('rollback store unavailable')
    const adapters = lifecycle({
      afterUserCreated: vi.fn(async () => { throw failure }),
      rollbackUserCreated: vi.fn(async () => { throw rollbackFailure }),
    })
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    try {
      await expect(runPostCommitUserCreateLifecycle(user, adapters)).rejects.toBe(failure)
      expect(log).toHaveBeenCalledWith(expect.stringContaining('user_create_compensation_failed'))
    } finally {
      log.mockRestore()
    }
  })
})
