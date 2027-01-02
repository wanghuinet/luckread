import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

describe('W01 content thread, social metadata, and poll mutation ingress', () => {
  it('guards thread writes and bounds the thread request body', () => {
    const route = read('src/app/api/v1/contents/[contentId]/thread/route.ts')
    const post = route.slice(route.indexOf('export async function POST'))
    expect(post).toContain("resolveSocialWritePrincipal(request, 'content-thread-mutate')")
    expect(post).toContain('readBoundedJsonBody(request, 4 * 1024)')
    expect(post).toContain('socialWriteRateLimitResponse(error, request)')
    expect(post).not.toContain('request.json()')
  })

  it('guards social metadata writes while preserving the 10,000-character text allowance', () => {
    const route = read('src/app/api/v1/contents/[contentId]/social/route.ts')
    const post = route.slice(route.indexOf('export async function POST'))
    expect(post).toContain("resolveSocialWritePrincipal(request, 'content-social-metadata')")
    expect(post).toContain('readBoundedJsonBody(request, 48 * 1024)')
    expect(post).toContain('text.length > 10000')
    expect(post).toContain('socialWriteRateLimitResponse(error, request)')
    expect(post).not.toContain('request.json()')
  })

  it('guards poll create and delete while leaving public poll reads unchanged', () => {
    const route = read('src/app/api/v1/contents/[contentId]/poll/route.ts')
    const get = route.slice(route.indexOf('export async function GET'), route.indexOf('export async function POST'))
    const post = route.slice(route.indexOf('export async function POST'), route.indexOf('export async function DELETE'))
    const del = route.slice(route.indexOf('export async function DELETE'))
    expect(get).toContain('resolveOptionalCookieSocialPrincipal(request)')
    expect(get).not.toContain('resolveSocialWritePrincipal')
    expect(post).toContain("resolveSocialWritePrincipal(request, 'content-poll-mutate')")
    expect(post).toContain('readBoundedJsonBody(request, 8 * 1024)')
    expect(post).toContain('socialWriteRateLimitResponse(error, request)')
    expect(del).toContain("resolveSocialWritePrincipal(request, 'content-poll-mutate')")
    expect(del).toContain('socialWriteRateLimitResponse(error, request)')
  })
})
