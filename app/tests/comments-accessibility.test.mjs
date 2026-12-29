import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const comments = readFileSync(new URL('../components/Comments.tsx', import.meta.url), 'utf8');

test('reply actions expose accessible labels, hints, and state', () => {
  expect(comments).toContain("accessibilityLabel={refreshing || loading ? t('comments.refreshing') : t('comments.refresh')}");
  expect(comments).toContain("accessibilityLabel={submitting ? t('comments.posting') : t('comments.post')}");
  expect(comments).toContain("accessibilityLabel={t('comments.retryLoading')}");
  expect(comments).toContain("accessibilityLabel={t('comments.replyTo').replace('{username}', authorName)}");
  expect(comments).toContain('selected: likedComments[comment.id] === true');
  expect(comments).toContain("accessibilityLabel={loadingMore ? t('comments.loadingMore') : t('comments.loadMore')}");
});
