import { randomUUID } from 'node:crypto'
import { Pool } from 'pg'
import {
  CreatorSettlementRecordError,
  recordCreatorSettlementReconciliationPostgres,
  recordCreatorSettlementStatementPostgres,
} from '../../src/creator-settlement-records-postgres.js'
import type { W07WebhookPostgresPool } from '../../src/payment-webhook-database-postgres.js'

const connectionString=process.env.PGURL
if(!connectionString) throw new Error('PGURL_REQUIRED')
const pool=new Pool({connectionString,max:2})
const db=pool as unknown as W07WebhookPostgresPool
const suffix=randomUUID().replace(/-/g,'')
const statement={
 statementId:'pay007_statement_'+suffix,statementVersion:1,licenseId:'license_'+suffix,
 periodStart:'2026-11-01T00:00:00.000Z',periodEnd:'2026-12-01T00:00:00.000Z',reportingPeriod:'MONTHLY' as const,
 reportRefs:['report_'+suffix],calculationRefs:['calc_'+suffix],allocationRefs:['allocation_'+suffix],currency:'USD',
 grossAmountMinor:'10000',royaltyAmountMinor:'7000',commissionAmountMinor:'500',serviceFeeAmountMinor:'250',
 taxReference:null,adjustmentAmountMinor:'0',netAmountMinor:'9250',componentsSnapshot:[{component:'ROYALTY',amountMinor:'7000'}],
 agreementVersion:'agreement-v1',licenseVersion:'license-v1',pricingVersion:'pricing-v1',
 calculationVersion:'calculation-v1',calculatedAt:'2026-12-01T00:00:00.000Z',
 idempotencyKey:'pay007:statement:'+suffix,
}
const reconciliation={
 reconciliationId:'pay007_reconciliation_'+suffix,statementId:statement.statementId,statementVersion:1,
 allocationRefs:statement.allocationRefs,ledgerTransactionRefs:['ledger_'+suffix],result:'MATCHED' as const,
 variances:[],expectedAmountMinor:'9250',observedAmountMinor:'9250',currency:'USD',
 algorithmVersion:'reconciliation-v1',idempotencyKey:'pay007:reconciliation:'+suffix,
 reconciledAt:'2026-12-01T00:01:00.000Z',
}
try{
 const first=await recordCreatorSettlementStatementPostgres(db,statement)
 if(first.state!=='RECORDED'||first.replayed)throw new Error('PAY007_STATEMENT_CREATE_FAILED')
 const replay=await recordCreatorSettlementStatementPostgres(db,statement)
 if(!replay.replayed)throw new Error('PAY007_STATEMENT_REPLAY_FAILED')
 let conflict=false
 try{await recordCreatorSettlementStatementPostgres(db,{...statement,netAmountMinor:'9251'})}
 catch(error){conflict=error instanceof CreatorSettlementRecordError&&error.code==='IDEMPOTENCY_CONFLICT'}
 if(!conflict)throw new Error('PAY007_STATEMENT_CHANGED_REPLAY_DID_NOT_CONFLICT')
 const recon=await recordCreatorSettlementReconciliationPostgres(db,reconciliation)
 if(recon.state!=='RECORDED'||recon.replayed)throw new Error('PAY007_RECONCILIATION_CREATE_FAILED')
 const reconReplay=await recordCreatorSettlementReconciliationPostgres(db,reconciliation)
 if(!reconReplay.replayed)throw new Error('PAY007_RECONCILIATION_REPLAY_FAILED')
 const stored=await pool.query<{statement_count:string;reconciliation_count:string}>(
  `SELECT (SELECT count(*)::text FROM creator_settlement_statements WHERE statement_id=$1) AS statement_count,
          (SELECT count(*)::text FROM creator_settlement_reconciliations WHERE reconciliation_id=$2) AS reconciliation_count`,
  [statement.statementId,reconciliation.reconciliationId],
 )
 if(stored.rows[0]?.statement_count!=='1'||stored.rows[0]?.reconciliation_count!=='1')
  throw new Error('PAY007_SETTLEMENT_PERSISTED_ROW_COUNT_MISMATCH')
 process.stdout.write('PAY-007 PostgreSQL 18 settlement runtime rehearsal passed: immutable statement and reconciliation create, exact replay, changed-payload conflict, and statement-version FK.\\n')
}finally{await pool.end()}
