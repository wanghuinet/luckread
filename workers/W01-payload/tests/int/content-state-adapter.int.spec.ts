import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const read = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8')

describe('content state adapters', () => {
  it('enforces If-Match and Idempotency-Key at the public v1 boundary', () => {
    const route = read('src/app/api/v1/contents/[contentId]/state/route.ts')
    expect(route).toContain('requireStatePreconditions')
    expect(route).toContain("request.headers.get('Idempotency-Key')?.trim() ?? ''")
    expect(route).toContain("request.headers.get('If-Match')?.trim() ?? ''")
    expect(route).toContain('idempotencyKey.length > 256')
    expect(route).toContain('ifMatch.length > 256')
    expect(route).toContain("ifMatch === '*'")
    expect(route).toContain("'PRECONDITION_REQUIRED'")
    expect(route).toContain("'PRECONDITION_FAILED'")
    expect(route).toContain("method: 'POST'")
    expect(route).toContain('callW03Content')
    expect(route).toContain('verifiedCreatorId: binding.verifiedCreatorId')
  })

  it('enforces the same preconditions on the Creator Center state route', () => {
    const route = read('src/app/(payload)/api/creator/contents/[contentId]/state/route.ts')
    expect(route).toContain('requireStatePreconditions')
    expect(route).toContain("request.headers.get('Idempotency-Key')?.trim() ?? ''")
    expect(route).toContain("request.headers.get('If-Match')?.trim() ?? ''")
    expect(route).toContain('idempotencyKey.length > 256')
    expect(route).toContain('ifMatch.length > 256')
    expect(route).toContain("ifMatch === '*'")
    expect(route).toContain("'PRECONDITION_REQUIRED'")
    expect(route).toContain("'PRECONDITION_FAILED'")
    expect(route).toContain('callW03Content')
    expect(route).toContain('verifiedCreatorId: binding.verifiedCreatorId')
  })
})

describe('native scheduled content list boundary', () => {
  it('keeps scheduled posts authenticated, owner-scoped, Creator-only and outside public caching', () => {
    const route = read('src/app/api/v1/contents/route.ts')
    const guard = read('src/lib/content-list-cache-guard.ts')
    const w03Index = readFileSync(
      resolve(process.cwd(), '../W03-content/src/index.ts'),
      'utf8',
    )

    expect(route).toContain("['DRAFT', 'SCHEDULED'].includes(query.get('status') ?? '')")
    expect(route).toContain('if (ownerScopedLifecycleRequest)')
    expect(route).toContain('hasAuthenticatedSessionCredential(request)')
    expect(route).toContain('resolveCookieContentPrincipal(request)')
    expect(route.indexOf('if (ownerScopedLifecycleRequest)')).toBeLessThan(route.indexOf('return await cachedPublicGet'))
    expect(guard).toContain("value !== 'DRAFT' && value !== 'SCHEDULED'")
    expect(w03Index).toContain("if (status === 'SCHEDULED')")
    expect(w03Index).toContain('requiredCreatorPrincipal(request)')
    expect(w03Index).toContain("status: 'SCHEDULED'")
    expect(w03Index).toContain("contentType: 'post'")
  })
})

describe('creator content lifecycle cache adapters', () => {
  it('invalidates public content views after Creator Center state transitions', () => {
    const route = read('src/app/(payload)/api/creator/contents/[contentId]/state/route.ts')
    expect(route).toContain("invalidatePublicContentComments(contentId)")
    expect(route).toContain("invalidatePublicContentVisibility(contentId)")
    expect(route).toContain("invalidatePublicContentRelationships(contentId)")
    expect(route).toContain("invalidatePublicContentDetail(request, contentId)")
    expect(route).toContain("invalidatePublicContentList(request)")
    expect(route).toContain("if (response.ok)")
    expect(route).toContain("method: 'POST'")
  })

  it('invalidates public content views after Creator Center deletion of published content', () => {
    const route = read('src/app/(payload)/api/creator/contents/[contentId]/route.ts')
    expect(route).toContain("export async function DELETE")
    expect(route).toContain("method: 'DELETE'")
    expect(route).toContain("invalidatePublicContentComments(contentId)")
    expect(route).toContain("invalidatePublicContentVisibility(contentId)")
    expect(route).toContain("invalidatePublicContentRelationships(contentId)")
    expect(route).toContain("invalidatePublicContentDetail(request, contentId)")
    expect(route).toContain("invalidatePublicContentList(request)")
    expect(route).toContain("if (response.ok)")
  })
})

