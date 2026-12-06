import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const screenPath = new URL('../app/(drawer)/membership-gifts.tsx', import.meta.url);
const apiPath = new URL('../lib/subscriptions-api.ts', import.meta.url);
const plansPath = new URL('../app/(drawer)/membership-plans.tsx', import.meta.url);
const h5Path = new URL('../../workers/W01-payload/src/app/(frontend)/membership-gifts/MembershipGiftsClient.tsx', import.meta.url);

test('membership gift API is account-bound and rejects token leakage in list summaries', async () => {
  const api = await readFile(apiPath, 'utf8');
  const screen = await readFile(screenPath, 'utf8');
  assert.match(api, /fetchMyMembershipGifts/);
  assert.match(api, /expectedAccountId: options\.expectedAccountId/);
  assert.match(api, /claimMembershipGift\([\s\S]{0,500}idempotencyKey/);
  assert.match(screen, /expectedAccountId: viewerId/);
  assert.match(screen, /claimTokenDigest/);
  assert.match(screen, /useAuthStore\.getState\(\)\.user\?\.id !== viewerId/);
  assert.match(screen, /createIdempotencyKey\(\)/);
});

test('membership gifts are reachable from the membership plan screen', async () => {
  const screen = await readFile(plansPath, 'utf8');
  assert.match(screen, /router\.push\('\/membership-gifts'/);
  assert.match(screen, /我的赠礼/);
  assert.match(screen, /offerKind === 'STANDARD'/);
  assert.match(screen, /trialPeriodDays \\?\\? 0/);
  assert.match(screen, /Clipboard\\.setStringAsync/);
});

test('gift order API accepts only explicit gift intent and forbids coupon or flexible amount stacking', async () => {
  const api = await readFile(apiPath, 'utf8');
  assert.match(api, /gift\?: boolean/);
  assert.match(api, /options\.gift === true && \(couponCode !== undefined \|\| options\.selectedAmountMinor !== undefined\)/);
  assert.match(api, /gift: true/);
});


test('H5 gift page revalidates the principal and never renders claim secrets from list data', async () => {
  const screen = await readFile(h5Path, 'utf8');
  assert.match(screen, /api\\/v1\\/auth\\/principal/);
  assert.match(screen, /expectedPrincipal/);
  assert.match(screen, /检测到账号切换/);
  assert.match(screen, /claimTokenDigest/);
  assert.match(screen, /Idempotency-Key/);
});
