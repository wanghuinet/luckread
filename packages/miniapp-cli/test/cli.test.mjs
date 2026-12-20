import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { buildProject, createProject } from '../src/cli.mjs'

test('creates a valid starter project and deterministic content-addressed archive', async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'lr-miniapp-cli-'))
  try {
    const project = await createProject('Sample Reader', temp)
    const manifest = JSON.parse(await readFile(path.join(project, 'miniapp.json'), 'utf8'))
    assert.equal(manifest.appId, 'local.sample-reader')
    const first = await buildProject(project)
    const second = await buildProject(project)
    assert.equal(first.digest, second.digest)
    assert.equal(first.fileCount, 3)
    assert.ok(first.archiveBytes > 0)
  } finally { await rm(temp, { recursive: true, force: true }) }
})

test('rejects package paths containing symbolic links', async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'lr-miniapp-cli-link-'))
  try {
    const project = await createProject('Link Test', temp)
    const outside = path.join(temp, 'outside.txt')
    await writeFile(outside, 'not part of the app')
    await symlink(outside, path.join(project, 'src', 'escape.txt'))
    await assert.rejects(buildProject(project), /Symbolic links are not allowed/)
  } finally { await rm(temp, { recursive: true, force: true }) }
})

test('rejects source packages that exceed the manifest package budget', async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'lr-miniapp-cli-budget-'))
  try {
    const project = await createProject('Budget Test', temp)
    const manifestPath = path.join(project, 'miniapp.json')
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
    manifest.resourceBudgets.maxPackageBytes = 8
    await writeFile(manifestPath, JSON.stringify(manifest))
    await assert.rejects(buildProject(project), /exceed manifest.resourceBudgets.maxPackageBytes/)
  } finally { await rm(temp, { recursive: true, force: true }) }
})
