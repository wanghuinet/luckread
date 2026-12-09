import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Pool } from 'pg'
import { captureWalletHold, createWalletHold, releaseWalletHold } from '../../src/wallet-holds-postgres.js'
import { createWalletAccount, postBalancedLedgerTransaction } from '../../src/ledger-posting-postgres.js'
import type { W07WebhookPostgresPool } from '../../src/payment-webhook-database-postgres.js'

const connectionString = process.env.PGURL
if (!connectionString) throw new Error('PGURL is required for the disposable PostgreSQL runtime rehearsal')

const pool = new Pool({ connectionString, max: 6 })
const suffix = randomUUID().replaceAll('-', '')
const creatorAccountId = `pay006_rt_creator_${suffix}`
const platformAccountId = `pay006_rt_platform_${suffix}`
const sourceId = `pay006_rt_source_${suffix}`
const now = new Date().toISOString()

async function createAccount(accountId: string, ownerType: 'CREATOR' | 'PLATFORM', accountCode: string, normalBalance: 'DEBIT' | 'CREDIT') {
  const result = await createWalletAccount(pool as unknown as W07WebhookPostgresPool, {
    accountId, ownerType, ownerId: sourceId, accountCode, currency: 'USD', normalBalance,
  })
  assert.equal(result.outcome, 'CREATED')
}

function makeHold(holdId: string, idempotencyKey: string, amountMinor: number, requestHash = 'a'.repeat(64)) {
  return {
    holdId, accountId: creatorAccountId, sourceType: 'PAYOUT', sourceId,
    idempotencyKey, requestHash, amountMinor, currency: 'USD', reasonCode: 'PAYOUT_REVIEW',
  }
}

