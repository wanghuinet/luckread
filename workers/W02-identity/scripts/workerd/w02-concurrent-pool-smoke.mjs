import { spawn } from 'node:child_process'

const port = 8799
const origin = `http://127.0.0.1:${port}`
const concurrentInvocations = 8
const child = spawn('npx', [
  '--yes',
  'wrangler@4.116.0',
  'dev',
  '--local',
  '--config',
  'wrangler.workerd-concurrent-pool-probe.jsonc',
  '--ip',
  '127.0.0.1',
  '--port',
  String(port),
], {
  cwd: process.cwd(),
  env: process.env,
  stdio: 'ignore',
})

const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds))

async function waitForWorker() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (child.exitCode !== null) throw new Error('W02_WORKERD_PROBE_EXITED_BEFORE_READY')
    try {
      const response = await fetch(`${origin}/healthz`)
      if (response.ok) return
    } catch {
      // Wrangler is still starting its local workerd process.
    }
    await delay(1_000)
  }
  throw new Error('W02_WORKERD_PROBE_START_TIMEOUT')
}

async function runProbe() {
  const response = await fetch(`${origin}/runtime-probe`)
  if (!response.ok) throw new Error(`W02_WORKERD_PROBE_HTTP_${response.status}`)
  const result = await response.json()
  if (
    !Number.isInteger(result.invocation) ||
    result.reusedPool !== false ||
    result.querySucceeded !== true ||
    result.queryCount !== 6
  ) {
    throw new Error('W02_WORKERD_POSTGRES_INVOCATION_ISOLATION_FAILED')
  }
  return result.invocation
}

try {
  await waitForWorker()
  const invocations = await Promise.all(
    Array.from({ length: concurrentInvocations }, () => runProbe()),
  )
  const unique = [...new Set(invocations)].sort((a, b) => a - b)
  const expected = Array.from({ length: concurrentInvocations }, (_, index) => index + 1)
  if (JSON.stringify(unique) !== JSON.stringify(expected)) {
    throw new Error('W02_WORKERD_CONCURRENT_INVOCATION_IDENTITY_COLLISION')
  }
  process.stdout.write(
    `W02_WORKERD_POSTGRES_CONCURRENT_POOL_PASS invocations=${unique.length} queriesPerInvocation=6\n`,
  )
} finally {
  child.kill('SIGTERM')
  await Promise.race([
    new Promise((resolve) => child.once('exit', resolve)),
    delay(5_000),
  ])
  if (child.exitCode === null) child.kill('SIGKILL')
}
