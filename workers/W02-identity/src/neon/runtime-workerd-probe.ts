import { createW02RequestScopedEnv, getW02PostgresRuntime, type W02RuntimeEnv } from './runtime.js'

type Env = W02RuntimeEnv

let invocationCount = 0
const observedPools = new WeakSet<object>()

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    if (url.pathname === '/healthz') return new Response('ok')

    const invocation = ++invocationCount
    const requestEnv = createW02RequestScopedEnv(env)
    const runtime = getW02PostgresRuntime(requestEnv)
    const reusedPool = observedPools.has(runtime.pool)
    observedPools.add(runtime.pool)

    try {
      // Pool.max is five in the production runtime. Six simultaneous queries
      // exercise the Pool queue while remaining inside one invocation.
      const results = await Promise.all(
        Array.from({ length: 6 }, () => runtime.pool.query('SELECT 1 AS value')),
      )
      const querySucceeded = results.every((result) => result.rows[0]?.value === 1)
      return Response.json({
        invocation,
        reusedPool,
        querySucceeded,
        queryCount: results.length,
      })
    } catch {
      return Response.json({ error: 'WORKER_DATABASE_QUERY_FAILED' }, { status: 500 })
    } finally {
      await runtime.pool.end()
    }
  },
}
