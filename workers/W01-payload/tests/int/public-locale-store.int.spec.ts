import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  readPublicLocaleCookie,
  setPublicLocaleCookie,
  subscribePublicLocale,
} from '../../src/app/(frontend)/i18n/public-locale'

describe('public UI locale store', () => {
  afterEach(() => {
    document.cookie = 'luckread-ui-locale=; Path=/; Max-Age=0'
  })

  it('persists a selected locale and notifies same-tab subscribers', () => {
    const listener = vi.fn()
    const unsubscribe = subscribePublicLocale(listener)

    setPublicLocaleCookie('ja')

    expect(readPublicLocaleCookie()).toBe('ja')
    expect(document.cookie).toContain('luckread-ui-locale=ja')
    expect(listener).toHaveBeenCalledTimes(1)

    unsubscribe()
    setPublicLocaleCookie('fr')
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('normalizes a malformed or unsupported cookie to English', () => {
    document.cookie = 'luckread-ui-locale=%E0%A4%A; Path=/'
    expect(readPublicLocaleCookie()).toBe('en')

    document.cookie = 'luckread-ui-locale=not-a-supported-locale; Path=/'
    expect(readPublicLocaleCookie()).toBe('en')
  })
})
