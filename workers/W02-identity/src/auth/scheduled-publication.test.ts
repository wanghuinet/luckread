import { describe, expect, it, vi } from 'vitest'
import { runScheduledPublicationTicks } from './scheduled-publication'

describe('W02 scheduled publication isolation', () => {
  it('attempts MFA audit publication even when account-state publication rejects', async () => {
    const accountStatePublish = vi.fn().mockRejectedValue(new Error('sensitive upstream error'))
    const mfaAuditPublish = vi.fn().mockResolvedValue({ selected: 1, published: 1, failed: 0 })
    const logFailure = vi.fn()
    const logMfaAuditSummary = vi.fn()

    await expect(runScheduledPublicationTicks([
      { name: 'account-state', publish: accountStatePublish },
      { name: 'mfa-audit', publish: mfaAuditPublish },
    ], logFailure, logMfaAuditSummary)).resolves.toBeUndefined()

    expect(accountStatePublish).toHaveBeenCalledTimes(1)
    expect(mfaAuditPublish).toHaveBeenCalledTimes(1)
    expect(logFailure).toHaveBeenCalledTimes(1)
    expect(logFailure).toHaveBeenCalledWith('account-state', expect.any(Error))
    expect(logFailure).not.toHaveBeenCalledWith('mfa-audit', expect.anything())
    expect(logMfaAuditSummary).toHaveBeenCalledTimes(1)
    expect(logMfaAuditSummary).toHaveBeenCalledWith({ selected: 1, published: 1, failed: 0 })
  })

  it('contains an MFA publisher rejection without throwing from the cron handler', async () => {
    const accountStatePublish = vi.fn().mockResolvedValue({ selected: 0, published: 0, failed: 0 })
    const mfaAuditPublish = vi.fn().mockRejectedValue(new Error('sensitive queue failure'))
    const logFailure = vi.fn()
    const logMfaAuditSummary = vi.fn()

    await expect(runScheduledPublicationTicks([
      { name: 'account-state', publish: accountStatePublish },
      { name: 'mfa-audit', publish: mfaAuditPublish },
    ], logFailure, logMfaAuditSummary)).resolves.toBeUndefined()

    expect(accountStatePublish).toHaveBeenCalledTimes(1)
    expect(mfaAuditPublish).toHaveBeenCalledTimes(1)
    expect(logFailure).toHaveBeenCalledTimes(1)
    expect(logFailure).toHaveBeenCalledWith('mfa-audit', expect.any(Error))
    expect(logMfaAuditSummary).not.toHaveBeenCalled()
  })

  it('surfaces receipt retries and unresolved operation outcomes in the MFA summary', async () => {
    const logMfaAuditSummary = vi.fn()
    const summary = {
      selected: 0,
      published: 0,
      failed: 0,
      receiptSelected: 1,
      receiptEmitted: 0,
      receiptFailed: 0,
      receiptUnknown: 1,
    }

    await runScheduledPublicationTicks([
      { name: 'mfa-audit', publish: async () => summary },
    ], vi.fn(), logMfaAuditSummary)

    expect(logMfaAuditSummary).toHaveBeenCalledTimes(1)
    expect(logMfaAuditSummary).toHaveBeenCalledWith(summary)
  })

  it('logs session-audit publication counts without payload or identity details', async () => {
    const logSessionAuditSummary = vi.fn()
    const summary = { selected: 2, published: 1, failed: 1 }

    await runScheduledPublicationTicks([
      { name: 'session-audit', publish: async () => summary },
    ], vi.fn(), vi.fn(), logSessionAuditSummary)

    expect(logSessionAuditSummary).toHaveBeenCalledTimes(1)
    expect(logSessionAuditSummary).toHaveBeenCalledWith(summary)
  })

  it('logs a failed session-audit task using only its fixed task name', async () => {
    const logFailure = vi.fn()
    const logSessionAuditSummary = vi.fn()

    await runScheduledPublicationTicks([
      { name: 'session-audit', publish: async () => { throw new Error('sensitive queue failure') } },
    ], logFailure, vi.fn(), logSessionAuditSummary)

    expect(logFailure).toHaveBeenCalledOnce()
    expect(logFailure).toHaveBeenCalledWith('session-audit', expect.any(Error))
    expect(logSessionAuditSummary).not.toHaveBeenCalled()
  })

  it('logs safe failure classes for rejected scheduled database tasks without exposing raw details', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const failure = Object.assign(
      new Error('postgres://private-user:secret@private-host/database failed'),
      { code: 'ECONNRESET' },
    )

    try {
      await runScheduledPublicationTicks([
        { name: 'mfa-audit', publish: async () => { throw failure } },
      ])
      expect(log).toHaveBeenCalledOnce()
      expect(log.mock.calls[0]?.[0]).toBe('W02 scheduled publication task failed')
      const record = log.mock.calls[0]?.[1] as Record<string, unknown>
      expect(record).toMatchObject({
        task: 'mfa-audit',
        errorType: 'Error',
        failureClass: 'CONNECTION_RESET',
        errorCode: 'ECONNRESET',
      })
      expect(JSON.stringify(record)).not.toContain('private-host')
      expect(JSON.stringify(record)).not.toContain('secret')
    } finally {
      log.mockRestore()
    }
  })

  it('classifies allowlisted PostgreSQL transport errors through fixed publisher wrappers', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const wrapped = new Error('AUTH007_POSTGRES_PUBLICATION_STAGE_FAILED', {
      cause: Object.assign(new Error('connection terminated unexpectedly with private details'), {
        code: '08006',
      }),
    })

    try {
      await runScheduledPublicationTicks([
        { name: 'mfa-audit', publish: async () => { throw wrapped } },
      ])
      const record = log.mock.calls[0]?.[1] as Record<string, unknown>
      expect(record).toMatchObject({
        task: 'mfa-audit',
        errorType: 'Error',
        failureClass: 'CONNECTION_TERMINATED_UNEXPECTEDLY',
        errorCode: '08006',
      })
      expect(JSON.stringify(record)).not.toContain('private details')
    } finally {
      log.mockRestore()
    }
  })

  it('does not emit an empty MFA summary or accept untrusted count shapes', async () => {
    const logMfaAuditSummary = vi.fn()
    await runScheduledPublicationTicks([
      { name: 'mfa-audit', publish: async () => ({ selected: 0, published: 0, failed: 0 }) },
    ], vi.fn(), logMfaAuditSummary)
    await runScheduledPublicationTicks([
      { name: 'mfa-audit', publish: async () => ({ selected: '8', published: 8, failed: 0 }) },
    ], vi.fn(), logMfaAuditSummary)
    expect(logMfaAuditSummary).not.toHaveBeenCalled()
  })
})
