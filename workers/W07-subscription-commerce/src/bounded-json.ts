export type BoundedJsonFailureReason = 'missing_body' | 'too_large' | 'read_failed' | 'invalid_json'

export type BoundedJsonBodyResult =
  | { ok: true; value: unknown }
  | { ok: false; reason: BoundedJsonFailureReason }

export type BoundedJsonBodyOptions = Readonly<{
  fatalUtf8?: boolean
}>

/** Shared streaming JSON decoder; callers retain content-type, header and HTTP error policy. */
export async function readBoundedJsonBody(
  request: Request,
  maxBytes: number,
  options: BoundedJsonBodyOptions = {},
): Promise<BoundedJsonBodyResult> {
  if (!request.body) return { ok: false, reason: 'missing_body' }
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
        return { ok: false, reason: 'too_large' }
      }
      chunks.push(part.value)
    }
  } catch {
    return { ok: false, reason: 'read_failed' }
  }
  const bytes = new Uint8Array(byteLength)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  try {
    const fatal = options.fatalUtf8 ?? true
    return { ok: true, value: JSON.parse(new TextDecoder('utf-8', { fatal }).decode(bytes)) as unknown }
  } catch {
    return { ok: false, reason: 'invalid_json' }
  }
}
