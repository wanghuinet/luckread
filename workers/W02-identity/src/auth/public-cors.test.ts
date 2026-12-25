import { describe, expect, it } from 'vitest'
import { withCredentialedCors } from './public-cors.js'

describe('W02 public identity credentialed CORS', () => {
  it('allows credentials only for the already-validated exact origin', async () => {
    const response = withCredentialedCors(
      new Response('ok', { status: 202, headers: { 'cache-control': 'no-store' } }),
      'https://luckread.com',
    )
    expect(response.headers.get('access-control-allow-origin')).toBe('https://luckread.com')
    expect(response.headers.get('access-control-allow-credentials')).toBe('true')
    expect(response.headers.get('vary')).toBe('Origin')
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.text()).toBe('ok')
  })

  it('does not emit permissive CORS headers when no Origin is present', () => {
    const response = withCredentialedCors(new Response(null, { status: 204 }), null, ['X-LuckRead-Session-Token'])
    expect(response.headers.get('access-control-allow-origin')).toBeNull()
    expect(response.headers.get('access-control-allow-credentials')).toBeNull()
    expect(response.headers.get('access-control-expose-headers')).toBeNull()
  })
  it('exposes only explicitly selected response headers', () => {
    const response = withCredentialedCors(
      new Response(null, { status: 204 }),
      'https://luckread.com',
      ['X-LuckRead-Session-Token'],
    )
    expect(response.headers.get('access-control-expose-headers')).toBe('X-LuckRead-Session-Token')
  })

})
