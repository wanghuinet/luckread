import { describe, expect, it, vi } from 'vitest'
import { readBoundedJson } from '../../src/platform/http/bounded-json.js'

const jsonError = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message } }, { status })

describe('W01 shared bounded JSON reader', () => {
  it('parses a valid JSON body within the configured byte limit', async () => {
    const request = new Request('https://luckread.test/test', { method: 'POST', body: JSON.stringify({ value: 'ok' }) })
    await expect(readBoundedJson(request, 32, jsonError)).resolves.toEqual({ ok: true, value: { value: 'ok' } })
  })

  it('rejects oversized, absent and malformed bodies with route-owned responses', async () => {
    const oversized = new Request('https://luckread.test/test', { method: 'POST', body: JSON.stringify({ value: 'x'.repeat(64) }) })
    const oversizedResult = await readBoundedJson(oversized, 16, jsonError)
    expect(oversizedResult.ok).toBe(false)
    if (oversizedResult.ok === false) {
      expect(oversizedResult.response.status).toBe(400)
      await expect(oversizedResult.response.json()).resolves.toMatchObject({ error: { message: 'Request body is too large' } })
    }

    const absent = new Request('https://luckread.test/test', { method: 'POST' })
    const absentResult = await readBoundedJson(absent, 16, jsonError)
    expect(absentResult.ok).toBe(false)
    if (absentResult.ok === false) await expect(absentResult.response.json()).resolves.toMatchObject({ error: { message: 'A JSON body is required' } })

    const malformed = new Request('https://luckread.test/test', { method: 'POST', body: '{' })
    const malformedResult = await readBoundedJson(malformed, 16, jsonError)
    expect(malformedResult.ok).toBe(false)
    if (malformedResult.ok === false) await expect(malformedResult.response.json()).resolves.toMatchObject({ error: { message: 'A valid JSON body is required' } })
  })

  it('uses the route error factory for every failure', async () => {
    const factory = vi.fn(jsonError)
    const request = new Request('https://luckread.test/test', { method: 'POST', body: '{' })
    await readBoundedJson(request, 16, factory)
    expect(factory).toHaveBeenCalledWith(400, 'VALIDATION_FAILED', 'A valid JSON body is required')
  })
  it('preserves domain-specific error messages for callers with distinct contracts', async () => {
    const oversized = new Request('https://luckread.test/rights', {
      method: 'POST',
      body: JSON.stringify({ value: 'x'.repeat(64) }),
    })
    const result = await readBoundedJson(oversized, 16, jsonError, {
      tooLarge: 'Rights application is too large',
      required: 'A JSON rights application is required',
      invalid: 'A valid JSON rights application is required',
    })
    expect(result.ok).toBe(false)
    if (result.ok === false) {
      await expect(result.response.json()).resolves.toMatchObject({
        error: { message: 'Rights application is too large' },
      })
    }
  })

  it('supports strict content-type and Content-Length validation for subscription routes', async () => {
    const invalidType = new Request('https://luckread.test/subscriptions', {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: '{}',
    })
    const invalidTypeResult = await readBoundedJson(invalidType, 16, jsonError, {
      requireJsonContentType: true,
      contentType: 'A JSON request body is required',
    })
    expect(invalidTypeResult.ok).toBe(false)
    if (invalidTypeResult.ok === false) {
      await expect(invalidTypeResult.response.json()).resolves.toMatchObject({
        error: { message: 'A JSON request body is required' },
      })
    }

    const invalidLength = new Request('https://luckread.test/subscriptions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': 'invalid' },
      body: '{}',
    })
    const invalidLengthResult = await readBoundedJson(invalidLength, 16, jsonError, {
      requireJsonContentType: true,
      strictContentLength: true,
      invalidLength: 'Request body is too large or malformed',
    })
    expect(invalidLengthResult.ok).toBe(false)
    if (invalidLengthResult.ok === false) {
      await expect(invalidLengthResult.response.json()).resolves.toMatchObject({
        error: { message: 'Request body is too large or malformed' },
      })
    }
  })

})
