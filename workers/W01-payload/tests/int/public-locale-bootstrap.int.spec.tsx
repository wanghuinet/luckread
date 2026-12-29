import { act, cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import PublicLocaleBootstrap from '../../src/app/(frontend)/i18n/PublicLocaleBootstrap'
import {
  PUBLIC_AUTH_STATE_CHANGE_EVENT,
  readPublicLocaleCookie,
  readPublicLocaleCookieSource,
  readStoredPublicLocaleCookie,
  setPublicLocaleCookie,
} from '../../src/app/(frontend)/i18n/public-locale'

const makeResponse = (data: unknown, status = 200, etag = '"locale-v1"') => new Response(
  JSON.stringify(data),
  { status, headers: { 'content-type': 'application/json', ETag: etag } },
)

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  document.cookie = 'luckread-ui-locale=; Path=/; Max-Age=0'
  document.cookie = 'luckread-ui-locale-source=; Path=/; Max-Age=0'
})

describe('Web account locale bootstrap', () => {
  it('migrates an explicitly selected guest locale to W02 with the current ETag', async () => {
    setPublicLocaleCookie('ja', 'guest')
    fetchMock
      .mockResolvedValueOnce(makeResponse({ id: 'user-1', locale: null }))
      .mockResolvedValueOnce(makeResponse({ data: { locale: 'ja-JP' } }))

    const reload = vi.fn()
    render(<PublicLocaleBootstrap hasSession reload={reload} />)

    await waitFor(() => expect(readPublicLocaleCookieSource()).toBe('account'))
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const patch = fetchMock.mock.calls[1]?.[1] as RequestInit
    expect(patch.method).toBe('PATCH')
    expect(new Headers(patch.headers).get('If-Match')).toBe('"locale-v1"')
    expect(JSON.parse(String(patch.body))).toEqual({ locale: 'ja-JP' })
    expect(readPublicLocaleCookie()).toBe('ja')
    expect(readPublicLocaleCookieSource()).toBe('account')
    expect(reload).not.toHaveBeenCalled()
  })

  it('uses an explicit W02 preference over the local cookie and reloads only when the locale changes', async () => {
    setPublicLocaleCookie('ja', 'guest')
    fetchMock.mockResolvedValueOnce(makeResponse({ id: 'user-1', locale: 'en' }))

    const reload = vi.fn()
    render(<PublicLocaleBootstrap hasSession reload={reload} />)

    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
    expect(readPublicLocaleCookie()).toBe('en')
    expect(readPublicLocaleCookieSource()).toBe('account')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('does not migrate a cookie with unknown ownership into a new account', async () => {
    document.cookie = 'luckread-ui-locale=fr; Path=/; Max-Age=31536000'
    fetchMock.mockResolvedValueOnce(makeResponse({ id: 'user-2', locale: null }))

    const reload = vi.fn()
    render(<PublicLocaleBootstrap hasSession reload={reload} />)

    await waitFor(() => expect(readStoredPublicLocaleCookie()).toBeNull())
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(readPublicLocaleCookieSource()).toBeNull()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('hydrates after an in-place browser sign-in without an initial session cookie', async () => {
    fetchMock.mockResolvedValueOnce(makeResponse({ id: 'user-3', locale: 'ja' }))

    const reload = vi.fn()
    render(<PublicLocaleBootstrap hasSession={false} reload={reload} />)
    expect(fetchMock).not.toHaveBeenCalled()

    window.dispatchEvent(new Event(PUBLIC_AUTH_STATE_CHANGE_EVENT))

    await waitFor(() => expect(readPublicLocaleCookie()).toBe('ja'))
    expect(readPublicLocaleCookieSource()).toBe('account')
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('preserves the guest choice when W02 is temporarily unavailable', async () => {
    setPublicLocaleCookie('fr', 'guest')
    fetchMock.mockRejectedValueOnce(new Error('network unavailable'))

    const reload = vi.fn()
    render(<PublicLocaleBootstrap hasSession reload={reload} />)

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(readPublicLocaleCookie()).toBe('fr')
    expect(readPublicLocaleCookieSource()).toBe('guest')
    expect(reload).not.toHaveBeenCalled()
  })

  it('wires account locale hydration into both W01 route roots and browser auth transitions', async () => {
    const { readFile } = await import('node:fs/promises')
    const { resolve } = await import('node:path')
    const read = (file: string) => readFile(resolve(process.cwd(), file), 'utf8')

    const frontendLayout = await read('src/app/(frontend)/layout.tsx')
    const twitterLayout = await read('src/app/(twitter-clone)/layout.tsx')
    const loginForm = await read('src/app/(frontend)/login/LoginForm.tsx')
    const mfaPage = await read('src/app/(frontend)/login/two-factor/page.tsx')
    const profilePage = await read('src/app/(twitter-clone)/me/profile/page.tsx')

    expect(frontendLayout).toContain('<PublicLocaleBootstrap hasSession={hasSession} />')
    expect(twitterLayout).toContain('<PublicLocaleBootstrap hasSession={hasSession} />')
    expect(frontendLayout).toContain('better-auth.session_token')
    expect(twitterLayout).toContain('__Secure-better-auth.session_token')
    expect(loginForm).toContain('PUBLIC_AUTH_STATE_CHANGE_EVENT')
    expect(mfaPage).toContain('PUBLIC_AUTH_STATE_CHANGE_EVENT')
    expect(profilePage).toContain('clearAccountPublicLocaleCookie()')
    expect(profilePage).toContain("setPublicLocaleCookie(savedLocale, 'account')")
  })

  it('discards an account response if the visitor changes locale while the request is in flight', async () => {
    let resolveRequest: ((value: Response) => void) | undefined
    fetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => { resolveRequest = resolve }))

    const reload = vi.fn()
    render(<PublicLocaleBootstrap hasSession reload={reload} />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))

    setPublicLocaleCookie('fr', 'guest')
    await act(async () => {
      resolveRequest?.(makeResponse({ id: 'user-4', locale: 'en' }))
      await Promise.resolve()
    })

    expect(readPublicLocaleCookie()).toBe('fr')
    expect(readPublicLocaleCookieSource()).toBe('guest')
    expect(reload).not.toHaveBeenCalled()
  })
})
