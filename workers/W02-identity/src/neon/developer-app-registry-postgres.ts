import type { Pool } from 'pg'

export type DeveloperAppType = 'MINI_APP' | 'GAME'
export type DeveloperAppStatus = 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'PUBLISHED' | 'ARCHIVED'
export type DeveloperAppRecord = {
  id: string; developerSubjectId: string; developerOrganizationId: string
  slug: string; displayName: string; appType: DeveloperAppType
  status: DeveloperAppStatus; version: number; createdAt: string; updatedAt: string
}
export type CreateDeveloperAppInput = {
  developerSubjectId: string; developerOrganizationId: string; slug: string
  displayName: string; appType: DeveloperAppType
}
export type UpdateDeveloperAppInput = {
  id: string; developerSubjectId: string; expectedVersion: number
  slug: string; displayName: string
}
export type UpdateDeveloperAppOrganizationInput = {
  id: string; developerOrganizationId: string; expectedVersion: number
  slug: string; displayName: string
}
export class DeveloperAppRegistryError extends Error {
  constructor(readonly code: 'INVALID_INPUT' | 'SLUG_CONFLICT' | 'NOT_FOUND' | 'VERSION_CONFLICT', message: string) {
    super(message); this.name = 'DeveloperAppRegistryError'
  }
}
type Row = {
  id: string; developer_subject_id: string; developer_organization_id: string
  slug: string; display_name: string; app_type: DeveloperAppType
  status: DeveloperAppStatus; version: number; created_at: Date | string; updated_at: Date | string
}
const bounded = (v: unknown, min: number, max: number): v is string =>
  typeof v === 'string' && v === v.trim() && v.length >= min && v.length <= max
const validUuid = (v: unknown): v is string =>
  typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v)
const validSlug = (v: unknown): v is string =>
  typeof v === 'string' && /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/.test(v)
