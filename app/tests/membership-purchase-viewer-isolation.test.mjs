import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const screenPath = new URL('../app/(drawer)/membership-plans.tsx', import.meta.url);

test('renders flexible offer ranges and requires a valid buyer-selected amount', async () => {
  const screen = await readFile(screenPath, 'utf8');
  const apiPath = new URL('../lib/subscriptions-api.ts', import.meta.url);
  const api = await readFile(apiPath, 'utf8');
  assert.match(screen, /item\.priceMode === 'FLEXIBLE'/);
  assert.match(screen, /item\.minimumPriceMinor/);
  assert.match(screen, /item\.suggestedPriceMinor/);
  assert.match(screen, /item\.maximumPriceMinor/);
  assert.match(screen, /<TextInput/);
  assert.match(screen, /disabled=\{busy \|\| !canPurchase \|\| !marketValid\}/);
  assert.match(screen, /createMembershipOrder\(item\.planId, \{[\s\S]{0,180}buyerMarketCode: purchaseBuyerMarketCode/);
  assert.match(screen, /isValidBuyerMarketCode\(buyerMarketCode\)/);
  assert.match(screen, /setBuyerMarketCode\(''\)/);
  assert.match(api, /buyerMarketCode: string/);
  assert.match(api, /selectedAmountMinor\?: number/);
  assert.match(api, /Number\.isSafeInteger\(selectedAmountMinor\)/);
});

test('trial conversion requires a server-priced disclosure, verified buyer market and explicit opt-in', async () => {
  const screen = await readFile(screenPath, 'utf8');
  const apiPath = new URL('../lib/subscriptions-api.ts', import.meta.url);
  const api = await readFile(apiPath, 'utf8');
  assert.match(screen, /createSubscriptionTrialTerms/);
  assert.match(screen, /acceptSubscriptionTrialTerms\(\s*terms, true/);
  assert.match(screen, /trialConsent/);
  assert.match(screen, /我已阅读并理解试用期限/);
  assert.match(screen, /firstChargeTaxDisclosure/);
  assert.match(screen, /trialPeriodDays/);
  assert.match(api, /createSubscriptionTrialTerms\(\s*planId: string,\s*buyerMarketCode: string/);
  assert.match(api, /acceptSubscriptionTrialTerms\([\s\S]{0,220}acceptAutoConversion: boolean/);
  assert.match(api, /acceptAutoConversion: true/);
});

test('flexible offers remain visible in plan catalogs but are excluded from fixed-price plan changes', async () => {
  const path = new URL('../app/(drawer)/subscription-change.tsx', import.meta.url);
  const source = await readFile(path, 'utf8');
  assert.match(source, /value\.priceMode === 'FLEXIBLE'/);
  assert.match(source, /plan\.priceMode === 'FIXED' &&\s*plan\.priceMinor !== null/);
});

test('membership purchase is bound to the account that initiated it', async () => {
  const source = await readFile(screenPath, 'utf8');
  assert.match(source, /const purchaseViewerId = useAuthStore\.getState\(\)\.user\?\.id/);
  assert.match(source, /current\.status === 'authenticated' && current\.user\?\.id === purchaseViewerId/);
  assert.match(source, /if \(!isPurchaseViewerCurrent\(\)\) \{[\s\S]{0,180}账号已切换/);
});

test('account identity is rechecked before creating a payment intent and opening native payment', async () => {
  const source = await readFile(screenPath, 'utf8');
  const intent = source.indexOf('const intentResult = await createMembershipPaymentIntent');
  const intentGuard = source.lastIndexOf('if (!isPurchaseViewerCurrent())', intent);
  const present = source.indexOf('const result = await presentNativeMembershipPayment');
  const presentGuard = source.lastIndexOf('if (!isPurchaseViewerCurrent())', present);
  assert.ok(intentGuard >= 0 && intentGuard < intent, 'account must be checked before payment intent creation');
  assert.ok(presentGuard >= 0 && presentGuard < present, 'account must be checked before presenting payment');
});


test('order and payment-intent creation bind credentials to the initiating account', async () => {
  const screen = await readFile(screenPath, 'utf8');
  const apiPath = new URL('../app/lib/subscriptions-api.ts', import.meta.url);
  const api = await readFile(apiPath, 'utf8');
  assert.match(api, /createMembershipOrder\(\s*planId: string,\s*options: \{ buyerMarketCode: string/);
  assert.match(api, /expectedAccountId: options\.expectedAccountId/);
  assert.match(screen, /createMembershipOrder\(item\.planId, \{\s*buyerMarketCode: purchaseBuyerMarketCode,[\s\S]{0,150}expectedAccountId: purchaseViewerId/);
  assert.match(screen, /createMembershipPaymentIntent\(orderData\.orderId, \{ expectedAccountId: purchaseViewerId \}\)/);
  const order = screen.indexOf('const orderResult = await createMembershipOrder');
  assert.ok(screen.lastIndexOf('if (!isPurchaseViewerCurrent()) return;', order) >= 0,
    'account must be checked immediately before order creation');
});

test('stale purchase completion cannot overwrite the newly active account UI', async () => {
  const source = await readFile(screenPath, 'utf8');
  assert.match(source, /if \(isPurchaseViewerCurrent\(\)\) \{\s*setPurchaseMessage/);
  assert.match(source, /finally \{\s*if \(isPurchaseViewerCurrent\(\)\) setBusyPlanId\(null\);/);
  assert.match(source, /previousViewerIdRef\.current !== viewerId[\s\S]{0,180}setBusyPlanId\(null\)/);
});


test('an order response arriving after account switch cannot write a stale purchase message', async () => {
  const source = await readFile(screenPath, 'utf8');
  const order = source.indexOf('const orderData = order as');
  const intent = source.indexOf('const intentResult = await createMembershipPaymentIntent', order);
  assert.ok(order >= 0 && intent > order, 'order response handling must precede intent creation');
  const between = source.slice(order, intent);
  assert.match(between, /if \(!isPurchaseViewerCurrent\(\)\) return;/);
  assert.doesNotMatch(between, /setPurchaseMessage/,
    'stale order completion must not write into the newly active account UI');
});
