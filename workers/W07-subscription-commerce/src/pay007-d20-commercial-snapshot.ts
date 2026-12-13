export type Pay007D20AuthoritySnapshot = Readonly<{
  ip: Readonly<{ ipId: string; state: string; version: number; owners: readonly Readonly<{
    beneficiaryId: string; state: string; version: number; effectiveFrom: string; effectiveTo: string | null; evidenceRef: string
  }>[] }>
  license: Readonly<{ licenseId: string; state: string; version: string; licensorId: string; licenseeId: string;
    agreementVersion: string; territory: string; channel: string; workType: string; effectiveFrom: string;
    effectiveTo: string | null; evidenceRef: string }> | null
  allocationRules: readonly Readonly<{ ruleId: string; ruleVersion: number; agreementVersion: string;
    beneficiaryId: string; kind: string; basis: string; shareBps: number; effectiveFrom: string;
    effectiveTo: string | null; evidenceRef: string }>[]
  disputeOpen: boolean
}>
export type Pay007D20AuthorityFetcher = Readonly<{ fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> }>
export class Pay007D20CommercialAuthorityError extends Error {
  constructor(readonly code: 'SERVICE_UNAVAILABLE' | 'AUTHORITY_INVALID') {
    super(code)
    this.name = 'Pay007D20CommercialAuthorityError'
  }
}

const activeAt = (from: string, to: string | null, at: string): boolean =>
  Date.parse(from) <= Date.parse(at) && (to === null || Date.parse(to) > Date.parse(at))

/** W07 calls the existing W06 Service Binding; it never reads W06 persistence directly. */
export async function fetchPay007D20CommercialSnapshot(
  w06: Pay007D20AuthorityFetcher | undefined,
  input: Readonly<{ ipId: string; creatorId: string; territory: string; at: string; correlationId: string }>,
): Promise<Pay007D20AuthoritySnapshot> {
  if (!w06) throw new Pay007D20CommercialAuthorityError('SERVICE_UNAVAILABLE')
  let response: Response
  try {
    response = await w06.fetch(new Request('https://luckread-w06.internal/internal/ip-rights/authority-snapshot', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'X-LuckRead-Caller': 'W07',
      'X-LuckRead-Transport-Version': '1.0',
      'X-LuckRead-Principal-User-Id': 'W07',
      'X-LuckRead-Principal-Layer': 'L7',
      'X-LuckRead-Correlation-Id': input.correlationId,
      'X-LuckRead-Request-Id': 'req_' + crypto.randomUUID().replaceAll('-', ''),
    },
    body: JSON.stringify({ ipId: input.ipId, territory: input.territory, channel: 'WEB', workType: 'ARTICLE', at: input.at }),
    }))
  } catch {
    throw new Pay007D20CommercialAuthorityError('SERVICE_UNAVAILABLE')
  }
  if (!response.ok) {
    if (response.status === 400 || response.status === 403 || response.status === 404 || response.status === 409) {
      throw new Pay007D20CommercialAuthorityError('AUTHORITY_INVALID')
    }
    throw new Pay007D20CommercialAuthorityError('SERVICE_UNAVAILABLE')
  }
  const envelope: unknown = await response.json().catch(() => null)
  const snapshot = envelope && typeof envelope === 'object' && !Array.isArray(envelope)
    ? (envelope as Record<string, unknown>).data as Pay007D20AuthoritySnapshot | null : null
  if (!snapshot || !snapshot.ip || snapshot.ip.ipId !== input.ipId || snapshot.ip.state !== 'ACTIVE' ||
      !Number.isSafeInteger(snapshot.ip.version) || snapshot.ip.version < 1 ||
      !Array.isArray(snapshot.ip.owners) || !Array.isArray(snapshot.allocationRules) ||
      typeof snapshot.disputeOpen !== 'boolean') throw new Pay007D20CommercialAuthorityError('SERVICE_UNAVAILABLE')
  const owner = snapshot.ip.owners.some(item => item.beneficiaryId === input.creatorId && item.state === 'ACTIVE' &&
    Number.isSafeInteger(item.version) && item.version > 0 && activeAt(item.effectiveFrom, item.effectiveTo, input.at))
  const license = snapshot.license
  if (!owner || !license || license.state !== 'ACTIVE' || license.licensorId !== input.creatorId ||
      !license.licenseeId || license.territory !== input.territory || license.channel !== 'WEB' ||
      license.workType !== 'ARTICLE' || !license.version || !license.agreementVersion ||
      !activeAt(license.effectiveFrom, license.effectiveTo, input.at) || snapshot.disputeOpen) {
    throw new Pay007D20CommercialAuthorityError('AUTHORITY_INVALID')
  }
  return snapshot
}

export async function fetchPay007D20CommercialSnapshots(
  w06: Pay007D20AuthorityFetcher | undefined,
  input: Readonly<{ ipId: string; creatorId: string; territoryCodes: readonly string[]; at: string; correlationId: string }>,
): Promise<readonly Readonly<{ territory: string; snapshot: Pay007D20AuthoritySnapshot }>[]> {
  const snapshots = await Promise.all(input.territoryCodes.map(async territory => ({
    territory,
    snapshot: await fetchPay007D20CommercialSnapshot(w06, { ...input, territory }),
  })))
  return snapshots
}
