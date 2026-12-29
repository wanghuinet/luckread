import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const feedItem = readFileSync(new URL('../components/FeedItem.tsx', import.meta.url), 'utf8');

test('feed and post detail author profile links expose button semantics and destination context', () => {
  const authorLinks = feedItem.match(/accessibilityLabel=\{t\('post\.viewAuthor'\)\.replace\('\{username\}', authorHandle\)\}/g) ?? [];
  const authorHints = feedItem.match(/accessibilityHint=\{t\('post\.viewAuthorHint'\)\}/g) ?? [];

  expect(authorLinks).toHaveLength(2);
  expect(authorHints).toHaveLength(2);
  expect(feedItem.match(/accessibilityRole="button"/g)?.length).toBeGreaterThanOrEqual(2);
  expect(feedItem).toContain("onPress={() => router.push('/profile/' + encodeURIComponent(profileIdentifier))}");
  expect(feedItem).toContain("onPress={() => router.push(\`/profile/\${encodeURIComponent(profileIdentifier)}\`)}");
});
