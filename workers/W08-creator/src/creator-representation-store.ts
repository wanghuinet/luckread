import type { Pool, PoolClient } from 'pg'

export type CreatorRepresentationStatus = 'PENDING' | 'ACTIVE' | 'EXPIRED' | 'TERMINATED' | 'DISPUTED'
export type CreatorRepresentationType = 'MCN' | 'AGENT' | 'STUDIO' | 'ORGANIZATION'
export type CreatorRepresentationScope = Readonly<{
  contentTypes: readonly string[]
  territoryCodes: readonly string[]
  permissions: readonly ('CONTENT_MANAGEMENT' | 'LICENSING' | 'REVENUE_REPORTING' | 'REVENUE_ALLOCATION')[]
}>
export type CreatorRepresentationRow = Readonly<{
  representation_id: string
  creator_id: string
  organization_ref: string
  representation_type: CreatorRepresentationType
  contract_ref: string
  contract_version: string
  scope_json: CreatorRepresentationScope
  evidence_ref: string
  status: CreatorRepresentationStatus
  effective_from: string
  effective_to: string | null
  version: number
  created_by: string
  activated_by: string | null
  terminated_by: string | null
  created_at: string
  updated_at: string
}>
export type CreateCreatorRepresentationInput = Readonly<{
  representationId: string; creatorId: string; organizationRef: string
  representationType: CreatorRepresentationType; contractRef: string
  contractVersion: string; scope: CreatorRepresentationScope
  evidenceRef: string; effectiveFrom: string; effectiveTo: string | null
  actorId: string; idempotencyKey: string; now: string
}>
export type TransitionCreatorRepresentationInput = Readonly<{
  representationId: string; actorId: string; expectedVersion: number
  reason: string; now: string
}>
export interface W08CreatorRepresentationStore {
  createPending(input: CreateCreatorRepresentationInput): Promise<CreatorRepresentationRow>
  activate(input: TransitionCreatorRepresentationInput): Promise<CreatorRepresentationRow | null>
  terminate(input: TransitionCreatorRepresentationInput): Promise<CreatorRepresentationRow | null>
  findById(representationId: string): Promise<CreatorRepresentationRow | null>
  findEffectiveForCreator(creatorId: string, at: string): Promise<CreatorRepresentationRow | null>
}
type Queryable = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>
const id = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9:_-]{1,128}$/.test(v)
const text = (v: unknown, max=512): v is string => typeof v === 'string' && v.trim() === v && v.length > 0 && v.length <= max && !/[\u0000-\u001f\u007f]/.test(v)
const iso = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/.test(v) && Number.isFinite(Date.parse(v))
const scopeValid = (scope: CreatorRepresentationScope): boolean =>
  !!scope && Array.isArray(scope.contentTypes) && scope.contentTypes.length > 0 &&
  scope.contentTypes.length <= 32 && scope.contentTypes.every(v => text(v,64)) && new Set(scope.contentTypes).size === scope.contentTypes.length &&
  Array.isArray(scope.territoryCodes) && scope.territoryCodes.length > 0 &&
  scope.territoryCodes.length <= 250 && scope.territoryCodes.every(v => v === 'WORLDWIDE' || /^[A-Z]{2}(?:-[A-Z0-9]{1,8})?$/.test(v)) && new Set(scope.territoryCodes).size === scope.territoryCodes.length &&
  Array.isArray(scope.permissions) && scope.permissions.length > 0 &&
  scope.permissions.every(v => ['CONTENT_MANAGEMENT','LICENSING','REVENUE_REPORTING','REVENUE_ALLOCATION'].includes(v)) &&
  new Set(scope.permissions).size === scope.permissions.length
