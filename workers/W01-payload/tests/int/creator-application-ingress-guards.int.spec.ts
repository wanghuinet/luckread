import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

describe('W01 creator application ingress', () => {
  it('rate limits creator application reads and bounds writes before forwarding to W08', () => {
    const route = read('src/app/api/v1/creator-applications/route.ts')
    const get = route.slice(route.indexOf('export async function GET'), route.indexOf('export async function POST'))
    const post = route.slice(route.indexOf('export async function POST'))
    expect(get.indexOf('enforcePublicReadRateLimit(request)')).toBeLessThan(get.indexOf('callW08Creator(request'))
    expect(post).toContain("resolveContentWritePrincipal(request, 'creatorApplicationCreate'")
    expect(post).toContain('readBoundedJsonBody(request.clone(), 8 * 1024)')
    expect(post.indexOf('readBoundedJsonBody(request.clone(), 8 * 1024)')).toBeLessThan(post.indexOf("callW08Creator(request, '/api/v1/creator-applications'"))
    expect(post).not.toContain('request.json()')
  })

  it('protects admin application review ingress without replacing W08 L7/L8 authority', () => {
    const route = read('src/app/api/v1/admin/creator-applications/route.ts')
    const get = route.slice(route.indexOf('export async function GET'), route.indexOf('export async function POST'))
    const post = route.slice(route.indexOf('export async function POST'))
    expect(get.indexOf('enforcePublicReadRateLimit(request)')).toBeLessThan(get.indexOf('callW08Creator(request'))
    expect(post).toContain("resolveContentWritePrincipal(request, 'adminCreatorApplicationDecision'")
    expect(post).toContain('readBoundedJsonBody(request.clone(), 4 * 1024)')
    expect(post.indexOf('readBoundedJsonBody(request.clone(), 4 * 1024)')).toBeLessThan(post.indexOf("callW08Creator(request, '/api/v1/admin/creator-applications/decision'"))
    expect(post).not.toContain('request.json()')
    expect(route).toContain("'/api/v1/admin/creator-applications/decision'")
  })
})