describe('public content-list cache invalidation scope', () => {
  it('keeps the global public list cache during draft creation and draft-only edits', () => {
    const createRoute = read('src/app/api/v1/contents/route.ts')
    const createMutation = createRoute.slice(createRoute.indexOf('export async function POST'))
    const contentRoute = read('src/app/api/v1/contents/[contentId]/route.ts')
    const patchStart = contentRoute.indexOf('export async function PATCH')
    const deleteStart = contentRoute.indexOf('export async function DELETE')
    const patchMutation = contentRoute.slice(patchStart, deleteStart)
    const runtime = readFileSync(
      resolve(process.cwd(), '../W03-content/src/content-runtime.ts'),
      'utf8',
    )

    expect(runtime).toContain("state: 'DRAFT'")
    expect(runtime).toContain("const EDITABLE_STATES = new Set<ContentState>(['DRAFT', 'REJECTED', 'RESTORED'])")
    expect(createMutation).not.toContain('invalidatePublicContentList')
    expect(patchMutation).toContain('invalidatePublicContentDetail(request, contentId)')
    expect(patchMutation).toContain("if (updatedState === 'PUBLISHED') await invalidatePublicContentList(request)")
    expect(patchMutation).toContain('Drafts are not part of anonymous public lists')
  })
})

describe('scheduled publication cache window', () => {
  it('pins scheduled publish wiring and the public content-list TTL', () => {
    const publicListRoute = read('src/app/api/v1/contents/route.ts')
    const listHandler = publicListRoute.slice(
      publicListRoute.indexOf('export async function GET'),
      publicListRoute.indexOf('export async function POST'),
    )
    const cache = read('src/lib/public-response-cache.ts')
    const w01Wrangler = read('wrangler.jsonc')
    const w01Worker = read('src/worker.ts')
    const orchestrator = read('src/lib/scheduled-publish-orchestrator.ts')
    const w03Index = readFileSync(
      resolve(process.cwd(), '../W03-content/src/index.ts'),
      'utf8',
    )
    const w03Runtime = readFileSync(
      resolve(process.cwd(), '../W03-content/src/content-runtime.ts'),
      'utf8',
    )
    const w03MutationStore = readFileSync(
      resolve(process.cwd(), '../W03-content/src/content-mutation-store-postgres.ts'),
      'utf8',
    )
    const w03Wrangler = readFileSync(
      resolve(process.cwd(), '../W03-content/wrangler.jsonc'),
      'utf8',
    )

    expect(w01Wrangler).toContain('"main": "src/worker.ts"')
    expect(w01Wrangler).toContain('"crons": [')
    expect(w01Worker).toContain('openNextWorker.fetch')
    expect(w01Worker).toContain("controller.cron !== '*/5 * * * *'")
    expect(w01Worker).toContain('runAuthorizedScheduledPublish')
    expect(orchestrator).toContain('/internal/authz/check-scheduled-publish')
    expect(orchestrator).toContain('/internal/content/scheduled-due')
    expect(orchestrator).toContain('/internal/content/scheduled-publish/commit')
    expect(orchestrator).toContain('summary.authorizationFailures > 0')
    expect(w03Index).toContain('/internal/content/scheduled-due')
    expect(w03Index).toContain('/internal/content/scheduled-publish/commit')
    expect(w03Wrangler).not.toContain('"crons"')
    expect(w03Runtime).toContain('await mutationStore.publishScheduled(authorizedCandidates, nowIso)')
    expect(w03MutationStore).toContain("UPDATE contents SET state = 'PUBLISHED', scheduled_at = NULL, creator_id = $1, ")
    expect(w03MutationStore).toContain('AND scheduled_at <= $9::timestamptz AND version = $10 RETURNING id')
    expect(listHandler).toContain("'content-list'")
    expect(listHandler).toContain("      30,\n    )")
    expect(cache).toContain('Cache-Control')
    expect(cache).toContain('s-maxage=${effectiveTtl}')
    expect(cache).toContain('Math.max(1, Math.floor(ttlSeconds))')
  })
})

