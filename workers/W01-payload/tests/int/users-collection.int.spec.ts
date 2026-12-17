import { describe, expect, it } from 'vitest'
import { Users } from '../../src/collections/Users'
import { payloadAdminOnly } from '../../src/auth/payload-admin-access'

describe('W01 Users collection contract', () => {
  it('declares the approved ENT-USER profile and preference fields', async () => {
    const fields = Users.fields as Array<{
      name?: string
      type?: string
      required?: boolean
      unique?: boolean
      index?: boolean
      defaultValue?: string
    }>

    expect(Users.slug).toBe('users')
    expect(Users.auth).toEqual(expect.objectContaining({
      disableLocalStrategy: {
        enableFields: true,
        optionalPassword: true,
      },
      strategies: expect.arrayContaining([expect.objectContaining({ name: 'luckread-better-auth' })]),
    }))
    expect(await Users.access?.create?.({} as never)).toBe(false)
    expect(Users.access?.read).toBe(payloadAdminOnly)
    const updateAccess = Users.access?.update
    const deleteAccess = Users.access?.delete
    expect(typeof updateAccess).toBe('function')
    expect(typeof deleteAccess).toBe('function')
    if (typeof updateAccess !== 'function' || typeof deleteAccess !== 'function') throw new Error('Users projection must disable writes')
    expect(await Promise.resolve(updateAccess({} as never))).toBe(false)
    expect(await Promise.resolve(deleteAccess({} as never))).toBe(false)

    expect(fields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'username',
          type: 'text',
          required: true,
          unique: true,
          index: true,
        }),
        expect.objectContaining({ name: 'displayName', type: 'text' }),
        expect.objectContaining({ name: 'bio', type: 'textarea' }),
        expect.objectContaining({ name: 'avatar', type: 'text' }),
        expect.objectContaining({ name: 'locale', type: 'text', defaultValue: 'en-US' }),
        expect.objectContaining({ name: 'timezone', type: 'text', defaultValue: 'UTC' }),
      ]),
    )
  })
})
