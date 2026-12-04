import type { W06ModerationPostgresPool } from './moderation-postgres-pool.js'

export type RightsCommercialLicenseDecisionInput = Readonly<{
  decisionId: string
  workRef: string
  contentVersion: number
  licensorRef: string
  territoryCode: string
  at: string
}>

export type RightsCommercialLicenseDecision = Readonly<{
  verified: boolean
  decisionId: string | null
  licenseVersion: number | null
  evidenceVersion: number | null
  reasonCode: string
}>

export class RightsCommercialLicenseStoreError extends Error {
  constructor(readonly code: 'VALIDATION_FAILED' | 'SERVICE_UNAVAILABLE', readonly status: number) {
    super(code)
  }
}

const validText = (value: unknown, max = 256): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= max &&
  !/[\u0000-\u001f\u007f]/.test(value)

const validTerritory = (value: unknown): value is string =>
  typeof value === 'string' && (value === 'WORLDWIDE' || /^[A-Z]{2}(?:-[A-Z0-9]{1,8})?$/.test(value))

function stringArray(value: unknown): string[] | null {
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value
    return Array.isArray(parsed) && parsed.length > 0 &&
      parsed.every(item => validText(item, 512)) ? parsed as string[] : null
  } catch {
    return null
  }
}

/**
 * W06 is the sole authority for rights decisions. This verifier is deliberately
 * fail-closed and only recognizes exact territory codes and SINGLE_ARTICLE_SALE.
 * It never reads W03/W07 databases.
 */
export function createPostgresRightsCommercialLicenseStore(pool: W06ModerationPostgresPool) {
  return {
    async verifyAndRecord(input: RightsCommercialLicenseDecisionInput): Promise<RightsCommercialLicenseDecision> {
      if (!/^rld_[A-Za-z0-9_-]{12,100}$/.test(input.decisionId) ||
          !validText(input.workRef, 256) || !Number.isSafeInteger(input.contentVersion) || input.contentVersion < 1 || !validText(input.licensorRef, 256) ||
          !validTerritory(input.territoryCode) || !Number.isFinite(Date.parse(input.at))) {
        throw new RightsCommercialLicenseStoreError('VALIDATION_FAILED', 400)
      }
      const db = await pool.connect()
      let transaction = false
      try {
        await db.query('BEGIN')
        transaction = true
        const result = await db.query<Record<string, unknown>>(
          `SELECT l.license_id,l.licensor_ref,l.work_ref,l.content_version,l.use_case,l.territory_codes_json,
                  l.effective_at,l.expires_at,l.status AS license_status,l.version AS license_version,
                  l.evidence_refs_json,r.verification_state,r.version AS evidence_version,
                  r.provenance_refs_json
             FROM rights_commercial_licenses l
             JOIN rights_records r ON r.rights_record_id=l.rights_record_id AND r.work_ref=l.work_ref AND r.content_version=l.content_version AND r.claimant_ref=l.licensor_ref
            WHERE l.work_ref=$1 AND l.content_version=$2 AND l.licensor_ref=$3 AND l.use_case='SINGLE_ARTICLE_SALE'
            ORDER BY l.updated_at DESC,l.license_id DESC
            LIMIT 1 FOR SHARE OF l,r`,
          [input.workRef, input.contentVersion, input.licensorRef],
        )
        const row = result.rows[0]
        if (!row) {
          await db.query('COMMIT')
          transaction = false
          return { verified: false, decisionId: null, licenseVersion: null, evidenceVersion: null, reasonCode: 'RIGHTS_LICENSE_NOT_FOUND' }
        }
        const territories = stringArray(row.territory_codes_json)
        const licenseEvidence = stringArray(row.evidence_refs_json)
        const provenance = stringArray(row.provenance_refs_json)
        const effectiveAt = Date.parse(String(row.effective_at))
        const expiresAt = row.expires_at === null ? null : Date.parse(String(row.expires_at))
        const at = Date.parse(input.at)
        const current = row.license_status === 'APPROVED' &&
          row.verification_state === 'VERIFIED' &&
          row.use_case === 'SINGLE_ARTICLE_SALE' &&
          !!(territories?.includes(input.territoryCode) || territories?.includes('WORLDWIDE')) &&
          !!licenseEvidence && !!provenance &&
          Number.isFinite(effectiveAt) && effectiveAt <= at &&
          (expiresAt === null || (Number.isFinite(expiresAt) && expiresAt > at))
        const reasonCode = current ? 'RIGHTS_LICENSE_APPROVED' :
          row.verification_state !== 'VERIFIED' ? 'RIGHTS_PROVENANCE_NOT_VERIFIED' :
          row.license_status !== 'APPROVED' ? 'RIGHTS_LICENSE_NOT_APPROVED' :
          !(territories?.includes(input.territoryCode) || territories?.includes('WORLDWIDE')) ? 'RIGHTS_TERRITORY_NOT_COVERED' :
          effectiveAt > at ? 'RIGHTS_LICENSE_NOT_YET_EFFECTIVE' :
          expiresAt !== null && expiresAt <= at ? 'RIGHTS_LICENSE_EXPIRED' :
          'RIGHTS_EVIDENCE_INVALID'
        await db.query(
          `INSERT INTO rights_license_decisions
            (decision_id,license_id,license_version,work_ref,content_version,licensor_ref,use_case,territory_code,
             outcome,reason_code,evidence_version,effective_at,expires_at,created_at)
           VALUES ($1,$2,$3,$4,$5,$6,'SINGLE_ARTICLE_SALE',$7,$8,$9,$10,$11,$12,$13)`,
          [input.decisionId, row.license_id, Number(row.license_version), input.workRef, input.contentVersion, input.licensorRef,
            input.territoryCode, current ? 'APPROVED' : 'DENIED', reasonCode,
            Number(row.evidence_version), new Date(at).toISOString(), expiresAt !== null && expiresAt > at ? row.expires_at : null, new Date(at).toISOString()],
        )
        await db.query('COMMIT')
        transaction = false
        return {
          verified: current,
          decisionId: input.decisionId,
          licenseVersion: Number(row.license_version),
          evidenceVersion: Number(row.evidence_version),
          reasonCode,
        }
      } catch (error) {
        if (transaction) await db.query('ROLLBACK').catch(() => undefined)
        if (error instanceof RightsCommercialLicenseStoreError) throw error
        throw new RightsCommercialLicenseStoreError('SERVICE_UNAVAILABLE', 503)
      } finally {
        db.release()
      }
    },
  }
}
