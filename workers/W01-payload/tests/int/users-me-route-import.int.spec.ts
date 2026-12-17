import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

describe('users/me route auth boundary', () => {
  it('delegates identity authentication and profile persistence to W02', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/app/(payload)/api/users/me/route.ts'), 'utf8')
    expect(source).toContain("from '@/auth/w02-session-client'")
    expect(source).toContain("callW02('/internal/identity/profile/me'")
    expect(source).toContain("'X-LuckRead-Caller': 'W01'")
    expect(source).not.toContain("from 'payload'")
    expect(source).not.toContain("from '@payload-config'")
    expect(source).not.toContain("collection: 'users'")
    expect(source).not.toContain('getPayload(')
  })

  it('keeps rate limiting, If-Match and dedicated username mutation protections', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/app/(payload)/api/users/me/route.ts'), 'utf8')
    expect(source).toContain('export async function GET')
    expect(source).toContain('export async function PATCH')
    expect(source).toContain('await enforcePublicReadRateLimit(request)')
    expect(source).toContain('await enforceW01WriteRateLimit(request)')
    expect(source).toContain("if (!ifMatch) return errorResponse(428, 'PRECONDITION_REQUIRED'")
    expect(source).toContain("if ('username' in input) return errorResponse(409, 'USERNAME_CHANGE_ENDPOINT_REQUIRED'")
    expect(source).toContain("callW02('/internal/identity/profile/me'")
    expect(source).not.toContain('data: input')
  })
})
