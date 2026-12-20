import { describe, expect, it, vi } from 'vitest'
import { runEmailVerificationSendBudgetRetentionCleanup } from './email-verification-send-budget-retention.js'
import { runScheduledPublicationTicks } from './scheduled-publication.js'

describe('W02 verification-email budget retention cleanup', () => {
  it('reports the number of expired pseudonyms removed without exposing row data', async () => {
    const logger = { info: vi.fn(), error: vi.fn() }
    const prune = vi.fn(async () => 7)
    const result = await runEmailVerificationSendBudgetRetentionCleanup(
      {} as never,
      prune as never,
      logger,
    )
    expect(result).toEqual({ prunedCount: 7, failed: false })
    expect(prune).toHaveBeenCalledOnce()
    expect(logger.info).toHaveBeenCalledWith({
      event: 'auth.email_verification.send_budget_retention_pruned',
      prunedCount: 7,
    })
    expect(logger.error).not.toHaveBeenCalled()
  })

  it('does not emit a success event when there is nothing to prune', async () => {
    const logger = { info: vi.fn(), error: vi.fn() }
    await expect(runEmailVerificationSendBudgetRetentionCleanup(
      {} as never,
      async () => 0,
      logger,
    )).resolves.toEqual({ prunedCount: 0, failed: false })
    expect(logger.info).not.toHaveBeenCalled()
    expect(logger.error).not.toHaveBeenCalled()
  })

  it('contains cleanup failures and still allows unrelated publication tasks to run', async () => {
    const logger = { info: vi.fn(), error: vi.fn() }
    const publication = vi.fn(async () => ({ selected: 1, published: 1, failed: 0 }))
    const secretFailure = new Error('sensitive database connection detail')
    const result = await runEmailVerificationSendBudgetRetentionCleanup(
      {} as never,
      async () => { throw secretFailure },
      logger,
    )

    await expect(runScheduledPublicationTicks([
      { name: 'account-state', publish: publication },
    ])).resolves.toBeUndefined()

    expect(result).toEqual({ prunedCount: 0, failed: true })
    expect(logger.error).toHaveBeenCalledWith({
      event: 'auth.email_verification.send_budget_retention_prune_failed',
      code: 'EMAIL_VERIFICATION_SEND_BUDGET_RETENTION_PRUNE_FAILED',
    })
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain('sensitive database connection detail')
    expect(publication).toHaveBeenCalledOnce()
  })
})
