import test from 'node:test'
import assert from 'node:assert/strict'
import { readIsolatedRuntimeConfig } from './lib/auth013-isolated-runtime-config.mjs'

const base = {
  CLOUDFLARE_ACCOUNT_ID: 'account',
  CLOUDFLARE_API_TOKEN: 'token',
  AUTH013_TEST_ENVIRONMENT: 'isolated',
  AUTH013_TEST_QUEUE_NAME: 'luckread-auth013-test-projection',
  AUTH013_TEST_DLQ_NAME: 'luckread-auth013-test-projection-dlq',
  AUTH013_TEST_KV_NAMESPACE_ID: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  AUTH013_TEST_CONSUMER_SCRIPT: 'luckread-w04-auth013-test-consumer',
  GITHUB_RUN_ID: '123456',
}

test('accepts explicitly isolated queue, DLQ, KV and consumer', () => {
  const config = readIsolatedRuntimeConfig(base)
  assert.equal(config.queueName, base.AUTH013_TEST_QUEUE_NAME)
  assert.equal(config.namespaceId, base.AUTH013_TEST_KV_NAMESPACE_ID)
  assert.equal(config.consumerScript, base.AUTH013_TEST_CONSUMER_SCRIPT)
})

test('rejects missing isolation configuration', () => {
  assert.throws(() => readIsolatedRuntimeConfig({ ...base, AUTH013_TEST_ENVIRONMENT: undefined }), /Missing isolated/)
})

test('rejects the production queue and DLQ', () => {
  assert.throws(() => readIsolatedRuntimeConfig({ ...base, AUTH013_TEST_QUEUE_NAME: 'luckread-auth013-account-state-projection' }), /Production/)
  assert.throws(() => readIsolatedRuntimeConfig({ ...base, AUTH013_TEST_DLQ_NAME: 'luckread-auth013-account-state-projection-dlq' }), /Production/)
})

test('rejects production KV and production W04 consumer', () => {
  assert.throws(() => readIsolatedRuntimeConfig({ ...base, AUTH013_TEST_KV_NAMESPACE_ID: '32f7e407128a43d59720d5d46736e084' }), /Production AUTH-013 KV/)
  assert.throws(() => readIsolatedRuntimeConfig({ ...base, AUTH013_TEST_CONSUMER_SCRIPT: 'luckread-w04' }), /production W04/)
})

test('rejects queue/DLQ overlap, non-isolated resource names and malformed namespace IDs', () => {
  assert.throws(() => readIsolatedRuntimeConfig({ ...base, AUTH013_TEST_DLQ_NAME: base.AUTH013_TEST_QUEUE_NAME }), /overlapping/)
  assert.throws(() => readIsolatedRuntimeConfig({ ...base, AUTH013_TEST_QUEUE_NAME: 'production-events' }), /Production or overlapping/)
  assert.throws(() => readIsolatedRuntimeConfig({ ...base, AUTH013_TEST_CONSUMER_SCRIPT: 'luckread-w04-staging' }), /non-production Worker/)
  assert.throws(() => readIsolatedRuntimeConfig({ ...base, AUTH013_TEST_KV_NAMESPACE_ID: 'not-a-namespace' }), /32-character/)
})
