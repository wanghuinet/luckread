import test from 'node:test'
import assert from 'node:assert/strict'
import { evaluateRegistrationDeployReadiness } from './verify-registration-runtime-deploy-readiness.mjs'

const w01Config = {
  name: 'luckread-w01-payload',
  ratelimits: [{ name: 'AUTH_REGISTER_LIMITER' }],
}
const w02Config = {
  name: 'luckread-w02',
  ratelimits: [{ name: 'AUTH_REGISTRATION_LIMITER' }],
  vars: {
    REGISTRATION_GLOBAL_BUDGET_POLICY_VERSION: 'reg-v1',
    REGISTRATION_GLOBAL_BUDGET_PER_MINUTE: '10',
    REGISTRATION_GLOBAL_BUDGET_PER_HOUR: '100',
    REGISTRATION_GLOBAL_BUDGET_PER_DAY: '500',
  },
}
const secretNamesByWorker = {
  'luckread-w01-payload': [],
  'luckread-w02': [
    'REGISTRATION_FINGERPRINT_KEY_K1',
    'TURNSTILE_SECRET_KEY',
    'RESEND_API_KEY',
    'RESEND_WEBHOOK_SECRET',
  ],
}
const deployedSettingsByWorker = {
  'luckread-w01-payload': {
    bindings: [{ name: 'W02_AUTH', type: 'service', service: 'luckread-w02', environment: 'production' }],
  },
  'luckread-w02': {
    bindings: [
      { name: 'AUTH_REGISTRATION_LIMITER', type: 'ratelimit', namespace_id: '2026100305', simple: { limit: 10, period: 60 } },
      { name: 'REGISTRATION_GLOBAL_BUDGET_POLICY_VERSION', type: 'plain_text', text: 'approved-reg-v1' },
      { name: 'REGISTRATION_GLOBAL_BUDGET_PER_MINUTE', type: 'plain_text', text: '10' },
      { name: 'REGISTRATION_GLOBAL_BUDGET_PER_HOUR', type: 'plain_text', text: '100' },
      { name: 'REGISTRATION_GLOBAL_BUDGET_PER_DAY', type: 'plain_text', text: '500' },
    ],
  },
}

test('registration deploy preflight accepts complete non-empty policy and secret inventory', () => {
  const result = evaluateRegistrationDeployReadiness({ w01Config, w02Config, secretNamesByWorker, deployedSettingsByWorker })
  assert.equal(result.ready, true)
  assert.deepEqual(result.errors, [])
})

test('registration deploy preflight blocks when a required secret is absent', () => {
  const result = evaluateRegistrationDeployReadiness({
    w01Config,
    w02Config,
    secretNamesByWorker: { ...secretNamesByWorker, 'luckread-w02': ['TURNSTILE_SECRET_KEY'] },
    deployedSettingsByWorker,
  })
  assert.equal(result.ready, false)
  assert.ok(result.errors.some((error) => error.includes('RESEND_WEBHOOK_SECRET')))
})

test('registration deploy preflight blocks missing or non-positive global budget caps', () => {
  const result = evaluateRegistrationDeployReadiness({
    w01Config,
    w02Config: { ...w02Config, vars: { ...w02Config.vars, REGISTRATION_GLOBAL_BUDGET_PER_HOUR: '0' } },
    secretNamesByWorker,
    deployedSettingsByWorker,
  })
  assert.equal(result.ready, false)
  assert.ok(result.errors.some((error) => error.includes('REGISTRATION_GLOBAL_BUDGET_PER_HOUR')))
})

test('registration deploy preflight blocks missing registration edge limiter bindings', () => {
  const result = evaluateRegistrationDeployReadiness({
    w01Config: { ...w01Config, ratelimits: [] },
    w02Config,
    secretNamesByWorker,
    deployedSettingsByWorker,
  })
  assert.equal(result.ready, false)
  assert.ok(result.errors.some((error) => error.includes('W01 registration edge limiter')))
})

test('checked-in production Wrangler configs parse and fail closed until approved budget caps exist', async () => {
  const fs = await import('node:fs')
  const w01 = JSON.parse(fs.readFileSync(new URL('../../workers/W01-payload/wrangler.neon.jsonc', import.meta.url), 'utf8'))
  const w02 = JSON.parse(fs.readFileSync(new URL('../../workers/W02-identity/wrangler.neon.jsonc', import.meta.url), 'utf8'))
  const result = evaluateRegistrationDeployReadiness({
    w01Config: w01,
    w02Config: w02,
    secretNamesByWorker,
    deployedSettingsByWorker,
  })
  assert.equal(result.ready, false)
  assert.ok(result.errors.some((error) => error.includes('REGISTRATION_GLOBAL_BUDGET_POLICY_VERSION')))
  assert.ok(result.errors.some((error) => error.includes('REGISTRATION_GLOBAL_BUDGET_PER_MINUTE')))
})


test('registration deploy preflight blocks missing live W02 limiter and W01 service binding', () => {
  const result = evaluateRegistrationDeployReadiness({
    w01Config,
    w02Config,
    secretNamesByWorker,
    deployedSettingsByWorker: {
      'luckread-w01-payload': { bindings: [] },
      'luckread-w02': { bindings: [] },
    },
  })
  assert.equal(result.ready, false)
  assert.ok(result.errors.some((error) => error.includes('W01 deployed W02_AUTH')))
  assert.ok(result.errors.some((error) => error.includes('W02 deployed AUTH_REGISTRATION_LIMITER')))
  assert.ok(result.errors.some((error) => error.includes('REGISTRATION_GLOBAL_BUDGET_PER_MINUTE')))
})

test('registration deploy preflight blocks when live settings cannot be read', () => {
  const result = evaluateRegistrationDeployReadiness({
    w01Config,
    w02Config,
    secretNamesByWorker,
    deployedSettingsByWorker: {},
  })
  assert.equal(result.ready, false)
  assert.ok(result.errors.some((error) => error.includes('remote binding parity cannot be verified')))
})

test('registration deploy preflight does not require a W01 fingerprint secret after W02 ownership cutover', () => {
  const result = evaluateRegistrationDeployReadiness({
    w01Config,
    w02Config,
    secretNamesByWorker: { ...secretNamesByWorker, 'luckread-w01-payload': [] },
    deployedSettingsByWorker,
  })
  assert.equal(result.ready, true)
})


test('registration deploy preflight rejects malformed policy version identifiers in source config', () => {
  const result = evaluateRegistrationDeployReadiness({
    w01Config,
    w02Config: { ...w02Config, vars: { ...w02Config.vars, REGISTRATION_GLOBAL_BUDGET_POLICY_VERSION: 'invalid policy/version' } },
    secretNamesByWorker,
    deployedSettingsByWorker,
  })
  assert.equal(result.ready, false)
  assert.ok(result.errors.some((error) => error.includes('valid version identifier')))
})

test('registration deploy preflight rejects malformed deployed policy version identifiers', () => {
  const result = evaluateRegistrationDeployReadiness({
    w01Config,
    w02Config,
    secretNamesByWorker,
    deployedSettingsByWorker: {
      ...deployedSettingsByWorker,
      'luckread-w02': {
        bindings: deployedSettingsByWorker['luckread-w02'].bindings.map((binding) =>
          binding.name === 'REGISTRATION_GLOBAL_BUDGET_POLICY_VERSION'
            ? { ...binding, text: 'invalid policy/version' }
            : binding),
      },
    },
  })
  assert.equal(result.ready, false)
  assert.ok(result.errors.some((error) => error.includes('valid version identifier')))
})
