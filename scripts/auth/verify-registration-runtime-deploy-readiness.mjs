import fs from 'node:fs'
import path from 'node:path'

const REQUIRED_SECRETS = {
  'luckread-w01-payload': [
    'REGISTRATION_INTERNAL_TEST_TOKEN',
  ],
  'luckread-w02': [
    'REGISTRATION_FINGERPRINT_KEY_K1',
    'TURNSTILE_SECRET_KEY',
    'RESEND_API_KEY',
    'RESEND_WEBHOOK_SECRET',
  ],
}
const REGISTRATION_EDGE_LIMITER = { namespaceId: '2026100305', limit: 10, period: 60 }
const REQUIRED_BUDGET_VARS = [
  'REGISTRATION_GLOBAL_BUDGET_POLICY_VERSION',
  'REGISTRATION_GLOBAL_BUDGET_PER_MINUTE',
  'REGISTRATION_GLOBAL_BUDGET_PER_HOUR',
  'REGISTRATION_GLOBAL_BUDGET_PER_DAY',
]


export function evaluateApprovedRegistrationBudget({ w02Config, deployedSettings, approvedPolicy }) {
  const errors = []
  const approved = approvedPolicy?.registrationGlobalBudget
  const limits = approved?.limits
  const expected = {
    REGISTRATION_GLOBAL_BUDGET_POLICY_VERSION: approved?.policyVersion,
    REGISTRATION_GLOBAL_BUDGET_PER_MINUTE: limits?.perMinute,
    REGISTRATION_GLOBAL_BUDGET_PER_HOUR: limits?.perHour,
    REGISTRATION_GLOBAL_BUDGET_PER_DAY: limits?.perDay,
  }
  if (approved?.approval?.status !== 'APPROVED' ||
      typeof approved.approval.approvalRef !== 'string' ||
      !approved.approval.approvalRef.startsWith('USER-APPROVAL-')) {
    errors.push('Production registration global budget lacks an explicit user approval record')
  }
  if (typeof expected.REGISTRATION_GLOBAL_BUDGET_POLICY_VERSION !== 'string' ||
      !/^[a-z0-9][a-z0-9._-]{0,127}$/.test(expected.REGISTRATION_GLOBAL_BUDGET_POLICY_VERSION)) {
    errors.push('Approved registration budget policy version is invalid')
  }
  const approvedValues = {
    REGISTRATION_GLOBAL_BUDGET_PER_MINUTE: limits?.perMinute,
    REGISTRATION_GLOBAL_BUDGET_PER_HOUR: limits?.perHour,
    REGISTRATION_GLOBAL_BUDGET_PER_DAY: limits?.perDay,
  }
  for (const [name, value] of Object.entries(approvedValues)) {
    if (!Number.isSafeInteger(value) || value < 1) {
      errors.push('Approved registration budget value is invalid: ' + name)
      continue
    }
    if (String(w02Config?.vars?.[name] ?? '') !== String(value)) {
      errors.push('W02 source config does not match approved registration budget: ' + name)
    }
  }
  if (String(w02Config?.vars?.REGISTRATION_GLOBAL_BUDGET_POLICY_VERSION ?? '') !== String(expected.REGISTRATION_GLOBAL_BUDGET_POLICY_VERSION ?? '')) {
    errors.push('W02 source config does not match approved registration budget policy version')
  }
  const bindings = deployedSettings?.bindings
  if (!Array.isArray(bindings)) {
    errors.push('W02 deployed settings unavailable for approved registration budget parity')
  } else {
    const deployed = new Map(bindings.filter((item) => item?.type === 'plain_text').map((item) => [item.name, item.text]))
    for (const [name, value] of Object.entries({ ...approvedValues, REGISTRATION_GLOBAL_BUDGET_POLICY_VERSION: expected.REGISTRATION_GLOBAL_BUDGET_POLICY_VERSION })) {
      if (String(deployed.get(name) ?? '') !== String(value ?? '')) {
        errors.push('W02 deployed binding does not match approved registration budget: ' + name)
      }
    }
  }
  return { ready: errors.length === 0, errors }
}

const matchesConfiguredLimiter = (binding, name) =>
  binding?.name === name &&
  binding?.namespace_id === REGISTRATION_EDGE_LIMITER.namespaceId &&
  binding?.simple?.limit === REGISTRATION_EDGE_LIMITER.limit &&
  binding?.simple?.period === REGISTRATION_EDGE_LIMITER.period

const matchesDeployedLimiter = (binding, name) =>
  binding?.type === 'ratelimit' && matchesConfiguredLimiter(binding, name)

