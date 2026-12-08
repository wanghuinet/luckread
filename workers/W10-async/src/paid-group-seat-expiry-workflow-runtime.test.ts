import { describe, expect, it, vi } from 'vitest'
import { runPaidGroupSeatExpiryWorkflow } from './paid-group-seat-expiry-workflow-runtime.js'

const schedule = { cron: '* * * * *', scheduledTime: Date.parse('2026-12-08T00:00:00.000Z') }

function stepRunner() {
  const calls: string[] = []
  const runStep = async <T>(
    name: string,
    options: Readonly<{ retries: Readonly<{ limit: number; delay: string; backoff: 'exponential' }> }>,
    callback: () => Promise<T>,
  ): Promise<T> => {
    calls.push(name)
    expect(options.retries).toEqual({ limit: 3, delay: '5 seconds', backoff: 'exponential' })
    return callback()
  }
  return { runStep, calls }
}

describe('W10 paid group-seat expiry workflow', () => {
  it('does not invoke W07 until the explicit feature flag is enabled', async () => {
    const fetch = vi.fn()
    const step = stepRunner()
    const result = await runPaidGroupSeatExpiryWorkflow({
      PAID_GROUP_SEAT_EXPIRY_ENABLED: 'false',
      W07_COMMERCE: { fetch } as unknown as Fetcher,
    }, schedule, step.runStep)

    expect(result).toEqual({ status: 'DISABLED' })
    expect(fetch).not.toHaveBeenCalled()
    expect(step.calls).toEqual([])
  })

  it('invokes only the W07 owner endpoint inside a durable retryable step', async () => {
    const fetch = vi.fn(async (request: Request) => {
      expect(request.method).toBe('POST')
      expect(request.url).toBe('https://luckread-w07.internal/internal/group-seat-pools/w10/expire-due')
      expect(request.headers.get('X-LuckRead-Caller')).toBe('W10')
      expect(request.headers.get('X-LuckRead-Transport-Version')).toBe('1.0')
      expect(request.headers.get('X-LuckRead-Correlation-Id')).toBe(
        'paid-group-seat-expiry-workflow-' + String(schedule.scheduledTime),
      )
      expect(await request.text()).toBe('{}')
      return Response.json({ data: { poolsExpired: 2, seatsRevoked: 7, grantsExpired: 4 } })
    })
    const step = stepRunner()
    const result = await runPaidGroupSeatExpiryWorkflow({
      PAID_GROUP_SEAT_EXPIRY_ENABLED: 'true',
      W07_COMMERCE: { fetch } as unknown as Fetcher,
    }, schedule, step.runStep)

    expect(result).toEqual({ status: 'COMPLETED', poolsExpired: 2, seatsRevoked: 7, grantsExpired: 4 })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(step.calls).toEqual(['invoke-w07-paid-group-seat-expiry'])
  })

  it('throws safe transport errors so the Workflow retries', async () => {
    const step = stepRunner()
    await expect(runPaidGroupSeatExpiryWorkflow({
      PAID_GROUP_SEAT_EXPIRY_ENABLED: 'true',
      W07_COMMERCE: {
        fetch: vi.fn(async () => new Response('private details', { status: 503 })),
      } as unknown as Fetcher,
    }, schedule, step.runStep)).rejects.toThrow('W07_GROUP_SEAT_EXPIRY_TRANSPORT_HTTP_503')
  })

  it('rejects malformed schedule and result data', async () => {
    const step = stepRunner()
    const env = {
      PAID_GROUP_SEAT_EXPIRY_ENABLED: 'true',
      W07_COMMERCE: { fetch: vi.fn(async () => Response.json({ data: { poolsExpired: -1 } })) } as unknown as Fetcher,
    }
    await expect(runPaidGroupSeatExpiryWorkflow(env, undefined, step.runStep))
      .rejects.toThrow('W10_GROUP_SEAT_EXPIRY_SCHEDULE_REQUIRED')
    await expect(runPaidGroupSeatExpiryWorkflow(env, schedule, step.runStep))
      .rejects.toThrow('W07_GROUP_SEAT_EXPIRY_RESPONSE_INVALID')
  })
})
