#!/usr/bin/env node
/**
 * Single repository-wide upstream dependency governance gate.
 * Static provenance checks do not prove byte-for-byte equivalence to upstream.
 */
import { execFile } from 'node:child_process'
import { readFile, access } from 'node:fs/promises'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const errors = []
const warnings = []
const fail = (message) => errors.push(message)
const warn = (message) => warnings.push(message)
const policyPath = 'contracts/dependencies/upstream-dependency-policy.v1.json'
const catalogPath = 'contracts/dependencies/dependency-catalog.v1.json'
const exceptionPath = 'contracts/dependencies/exception-registry.v1.json'
const productContractPath = 'contracts/payload/upstream-product-immutability.v1.json'

async function json(path) {
  try { return JSON.parse(await readFile(path, 'utf8')) }
  catch (error) { fail(path + ': unreadable/invalid JSON (' + error.message + ')'); return null }
}
const policy = await json(policyPath)
const catalog = await json(catalogPath)
const exceptions = await json(exceptionPath)
const productContract = await json(productContractPath)

if (!policy || policy.version !== '1.0.0' || policy.status !== 'ACTIVE') fail(policyPath + ': must be ACTIVE version 1.0.0')
if (!catalog || catalog.version !== '1.0.0' || catalog.status !== 'ACTIVE' || catalog.authority !== policyPath) fail(catalogPath + ': must be ACTIVE and point to the authoritative policy')
if (!exceptions || exceptions.version !== '1.0.0' || exceptions.status !== 'ACTIVE') fail(exceptionPath + ': must be ACTIVE version 1.0.0')
if (!productContract || productContract.version !== '1.0.0' || productContract.status !== 'ACTIVE' || productContract.rules?.upstreamSourceImmutable !== true) {
  fail(productContractPath + ': must be ACTIVE and preserve upstream source immutability')
} else {
  const products = new Set((productContract.products ?? []).map((item) => item.package))
  for (const name of ['payload', 'better-auth']) if (!products.has(name)) fail(productContractPath + ': missing immutable product ' + name)
  const mechanisms = new Set(productContract.rules?.forbiddenMechanisms ?? [])
  for (const name of ['source-modification','fork','vendoring','patch-package','monkey-patch','local-file-dependency']) {
    if (!mechanisms.has(name)) fail(productContractPath + ': missing forbidden mechanism ' + name)
  }
}

