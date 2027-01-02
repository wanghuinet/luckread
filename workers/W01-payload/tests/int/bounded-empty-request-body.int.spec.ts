import { describe, expect, it } from 'vitest'
import { isEmptyRequestBody } from '../../src/lib/bounded-request-body.js'

describe('isEmptyRequestBody', () => {
  it('accepts a request with no body', async () => {
    const request = new Request('https://luckread.test/bodyless', { method: 'POST' })
    await expect(isEmptyRequestBody(request)).resolves.toBe(true)
  })

  it('rejects a declared non-empty or malformed content length without reading', async () => {
    const nonEmpty = new Request('https://luckread.test/bodyless', {
      method: 'POST',
      headers: { 'content-length': '1' },
    })
    const malformed = new Request('https://luckread.test/bodyless', {
      method: 'POST',
      headers: { 'content-length': 'invalid' },
    })
    await expect(isEmptyRequestBody(nonEmpty)).resolves.toBe(false)
    await expect(isEmptyRequestBody(malformed)).resolves.toBe(false)
  })

  it('cancels a non-empty streaming body after the first chunk', async () => {
    let cancelled = false
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('unexpected'))
      },
      cancel() {
        cancelled = true
      },
    })
    const request = new Request('https://luckread.test/bodyless', {
      method: 'POST',
      body: stream,
      duplex: 'half',
    } as RequestInit & { duplex: 'half' })
    await expect(isEmptyRequestBody(request)).resolves.toBe(false)
    expect(cancelled).toBe(true)
  })
})
