import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const screen = readFileSync(new URL('../app/(drawer)/subscription-change.tsx', import.meta.url), 'utf8');
const catalogs = ['en', 'zh', 'tw'].map((locale) =>
  JSON.parse(readFileSync(new URL('../../packages/i18n/catalogs/' + locale + '.json', import.meta.url), 'utf8')),
);

test('subscription change screen has EN/ZH/TW catalog parity for all referenced keys', () => {
  const keys = [...new Set([...screen.matchAll(/'(subscriptionChange\.[A-Za-z0-9]+)'/g)].map((match) => match[1]))];
  expect(keys.length).toBeGreaterThan(45);
  for (const catalog of catalogs) for (const key of keys) expect(catalog[key], key).toBeTruthy();
});

test('subscription change screen has no hardcoded Chinese UI copy', () => {
  expect(screen).not.toMatch(/[\u3400-\u9fff]/);
});

test('subscription change prices and dates follow the selected UI locale', () => {
  expect(screen).toContain('getLocaleTag(locale)');
  expect(screen).toContain('new Intl.NumberFormat(localeTag');
  expect(screen).toContain('date.toLocaleString(localeTag)');
  expect(screen).not.toContain('zh-CN');
});

test('subscription change preserves server-confirmed payment and scheduling flows', () => {
  expect(screen).toContain('createSubscriptionPlanUpgradeCheckout');
  expect(screen).toContain('scheduleSubscriptionPlanDowngrade');
  expect(screen).toContain('scheduleSubscriptionBillingIntervalChange');
  expect(screen).toContain('Hyperswitch');
  expect(catalogs[0]['subscriptionChange.paymentPending']).toContain('webhook');
});
