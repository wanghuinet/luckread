import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { payloadFind, callW02Mock } = vi.hoisted(() => ({ payloadFind: vi.fn(), callW02Mock: vi.fn() }))

vi.mock('payload', () => ({ getPayload: vi.fn(async () => ({ find: payloadFind })) }))
vi.mock('@payload-config', () => ({ default: {} }))
vi.mock('@/auth/traffic-limit', () => ({
  enforcePublicReadRateLimit: vi.fn(async () => undefined),
  TrafficLimitError: class TrafficLimitError extends Error {},
  rateLimitResponse: vi.fn(() => new Response(null, { status: 429 })),
}))
vi.mock('@/auth/w02-session-client', () => ({ callW02: callW02Mock }))

import { middleware } from '../../src/middleware'
import { Users } from '../../src/collections/Users'
import { GET as resolveUsernameRedirect } from '../../src/app/api/v1/redirects/username/[username]/route'

import {
  buildUsernameRedirectPathname,
  isUsernameRedirectActive,
  normalizeUsernameRedirectHandle,
  usernameRedirectExpiresAt,
  parseUsernameRoutePath,
  usernameRedirectFromPath,
  usernameRedirectTargetPath,
} from '../../src/lib/username-redirect'

describe('username 301 URL rules', () => {
  it('uses a case-folded history key and keeps the display username in the destination', () => {
    expect(usernameRedirectFromPath('HuiHui')).toBe('/@huihui')
    expect(usernameRedirectTargetPath('HuiXin')).toBe('/@HuiXin')
  })

  it('expires redirects after 30 days and treats the expiry instant as inactive', () => {
    const changedAt = new Date('2026-11-02T00:00:00.000Z')
    const expiresAt = '2026-12-02T00:00:00.000Z'
    expect(usernameRedirectExpiresAt(changedAt)).toBe(expiresAt)
    expect(isUsernameRedirectActive(expiresAt, new Date('2026-12-01T23:59:59.999Z'))).toBe(true)
    expect(isUsernameRedirectActive(expiresAt, new Date(expiresAt))).toBe(false)
    expect(isUsernameRedirectActive('not-a-date', changedAt)).toBe(false)
    expect(isUsernameRedirectActive(null, changedAt)).toBe(false)
  })

  it('preserves the content-type route and immutable content ID', () => {
    expect(parseUsernameRoutePath('/@huihui/post/2116861177622433792')).toEqual({
      username: 'huihui',
      suffix: '/post/2116861177622433792',
    })
    for (const type of ['post', 'article', 'video', 'short']) {
      expect(buildUsernameRedirectPathname(`/@huihui/${type}/2116861177622433792`, 'huixin')).toBe(
        `/@huixin/${type}/2116861177622433792`,
      )
    }
  })

  it('does not redirect to itself and rejects invalid or encoded-slash handles', () => {
    expect(buildUsernameRedirectPathname('/@huihui/video/42', 'HUIHUI')).toBeNull()
    expect(normalizeUsernameRedirectHandle('@huihui')).toBeNull()
    expect(normalizeUsernameRedirectHandle('short')).toBeNull()
    expect(normalizeUsernameRedirectHandle('hu_i_hui')).toBeNull()
    expect(normalizeUsernameRedirectHandle('hui-hui')).toBeNull()
    expect(normalizeUsernameRedirectHandle('hui hui')).toBeNull()
    expect(parseUsernameRoutePath('/@bad%2Fhandle/post/42')).toBeNull()
  })
})

describe('username redirect middleware', () => {
  it('issues a no-store 301 and preserves the complete content path and query', async () => {
    const resolverFetch = vi.fn().mockResolvedValue(Response.json({ targetUsername: 'HuiXin' }, { status: 200 }))
    vi.stubGlobal('fetch', resolverFetch)

    const response = await middleware(new NextRequest(
      'https://luckread.com/@huihui/post/2116861177622433792?lang=zh-CN&view=full',
    ))

    expect(response.status).toBe(301)
    expect(response.headers.get('location')).toBe(
      'https://luckread.com/@HuiXin/post/2116861177622433792?lang=zh-CN&view=full',
    )
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(resolverFetch).toHaveBeenCalledTimes(1)
    const [resolverURL, options] = resolverFetch.mock.calls[0] as [URL, RequestInit]
    expect(resolverURL.pathname).toBe('/api/v1/redirects/username/huihui')
    expect(options.method).toBe('GET')
    expect(options.cache).toBe('no-store')
    vi.unstubAllGlobals()
  })

  it('preserves article, video, and short content IDs while replacing only the username', async () => {
    for (const kind of ['article', 'video', 'short']) {
      const resolverFetch = vi.fn().mockResolvedValue(Response.json({ targetUsername: 'huixin' }, { status: 200 }))
      vi.stubGlobal('fetch', resolverFetch)
      const response = await middleware(new NextRequest('https://luckread.com/@huihui/' + kind + '/2116861177622433792'))
      expect(response.status).toBe(301)
      expect(new URL(response.headers.get('location') ?? '').pathname).toBe('/@huixin/' + kind + '/2116861177622433792')
      vi.unstubAllGlobals()
    }
  })

  it('does not invoke the resolver for POST requests', async () => {
    const resolverFetch = vi.fn()
    vi.stubGlobal('fetch', resolverFetch)
    const response = await middleware(new NextRequest('https://luckread.com/@huihui/post/42', {
      method: 'POST', body: 'server-action-payload',
    }))
    expect(response.headers.get('x-middleware-next')).toBe('1')
    expect(resolverFetch).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('passes through when no historical username redirect exists', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 404 })))
    const response = await middleware(new NextRequest('https://luckread.com/@huihui'))
    expect(response.headers.get('x-middleware-next')).toBe('1')
    vi.unstubAllGlobals()
  })

  it('fails closed when the redirect resolver is unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('resolver unavailable')))
    const response = await middleware(new NextRequest('https://luckread.com/@huihui/post/42'))
    expect(response.status).toBe(503)
    expect(response.headers.get('cache-control')).toBe('no-store')
    vi.unstubAllGlobals()
  })

  it('does not redirect a username to itself', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ targetUsername: 'HUIHUI' }, { status: 200 })))
    const response = await middleware(new NextRequest('https://luckread.com/@huihui/video/42'))
    expect(response.headers.get('x-middleware-next')).toBe('1')
    vi.unstubAllGlobals()
  })
})

