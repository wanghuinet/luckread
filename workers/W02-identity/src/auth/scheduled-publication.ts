import { classifyW02Failure } from './postgres-failure-diagnostic.js'

export type ScheduledPublicationName = 'account-state' | 'mfa-audit' | 'session-audit'

export type ScheduledPublicationTask = {
  name: ScheduledPublicationName
  publish: () => Promise<unknown>
}

export type MfaPublicationSummary = {
  selected: number
  published: number
  failed: number
  receiptSelected?: number
  receiptEmitted?: number
  receiptFailed?: number
  receiptUnknown?: number
}

export type SessionPublicationSummary = {
  selected: number
  published: number
  failed: number
}

function isSessionPublicationSummary(value: unknown): value is SessionPublicationSummary {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const summary = value as Record<string, unknown>
  return ['selected', 'published', 'failed'].every((key) =>
    Number.isSafeInteger(summary[key]) && Number(summary[key]) >= 0,
  )
}

function isMfaPublicationSummary(value: unknown): value is MfaPublicationSummary {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const summary = value as Record<string, unknown>
  const required = ['selected', 'published', 'failed']
  const optional = ['receiptSelected', 'receiptEmitted', 'receiptFailed', 'receiptUnknown']
  return required.every((key) =>
    Number.isSafeInteger(summary[key]) && Number(summary[key]) >= 0,
  ) && optional.every((key) =>
    summary[key] === undefined || (Number.isSafeInteger(summary[key]) && Number(summary[key]) >= 0),
  )
}

/**
 * Run existing W02 journal publishers independently.
 *
 * A failure reading or draining the account-state journal must not prevent
 * the MFA audit outbox from being attempted during the same cron tick.
 * Log a fixed task label plus a sanitized failure class; never log queue payloads or raw thrown values.
 */
export async function runScheduledPublicationTicks(
  tasks: readonly ScheduledPublicationTask[],
  logFailure: (name: ScheduledPublicationName, failure: unknown) => void = (name, failure) => {
    // Preserve the established marker consumed by W02 tail/telemetry probes.
    console.error('W02 scheduled publication task failed', {
      task: name,
      ...classifyW02Failure(failure),
    })
  },
  logMfaAuditSummary: (summary: MfaPublicationSummary) => void = (summary) => {
    console.info('W02 scheduled publication result', { task: 'mfa-audit', ...summary })
  },
  logSessionAuditSummary: (summary: SessionPublicationSummary) => void = (summary) => {
    console.info('W02 scheduled publication result', { task: 'session-audit', ...summary })
  },
): Promise<void> {
  const outcomes = await Promise.allSettled(tasks.map((task) => task.publish()))
  outcomes.forEach((outcome, index) => {
    const task = tasks[index]!
    if (outcome.status === 'rejected') {
      logFailure(task.name, outcome.reason)
      return
    }
    if (task.name === 'mfa-audit' && isMfaPublicationSummary(outcome.value)) {
      const summary = outcome.value
      if (
        summary.selected > 0 ||
        summary.failed > 0 ||
        (summary.receiptSelected ?? 0) > 0 ||
        (summary.receiptFailed ?? 0) > 0 ||
        (summary.receiptUnknown ?? 0) > 0
      ) logMfaAuditSummary(summary)
    }
    if (task.name === 'session-audit' && isSessionPublicationSummary(outcome.value)) {
      const summary = outcome.value
      if (summary.selected > 0 || summary.failed > 0) logSessionAuditSummary(summary)
    }
  })
}
