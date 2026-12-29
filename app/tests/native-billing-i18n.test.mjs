import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const screen = readFileSync(new URL('../app/(drawer)/billing.tsx', import.meta.url), 'utf8');
const catalogs = ['en', 'zh', 'tw'].map((locale) =>
  JSON.parse(readFileSync(new URL(`../../packages/i18n/catalogs/${locale}.json`, import.meta.url), 'utf8')),
);

test('native billing screen uses shared translation keys with complete EN/ZH/TW catalog parity', () => {
  const keys = [...new Set([...screen.matchAll(/'((?:billing|common)\.[A-Za-z0-9]+)'/g)].map((match) => match[1]))];
  expect(keys.length).toBeGreaterThan(40);
  for (const catalog of catalogs) {
    for (const key of keys) expect(catalog[key], key).toBeTruthy();
  }
});

test('native billing screen contains no hardcoded Chinese UI copy', () => {
  expect(screen).not.toMatch(/[\u3400-\u9fff]/);
});

test('native billing dates and currencies follow the selected UI locale', () => {
  expect(screen).toContain('getLocaleTag(locale)');
  expect(screen).toContain('new Intl.NumberFormat(localeTag');
  expect(screen).toContain('toLocaleString(localeTag)');
  expect(screen).not.toContain("zh-CN");
  expect(screen).toContain("t('billing.requestRefundAmountSuffix')");
});
