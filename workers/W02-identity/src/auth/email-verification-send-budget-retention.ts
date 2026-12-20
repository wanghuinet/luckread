import type { Pool } from 'pg'
import { pruneExpiredEmailVerificationSendBudgetsPostgres } from '../neon/email-verification-send-budget-postgres.js'

export type EmailVerificationSendBudgetRetentionLogger = {
  info(fields: Record<string, unknown>): void
  error(fields: Record<string, unknown>): void
}

const defaultLogger: EmailVerificationSendBudgetRetentionLogger = {
  info: (fields) => console.info(JSON.stringify(fields)),
  error: (fields) => console.error(JSON.stringify(fields)),
}

/**
 * Run the 30-day pseudonym-retention cleanup as an isolated scheduled task.
 * It deliberately swallows store failures after emitting a fixed, payload-free
 * event so unrelated W02 publication ticks still execute.
 */
export async function runEmailVerificationSendBudgetRetentionCleanup(
  pool: Pool,
  prune: (pool: Pool) => Promise<number> = pruneExpiredEmailVerificationSendBudgetsPostgres,
  logger: EmailVerificationSendBudgetRetentionLogger = defaultLogger,
): Promise<{ prunedCount: number; failed: boolean }> {
  try {
    const prunedCount = await prune(pool)
    if (prunedCount > 0) {
      logger.info({
        event: 'auth.email_verification.send_budget_retention_pruned',
        prunedCount,
      })
    }
    return { prunedCount, failed: false }
  } catch {
    logger.error({
      event: 'auth.email_verification.send_budget_retention_prune_failed',
      code: 'EMAIL_VERIFICATION_SEND_BUDGET_RETENTION_PRUNE_FAILED',
    })
    return { prunedCount: 0, failed: true }
  }
}
