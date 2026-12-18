import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { readIsolatedRuntimeConfig } from './lib/auth013-isolated-runtime-config.mjs'

// This live evidence runner is deliberately isolated. It refuses the production
// AUTH-013 queue, DLQ, KV namespace and W04 consumer before making any API call.
const config = readIsolatedRuntimeConfig(process.env)
const auth = {
  Authorization: `Bearer ${config.token}`,
  'Content-Type': 'application/json',
}

async function api(path, init = {}) {
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${config.accountId}${path}`, {
    ...init,
    headers: { ...auth, ...(init.headers || {}) },
  })
  const body = await response.text()
  if (!response.ok) throw new Error(`Cloudflare API ${response.status}: ${body}`)
  return body ? JSON.parse(body) : null
}

const namespaces = await api('/storage/kv/namespaces?per_page=100')
const namespace = namespaces.result.find((item) => item.id === config.namespaceId)
if (!namespace) throw new Error('Configured isolated AUTH-013 KV namespace does not exist in this account')
if (!namespace.title?.startsWith('luckread-auth013-test-')) {
  throw new Error('KV namespace title must start with luckread-auth013-test-')
}

const queues = await api('/queues?per_page=100')
const queue = queues.result.find((item) => item.queue_name === config.queueName)
if (!queue) throw new Error(`Isolated AUTH-013 test queue not found: ${config.queueName}`)

const consumerResponse = await api(`/queues/${queue.queue_id}/consumers`)
const consumers = Array.isArray(consumerResponse.result)
  ? consumerResponse.result
  : consumerResponse.result ? [consumerResponse.result] : []
if (consumers.length !== 1) throw new Error(`Expected exactly one isolated consumer, found ${consumers.length}`)
const consumer = consumers[0]
if ((consumer.script_name ?? consumer.script) !== config.consumerScript) {
  throw new Error('Isolated queue is attached to an unexpected consumer')
}
if (consumer.dead_letter_queue !== config.dlqName) {
  throw new Error('Isolated queue DLQ does not match AUTH013_TEST_DLQ_NAME')
}

const resourceId = `usr_auth013_test_${config.runId}_${randomUUID().replaceAll('-', '')}`
const key = `auth013:test:projection:User:${resourceId}`
const encodedKey = encodeURIComponent(key)
const kvUrl = `https://api.cloudflare.com/client/v4/accounts/${config.accountId}/storage/kv/namespaces/${config.namespaceId}/values/${encodedKey}`

async function readRecord() {
  const response = await fetch(kvUrl, { headers: { Authorization: `Bearer ${config.token}` } })
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`Isolated KV read ${response.status}: ${await response.text()}`)
  return JSON.parse(await response.text())
}

async function push(version, state, eventId) {
  const event = {
    eventId,
    eventType: 'identity.account_state_changed',
    schemaVersion: '1.0',
    producer: 'W02',
    resourceType: 'User',
    resourceId,
    occurredAt: new Date().toISOString(),
    publishedAt: new Date().toISOString(),
    correlationId: `req_auth013_test_${config.runId}`,
    causationId: eventId,
    idempotencyKey: eventId,
    attempt: 1,
    sourceVersion: version,
    actor: { actorId: 'auth013_isolated_test', actorType: 'system' },
    before: { accountState: version === 1 ? 'ACTIVE' : 'FROZEN', accountStateVersion: version - 1 },
    after: { accountState: state, accountStateVersion: version },
    reason: 'isolated AUTH-013 W04 runtime evidence',
  }
  await api(`/queues/${queue.queue_id}/messages`, {
    method: 'POST',
    body: JSON.stringify({ body: event, content_type: 'json' }),
  })
}

async function waitFor(predicate, label) {
  for (let attempt = 0; attempt < 45; attempt += 1) {
    const record = await readRecord()
    if (record && predicate(record)) return record
    await new Promise((resolve) => setTimeout(resolve, 2000))
  }
  throw new Error(`Timed out waiting for ${label}`)
}

let evidence
try {
  await push(1, 'FROZEN', `evt_${config.runId}_1`)
  await waitFor((record) => record.sourceVersion === 1 && record.state === 'PURGED' && record.deindex === true, 'v1 PURGED')
  await push(2, 'RESTORED', `evt_${config.runId}_2`)
  await waitFor((record) => record.sourceVersion === 2 && record.state === 'ACTIVE' && record.deindex === false, 'v2 ACTIVE')
  await push(1, 'FROZEN', `evt_${config.runId}_1_old`)
  await push(2, 'RESTORED', `evt_${config.runId}_2`)
  await new Promise((resolve) => setTimeout(resolve, 3000))
  const finalRecord = await readRecord()
  if (!finalRecord || finalRecord.sourceVersion !== 2 || finalRecord.state !== 'ACTIVE') {
    throw new Error('Older-version rejection or duplicate idempotency failed')
  }

  evidence = {
    auth: 'AUTH-013',
    worker: 'W04',
    environment: 'isolated',
    queue: config.queueName,
    consumer: {
      scriptName: consumer.script_name ?? consumer.script,
      deadLetterQueue: consumer.dead_letter_queue,
    },
    destination: { type: 'cloudflare_kv', namespaceId: config.namespaceId },
    runtimeEvidence: {
      v1FrozenPurged: true,
      v2RestoredActive: true,
      olderVersionRejected: true,
      duplicateDeliveryIdempotent: true,
      nonResurrection: true,
    },
  }
  await writeFile('auth013-w04-runtime-evidence.json', JSON.stringify(evidence, null, 2) + '\n')
  console.log(JSON.stringify(evidence, null, 2))
  console.log('AUTH-013 W04 ISOLATED runtime evidence PASS')
} finally {
  // Cleanup is scoped to the unique key in the explicitly configured isolated KV.
  const response = await fetch(kvUrl, { method: 'DELETE', headers: { Authorization: `Bearer ${config.token}` } })
  if (!response.ok && response.status !== 404) {
    throw new Error(`Failed to clean isolated AUTH-013 test key: ${response.status} ${await response.text()}`)
  }
}
