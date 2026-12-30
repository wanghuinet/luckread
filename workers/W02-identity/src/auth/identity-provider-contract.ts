/** LuckRead-owned identity provider contract. No upstream provider types are exposed here. */
export interface RateLimitBinding {
  limit(input: { key: string }): Promise<{ success: boolean }>
}

export interface IdentityProviderEnv {
  W02_DATABASE_DRIVER?: string
  HYPERDRIVE?: { connectionString: string }
  RESEND_API_KEY?: string
  /** Svix signing secret for Resend delivery/suppression webhook verification. */
  RESEND_WEBHOOK_SECRET?: string
  AUTH_EMAIL_FROM?: string
  /** W02-owned AUTH-001 HMAC key; value is never logged or persisted. */
  REGISTRATION_FINGERPRINT_KEY_K1?: string
  /** W02-only Turnstile Siteverify secret; never exposed to public clients. */
  TURNSTILE_SECRET_KEY?: string
  /** Explicit local-only compatibility switch for Cloudflare's published dummy Turnstile credentials. */
  TURNSTILE_TEST_MODE?: string
  /** Explicit, approved W02-wide admission caps; missing values fail closed. */
  REGISTRATION_GLOBAL_BUDGET_POLICY_VERSION?: string
  REGISTRATION_GLOBAL_BUDGET_PER_MINUTE?: string
  REGISTRATION_GLOBAL_BUDGET_PER_HOUR?: string
  REGISTRATION_GLOBAL_BUDGET_PER_DAY?: string
  CLOUDFLARE_ENV?: string
  W02_PUBLIC_BASE_URL?: string
  W02_INTERNAL_BASE_URL?: string
  W02_AUTH_BASE_URL?: string
  W02_APP_BASE_URL?: string
  W02_COOKIE_DOMAIN?: string
  W02_TRUSTED_ORIGINS?: string
  AUTH_SESSION_READ_LIMITER?: RateLimitBinding
  AUTH_SESSION_WRITE_LIMITER?: RateLimitBinding
  /** Dedicated W02 registration abuse budget; never shared with session writes. */
  AUTH_REGISTRATION_LIMITER?: RateLimitBinding
}

export type IdentitySession = {
  user: {
    id: string
    email?: string
    emailVerified?: boolean
    accountState?: string | null
    accountStateVersion?: number | null
  }
  session: {
    id: string
    expiresAt: Date | string
  }
}

export type IdentitySessionReadOptions = {
  /** Bypass provider cookie cache and automatic refresh for security-sensitive reads. */
  fresh?: boolean
}

export interface IdentityProvider {
  handleRequest(request: Request): Promise<Response>
  getSession(headers: Headers, options?: IdentitySessionReadOptions): Promise<IdentitySession | null>
  /** Server-only Better Auth password verification bound to the current session. */
  verifyPassword(headers: Headers, password: string): Promise<void>
  getSessionTokenCookieName(): Promise<string>
  isTrustedOrigin(origin: string): Promise<boolean>
}
