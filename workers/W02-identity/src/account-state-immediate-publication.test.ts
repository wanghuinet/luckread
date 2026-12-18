import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = readFileSync(new URL('./index.ts', import.meta.url), 'utf8')

describe('W02 account-state transition publication', () => {
  it('attempts immediate journal publication after the committed transition and retains scheduled retry', () => {
    const transition = source.indexOf('const result = await transitionStore.transition({')
    const publish = source.indexOf('await publishPendingAccountStateEventsPostgres(postgres.pool, {', transition)
    const response = source.indexOf('return json({', publish)
    expect(transition).toBeGreaterThanOrEqual(0)
    expect(publish).toBeGreaterThan(transition)
    expect(response).toBeGreaterThan(publish)
    expect(source.slice(publish, response)).toContain('auth013: env.AUTH013_QUEUE')
    expect(source.slice(publish, response)).toContain('projection: env.AUTH013_PROJECTION_QUEUE')
    expect(source).toContain('publishPendingAccountStateEventsPostgres(postgres.pool, {')
    expect(source).toContain('async scheduled(controller: ScheduledController, env: Env)')
  })
})
