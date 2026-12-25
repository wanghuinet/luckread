import { describe, expect, it } from 'vitest'
import { readBoundedJsonBody } from './bounded-json.js'

describe('W07 shared bounded JSON body decoder', () => {
  it('parses valid JSON and reports absent, oversized and malformed bodies distinctly', async () => {
    const valid = new Request('https://w07.internal/test', { method: 'POST', body: JSON.stringify({ value: true }) })
    await expect(readBoundedJsonBody(valid, 64)).resolves.toEqual({ ok: true, value: { value: true } })

    const absent = new Request('https://w07.internal/test', { method: 'POST' })
    await expect(readBoundedJsonBody(absent, 64)).resolves.toEqual({ ok: false, reason: 'missing_body' })

    const oversized = new Request('https://w07.internal/test', { method: 'POST', body: JSON.stringify({ value: 'x'.repeat(64) }) })
    await expect(readBoundedJsonBody(oversized, 16)).resolves.toEqual({ ok: false, reason: 'too_large' })

    const malformed = new Request('https://w07.internal/test', { method: 'POST', body: '{' })
    await expect(readBoundedJsonBody(malformed, 16)).resolves.toEqual({ ok: false, reason: 'invalid_json' })
  })

  it('preserves the PAY-007 non-fatal UTF-8 decoding behavior when explicitly requested', async () => {
    const body = new Uint8Array([0x7b, 0x22, 0x78, 0x22, 0x3a, 0x22, 0xff, 0x22, 0x7d])
    const request = new Request('https://w07.internal/test', { method: 'POST', body })
    await expect(readBoundedJsonBody(request, 64, { fatalUtf8: false })).resolves.toEqual({
      ok: true,
      value: { x: '\uFFFD' },
    })
  })
  it('rejects invalid UTF-8 by default for order and revenue request bodies', async () => {
    const body = new Uint8Array([0x7b, 0x22, 0x78, 0x22, 0x3a, 0x22, 0xff, 0x22, 0x7d])
    const request = new Request('https://w07.internal/test', { method: 'POST', body })
    await expect(readBoundedJsonBody(request, 64)).resolves.toEqual({ ok: false, reason: 'invalid_json' })
  })

})
