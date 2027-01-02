export type BoundedJsonBodyResult =
  | { ok: true; value: unknown }
  | { ok: false; status: 413 | 422; code: 'PAYLOAD_TOO_LARGE' | 'VALIDATION_FAILED' }

export async function readBoundedJsonBody(request: Request, maxBytes: number): Promise<BoundedJsonBodyResult> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 1024 * 1024) {
    throw new Error('BOUNDED_JSON_LIMIT_INVALID')
  }
  const contentType = request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
  if (contentType !== 'application/json') return { ok: false, status: 422, code: 'VALIDATION_FAILED' }

  const declaredLength = request.headers.get('content-length')
  if (declaredLength !== null) {
    if (!/^\d+$/.test(declaredLength)) return { ok: false, status: 422, code: 'VALIDATION_FAILED' }
    if (Number(declaredLength) > maxBytes) return { ok: false, status: 413, code: 'PAYLOAD_TOO_LARGE' }
  }

  if (!request.body) return { ok: false, status: 422, code: 'VALIDATION_FAILED' }
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const part = await reader.read()
      if (part.done) break
      total += part.value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch((): void => undefined)
        return { ok: false, status: 413, code: 'PAYLOAD_TOO_LARGE' }
      }
      chunks.push(part.value)
    }
  } catch {
    await reader.cancel().catch((): void => undefined)
    return { ok: false, status: 422, code: 'VALIDATION_FAILED' }
  } finally {
    reader.releaseLock()
  }

  try {
    const bytes = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
      bytes.set(chunk, offset)
      offset += chunk.byteLength
    }
    const source = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return { ok: true, value: JSON.parse(source) as unknown }
  } catch {
    return { ok: false, status: 422, code: 'VALIDATION_FAILED' }
  }
}


/** Reject request bodies on operations whose contract is explicitly bodyless.
 * Reads at most one non-empty chunk and cancels immediately; never buffers the body.
 */
export async function isEmptyRequestBody(request: Request): Promise<boolean> {
  const declaredLength = request.headers.get('content-length')
  if (declaredLength !== null && (!/^\\d+$/.test(declaredLength) || Number(declaredLength) !== 0)) return false
  if (!request.body) return true
  const reader = request.body.getReader()
  try {
    while (true) {
      const part = await reader.read()
      if (part.done) return true
      if (part.value.byteLength > 0) {
        await reader.cancel().catch((): void => undefined)
        return false
      }
    }
  } catch {
    await reader.cancel().catch((): void => undefined)
    return false
  } finally {
    reader.releaseLock()
  }
}
