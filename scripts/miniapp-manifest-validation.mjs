import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

const ALLOWED_PERMISSIONS = new Set([
  'runtime.network.request', 'runtime.storage.local', 'runtime.files.user-selected',
  'runtime.media.image', 'runtime.media.video', 'runtime.device.basic-info',
  'runtime.clipboard.read', 'runtime.clipboard.write', 'runtime.share.create',
  'identity.login', 'identity.profile.basic', 'content.read', 'social.read',
  'social.write', 'commerce.order.create', 'commerce.order.read', 'analytics.event.write',
])
const ROOT_KEYS = new Set([
  'manifestVersion', 'appId', 'name', 'version', 'entrypoints', 'runtime',
  'permissions', 'networkDomains', 'resourceBudgets', 'privacy',
])
const BUDGET_KEYS = new Set([
  'maxPackageBytes', 'maxStorageBytes', 'maxConcurrentRequests', 'maxExecutionTimeMs',
])

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
function isNonEmptyString(value, max = 256) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max
}
function semver(value) {
  return typeof value === 'string' && /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/.test(value)
}
function compareVersions(a, b) {
  const left = a.split(/[.-]/).slice(0, 3).map(Number)
  const right = b.split(/[.-]/).slice(0, 3).map(Number)
  for (let i = 0; i < 3; i++) if (left[i] !== right[i]) return left[i] - right[i]
  return 0
}
function validDomain(domain) {
  if (typeof domain !== 'string' || domain !== domain.toLowerCase() || domain.includes('*')) return false
  if (domain.length > 253 || domain.endsWith('.') || domain === 'localhost' || domain.endsWith('.localhost') || domain.endsWith('.local')) return false
  if (/^\\d{1,3}(?:\\.\\d{1,3}){3}$/.test(domain)) return false
  const labels = domain.split('.')
  return labels.length >= 2 && labels.every(label =>
    label.length >= 1 && label.length <= 63 &&
    /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label),
  )
}
function addUnknownKeys(value, allowed, path, errors) {
  for (const key of Object.keys(value)) if (!allowed.has(key)) errors.push(`${path} contains unsupported field "${key}"`)
}
function addUniqueStrings(value, path, errors, validate = () => true) {
  if (!Array.isArray(value)) {
    errors.push(`${path} must be an array`)
    return
  }
  const seen = new Set()
  value.forEach((item, index) => {
    if (!isNonEmptyString(item)) errors.push(`${path}[${index}] must be a non-empty string`)
    else {
      if (seen.has(item)) errors.push(`${path} contains duplicate value "${item}"`)
      if (!validate(item)) errors.push(`${path} contains unsupported value "${item}"`)
      seen.add(item)
    }
  })
}

/**
 * Validate the v1 MiniApp manifest before build/upload/review/launch.
 * This is a structural/policy-boundary validator, not a substitute for
 * platform-owned quotas, signing, digest verification or runtime enforcement.
 */
export function validateMiniAppManifest(manifest, options = {}) {
  const errors = []
  const hostVersion = options.hostVersion ?? '1.0.0'
  if (!isRecord(manifest)) return ['manifest must be a JSON object']
  addUnknownKeys(manifest, ROOT_KEYS, 'manifest', errors)

  if (manifest.manifestVersion !== '1') errors.push('manifestVersion must be "1"')
  if (!isNonEmptyString(manifest.appId, 128) || !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(manifest.appId)) {
    errors.push('appId must be an opaque identifier using letters, digits, ".", "_", ":", or "-"')
  }
  if (!isNonEmptyString(manifest.name, 120)) errors.push('name must be a non-empty string of at most 120 characters')
  if (!semver(manifest.version)) errors.push('version must be a semantic version')

  if (!isRecord(manifest.entrypoints)) errors.push('entrypoints must be an object')
  else {
    if (!isNonEmptyString(manifest.entrypoints.main, 240)) errors.push('entrypoints.main is required')
    else if (manifest.entrypoints.main.startsWith('/') || manifest.entrypoints.main.includes('\\') ||
      manifest.entrypoints.main.split('/').some(part => part === '..' || part === '.' || part === '')) {
      errors.push('entrypoints.main must be a normalized relative path without traversal')
    }
    addUnknownKeys(manifest.entrypoints, new Set(['main']), 'entrypoints', errors)
  }

  if (!isRecord(manifest.runtime)) errors.push('runtime must be an object')
  else {
    addUnknownKeys(manifest.runtime, new Set(['apiVersion', 'minimumHostVersion']), 'runtime', errors)
    if (manifest.runtime.apiVersion !== '1.0') errors.push('runtime.apiVersion must be a supported version ("1.0")')
    if (!semver(manifest.runtime.minimumHostVersion)) errors.push('runtime.minimumHostVersion must be a semantic version')
    else if (semver(hostVersion) && compareVersions(manifest.runtime.minimumHostVersion, hostVersion) > 0) {
      errors.push(`runtime requires host ${manifest.runtime.minimumHostVersion}, current host is ${hostVersion}`)
    }
  }

  addUniqueStrings(manifest.permissions, 'permissions', errors, permission => ALLOWED_PERMISSIONS.has(permission))
  addUniqueStrings(manifest.networkDomains, 'networkDomains', errors, validDomain)

  if (!isRecord(manifest.resourceBudgets)) errors.push('resourceBudgets must be an object')
  else {
    addUnknownKeys(manifest.resourceBudgets, BUDGET_KEYS, 'resourceBudgets', errors)
    for (const key of BUDGET_KEYS) {
      const value = manifest.resourceBudgets[key]
      if (!Number.isSafeInteger(value) || value <= 0) errors.push(`resourceBudgets.${key} must be a positive safe integer`)
    }
  }

  if (!isRecord(manifest.privacy)) errors.push('privacy must be an object')
  else {
    addUnknownKeys(manifest.privacy, new Set(['policyUrl', 'dataPurposes']), 'privacy', errors)
    if (typeof manifest.privacy.policyUrl !== 'string') errors.push('privacy.policyUrl must be an HTTPS URL')
    else {
      try {
        const url = new URL(manifest.privacy.policyUrl)
        if (url.protocol !== 'https:' || !url.hostname || url.username || url.password) {
          errors.push('privacy.policyUrl must be an HTTPS URL without embedded credentials')
        }
      } catch {
        errors.push('privacy.policyUrl must be a valid HTTPS URL')
      }
    }
    addUniqueStrings(manifest.privacy.dataPurposes, 'privacy.dataPurposes', errors)
  }
  return errors
}

async function main() {
  const file = process.argv[2]
  if (!file) {
    process.stderr.write('Usage: node scripts/miniapp-manifest-validation.mjs <manifest.json>\\n')
    process.exitCode = 2
    return
  }
  let manifest
  try {
    manifest = JSON.parse(await readFile(file, 'utf8'))
  } catch (error) {
    process.stderr.write(`Unable to read/parse manifest: ${error.message}\\n`)
    process.exitCode = 2
    return
  }
  const errors = validateMiniAppManifest(manifest)
  if (errors.length) {
    process.stderr.write(errors.map(error => `- ${error}`).join('\\n') + '\\n')
    process.exitCode = 1
    return
  }
  process.stdout.write('MiniApp manifest v1 validation passed\\n')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
