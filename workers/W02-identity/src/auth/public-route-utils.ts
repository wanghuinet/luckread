/** Shared, bounded HTTP parsing helpers for W02 public identity routes. */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

export async function readBoundedJson(request: Request, maxBytes: number): Promise<unknown | null> {
  const declaredLength = request.headers.get('content-length')
  if (declaredLength !== null) {
    const parsedLength = Number(declaredLength)
    if (!Number.isSafeInteger(parsedLength) || parsedLength < 0 || parsedLength > maxBytes) return null
  }
  if (!request.body) return null
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        try { await reader.cancel() } catch {}
        return null
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    return null
  }
}

export function readSetCookies(headers: Headers): string[] {
  const enhanced = headers as Headers & { getSetCookie?: () => string[] }
  if (typeof enhanced.getSetCookie === 'function') return enhanced.getSetCookie.call(headers)
  const cookie = headers.get('set-cookie')
  return cookie ? [cookie] : []
}


// Cloudflare Workers Headers.get() comma-joins repeated header fields.
// Cookie is not a comma-list header; RFC 9113 requires "; " between pairs.
// Cookie-octet excludes commas, so convert only a delimiter before a cookie name.
export const normalizeCookieHeader = (value: string): string =>
  value.replace(/,\s*(?=[!#$%&'*+.^_0-9A-Za-z~-]+=)/g, '; ')
