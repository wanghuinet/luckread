import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

describe('W01 creator content workflow ingress', () => {
  it('applies account and endpoint admission before bounded preflight and state bodies', () => {
    const preflight = read('src/app/(payload)/api/creator/contents/[contentId]/preflight/route.ts')
    const state = read('src/app/(payload)/api/creator/contents/[contentId]/state/route.ts')
    for (const [route, limit] of [[preflight, '16 * 1024'], [state, '32 * 1024']] as const) {
      expect(route).toContain('resolveContentWritePrincipal(request')
      expect(route).toContain('readBoundedJsonBody(request, ' + limit + ')')
      expect(route).toContain('contentWriteRateLimitResponse(error, request)')
      expect(route).not.toContain('request.json()')
    }
  })

  it('guards creator content update and delete without changing the read-only GET path', () => {
    const route = read('src/app/(payload)/api/creator/contents/[contentId]/route.ts')
    const get = route.slice(route.indexOf('export async function GET'), route.indexOf('export async function DELETE'))
    const del = route.slice(route.indexOf('export async function DELETE'), route.indexOf('export async function PATCH'))
    const patch = route.slice(route.indexOf('export async function PATCH'))
    expect(get).toContain('resolveCookieContentPrincipal(request)')
    expect(get).not.toContain('resolveContentWritePrincipal')
    expect(del).toContain("resolveContentWritePrincipal(request, 'creator-content-delete'")
    expect(del).toContain('contentWriteRateLimitResponse(error, request)')
    expect(patch).toContain("resolveContentWritePrincipal(request, 'creator-content-update'")
    expect(patch).toContain('readBoundedJsonBody(request, 64 * 1024)')
    expect(patch).toContain('contentWriteRateLimitResponse(error, request)')
    expect(patch).not.toContain('request.json()')
  })
})
