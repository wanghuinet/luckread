import { describe, expect, it } from 'vitest'
import {
  createLuckReadUsernamePlugin,
  LUCKREAD_DISABLED_USERNAME_ENDPOINTS,
  LUCKREAD_USERNAME_PLUGIN_OPTIONS,
} from './username-plugin.js'

describe('official Better Auth username plugin configuration', () => {
  it('matches W02 canonicalization, reserved-name and immutable-handle policy', () => {
    expect(LUCKREAD_USERNAME_PLUGIN_OPTIONS).toMatchObject({
      minUsernameLength: 6,
      maxUsernameLength: 32,
      immutableUsername: true,
      displayUsername: false,
      validationOrder: { username: 'post-normalization' },
    })
    expect(LUCKREAD_USERNAME_PLUGIN_OPTIONS.usernameValidator('person123')).toBe(true)
    expect(LUCKREAD_USERNAME_PLUGIN_OPTIONS.usernameValidator('support')).toBe(false)
    expect(LUCKREAD_USERNAME_PLUGIN_OPTIONS.usernameNormalization('Person123')).toBe('person123')
  })

  it('leaves the unique database constraint to existing W02 migration 0008', () => {
    const plugin = createLuckReadUsernamePlugin((options) => ({
      id: 'username',
      options,
      schema: {
        user: {
          fields: {
            username: { type: 'string', unique: true },
          },
        },
      },
    }))
    expect(plugin.schema.user.fields.username).toMatchObject({
      type: 'string',
      unique: false,
    })
    expect(plugin.schema.user.fields).not.toHaveProperty('displayUsername')
  })

  it('disables username enumeration and username login until login anti-abuse is admitted', () => {
    expect(LUCKREAD_DISABLED_USERNAME_ENDPOINTS).toEqual([
      '/is-username-available',
      '/sign-in/username',
    ])
  })
})
