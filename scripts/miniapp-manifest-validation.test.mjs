import test from 'node:test'
import assert from 'node:assert/strict'
import { validateMiniAppManifest } from './miniapp-manifest-validation.mjs'

const validManifest = () => ({
  manifestVersion: '1',
  appId: 'app_demo:001',
  name: 'Demo MiniApp',
  version: '1.0.0',
  entrypoints: { main: 'src/main' },
  runtime: { apiVersion: '1.0', minimumHostVersion: '1.0.0' },
  permissions: ['runtime.network.request', 'content.read'],
  networkDomains: ['api.example.com', 'cdn.example.com'],
  resourceBudgets: {
    maxPackageBytes: 1024 * 1024,
    maxStorageBytes: 1024 * 1024,
    maxConcurrentRequests: 4,
    maxExecutionTimeMs: 5000,
  },
  privacy: { policyUrl: 'https://developer.example/privacy', dataPurposes: ['deliver requested content'] },
})

test('accepts a complete manifest with exact domains and positive budgets', () => {
  assert.deepEqual(validateMiniAppManifest(validManifest()), [])
})

test('rejects unknown fields and undeclared privileged capabilities', () => {
  const manifest = validManifest()
  manifest.permissions.push('runtime.native.shell')
  manifest.privilegedWorkerAccess = true
  const errors = validateMiniAppManifest(manifest)
  assert.ok(errors.includes('permissions contains unsupported value "runtime.native.shell"'))
  assert.ok(errors.some(error => error.includes('privilegedWorkerAccess')))
})

test('rejects wildcard, malformed, duplicate, local and IP network destinations', () => {
  const manifest = validManifest()
  manifest.networkDomains = ['*.example.com', 'bad_domain.test', 'api.example.com', 'api.example.com', '127.0.0.1', 'service.local']
  const errors = validateMiniAppManifest(manifest)
  for (const value of ['*.example.com', 'bad_domain.test', '127.0.0.1', 'service.local']) {
    assert.ok(errors.some(error => error.includes(value)), `expected rejection for ${value}`)
  }
  assert.ok(errors.some(error => error.includes('duplicate value "api.example.com"')))
})

test('rejects unsafe privacy URLs, path traversal and zero placeholder quotas', () => {
  const manifest = validManifest()
  manifest.privacy.policyUrl = 'javascript:alert(1)'
  manifest.entrypoints.main = '../outside'
  manifest.resourceBudgets.maxPackageBytes = 0
  const errors = validateMiniAppManifest(manifest)
  assert.ok(errors.includes('privacy.policyUrl must be an HTTPS URL without embedded credentials'))
  assert.ok(errors.includes('entrypoints.main must be a normalized relative path without traversal'))
  assert.ok(errors.includes('resourceBudgets.maxPackageBytes must be a positive safe integer'))
})

test('rejects incompatible host and runtime ABI versions', () => {
  const manifest = validManifest()
  manifest.runtime.apiVersion = '2.0'
  manifest.runtime.minimumHostVersion = '2.0.0'
  const errors = validateMiniAppManifest(manifest, { hostVersion: '1.4.0' })
  assert.ok(errors.includes('runtime.apiVersion must be a supported version ("1.0")'))
  assert.ok(errors.includes('runtime requires host 2.0.0, current host is 1.4.0'))
})
