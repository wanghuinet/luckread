import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

describe('W02-authoritative username change API', () => {
  it('exposes only the W01 versioned self-service adapter', () => {
    const adapter = read('src/app/api/v1/users/me/username/route.ts')
    expect(adapter).toContain("export { GET, PATCH } from '../../../../../(payload)/api/users/me/username/route'")
  })

  it('reads and mutates username state through the existing W01 to W02 Service Binding', () => {
    const route = read('src/app/(payload)/api/users/me/username/route.ts')
    expect(route).toContain("callW02('/internal/auth/username/state'")
    expect(route).toContain("callW02('/internal/auth/username/change'")
    expect(route).toContain("'X-LuckRead-Caller': 'W01'")
    expect(route).toContain("'Idempotency-Key': idempotencyKey")
    expect(route).toContain("'If-Match': ifMatch")
    expect(route).toContain('principal.userId')
  })

  it('asks W03 for public-content eligibility before the W02 identity mutation', () => {
    const route = read('src/app/(payload)/api/users/me/username/route.ts')
    expect(route).toContain('callW03Content({')
    expect(route).toContain('/internal/content/username-redirect-eligibility/')
    expect(route).toContain('body: { username: record.username, redirectEligible }')
    expect(route).toContain('body: { username: record.username }')
    expect(route.indexOf('callW03Content({')).toBeLessThan(route.indexOf('body: { username: record.username, redirectEligible }'))
  })

  it('never reads or writes Payload Users during username changes', () => {
    const route = read('src/app/(payload)/api/users/me/username/route.ts')
    expect(route).not.toContain("from 'payload'")
    expect(route).not.toContain("collection: 'users'")
    expect(route).not.toContain('PROFILE_PROJECTION_PENDING')
    expect(route).toContain('invalidatePublicUserProfileByUsername')
    expect(route).toContain('previousUsername')
  })
})
