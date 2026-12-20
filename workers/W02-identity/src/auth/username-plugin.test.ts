import { describe, expect, it } from 'vitest'
import {
  createLuckReadUsernamePlugin,
  LUCKREAD_DISABLED_USERNAME_ENDPOINTS,
} from './username-plugin.js'

describe('official Better Auth username plugin configuration', () => {
  it('reuses the existing unique username column without adding displayUsername', () => {
    const plugin = createLuckReadUsernamePlugin()
    expect(plugin.id).toBe('username')
    expect(plugin.schema.user.fields.username.unique).toBe(true)
    expect(plugin.schema.user.fields).not.toHaveProperty('displayUsername')
    expect(plugin.options).toMatchObject({
      minUsernameLength: 6,
      maxUsernameLength: 32,
      immutableUsername: true,
      displayUsername: false,
      validationOrder: { username: 'post-normalization' },
    })
    expect(plugin.options.usernameValidator?.('person123')).toBe(true)
    expect(plugin.options.usernameValidator?.('support')).toBe(false)
    const normalizer = plugin.options.usernameNormalization
    expect(typeof normalizer).toBe('function')
    if (typeof normalizer === 'function') expect(normalizer('Person123')).toBe('person123')
  })

  it('disables username enumeration and the unprotected username login route', () => {
    expect(LUCKREAD_DISABLED_USERNAME_ENDPOINTS).toEqual([
      '/is-username-available',
      '/sign-in/username',
    ])
  })
})
