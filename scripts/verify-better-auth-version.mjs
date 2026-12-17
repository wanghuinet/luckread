import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const workerRoot = resolve(repositoryRoot, 'workers/W02-identity')
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'))
const contract = readJson(resolve(repositoryRoot, 'contracts/dependencies/better-auth-version.v1.json'))

for (const clientManifestPath of ['app/package.json', 'workers/W01-payload/package.json']) {
  const clientManifest = readJson(resolve(repositoryRoot, clientManifestPath))
  const directProviderDependencies = Object.keys({
    ...clientManifest.dependencies,
    ...clientManifest.devDependencies,
  }).filter((name) => name === 'better-auth' || name.startsWith('@better-auth/'))
  assert.deepEqual(directProviderDependencies, [],
    clientManifestPath + ' must use LuckRead-owned W01/W02 APIs, not a direct Better Auth SDK')
}
const manifest = readJson(resolve(workerRoot, 'package.json'))
const requireFromW02 = createRequire(pathToFileURL(resolve(workerRoot, 'package.json')))
const readInstalled = (name) => readJson(resolve(workerRoot, 'node_modules', ...name.split('/'), 'package.json'))

const providerPackageImportAllowlist = new Set([
  'src/auth/better-auth.ts',
  'src/auth/provider/better-auth-otp.ts',
])
const providerImplementationImportAllowlist = new Set([
  'src/auth/identity-provider.ts',
  'src/auth/identity-provider.test.ts',
  'src/auth/better-auth.ts',
  'src/auth/neon-postgres-schema.config.ts',
  'src/auth/neon-postgres-runtime-test.config.ts',
  'scripts/neon/w02-better-auth-postgres-runtime-rehearsal.ts',
])
const sourceFiles = []
function collectSourceFiles(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'artifacts') continue
    const absolute = resolve(directory, entry.name)
    if (entry.isDirectory()) collectSourceFiles(absolute)
    else if (/\.(?:ts|tsx|js|mjs|cjs)$/.test(entry.name)) sourceFiles.push(absolute)
  }
}
collectSourceFiles(resolve(workerRoot, 'src'))
collectSourceFiles(resolve(workerRoot, 'scripts'))
for (const absolute of sourceFiles) {
  const relative = absolute.slice(workerRoot.length + 1).replaceAll('\\', '/')
  const source = readFileSync(absolute, 'utf8')
  const providerImports = /(?:from\s*|import\s*\()\s*['"](?:better-auth(?:\/[^'"]*)?|@better-auth\/[^'"]+)['"]/
  if (providerImports.test(source) && !providerPackageImportAllowlist.has(relative)) {
    throw new Error('Better Auth package import escaped the provider adapter: ' + relative)
  }
  const importsProviderImplementation = /from\s*['"][^'"]*\/better-auth\.js['"]/.test(source)
  if (importsProviderImplementation && !providerImplementationImportAllowlist.has(relative)) {
    throw new Error('Better Auth implementation import escaped approved adapter/config/test boundary: ' + relative)
  }
}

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