const cols = 'representation_id,creator_id,organization_ref,representation_type,contract_ref,contract_version,scope_json,evidence_ref,status,effective_from::text AS effective_from,effective_to::text AS effective_to,version,created_by,activated_by,terminated_by,created_at::text AS created_at,updated_at::text AS updated_at'
async function transaction<T>(pool: Pool, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client=await pool.connect(); let open=false
  try { await client.query('BEGIN'); open=true; const result=await fn(client); await client.query('COMMIT'); open=false; return result }
  catch(error){ if(open) await client.query('ROLLBACK').catch(()=>undefined); throw error }
  finally { client.release() }
}
function canonicalScope(value: CreatorRepresentationScope): string {
  return JSON.stringify({contentTypes:[...value.contentTypes].sort(),territoryCodes:[...value.territoryCodes].sort(),permissions:[...value.permissions].sort()})
}
function sameInstant(left: unknown, right: string | null): boolean {
  if (right === null) return left === null || left === undefined
  return typeof left === 'string' && Number.isFinite(Date.parse(left)) && Date.parse(left) === Date.parse(right)
}
function mapRow(row: Record<string, unknown>): CreatorRepresentationRow {
  const scope=typeof row.scope_json === 'string' ? JSON.parse(row.scope_json) : row.scope_json
  return {...row,scope_json:scope} as CreatorRepresentationRow
}
export function createW08CreatorRepresentationStore(pool: Pool): W08CreatorRepresentationStore {
  return {
    async createPending(input) {
      if (!id(input.representationId) || !id(input.creatorId) || !id(input.organizationRef) ||
          !id(input.contractRef) || !text(input.contractVersion,64) || !text(input.evidenceRef) ||
          !id(input.actorId) || !/^[A-Za-z0-9:_-]{1,160}$/.test(input.idempotencyKey) ||
          !scopeValid(input.scope) || !iso(input.effectiveFrom) ||
          (input.effectiveTo !== null && (!iso(input.effectiveTo) || Date.parse(input.effectiveTo) <= Date.parse(input.effectiveFrom))) ||
          !iso(input.now) || !['MCN','AGENT','STUDIO','ORGANIZATION'].includes(input.representationType)) {
        throw new Error('CREATOR_REPRESENTATION_VALIDATION_FAILED')
      }
      return transaction(pool, async client => {
        const creator=await client.query<{creator_id:string}>("SELECT creator_id FROM creators WHERE creator_id=$1 AND status='ACTIVE' FOR SHARE",[input.creatorId])
        if (creator.rows.length !== 1) throw new Error('CREATOR_REPRESENTATION_CREATOR_NOT_ACTIVE')
        const inserted=await client.query<Record<string,unknown>>(
          'INSERT INTO creator_representations (representation_id,creator_id,organization_ref,representation_type,contract_ref,contract_version,scope_json,evidence_ref,status,effective_from,effective_to,version,created_by,created_at,updated_at,idempotency_key) '+
          "VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,'PENDING',$9,$10,1,$11,$12,$12,$13) ON CONFLICT (idempotency_key) DO NOTHING RETURNING "+cols,
          [input.representationId,input.creatorId,input.organizationRef,input.representationType,input.contractRef,input.contractVersion,JSON.stringify(input.scope),input.evidenceRef,input.effectiveFrom,input.effectiveTo,input.actorId,input.now,input.idempotencyKey])
        let row=inserted.rows[0]
        if (!row) {
          const existing=await client.query<Record<string,unknown>>('SELECT '+cols+',idempotency_key FROM creator_representations WHERE idempotency_key=$1 FOR UPDATE',[input.idempotencyKey])
          row=existing.rows[0]
          const storedScope = row?.scope_json ? (typeof row.scope_json==='string'?JSON.parse(row.scope_json):row.scope_json) as CreatorRepresentationScope : null
          if (!row || row.representation_id!==input.representationId || row.creator_id!==input.creatorId ||
              row.contract_ref!==input.contractRef || row.contract_version!==input.contractVersion ||
              row.organization_ref!==input.organizationRef || row.representation_type!==input.representationType ||
              row.evidence_ref!==input.evidenceRef || row.created_by!==input.actorId ||
              !sameInstant(row.effective_from,input.effectiveFrom) || !sameInstant(row.effective_to,input.effectiveTo) ||
              !storedScope || canonicalScope(storedScope)!==canonicalScope(input.scope)) {
            throw new Error('CREATOR_REPRESENTATION_IDEMPOTENCY_CONFLICT')
          }
        } else {
          await client.query("INSERT INTO creator_representation_events (event_id,representation_id,event_type,actor_id,from_state,to_state,version,reason,evidence_ref,occurred_at) VALUES ($1,$2,'CREATED',$3,NULL,'PENDING',1,'CONTRACT_SUBMITTED',$4,$5)",
            ['crep_evt_'+crypto.randomUUID().replaceAll('-',''),input.representationId,input.actorId,input.evidenceRef,input.now])
        }
        return mapRow(row)
      })
    },
    async activate(input) {
      if (!id(input.representationId)||!id(input.actorId)||!text(input.reason,500)||!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<1||!iso(input.now)) throw new Error('CREATOR_REPRESENTATION_VALIDATION_FAILED')
      return transaction(pool, async client => {
        const changed=await client.query<Record<string,unknown>>(
          "UPDATE creator_representations SET status='ACTIVE',activated_by=$1,version=version+1,updated_at=$2 WHERE representation_id=$3 AND status='PENDING' AND version=$4 AND effective_from<=$2 AND (effective_to IS NULL OR effective_to>$2) RETURNING "+cols,
          [input.actorId,input.now,input.representationId,input.expectedVersion])
        const row=changed.rows[0]; if(!row) return null
        await client.query("INSERT INTO creator_representation_events (event_id,representation_id,event_type,actor_id,from_state,to_state,version,reason,evidence_ref,occurred_at) VALUES ($1,$2,'ACTIVATED',$3,'PENDING','ACTIVE',$4,$5,$6,$7)",
          ['crep_evt_'+crypto.randomUUID().replaceAll('-',''),input.representationId,input.actorId,row.version,input.reason,row.evidence_ref,input.now])
        return mapRow(row)
      })
    },
    async terminate(input) {
      if (!id(input.representationId)||!id(input.actorId)||!text(input.reason,500)||!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<1||!iso(input.now)) throw new Error('CREATOR_REPRESENTATION_VALIDATION_FAILED')
      return transaction(pool, async client => {
        const current=await client.query<{status:string}>("SELECT status FROM creator_representations WHERE representation_id=$1 AND version=$2 AND status IN ('PENDING','ACTIVE') FOR UPDATE",[input.representationId,input.expectedVersion])
        const fromState=current.rows[0]?.status
        if (!fromState) return null
        const changed=await client.query<Record<string,unknown>>(
          "UPDATE creator_representations SET status='TERMINATED',terminated_by=$1,version=version+1,updated_at=$2 WHERE representation_id=$3 AND status=$4 AND version=$5 RETURNING "+cols,
          [input.actorId,input.now,input.representationId,fromState,input.expectedVersion])
        const row=changed.rows[0]; if(!row) return null
        await client.query("INSERT INTO creator_representation_events (event_id,representation_id,event_type,actor_id,from_state,to_state,version,reason,evidence_ref,occurred_at) VALUES ($1,$2,'TERMINATED',$3,$4,'TERMINATED',$5,$6,$7,$8)",
          ['crep_evt_'+crypto.randomUUID().replaceAll('-',''),input.representationId,input.actorId,fromState,row.version,input.reason,row.evidence_ref,input.now])
        return mapRow(row)
      })
    },
    async findById(representationId) {
      if(!id(representationId)) return null
      const result=await pool.query<Record<string,unknown>>('SELECT '+cols+' FROM creator_representations WHERE representation_id=$1 LIMIT 1',[representationId])
      return result.rows[0]?mapRow(result.rows[0]):null
    },
    async findEffectiveForCreator(creatorId, at) {
      if(!id(creatorId)||!iso(at)) return null
      const result=await pool.query<Record<string,unknown>>("SELECT "+cols+" FROM creator_representations WHERE creator_id=$1 AND status='ACTIVE' AND effective_from<=$2 AND (effective_to IS NULL OR effective_to>$2) ORDER BY version DESC,representation_id LIMIT 1",[creatorId,at])
      return result.rows[0]?mapRow(result.rows[0]):null
    },
  }
}
