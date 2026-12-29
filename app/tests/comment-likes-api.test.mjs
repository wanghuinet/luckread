import { readFileSync } from 'node:fs';
import { beforeEach, expect, mock, test } from 'bun:test';

const calls = [];
let activeViewerId = 'viewer-a';
let handler = async () => ({
  response: { ok: true, status: 200 },
  data: { data: { liked: false, likeCount: 0 } },
  error: null,
});

mock.module('../store/auth-store.ts', () => ({
  useAuthStore: { getState: () => ({ user: activeViewerId ? { id: activeViewerId } : null }) },
}));

mock.module('../lib/api-client.ts', () => ({
  apiRequest: async (path, options) => {
    calls.push({ path, options });
    return handler(path, options);
  },
  createIdempotencyKey: () => 'test-idempotency',
  getApiErrorMessage: (data, fallback) => data?.error?.message || fallback,
}));

const { CommentLikeApiError, toggleCommentLike } = await import('../lib/comment-likes-api.ts');

beforeEach(() => {
  activeViewerId = 'viewer-a';
  calls.length = 0;
  handler = async () => ({
    response: { ok: true, status: 200 },
    data: { data: { liked: false, likeCount: 0 } },
    error: null,
  });
});

test('reads authoritative status and likes a comment through the existing endpoint', async () => {
  handler = async (path) => path.startsWith('/interactions/likes?')
    ? {
        response: { ok: true, status: 200 },
        data: { data: { liked: false, likeCount: 2 } },
        error: null,
      }
    : {
        response: { ok: true, status: 201 },
        data: { data: { liked: true, likeCount: 3 } },
        error: null,
      };

  await expect(toggleCommentLike('comment/id', 'viewer-a')).resolves.toEqual({ liked: true });

  expect(calls).toHaveLength(2);
  expect(calls[0].path).toBe('/interactions/likes?targetType=comment&targetId=comment%2Fid');
  expect(calls[0].options.method).toBe('GET');
  expect(calls[0].options.expectedAccountId).toBe('viewer-a');
  expect(calls[1].path).toBe('/comments/comment%2Fid/likes');
  expect(calls[1].options.method).toBe('POST');
  expect(calls[1].options.expectedAccountId).toBe('viewer-a');
  expect(calls[1].options.idempotencyKey).toBe('native-comment-like:comment/id:like:test-idempotency');
});

test('unlikes an already-liked comment and allows 204 success responses', async () => {
  handler = async (path) => path.startsWith('/interactions/likes?')
    ? {
        response: { ok: true, status: 200 },
        data: { data: { liked: true, likeCount: 4 } },
        error: null,
      }
    : {
        response: { ok: true, status: 204 },
        data: null,
        error: null,
      };

  await expect(toggleCommentLike('comment-1', 'viewer-a')).resolves.toEqual({ liked: false });

  expect(calls[1].options.method).toBe('DELETE');
  expect(calls[1].options.idempotencyKey).toBe('native-comment-like:comment-1:unlike:test-idempotency');
});

test('does not mutate when the authoritative status cannot be loaded', async () => {
  handler = async () => ({
    response: { ok: false, status: 401 },
    data: { error: { code: 'UNAUTHENTICATED', message: 'Sign in to like replies.' } },
    error: { status: 401, code: 'UNAUTHENTICATED', message: 'Sign in to like replies.' },
  });

  await expect(toggleCommentLike('comment-1', 'viewer-a')).rejects.toMatchObject({
    name: 'CommentLikeApiError',
    status: 401,
    code: 'UNAUTHENTICATED',
    message: 'Sign in to like replies.',
  });
  expect(calls).toHaveLength(1);
});

test('does not report a failed mutation as a successful like', async () => {
  handler = async (path) => path.startsWith('/interactions/likes?')
    ? {
        response: { ok: true, status: 200 },
        data: { data: { liked: false } },
        error: null,
      }
    : {
        response: { ok: false, status: 403 },
        data: { error: { message: 'This action is not allowed.' } },
        error: { status: 403, message: 'This action is not allowed.' },
      };

  await expect(toggleCommentLike('comment-1', 'viewer-a')).rejects.toThrow('This action is not allowed.');
  expect(calls).toHaveLength(2);
  expect(calls[1].options.method).toBe('POST');
});

