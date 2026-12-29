import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const screen = readFileSync(new URL('../app/(drawer)/notification-preferences.tsx', import.meta.url), 'utf8');
const catalogs = ['en', 'zh', 'tw'].map((locale) =>
  JSON.parse(readFileSync(new URL('../../packages/i18n/catalogs/' + locale + '.json', import.meta.url), 'utf8')),
);

test('notification preferences screen has EN/ZH/TW catalog parity for all referenced keys', () => {
  const keys = [...new Set([...screen.matchAll(/'(notification\\.[A-Za-z0-9]+|common\\.(?:back|signIn|retry|saved))'/g)].map((match) => match[1]))];
  expect(keys.length).toBeGreaterThan(30);
  for (const catalog of catalogs) {
    for (const key of keys) expect(catalog[key], key).toBeTruthy();
  }
});

test('notification preferences screen has no hardcoded Chinese UI copy', () => {
  expect(screen).not.toMatch(/[\\u3400-\\u9fff]/);
});

test('notification preferences keeps device permission and account-scoped save flows', () => {
  expect(screen).toContain('requestDevicePushPermission(operationAccountId)');
  expect(screen).toContain('getDevicePushPermission()');
  expect(screen).toContain('saveNotificationPreferences(preferences, operationAccountId)');
  expect(screen).toContain("useAuthStore.getState().user?.id !== operationAccountId");
  expect(screen).toContain('Linking.openSettings()');
});
