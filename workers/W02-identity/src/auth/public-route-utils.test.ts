import { describe, expect, it } from 'vitest'
import { isRecord, readBoundedJson, readSetCookies } from './public-route-utils.js'

describe('W02 shared public route utilities', () => {
  it('recognizes only non-null, non-array records', () => {
    expect(isRecord({ value: true })).toBe(true)
    expect(isRecord(null)).toBe(false)
    expect(isRecord([])).toBe(false)
  })

  it('parses bounded JSON and rejects oversized or malformed bodies', async () => {
    const valid = new Request('https://sso.luckread.com/test', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ identity: 'reader@example.com' }),
    })
    await expect(readBoundedJson(valid, 128)).resolves.toEqual({ identity: 'reader@example.com' })

    const oversized = new Request('https://sso.luckread.com/test', {
      method: 'POST',
      body: JSON.stringify({ value: 'x'.repeat(128) }),
    })
    await expect(readBoundedJson(oversized, 32)).resolves.toBeNull()

    const malformed = new Request('https://sso.luckread.com/test', {
      method: 'POST',
      body: '{',
    })
    await expect(readBoundedJson(malformed, 32)).resolves.toBeNull()
  })

  it('reads upstream Set-Cookie headers without changing their values', () => {
    const headers = new Headers({ 'set-cookie': 'luckread.session=opaque; HttpOnly; Secure' })
    expect(readSetCookies(headers)).toEqual(['luckread.session=opaque; HttpOnly; Secure'])
  })
})
