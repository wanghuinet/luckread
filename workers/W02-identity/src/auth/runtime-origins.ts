export interface W02RuntimeEnv {
  CLOUDFLARE_ENV?: string
  W02_PUBLIC_BASE_URL?: string
  W02_INTERNAL_BASE_URL?: string
  W02_AUTH_BASE_URL?: string
  W02_APP_BASE_URL?: string
  W02_COOKIE_DOMAIN?: string
  W02_TRUSTED_ORIGINS?: string
}

export interface W02RuntimeUrls {
  publicBaseUrl: string
  publicHost: string
  internalBaseUrl: string
  internalHost: string
  authBaseUrl: string
  appBaseUrl: string
  cookieDomain: string
  trustedOrigins: string[]
}

const PRODUCTION = {
  publicBaseUrl: 'https://sso.luckread.com',
  internalBaseUrl: 'https://luckread-w02.internal',
  authBaseUrl: 'https://luckread.com',
  appBaseUrl: 'https://luckread.com',
  cookieDomain: '.luckread.com',
  trustedOrigins: [
    'https://luckread-w02.internal',
    'https://luckread.com',
    'https://www.luckread.com',
    'https://mp.luckread.com',
    'https://sso.luckread.com',
  ],
}

function httpsOrigin(value: string | undefined, key: string): URL {
  if (!value) throw new Error('W02_STAGING_RUNTIME_CONFIG_INCOMPLETE')
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    throw new Error('W02_STAGING_RUNTIME_CONFIG_INVALID')
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password ||
      parsed.pathname !== '/' || parsed.search || parsed.hash || parsed.port) {
    throw new Error('W02_STAGING_RUNTIME_CONFIG_INVALID')
  }
  if (key === 'W02_INTERNAL_BASE_URL' && !parsed.hostname.endsWith('.internal')) {
    throw new Error('W02_STAGING_INTERNAL_HOST_INVALID')
  }
  return parsed
}

/**
 * Production retains its canonical, immutable host contract. Staging must
 * supply every endpoint explicitly so it cannot silently inherit production
 * identity URLs, cookie scope, or trusted origins.
 */
export function getW02RuntimeUrls(env: W02RuntimeEnv): W02RuntimeUrls {
  const environment = env.CLOUDFLARE_ENV?.trim().toLowerCase() || 'production'
  if (environment !== 'production' && environment !== 'development' && environment !== 'staging') {
    throw new Error('W02_RUNTIME_ENVIRONMENT_INVALID')
  }
  if (environment !== 'staging') {
    const localOrigins = environment === 'development'
      ? ['http://127.0.0.1:8787', 'http://localhost:8787']
      : []
    return {
      ...PRODUCTION,
      publicHost: new URL(PRODUCTION.publicBaseUrl).hostname,
      internalHost: new URL(PRODUCTION.internalBaseUrl).hostname,
      trustedOrigins: [...PRODUCTION.trustedOrigins, ...localOrigins],
    }
  }

  const publicUrl = httpsOrigin(env.W02_PUBLIC_BASE_URL, 'W02_PUBLIC_BASE_URL')
  const internalUrl = httpsOrigin(env.W02_INTERNAL_BASE_URL, 'W02_INTERNAL_BASE_URL')
  const authUrl = httpsOrigin(env.W02_AUTH_BASE_URL, 'W02_AUTH_BASE_URL')
  const appUrl = httpsOrigin(env.W02_APP_BASE_URL, 'W02_APP_BASE_URL')
  const cookieDomain = env.W02_COOKIE_DOMAIN?.trim()
  const cookieSuffix = cookieDomain?.replace(/^\./, '')
  const isCookieScopedHost = (hostname: string) => Boolean(cookieSuffix &&
    (hostname === cookieSuffix || hostname.endsWith(`.${cookieSuffix}`)))
  if (!cookieDomain || !/^\.[a-z0-9]+(?:[.-][a-z0-9]+)*$/.test(cookieDomain) ||
      !isCookieScopedHost(authUrl.hostname) ||
      !isCookieScopedHost(appUrl.hostname) ||
      !isCookieScopedHost(publicUrl.hostname)) {
    throw new Error('W02_STAGING_COOKIE_DOMAIN_INVALID')
  }

  const trustedOrigins = (env.W02_TRUSTED_ORIGINS || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
  if (trustedOrigins.length === 0) throw new Error('W02_STAGING_TRUSTED_ORIGINS_REQUIRED')
  const normalizedOrigins = trustedOrigins.map((value) => httpsOrigin(value, 'W02_TRUSTED_ORIGINS').origin)
  const forbiddenProductionHosts = new Set(['luckread.com', 'www.luckread.com', 'mp.luckread.com', 'sso.luckread.com'])
  if (normalizedOrigins.some((origin) => forbiddenProductionHosts.has(new URL(origin).hostname))) {
    throw new Error('W02_STAGING_PRODUCTION_ORIGIN_FORBIDDEN')
  }
  if (normalizedOrigins.some((origin) => !isCookieScopedHost(new URL(origin).hostname))) {
    throw new Error('W02_STAGING_TRUSTED_ORIGIN_OUTSIDE_COOKIE_SCOPE')
  }

  return {
    publicBaseUrl: publicUrl.origin,
    publicHost: publicUrl.hostname,
    internalBaseUrl: internalUrl.origin,
    internalHost: internalUrl.hostname,
    authBaseUrl: authUrl.origin,
    appBaseUrl: appUrl.origin,
    cookieDomain,
    trustedOrigins: [...new Set([internalUrl.origin, publicUrl.origin, authUrl.origin, appUrl.origin, ...normalizedOrigins])],
  }
}
