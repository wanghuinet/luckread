export type W07IpAuthorityFetcher = Readonly<{
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>
}>

type AuthoritySnapshot = Readonly<{
  ip: Readonly<{
    ipId: string
    state: string
    version: number
    owners: readonly Readonly<{
      beneficiaryId: string
      state: string
      version: number
      effectiveFrom: string
      effectiveTo: string | null
      evidenceRef: string
    }>[]
  }>
  license: Readonly<{
    licenseId: string
    state: string
    version: string
    licensorId: string
    licenseeId: string
    agreementVersion: string
    territory: string
    channel: string
    workType: string
    effectiveFrom: string
    effectiveTo: string | null
    evidenceRef: string
  }> | null
  allocationRules: readonly Readonly<{
    ruleId: string
    ruleVersion: number
    agreementVersion: string
    beneficiaryId: string
    kind: string
    basis: string
    shareBps: number
    effectiveFrom: string
    effectiveTo: string | null
    evidenceRef: string
  }>[]
  disputeOpen: boolean
}>

type Dependencies = Readonly<{
  w06: W07IpAuthorityFetcher | undefined
  assertW03Transport: (request: Request) => void
  applyRateLimit: () => Promise<void>
  getVerifiedCreatorId: (request: Request) => string
}>

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })

const fail = (status: number, code: string) =>
  json({ error: { code, message: 'IP authority could not be verified', details: {} } }, status)

const validId = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9:_-]{0,127}$/.test(value)

const validStamp = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value))

const isActiveAt = (from: string, to: string | null, at: string): boolean =>
  Date.parse(from) <= Date.parse(at) && (to === null || Date.parse(to) > Date.parse(at))

const readBoundedJson = async (request: Request): Promise<unknown> => {
  if (!request.body) return null
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  try {
    while (true) {
      const part = await reader.read()
      if (part.done) break
      length += part.value.byteLength
      if (length > 4096) {
        await reader.cancel()
        return null
      }
      chunks.push(part.value)
    }
  } catch {
    return null
  }
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown
  } catch {
    return null
  }
}

export async function handlePay007IpAuthorityRequest(
  request: Request,
  deps: Dependencies,
): Promise<Response | null> {
  if (new URL(request.url).pathname !== '/internal/pay007/ip-authority/verify') return null
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } })

  try {
    deps.assertW03Transport(request)
    await deps.applyRateLimit()
    if (request.headers.has('authorization') || request.headers.has('cookie')) return fail(403, 'PERMISSION_DENIED')
    if (!deps.w06) return fail(503, 'SERVICE_UNAVAILABLE')

    const creatorId = deps.getVerifiedCreatorId(request)
    if (!validId(creatorId)) return fail(403, 'PERMISSION_DENIED')

    const declaredLength = Number(request.headers.get('content-length') ?? '0')
    if (Number.isFinite(declaredLength) && declaredLength > 4096) return fail(400, 'VALIDATION_FAILED')
    const body: unknown = await readBoundedJson(request)
    if (!body || typeof body !== 'object' || Array.isArray(body)) return fail(400, 'VALIDATION_FAILED')
    const input = body as Record<string, unknown>
    const allowed = ['ipId', 'territory', 'channel', 'workType', 'at', 'purpose']
    if (Object.keys(input).length < 5 || Object.keys(input).length > 6 || Object.keys(input).some((key) => !allowed.includes(key)) ||
        !validId(input.ipId) || typeof input.territory !== 'string' ||
        !/^(WORLDWIDE|[A-Z]{2}(?:-[A-Z0-9]{1,8})?)$/.test(input.territory) ||
        typeof input.channel !== 'string' || !/^[A-Z][A-Z0-9_-]{0,63}$/.test(input.channel) ||
        typeof input.workType !== 'string' || !/^[A-Z][A-Z0-9_-]{0,63}$/.test(input.workType) ||
        !validStamp(input.at) ||
        (input.purpose !== undefined && !['OWNERSHIP_ASSOCIATION', 'COMMERCIAL_USE'].includes(String(input.purpose)))) return fail(400, 'VALIDATION_FAILED')

    const correlationId = request.headers.get('X-LuckRead-Correlation-Id')?.trim() || crypto.randomUUID()
    const response = await deps.w06.fetch(new Request(
      'https://luckread-w06.internal/internal/ip-rights/authority-snapshot',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'X-LuckRead-Caller': 'W07',
          'X-LuckRead-Transport-Version': '1.0',
          'X-LuckRead-Principal-User-Id': 'W07',
          'X-LuckRead-Principal-Layer': 'L7',
          'X-LuckRead-Correlation-Id': correlationId,
          'X-LuckRead-Request-Id': 'req_' + crypto.randomUUID().replaceAll('-', ''),
        },
        body: JSON.stringify(input),
      },
    ))
    if (!response.ok) {
      if (response.status === 400) return fail(400, 'VALIDATION_FAILED')
      if (response.status === 403) return fail(403, 'PERMISSION_DENIED')
      if (response.status === 404) return fail(404, 'NOT_FOUND')
      return fail(503, 'SERVICE_UNAVAILABLE')
    }

    const envelope: unknown = await response.json().catch(() => null)
    const snapshot = envelope && typeof envelope === 'object' && !Array.isArray(envelope)
      ? (envelope as Record<string, unknown>).data as AuthoritySnapshot | null
      : null
    if (!snapshot || typeof snapshot !== 'object' || !snapshot.ip || !Array.isArray(snapshot.ip.owners) ||
        (snapshot.license !== null && (typeof snapshot.license !== 'object' || Array.isArray(snapshot.license))) ||
        !Array.isArray(snapshot.allocationRules)) return fail(409, 'CONFLICT')

    const owner = snapshot.ip.owners.find((candidate) =>
      candidate.beneficiaryId === creatorId &&
      candidate.state === 'ACTIVE' &&
      Number.isSafeInteger(candidate.version) && candidate.version > 0 &&
      isActiveAt(candidate.effectiveFrom, candidate.effectiveTo, input.at as string),
    )
    const purpose = input.purpose === 'OWNERSHIP_ASSOCIATION' ? 'OWNERSHIP_ASSOCIATION' : 'COMMERCIAL_USE'
    const license = snapshot.license
    const validLicense = !!license && license.state === 'ACTIVE' &&
      license.licensorId === creatorId &&
      validId(license.licenseeId) &&
      license.territory === input.territory &&
      license.channel === input.channel &&
      license.workType === input.workType &&
      isActiveAt(license.effectiveFrom, license.effectiveTo, input.at as string) &&
      !!license.version && !!license.agreementVersion
    if (snapshot.ip.ipId !== input.ipId || snapshot.ip.state !== 'ACTIVE' ||
        !Number.isSafeInteger(snapshot.ip.version) || snapshot.ip.version < 1 ||
        !owner || (purpose === 'COMMERCIAL_USE' && !validLicense) ||
        snapshot.disputeOpen !== false) return fail(409, 'CONFLICT')

    return json({ data: { verified: true, purpose, creatorId, snapshot } })
  } catch (error) {
    const status = typeof error === 'object' && error !== null && 'status' in error
      ? Number((error as { status: unknown }).status)
      : 503
    if (status === 400) return fail(400, 'VALIDATION_FAILED')
    if (status === 403) return fail(403, 'PERMISSION_DENIED')
    if (status === 404) return fail(404, 'NOT_FOUND')
    if (status === 409 || status === 412) return fail(409, 'CONFLICT')
    return fail(503, 'SERVICE_UNAVAILABLE')
  }
}
