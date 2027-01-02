
export type TranslationBudgetClient = Readonly<{
  query<T = Record<string, unknown>>(text: string, values?: unknown[]): Promise<{ rows: T[]; rowCount?: number | null }>
  release(error?: Error | boolean): void
}>
export type TranslationBudgetPool = Readonly<{ connect(): Promise<TranslationBudgetClient> }>

export type TranslationBudgetLease = Readonly<{
  requestId: string
  principalUserId: string
  usageDay: string
  reservedCalls: number
}>

export type TranslationBudgetStore = Readonly<{
  checkIdempotency(input: Readonly<{ principalUserId: string; idempotencyKey: string; requestFingerprint: string }>, session?: TranslationBudgetClient): Promise<void>
  reserve(input: Readonly<{
    principalUserId: string
    idempotencyKey: string
    requestFingerprint: string
    requestedCalls: number
  }>, session?: TranslationBudgetClient): Promise<TranslationBudgetLease>
  settle(lease: TranslationBudgetLease, startedCalls: number, session?: TranslationBudgetClient, uncertain?: boolean): Promise<void>
}>

type PolicyRow = {
  global_daily_calls: number
  user_daily_calls: number
  global_concurrency: number
  user_concurrency: number
  max_calls_per_request: number
  lease_seconds: number
}

const HARD_POLICY_CEILINGS = Object.freeze({
  globalDailyCalls: 1000,
  userDailyCalls: 50,
  globalConcurrency: 2,
  userConcurrency: 1,
  maxCallsPerRequest: 42,
  leaseSeconds: 3600,
})

const sha256 = async (value: string): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

const dayFromDatabase = (value: unknown): string => {
  const day = String(value)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error('W03_TRANSLATION_BUDGET_DAY_INVALID')
  return day
}

const ensureUsageRow = async (
  client: TranslationBudgetClient,
  day: string,
  scopeType: 'GLOBAL' | 'USER',
  scopeId: string,
): Promise<void> => {
  await client.query(
    'INSERT INTO content_translation_budget_daily_usage ' +
      '(usage_day, scope_type, scope_id, used_calls, reserved_calls, updated_at) ' +
      'VALUES ($1::date, $2, $3, 0, 0, now()) ON CONFLICT DO NOTHING',
    [day, scopeType, scopeId],
  )
}

