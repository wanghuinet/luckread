import {
  callW03Content,
  resolveContentPrincipal,
  W03ContentClientError,
} from '../../../../../../../content/w03-content-client.js'

const errorResponse = (status: number, code: string, message: string) =>
  Response.json(
    { error: { code, message, details: {} }, requestId: `req_${crypto.randomUUID()}` },
    { status, headers: { 'cache-control': 'no-store' } },
  )

export async function GET(
  request: Request,
  context: { params: Promise<{ contentId: string; targetLanguage: string }> },
): Promise<Response> {
  try {
    const { contentId, targetLanguage } = await context.params
    const url = new URL(request.url)
    const sourceLanguages = url.searchParams.getAll('sourceLanguage')
    if (!contentId || contentId.length > 256 || !targetLanguage || targetLanguage.length > 35 ||
        url.searchParams.size !== 1 || sourceLanguages.length !== 1 || !sourceLanguages[0] || sourceLanguages[0].length > 35) {
      return errorResponse(422, 'VALIDATION_FAILED', 'Invalid translation resource')
    }
    const principal = await resolveContentPrincipal(request)
    if (principal instanceof Response) return principal

    return await callW03Content({
      request,
      pathname: `/internal/content/contents/${encodeURIComponent(contentId)}/translations/${encodeURIComponent(targetLanguage)}?sourceLanguage=${encodeURIComponent(sourceLanguages[0]!)}`,
      method: 'GET',
      principal,
    })
  } catch (error) {
    if (error instanceof W03ContentClientError) {
      return errorResponse(error.status, error.code, 'Translation service unavailable')
    }
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Translation service unavailable')
  }
}
