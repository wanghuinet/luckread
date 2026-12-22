export type BetterAuthPostgresLifecycleAdapters = {
  afterUserCreated: (userId: string) => Promise<void>
  rollbackUserCreated: (input: { userId: string; email: string; username: string }) => Promise<void>
  afterEmailVerified?: (userId: string, now?: string) => Promise<unknown>
}

export async function runPostCommitUserCreateLifecycle(
  user: { id: string; email: string; username?: string | null },
  lifecycle: BetterAuthPostgresLifecycleAdapters,
): Promise<void> {
  try {
    await lifecycle.afterUserCreated(user.id)
  } catch (error) {
    // Better Auth's database after-hook runs after the core transaction commits.
    // A failed mandatory L1 role write therefore needs an explicit, guarded
    // compensation; otherwise the signup response fails with a persisted user.
    try {
      await lifecycle.rollbackUserCreated({
        userId: user.id,
        email: user.email,
        username: user.username ?? '',
      })
    } catch (rollbackError) {
      console.error(JSON.stringify({
        event: 'w02.better_auth.user_create_compensation_failed',
        errorType: rollbackError instanceof Error ? rollbackError.name : 'UNKNOWN',
      }))
    }
    throw error
  }
}
