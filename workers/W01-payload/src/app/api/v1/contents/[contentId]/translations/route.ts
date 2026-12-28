import {
  callW03Content,
  resolveContentPrincipal,
  W03ContentClientError,
} from '../../../../../../content/w03-content-client.js'

const errorResponse = (status: number, code: string, message: string) =>
  Response.json(
    { error: { code, message, details: {} }, requestId: `req_${crypto.randomUUID()}` },
    { status, headers: { 'cache-control': 'no-store' } },
  )

export async function POST(
  request: Request,
  context: { params: Promise<{ contentId: string }> },
): Promise<Response> {
  try {
    const { contentId } = await context.params
    if (!contentId || contentId.length > 256) {
      return errorResponse(422, 'VALIDATION_FAILED', 'Invalid translation resource')
    }
    const idempotencyKey = request.headers.get('Idempotency-Key')?.trim() ?? ''
    if (!idempotencyKey) return errorResponse(428, 'PRECONDITION_REQUIRED', 'Idempotency-Key is required')
    if (idempotencyKey.length > 256) return errorResponse(400, 'VALIDATION_FAILED', 'Invalid Idempotency-Key')

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return errorResponse(400, 'VALIDATION_FAILED', 'Invalid translation request')
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return errorResponse(400, 'VALIDATION_FAILED', 'Invalid translation request')
    }
    const input = body as Record<string, unknown>
    if (
      Object.keys(input).some((key) => !['sourceLanguage', 'targetLanguage', 'mode', 'expectedContentVersion'].includes(key)) ||
      typeof input.sourceLanguage !== 'string' || input.sourceLanguage.length > 35 ||
      typeof input.targetLanguage !== 'string' || input.targetLanguage.length > 35 ||
      input.mode !== 'MANUAL' ||
      (input.expectedContentVersion !== undefined &&
        (!Number.isSafeInteger(input.expectedContentVersion) || Number(input.expectedContentVersion) < 1))
    ) {
      return errorResponse(422, 'VALIDATION_FAILED', 'Choose valid source and target languages')
    }

    const principal = await resolveContentPrincipal(request)
    if (principal instanceof Response) return principal

    return await callW03Content({
      request,
      pathname: `/internal/content/contents/${encodeURIComponent(contentId)}/translations`,
      method: 'POST',
      body: {
        sourceLanguage: input.sourceLanguage,
        targetLanguage: input.targetLanguage,
        mode: 'MANUAL',
        ...(input.expectedContentVersion !== undefined
          ? { expectedContentVersion: Number(input.expectedContentVersion) }
          : {}),
      },
      principal,
    })
  } catch (error) {
    if (error instanceof W03ContentClientError) {
      return errorResponse(error.status, error.code, 'Translation service unavailable')
    }
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Translation service unavailable')
  }
}
