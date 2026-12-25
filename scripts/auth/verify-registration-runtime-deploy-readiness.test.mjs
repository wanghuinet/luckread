import test from 'node:test'
import assert from 'node:assert/strict'
import { evaluateRegistrationDeployReadiness, evaluateApprovedRegistrationBudget } from './verify-registration-runtime-deploy-readiness.mjs'

const w01Config = {
  name: 'luckread-w01-payload',
  vars: {},
  ratelimits: [],
}
const w02Config = {
  name: 'luckread-w02',
  ratelimits: [{ name: 'AUTH_REGISTRATION_LIMITER', namespace_id: '2026100305', simple: { limit: 10, period: 60 } }],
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
    bindings: [
      { name: 'W02_AUTH', type: 'service', service: 'luckread-w02', environment: 'production' },
    ],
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

test('registration deploy preflight accepts public registration with existing security controls', () => {
  const result = evaluateRegistrationDeployReadiness({ w01Config, w02Config, secretNamesByWorker, deployedSettingsByWorker })
  assert.equal(result.ready, true)
  assert.deepEqual(result.errors, [])
})

test('registration deploy preflight does not require an internal-only test token in public mode', () => {
  const result = evaluateRegistrationDeployReadiness({
    w01Config,
    w02Config,
    secretNamesByWorker: { ...secretNamesByWorker, 'luckread-w01-payload': [] },
    deployedSettingsByWorker,
  })
  assert.equal(result.ready, true)
  assert.ok(!result.errors.some((error) => error.includes('REGISTRATION_INTERNAL_TEST_TOKEN')))
})

test('registration deploy preflight blocks when a required W02 security secret is absent', () => {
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

test('registration deploy preflight blocks missing W02 registration edge limiter source binding', () => {
  const result = evaluateRegistrationDeployReadiness({
    w01Config,
    w02Config: { ...w02Config, ratelimits: [] },
    secretNamesByWorker,
    deployedSettingsByWorker,
  })
  assert.equal(result.ready, false)
  assert.ok(result.errors.some((error) => error.includes('W02 source AUTH_REGISTRATION_LIMITER')))
})

test('registration deploy preflight rejects retired W01 auth-only limiter declarations', () => {
  const result = evaluateRegistrationDeployReadiness({
    w01Config: { ...w01Config, ratelimits: [{ name: 'AUTH_REGISTER_LIMITER' }] },
    w02Config,
    secretNamesByWorker,
    deployedSettingsByWorker,
  })
  assert.equal(result.ready, false)
  assert.ok(result.errors.some((error) => error.includes('W01 source still declares retired auth-only')))
})

test('checked-in production Wrangler configs match the explicitly approved registration budget', async () => {
  const fs = await import('node:fs')
  const w01 = JSON.parse(fs.readFileSync(new URL('../../workers/W01-payload/wrangler.neon.jsonc', import.meta.url), 'utf8'))
  const w02 = JSON.parse(fs.readFileSync(new URL('../../workers/W02-identity/wrangler.neon.jsonc', import.meta.url), 'utf8'))
  const policy = JSON.parse(fs.readFileSync(new URL('../../artifacts/mapping-0/priv004-production-policy-instance-2026-09-27.json', import.meta.url), 'utf8'))
  assert.equal(w01.name, 'luckread-w01-payload')
  assert.equal(w01.vars?.REGISTRATION_INGRESS_MODE, undefined)
  assert.deepEqual((w01.ratelimits ?? []).filter((item) => item.name?.startsWith('AUTH_')), [])
  const w01Package = JSON.parse(fs.readFileSync(new URL('../../workers/W01-payload/package.json', import.meta.url), 'utf8'))
  assert.equal(w01Package.devDependencies?.wrangler, '4.128.0', 'W01 build must use Wrangler with query-string redaction support')
  const w01Lock = fs.readFileSync(new URL('../../workers/W01-payload/pnpm-lock.yaml', import.meta.url), 'utf8')
  assert.match(w01Lock, /wrangler@4\.128\.0/)
  assert.doesNotMatch(w01Lock, /wrangler@4\.116\.0/)
  const w01DeployWorkflow = fs.readFileSync(new URL('../../.github/workflows/w01-payload-app-deploy.yml', import.meta.url), 'utf8')
  assert.match(w01DeployWorkflow, /W01_QUERY_STRING_REDACTION=VERIFIED/)
  const w02DeployWorkflow = fs.readFileSync(new URL('../../.github/workflows/w02-deploy.yml', import.meta.url), 'utf8')
  assert.match(w02DeployWorkflow, /wrangler@4\.128\.0/)
  const w02ValidationWorkflow = fs.readFileSync(new URL('../../.github/workflows/w02-better-auth-validation.yml', import.meta.url), 'utf8')
  assert.match(w02ValidationWorkflow, /wrangler@4\.128\.0/)
  assert.equal(w01.observability?.redact_query_string, true, 'W01 must redact query strings on token-bearing verification URLs')
  assert.equal(w02.observability?.redact_query_string, true, 'W02 must redact query strings on internal Better Auth verification/reset URLs')
  assert.equal(w02.observability?.logs?.enabled, true, 'W02 security logs must remain enabled')
  assert.equal(w02.observability?.logs?.invocation_logs, true, 'W02 invocation logs must remain enabled')
  const result = evaluateApprovedRegistrationBudget({
    w02Config: w02,
    deployedSettings: approvedBudgetBindings,
    approvedPolicy: policy,
  })
  assert.equal(result.ready, true)
  assert.deepEqual(result.errors, [])
})


test('registration deploy preflight plans the first W02 limiter binding from its own reviewed source config', () => {
  const withoutW02Limiter = {
    ...deployedSettingsByWorker,
    'luckread-w02': {
      bindings: deployedSettingsByWorker['luckread-w02'].bindings.filter((binding) => binding.name !== 'AUTH_REGISTRATION_LIMITER'),
    },
  }
  const result = evaluateRegistrationDeployReadiness({ w01Config, w02Config, secretNamesByWorker, deployedSettingsByWorker: withoutW02Limiter })
  assert.equal(result.ready, true, result.errors.join('; '))
  assert.deepEqual(result.plannedBindings, ['AUTH_REGISTRATION_LIMITER'])
})

test('registration deploy preflight rejects an invalid W02 source limiter when the deployed binding is absent', () => {
  const withoutW02Limiter = {
    ...deployedSettingsByWorker,
    'luckread-w02': {
      bindings: deployedSettingsByWorker['luckread-w02'].bindings.filter((binding) => binding.name !== 'AUTH_REGISTRATION_LIMITER'),
    },
  }
  const result = evaluateRegistrationDeployReadiness({
    w01Config,
    w02Config: { ...w02Config, ratelimits: [{ name: 'AUTH_REGISTRATION_LIMITER', namespace_id: 'wrong', simple: { limit: 10, period: 60 } }] },
    secretNamesByWorker,
    deployedSettingsByWorker: withoutW02Limiter,
  })
  assert.equal(result.ready, false)
  assert.ok(result.errors.some((error) => error.includes('W02 source AUTH_REGISTRATION_LIMITER')))
})

test('registration deploy preflight rejects a mismatched live W02 limiter instead of replacing it silently', () => {
  const mismatched = {
    ...deployedSettingsByWorker,
    'luckread-w02': {
      bindings: deployedSettingsByWorker['luckread-w02'].bindings.map((binding) =>
        binding.name === 'AUTH_REGISTRATION_LIMITER'
          ? { ...binding, namespace_id: '2026100999' }
          : binding),
    },
  }
  const result = evaluateRegistrationDeployReadiness({ w01Config, w02Config, secretNamesByWorker, deployedSettingsByWorker: mismatched })
  assert.equal(result.ready, false)
  assert.ok(result.errors.some((error) => error.includes('does not match the reviewed namespace')))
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
  assert.ok(result.errors.some((error) => error.includes('REGISTRATION_GLOBAL_BUDGET_PER_MINUTE')))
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
    secretNamesByWorker,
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

const approvedBudgetPolicy = {
  registrationGlobalBudget: {
    policyVersion: 'registration-global-budget.v1',
    limits: { perMinute: 100, perHour: 1000, perDay: 5000 },
    approval: { status: 'APPROVED', approvalRef: 'USER-APPROVAL-2026-12-22-REGISTRATION-GLOBAL-BUDGET' },
  },
}
const approvedBudgetConfig = {
  vars: {
    REGISTRATION_GLOBAL_BUDGET_POLICY_VERSION: 'registration-global-budget.v1',
    REGISTRATION_GLOBAL_BUDGET_PER_MINUTE: '100',
    REGISTRATION_GLOBAL_BUDGET_PER_HOUR: '1000',
    REGISTRATION_GLOBAL_BUDGET_PER_DAY: '5000',
  },
}
const approvedBudgetBindings = {
  bindings: Object.entries(approvedBudgetConfig.vars).map(([name, text]) => ({ name, type: 'plain_text', text })),
}

test('approved production registration budget matches exact source and deployed values', () => {
  const result = evaluateApprovedRegistrationBudget({
    w02Config: approvedBudgetConfig,
    deployedSettings: approvedBudgetBindings,
    approvedPolicy: approvedBudgetPolicy,
  })
  assert.equal(result.ready, true)
  assert.deepEqual(result.errors, [])
})

test('approved production registration budget rejects source cap drift', () => {
  const result = evaluateApprovedRegistrationBudget({
    w02Config: { vars: { ...approvedBudgetConfig.vars, REGISTRATION_GLOBAL_BUDGET_PER_DAY: '5001' } },
    deployedSettings: approvedBudgetBindings,
    approvedPolicy: approvedBudgetPolicy,
  })
  assert.equal(result.ready, false)
  assert.ok(result.errors.some((error) => error.includes('source config does not match approved registration budget')))
})

test('approved production registration budget rejects deployed cap drift', () => {
  const result = evaluateApprovedRegistrationBudget({
    w02Config: approvedBudgetConfig,
    deployedSettings: {
      bindings: approvedBudgetBindings.bindings.map((binding) =>
        binding.name === 'REGISTRATION_GLOBAL_BUDGET_PER_HOUR' ? { ...binding, text: '1001' } : binding),
    },
    approvedPolicy: approvedBudgetPolicy,
  })
  assert.equal(result.ready, false)
  assert.ok(result.errors.some((error) => error.includes('deployed binding does not match approved registration budget')))
})
