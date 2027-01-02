import assert from 'node:assert/strict'
import test from 'node:test'
import { isRetiredHistoricalSourcePath } from './d1-01-migration-manifest.mjs'

const order760 = {
  migrationId: 'D1-01-W01-AUTH-001-REGISTRATION-BATCH-0001',
}

test('allows only the retired source path pinned by the applied W01 order 760 migration', () => {
  assert.equal(
    isRetiredHistoricalSourcePath(order760, 'workers/W01-payload/src/auth/registration-persistence.ts'),
    true,
  )
  assert.equal(
    isRetiredHistoricalSourcePath(order760, 'workers/W01-payload/src/app/auth/register/route.ts'),
    true,
  )
})

test('does not allow other missing source paths or another migration to use the retirement exception', () => {
  assert.equal(
    isRetiredHistoricalSourcePath(order760, 'workers/W01-payload/src/auth/another-module.ts'),
    false,
  )
  assert.equal(
    isRetiredHistoricalSourcePath({ migrationId: 'D1-01-W02-0012_AUTH_REGISTRATION_AUTHORITY' },
      'workers/W01-payload/src/auth/registration-persistence.ts'),
    false,
  )
})
