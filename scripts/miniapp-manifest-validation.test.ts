import { describe, expect, it } from 'vitest'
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
  privacy: {
    policyUrl: 'https://developer.example/privacy',
    dataPurposes: ['deliver requested content'],
  },
})

describe('MiniApp manifest v1 validator', () => {
  it('accepts a complete manifest with exact domains and positive budgets', () => {
    expect(validateMiniAppManifest(validManifest())).toEqual([])
  })

  it('rejects unknown fields and undeclared privileged capabilities', () => {
    const manifest = validManifest()
    manifest.permissions.push('runtime.native.shell')
    manifest.privilegedWorkerAccess = true
    const errors = validateMiniAppManifest(manifest)
    expect(errors).toContain('permissions contains unsupported value "runtime.native.shell"')
    expect(errors.some(error => error.includes('privilegedWorkerAccess'))).toBe(true)
  })

  it('rejects wildcard, malformed and duplicate network domains', () => {
    const manifest = validManifest()
    manifest.networkDomains = ['*.example.com', 'bad_domain.test', 'api.example.com', 'api.example.com', '127.0.0.1', 'service.local']
    const errors = validateMiniAppManifest(manifest)
    expect(errors.some(error => error.includes('*.example.com'))).toBe(true)
    expect(errors.some(error => error.includes('bad_domain.test'))).toBe(true)
    expect(errors.some(error => error.includes('127.0.0.1'))).toBe(true)
    expect(errors.some(error => error.includes('service.local'))).toBe(true)
    expect(errors.some(error => error.includes('duplicate value "api.example.com"'))).toBe(true)
  })

  it('rejects unsafe privacy URLs, path traversal and zero placeholder quotas', () => {
    const manifest = validManifest()
    manifest.privacy.policyUrl = 'javascript:alert(1)'
    manifest.entrypoints.main = '../outside'
    manifest.resourceBudgets.maxPackageBytes = 0
    const errors = validateMiniAppManifest(manifest)
    expect(errors).toContain('privacy.policyUrl must be an HTTPS URL without embedded credentials')
    expect(errors).toContain('entrypoints.main must be a normalized relative path without traversal')
    expect(errors).toContain('resourceBudgets.maxPackageBytes must be a positive safe integer')
  })

  it('rejects incompatible host and runtime ABI versions', () => {
    const manifest = validManifest()
    manifest.runtime.apiVersion = '2.0'
    manifest.runtime.minimumHostVersion = '2.0.0'
    const errors = validateMiniAppManifest(manifest, { hostVersion: '1.4.0' })
    expect(errors).toContain('runtime.apiVersion must be a supported version ("1.0")')
    expect(errors).toContain('runtime requires host 2.0.0, current host is 1.4.0')
  })
})
