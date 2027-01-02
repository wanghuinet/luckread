import { describe, expect, it } from 'vitest'

import { Users } from '@/collections/Users'

describe('W01 Payload users auth schema', () => {
  it('does not generate Payload reset-request fields owned by the W02 auth system', () => {
    expect(Users.auth).toMatchObject({
      forgotPassword: { minRequestInterval: 0 },
      disableLocalStrategy: {
        enableFields: true,
        optionalPassword: true,
      },
    })
  })
})
