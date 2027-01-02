import { describe, expect, it } from 'vitest'

import { readBoundedJsonBody } from './bounded-request-body'

describe('readBoundedJsonBody', () => {
  it('parses valid JSON within the byte budget', async () => {
    const request = new Request('https://luckread.com/api', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ body: 'hello' }),
    })
    await expect(readBoundedJsonBody(request, 1024)).resolves.toEqual({
      ok: true,
      value: { body: 'hello' },
    })
  })

  it('rejects a declared oversized body before reading it', async () => {
    const request = new Request('https://luckread.com/api', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': '16385' },
      body: null,
    })
    await expect(readBoundedJsonBody(request, 16 * 1024)).resolves.toEqual({
      ok: false,
      status: 413,
      code: 'PAYLOAD_TOO_LARGE',
    })
  })

  it('rejects streamed bodies that exceed the byte budget without buffering the rest', async () => {
    let cancelled = false
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(10))
        controller.enqueue(new Uint8Array(10))
      },
      cancel() { cancelled = true },
    })
    const request = new Request('https://luckread.com/api', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
    })
    await expect(readBoundedJsonBody(request, 16)).resolves.toEqual({
      ok: false,
      status: 413,
      code: 'PAYLOAD_TOO_LARGE',
    })
    expect(cancelled).toBe(true)
  })

  it('rejects unsupported content types and malformed JSON', async () => {
    const text = new Request('https://luckread.com/api', {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: '{}',
    })
    await expect(readBoundedJsonBody(text, 1024)).resolves.toMatchObject({
      ok: false,
      status: 422,
      code: 'VALIDATION_FAILED',
    })
    const malformed = new Request('https://luckread.com/api', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{',
    })
    await expect(readBoundedJsonBody(malformed, 1024)).resolves.toMatchObject({
      ok: false,
      status: 422,
      code: 'VALIDATION_FAILED',
    })
  })
})