describe('username redirect resolver authority', () => {
  beforeEach(() => {
    payloadFind.mockReset()
    callW02Mock.mockReset()
  })

  const request = () => new Request('https://luckread.com/api/v1/redirects/username/oldname')
  const context = { params: Promise.resolve({ username: 'oldname' }) }

  it('resolves new redirects directly from W02 without querying Payload', async () => {
    callW02Mock.mockResolvedValueOnce(Response.json({ data: { targetUsername: 'NewName' } }))
    const response = await resolveUsernameRedirect(request(), context)
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ targetUsername: 'NewName' })
    expect(callW02Mock).toHaveBeenCalledWith('/internal/identity/username-redirects/oldname', expect.objectContaining({ method: 'GET' }))
    expect(payloadFind).not.toHaveBeenCalled()
  })

  it('keeps a legacy Payload redirect read-only but validates its owner through W02', async () => {
    const expiry = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
    callW02Mock
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(Response.json({ data: { id: 'identity-1', username: 'NewName' } }))
    payloadFind.mockResolvedValueOnce({ docs: [{
      type: '301', redirectScope: 'username', identityId: 'identity-1',
      destinationUsername: 'NewName', expiresAt: expiry, to: { type: 'custom', url: '/@NewName' },
    }] })

    const response = await resolveUsernameRedirect(request(), context)
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ targetUsername: 'NewName' })
    expect(payloadFind).toHaveBeenCalledTimes(1)
    expect(payloadFind).toHaveBeenCalledWith(expect.objectContaining({ collection: 'redirects' }))
    expect(callW02Mock).toHaveBeenNthCalledWith(2, '/internal/identity/profiles/identity-1', expect.objectContaining({ method: 'GET' }))
  })

  it('does not resolve an expired legacy record', async () => {
    callW02Mock.mockResolvedValueOnce(new Response(null, { status: 404 }))
    payloadFind.mockResolvedValueOnce({ docs: [{
      type: '301', redirectScope: 'username', identityId: 'identity-1',
      destinationUsername: 'NewName', expiresAt: '2026-01-01T00:00:00.000Z',
      to: { type: 'custom', url: '/@NewName' },
    }] })
    const response = await resolveUsernameRedirect(request(), context)
    expect(response.status).toBe(404)
    expect(callW02Mock).toHaveBeenCalledTimes(1)
  })

  it('does not resolve a legacy redirect if Better Auth no longer owns its destination', async () => {
    callW02Mock
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(Response.json({ data: { id: 'identity-1', username: 'OtherName' } }))
    payloadFind.mockResolvedValueOnce({ docs: [{
      type: '301', redirectScope: 'username', identityId: 'identity-1',
      destinationUsername: 'ReclaimedName', expiresAt: new Date(Date.now() + 60_000).toISOString(),
      to: { type: 'custom', url: '/@ReclaimedName' },
    }] })
    const response = await resolveUsernameRedirect(request(), context)
    expect(response.status).toBe(404)
    expect(payloadFind).toHaveBeenCalledTimes(1)
  })

  it('fails closed when W02 is unavailable and does not trust Payload fallback', async () => {
    callW02Mock.mockResolvedValueOnce(new Response(null, { status: 503 }))
    const response = await resolveUsernameRedirect(request(), context)
    expect(response.status).toBe(503)
    expect(payloadFind).not.toHaveBeenCalled()
  })

  it('keeps the Payload Users projection free of username mutation hooks and admin writes', async () => {
    expect(Users.hooks?.beforeChange).toBeUndefined()
    expect(Users.hooks?.afterChange).toBeUndefined()
    const updateAccess = Users.access?.update
    const deleteAccess = Users.access?.delete
    expect(typeof updateAccess).toBe('function')
    expect(typeof deleteAccess).toBe('function')
    expect(await Promise.resolve((updateAccess as (args: unknown) => unknown)({}))).toBe(false)
    expect(await Promise.resolve((deleteAccess as (args: unknown) => unknown)({}))).toBe(false)
    const username = Users.fields?.find(field => 'name' in field && field.name === 'username')
    expect(username && 'admin' in username ? username.admin : null).toMatchObject({ readOnly: true })
  })
})
