import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const routePath = 'src/app/(payload)/api/users/me/route.ts'
const readRoute = () => readFileSync(resolve(process.cwd(), routePath), 'utf8')

describe('versioned users/me adapter', () => {
  it('exposes the W02-backed self-profile handler under /api/v1/users/me', () => {
    const route = readFileSync(resolve(process.cwd(), 'src/app/api/v1/users/me/route.ts'), 'utf8')
    expect(route).toContain("export { GET, PATCH } from '../../../../(payload)/api/users/me/route'")
    expect(route).not.toContain('getPayload(')
    expect(route).not.toContain('validateSession(')
  })
})

it('rejects username changes through the generic profile PATCH route', () => {
  const route = readRoute()
  expect(route).toContain("'USERNAME_CHANGE_ENDPOINT_REQUIRED'")
})

it('distinguishes unauthenticated profile access from W02 service failure', () => {
  const route = readRoute()
  expect(route).toContain('error instanceof W02AuthClientError && error.status === 401')
  expect(route).toContain("errorResponse(503, 'SERVICE_UNAVAILABLE'")
})

it('uses canonical self-profile error envelopes and request IDs', () => {
  const route = readRoute()
  expect(route).toContain("errorResponse(401, 'UNAUTHENTICATED', 'Authentication required')")
  expect(route).toContain('requestId: requestId()')
  expect(route).toContain("'USERNAME_CHANGE_ENDPOINT_REQUIRED'")
})

it('guards profile reads and writes with their existing rate limits', () => {
  const route = readRoute()
  const getIndex = route.indexOf('export async function GET')
  const getGuard = route.indexOf('await enforcePublicReadRateLimit(request)', getIndex)
  const patchIndex = route.indexOf('export async function PATCH')
  const patchGuard = route.indexOf('await enforceW01WriteRateLimit(request)', patchIndex)
  expect(getGuard).toBeGreaterThan(getIndex)
  expect(patchGuard).toBeGreaterThan(patchIndex)
})