describe('1.1 content lifecycle closeout', () => {
  it('wires the complete creator lifecycle from draft creation through review and public delivery', () => {
    const publisher = read('src/app/(frontend)/publish/PublishComposer.tsx')
    const creatorCreate = read('src/app/(payload)/api/creator/contents/route.ts')
    const creatorState = read('src/app/(payload)/api/creator/contents/[contentId]/state/route.ts')
    const publicState = read('src/app/api/v1/contents/[contentId]/state/route.ts')
    const boundPreflight = read('src/content/bind-post-publish-preflight.ts')
    const creatorList = read('src/app/(payload)/v1beta/CreatorContentList.tsx')
    const publicDetail = read('src/app/(twitter-clone)/content/[contentId]/page.tsx')
    const publicRoutes = read('src/app/(frontend)/content/PublicContentRoutes.tsx')
    const publicDetailClient = read('src/app/(frontend)/content/[contentId]/ContentDetailClient.tsx')
    const w03Client = read('src/content/w03-content-client.ts')
    const w03Runtime = readFileSync(
      resolve(process.cwd(), '../W03-content/src/content-runtime.ts'),
      'utf8',
    )

    expect(publisher).toContain("contentBasePath = '/api/v1/contents'")
    expect(publisher).toContain("contentBasePath + '/' + encodeURIComponent(savedDraft.id) + '/state'")
    expect(publisher).toContain("to: type === 'post' ? 'PUBLISHED' : 'PENDING_REVIEW'")
    expect(publisher).toContain('preflight: input')
    expect(publisher).toContain("'If-Match': savedDraft.etag")
    expect(publisher).toContain("'Idempotency-Key': crypto.randomUUID()")
    expect(publisher).toContain("window.dispatchEvent(new Event(CONTENT_MUTATED_EVENT))")

    expect(creatorCreate).toContain("pathname: '/internal/content/contents'")
    expect(creatorCreate).toContain("method: 'POST'")
    expect(creatorCreate).toContain('resolveCookieContentPrincipal')

    expect(creatorState).toContain("/internal/content/contents/")
    expect(creatorState).toContain("/state")
    expect(creatorState).toContain("requireStatePreconditions")
    expect(creatorState).toContain("bindPreflightToStoredPost")
    expect(creatorState).toContain("invalidatePublicContentDetail(request, contentId)")
    expect(creatorState).toContain("invalidatePublicContentList(request)")

    expect(publicState).toContain("resolveContentWritePrincipal")
    expect(publicState).toContain("/internal/content/contents/")
    expect(publicState).toContain("/state")
    expect(publicState).toContain("invalidatePublicContentDetail(request, contentId)")
    expect(publicState).toContain("bindPreflightToStoredPost")
    expect(boundPreflight).toContain("resolvePublicArticleBodyUrl")
    expect(boundPreflight).toContain("readBoundedUtf8")
    expect(boundPreflight).toContain("body: canonicalBody")
    expect(boundPreflight).toContain("redirect: 'manual'")
    expect(boundPreflight).toContain("content.state !== 'DRAFT'")
    expect(publicState).toContain("invalidatePublicContentList(request)")

    expect(creatorList).toContain("async function requestTransition(itemId: string")
    expect(creatorList).toContain("'PUBLISHED' | 'UNPUBLISHED' | 'ARCHIVED' | 'RESTORED' | 'DRAFT' | 'SCHEDULED'")
    expect(creatorList).toContain("requestTransition(item.id, to, item.version)")
    expect(creatorList).toContain("schedulePublication(item)")
    expect(creatorList).toContain("item.scheduledAt")
    expect(creatorList).toContain("item.state === 'REJECTED'")
    expect(creatorList).toContain("onClick={() => void moveToDraftForEdit(item)}")
    expect(creatorList).toContain("item.state === 'DRAFT'")
    expect(creatorList).toContain("window.addEventListener('luckread:content-mutated'")

    expect(publicDetail).toContain('renderLegacyContentRoute(contentId)')
    expect(publicDetail).toContain('generateLegacyContentMetadata(contentId)')
    expect(publicRoutes).toContain('getPublicContentDetailResponse(')
    expect(publicRoutes).toContain('getPublicUserProfileResponse(')
    expect(publicRoutes).not.toContain('PUBLIC_API_ORIGIN')
    expect(publicRoutes).not.toContain('api.luckread.com')
    expect(publicRoutes).toContain("content.state !== 'PUBLISHED'")
    expect(publicRoutes).toContain('permanentRedirect(canonicalPath(author, content))')
    expect(publicDetailClient).toContain("apiFetch(resolved.bodyRef")
    expect(publicDetailClient).toContain("<ArticleStructuredRenderer document={structuredArticle} mentions={socialMentions} />")

    expect(w03Client).toContain("X-LuckRead-Principal-User-Id")
    expect(w03Client).toContain("X-LuckRead-Principal-Layer")
    expect(w03Client).toContain("Idempotency-Key")
    expect(w03Client).toContain("If-Match")

    expect(w03Runtime).toContain("state: 'DRAFT'")
    expect(w03Runtime).toContain("from === 'DRAFT' && to === 'PENDING_REVIEW'")
    expect(w03Runtime).toContain("from === 'APPROVED' && to === 'PUBLISHED'")
    expect(w03Runtime).toContain("from === 'APPROVED' && to === 'SCHEDULED'")
    expect(w03Runtime).toContain("listDueScheduledContentCandidates")
    expect(w03Runtime).toContain("publishAuthorizedScheduledContents")
    expect(w03Runtime).toContain("scheduled_at")
    expect(w03Runtime).toContain("from === 'PUBLISHED' && (to === 'UNPUBLISHED' || to === 'ARCHIVED')")
    expect(w03Runtime).toContain("from === 'UNPUBLISHED' && (to === 'PUBLISHED' || to === 'DRAFT')")
    expect(w03Runtime).toContain("from === 'DELETED' && to === 'RESTORED'")
    expect(w03Runtime).toContain("if (!EDITABLE_STATES.has(content.state))")
  })

  it('keeps anonymous public delivery closed to non-published lifecycle states', () => {
    const runtime = readFileSync(
      resolve(process.cwd(), '../W03-content/src/content-runtime.ts'),
      'utf8',
    )
    const neonDetailStore = readFileSync(
      resolve(process.cwd(), '../W03-content/src/content-detail-read-store-postgres.ts'),
      'utf8',
    )
    const detailPage = read('src/app/(twitter-clone)/content/[contentId]/page.tsx')
    const publicRoutes = read('src/app/(frontend)/content/PublicContentRoutes.tsx')
    const detailClient = read('src/app/(frontend)/content/[contentId]/ContentDetailClient.tsx')

    expect(neonDetailStore).toContain("'WHERE (id = $1 OR slug = $1) '")
    expect(neonDetailStore).toContain("AND (state = 'PUBLISHED' OR owner_user_id = $2)")
    expect(detailPage).toContain('renderLegacyContentRoute(contentId)')
    expect(publicRoutes).toContain("if (!content || content.state !== 'PUBLISHED') notFound()")
    expect(detailClient).toContain("if (!response.ok || !data?.id || data.state !== 'PUBLISHED')")
  })

  it('locks the immutable content type after a draft exists', () => {
    const publisher = read('src/app/(frontend)/publish/PublishComposer.tsx')
    expect(publisher).toContain('disabled={busy || reviewLocked || Boolean(draft)}')
    expect(publisher).toContain('草稿创建后内容类型不可变更')
    expect(publisher).toContain('需要更换类型请新建内容')
  })

  it('keeps autosave and manual save on the same authoritative content mutation path', () => {
    const publisher = read('src/app/(frontend)/publish/PublishComposer.tsx')
    expect(publisher).toContain("method: isUpdate ? 'PATCH' : 'POST'")
    expect(publisher).toContain("const isUpdate = Boolean(currentDraft?.id && currentDraft.etag)")
    expect(publisher).toContain("rollbackBodyAssetId = uploadedBody.id")
    expect(publisher).toContain("if (rollbackBodyAssetId) await cleanupUploadedBodyAsset(rollbackBodyAssetId)")
    expect(publisher).toContain("rollbackBodyAssetId = null")
    expect(publisher).toContain("Idempotency-Key': crypto.randomUUID()")
  })
})

describe('thread cache generation invalidation across content lifecycle mutations', () => {
  it('invalidates all cached thread segments after every public and Creator content mutation', () => {
    const publicContent = read('src/app/api/v1/contents/[contentId]/route.ts')
    const publicState = read('src/app/api/v1/contents/[contentId]/state/route.ts')
    const publicRelationshipRevoke = read('src/app/api/v1/contents/[contentId]/relationships/[relationshipId]/route.ts')
    const creatorContent = read('src/app/(payload)/api/creator/contents/[contentId]/route.ts')
    const creatorState = read('src/app/(payload)/api/creator/contents/[contentId]/state/route.ts')
    const orchestrator = read('src/lib/scheduled-publish-orchestrator.ts')

    for (const route of [publicContent, publicState, publicRelationshipRevoke, creatorContent, creatorState]) {
      expect(route).toContain('invalidatePublicContentThreads()')
    }
    expect(orchestrator).toContain('if (summary.published > 0) await invalidatePublicContentThreads()')
  })
})
