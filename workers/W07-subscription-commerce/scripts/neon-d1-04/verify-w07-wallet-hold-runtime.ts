import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Pool } from 'pg'
import { captureWalletHold, createWalletHold, releaseWalletHold, reversePostedLedgerTransaction } from '../../src/wallet-holds-postgres.js'
import { createWalletAccount, postBalancedLedgerTransaction } from '../../src/ledger-posting-postgres.js'
import { changeWalletAccountStatusWithAudit } from '../../src/wallet-account-status-runtime.js'
import w06Worker from '../../../W06-governance/src/index.js'
import { closeW06ModerationPostgresRuntimeForTest } from '../../../W06-governance/src/neon/moderation-database-runtime.js'
import type { W07WebhookPostgresPool } from '../../src/payment-webhook-database-postgres.js'

const connectionString = process.env.PGURL
const governanceConnectionString = process.env.W06_PGURL
if (!connectionString) throw new Error('PGURL is required for the disposable PostgreSQL runtime rehearsal')
if (!governanceConnectionString) throw new Error('W06_PGURL is required for the disposable W06/W09 audit runtime rehearsal')

const pool = new Pool({ connectionString, max: 6 })
const governanceReadPool = new Pool({ connectionString: governanceConnectionString, max: 2 })
const suffix = randomUUID().replaceAll('-', '')
const creatorAccountId = `pay006_rt_creator_${suffix}`
const platformAccountId = `pay006_rt_platform_${suffix}`
const sourceId = `pay006_rt_source_${suffix}`
const now = new Date().toISOString()
const governanceBinding = { connectionString: governanceConnectionString }
const w06Env = { HYPERDRIVE_NEON_GOVERNANCE: governanceBinding }
const w06Service = {
  fetch: (request: Request) => w06Worker.fetch(request, w06Env as never),
} as unknown as Fetcher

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
  const reversalColumn = await pool.query(
    `SELECT data_type,is_nullable FROM information_schema.columns
     WHERE table_schema=current_schema() AND table_name='ledger_transactions'
       AND column_name='reversal_of_transaction_id'`,
  )
  assert.deepEqual(reversalColumn.rows, [{ data_type: 'text', is_nullable: 'YES' }],
    'reversal relation must be nullable PostgreSQL TEXT as declared by the entity contract')
  const reversalIndex = await pool.query(
    `SELECT indexdef FROM pg_indexes
     WHERE schemaname=current_schema() AND tablename='ledger_transactions'
       AND indexname='uq_ledger_transactions_reversal_of'`,
  )
  assert.equal(reversalIndex.rows.length, 1, 'reversal relation must have its canonical unique index')
  assert.match(reversalIndex.rows[0].indexdef, /UNIQUE INDEX .*\(reversal_of_transaction_id\) WHERE \(reversal_of_transaction_id IS NOT NULL\)/i,
    'only one non-null reversal may link to an original transaction')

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
  const captured = await captureWalletHold(pool as unknown as W07WebhookPostgresPool, captureHold.holdId, {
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

  // Exercise the actual W07 compensating-reversal runtime, not only the SQL guard.
  const reversalTransactionId = `ltx_reversal_${suffix}`
  const reversalHash = '9'.repeat(64)
  const reversal = await reversePostedLedgerTransaction(
    pool as unknown as W07WebhookPostgresPool,
    transactionId,
    reversalTransactionId,
    reversalHash,
    new Date().toISOString(),
  )
  assert.deepEqual(reversal, { outcome: 'POSTED', transactionId: reversalTransactionId })
  const reversalFacts = await pool.query(
    `SELECT original.status AS original_status, original.source_id AS original_source_id,
      reversal.status AS reversal_status, reversal.reversal_of_transaction_id,
      original_entry.account_id, original_entry.direction AS original_direction,
      original_entry.amount_minor::text AS original_amount,
      reversal_entry.direction AS reversal_direction,
      reversal_entry.amount_minor::text AS reversal_amount
     FROM ledger_transactions original
     JOIN ledger_entries original_entry ON original_entry.transaction_id=original.transaction_id
     JOIN ledger_transactions reversal ON reversal.reversal_of_transaction_id=original.transaction_id
     JOIN ledger_entries reversal_entry ON reversal_entry.transaction_id=reversal.transaction_id
       AND reversal_entry.account_id=original_entry.account_id
     WHERE original.transaction_id=$1 ORDER BY original_entry.sequence_no`,
    [transactionId],
  )
  assert.equal(reversalFacts.rows.length, 2, 'reversal must contain one exact opposite entry per original entry')
  for (const row of reversalFacts.rows) {
    assert.equal(row.original_status, 'POSTED')
    assert.equal(row.reversal_status, 'POSTED')
    assert.equal(row.reversal_of_transaction_id, transactionId)
    assert.equal(row.reversal_amount, row.original_amount)
    assert.equal(row.reversal_direction, row.original_direction === 'DEBIT' ? 'CREDIT' : 'DEBIT')
  }
  const reversalRetry = await reversePostedLedgerTransaction(
    pool as unknown as W07WebhookPostgresPool,
    transactionId,
    reversalTransactionId,
    reversalHash,
    new Date().toISOString(),
  )
  assert.deepEqual(reversalRetry, { outcome: 'ALREADY_POSTED', transactionId: reversalTransactionId })
  const reversalConflict = await reversePostedLedgerTransaction(
    pool as unknown as W07WebhookPostgresPool,
    transactionId,
    `ltx_reversal_conflict_${suffix}`,
    '8'.repeat(64),
    new Date().toISOString(),
  )
  assert.deepEqual(reversalConflict, { outcome: 'IDEMPOTENCY_CONFLICT', transactionId: reversalTransactionId })
  // Prepare an independent posted source transaction for the concurrent reversal race.
  const concurrentOriginalId = `ltx_concurrent_reversal_source_${suffix}`
  const concurrentOriginal = await postBalancedLedgerTransaction(pool as unknown as W07WebhookPostgresPool, {
    transactionId: concurrentOriginalId, transactionType: 'SALE',
    sourceType: 'ORDER', sourceId: `pay006_concurrent_reversal_${suffix}`,
    idempotencyKey: `ledger-concurrent-reversal-source:${suffix}`,
    requestHash: '6'.repeat(64), currency: 'USD', occurredAt: new Date().toISOString(),
    lines: [
      { accountId: platformAccountId, direction: 'DEBIT', amountMinor: 25 },
      { accountId: creatorAccountId, direction: 'CREDIT', amountMinor: 25 },
    ],
  })
  assert.equal(concurrentOriginal.outcome, 'POSTED')

  // A one-connection pool must be sufficient: reversal must reuse the session
  // holding its advisory lock instead of waiting forever for a second client.
  const singlePoolOriginalId = `ltx_single_pool_reversal_source_${suffix}`
  const singlePoolOriginal = await postBalancedLedgerTransaction(pool as unknown as W07WebhookPostgresPool, {
    transactionId: singlePoolOriginalId, transactionType: 'SALE',
    sourceType: 'ORDER', sourceId: `pay006_single_pool_reversal_${suffix}`,
    idempotencyKey: `ledger-single-pool-reversal-source:${suffix}`,
    requestHash: '3'.repeat(64), currency: 'USD', occurredAt: new Date().toISOString(),
    lines: [
      { accountId: platformAccountId, direction: 'DEBIT', amountMinor: 10 },
      { accountId: creatorAccountId, direction: 'CREDIT', amountMinor: 10 },
    ],
  })
  assert.equal(singlePoolOriginal.outcome, 'POSTED')
  const singleConnectionPool = new Pool({ connectionString, max: 1 })
  try {
    const singlePoolReversal = await reversePostedLedgerTransaction(
      singleConnectionPool as unknown as W07WebhookPostgresPool,
      singlePoolOriginalId, `ltx_single_pool_reversal_${suffix}`,
      '2'.repeat(64), new Date().toISOString(),
    )
    assert.deepEqual(singlePoolReversal, { outcome: 'POSTED', transactionId: `ltx_single_pool_reversal_${suffix}` })
  } finally {
    await singleConnectionPool.end()
  }

  // Release two independent callers into the per-original advisory lock together.
  // PostgreSQL must serialize them before either reads the existing reversal state.
  let lockAttempts = 0
  let releaseLockAttempts!: () => void
  const bothLockAttempts = new Promise<void>(resolve => { releaseLockAttempts = resolve })
  const concurrentReversalPool = {
    query: pool.query.bind(pool),
    connect: async () => {
      const client = await pool.connect()
      return {
        query: async (sql: string, values?: unknown[]) => {
          if (sql.startsWith('SELECT pg_advisory_lock(hashtextextended')) {
            lockAttempts += 1
            if (lockAttempts === 2) releaseLockAttempts()
            await bothLockAttempts
          }
          return client.query(sql, values)
        },
        release: () => client.release(),
      }
    },
  } as unknown as W07WebhookPostgresPool
  const concurrentReversals = await Promise.all([
    reversePostedLedgerTransaction(
      concurrentReversalPool, concurrentOriginalId, `ltx_concurrent_reversal_a_${suffix}`,
      '7'.repeat(64), new Date().toISOString(),
    ),
    reversePostedLedgerTransaction(
      concurrentReversalPool, concurrentOriginalId, `ltx_concurrent_reversal_b_${suffix}`,
      '8'.repeat(64), new Date().toISOString(),
    ),
  ])
  assert.equal(lockAttempts, 2, 'both concurrent reversal requests must contend on the same per-original advisory lock')
  assert.deepEqual(concurrentReversals.map(result => result.outcome).sort(), ['IDEMPOTENCY_CONFLICT', 'POSTED'])
  const concurrentWinner = concurrentReversals.find(result => result.outcome === 'POSTED')
  assert.ok(concurrentWinner, 'exactly one concurrent reversal must post')
  const concurrentRows = await pool.query(
    "SELECT transaction_id,status FROM ledger_transactions WHERE reversal_of_transaction_id=$1",
    [concurrentOriginalId],
  )
  assert.equal(concurrentRows.rows.length, 1, 'one original transaction must have exactly one reversal')
  assert.deepEqual(concurrentRows.rows[0], { transaction_id: concurrentWinner.transactionId, status: 'POSTED' })

  // Verify PostgreSQL rejects reversal links to a non-POSTED original, even if a caller bypasses W07.
  const pendingOriginalClient = await pool.connect()
  try {
    await pendingOriginalClient.query('BEGIN')
    const pendingOriginalId = `ltx_pending_reversal_source_${suffix}`
    await pendingOriginalClient.query(
      `INSERT INTO ledger_transactions
        (transaction_id,transaction_type,source_type,source_id,idempotency_key,request_hash,currency,status,occurred_at,created_at)
       VALUES ($1,'SALE','ORDER',$2,$3,$4,'USD','POSTING',now(),now())`,
      [pendingOriginalId, `pending_reversal_${suffix}`, `pending-source:${suffix}`, '1'.repeat(64)],
    )
    await assert.rejects(
      pendingOriginalClient.query(
        `INSERT INTO ledger_transactions
          (transaction_id,transaction_type,source_type,source_id,idempotency_key,request_hash,currency,status,occurred_at,created_at,reversal_of_transaction_id)
         VALUES ($1,'REVERSAL','ORDER',$2,$3,$4,'USD','POSTING',now(),now(),$5)`,
        [`ltx_bad_pending_reversal_${suffix}`, `pending_reversal_${suffix}`, `bad-pending-reversal:${suffix}`, '2'.repeat(64), pendingOriginalId],
      ),
      (error: unknown) => Boolean(error && typeof error === 'object' && 'code' in error && (error as { code?: string }).code === '23514'),
    )
  } finally {
    await pendingOriginalClient.query('ROLLBACK')
    pendingOriginalClient.release()
  }

  // Verify the database rejects a balanced but non-exact compensating transaction.
  // Use a distinct original because the concurrency case above already has its one reversal.
  const mismatchedOriginalId = `ltx_mismatched_reversal_source_${suffix}`
  const mismatchedOriginal = await postBalancedLedgerTransaction(pool as unknown as W07WebhookPostgresPool, {
    transactionId: mismatchedOriginalId, transactionType: 'SALE',
    sourceType: 'ORDER', sourceId: `pay006_mismatched_reversal_${suffix}`,
    idempotencyKey: `ledger-mismatched-reversal-source:${suffix}`,
    requestHash: '5'.repeat(64), currency: 'USD', occurredAt: new Date().toISOString(),
    lines: [
      { accountId: platformAccountId, direction: 'DEBIT', amountMinor: 25 },
      { accountId: creatorAccountId, direction: 'CREDIT', amountMinor: 25 },
    ],
  })
  assert.equal(mismatchedOriginal.outcome, 'POSTED')
  const mismatchedReversalClient = await pool.connect()
  try {
    await mismatchedReversalClient.query('BEGIN')
    const mismatchedId = `ltx_mismatched_reversal_${suffix}`
    await mismatchedReversalClient.query(
      `INSERT INTO ledger_transactions
        (transaction_id,transaction_type,source_type,source_id,idempotency_key,request_hash,currency,status,occurred_at,created_at,reversal_of_transaction_id)
       VALUES ($1,'REVERSAL','ORDER',$2,$3,$4,'USD','POSTING',now(),now(),$5)`,
      [mismatchedId, `pay006_mismatched_reversal_${suffix}`, `bad-exact-reversal:${suffix}`, '3'.repeat(64), mismatchedOriginalId],
    )
    await mismatchedReversalClient.query(
      `INSERT INTO ledger_entries
        (entry_id,transaction_id,sequence_no,account_id,direction,amount_minor,currency,source_type,source_id,created_at)
       VALUES
        ($1,$2,1,$3,'CREDIT',24,'USD','ORDER',$4,now()),
        ($5,$2,2,$6,'DEBIT',24,'USD','ORDER',$4,now())`,
      [`entry_bad_reversal_platform_${suffix}`, mismatchedId, platformAccountId,
        `pay006_mismatched_reversal_${suffix}`, `entry_bad_reversal_creator_${suffix}`, creatorAccountId],
    )
    await assert.rejects(
      mismatchedReversalClient.query(
        "UPDATE ledger_transactions SET status='POSTED',posted_at=now() WHERE transaction_id=$1",
        [mismatchedId],
      ),
      (error: unknown) => Boolean(error && typeof error === 'object' && 'code' in error && (error as { code?: string }).code === '23514'),
    )
  } finally {
    await mismatchedReversalClient.query('ROLLBACK')
    mismatchedReversalClient.release()
  }
  const cleanupReversalId = `ltx_mismatched_reversal_cleanup_${suffix}`
  const cleanupReversal = await reversePostedLedgerTransaction(
    pool as unknown as W07WebhookPostgresPool,
    mismatchedOriginalId,
    cleanupReversalId,
    '4'.repeat(64),
    new Date().toISOString(),
  )
  assert.deepEqual(cleanupReversal, { outcome: 'POSTED', transactionId: cleanupReversalId })

  const restored = await pool.query(
    'SELECT account_id,balance_minor::text AS balance_minor FROM wallet_balance_projections WHERE account_id=ANY($1::text[]) ORDER BY account_id',
    [[creatorAccountId, platformAccountId]],
  )
  assert.deepEqual(restored.rows, [
    { account_id: creatorAccountId, balance_minor: '1000' },
    { account_id: platformAccountId, balance_minor: '1000' },
  ], 'compensating reversal must restore both account projections to their pre-capture balances')
  // Exercise the real W06 Worker route and W09 PostgreSQL AuditEvent store before
  // W07's versioned wallet-account status compare-and-set.
  const statusInput = {
    accountId: creatorAccountId,
    expectedStatus: 'ACTIVE' as const,
    expectedVersion: 1,
    nextStatus: 'FROZEN' as const,
    reasonCode: 'RISK_REVIEW',
  }
  const actor = { userId: `pay006_rt_actor_${suffix}`, layer: 'L7' }
  const statusResult = await changeWalletAccountStatusWithAudit(
    { W06_GOVERNANCE: w06Service },
    pool as unknown as W07WebhookPostgresPool,
    actor,
    statusInput,
    `wallet-status-freeze-${suffix}`,
  )
  assert.equal(statusResult.statusChange.outcome, 'UPDATED')
  assert.equal(statusResult.statusChange.status, 'FROZEN')
  assert.equal(statusResult.statusChange.version, 2)

  const auditRows = await governanceReadPool.query(
    'SELECT event_id,action,target_type,target_id,reason,actor_json,before_json,after_json FROM audit_events WHERE event_id=$1',
    [statusResult.auditEventId],
  )
  assert.equal(auditRows.rows.length, 1, 'W06 must persist exactly one immutable W09 AuditEvent')
  assert.equal(auditRows.rows[0]?.action, 'wallet.account_status.changed')
  assert.equal(auditRows.rows[0]?.target_id, creatorAccountId)
  assert.equal(auditRows.rows[0]?.reason, 'RISK_REVIEW')
  assert.deepEqual(auditRows.rows[0]?.before_json, { status: 'ACTIVE', statusVersion: 1 })
  assert.deepEqual(auditRows.rows[0]?.after_json, { status: 'FROZEN', statusVersion: 2 })

  const retry = await changeWalletAccountStatusWithAudit(
    { W06_GOVERNANCE: w06Service },
    pool as unknown as W07WebhookPostgresPool,
    actor,
    statusInput,
    `wallet-status-freeze-${suffix}`,
  )
  assert.equal(retry.auditEventId, statusResult.auditEventId)
  assert.equal(retry.statusChange.outcome, 'ALREADY_APPLIED')
  const auditCount = await governanceReadPool.query(
    'SELECT count(*)::int AS count FROM audit_events WHERE event_id=$1',
    [statusResult.auditEventId],
  )
  assert.equal(auditCount.rows[0]?.count, 1, 'retry must not append a duplicate AuditEvent')

  await assert.rejects(
    changeWalletAccountStatusWithAudit(
      { W06_GOVERNANCE: w06Service },
      pool as unknown as W07WebhookPostgresPool,
      actor,
      { ...statusInput, reasonCode: 'DIFFERENT_REASON' },
      `wallet-status-freeze-${suffix}`,
    ),
    /W06_WALLET_STATUS_AUDIT_UNCONFIRMED/,
  )
  const unchanged = await pool.query(
    'SELECT status,status_version,last_status_audit_ref FROM wallet_accounts WHERE account_id=$1',
    [creatorAccountId],
  )
  assert.deepEqual(unchanged.rows[0], {
    status: 'FROZEN', status_version: '2', last_status_audit_ref: statusResult.auditEventId,
  }, 'a conflicting audit retry must not mutate W07 wallet state')

  try {
    await assert.rejects(
      governanceReadPool.query('UPDATE audit_events SET reason=$2 WHERE event_id=$1', [statusResult.auditEventId, 'TAMPERED']),
      (error: unknown) => Boolean(error && typeof error === 'object' && 'code' in error && (error as { code?: string }).code === '55000'),
    )
  } catch (error) {
    throw error
  }

  console.log(JSON.stringify({
    status: 'PASS', tested: [
      'two concurrent identical requests both pass initial empty idempotency lookup',
      'account lock serializes reservations and exactly one HELD record persists',
      'same key with different request hash is rejected',
      'over-reservation is rejected using ledger-derived available balance',
      'release is terminal and idempotent',
      'capture commits hold transition, balanced ledger facts and projection atomically',
      'PostgreSQL 18 schema read-back confirms nullable TEXT reversal field and unique partial index',
      'actual W07 reversal runtime posts exact opposite immutable entries and preserves the original POSTED transaction',
      'reversal retry is idempotent and a competing reversal request is rejected',
      'concurrent distinct reversal requests serialize on the per-original advisory lock and produce exactly one immutable posted winner',
      'database rejects reversal links to originals that are not POSTED, even when W07 is bypassed',
      'database rejects balanced reversal entries that do not exactly negate the original immutable entries',
      'compensating reversal restores both wallet projections to their pre-capture balances',
      'real W06 Worker persists wallet status AuditEvent through W09-owned PostgreSQL store before W07 CAS',
      'wallet status retry reuses one durable audit event and returns ALREADY_APPLIED',
      'conflicting audit retry is rejected without changing wallet status',
      'W09 AuditEvent UPDATE immutability trigger rejects mutation',
    ],
  }, null, 2))
}

try {
  await main()
} finally {
  await closeW06ModerationPostgresRuntimeForTest(governanceBinding)
  await governanceReadPool.end()
  await pool.end()
}