export function evaluateRegistrationDeployReadiness({ w01Config, w02Config, secretNamesByWorker, deployedSettingsByWorker }) {
  const errors = []
  const plannedBindings = []
  if (w01Config?.name !== 'luckread-w01-payload') errors.push('W01 Worker identity mismatch')
  if (w02Config?.name !== 'luckread-w02') errors.push('W02 Worker identity mismatch')
  if (w01Config?.vars?.REGISTRATION_INGRESS_MODE !== 'internal') {
    errors.push('W01 production registration ingress must remain internal-only during controlled manual testing')
  }
  const w01ConfiguredLimiter = (w01Config?.ratelimits || []).find((item) => item?.name === 'AUTH_REGISTER_LIMITER')
  const w02ConfiguredLimiter = (w02Config?.ratelimits || []).find((item) => item?.name === 'AUTH_REGISTRATION_LIMITER')
  if (!matchesConfiguredLimiter(w01ConfiguredLimiter, 'AUTH_REGISTER_LIMITER')) {
    errors.push('W01 source AUTH_REGISTER_LIMITER does not match the reviewed shared namespace and edge budget')
  }
  if (!matchesConfiguredLimiter(w02ConfiguredLimiter, 'AUTH_REGISTRATION_LIMITER')) {
    errors.push('W02 source AUTH_REGISTRATION_LIMITER does not match the reviewed shared namespace and edge budget')
  }
  const vars = w02Config?.vars || {}
  for (const name of REQUIRED_BUDGET_VARS) {
    const value = vars[name]
    if (value === undefined || value === null || String(value).trim() === '') {
      errors.push('W02 deploy config is missing approved policy variable ' + name)
      continue
    }
    if (name === 'REGISTRATION_GLOBAL_BUDGET_POLICY_VERSION') {
      if (!/^[a-z0-9][a-z0-9._-]{0,127}$/.test(String(value))) {
        errors.push('W02 policy variable ' + name + ' must be a valid version identifier')
      }
      continue
    }
    if (!/^[1-9][0-9]*$/.test(String(value))) {
      errors.push('W02 policy variable ' + name + ' must be a positive integer')
    }
  }
  const deployedW01 = deployedSettingsByWorker?.['luckread-w01-payload']
  const deployedW02 = deployedSettingsByWorker?.['luckread-w02']
  for (const [worker, settings] of [['W01', deployedW01], ['W02', deployedW02]]) {
    if (!settings || !Array.isArray(settings.bindings)) {
      errors.push(worker + ' deployed Worker settings are unavailable; remote binding parity cannot be verified')
      continue
    }
    const bindings = new Map(settings.bindings.map((binding) => [binding?.name, binding]))
    if (worker === 'W01') {
      const w02 = bindings.get('W02_AUTH')
      if (w02?.type !== 'service' || w02.service !== 'luckread-w02' || w02.environment !== 'production') {
        errors.push('W01 deployed W02_AUTH production Service Binding is missing or mismatched')
      }
      const limiter = bindings.get('AUTH_REGISTER_LIMITER')
      if (!matchesDeployedLimiter(limiter, 'AUTH_REGISTER_LIMITER')) {
        errors.push('W01 deployed AUTH_REGISTER_LIMITER does not prove the reviewed shared namespace exists')
      }
    } else {
      const limiter = bindings.get('AUTH_REGISTRATION_LIMITER')
      if (!limiter) {
        // First W02 rollout may add this binding from the reviewed wrangler.neon.jsonc.
        // Require the already-deployed W01 binding to prove the shared namespace exists.
        const w01Settings = deployedSettingsByWorker?.['luckread-w01-payload']
        const w01Bindings = Array.isArray(w01Settings?.bindings)
          ? new Map(w01Settings.bindings.map((binding) => [binding?.name, binding]))
          : new Map()
        if (!matchesConfiguredLimiter(w02ConfiguredLimiter, 'AUTH_REGISTRATION_LIMITER') ||
            !matchesDeployedLimiter(w01Bindings.get('AUTH_REGISTER_LIMITER'), 'AUTH_REGISTER_LIMITER')) {
          errors.push('W02 AUTH_REGISTRATION_LIMITER is absent and cannot be safely provisioned from the deployed W01 shared namespace')
        } else {
          plannedBindings.push('AUTH_REGISTRATION_LIMITER')
        }
      } else if (!matchesDeployedLimiter(limiter, 'AUTH_REGISTRATION_LIMITER')) {
        errors.push('W02 deployed AUTH_REGISTRATION_LIMITER does not match the reviewed namespace and edge budget')
      }
      const deployedVars = new Map(settings.bindings
        .filter((binding) => binding?.type === 'plain_text')
        .map((binding) => [binding.name, binding.text]))
      for (const name of REQUIRED_BUDGET_VARS) {
        const value = deployedVars.get(name)
        if (value === undefined || value === null || String(value).trim() === '') {
          errors.push('W02 deployed settings are missing approved policy variable ' + name)
        } else if (name === 'REGISTRATION_GLOBAL_BUDGET_POLICY_VERSION' && !/^[a-z0-9][a-z0-9._-]{0,127}$/.test(String(value))) {
          errors.push('W02 deployed policy variable ' + name + ' must be a valid version identifier')
        } else if (name !== 'REGISTRATION_GLOBAL_BUDGET_POLICY_VERSION' && !/^[1-9][0-9]*$/.test(String(value))) {
          errors.push('W02 deployed policy variable ' + name + ' must be a positive integer')
        }
      }
    }
  }
  for (const [worker, required] of Object.entries(REQUIRED_SECRETS)) {
    const available = new Set(secretNamesByWorker?.[worker] || [])
    for (const name of required) {
      if (!available.has(name)) errors.push(worker + ' is missing required Cloudflare secret ' + name)
    }
  }
  return { ready: errors.length === 0, errors, plannedBindings }
}

