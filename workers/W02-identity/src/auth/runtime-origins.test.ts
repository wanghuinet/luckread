import { describe, expect, it } from 'vitest'
import { getW02RuntimeUrls } from './runtime-origins.js'

describe('W02 runtime origin isolation', () => {
  it('keeps the production origin contract immutable', () => {
    expect(getW02RuntimeUrls({ CLOUDFLARE_ENV: 'production' })).toMatchObject({
      publicBaseUrl: 'https://sso.luckread.com',
      internalBaseUrl: 'https://luckread-w02.internal',
      authBaseUrl: 'https://luckread.com',
      appBaseUrl: 'https://luckread.com',
      cookieDomain: '.luckread.com',
    })
  })

  it('rejects unknown runtime labels instead of silently inheriting production origins', () => {
    expect(() => getW02RuntimeUrls({ CLOUDFLARE_ENV: 'stagng' }))
      .toThrow('W02_RUNTIME_ENVIRONMENT_INVALID')
  })

  it('requires a complete isolated staging origin and cookie contract', () => {
    expect(() => getW02RuntimeUrls({ CLOUDFLARE_ENV: 'staging' }))
      .toThrow('W02_STAGING_RUNTIME_CONFIG_INCOMPLETE')
    expect(getW02RuntimeUrls({
      CLOUDFLARE_ENV: 'staging',
      W02_PUBLIC_BASE_URL: 'https://sso.staging.luckread.com',
      W02_INTERNAL_BASE_URL: 'https://luckread-w02-staging.internal',
      W02_AUTH_BASE_URL: 'https://staging.luckread.com',
      W02_APP_BASE_URL: 'https://staging.luckread.com',
      W02_COOKIE_DOMAIN: '.staging.luckread.com',
      W02_TRUSTED_ORIGINS: 'https://staging.luckread.com,https://sso.staging.luckread.com',
    })).toMatchObject({
      publicHost: 'sso.staging.luckread.com',
      internalHost: 'luckread-w02-staging.internal',
      cookieDomain: '.staging.luckread.com',
    })
  })

  it('rejects production origins and production cookie scope in staging', () => {
    const base = {
      CLOUDFLARE_ENV: 'staging',
      W02_PUBLIC_BASE_URL: 'https://sso.staging.luckread.com',
      W02_INTERNAL_BASE_URL: 'https://luckread-w02-staging.internal',
      W02_AUTH_BASE_URL: 'https://staging.luckread.com',
      W02_APP_BASE_URL: 'https://staging.luckread.com',
      W02_COOKIE_DOMAIN: '.staging.luckread.com',
      W02_TRUSTED_ORIGINS: 'https://staging.luckread.com,https://sso.luckread.com',
    }
    expect(() => getW02RuntimeUrls(base)).toThrow('W02_STAGING_PRODUCTION_ORIGIN_FORBIDDEN')
    expect(() => getW02RuntimeUrls({ ...base, W02_TRUSTED_ORIGINS: 'http://evil.example' }))
      .toThrow('W02_STAGING_RUNTIME_CONFIG_INVALID')
  })
})
