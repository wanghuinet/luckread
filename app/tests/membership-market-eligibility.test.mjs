import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

test('membership plans exposes advisory market availability and rechecks before order creation', () => {
  const screen = readFileSync(new URL('../app/(drawer)/membership-plans.tsx', import.meta.url), 'utf8');
  const purchase = screen.slice(screen.indexOf('const handlePurchase'), screen.indexOf('if (authStatus === \'loading\')'));
  expect(screen).toContain('检查此市场是否可售');
  expect(screen).toContain('handleCheckMarketEligibility');
  expect(screen).toContain('该市场当前通过准入预检查');
  expect(purchase).toContain('fetchMembershipMarketEligibility');
  expect(purchase.indexOf('fetchMembershipMarketEligibility')).toBeLessThan(purchase.indexOf('createMembershipOrder'));
  expect(purchase).toContain('尚未创建订单或支付');
  expect(screen).toContain('checkoutRecheckRequired !== true');
});
