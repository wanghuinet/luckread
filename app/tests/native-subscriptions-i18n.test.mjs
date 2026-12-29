import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const screen = readFileSync(new URL('../app/(drawer)/subscriptions.tsx', import.meta.url), 'utf8');
const catalogs = ['en', 'zh', 'tw'].map((locale) =>
  JSON.parse(readFileSync(new URL(`../../packages/i18n/catalogs/${locale}.json`, import.meta.url), 'utf8')),
);

test('native subscriptions screen uses shared translation keys with EN/ZH/TW catalog parity', () => {
  const keys = [...new Set([...screen.matchAll(/'(subscriptions\.[A-Za-z0-9]+)'/g)].map((match) => match[1]))];
  const statusKeys = ['subscriptions.statusPending', 'subscriptions.statusTrialing', 'subscriptions.statusActive',
    'subscriptions.statusPastDue', 'subscriptions.statusPaused', 'subscriptions.statusCanceled', 'subscriptions.statusExpired'];
  expect(keys.length).toBeGreaterThan(35);
  expect(statusKeys).toHaveLength(7);
  expect(screen).toContain('STATUS_KEYS[item.status]');
  for (const catalog of catalogs) {
    for (const key of [...keys, ...statusKeys]) expect(catalog[key], key).toBeTruthy();
  }
});

test('native subscriptions screen contains no hardcoded Chinese UI copy', () => {
  expect(screen).not.toMatch(/[\u3400-\u9fff]/);
});

test('native subscription dates follow the selected UI locale', () => {
  expect(screen).toContain('getLocaleTag(locale)');
  expect(screen).toContain('toLocaleDateString(localeTag)');
  expect(screen).not.toContain("zh-CN");
});
