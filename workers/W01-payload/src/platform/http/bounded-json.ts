export type BoundedJsonResult =
  | { ok: true; value: unknown }
  | { ok: false; response: Response }

export type BoundedJsonErrorFactory = (status: number, code: string, message: string) => Response
export type BoundedJsonErrorMessages = Readonly<{
  tooLarge?: string
  required?: string
  invalid?: string
  contentType?: string
  invalidLength?: string
  requireJsonContentType?: boolean
  strictContentLength?: boolean
}>

/** Read a JSON request body with a streaming byte cap and route-owned error responses. */
export async function readBoundedJson(
  request: Request,
  maxBytes: number,
  jsonError: BoundedJsonErrorFactory,
  messages: BoundedJsonErrorMessages = {},
): Promise<BoundedJsonResult> {
  const tooLargeMessage = messages.tooLarge ?? 'Request body is too large'
  const requiredMessage = messages.required ?? 'A JSON body is required'
  const invalidMessage = messages.invalid ?? 'A valid JSON body is required'
  if (messages.requireJsonContentType) {
    const contentType = request.headers.get('content-type') ?? ''
    const mediaType = contentType.split(';', 1)[0]?.trim().toLowerCase()
    if (mediaType !== 'application/json') {
      return { ok: false, response: jsonError(400, 'VALIDATION_FAILED', messages.contentType ?? requiredMessage) }
    }
  }
  const declaredLengthHeader = request.headers.get('content-length')
  if (messages.strictContentLength && declaredLengthHeader !== null) {
    const declaredLength = Number(declaredLengthHeader)
    if (!/^\\d+$/.test(declaredLengthHeader) || !Number.isSafeInteger(declaredLength) || declaredLength > maxBytes) {
      return { ok: false, response: jsonError(400, 'VALIDATION_FAILED', messages.invalidLength ?? tooLargeMessage) }
    }
  } else {
    const declaredLength = Number(declaredLengthHeader ?? '0')
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      return { ok: false, response: jsonError(400, 'VALIDATION_FAILED', tooLargeMessage) }
    }
  }
  if (!request.body) return { ok: false, response: jsonError(400, 'VALIDATION_FAILED', requiredMessage) }
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let byteLength = 0
  try {
    while (true) {
      const part = await reader.read()
      if (part.done) break
      byteLength += part.value.byteLength
      if (byteLength > maxBytes) {
        await reader.cancel()
        return { ok: false, response: jsonError(400, 'VALIDATION_FAILED', tooLargeMessage) }
      }
      chunks.push(part.value)
    }
  } catch {
    return { ok: false, response: jsonError(400, 'VALIDATION_FAILED', invalidMessage) }
  }
  const bytes = new Uint8Array(byteLength)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
  try {
    return { ok: true, value: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown }
  } catch {
    return { ok: false, response: jsonError(400, 'VALIDATION_FAILED', invalidMessage) }
  }
}
