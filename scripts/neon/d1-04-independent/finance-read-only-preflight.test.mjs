import test from 'node:test'
import assert from 'node:assert/strict'
import { getFinanceCredentialDiagnostics } from './finance-read-only-preflight.mjs'

const contract = {
  databaseName: 'luckread_finance',
  neon: {
    poolerHost: 'ep-shy-pine-biudhqmc-pooler.c-5.ap-southeast-1.aws.neon.tech',
    schemaMigrationRole: 'luckread_finance_migrator',
  },
}

test('reports only booleans for a valid isolated Finance connection URL', () => {
  const diagnostics = getFinanceCredentialDiagnostics(
    'postgresql://luckread_finance_migrator:secret-value@ep-shy-pine-biudhqmc-pooler.c-5.ap-southeast-1.aws.neon.tech/luckread_finance?sslmode=require&channel_binding=require',
    contract,
  )
  assert.deepEqual(diagnostics, {
    urlParseable: true,
    poolerHostMatches: true,
    databaseMatches: true,
    usernameMatchesExpected: true,
    passwordPresent: true,
    tlsModeValid: true,
    channelBindingRequired: true,
  })
  assert.equal(JSON.stringify(diagnostics).includes('secret-value'), false)
})

test('identifies a runtime-role URL without revealing its username or password', () => {
  const diagnostics = getFinanceCredentialDiagnostics(
    'postgresql://luckread_finance_runtime:secret-value@ep-shy-pine-biudhqmc-pooler.c-5.ap-southeast-1.aws.neon.tech/luckread_finance?sslmode=require&channel_binding=require',
    contract,
  )
  assert.equal(diagnostics.usernameMatchesExpected, false)
  assert.equal(diagnostics.passwordPresent, true)
  assert.equal(JSON.stringify(diagnostics).includes('luckread_finance_runtime'), false)
  assert.equal(JSON.stringify(diagnostics).includes('secret-value'), false)
})

test('handles missing and malformed secrets without exposing their contents', () => {
  assert.equal(getFinanceCredentialDiagnostics('', contract).urlParseable, false)
  const diagnostics = getFinanceCredentialDiagnostics('not-a-database-url-with-secret', contract)
  assert.equal(diagnostics.urlParseable, false)
  assert.equal(JSON.stringify(diagnostics).includes('secret'), false)
})
