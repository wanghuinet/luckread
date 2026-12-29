import { beforeEach, expect, mock, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const calls = [];
mock.module('../lib/api-client.ts', () => ({
  apiRequest: async (path, options) => {
    calls.push({ path, options });
    return { response: { ok: true, status: 200 }, data: { data: { docs: [] } }, error: null };
  },
}));

const {
  checkMembershipMarketEligibility,
  createMembershipOrder,
  createSingleArticleOrder,
  createSubscriptionTrialTerms,
  acceptSubscriptionTrialTerms,
  createMembershipPaymentIntent,
  createSubscriptionPlanUpgradeCheckout,
  fetchActiveMembershipPlansPage,
  fetchMySubscription,
  fetchMySubscriptionsPage,
  fetchSavedPaymentMethods,
  fetchSubscriptionPlanChangePreview,
  revokeSavedPaymentMethod,
  scheduleSubscriptionBillingIntervalChange,
  scheduleSubscriptionPlanDowngrade,
} = await import('../lib/subscriptions-api.ts');

beforeEach(() => {
  calls.length = 0;
});

test('pins Android Kotlin to the Hyperswitch and Expo SDK 58 compatible version', () => {
  const appConfig = JSON.parse(readFileSync(new URL('../app.json', import.meta.url), 'utf8'));
  const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const buildProperties = appConfig.expo.plugins.find(
    (plugin) => Array.isArray(plugin) && plugin[0] === 'expo-build-properties',
  );

  expect(packageJson.dependencies['expo-build-properties']).toBe('~58.0.12');
  expect(packageJson.dependencies['react-native']).toBe('0.88.2');
  // Expo SDK 58 / React Native 0.88 use the New Architecture by default; keep it enabled or implicit.
  expect(appConfig.expo.newArchEnabled).not.toBe(false);
  expect(buildProperties?.[1]?.android).toMatchObject({
    buildToolsVersion: '37.0.0',
    compileSdkVersion: 37,
    targetSdkVersion: 36,
    kotlinVersion: '2.2.0',
  });
});

test('loads the signed-in subscriber list through the canonical W01 route', async () => {
  const controller = new AbortController();
  await fetchMySubscriptionsPage({ page: 2, limit: 15, signal: controller.signal, expectedAccountId: 'viewer-a' });

  expect(calls).toHaveLength(1);
  expect(calls[0]?.path).toBe('/memberships/subscriptions?limit=15&page=2');
  expect(calls[0]?.options.method).toBe('GET');
  expect(calls[0]?.options.signal).toBe(controller.signal);
  expect(calls[0]?.options.expectedAccountId).toBe('viewer-a');
});

test('loads a single subscriber-owned subscription through the canonical W01 route', async () => {
  await fetchMySubscription('sub_' + 'a'.repeat(64), { expectedAccountId: 'viewer-a' });

  expect(calls).toHaveLength(1);
  expect(calls[0]?.path).toBe('/memberships/subscriptions/sub_' + 'a'.repeat(64));
  expect(calls[0]?.options.method).toBe('GET');
  expect(calls[0]?.options.expectedAccountId).toBe('viewer-a');
});

test('loads the W07 plan-change preview without mutating subscription state', async () => {
  const subscriptionId = 'sub_' + 'a'.repeat(64);
  const planId = 'plan_' + 'b'.repeat(64);
  const controller = new AbortController();
  await fetchSubscriptionPlanChangePreview(subscriptionId, planId, { signal: controller.signal, expectedAccountId: 'viewer-a' });

  expect(calls).toHaveLength(1);
  expect(calls[0]?.path).toBe('/memberships/subscriptions/' + subscriptionId +
    '/change-plan-preview?targetPlanId=' + planId);
  expect(calls[0]?.options.method).toBe('GET');
  expect(calls[0]?.options.signal).toBe(controller.signal);
  expect(calls[0]?.options.expectedAccountId).toBe('viewer-a');
});

test('starts an upgrade checkout using W07 quote ETag and an idempotency key', async () => {
  const subscriptionId = 'sub_' + 'a'.repeat(64);
  const planId = 'plan_' + 'b'.repeat(64);
  const etag = '"lr-v7"';
  await createSubscriptionPlanUpgradeCheckout(subscriptionId, planId, etag, 'upgrade_attempt_1', { expectedAccountId: 'viewer-a' });

  expect(calls).toHaveLength(1);
  expect(calls[0]?.path).toBe('/memberships/subscriptions/' + subscriptionId + '/change-plan/checkout');
  expect(calls[0]?.options.method).toBe('POST');
  expect(calls[0]?.options.headers).toEqual({ 'If-Match': etag });
  expect(calls[0]?.options.idempotencyKey).toBe('upgrade_attempt_1');
  expect(calls[0]?.options.expectedAccountId).toBe('viewer-a');
  expect(JSON.parse(calls[0]?.options.body)).toEqual({ planId });
});

test('schedules a downgrade at the end of the current subscription period', async () => {
  const subscriptionId = 'sub_' + 'a'.repeat(64);
  const planId = 'plan_' + 'b'.repeat(64);
  const etag = '"lr-v2"';
  await scheduleSubscriptionPlanDowngrade(subscriptionId, planId, etag, 'downgrade_attempt_1', { expectedAccountId: 'viewer-a' });

  expect(calls).toHaveLength(1);
  expect(calls[0]?.path).toBe('/memberships/subscriptions/' + subscriptionId + '/change-plan/schedule');
  expect(calls[0]?.options.method).toBe('POST');
  expect(calls[0]?.options.headers).toEqual({ 'If-Match': etag });
  expect(calls[0]?.options.idempotencyKey).toBe('downgrade_attempt_1');
  expect(calls[0]?.options.expectedAccountId).toBe('viewer-a');
  expect(JSON.parse(calls[0]?.options.body)).toEqual({ planId });
});

test('schedules a billing interval change through the existing W07 operation', async () => {
  const subscriptionId = 'sub_' + 'a'.repeat(64);
  const planId = 'plan_' + 'b'.repeat(64);
  const etag = '"lr-v4"';
  await scheduleSubscriptionBillingIntervalChange(subscriptionId, planId, etag, 'interval_attempt_1', { expectedAccountId: 'viewer-a' });

  expect(calls).toHaveLength(1);
  expect(calls[0]?.path).toBe('/memberships/subscriptions/' + subscriptionId + '/change-plan/interval-schedule');
  expect(calls[0]?.options.method).toBe('POST');
  expect(calls[0]?.options.headers).toEqual({ 'If-Match': etag });
  expect(calls[0]?.options.idempotencyKey).toBe('interval_attempt_1');
  expect(calls[0]?.options.expectedAccountId).toBe('viewer-a');
  expect(JSON.parse(calls[0]?.options.body)).toEqual({ planId });
});

test('requests immutable server-priced trial terms with a stable idempotency key', async () => {
  const planId = 'plan_' + 'a'.repeat(64);
  await createSubscriptionTrialTerms(planId, 'US-CA', 'trial_terms_attempt_1', { expectedAccountId: 'viewer-a' });

  expect(calls).toHaveLength(1);
  expect(calls[0]?.path).toBe('/memberships/subscriptions/trial/terms');
  expect(calls[0]?.options.method).toBe('POST');
  expect(calls[0]?.options.idempotencyKey).toBe('trial_terms_attempt_1');
  expect(JSON.parse(calls[0]?.options.body)).toEqual({ planId, buyerMarketCode: 'US-CA' });
  expect(calls[0]?.options.expectedAccountId).toBe('viewer-a');
});

test('accepts the exact immutable trial terms without allowing client price overrides', async () => {
  const planId = 'plan_' + 'a'.repeat(64);
  const terms = { planId, consentId: 'trc_' + 'b'.repeat(32), termsHash: 'c'.repeat(64) };
  await acceptSubscriptionTrialTerms(terms, true, 'trial_accept_attempt_1', { expectedAccountId: 'viewer-a' });

  expect(calls).toHaveLength(1);
  expect(calls[0]?.path).toBe('/memberships/subscriptions/trial');
  expect(calls[0]?.options.method).toBe('POST');
  expect(calls[0]?.options.idempotencyKey).toBe('trial_accept_attempt_1');
  expect(JSON.parse(calls[0]?.options.body)).toEqual({ ...terms, acceptAutoConversion: true });
  expect(calls[0]?.options.expectedAccountId).toBe('viewer-a');
});

test('rejects invalid trial terms or consent identifiers before transport', () => {
  expect(() => createSubscriptionTrialTerms('plan_invalid', 'US-CA', 'trial_terms_attempt_1')).toThrow('plan ID');
  expect(() => createSubscriptionTrialTerms('plan_' + 'a'.repeat(64), 'invalid', 'trial_terms_attempt_1')).toThrow('buyer market');
  expect(() => createSubscriptionTrialTerms('plan_' + 'a'.repeat(64), 'US-CA', '')).toThrow('idempotency key');
  expect(() => acceptSubscriptionTrialTerms({
    planId: 'plan_' + 'a'.repeat(64), consentId: 'invalid', termsHash: 'c'.repeat(64),
  }, true, 'trial_accept_attempt_1')).toThrow('immutable trial terms');
  expect(() => acceptSubscriptionTrialTerms({
    planId: 'plan_' + 'a'.repeat(64), consentId: 'trc_' + 'b'.repeat(32), termsHash: 'c'.repeat(64),
  }, false, 'trial_accept_attempt_1')).toThrow('Explicit acceptance');
  expect(calls).toHaveLength(0);
});

test('loads active public membership plans through the existing W01 catalog route', async () => {
  const controller = new AbortController();
  await fetchActiveMembershipPlansPage({ limit: 10, cursor: 'opaque/cursor', signal: controller.signal });

  expect(calls).toHaveLength(1);
  expect(calls[0]?.path).toBe('/plans?limit=10&cursor=opaque%2Fcursor');
  expect(calls[0]?.options.method).toBe('GET');
  expect(calls[0]?.options.signal).toBe(controller.signal);
});

test('filters public membership plans to one creator without changing pagination', async () => {
  await fetchActiveMembershipPlansPage({
    limit: 10,
    cursor: 'opaque/cursor',
    creatorId: 'creator_42',
  });

  expect(calls).toHaveLength(1);
  expect(calls[0]?.path).toBe('/plans?limit=10&cursor=opaque%2Fcursor&creatorId=creator_42');
  expect(calls[0]?.options.method).toBe('GET');
});

test('rejects malformed creator filters before transport', () => {
  expect(() => fetchActiveMembershipPlansPage({ creatorId: '../other' }))
    .toThrow('creator ID is invalid');
  expect(() => fetchActiveMembershipPlansPage({ creatorId: ' creator_42 ' }))
    .toThrow('creator ID is invalid');
  expect(calls).toHaveLength(0);
});

test('checks current buyer-market eligibility without creating an order', async () => {
  const planId = 'plan_' + 'a'.repeat(64);
  await checkMembershipMarketEligibility(planId, 'SG', { expectedAccountId: 'viewer-a' });

  expect(calls).toHaveLength(1);
  expect(calls[0]?.path).toBe('/commerce/market-eligibility?planId=' + planId + '&buyerMarketCode=SG');
  expect(calls[0]?.options.method).toBe('GET');
  expect(calls[0]?.options.body).toBeUndefined();
  expect(calls[0]?.options.expectedAccountId).toBe('viewer-a');
});

test('rejects invalid market eligibility lookup inputs before transport', () => {
  expect(() => checkMembershipMarketEligibility('plan_invalid', 'SG')).toThrow('valid published membership plan ID');
  expect(() => checkMembershipMarketEligibility('plan_' + 'a'.repeat(64), 'sg')).toThrow('buyer billing country/region');
  expect(calls).toHaveLength(0);
});

test('creates a fixed-price membership order without client price assertions', async () => {
  const planId = 'plan_' + 'a'.repeat(64);
  await createMembershipOrder(planId, { buyerMarketCode: 'SG' });

  expect(calls).toHaveLength(1);
  expect(calls[0]?.path).toBe('/commerce/orders');
  expect(calls[0]?.options.method).toBe('POST');
  expect(JSON.parse(calls[0]?.options.body)).toEqual({
    buyerMarketCode: 'SG',
    items: [{ itemRef: planId, quantity: 1 }],
  });
});

test('passes a validated creator coupon code through membership checkout', async () => {
  const planId = 'plan_' + 'a'.repeat(64);
  const couponCode = 'LR' + 'A'.repeat(48);
  await createMembershipOrder(planId, { buyerMarketCode: 'US-CA', couponCode, expectedAccountId: 'viewer-a' });

  expect(calls).toHaveLength(1);
  expect(JSON.parse(calls[0]?.options.body)).toEqual({
    buyerMarketCode: 'US-CA',
    couponCode,
    items: [{ itemRef: planId, quantity: 1 }],
  });
  expect(calls[0]?.options.expectedAccountId).toBe('viewer-a');
});

test('passes a validated coupon code through single-article checkout', async () => {
  const offerId = 'aof_' + 'b'.repeat(64);
  const couponCode = 'LR' + 'C'.repeat(48);
  await createSingleArticleOrder(offerId, { buyerMarketCode: 'US-CA', couponCode });

  expect(calls).toHaveLength(1);
  expect(JSON.parse(calls[0]?.options.body)).toEqual({
    buyerMarketCode: 'US-CA',
    couponCode,
    items: [{ itemRef: offerId, quantity: 1 }],
  });
});

test('rejects malformed coupon codes before transport for either commerce product', () => {
  const planId = 'plan_' + 'a'.repeat(64);
  const offerId = 'aof_' + 'b'.repeat(64);
  for (const couponCode of ['', 'lr' + 'A'.repeat(48), 'LR' + 'a'.repeat(48), 'LR' + 'A'.repeat(47), 'LR' + 'A'.repeat(49)]) {
    expect(() => createMembershipOrder(planId, { buyerMarketCode: 'US-CA', couponCode })).toThrow('generated coupon code');
    expect(() => createSingleArticleOrder(offerId, { buyerMarketCode: 'US-CA', couponCode })).toThrow('generated coupon code');
  }
  expect(calls).toHaveLength(0);
});

test('passes only a bounded selected minor-unit amount for flexible membership checkout', async () => {
  const planId = 'plan_' + 'a'.repeat(64);
  await createMembershipOrder(planId, { buyerMarketCode: 'US-CA', selectedAmountMinor: 1250, expectedAccountId: 'viewer-a' });

  expect(calls).toHaveLength(1);
  expect(JSON.parse(calls[0]?.options.body)).toEqual({
    buyerMarketCode: 'US-CA',
    items: [{ itemRef: planId, quantity: 1, selectedAmountMinor: 1250 }],
  });
  expect(calls[0]?.options.expectedAccountId).toBe('viewer-a');
});

test('rejects missing or invalid buyer billing markets before transport', () => {
  const planId = 'plan_' + 'a'.repeat(64);
  for (const buyerMarketCode of [undefined, '', 'sg', 'Z9', 'US-']) {
    expect(() => createMembershipOrder(planId, { buyerMarketCode })).toThrow('buyer billing country/region');
  }
  expect(calls).toHaveLength(0);
});

test('rejects invalid flexible membership selections before transport', () => {
  const planId = 'plan_' + 'a'.repeat(64);
  for (const selectedAmountMinor of [0, -1, 1.5, Number.MAX_SAFE_INTEGER, '1250']) {
    expect(() => createMembershipOrder(planId, { buyerMarketCode: 'SG', selectedAmountMinor })).toThrow('positive safe integer');
  }
  expect(calls).toHaveLength(0);
});

test('creates a customer-owned payment intent using only the server-created order ID', async () => {
  await createMembershipPaymentIntent('ord_checkout_001', { expectedAccountId: 'viewer-a' });

  expect(calls).toHaveLength(1);
  expect(calls[0]?.path).toBe('/payments/intents');
  expect(calls[0]?.options.method).toBe('POST');
  expect(calls[0]?.options.expectedAccountId).toBe('viewer-a');
  expect(JSON.parse(calls[0]?.options.body)).toEqual({ orderId: 'ord_checkout_001' });
});

test('rejects invalid order and plan identifiers before making a mutation', () => {
  expect(() => createMembershipOrder('plan_invalid')).toThrow('valid published membership plan ID');
  expect(() => createMembershipPaymentIntent('ord_invalid/other')).toThrow('valid membership order ID');
  expect(() => fetchMySubscription('invalid_subscription')).toThrow('valid subscription ID');
  expect(() => fetchSubscriptionPlanChangePreview('invalid_sub_id', 'plan_invalid')).toThrow('valid subscription ID');
  expect(() => createSubscriptionPlanUpgradeCheckout('sub_' + 'a'.repeat(64), 'plan_invalid', '"lr-v1"', 'key_1'))
    .toThrow('valid published membership plan ID');
  expect(() => scheduleSubscriptionPlanDowngrade('sub_' + 'a'.repeat(64), 'plan_' + 'b'.repeat(64), 'bad-etag', 'key_1'))
    .toThrow('current subscription ETag');
  expect(() => scheduleSubscriptionBillingIntervalChange('sub_' + 'a'.repeat(64), 'plan_' + 'b'.repeat(64), '"lr-v1"', 'invalid key'))
    .toThrow('idempotency key');
  expect(calls).toHaveLength(0);
});

test('loads saved payment methods using the payment-method collection endpoint', async () => {
  await fetchSavedPaymentMethods({ expectedAccountId: 'viewer-a' });
  expect(calls).toHaveLength(1);
  expect(calls[0]?.path).toBe('/payment-methods');
  expect(calls[0]?.options.method).toBe('GET');
  expect(calls[0]?.options.expectedAccountId).toBe('viewer-a');
});

test('revokes a saved payment method through the dedicated payment-method resource', async () => {
  await revokeSavedPaymentMethod('spm_' + 'a'.repeat(26), 'revoke_attempt_1', { expectedAccountId: 'viewer-a' });
  expect(calls).toHaveLength(1);
  expect(calls[0]?.path).toBe('/payment-methods/' + 'spm_' + 'a'.repeat(26));
  expect(calls[0]?.options.method).toBe('DELETE');
  expect(calls[0]?.options.idempotencyKey).toBe('revoke_attempt_1');
  expect(calls[0]?.options.expectedAccountId).toBe('viewer-a');
});

test('rejects invalid payment-method IDs and revocation keys before transport', () => {
  expect(() => revokeSavedPaymentMethod('spm_invalid', 'key_1')).toThrow('Saved payment method ID is invalid.');
  expect(() => revokeSavedPaymentMethod('spm_' + 'a'.repeat(26), 'invalid key')).toThrow('idempotency key');
  expect(calls).toHaveLength(0);
});

test('connects supported plan changes and keeps unverified subscription lifecycle actions gated', async () => {
  const api = await import('../lib/subscriptions-api.ts');
  const subscriptionsScreen = readFileSync(new URL('../app/(drawer)/subscriptions.tsx', import.meta.url), 'utf8');
  const planChangeScreen = readFileSync(new URL('../app/(drawer)/subscription-change.tsx', import.meta.url), 'utf8');
  const plansScreen = readFileSync(new URL('../app/(drawer)/membership-plans.tsx', import.meta.url), 'utf8');
  const drawer = readFileSync(new URL('../app/(drawer)/_layout.tsx', import.meta.url), 'utf8');

  expect(Object.keys(api).sort()).toEqual([
    'checkMembershipMarketEligibility',
    'checkSingleArticleMarketEligibility',
    'createArticleOfferDraft',
    'createMembershipOrder',
    'createMembershipPaymentIntent',
    'createSingleArticleOrder',
    'createSingleArticlePaymentIntent',
    'createSubscriptionPlanUpgradeCheckout',
    'createSubscriptionTrialTerms',
    'acceptSubscriptionTrialTerms',
    'fetchActiveMembershipPlansPage',
    'fetchActiveSingleArticleOffer',
    'fetchMySubscription',
    'fetchMySubscriptionsPage',
    'fetchMyMembershipGifts',
    'claimMembershipGift',
    'fetchSavedPaymentMethods',
    'fetchSubscriptionPlanChangePreview',
    'publishSingleArticleOffer',
    'reviseArticleOfferDraft',
    'revokeSavedPaymentMethod',
    'scheduleSubscriptionBillingIntervalChange',
    'scheduleSubscriptionPlanDowngrade',
    'submitSingleArticleRights',
    'suspendSingleArticleOffer',
  ].sort());
  expect(subscriptionsScreen).not.toContain('transitionMySubscription');
  expect(subscriptionsScreen).not.toContain('onTransition');
  expect(subscriptionsScreen).not.toContain('取消订阅');
  expect(subscriptionsScreen).not.toContain('暂停订阅');
  expect(subscriptionsScreen).not.toContain('恢复订阅');
  expect(subscriptionsScreen).toContain("t('subscriptions.managePlan')");
  expect(subscriptionsScreen).toContain("t('subscriptions.manageSubscription')");
  expect(subscriptionsScreen).toContain('/subscription-change?subscriptionId=');
  expect(planChangeScreen).toContain('fetchSubscriptionPlanChangePreview');
  expect(planChangeScreen).toContain('viewerGenerationRef');
  expect(planChangeScreen).toContain('assertCurrentViewer(expectedViewerId, generation)');
  expect(planChangeScreen).toContain('expectedAccountId: expectedViewerId');
  expect(planChangeScreen).toContain('createSubscriptionPlanUpgradeCheckout');
  expect(planChangeScreen).toContain('scheduleSubscriptionPlanDowngrade');
  expect(planChangeScreen).toContain('scheduleSubscriptionBillingIntervalChange');
  expect(planChangeScreen).toContain('presentNativeMembershipPayment');
  expect(planChangeScreen).toContain("t('subscriptionChange.paymentPending')");
  expect(planChangeScreen).not.toContain("transition(item, 'cancel')");
  expect(planChangeScreen).not.toContain("transition(item, 'pause')");
  expect(planChangeScreen).not.toContain("transition(item, 'resume')");
  expect(drawer).toContain('subscription-change');
  expect(plansScreen).toContain('fetchActiveMembershipPlansPage');
  expect(plansScreen).toContain('W07 已发布的公开会员目录');
  expect(plansScreen).toContain('checkMembershipMarketEligibility');
  expect(plansScreen).toContain('市场资格已通过，正在创建订单…');
});


test('single-article rights submission requires a matching offer version precondition', () => {
  const route = readFileSync(new URL(
    '../../workers/W01-payload/src/app/api/v1/creator/article-offers/[offerId]/submit-rights/route.ts',
    import.meta.url,
  ), 'utf8');
  const openapi = readFileSync(new URL(
    '../../contracts/openapi/v1/openapi.yaml',
    import.meta.url,
  ), 'utf8');
  const operationStart = openapi.indexOf('operationId: submitSingleArticleRights');
  const operationEnd = openapi.indexOf('\n  /', operationStart);
  const operation = openapi.slice(operationStart, operationEnd);

  expect(route).toContain("request.headers.get('If-Match')");
  expect(route).toContain('offerData.version !== Number(match[1])');
  expect(route).toContain('expectedVersion: Number(match[1])');
  expect(operation).toContain('IfMatchRequired');
  expect(operation).toContain("'412': { $ref: '#/components/responses/PreconditionFailed' }");
  expect(operation).toContain("'428': { $ref: '#/components/responses/PreconditionRequired' }");
});


test('W01 requires trusted edge buyer market only for single-article commerce', () => {
  const commerceClient = readFileSync(new URL(
    '../../workers/W01-payload/src/commerce/w07-commerce-client.ts',
    import.meta.url,
  ), 'utf8');
  const orderRoute = readFileSync(new URL(
    '../../workers/W01-payload/src/app/api/v1/commerce/orders/route.ts',
    import.meta.url,
  ), 'utf8');
  const eligibilityRoute = readFileSync(new URL(
    '../../workers/W01-payload/src/app/api/v1/commerce/market-eligibility/route.ts',
    import.meta.url,
  ), 'utf8');
  expect(commerceClient).toContain('validateBuyerMarketCode');
  expect(orderRoute).toContain('validateBuyerMarketCode');
  expect(orderRoute).toContain('containsSingleArticleOffer');
  expect(orderRoute).toContain('resolveTrustedBuyerMarketCode');
  expect(eligibilityRoute).toContain('offerId !== null');
  expect(eligibilityRoute).toContain('resolveTrustedBuyerMarketCode');
});