const globToRegExp = (glob) => new RegExp('^' + glob.replace(/[.+?^$()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$')
const protectedPatterns = (policy?.protectedPackages ?? []).map((pattern) => ({ pattern, regex: globToRegExp(pattern) }))
const isProtected = (name) => protectedPatterns.some(({ regex }) => regex.test(name))
const exactVersion = /^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?$/
const nonRegistry = /^(?:file:|link:|workspace:|git(?:\+|:)|https?:|github:)/i
const lifecycleKeys = ['preinstall', 'install', 'postinstall', 'prepare']

const allowedException = (manifest, command, doc) => {
  const entry = (exceptions?.exceptions ?? []).find((item) =>
    item.id === 'UPG-001-HYPERSWITCH-RN088' &&
    item.manifest === manifest &&
    item.implementation === 'app/scripts/apply-hyperswitch-rn88-compat.mjs' &&
    item.package === '@juspay-tech/react-native-hyperswitch' &&
    item.version === '1.3.6' &&
    item.status === 'PENDING_REMEDIATION' &&
    item.approval === 'NOT_GRANTED')
  return Boolean(entry && manifest === 'app/package.json' &&
    command === 'node scripts/apply-hyperswitch-rn88-compat.mjs' &&
    doc.dependencies?.[entry.package] === entry.version)
}

let tracked = []
try {
  const { stdout } = await execFileAsync('git', ['ls-files', '-z'], { maxBuffer: 12 * 1024 * 1024 })
  tracked = stdout.split('\0').filter(Boolean)
} catch (error) { fail('git ls-files failed: ' + error.message) }

const manifests = tracked.filter((path) => path.endsWith('package.json'))
const lockfiles = tracked.filter((path) => /(?:^|\/)(?:pnpm-lock\.yaml|package-lock\.json|yarn\.lock|npm-shrinkwrap\.json|bun\.lock|bun\.lockb)$/.test(path))
if (!manifests.includes('package.json')) fail('root package.json is missing from tracked manifest inventory')
if (!lockfiles.length) fail('No tracked package-manager lockfile found')

let dependencyCount = 0
let protectedCount = 0
const report = []
for (const path of manifests) {
  const doc = await json(path)
  if (!doc) continue
  const found = []
  for (const sectionName of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
    for (const [name, spec] of Object.entries(doc[sectionName] ?? {})) {
      dependencyCount++
      if (!isProtected(name)) continue
      protectedCount++
      found.push(name + '@' + spec)
      if (typeof spec !== 'string' || nonRegistry.test(spec)) fail(path + ': protected dependency ' + name + ' uses non-registry source ' + spec)
      else if (!exactVersion.test(spec)) fail(path + ': protected dependency ' + name + ' must be exact-pinned; found ' + spec)
    }
  }
  for (const sectionName of ['overrides', 'resolutions']) {
    for (const [name, value] of Object.entries(doc[sectionName] ?? {})) {
      if (isProtected(name) || Object.keys(value && typeof value === 'object' ? value : {}).some(isProtected)) {
        warn(path + ': review ' + sectionName + ' entry affecting protected package ' + name)
      }
    }
  }
  for (const key of lifecycleKeys) {
    const command = doc.scripts?.[key]
    if (!command) continue
    if (/patch-package|pnpm\s+patch|yarn\s+patch/i.test(command)) fail(path + ': ' + key + ' invokes dependency patching')
    if (/node_modules|apply-[^ ]*(?:compat|patch)|writeFile|writeFileSync/i.test(command)) {
      if (allowedException(path, command, doc)) warn(path + ': UPG-001 is documented as pending remediation; do not expand this source patch')
      else fail(path + ': suspicious ' + key + ' lifecycle script may modify installed dependency source: ' + command)
    }
  }
  if (doc.pnpm?.patchedDependencies && Object.keys(doc.pnpm.patchedDependencies).length) fail(path + ': pnpm.patchedDependencies is prohibited without a separately approved exception')
  report.push({ path, protected: found })
}

for (const path of tracked.filter((item) => /(?:^|\/)node_modules\/(?:payload|better-auth)(?:\/|$)/i.test(item))) {
  fail('committed installed copy of immutable upstream product is forbidden: ' + path)
}
for (const path of tracked.filter((item) =>
  /(?:^|\/)(?:patches?|patch-package|vendor|vendored|forks?|third_party|third-party)(?:\/|$)/i.test(item) &&
  /payload|better-auth/i.test(item))) {
  fail('tracked Payload/Better Auth patch, fork or vendored source requires explicit architecture exception: ' + path)
}
for (const path of tracked.filter((item) => /(?:^|\/)(?:patches?|patch-package)(?:\/|$)/i.test(item) || /\.(?:patch|diff)$/i.test(item))) {
  if (!/hyperswitch/i.test(path)) fail('tracked dependency patch artifact requires explicit architecture exception: ' + path)
  else warn('tracked Hyperswitch patch artifact requires UPG-001 remediation review: ' + path)
}

for (const path of lockfiles) {
  if (path.endsWith('.lockb')) continue
  const content = await readFile(path, 'utf8')
  if (/patchedDependencies\s*:/m.test(content) || /patch_hash:/m.test(content)) fail(path + ': lockfile contains dependency patch metadata')
}
for (const required of [catalogPath, 'contracts/dependencies/compatibility-matrix.v1.json', exceptionPath, productContractPath]) {
  try { await access(required) } catch { fail('required governance contract missing: ' + required) }
}

console.log('Upstream dependency governance inventory:')
console.log('  tracked manifests: ' + manifests.length)
console.log('  tracked lockfiles: ' + lockfiles.length)
console.log('  declared dependencies: ' + dependencyCount)
console.log('  protected declarations: ' + protectedCount)
for (const item of report) if (item.protected.length) console.log('  ' + item.path + ': ' + item.protected.join(', '))
for (const warning of warnings) console.warn('REVIEW: ' + warning)
if (errors.length) {
  console.error('Upstream dependency governance CI RED:')
  for (const error of errors) console.error('  - ' + error)
  process.exit(1)
}
console.log('Upstream dependency governance CI GREEN — static policy checks passed; review warnings remain visible.')
