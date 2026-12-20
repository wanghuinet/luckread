#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { readFile, writeFile, mkdir, lstat, readdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'
import { validateMiniAppManifest } from '../../../scripts/miniapp-manifest-validation.mjs'

const IGNORED = new Set(['.git', 'node_modules', '.lr', 'dist', 'coverage'])
const MAX_FILES = 2000

function fail(message, code = 1) {
  process.stderr.write(message + '\n')
  process.exitCode = code
}
function slugify(value) {
  return value.toLowerCase().trim().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48)
}
function manifestFor(name, slug) {
  return {
    manifestVersion: '1', appId: 'local.' + slug, name, version: '0.1.0',
    entrypoints: { main: 'src/main.js' },
    runtime: { apiVersion: '1.0', minimumHostVersion: '1.0.0' },
    permissions: [], networkDomains: [],
    resourceBudgets: { maxPackageBytes: 5 * 1024 * 1024, maxStorageBytes: 1024 * 1024, maxConcurrentRequests: 4, maxExecutionTimeMs: 5000 },
    privacy: { policyUrl: 'https://example.invalid/privacy', dataPurposes: [] },
  }
}
export async function createProject(name, destination = '.') {
  if (typeof name !== 'string' || !name.trim() || name.length > 120) throw new Error('Project name must contain 1-120 characters')
  const slug = slugify(name)
  if (!slug) throw new Error('Project name must contain at least one ASCII letter or digit')
  const root = path.resolve(destination, slug)
  await mkdir(root, { recursive: false })
  await mkdir(path.join(root, 'src'))
  await writeFile(path.join(root, 'miniapp.json'), JSON.stringify(manifestFor(name.trim(), slug), null, 2) + '\n', { flag: 'wx' })
  await writeFile(path.join(root, 'src/main.js'), "export function main() {\n  return { message: 'Hello from LuckRead MiniApp' }\n}\n", { flag: 'wx' })
  await writeFile(path.join(root, 'README.md'), '# ' + name.trim() + '\n\nCreated with the LuckRead MiniApp CLI.\n\n- Run lr validate to validate miniapp.json.\n- Run lr build to create a deterministic local package.\n\nStarter resource budgets are local development defaults, not production quotas. Obtain platform-issued limits before publication.\n', { flag: 'wx' })
  return root
}
function octal(value, width) {
  return value.toString(8).padStart(width - 1, '0') + '\0'
}
function tarHeader(name, size) {
  const nameBytes = Buffer.from(name)
  if (nameBytes.length > 100) throw new Error('Package path exceeds the supported 100-byte USTAR name: ' + name)
  const h = Buffer.alloc(512)
  nameBytes.copy(h, 0)
  Buffer.from(octal(0o644, 8)).copy(h, 100)
  Buffer.from(octal(0, 8)).copy(h, 108)
  Buffer.from(octal(0, 8)).copy(h, 116)
  Buffer.from(octal(size, 12)).copy(h, 124)
  Buffer.from(octal(0, 12)).copy(h, 136)
  h.fill(0x20, 148, 156)
  h[156] = 0x30
  Buffer.from('ustar\0').copy(h, 257)
  Buffer.from('00').copy(h, 263)
  const checksum = h.reduce((sum, byte) => sum + byte, 0)
  Buffer.from(checksum.toString(8).padStart(6, '0') + '\0 ').copy(h, 148)
  return h
}
async function collectFiles(root, current = root, output = []) {
  const entries = (await readdir(current, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name, 'en'))
  for (const entry of entries) {
    if (current === root && IGNORED.has(entry.name)) continue
    const absolute = path.join(current, entry.name)
    const info = await lstat(absolute)
    if (info.isSymbolicLink()) throw new Error('Symbolic links are not allowed in MiniApp packages: ' + path.relative(root, absolute))
    if (info.isDirectory()) await collectFiles(root, absolute, output)
    else if (info.isFile()) {
      const relative = path.relative(root, absolute).split(path.sep).join('/')
      if (!relative || relative.startsWith('../') || path.isAbsolute(relative)) throw new Error('Package contains an unsafe path')
      output.push({ absolute, relative, size: info.size })
      if (output.length > MAX_FILES) throw new Error('Package exceeds the ' + MAX_FILES + ' file limit')
    } else throw new Error('Unsupported filesystem entry in package: ' + path.relative(root, absolute))
  }
  return output
}
export async function buildProject(projectDir) {
  const root = path.resolve(projectDir)
  const manifest = JSON.parse(await readFile(path.join(root, 'miniapp.json'), 'utf8'))
  const errors = validateMiniAppManifest(manifest)
  if (errors.length) throw new Error('Manifest validation failed:\n' + errors.map(e => '- ' + e).join('\n'))
  const files = await collectFiles(root)
  if (!files.some(file => file.relative === manifest.entrypoints.main)) throw new Error('Manifest entrypoints.main does not identify a packaged file')
  const totalBytes = files.reduce((sum, file) => sum + file.size, 0)
  if (totalBytes > manifest.resourceBudgets.maxPackageBytes) throw new Error('Package source bytes exceed manifest.resourceBudgets.maxPackageBytes')
  const chunks = []
  for (const file of files) {
    const data = await readFile(file.absolute)
    chunks.push(tarHeader(file.relative, data.length), data)
    const padding = (512 - (data.length % 512)) % 512
    if (padding) chunks.push(Buffer.alloc(padding))
  }
  chunks.push(Buffer.alloc(1024))
  const archive = gzipSync(Buffer.concat(chunks), { level: 9, mtime: 0 })
  const digest = createHash('sha256').update(archive).digest('hex')
  const outputDir = path.join(root, '.lr', 'build')
  await mkdir(outputDir, { recursive: true })
  const output = path.join(outputDir, slugify(manifest.name) + '-' + manifest.version + '-' + digest.slice(0, 16) + '.tar.gz')
  await writeFile(output, archive)
  return { output, digest, archiveBytes: archive.length, sourceBytes: totalBytes, fileCount: files.length }
}
export async function runCli(argv = process.argv.slice(2), cwd = process.cwd()) {
  const [command, ...args] = argv
  if (command === 'create') {
    if (!args[0]) return fail('Usage: lr create <project-name> [destination]', 2)
    try { process.stdout.write('Created MiniApp project: ' + await createProject(args[0], args[1] ?? cwd) + '\n') }
    catch (error) { fail(error.message) }
    return
  }
  if (command === 'validate') {
    const file = path.resolve(cwd, args[0] ?? 'miniapp.json')
    try {
      const errors = validateMiniAppManifest(JSON.parse(await readFile(file, 'utf8')))
      if (errors.length) fail(errors.map(e => '- ' + e).join('\n'))
      else process.stdout.write('MiniApp manifest v1 validation passed\n')
    } catch (error) { fail('Unable to validate manifest: ' + error.message, 2) }
    return
  }
  if (command === 'build') {
    try { process.stdout.write(JSON.stringify(await buildProject(path.resolve(cwd, args[0] ?? '.')), null, 2) + '\n') }
    catch (error) { fail(error.message) }
    return
  }
  if (command === 'doctor') {
    const issues = []
    if (Number(process.versions.node.split('.')[0]) < 24) issues.push('Node.js 24 or newer is required')
    const manifestPath = path.resolve(cwd, args[0] ?? 'miniapp.json')
    try { JSON.parse(await readFile(manifestPath, 'utf8')) }
    catch { issues.push('No readable miniapp.json at ' + manifestPath) }
    if (issues.length) fail(issues.map(issue => '- ' + issue).join('\n'))
    else process.stdout.write('MiniApp CLI environment is ready\n')
    return
  }
  if (command === '--help' || command === '-h' || command === undefined) {
    process.stdout.write('LuckRead MiniApp CLI\n\nCommands:\n  lr create <name> [destination]\n  lr validate [manifest.json]\n  lr build [project-directory]\n  lr doctor [manifest.json]\n')
    return
  }
  fail('Unknown command: ' + command + '. Run lr --help.', 2)
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await runCli()
