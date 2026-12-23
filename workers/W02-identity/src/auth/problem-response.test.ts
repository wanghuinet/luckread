import { describe, expect, it } from 'vitest'
import { createProblemResponse } from './problem-response.js'

describe('W02 RFC 9457 problem responses', () => {
  it('emits stable code, matching HTTP status, safe detail and retry guidance', async () => {
    const response = createProblemResponse({
      code: 'RATE_LIMITED',
      status: 429,
      detail: 'registration temporarily limited',
      instance: '/api/v1/auth/register?email=private@example.test',
      headers: { 'retry-after': '60' },
    })
    expect(response.status).toBe(429)
    expect(response.headers.get('content-type')).toContain('application/problem+json')
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('retry-after')).toBe('60')
    await expect(response.json()).resolves.toEqual({
      type: 'https://luckread.com/problems/rate-limited',
      title: 'Too many requests',
      status: 429,
      detail: 'registration temporarily limited',
      instance: '/api/v1/auth/register',
      code: 'RATE_LIMITED',
      retryable: true,
    })
  })

  it('does not reflect unknown codes, unsafe instances, or arbitrary headers', async () => {
    const response = createProblemResponse({
      code: 'database password leaked',
      status: 503,
      detail: 'safe detail',
      instance: 'https://luckread-w02.internal/private?token=secret',
      headers: { 'x-debug': 'secret', 'retry-after': '1; injected' },
    })
    expect(response.status).toBe(503)
    expect(response.headers.get('x-debug')).toBeNull()
    expect(response.headers.get('retry-after')).toBeNull()
    await expect(response.json()).resolves.toMatchObject({
      type: 'https://luckread.com/problems/service-unavailable',
      code: 'SERVICE_UNAVAILABLE',
      instance: '/',
      retryable: true,
    })
  })

  it('marks in-progress registration retryable but not idempotency payload conflicts', async () => {
    const inProgress = createProblemResponse({
      code: 'REGISTRATION_IN_PROGRESS', status: 409, instance: '/api/v1/auth/register',
    })
    const conflict = createProblemResponse({
      code: 'IDEMPOTENCY_KEY_REUSE_CONFLICT', status: 422, instance: '/api/v1/auth/register',
    })
    await expect(inProgress.json()).resolves.toMatchObject({ retryable: true })
    await expect(conflict.json()).resolves.toMatchObject({ retryable: false })
  })
})
