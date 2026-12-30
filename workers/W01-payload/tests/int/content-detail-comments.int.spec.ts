import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

describe('content comments UI', () => {
  const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

  it('redirects expired comment submission sessions back to login', () => {
    const comments = read('src/app/(frontend)/content/[contentId]/ContentComments.tsx')
    expect(comments).toContain("if (response.status === 401)")
    expect(comments).toContain("window.location.assign('/login?returnTo=' + encodeURIComponent(returnTo))")
    expect(comments).not.toContain("请先登录后发表评论。")
  })

  it('renders the comment component from the interactive content detail client', () => {
    const page = read('src/app/(frontend)/content/[contentId]/ContentDetailClient.tsx')
    expect(page).toContain("import ContentComments from './ContentComments'")
    expect(page).toContain('<ContentComments')
    expect(page).toContain('contentId={content.id}')
    expect(page).toContain('viewerUserId={viewerUserId}')
  })

  it('keeps newly posted comments in the same chronological order as the public list', () => {
    const component = read('src/app/(frontend)/content/[contentId]/ContentComments.tsx')
    expect(component).toContain('setComments((current) => [...current, created])')
    expect(component).not.toContain('setComments((current) => [created, ...current])')
  })

  it('connects each comment to the canonical like status and mutation APIs', () => {
    const component = read('src/app/(frontend)/content/[contentId]/ContentComments.tsx')
    expect(component).toContain('/api/v1/interactions/likes?targetType=comment&targetId=')
    expect(component).toContain('/api/v1/comments/')
    expect(component).toContain('/likes')
    expect(component).toContain("'Idempotency-Key': 'social-comment-like:' + crypto.randomUUID()")
    expect(component).toContain('likedComments[comment.id]')
  })

  it('hydrates each comment like button from the list response without per-comment status requests', () => {
    const component = read('src/app/(frontend)/content/[contentId]/ContentComments.tsx')

    expect(component).toContain('likedByViewer?: boolean')
    expect(component).toContain('const pageLikeState = Object.fromEntries(')
    expect(component).toContain('page.items.map((item) => [item.id, item.likedByViewer === true])')
    expect(component).toContain('setLikedComments((current) => nextCursor ? { ...current, ...pageLikeState } : pageLikeState)')
    expect(component).toContain('likedComments[comment.id]')
    expect(component).not.toContain('Promise.all(page.items.map')
  })

  it('reports another user\'s comment through the canonical W01 report API with an accessible reason dialog', () => {
    const comments = read('src/app/(frontend)/content/[contentId]/ContentComments.tsx')

    expect(comments).toContain("const [reportingCommentId, setReportingCommentId] = useState<string | null>(null)")
    expect(comments).toContain('function openCommentReport(comment: CommentItem)')
    expect(comments).toContain("body: JSON.stringify({ targetType: 'comment', targetId: commentId, reasonCode: reportReasonCode })")
    expect(comments).toContain("'Idempotency-Key': 'report:comment:' + commentId + ':' + crypto.randomUUID()")
    expect(comments).toContain('aria-modal="true"')
    expect(comments).toContain('role="dialog"')
    expect(comments).toContain('comment.authorUserId !== viewerUserId')
    expect(comments).toContain("value: 'SPAM'")
    expect(comments).toContain("value: 'ABUSE'")
    expect(comments).toContain("value: 'IMPERSONATION'")
    expect(comments).toContain("value: 'COPYRIGHT'")
    expect(comments).toContain("value: 'OTHER'")
    expect(comments).toContain("'/login?returnTo=' + encodeURIComponent(returnTo)")
    expect(comments).not.toContain('window.prompt(')
    expect(comments).not.toContain('ContentComments.module.css')
  })

  it('loads public comment author names, handles and avatars through the shared bounded profile cache', () => {
    const component = read('src/app/(frontend)/content/[contentId]/ContentComments.tsx')
    const profileCache = read('src/lib/social-post-profile-cache.ts')

    expect(component).toContain("import { getCachedPublicProfile, type PublicProfile } from '../../../../lib/social-post-profile-cache.js'")
    expect(component).toContain('const [commentProfiles, setCommentProfiles] = useState<Record<string, PublicProfile>>({})')
    expect(component).toContain('[...new Set(comments.map((comment) => comment.authorUserId).filter(Boolean))]')
    expect(component).toContain('getCachedPublicProfile(authorId)')
    expect(component).toContain('authorProfile?.displayName?.trim()')
    expect(component).toContain('authorProfile?.username?.trim()')
    expect(component).toContain('authorProfile.avatar')
    expect(component).toContain("'/users/' + encodeURIComponent(authorProfile.id)")
    expect(component).toContain('if (!active) return')
    expect(profileCache).toContain('createTtlPromiseCache<string, PublicProfile>')
    expect(profileCache).toContain("'/api/v1/users/by-identity-id/' + encodeURIComponent(normalizedId)")
  })

  it('reuses the content detail viewer identity instead of requesting /users/me again', () => {
    const component = read('src/app/(frontend)/content/[contentId]/ContentComments.tsx')
    expect(component).toContain('viewerUserId: string | null')
    expect(component).not.toContain("/api/v1/users/me")
  })

  it('exposes author-only comment editing with an If-Match version guard', () => {
    const component = read('src/app/(frontend)/content/[contentId]/ContentComments.tsx')
    expect(component).toContain("const [editingId, setEditingId] = useState<string | null>(null)")
    expect(component).toContain("method: 'PATCH'")
    expect(component).toContain(`'If-Match': '"' + comment.updatedAt + '"'`)
    expect(component).toContain("'Idempotency-Key': 'social-comment-update:' + crypto.randomUUID()")
    expect(component).toContain('comment.authorUserId === viewerUserId')
    expect(component).toContain("getPublicMessage(locale, 'content.comments.save')")
  })

  it('exposes author-only comment deletion with the canonical delete API', () => {
    const component = read('src/app/(frontend)/content/[contentId]/ContentComments.tsx')
    expect(component).toContain("method: 'DELETE'")
    expect(component).toContain('deleteComment(comment)')
    expect(component).toContain("'Idempotency-Key': 'social-comment-delete:' + crypto.randomUUID()")
    expect(component).toContain("getPublicMessage(locale, 'content.comments.tooManyReplies')")
  })

  it('cancels stale comment list requests before applying responses', () => {
    const component = read('src/app/(frontend)/content/[contentId]/ContentComments.tsx')
    expect(component).toContain('useRef, useState')
    expect(component).toContain('commentsRequestRef')
    expect(component).toContain('commentsRequestIdRef')
    expect(component).toContain('commentsRequestRef.current?.abort()')
    expect(component).toContain('const controller = new AbortController()')
    expect(component).toContain('signal: controller.signal')
    expect(component).toContain("error.name === 'AbortError'")
    expect(component).toContain('if (requestId !== commentsRequestIdRef.current) return')
  })

  it('uses the public comments read and authenticated create APIs', () => {
    const component = read('src/app/(frontend)/content/[contentId]/ContentComments.tsx')
    expect(component).toContain('/api/v1/contents/')
    expect(component).toContain('/comments?')
    expect(component).toContain("method: 'POST'")
    expect(component).toContain("credentials: 'include'")
    expect(component).toContain("'Idempotency-Key': idempotencyKey")
    expect(component).toContain("import { getCachedPublicProfile, type PublicProfile } from '../../../../lib/social-post-profile-cache.js'")
    expect(component).toContain("const authorIds = [...new Set(comments.map((comment) => comment.authorUserId).filter(Boolean))]")
    expect(component).toContain('getCachedPublicProfile(authorId)')
    expect(component).toContain('@{authorProfile.username.trim()}')
    expect(component).toContain('authorProfile.avatar')
    expect(component).toContain("'/users/' + encodeURIComponent(authorProfile.id)")
    expect(component).toContain("getPublicMessage(locale, 'content.comments.reader')")
  })
})
