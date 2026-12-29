#!/usr/bin/env node
import { readdir, readFile, mkdir, writeFile } from 'node:fs/promises'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const ts = require(process.env.TYPESCRIPT_PATH || 'typescript')

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const SOURCE_ROOTS = [
  { root: 'app/app', surface: 'native-app', routeKind: 'expo-router' },
  { root: 'workers/W01-payload/src/app/(frontend)', surface: 'w01-web-route-group', routeKind: 'next-app-router' },
  { root: 'workers/W01-payload/src/app/(twitter-clone)', surface: 'w01-twitter-route-group', routeKind: 'next-app-router' },
]
const SCAN_ROOTS = [
  { root: 'app', surface: 'native-app' },
  { root: 'workers/W01-payload/src', surface: 'w01-shared-runtime' },
]
const EXTENSIONS = new Set(['.ts', '.tsx'])
const NON_UI_ATTRIBUTES = new Set([
  'className', 'style', 'id', 'key', 'ref', 'role', 'type', 'name', 'href', 'src',
  'target', 'rel', 'method', 'action', 'htmlFor', 'tabIndex', 'disabled', 'hidden',
  'draggable', 'spellCheck', 'autoComplete', 'inputMode', 'data-testid',
])
const UI_ATTRIBUTES = new Set([
  'aria-label', 'aria-description', 'aria-placeholder', 'placeholder', 'title',
  'alt', 'label', 'accessibilityLabel', 'accessibilityHint',
  'emptyText', 'helperText', 'errorMessage', 'submitText', 'cancelText', 'description', 'message', 'caption', 'text', 'hint',
])

async function walk(directory) {
  let entries
  try { entries = await readdir(directory, { withFileTypes: true }) } catch { return [] }
  const files = []
  for (const entry of entries) {
    const path = resolve(directory, entry.name)
    if (entry.isDirectory()) files.push(...await walk(path))
    else if (entry.isFile() && EXTENSIONS.has(entry.name.slice(entry.name.lastIndexOf('.')))) files.push(path)
  }
  return files
}

const textValue = (node) => {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text
  return null
}

