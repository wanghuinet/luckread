import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const harnessPath = new URL('./auth-007-mfa-live-security-e2e.mjs', import.meta.url)
const routePath = new URL('../workers/W02-identity/src/auth/public-mfa-route.ts', import.meta.url)

test('AUTH-007 live E2E uses the canonical W02 MFA status route', async () => {
  const [harness, route] = await Promise.all([readFile(harnessPath, 'utf8'), readFile(routePath, 'utf8')])
  assert.ok(route.includes("url.pathname === '/v1/auth/mfa/status' && request.method === 'GET'"))
  assert.ok(route.includes("'/v1/auth/mfa/status',"))
  assert.ok(!harness.includes("'/v1/auth/mfa'"), 'legacy unregistered status path must not be used')
  const statusReads = harness.split('\n').filter((line) => line.includes("'GET'") && line.includes("'/v1/auth/mfa"))
  assert.ok(statusReads.length >= 1, 'expected MFA status readback checks')
  assert.ok(statusReads.every((line) => line.includes("'/v1/auth/mfa/status'")))
})
