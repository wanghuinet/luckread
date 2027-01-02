import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

describe('W01 social batch read ingress', () => {
  it('limits global/IP traffic before session resolution and bounds the batch body before W05', () => {
    const route = read('src/app/api/v1/contents/social/batch/route.ts')
    const post = route.slice(route.indexOf('export async function POST'))
    expect(post).toContain('await enforcePublicReadRateLimit(request)')
    expect(post).toContain('await readBoundedJsonBody(request, 8192)')
    expect(post.indexOf('await enforcePublicReadRateLimit(request)'))
      .toBeLessThan(post.indexOf('resolveOptionalCookieSocialPrincipal(request)'))
    expect(post.indexOf('resolveOptionalCookieSocialPrincipal(request)'))
      .toBeLessThan(post.indexOf('await readBoundedJsonBody(request, 8192)'))
    expect(post.indexOf('await readBoundedJsonBody(request, 8192)'))
      .toBeLessThan(post.indexOf('callW05SocialPublic'))
    expect(post).not.toContain('request.text()')
    expect(post).not.toContain('JSON.parse(rawBody)')
  })

  it('retains the bounded ASCII content-ID batch limit', () => {
    const route = read('src/app/api/v1/contents/social/batch/route.ts')
    expect(route).toContain('rawIds.length > 50')
    expect(route).toContain('validContentId.test(id.trim())')
    expect(route).toContain('new Set(rawIds.map')
  })
})
