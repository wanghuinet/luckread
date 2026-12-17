import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const workerRoot = resolve(repositoryRoot, 'workers/W02-identity')
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'))
const contract = readJson(resolve(repositoryRoot, 'contracts/dependencies/better-auth-version.v1.json'))
const manifest = readJson(resolve(workerRoot, 'package.json'))
const requireFromW02 = createRequire(pathToFileURL(resolve(workerRoot, 'package.json')))
const readInstalled = (name) => readJson(resolve(workerRoot, 'node_modules', ...name.split('/'), 'package.json'))

assert.equal(manifest.dependencies?.[contract.runtimePackage], contract.targetVersion,
  'W02 runtime manifest must match the approved Better Auth target')
assert.equal(manifest.devDependencies?.[contract.cliPackage], contract.targetVersion,
  'W02 CLI manifest must match the approved Better Auth target')
assert.equal(manifest.dependencies?.['@better-auth/utils'],
  contract.independentlyVersionedPackages?.['@better-auth/utils'],
  '@better-auth/utils is independently versioned and must match its own pin')
assert.equal(manifest.dependencies?.pg, contract.postgresDriver, 'W02 PostgreSQL driver pin drifted')
assert.equal(readInstalled(contract.runtimePackage).version, contract.targetVersion,
  'Installed Better Auth runtime does not match the approved target')
assert.equal(readInstalled(contract.cliPackage).version, contract.targetVersion,
  'Installed Better Auth CLI does not match the approved target')
assert.equal(readInstalled('@better-auth/utils').version,
  contract.independentlyVersionedPackages?.['@better-auth/utils'],
  'Installed @better-auth/utils does not match its independent pin')
await import(pathToFileURL(requireFromW02.resolve('better-auth')))
await import(pathToFileURL(requireFromW02.resolve('better-auth/plugins')))
await import(pathToFileURL(requireFromW02.resolve('@better-auth/utils/otp')))
console.log('W02_BETTER_AUTH_VERSION_CONTRACT=PASS ' + contract.targetVersion)