async function listSecretNames(accountId, token, worker) {
  const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/scripts/${worker}/secrets`
  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
  if (!response.ok) throw new Error(`Cloudflare secret inventory failed for ${worker} (HTTP ${response.status})`)
  const payload = await response.json()
  if (payload?.success !== true || !Array.isArray(payload.result)) {
    throw new Error(`Cloudflare secret inventory response was invalid for ${worker}`)
  }
  return payload.result.map((item) => item?.name).filter((name) => typeof name === 'string')
}

async function getWorkerSettings(accountId, token, worker) {
  const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/scripts/${worker}/settings`
  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
  if (!response.ok) throw new Error(`Cloudflare Worker settings inventory failed for ${worker} (HTTP ${response.status})`)
  const payload = await response.json()
  if (payload?.success !== true || !payload.result || !Array.isArray(payload.result.bindings)) {
    throw new Error(`Cloudflare Worker settings response was invalid for ${worker}`)
  }
  return payload.result
}

async function main() {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID
  const token = process.env.CLOUDFLARE_API_TOKEN
  if (!accountId || !token) throw new Error('Cloudflare read-only preflight credentials are not configured')
  const w01Config = JSON.parse(fs.readFileSync(path.resolve('workers/W01-payload/wrangler.neon.jsonc'), 'utf8'))
  const w02Config = JSON.parse(fs.readFileSync(path.resolve('workers/W02-identity/wrangler.neon.jsonc'), 'utf8'))
  const secretNamesByWorker = {}
  const deployedSettingsByWorker = {}
  for (const worker of ['luckread-w01-payload', 'luckread-w02']) {
    deployedSettingsByWorker[worker] = await getWorkerSettings(accountId, token, worker)
  }
  for (const worker of Object.keys(REQUIRED_SECRETS)) {
    secretNamesByWorker[worker] = await listSecretNames(accountId, token, worker)
  }
  const result = evaluateRegistrationDeployReadiness({ w01Config, w02Config, secretNamesByWorker, deployedSettingsByWorker })
  const approvedPolicy = JSON.parse(fs.readFileSync(path.resolve('artifacts/mapping-0/priv004-production-policy-instance-2026-09-27.json'), 'utf8'))
  const budgetResult = evaluateApprovedRegistrationBudget({ w02Config, deployedSettings: deployedSettingsByWorker['luckread-w02'], approvedPolicy })
  result.errors.push(...budgetResult.errors)
  result.ready = result.errors.length === 0
  if (!result.ready) {
    for (const error of result.errors) process.stderr.write('BLOCKED: ' + error + '\n')
    process.exitCode = 1
    return
  }
  process.stdout.write(JSON.stringify({ status: 'REGISTRATION_RUNTIME_DEPLOY_PREFLIGHT_PASS', plannedBindings: result.plannedBindings, secretValuesRead: false, remoteSettingsChanged: false }) + '\n')
}

if (process.argv[1] && import.meta.url === new URL(`file://${path.resolve(process.argv[1])}`).href) {
  main().catch((error) => {
    process.stderr.write('BLOCKED: ' + error.message + '\n')
    process.exitCode = 1
  })
}
