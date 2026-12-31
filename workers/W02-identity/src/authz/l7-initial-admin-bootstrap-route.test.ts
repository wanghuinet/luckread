import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

vi.mock('../neon/runtime.js', () => ({
  createW02RequestScopedEnv: vi.fn((env) => env),
  getW02PostgresRuntime: vi.fn(() => ({
    pool: {},
    roleLayerStore: {
      readAccountState: vi.fn(),
      resolveGlobalLayer: vi.fn(),
    },
  })),
}))

import worker from '../index.js'

const neonProductionEnv = {
  W02_DATABASE_DRIVER: 'neon',
  HYPERDRIVE: {
    connectionString: 'postgresql://test:test@localhost:5432/luckread',
  },
} as never

describe('W02 fixed-target L7 bootstrap route', () => {
  it('rejects direct calls without the trusted W01 service boundary', async () => {
    const response = await worker.fetch(new Request(
      'https://luckread-w02.internal/internal/authz/bootstrap-initial-l7-admin',
      { method: 'POST' },
    ), neonProductionEnv)
    expect(response.status).toBe(403)
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'FORBIDDEN' },
    })
  })

  it('requires a signed GitHub workflow bearer token after the W01 boundary', async () => {
    const response = await worker.fetch(new Request(
      'https://luckread-w02.internal/internal/authz/bootstrap-initial-l7-admin',
      {
        method: 'POST',
        headers: {
          'X-LuckRead-Caller': 'W01',
          'X-LuckRead-Transport-Version': '1.0',
        },
      },
    ), neonProductionEnv)
    expect(response.status).toBe(401)
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'UNAUTHENTICATED' },
    })
  })

  it('keeps the target, role, scope and lifetime fixed in W02', () => {
    const source = readFileSync(fileURLToPath(new URL('../neon/role-assignment-postgres.ts', import.meta.url)), 'utf8')
    expect(source).toContain("const targetEmail = 'wanghuinet@gmail.com'")
    expect(source).toContain("const assignmentId = 'ra-l7-initial-admin-v1'")
    expect(source).toContain("VALUES ($1, $2, 'admin', 'global', NULL, 'ACTIVE', $3, NULL, $3, $3)")
    expect(source).toContain("roleToLayer.get('admin') !== 'L7'")
    expect(source).toContain("mfaRequiredByLayer.get('L7') !== true")
  })

  it('pins the workflow identity to owner-dispatched protected main and the dedicated audience', () => {
    const source = readFileSync(fileURLToPath(new URL('./l7-initial-admin-bootstrap-workflow.ts', import.meta.url)), 'utf8')
    expect(source).toContain("const OIDC_AUDIENCE = 'luckread-w02-l7-bootstrap'")
    expect(source).toContain("const EXPECTED_ACTOR = 'wanghuinet'")
    expect(source).toContain("claims.ref !== 'refs/heads/main'")
    expect(source).toContain("claims.event_name !== 'workflow_dispatch'")
    expect(source).toContain("claims.ref_protected !== 'true'")
  })
})
