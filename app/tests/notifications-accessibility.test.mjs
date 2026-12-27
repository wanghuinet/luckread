import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const screen = readFileSync(
  new URL('../app/(drawer)/(tabs)/(notifications)/notifications.tsx', import.meta.url),
  'utf8',
);
const packageJson = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
);

test('notification rows announce read state and explain their navigation action', () => {
  expect(screen).toContain("accessibilityLabel={displayName + '，' + (item.readAt ? t('notifications.read') : t('notifications.unread')) + '，' + messageFor(item, t)}");
  expect(screen).toContain("accessibilityHint={t('notifications.openHint')}");
});

test('single-notification read action has an explicit accessible name and hint', () => {
  expect(screen).toContain("accessibilityLabel={t('notifications.markRead')}");
  expect(screen).toContain("accessibilityHint={t('notifications.markReadHint')}");
  expect(screen).toContain('accessibilityState={{ disabled: busyIds.has(item.id) }}');
});

test('mark-all-read action announces its scope and disabled state', () => {
  expect(screen).toContain("accessibilityLabel={t('notifications.markAllRead')}");
  expect(screen).toContain("accessibilityHint={t('notifications.markAllRead')}");
  expect(screen).toContain('accessibilityState={{ disabled: currentUnreadCount === 0 || currentReadAllBusy }}');
});

test('notification accessibility contract is included in the existing required social-screen test command', () => {
  expect(packageJson.scripts['test:social-screen-api']).toContain('tests/notifications-accessibility.test.mjs');
});


test('notification deep-link fetch surfaces HTTP failures instead of treating them as missing items', () => {
  expect(screen).toContain('if (!result.response.ok)');
  expect(screen).toContain("getApiErrorMessage(result.data, t('notifications.openError'), result.response.status)");
});
