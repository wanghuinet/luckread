import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildGlobalUiInventory, extractUiStringCandidates } from './inventory-global-ui.mjs'

test('extracts JSX text and user-facing attributes while ignoring implementation attributes', () => {
  const source = `
    export function Example() {
      return <section className="layout" data-testid="hero">
        Welcome to LuckRead
        <input placeholder="Search posts" aria-label={'Search'} />
        <View accessibilityRole="button" />
        <a href="/about" title="About LuckRead">About us</a>
      </section>
    }
  `
  const findings = extractUiStringCandidates(source, 'Example.tsx')
  assert.ok(findings.some((item) => item.value === 'Welcome to LuckRead'))
  assert.ok(findings.some((item) => item.attribute === 'placeholder' && item.value === 'Search posts'))
  assert.ok(findings.some((item) => item.attribute === 'aria-label' && item.value === 'Search'))
  assert.ok(findings.some((item) => item.value === 'About us'))
  assert.equal(findings.some((item) => item.value === 'layout'), false)
  assert.equal(findings.some((item) => item.value === '/about'), false)
  assert.equal(findings.some((item) => item.value === 'button'), false)
})

test('builds a deterministic source inventory for the three existing client route roots', async () => {
  const root = await mkdtemp(join(tmpdir(), 'luckread-i18n-'))
  try {
    await mkdir(join(root, 'app/app'), { recursive: true })
    await mkdir(join(root, 'app/components'), { recursive: true })
    await mkdir(join(root, 'workers/W01-payload/src/app/(frontend)'), { recursive: true })
    await mkdir(join(root, 'workers/W01-payload/src/app/(twitter-clone)'), { recursive: true })
    await mkdir(join(root, 'workers/W01-payload/src/app/(payload)'), { recursive: true })
    await writeFile(join(root, 'app/app/index.tsx'), 'export default () => <Text>Native home</Text>')
    await writeFile(join(root, 'app/app/_layout.tsx'), 'export default () => <Text>Native layout</Text>')
    await writeFile(join(root, 'app/components/Shared.tsx'), 'export default () => <Text>Shared button</Text>')
    await writeFile(join(root, 'workers/W01-payload/src/app/(frontend)/page.tsx'), 'export default () => <main>Public home</main>')
    await writeFile(join(root, 'workers/W01-payload/src/app/(twitter-clone)/page.tsx'), 'export default () => <main>Social home</main>')
    await writeFile(join(root, 'workers/W01-payload/src/app/(payload)/page.tsx'), 'export default () => <main>Admin page</main>')
    const report = await buildGlobalUiInventory(root)
    assert.equal(report.summary.routeSourceFiles, 4)
    assert.equal(report.summary.scannedSourceFiles, 5)
    assert.equal(report.summary.candidateStringCount, 5)
    assert.equal(report.summary.bySurface['native-app'].scannedSourceFiles, 3)
    assert.equal(report.routeFiles.find((item) => item.sourceFile === 'app/app/index.tsx').fileKind, 'route')
    assert.equal(report.routeFiles.find((item) => item.sourceFile === 'app/app/_layout.tsx').fileKind, 'layout')
    assert.equal(report.summary.bySurface['w01-shared-runtime'].scannedSourceFiles, 2)
    assert.equal(report.routeFiles.filter((item) => item.surface === 'w01-web-route-group').length, 1)
    assert.equal(report.routeFiles.filter((item) => item.surface === 'w01-twitter-route-group').length, 1)
    assert.equal(report.summary.bySurface['native-app'].routeEntryFiles, 1)
    assert.equal(report.summary.bySurface['w01-shared-runtime'].routeEntryFiles, 2)
    assert.ok(report.classificationNotes.some((note) => note.includes('Web-versus-H5')))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