export function extractUiStringCandidates(source, filePath = '<memory>') {
  const sourceFile = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true, filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const findings = []
  const add = (node, kind, value, attribute = null) => {
    const normalized = value.replace(/\s+/g, ' ').trim()
    if (!normalized || normalized.length < 2 || /^[-_./:#{}]+$/.test(normalized)) return
    const position = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile))
    findings.push({
      file: filePath,
      line: position.line + 1,
      column: position.character + 1,
      kind,
      ...(attribute ? { attribute } : {}),
      value: normalized,
    })
  }

  const visit = (node) => {
    if (ts.isJsxText(node)) add(node, 'jsx-text', node.getText(sourceFile))
    if (ts.isJsxAttribute(node)) {
      const name = node.name.getText(sourceFile)
      if (!NON_UI_ATTRIBUTES.has(name) && UI_ATTRIBUTES.has(name)) {
        const initializer = node.initializer
        if (initializer && ts.isStringLiteral(initializer)) add(initializer, 'jsx-attribute', initializer.text, name)
        else if (initializer && ts.isJsxExpression(initializer) && initializer.expression) {
          const value = textValue(initializer.expression)
          if (value !== null) add(initializer.expression, 'jsx-attribute', value, name)
        }
      }
    }
    if (ts.isJsxExpression(node) && node.expression) {
      const value = textValue(node.expression)
      if (value !== null && node.parent && (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))) {
        add(node.expression, 'jsx-expression-text', value)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return findings
}

function classifyRoute(sourceRoot, file) {
  const relativePath = relative(sourceRoot.root, file).replaceAll('\\\\', '/')
  const leaf = relativePath.split('/').at(-1) ?? ''
  const isExpo = sourceRoot.routeKind === 'expo-router'
  let kind
  if (isExpo) {
    if (leaf === '_layout.tsx' || leaf === '_layout.ts') kind = 'layout'
    else if (leaf === '+not-found.tsx' || leaf === '+not-found.ts') kind = 'not-found'
    else if (leaf === '+html.tsx' || leaf === '+html.ts') kind = 'framework'
    else kind = 'route'
  } else {
    kind = /^(page|layout|loading|error|not-found)\.tsx?$/.exec(leaf)?.[1] ?? 'component-or-route-support'
  }
  const routePath = relativePath
    .replace(/\/(page|layout|loading|error|not-found|index)\.tsx?$/, '')
    .replace(/\.(tsx?|jsx?)$/, '')
    .split('/')
    .filter((segment) => !/^\(.+\)$/.test(segment) && segment !== 'index')
    .join('/')
  return { routePath: '/' + routePath.replace(/^\/+/, ''), fileKind: kind }
}

export async function buildGlobalUiInventory(root = ROOT) {
  const routeFiles = []
  const scannedFiles = []
  const findings = []
  for (const sourceRoot of SOURCE_ROOTS) {
    const absoluteRoot = resolve(root, sourceRoot.root)
    const files = await walk(absoluteRoot)
    for (const absoluteFile of files) {
      const relativeFile = relative(root, absoluteFile).replaceAll('\\\\', '/')
      const route = classifyRoute(sourceRoot, absoluteFile)
      routeFiles.push({
        surface: sourceRoot.surface,
        routeKind: sourceRoot.routeKind,
        sourceFile: relativeFile,
        ...route,
      })
    }
  }
  for (const scanRoot of SCAN_ROOTS) {
    const absoluteRoot = resolve(root, scanRoot.root)
    const files = (await walk(absoluteRoot)).filter((file) => {
      const segments = relative(absoluteRoot, file).split('/')
      const excluded = new Set(['test', 'tests', '__tests__', 'migration', 'migrations', 'generated', 'node_modules', 'admin'])
      return !segments.some((segment) => excluded.has(segment.toLowerCase()) || segment === '(payload)')
    })
    for (const absoluteFile of files) {
      const relativeFile = relative(root, absoluteFile).replaceAll('\\\\', '/')
      scannedFiles.push({ surface: scanRoot.surface, sourceFile: relativeFile })
      const source = await readFile(absoluteFile, 'utf8')
      findings.push(...extractUiStringCandidates(source, relativeFile))
    }
  }
  const bySurface = Object.fromEntries(SCAN_ROOTS.map(({ surface }) => [surface, {
    scannedSourceFiles: scannedFiles.filter((item) => item.surface === surface).length,
    candidateStringCount: findings.filter((item) => scannedFiles.some((file) => file.surface === surface && file.sourceFile === item.file)).length,
    routeSourceFiles: routeFiles.filter((item) => (surface === 'native-app' && item.surface === 'native-app') || (surface === 'w01-shared-runtime' && item.surface.startsWith('w01-'))).length,
    routeEntryFiles: routeFiles.filter((item) => ((surface === 'native-app' && item.surface === 'native-app') || (surface === 'w01-shared-runtime' && item.surface.startsWith('w01-'))) && ['route', 'page'].includes(item.fileKind)).length,
    layoutFiles: routeFiles.filter((item) => ((surface === 'native-app' && item.surface === 'native-app') || (surface === 'w01-shared-runtime' && item.surface.startsWith('w01-'))) && item.fileKind === 'layout').length,
  }]))
  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    routeRoots: SOURCE_ROOTS.map(({ root: path, surface, routeKind }) => ({ path, surface, routeKind })),
    scanRoots: SCAN_ROOTS,
    classificationNotes: [
      'Route source-file counts are not unique user-visible screen counts; layouts and supporting files are listed separately.',
      'W01 route groups are kept separate; hostnames and Web-versus-H5 delivery must be verified from deployment/domain configuration before assigning a client surface.',
      'String findings are JSX/TSX candidates for human review, not a definitive list of translatable strings. Dynamic values, API errors, accessibility copy, and strings assembled outside JSX may require additional extraction.',
      'A candidate is not counted as translated or untranslated until its rendering path and localization API usage are reviewed.',
      'Test, migration, generated, node_modules, admin, and the separate Payload admin route group are excluded from the user-facing TSX candidate scan.',
    ],
    summary: {
      routeSourceFiles: routeFiles.length,
      scannedSourceFiles: scannedFiles.length,
      candidateStringCount: findings.length,
      bySurface,
    },
    routeFiles: routeFiles.sort((a, b) => a.surface.localeCompare(b.surface) || a.sourceFile.localeCompare(b.sourceFile)),
    scannedFiles: scannedFiles.sort((a, b) => a.surface.localeCompare(b.surface) || a.sourceFile.localeCompare(b.sourceFile)),
    stringCandidates: findings.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column),
  }
}

async function main() {
  const args = process.argv.slice(2)
  const reportIndex = args.indexOf('--report')
  const reportPath = reportIndex >= 0 ? args[reportIndex + 1] : null
  const report = await buildGlobalUiInventory()
  if (reportPath) {
    const target = resolve(ROOT, reportPath)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, `${JSON.stringify(report, null, 2)}\n`)
    process.stdout.write(`Wrote global UI inventory: ${target}\n`)
  }
  process.stdout.write(`${JSON.stringify({ summary: report.summary, routeRoots: report.routeRoots, scanRoots: report.scanRoots }, null, 2)}\n`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