test('validates a missing comment ID before touching the API', async () => {
  await expect(toggleCommentLike('   ', 'viewer-a')).rejects.toThrow('A valid comment ID is required.');
  expect(calls).toHaveLength(0);
});


test('wires the reply like button to the tested API adapter and authoritative list state', () => {
  const component = readFileSync(new URL('../components/Comments.tsx', import.meta.url), 'utf8');
  expect(component).toContain('toggleCommentLike as toggleCommentLikeRequest');
  expect(component).toContain('item.likedByViewer === true');
  expect(component).toContain('onPress={() => void toggleCommentLike(comment)}');
  expect(component).toContain("accessibilityLabel={likedComments[comment.id] ? t('comments.unlike') : t('comments.like')}");
});


test('does not send a like mutation when the viewer changes after reading status', async () => {
  handler = async (path) => {
    if (path.startsWith('/interactions/likes?')) {
      activeViewerId = 'viewer-b';
      return {
        response: { ok: true, status: 200 },
        data: { data: { liked: false, likeCount: 2 } },
        error: null,
      };
    }
    return {
      response: { ok: true, status: 201 },
      data: { data: { liked: true, likeCount: 3 } },
      error: null,
    };
  };

  await expect(toggleCommentLike('comment-switch', 'viewer-a')).rejects.toMatchObject({
    name: 'CommentLikeApiError',
    code: 'VIEWER_CHANGED',
  });
  expect(calls).toHaveLength(1);
  expect(calls[0].options.method).toBe('GET');
});

test('rejects comment likes when no authenticated viewer was captured', async () => {
  activeViewerId = null;
  await expect(toggleCommentLike('comment-anonymous', null)).rejects.toMatchObject({
    name: 'CommentLikeApiError',
    status: 401,
    code: 'UNAUTHENTICATED',
  });
  expect(calls).toHaveLength(0);
});


test('reconciles a comment like when W05 commits but the mutation response is lost', async () => {
  let liked = false;
  handler = async (path) => {
    if (path.startsWith('/interactions/likes?')) {
      return {
        response: { ok: true, status: 200 },
        data: { data: { liked } },
        error: null,
      };
    }
    liked = true;
    throw new TypeError('response connection lost after commit');
  };

  await expect(toggleCommentLike('comment-lost-response', 'viewer-a')).resolves.toEqual({ liked: true });

  expect(calls.map((call) => call.options.method)).toEqual(['GET', 'POST', 'GET']);
  expect(calls[1].options.idempotencyKey).toBeTruthy();
  expect(calls[0].options.expectedAccountId).toBe('viewer-a');
  expect(calls[2].options.expectedAccountId).toBe('viewer-a');
});

test('reconciles a comment unlike after an ambiguous server error', async () => {
  let liked = true;
  handler = async (path) => {
    if (path.startsWith('/interactions/likes?')) {
      return {
        response: { ok: true, status: 200 },
        data: { data: { liked } },
        error: null,
      };
    }
    liked = false;
    return {
      response: { ok: false, status: 503 },
      data: { error: { message: 'Temporary server failure.' } },
      error: { status: 503, message: 'Temporary server failure.' },
    };
  };

  await expect(toggleCommentLike('comment-unlike-ambiguous', 'viewer-a')).resolves.toEqual({ liked: false });
  expect(calls.map((call) => call.options.method)).toEqual(['GET', 'DELETE', 'GET']);
});

test('keeps definitive comment-like authorization failures as errors without reconciliation', async () => {
  handler = async (path) => path.startsWith('/interactions/likes?')
    ? {
        response: { ok: true, status: 200 },
        data: { data: { liked: false } },
        error: null,
      }
    : {
        response: { ok: false, status: 403 },
        data: { error: { message: 'This action is not allowed.' } },
        error: { status: 403, message: 'This action is not allowed.' },
      };

  await expect(toggleCommentLike('comment-forbidden', 'viewer-a')).rejects.toThrow('This action is not allowed.');
  expect(calls.map((call) => call.options.method)).toEqual(['GET', 'POST']);
});
