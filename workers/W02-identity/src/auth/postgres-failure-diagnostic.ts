/**
 * Map database/transport failures to fixed labels. Never return raw messages,
 * connection strings, hostnames, SQL, parameters, or user-controlled details.
 *
 * Publisher adapters may wrap driver failures in a fixed stage error. Walk a
 * bounded cause chain so the safe transport/SQLSTATE classification survives
 * those wrappers without exposing any raw exception content.
 */
export function classifyW02Failure(error: unknown): {
  errorType: string
  failureClass: string
  errorCode?: string
} {
  const seen = new Set<object>()
  let current: unknown = error
  for (let depth = 0; depth < 5 && current && typeof current === 'object' && !seen.has(current); depth++) {
    seen.add(current)
    const value = current as { name?: unknown; code?: unknown; message?: unknown; cause?: unknown }
    const errorType = typeof value.name === 'string' && /^[A-Za-z][A-Za-z0-9]{0,39}$/.test(value.name)
      ? value.name
      : 'UNKNOWN'
    const errorCode = typeof value.code === 'string' &&
      /^(ECONNRESET|ETIMEDOUT|EPIPE|ECONNREFUSED|57P01|08000|08001|08003|08006|53300|57014)$/.test(value.code)
      ? value.code
      : undefined
    const message = typeof value.message === 'string' ? value.message.toLowerCase() : ''
    const failureClass =
      /cannot use a pool after calling end on the pool/.test(message) ? 'POOL_ALREADY_ENDED' :
      /client was closed and is not queryable/.test(message) ? 'CLIENT_ALREADY_CLOSED' :
      /connection terminated unexpectedly/.test(message) ? 'CONNECTION_TERMINATED_UNEXPECTEDLY' :
      /connection terminated/.test(message) ? 'CONNECTION_TERMINATED' :
      /connection timeout|timeout expired|timed out while connecting/.test(message) || errorCode === 'ETIMEDOUT'
        ? 'CONNECTION_TIMEOUT'
        : /timeout|timed out/.test(message) ? 'DATABASE_OPERATION_TIMEOUT'
        : errorCode === 'ECONNRESET' || errorCode === 'EPIPE' ? 'CONNECTION_RESET'
        : errorCode === 'ECONNREFUSED' ? 'CONNECTION_REFUSED'
        : errorCode === '57P01' ? 'DATABASE_ADMIN_SHUTDOWN'
        : errorCode === '53300' ? 'DATABASE_CONNECTION_LIMIT'
        : errorCode === '08000' || errorCode === '08001' || errorCode === '08003' || errorCode === '08006'
          ? 'DATABASE_CONNECTION_EXCEPTION'
          : 'UNCLASSIFIED'
    if (failureClass !== 'UNCLASSIFIED') {
      return { errorType, failureClass, ...(errorCode ? { errorCode } : {}) }
    }
    current = value.cause
  }
  return { errorType: 'UNKNOWN', failureClass: 'UNCLASSIFIED' }
}
