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
      const result = await runtime.pool.query('SELECT 1 AS value')
      return Response.json({
        invocation,
        reusedPool,
        querySucceeded: result.rows[0]?.value === 1,
      })
    } catch {
      return Response.json({ error: 'WORKER_DATABASE_QUERY_FAILED' }, { status: 500 })
    } finally {
      await runtime.pool.end()
    }
  },
}
