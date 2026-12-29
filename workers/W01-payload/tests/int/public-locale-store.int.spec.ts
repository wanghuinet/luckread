import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  clearAccountPublicLocaleCookie,
  readPublicLocaleCookie,
  readPublicLocaleCookieSource,
  readStoredPublicLocaleCookie,
  setPublicLocaleCookie,
  subscribePublicLocale,
} from '../../src/app/(frontend)/i18n/public-locale'

describe('public UI locale store', () => {
  afterEach(() => {
    document.cookie = 'luckread-ui-locale=; Path=/; Max-Age=0'
    document.cookie = 'luckread-ui-locale-source=; Path=/; Max-Age=0'
  })

  it('persists a selected locale and notifies same-tab subscribers', () => {
    const listener = vi.fn()
    const unsubscribe = subscribePublicLocale(listener)

    setPublicLocaleCookie('ja')

    expect(readPublicLocaleCookie()).toBe('ja')
    expect(document.cookie).toContain('luckread-ui-locale=ja')
    expect(readPublicLocaleCookieSource()).toBe('guest')
    expect(listener).toHaveBeenCalledTimes(1)

    unsubscribe()
    setPublicLocaleCookie('fr')
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('tracks account-owned locale and clears it on sign-out without deleting guest choices', () => {
    setPublicLocaleCookie('ja', 'account')
    expect(readPublicLocaleCookieSource()).toBe('account')
    expect(clearAccountPublicLocaleCookie()).toBe(true)
    expect(readStoredPublicLocaleCookie()).toBeNull()
    expect(readPublicLocaleCookieSource()).toBeNull()

    setPublicLocaleCookie('fr', 'guest')
    expect(clearAccountPublicLocaleCookie()).toBe(false)
    expect(readStoredPublicLocaleCookie()).toBe('fr')
    expect(readPublicLocaleCookieSource()).toBe('guest')
  })

  it('normalizes a malformed or unsupported cookie to English', () => {
    document.cookie = 'luckread-ui-locale=%E0%A4%A; Path=/'
    expect(readPublicLocaleCookie()).toBe('en')

    document.cookie = 'luckread-ui-locale=not-a-supported-locale; Path=/'
    expect(readPublicLocaleCookie()).toBe('en')
  })
})
