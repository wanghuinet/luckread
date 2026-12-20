import type { IdentityProviderEnv, RateLimitBinding } from './identity-provider-contract.js'

export type BetterAuthRateLimitRule = { window: number; max: number }
export type BetterAuthRateLimitDecision = {
  allowed: boolean
  retryAfter: number | null
}

type MemoryEntry = {
  count: number
  lastRequest: number
  expiresAt: number
}

const READ_ONLY_AUTH_PATHS = new Set([
  '/get-session',
  '/list-sessions',
  '/get-access-token',
  '/list-accounts',
  '/get-account-info',
])

const MAX_MEMORY_ENTRIES = 100_000
const EDGE_WINDOW_SECONDS = 60

function pathFromBetterAuthKey(key: string): string {
  const separator = key.lastIndexOf('|')
  return separator >= 0 ? key.slice(separator + 1) : ''
}

function selectLimiter(env: IdentityProviderEnv, path: string): RateLimitBinding | undefined {
  return READ_ONLY_AUTH_PATHS.has(path)
    ? env.AUTH_SESSION_READ_LIMITER
    : env.AUTH_SESSION_WRITE_LIMITER
}

/**
 * Compose Better Auth's route-specific rolling-window rule with LuckRead's
 * existing Cloudflare rate-limit bindings. The binding adds a per-IP/path
 * edge ceiling across isolates; the bounded in-isolate map preserves the
 * stricter Better Auth rule. Neither layer is represented as a global counter.
 */
export function createBetterAuthRateLimitStorage(env: IdentityProviderEnv) {
  const memory = new Map<string, MemoryEntry>()

  const prune = (now: number) => {
    for (const [key, entry] of memory) {
      if (now >= entry.expiresAt) memory.delete(key)
    }
    if (memory.size <= MAX_MEMORY_ENTRIES) return
    const overflow = memory.size - MAX_MEMORY_ENTRIES
    let removed = 0
    for (const key of memory.keys()) {
      memory.delete(key)
      if (++removed >= overflow) break
    }
  }

  return {
    async consume(key: string, rule: BetterAuthRateLimitRule): Promise<BetterAuthRateLimitDecision> {
      const path = pathFromBetterAuthKey(key)
      const limiter = selectLimiter(env, path)
      if (!limiter) return { allowed: false, retryAfter: EDGE_WINDOW_SECONDS }

      let edgeResult: { success: boolean }
      try {
        edgeResult = await limiter.limit({ key: `better-auth-rate-limit:v1:${key}` })
      } catch {
        return { allowed: false, retryAfter: EDGE_WINDOW_SECONDS }
      }
      if (!edgeResult || edgeResult.success !== true) {
        return { allowed: false, retryAfter: EDGE_WINDOW_SECONDS }
      }

      const now = Date.now()
      const windowMs = rule.window * 1000
      prune(now)
      const current = memory.get(key)
      if (!current || now - current.lastRequest >= windowMs) {
        memory.delete(key)
        memory.set(key, {
          count: 1,
          lastRequest: now,
          expiresAt: now + windowMs,
        })
        return { allowed: true, retryAfter: null }
      }

      if (current.count >= rule.max) {
        return {
          allowed: false,
          retryAfter: Math.max(1, Math.ceil((current.lastRequest + windowMs - now) / 1000)),
        }
      }

      memory.delete(key)
      memory.set(key, {
        count: current.count + 1,
        lastRequest: now,
        expiresAt: now + windowMs,
      })
      return { allowed: true, retryAfter: null }
    },
  }
}
