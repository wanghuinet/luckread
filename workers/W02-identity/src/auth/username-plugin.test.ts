import { readFileSync } from 'node:fs'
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

  it('reuses the existing user.additionalFields.username schema without changing applied DDL', () => {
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
    expect(plugin.schema).toBeUndefined()
  })

  it('registers the LuckRead username plugin exactly once in the Better Auth configuration', () => {
    const source = readFileSync(new URL('./better-auth.ts', import.meta.url), 'utf8')
    expect(source.match(/createLuckReadUsernamePlugin\(username\)/g)).toHaveLength(1)
  })

  it('disables username enumeration and username login until login anti-abuse is admitted', () => {
    expect(LUCKREAD_DISABLED_USERNAME_ENDPOINTS).toEqual([
      '/is-username-available',
      '/sign-in/username',
    ])
  })
})