function assertCreate(i: CreateDeveloperAppInput) {
  if (!i || !bounded(i.developerSubjectId,1,128) || !bounded(i.developerOrganizationId,1,128) ||
      !bounded(i.displayName,1,80) || !validSlug(i.slug) ||
      (i.appType !== 'MINI_APP' && i.appType !== 'GAME')) {
    throw new DeveloperAppRegistryError('INVALID_INPUT','invalid developer app registration')
  }
}
function assertUpdate(i: UpdateDeveloperAppInput) {
  if (!i || !validUuid(i.id) || !bounded(i.developerSubjectId,1,128) ||
      !Number.isSafeInteger(i.expectedVersion) || i.expectedVersion < 1 ||
      !bounded(i.displayName,1,80) || !validSlug(i.slug)) {
    throw new DeveloperAppRegistryError('INVALID_INPUT','invalid developer app update')
  }
}
function mapRow(r: Row): DeveloperAppRecord {
  return { id:r.id, developerSubjectId:r.developer_subject_id,
    developerOrganizationId:r.developer_organization_id, slug:r.slug,
    displayName:r.display_name, appType:r.app_type, status:r.status,
    version:Number(r.version),
    createdAt:r.created_at instanceof Date?r.created_at.toISOString():r.created_at,
    updatedAt:r.updated_at instanceof Date?r.updated_at.toISOString():r.updated_at }
}
/** W02 owns DeveloperApp master metadata. Organization IDs are opaque W08-governed references. */
export function createPostgresDeveloperAppRegistry(pool: Pool) {
  return {
    async create(i: CreateDeveloperAppInput): Promise<DeveloperAppRecord> {
      assertCreate(i)
      const q = await pool.query<Row>(`INSERT INTO developer_apps
        (developer_subject_id,developer_organization_id,slug,display_name,app_type)
        VALUES ($1,$2,$3,$4,$5)
        ON CONFLICT (developer_organization_id,slug) DO NOTHING
        RETURNING id,developer_subject_id,developer_organization_id,slug,display_name,app_type,status,version,created_at,updated_at`,
        [i.developerSubjectId,i.developerOrganizationId,i.slug,i.displayName.trim(),i.appType])
      if (q.rows[0]) return mapRow(q.rows[0])
      const existing = await pool.query<Row>(`SELECT id,developer_subject_id,developer_organization_id,slug,display_name,app_type,status,version,created_at,updated_at
        FROM developer_apps WHERE developer_organization_id=$1 AND slug=$2`,[i.developerOrganizationId,i.slug])
      const replay = existing.rows[0]
      if (replay && replay.developer_subject_id === i.developerSubjectId && replay.display_name === i.displayName.trim() && replay.app_type === i.appType)
        return mapRow(replay)
      throw new DeveloperAppRegistryError('SLUG_CONFLICT','app slug is already registered in this organization')
    },
    async listForOrganization(organizationId: string, limit = 50): Promise<DeveloperAppRecord[]> {
      if (!bounded(organizationId,1,128) || !Number.isSafeInteger(limit) || limit < 1 || limit > 100)
        throw new DeveloperAppRegistryError('INVALID_INPUT','invalid developer app list request')
      const q = await pool.query<Row>(`SELECT id,developer_subject_id,developer_organization_id,slug,display_name,app_type,status,version,created_at,updated_at
        FROM developer_apps WHERE developer_organization_id=$1 ORDER BY created_at DESC,id DESC LIMIT $2`,[organizationId,limit])
      return q.rows.map(mapRow)
    },
    async getForOrganization(id: string, organizationId: string): Promise<DeveloperAppRecord> {
      if (!validUuid(id) || !bounded(organizationId,1,128))
        throw new DeveloperAppRegistryError('INVALID_INPUT','invalid developer app lookup')
      const q = await pool.query<Row>(`SELECT id,developer_subject_id,developer_organization_id,slug,display_name,app_type,status,version,created_at,updated_at
        FROM developer_apps WHERE id=$1::uuid AND developer_organization_id=$2`,[id,organizationId])
      if (!q.rows[0]) throw new DeveloperAppRegistryError('NOT_FOUND','developer app not found')
      return mapRow(q.rows[0])
    },
    async updateMetadataForOrganization(i: UpdateDeveloperAppOrganizationInput): Promise<DeveloperAppRecord> {
      if (!i || !validUuid(i.id) || !bounded(i.developerOrganizationId,1,128) ||
          !Number.isSafeInteger(i.expectedVersion) || i.expectedVersion < 1 ||
          !bounded(i.displayName,1,80) || !validSlug(i.slug))
        throw new DeveloperAppRegistryError('INVALID_INPUT','invalid developer app update')
      let q
      try {
        q = await pool.query<Row>(`UPDATE developer_apps SET slug=$4,display_name=$5,
          version=version+1,updated_at=clock_timestamp()
          WHERE id=$1::uuid AND developer_organization_id=$2 AND version=$3
          RETURNING id,developer_subject_id,developer_organization_id,slug,display_name,app_type,status,version,created_at,updated_at`,
          [i.id,i.developerOrganizationId,i.expectedVersion,i.slug,i.displayName.trim()])
      } catch (error) {
        if (error && typeof error === 'object' && 'code' in error && (error as {code?:unknown}).code === '23505')
          throw new DeveloperAppRegistryError('SLUG_CONFLICT','app slug is already registered in this organization')
        throw error
      }
      if (q.rows[0]) return mapRow(q.rows[0])
      const existing = await pool.query<Row>(`SELECT id,developer_subject_id,developer_organization_id,slug,display_name,app_type,status,version,created_at,updated_at
        FROM developer_apps WHERE id=$1::uuid AND developer_organization_id=$2`,[i.id,i.developerOrganizationId])
      const row = existing.rows[0]
      if (!row) throw new DeveloperAppRegistryError('NOT_FOUND','developer app not found')
      if (Number(row.version) === i.expectedVersion + 1 && row.slug === i.slug && row.display_name === i.displayName.trim())
        return mapRow(row)
      throw new DeveloperAppRegistryError('VERSION_CONFLICT','developer app changed; reload before updating')
    },
    async getForOwner(id: string, subjectId: string): Promise<DeveloperAppRecord> {
      if (!validUuid(id) || !bounded(subjectId,1,128))
        throw new DeveloperAppRegistryError('INVALID_INPUT','invalid developer app lookup')
      const q = await pool.query<Row>(`SELECT id,developer_subject_id,developer_organization_id,slug,display_name,app_type,status,version,created_at,updated_at
        FROM developer_apps WHERE id=$1::uuid AND developer_subject_id=$2`,[id,subjectId])
      if (!q.rows[0]) throw new DeveloperAppRegistryError('NOT_FOUND','developer app not found')
      return mapRow(q.rows[0])
    },
    async updateMetadata(i: UpdateDeveloperAppInput): Promise<DeveloperAppRecord> {
      assertUpdate(i)
      let q
      try {
        q = await pool.query<Row>(`UPDATE developer_apps SET slug=$4,display_name=$5,
        version=version+1,updated_at=clock_timestamp()
        WHERE id=$1::uuid AND developer_subject_id=$2 AND version=$3
        RETURNING id,developer_subject_id,developer_organization_id,slug,display_name,app_type,status,version,created_at,updated_at`,
        [i.id,i.developerSubjectId,i.expectedVersion,i.slug,i.displayName.trim()])
      } catch (error) {
        if (error && typeof error === 'object' && 'code' in error && (error as {code?:unknown}).code === '23505')
          throw new DeveloperAppRegistryError('SLUG_CONFLICT','app slug is already registered in this organization')
        throw error
      }
      if (q.rows[0]) return mapRow(q.rows[0])
      const existing = await pool.query<{version:number}>(
        'SELECT version FROM developer_apps WHERE id=$1::uuid AND developer_subject_id=$2',[i.id,i.developerSubjectId])
      if (!existing.rows[0]) throw new DeveloperAppRegistryError('NOT_FOUND','developer app not found')
      throw new DeveloperAppRegistryError('VERSION_CONFLICT','developer app changed; reload before updating')
    },
  }
}
