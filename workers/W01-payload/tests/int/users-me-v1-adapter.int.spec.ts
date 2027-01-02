import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

describe('direct W02 self-profile API', () => {
  it('routes H5 profile reads and optimistic-concurrency updates to W02', () => {
    const page = read('src/app/(twitter-clone)/me/profile/page.tsx')
    expect(page).toContain("fetchJson<{ data?: Profile; error?: { message?: string } }>('https://sso.luckread.com/v1/users/me'")
    expect(page).toContain("method: 'PATCH'")
    expect(page).toContain("'If-Match': etag")
    expect(page).toContain("fetchJson<{ data?: { username?: string; canChangeAt?: string | null }; error?: { message?: string } }>('/api/v1/users/me/username'")
    expect(page).toContain("'If-Match': usernameEtag")
  })

  it('returns ETags and enforces a field allowlist at the W02 public boundary', () => {
    const route = read('../W02-identity/src/auth/public-self-profile-route.ts')
    const profile = read('../W02-identity/src/auth/self-profile.ts')
    expect(route).toContain("request.headers.get('If-Match')")
    expect(route).toContain('updateSelfIdentityProfile')
    expect(route).toContain('ETag')
    expect(profile).toContain("Object.keys(input).some(key => !fields.includes(key as MutableField))")
    expect(profile).toContain('PROFILE_PRECONDITION_FAILED')
  })
})