export function createPostgresTranslationBudgetStore(
  pool: TranslationBudgetPool,
): TranslationBudgetStore {
  return {
    async checkIdempotency(input, session) {
      if (!input.principalUserId.trim() || !input.idempotencyKey.trim() ||
          !/^[0-9a-f]{64}$/.test(input.requestFingerprint)) {
        throw new Error('W03_TRANSLATION_BUDGET_REQUEST_INVALID')
      }
      try {
        const keyHash = await sha256(input.idempotencyKey)
        const result = session ?? await pool.connect()
        try {
          const existing = await result.query<{ request_fingerprint: string }>(
            'SELECT request_fingerprint FROM content_translation_budget_requests ' +
            'WHERE principal_user_id = $1 AND idempotency_key_hash = $2',
            [input.principalUserId, keyHash],
          )
          if (existing.rows[0] && existing.rows[0].request_fingerprint !== input.requestFingerprint) {
            throw new Error('W03_TRANSLATION_IDEMPOTENCY_KEY_REUSED')
          }
        } finally {
          if (!session) result.release()
        }
      } catch (error) {
        if (error instanceof Error && error.message === 'W03_TRANSLATION_IDEMPOTENCY_KEY_REUSED') throw error
        throw new Error('W03_TRANSLATION_BUDGET_UNAVAILABLE')
      }
    },
    async reserve(input, session) {
      if (!input.principalUserId.trim() || !input.idempotencyKey.trim() ||
          !/^[0-9a-f]{64}$/.test(input.requestFingerprint) ||
          !Number.isSafeInteger(input.requestedCalls) || input.requestedCalls < 1 ||
          input.requestedCalls > HARD_POLICY_CEILINGS.maxCallsPerRequest) {
        throw new Error('W03_TRANSLATION_BUDGET_REQUEST_INVALID')
      }
      const client = session ?? await pool.connect()
      let open = false
      try {
        await client.query('BEGIN')
        open = true
        const policyResult = await client.query<PolicyRow>(
          "SELECT global_daily_calls, user_daily_calls, global_concurrency, user_concurrency, " +
          "max_calls_per_request, lease_seconds FROM content_translation_budget_policy " +
          "WHERE policy_key = 'workers-ai-m2m100.v1' FOR UPDATE",
        )
        const policy = policyResult.rows[0]
        if (!policy) throw new Error('W03_TRANSLATION_BUDGET_POLICY_UNAVAILABLE')
        const policyValues = [
          Number(policy.global_daily_calls), Number(policy.user_daily_calls),
          Number(policy.global_concurrency), Number(policy.user_concurrency),
          Number(policy.max_calls_per_request), Number(policy.lease_seconds),
        ]
        if (policyValues.some((value) => !Number.isSafeInteger(value) || value < 1) ||
            policyValues[0]! > HARD_POLICY_CEILINGS.globalDailyCalls ||
            policyValues[1]! > HARD_POLICY_CEILINGS.userDailyCalls ||
            policyValues[2]! > HARD_POLICY_CEILINGS.globalConcurrency ||
            policyValues[3]! > HARD_POLICY_CEILINGS.userConcurrency ||
            policyValues[4]! > HARD_POLICY_CEILINGS.maxCallsPerRequest ||
            policyValues[5]! < 1200 || policyValues[5]! > HARD_POLICY_CEILINGS.leaseSeconds) {
          throw new Error('W03_TRANSLATION_BUDGET_POLICY_INVALID')
        }
        const clock = await client.query<{ usage_day: string }>(
          "SELECT (now() AT TIME ZONE 'UTC')::date::text AS usage_day",
        )
        const day = dayFromDatabase(clock.rows[0]?.usage_day)
        const keyHash = await sha256(input.idempotencyKey)
        const requestId = crypto.randomUUID()

        await ensureUsageRow(client, day, 'GLOBAL', 'global')
        await ensureUsageRow(client, day, 'USER', input.principalUserId)
        const globalUsage = await client.query<{ used_calls: number; reserved_calls: number }>(
          "SELECT used_calls, reserved_calls FROM content_translation_budget_daily_usage " +
          "WHERE usage_day = $1::date AND scope_type = 'GLOBAL' AND scope_id = 'global' FOR UPDATE",
          [day],
        )
        const userUsage = await client.query<{ used_calls: number; reserved_calls: number }>(
          "SELECT used_calls, reserved_calls FROM content_translation_budget_daily_usage " +
          "WHERE usage_day = $1::date AND scope_type = 'USER' AND scope_id = $2 FOR UPDATE",
          [day, input.principalUserId],
        )
        const existing = await client.query<{ request_fingerprint: string; state: string }>(
          'SELECT request_fingerprint, state FROM content_translation_budget_requests ' +
          'WHERE principal_user_id = $1 AND idempotency_key_hash = $2',
          [input.principalUserId, keyHash],
        )
        if (existing.rows[0]) {
          if (existing.rows[0].request_fingerprint !== input.requestFingerprint) {
            throw new Error('W03_TRANSLATION_IDEMPOTENCY_KEY_REUSED')
          }
          throw new Error('W03_TRANSLATION_IDEMPOTENCY_REPLAY')
        }

        const activeIdentity = await client.query<{ request_id: string }>(
          "SELECT request_id FROM content_translation_budget_requests " +
          "WHERE request_fingerprint = $1 AND state IN ('RESERVED', 'UNCERTAIN') " +
          "AND lease_expires_at > now() LIMIT 1",
          [input.requestFingerprint],
        )
        if (activeIdentity.rows[0]) {
          throw new Error('W03_TRANSLATION_IDENTITY_IN_PROGRESS')
        }
        const activeGlobal = await client.query<{ count: string }>(
          "SELECT count(*)::text AS count FROM content_translation_budget_requests " +
          "WHERE state IN ('RESERVED', 'UNCERTAIN') AND lease_expires_at > now()",
        )
        const activeUser = await client.query<{ count: string }>(
          "SELECT count(*)::text AS count FROM content_translation_budget_requests " +
          "WHERE state IN ('RESERVED', 'UNCERTAIN') AND lease_expires_at > now() AND principal_user_id = $1",
          [input.principalUserId],
        )
        const global = globalUsage.rows[0]
        const user = userUsage.rows[0]
        const reserved = Number(input.requestedCalls)
        if (reserved > Number(policy.max_calls_per_request)) {
          throw new Error('W03_TRANSLATION_BUDGET_POLICY_INVALID')
        }
        if (!global || !user || !Number.isSafeInteger(reserved) || reserved < 1 ||
            Number(global.used_calls) + Number(global.reserved_calls) + reserved > Number(policy.global_daily_calls) ||
            Number(user.used_calls) + Number(user.reserved_calls) + reserved > Number(policy.user_daily_calls)) {
          throw new Error('W03_TRANSLATION_BUDGET_EXHAUSTED')
        }
        if (Number(activeGlobal.rows[0]?.count ?? 0) >= Number(policy.global_concurrency) ||
            Number(activeUser.rows[0]?.count ?? 0) >= Number(policy.user_concurrency)) {
          throw new Error('W03_TRANSLATION_CONCURRENCY_LIMIT')
        }

        const globalReserved = await client.query(
          "UPDATE content_translation_budget_daily_usage SET reserved_calls = reserved_calls + $4, updated_at = now() " +
          "WHERE usage_day = $1::date AND scope_type = $2 AND scope_id = $3",
          [day, 'GLOBAL', 'global', reserved],
        )
        const userReserved = await client.query(
          "UPDATE content_translation_budget_daily_usage SET reserved_calls = reserved_calls + $3, updated_at = now() " +
          "WHERE usage_day = $1::date AND scope_type = 'USER' AND scope_id = $2",
          [day, input.principalUserId, reserved],
        )
        if (globalReserved.rowCount !== 1 || userReserved.rowCount !== 1) {
          throw new Error('W03_TRANSLATION_BUDGET_RESERVATION_CONFLICT')
        }
        await client.query(
          "INSERT INTO content_translation_budget_requests " +
          "(request_id, principal_user_id, idempotency_key_hash, request_fingerprint, usage_day, " +
          "reserved_calls, started_calls, state, lease_expires_at, created_at, updated_at) " +
          "VALUES ($1, $2, $3, $4, $5::date, $6, 0, 'RESERVED', now() + ($7::text || ' seconds')::interval, now(), now())",
          [requestId, input.principalUserId, keyHash, input.requestFingerprint, day, reserved, Number(policy.lease_seconds)],
        )
        await client.query('COMMIT')
        open = false
        return { requestId, principalUserId: input.principalUserId, usageDay: day, reservedCalls: reserved }
      } catch (error) {
        if (open) {
          try { await client.query('ROLLBACK') } catch {}
        }
        if (error instanceof Error && error.message.startsWith('W03_TRANSLATION_')) throw error
        throw new Error('W03_TRANSLATION_BUDGET_UNAVAILABLE')
      } finally {
        if (!session) client.release()
      }
    },

    async settle(lease, startedCalls, session, uncertain = false) {
      if (!Number.isSafeInteger(startedCalls) || startedCalls < 0 || startedCalls > lease.reservedCalls) {
        throw new Error('W03_TRANSLATION_BUDGET_SETTLEMENT_INVALID')
      }
      const client = session ?? await pool.connect()
      let open = false
      try {
        await client.query('BEGIN')
        open = true
        await ensureUsageRow(client, lease.usageDay, 'GLOBAL', 'global')
        await ensureUsageRow(client, lease.usageDay, 'USER', lease.principalUserId)
        await client.query(
          "SELECT usage_day FROM content_translation_budget_daily_usage WHERE usage_day = $1::date " +
          "AND scope_type = 'GLOBAL' AND scope_id = 'global' FOR UPDATE",
          [lease.usageDay],
        )
        await client.query(
          "SELECT usage_day FROM content_translation_budget_daily_usage WHERE usage_day = $1::date " +
          "AND scope_type = 'USER' AND scope_id = $2 FOR UPDATE",
          [lease.usageDay, lease.principalUserId],
        )
        const request = await client.query<{ principal_user_id: string; usage_day: string; reserved_calls: number; state: string }>(
          'SELECT principal_user_id, usage_day::text, reserved_calls, state FROM content_translation_budget_requests ' +
          'WHERE request_id = $1 FOR UPDATE',
          [lease.requestId],
        )
        const row = request.rows[0]
        if (!row || row.state !== 'RESERVED' || row.principal_user_id !== lease.principalUserId ||
            dayFromDatabase(row.usage_day) !== lease.usageDay || Number(row.reserved_calls) !== lease.reservedCalls) {
          throw new Error('W03_TRANSLATION_BUDGET_SETTLEMENT_CONFLICT')
        }
        if (uncertain) {
          const marked = await client.query(
            "UPDATE content_translation_budget_requests SET started_calls = $2, state = 'UNCERTAIN', " +
            "updated_at = now() WHERE request_id = $1 AND state = 'RESERVED'",
            [lease.requestId, startedCalls],
          )
          if (marked.rowCount !== 1) throw new Error('W03_TRANSLATION_BUDGET_SETTLEMENT_CONFLICT')
        } else {
          const globalSettled = await client.query(
            "UPDATE content_translation_budget_daily_usage SET reserved_calls = reserved_calls - $4, " +
            "used_calls = used_calls + $5, updated_at = now() " +
            "WHERE usage_day = $1::date AND scope_type = $2 AND scope_id = $3 AND reserved_calls >= $4",
            [lease.usageDay, 'GLOBAL', 'global', lease.reservedCalls, startedCalls],
          )
          const userSettled = await client.query(
            "UPDATE content_translation_budget_daily_usage SET reserved_calls = reserved_calls - $3, " +
            "used_calls = used_calls + $4, updated_at = now() " +
            "WHERE usage_day = $1::date AND scope_type = 'USER' AND scope_id = $2 AND reserved_calls >= $3",
            [lease.usageDay, lease.principalUserId, lease.reservedCalls, startedCalls],
          )
          const requestSettled = await client.query(
            "UPDATE content_translation_budget_requests SET started_calls = $2, state = 'COMMITTED', " +
            "updated_at = now() WHERE request_id = $1 AND state = 'RESERVED'",
            [lease.requestId, startedCalls],
          )
          if (globalSettled.rowCount !== 1 || userSettled.rowCount !== 1 || requestSettled.rowCount !== 1) {
            throw new Error('W03_TRANSLATION_BUDGET_SETTLEMENT_CONFLICT')
          }
        }
        await client.query('COMMIT')
        open = false
      } catch (error) {
        if (open) {
          try { await client.query('ROLLBACK') } catch {}
        }
        if (error instanceof Error && error.message.startsWith('W03_TRANSLATION_')) throw error
        throw new Error('W03_TRANSLATION_BUDGET_SETTLEMENT_UNAVAILABLE')
      } finally {
        if (!session) client.release()
      }
    },
  }
}