async function main() {
  await createAccount(creatorAccountId, 'CREATOR', 'CREATOR_PAYABLE', 'CREDIT')
  await createAccount(platformAccountId, 'PLATFORM', 'PLATFORM_CLEARING', 'DEBIT')
  const opening = await postBalancedLedgerTransaction(pool as unknown as W07WebhookPostgresPool, {
    transactionId: `ltx_opening_${suffix}`, transactionType: 'OPENING_BALANCE',
    sourceType: 'PAY006_RUNTIME_REHEARSAL', sourceId,
    idempotencyKey: `ledger-opening:${suffix}`, requestHash: '0'.repeat(64),
    currency: 'USD', occurredAt: now,
    lines: [
      { accountId: platformAccountId, direction: 'DEBIT', amountMinor: 1000 },
      { accountId: creatorAccountId, direction: 'CREDIT', amountMinor: 1000 },
    ],
  })
  assert.equal(opening.outcome, 'POSTED')

  // Force both transactions to complete the initial empty idempotency lookup
  // before either can acquire the account/projection row lock.
  let initialLookups = 0
  let releaseInitialLookups!: () => void
  const bothInitialLookups = new Promise<void>(resolve => { releaseInitialLookups = resolve })
  const runtimePool = {
    query: pool.query.bind(pool),
    connect: async () => {
      const client = await pool.connect()
      let firstIdempotencyLookup = true
      return {
        query: async (sql: string, values?: unknown[]) => {
          const result = await client.query(sql, values)
          if (firstIdempotencyLookup && sql.startsWith('SELECT hold_id,account_id')) {
            firstIdempotencyLookup = false
            initialLookups += 1
            if (initialLookups === 2) releaseInitialLookups()
            await bothInitialLookups
          }
          return result
        },
        release: () => client.release(),
      }
    },
  } as unknown as W07WebhookPostgresPool

  const duplicate = makeHold(`hold_${suffix}`, `hold-idem:${suffix}`, 1000)
  const concurrent = await Promise.all([
    createWalletHold(runtimePool, duplicate),
    createWalletHold(runtimePool, duplicate),
  ])
  assert.equal(initialLookups, 2)
  assert.deepEqual(concurrent.map(result => result.outcome).sort(), ['ALREADY_HELD', 'HELD'])
  const persisted = await pool.query(
    'SELECT count(*)::int AS count FROM wallet_holds WHERE idempotency_key=$1',
    [duplicate.idempotencyKey],
  )
  assert.equal(persisted.rows[0]?.count, 1, 'concurrent duplicate must persist exactly one hold')

  const conflict = await createWalletHold(pool as unknown as W07WebhookPostgresPool, {
    ...duplicate, requestHash: 'b'.repeat(64),
  })
  assert.equal(conflict.outcome, 'IDEMPOTENCY_CONFLICT')

  const overdraw = await createWalletHold(pool as unknown as W07WebhookPostgresPool,
    makeHold(`hold_overdraw_${suffix}`, `hold-idem-overdraw:${suffix}`, 1, 'd'.repeat(64)))
  assert.deepEqual(overdraw, {
    outcome: 'INSUFFICIENT_AVAILABLE_BALANCE', holdId: `hold_overdraw_${suffix}`, availableMinor: '0',
  })

  assert.equal((await releaseWalletHold(pool as unknown as W07WebhookPostgresPool, duplicate.holdId)).outcome, 'RELEASED')
  assert.equal((await releaseWalletHold(pool as unknown as W07WebhookPostgresPool, duplicate.holdId)).outcome, 'ALREADY_RELEASED')

  const captureHold = makeHold(`hold_capture_${suffix}`, `hold-idem-capture:${suffix}`, 400, 'e'.repeat(64))
  assert.equal((await createWalletHold(pool as unknown as W07WebhookPostgresPool, captureHold)).outcome, 'HELD')
  const beforeCapture = await pool.query(
    `SELECT p.account_id,p.debit_total_minor::text AS projection_debit,p.credit_total_minor::text AS projection_credit,
      COALESCE(SUM(e.amount_minor) FILTER (WHERE e.direction='DEBIT'),0)::text AS ledger_debit,
      COALESCE(SUM(e.amount_minor) FILTER (WHERE e.direction='CREDIT'),0)::text AS ledger_credit
     FROM wallet_balance_projections p
     LEFT JOIN ledger_entries e ON e.account_id=p.account_id AND e.currency=p.currency
     LEFT JOIN ledger_transactions t ON t.transaction_id=e.transaction_id AND t.status IN ('POSTING','POSTED')
     WHERE p.account_id=ANY($1::text[]) GROUP BY p.account_id,p.debit_total_minor,p.credit_total_minor ORDER BY p.account_id`,
    [[creatorAccountId, platformAccountId]],
  )
  assert.equal(beforeCapture.rows.length, 2)
  for (const row of beforeCapture.rows) {
    assert.equal(row.projection_debit, row.ledger_debit, 'pre-capture debit projection must match immutable facts')
    assert.equal(row.projection_credit, row.ledger_credit, 'pre-capture credit projection must match immutable facts')
  }
  const transactionId = `ltx_capture_${suffix}`
  const capturePool = {
    query: pool.query.bind(pool),
    connect: async () => {
      const client = await pool.connect()
      return {
        query: async (sql: string, values?: unknown[]) => {
          if (sql.startsWith('INSERT INTO wallet_balance_projections')) {
            const accountId = String(values?.[0])
            const actual = await client.query(
              `SELECT COALESCE(SUM(e.amount_minor) FILTER (WHERE e.direction='DEBIT'),0)::text AS debit,
                COALESCE(SUM(e.amount_minor) FILTER (WHERE e.direction='CREDIT'),0)::text AS credit
               FROM ledger_entries e JOIN ledger_transactions t ON t.transaction_id=e.transaction_id
               WHERE e.account_id=$1 AND e.currency=$2 AND t.status IN ('POSTING','POSTED')`,
              [accountId, values?.[1]],
            )
            const current = await client.query(
              `SELECT a.normal_balance,p.debit_total_minor::text AS projection_debit,
                p.credit_total_minor::text AS projection_credit,p.balance_minor::text AS projection_balance,
                (CASE WHEN a.normal_balance='DEBIT' THEN $3::numeric-$4::numeric ELSE $4::numeric-$3::numeric END)::text AS expected_balance
               FROM wallet_accounts a JOIN wallet_balance_projections p ON p.account_id=a.account_id
               WHERE a.account_id=$1 AND a.currency=$2`,
              [accountId, values?.[1], actual.rows[0].debit, actual.rows[0].credit],
            )
            console.log(JSON.stringify({ captureProjectionCheck: { accountId, values, actual: actual.rows[0], current: current.rows[0] } }))
          }
          return client.query(sql, values)
        },
        release: () => client.release(),
      }
    },
  } as unknown as W07WebhookPostgresPool
  const captured = await captureWalletHold(capturePool, captureHold.holdId, {
    transactionId, transactionType: 'PAYOUT_CAPTURE', sourceType: 'PAYOUT', sourceId,
    idempotencyKey: `ledger-capture:${suffix}`, requestHash: 'f'.repeat(64), currency: 'USD',
    occurredAt: new Date().toISOString(),
    lines: [
      { accountId: creatorAccountId, direction: 'DEBIT', amountMinor: 400 },
      { accountId: platformAccountId, direction: 'CREDIT', amountMinor: 400 },
    ],
  })
  assert.deepEqual(captured, { outcome: 'CAPTURED', holdId: captureHold.holdId, transactionId })
  const facts = await pool.query(
    'SELECT t.status,h.status AS hold_status,h.capture_transaction_id,p.balance_minor::text AS creator_balance FROM ledger_transactions t JOIN wallet_holds h ON h.capture_transaction_id=t.transaction_id JOIN wallet_balance_projections p ON p.account_id=h.account_id WHERE t.transaction_id=$1',
    [transactionId],
  )
  assert.deepEqual(facts.rows[0], {
    status: 'POSTED', hold_status: 'CAPTURED', capture_transaction_id: transactionId, creator_balance: '600',
  })
  console.log(JSON.stringify({
    status: 'PASS', tested: [
      'two concurrent identical requests both pass initial empty idempotency lookup',
      'account lock serializes reservations and exactly one HELD record persists',
      'same key with different request hash is rejected',
      'over-reservation is rejected using ledger-derived available balance',
      'release is terminal and idempotent',
      'capture commits hold transition, balanced ledger facts and projection atomically',
    ],
  }, null, 2))
}

try {
  await main()
} finally {
  await pool.end()
}
