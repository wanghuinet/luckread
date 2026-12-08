export interface PaidGroupSeatExpiryWorkflowEnv {
  readonly W07_COMMERCE: Fetcher
  readonly PAID_GROUP_SEAT_EXPIRY_ENABLED?: string
}

export type PaidGroupSeatExpirySchedule = Readonly<{
  cron: string
  scheduledTime: number
}>

export type PaidGroupSeatExpiryResult = Readonly<{
  status: 'COMPLETED'
  poolsExpired: number
  seatsRevoked: number
  grantsExpired: number
}>

export type PaidGroupSeatExpiryStepRunner = (
  name: string,
  options: Readonly<{
    retries: Readonly<{
      limit: number
      delay: '5 seconds'
      backoff: 'exponential'
    }>
  }>,
  callback: () => Promise<Readonly<{
    poolsExpired: number
    seatsRevoked: number
    grantsExpired: number
  }>>,
) => Promise<Readonly<{
  poolsExpired: number
  seatsRevoked: number
  grantsExpired: number
}>>

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function parseExpiryCounts(value: unknown): Readonly<{
  poolsExpired: number
  seatsRevoked: number
  grantsExpired: number
}> {
  if (!isRecord(value) ||
      !Number.isSafeInteger(value.poolsExpired) || Number(value.poolsExpired) < 0 ||
      !Number.isSafeInteger(value.seatsRevoked) || Number(value.seatsRevoked) < 0 ||
      !Number.isSafeInteger(value.grantsExpired) || Number(value.grantsExpired) < 0) {
    throw new Error('W07_GROUP_SEAT_EXPIRY_RESPONSE_INVALID')
  }
  return {
    poolsExpired: Number(value.poolsExpired),
    seatsRevoked: Number(value.seatsRevoked),
    grantsExpired: Number(value.grantsExpired),
  }
}

/** W10 owns only durable scheduling and bounded retries; W07 owns all seat and grant writes. */
export async function runPaidGroupSeatExpiryWorkflow(
  env: PaidGroupSeatExpiryWorkflowEnv,
  schedule: PaidGroupSeatExpirySchedule | undefined,
  runStep: PaidGroupSeatExpiryStepRunner,
): Promise<PaidGroupSeatExpiryResult | Readonly<{ status: 'DISABLED' }>> {
  if (env.PAID_GROUP_SEAT_EXPIRY_ENABLED !== 'true') return { status: 'DISABLED' }

  if (!schedule ||
      !Number.isSafeInteger(schedule.scheduledTime) ||
      schedule.scheduledTime < 0 ||
      typeof schedule.cron !== 'string' ||
      schedule.cron.length === 0 ||
      schedule.cron.length > 128) {
    throw new Error('W10_GROUP_SEAT_EXPIRY_SCHEDULE_REQUIRED')
  }

  const correlationId = 'paid-group-seat-expiry-workflow-' + String(schedule.scheduledTime)
  const counts = await runStep(
    'invoke-w07-paid-group-seat-expiry',
    { retries: { limit: 3, delay: '5 seconds', backoff: 'exponential' } },
    async () => {
      const response = await env.W07_COMMERCE.fetch(
        new Request('https://luckread-w07.internal/internal/group-seat-pools/w10/expire-due', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'X-LuckRead-Caller': 'W10',
            'X-LuckRead-Transport-Version': '1.0',
            'X-LuckRead-Correlation-Id': correlationId,
          },
          body: '{}',
        }),
      )
      if (!response.ok) throw new Error('W07_GROUP_SEAT_EXPIRY_TRANSPORT_HTTP_' + String(response.status))

      let envelope: unknown
      try {
        envelope = await response.json()
      } catch {
        throw new Error('W07_GROUP_SEAT_EXPIRY_RESPONSE_INVALID')
      }
      if (!isRecord(envelope) || !Object.hasOwn(envelope, 'data')) {
        throw new Error('W07_GROUP_SEAT_EXPIRY_RESPONSE_INVALID')
      }
      return parseExpiryCounts(envelope.data)
    },
  )
  return { status: 'COMPLETED', ...parseExpiryCounts(counts) }
}
