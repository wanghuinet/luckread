import { describe, expect, it, vi } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
vi.mock('../../src/auth/traffic-limit.js', () => ({
  TrafficLimitError: class TrafficLimitError extends Error {},
  enforceW01WriteRateLimit: vi.fn(async () => undefined),
  enforceW01WriteEndpointRateLimit: vi.fn(async () => undefined),
  rateLimitResponse: vi.fn(() => Response.json({ error: { code: 'RATE_LIMITED' } }, { status: 429 })),
}))
import { POST } from '../../src/app/api/v1/admin/bootstrap/super-admin/readiness/route.js'

describe('W01 L8 bootstrap read-only readiness boundary', () => {
  it('rejects calls without the GitHub Actions identity bearer token', async () => {
    const response = await POST(new Request(
      'https://api.luckread.com/api/v1/admin/bootstrap/super-admin/readiness',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' },
    ))
    expect(response.status).toBe(401)
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'UNAUTHENTICATED' },
    })
  })

  it('rejects a token-only envelope before invoking the W02 service binding', async () => {
    const response = await POST(new Request(
      'https://api.luckread.com/api/v1/admin/bootstrap/super-admin/readiness',
      {
        method: 'POST',
        headers: {
          authorization: 'Bearer ' + 'x'.repeat(200),
          'content-type': 'application/json',
        },
        body: JSON.stringify({ requestPrNumber: 77 }),
      },
    ))
    expect(response.status).toBe(400)
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'VALIDATION_FAILED' },
    })
  })

  it('forwards through the existing W02 binding and never writes from W01', () => {
    const routePathFromWorker = resolve(process.cwd(), 'src/app/api/v1/admin/bootstrap/super-admin/readiness/route.ts')
    const routePathFromRepo = resolve(process.cwd(), 'workers/W01-payload/src/app/api/v1/admin/bootstrap/super-admin/readiness/route.ts')
    const routePath = existsSync(routePathFromWorker) ? routePathFromWorker : routePathFromRepo
    const route = readFileSync(routePath, 'utf8')
    expect(route).toContain("callW02('/internal/authz/bootstrap-super-admin/readiness'")
    expect(route).toContain("'X-LuckRead-Caller': 'W01'")
    expect(route).toContain("'X-LuckRead-Transport-Version': '1.0'")
    expect(route).not.toMatch(/D1_01|INSERT INTO|UPDATE\s+role_assignments|mfaVerified\s*:\s*true/)
  })
})
