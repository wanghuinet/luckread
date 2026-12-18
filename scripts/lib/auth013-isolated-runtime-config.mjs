const PRODUCTION_QUEUE = 'luckread-auth013-account-state-projection'
const PRODUCTION_DLQ = 'luckread-auth013-account-state-projection-dlq'
const PRODUCTION_KV_NAMESPACE = '32f7e407128a43d59720d5d46736e084'
const PRODUCTION_W04 = 'luckread-w04'

export function readIsolatedRuntimeConfig(env) {
  const required = [
    'CLOUDFLARE_ACCOUNT_ID',
    'CLOUDFLARE_API_TOKEN',
    'AUTH013_TEST_ENVIRONMENT',
    'AUTH013_TEST_QUEUE_NAME',
    'AUTH013_TEST_DLQ_NAME',
    'AUTH013_TEST_KV_NAMESPACE_ID',
    'AUTH013_TEST_CONSUMER_SCRIPT',
    'GITHUB_RUN_ID',
  ]
  const missing = required.filter((name) => !env[name]?.trim())
  if (missing.length) throw new Error(`Missing isolated AUTH-013 test configuration: ${missing.join(', ')}`)

  if (env.AUTH013_TEST_ENVIRONMENT !== 'isolated') {
    throw new Error('AUTH013_TEST_ENVIRONMENT must be exactly "isolated"')
  }

  const queueName = env.AUTH013_TEST_QUEUE_NAME.trim()
  const dlqName = env.AUTH013_TEST_DLQ_NAME.trim()
  const namespaceId = env.AUTH013_TEST_KV_NAMESPACE_ID.trim()
  const consumerScript = env.AUTH013_TEST_CONSUMER_SCRIPT.trim()

  if (!queueName.startsWith('luckread-auth013-test-') || [PRODUCTION_QUEUE, PRODUCTION_DLQ].includes(queueName) || queueName === dlqName) {
    throw new Error('Production or overlapping queue names are forbidden for isolated evidence')
  }
  if (!dlqName.startsWith('luckread-auth013-test-') || [PRODUCTION_QUEUE, PRODUCTION_DLQ].includes(dlqName) || dlqName === queueName) {
    throw new Error('Production or overlapping DLQ names are forbidden for isolated evidence')
  }
  if (namespaceId === PRODUCTION_KV_NAMESPACE) {
    throw new Error('Production AUTH-013 KV namespace is forbidden for isolated evidence')
  }
  if (consumerScript === PRODUCTION_W04) {
    throw new Error('The production W04 consumer is forbidden for isolated evidence')
  }
  if (!/^[-a-zA-Z0-9_]{3,64}$/.test(queueName) || !/^[-a-zA-Z0-9_]{3,64}$/.test(dlqName)) {
    throw new Error('Isolated queue and DLQ names must be valid Cloudflare queue identifiers')
  }
  if (!/^[a-f0-9]{32}$/i.test(namespaceId)) {
    throw new Error('AUTH013_TEST_KV_NAMESPACE_ID must be a 32-character namespace ID')
  }
  if (!consumerScript.startsWith('luckread-w04-auth013-test-') || !/^[-a-zA-Z0-9_]{3,64}$/.test(consumerScript)) {
    throw new Error('AUTH013_TEST_CONSUMER_SCRIPT must be a non-production Worker script name')
  }
  if (!/^\d+$/.test(env.GITHUB_RUN_ID)) {
    throw new Error('GITHUB_RUN_ID must be numeric')
  }

  return {
    accountId: env.CLOUDFLARE_ACCOUNT_ID.trim(),
    token: env.CLOUDFLARE_API_TOKEN.trim(),
    queueName,
    dlqName,
    namespaceId,
    consumerScript,
    runId: env.GITHUB_RUN_ID,
  }
}
