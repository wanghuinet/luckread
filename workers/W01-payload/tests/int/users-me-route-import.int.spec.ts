import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const exists = (path: string) => existsSync(resolve(process.cwd(), path))
const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

describe('W02 self-profile authority boundary', () => {
  it('removes W01 self-profile API adapters and Payload profile projection', () => {
    expect(exists('src/app/api/v1/users/me/route.ts')).toBe(false)
    expect(exists('src/app/(payload)/api/users/me/route.ts')).toBe(false)
  })

  it('keeps self-profile persistence and authenticated subject resolution in W02', () => {
    const route = read('../W02-identity/src/auth/public-self-profile-route.ts')
    expect(route).toContain('resolveBetterAuthPrincipal')
    expect(route).toContain('readSelfIdentityProfile')
    expect(route).toContain('updateSelfIdentityProfile')
    expect(route).toContain('selfProfileEtag')
    expect(route).toContain('If-Match')
    expect(route).toContain('AUTH_SESSION_WRITE_LIMITER')
    expect(route).toContain('no-store')
  })
})
