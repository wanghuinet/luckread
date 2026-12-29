import { beforeEach, expect, mock, test } from 'bun:test';

const calls = [];
mock.module('../lib/api-client.ts', () => ({
  apiRequest: async (path, options) => {
    calls.push({ path, options });
    return { response: { ok: true, status: 200 }, data: { data: {} }, error: null };
  },
}));
const api = await import('../lib/creator-studio-api.ts');
beforeEach(() => { calls.length = 0; });

test('reads own creator application and own membership plans through W01', async () => {
  await api.fetchMyCreatorApplication({ expectedAccountId: 'viewer_a' });
  await api.fetchMyCreatorPlans({ limit: 25, cursor: 'opaque/cursor', expectedAccountId: 'viewer_a' });
  expect(calls[0].path).toBe('/creator-applications');
  expect(calls[0].options.method).toBe('GET');
  expect(calls[0].options.expectedAccountId).toBe('viewer_a');
  expect(calls[1].path).toBe('/membership/plans?limit=25&cursor=opaque%2Fcursor');
  expect(calls[1].options.method).toBe('GET');
  expect(calls[1].options.expectedAccountId).toBe('viewer_a');
});

test('submits an idempotent creator application without caller-supplied identity', async () => {
  await api.submitCreatorApplication('WRITER', 'I write essays.', 'creator_apply_001', 'viewer_a');
  expect(calls[0].path).toBe('/creator-applications');
  expect(calls[0].options.idempotencyKey).toBe('creator_apply_001');
  expect(calls[0].options.expectedAccountId).toBe('viewer_a');
  expect(JSON.parse(calls[0].options.body)).toEqual({ creatorType: 'WRITER', statement: 'I write essays.' });
});

test('creates, updates, publishes, pauses and resumes plans using server versions', async () => {
  const id = 'plan_' + 'a'.repeat(64);
  const terms = { name: 'Supporter', tier: 'supporter', billingInterval: 'MONTHLY', priceMinor: 900, currency: 'USD', benefits: ['Member posts'] };
  await api.createMyCreatorPlan(terms, 'create_001', 'viewer_a');
  await api.updateMyCreatorPlan(id, '"lr-plan-v1"', terms, 'update_001', 'viewer_a');
  await api.publishMyCreatorPlan(id, '"lr-plan-v1"', 'viewer_a');
  await api.changeMyCreatorPlanLifecycle(id, '"lr-plan-v2"', 'pause', 'viewer_a');
  await api.changeMyCreatorPlanLifecycle(id, '"lr-plan-v3"', 'resume', 'viewer_a');
  expect(calls.map(x => x.path)).toEqual([
    '/membership/plans',
    '/membership/plans/' + id,
    '/membership/plans/' + id + '/publish',
    '/membership/plans/' + id + '/lifecycle',
    '/membership/plans/' + id + '/lifecycle',
  ]);
  expect(JSON.parse(calls[0].options.body)).toMatchObject({
    ...terms, priceMode: 'FIXED', minimumPriceMinor: null, suggestedPriceMinor: null,
    maximumPriceMinor: null, offerKind: 'STANDARD', foundingCapacity: null, trialPeriodDays: 0,
  });
  expect(calls.every(call => call.options.expectedAccountId === 'viewer_a')).toBe(true);
  expect(calls[1].options.headers).toEqual({ 'If-Match': '"lr-plan-v1"' });
  expect(calls[2].options.headers).toEqual({ 'If-Match': '"lr-plan-v1"' });
  expect(JSON.parse(calls[3].options.body)).toEqual({ action: 'pause' });
  expect(JSON.parse(calls[4].options.body)).toEqual({ action: 'resume' });
});

test('sends flexible founding offer terms through W01 without client-derived authority', async () => {
  const flexibleFounding = {
    name: 'Founding Supporter', tier: 'founding', billingInterval: 'YEARLY',
    priceMode: 'FLEXIBLE', priceMinor: null,
    minimumPriceMinor: 500, suggestedPriceMinor: 900, maximumPriceMinor: 2000,
    offerKind: 'FOUNDING', foundingCapacity: 100,
    currency: 'USD', benefits: ['Founding posts'],
  };
  await api.createMyCreatorPlan(flexibleFounding, 'founding_create_001', 'viewer_a');
  const body = JSON.parse(calls[0].options.body);
  expect(body).toMatchObject({
    ...flexibleFounding,
    trialPeriodDays: 0,
  });
  expect(body).not.toHaveProperty('selectedAmountMinor');
  expect(body).not.toHaveProperty('reservationId');
});

test('rejects invalid flexible ranges and founding capacities before transport', () => {
  const base = {
    name: 'Founding', tier: 'founding', billingInterval: 'YEARLY',
    priceMode: 'FLEXIBLE', priceMinor: null,
    minimumPriceMinor: 500, suggestedPriceMinor: 900, maximumPriceMinor: 2000,
    offerKind: 'FOUNDING', foundingCapacity: 100, currency: 'USD', benefits: [],
  };
  expect(() => api.createMyCreatorPlan({ ...base, suggestedPriceMinor: 400 }, 'key_1')).toThrow('terms are invalid');
  expect(() => api.createMyCreatorPlan({ ...base, maximumPriceMinor: 2147483648 }, 'key_1')).toThrow('terms are invalid');
  expect(() => api.createMyCreatorPlan({ ...base, foundingCapacity: 0 }, 'key_1')).toThrow('terms are invalid');
  expect(() => api.createMyCreatorPlan({ ...base, priceMinor: 500 }, 'key_1')).toThrow('terms are invalid');
  expect(calls).toHaveLength(0);
});

test('rejects malformed terms, ids, ETags and idempotency keys before transport', () => {
  const id = 'plan_' + 'a'.repeat(64);
  expect(() => api.submitCreatorApplication('UNKNOWN', '', 'key_1')).toThrow('Creator type is invalid');
  expect(() => api.submitCreatorApplication('WRITER', ' padded ', 'key_1')).toThrow('statement is invalid');
  expect(() => api.createMyCreatorPlan({ name: '', tier: 'Bad Tier', billingInterval: 'MONTHLY', priceMinor: -1, currency: 'USD', benefits: [] }, 'key_1')).toThrow('terms are invalid');
  expect(() => api.publishMyCreatorPlan(id, 'bad-etag')).toThrow('ETag is required');
  expect(() => api.updateMyCreatorPlan('bad-id', '"lr-plan-v1"', { name: 'X', tier: 'x', billingInterval: 'MONTHLY', priceMinor: 0, currency: 'USD', benefits: [] }, 'key_1')).toThrow('ID is invalid');
  expect(calls).toHaveLength(0);
});

test('drawer opens the native creator studio instead of showing an unavailable placeholder', async () => {
  const { readFileSync } = await import('node:fs');
  const drawer = readFileSync(new URL('../app/(drawer)/_layout.tsx', import.meta.url), 'utf8');
  const screen = readFileSync(new URL('../app/(drawer)/creator-studio.tsx', import.meta.url), 'utf8');
  const catalog = JSON.parse(readFileSync(new URL('../../packages/i18n/catalogs/zh.json', import.meta.url), 'utf8'));
  expect(drawer).toContain("router.push('/creator-studio' as never)");
  expect(drawer).not.toContain("showUnavailable('创作者工作室')");
  expect(screen).toContain('fetchMyCreatorApplication');
  expect(screen).toContain('createMyCreatorPlan');
  expect(screen).toContain('publishMyCreatorPlan');
  expect(screen).toContain('changeMyCreatorPlanLifecycle');
  expect(screen).toContain("t('creator.flexiblePrice')");
  expect(screen).toContain("t('creator.foundingCapacity')");
  expect(catalog['creator.flexiblePrice']).toBe('灵活支持价');
  expect(catalog['creator.foundingCapacity']).toContain('创始会员总名额');
  expect(screen).toContain('disabled={editing?.offerKind === \'FOUNDING\'}');
});


test('creates a pending merchant shell through W01 with an opaque external identity reference', async () => {
  await api.createMyMerchantProfile({
    merchantType: 'INDIVIDUAL', displayName: 'Creator Studio', identityRef: 'kyb-case:opaque-123',
  }, 'merchant_create_001', 'viewer_a');
  expect(calls[0].path).toBe('/merchant/onboarding');
  expect(calls[0].options.method).toBe('POST');
  expect(calls[0].options.idempotencyKey).toBe('merchant_create_001');
  expect(JSON.parse(calls[0].options.body)).toEqual({
    merchantType: 'INDIVIDUAL', displayName: 'Creator Studio', identityRef: 'kyb-case:opaque-123',
  });
  expect(calls[0].options.expectedAccountId).toBe('viewer_a');
});

test('submits a multi-market declaration with seller establishment and tax residence through W01', async () => {
  const merchantId = 'mrc_' + 'a'.repeat(26);
  await api.declareMyCreatorMarkets(merchantId, {
    sellerEstablishmentCountry: 'SG', sellerLegalForm: 'INDIVIDUAL',
    sellerTaxResidenceCountry: 'SG', markets: ['SG', 'US', 'US-CA', 'GB'],
  }, 'market_declare_001', 'viewer_a');
  expect(calls[0].path).toBe('/merchants/' + merchantId + '/markets');
  expect(calls[0].options.method).toBe('PUT');
  expect(calls[0].options.idempotencyKey).toBe('market_declare_001');
  expect(JSON.parse(calls[0].options.body)).toEqual({
    sellerEstablishmentCountry: 'SG', sellerLegalForm: 'INDIVIDUAL',
    sellerTaxResidenceCountry: 'SG', markets: ['SG', 'US', 'US-CA', 'GB'],
  });
  expect(calls[0].options.expectedAccountId).toBe('viewer_a');
});

test('rejects malformed merchant and market declaration inputs before transport', () => {
  expect(() => api.createMyMerchantProfile({
    merchantType: 'INDIVIDUAL', displayName: '  ', identityRef: 'opaque',
  }, 'key_1')).toThrow('Merchant onboarding terms are invalid');
  expect(() => api.declareMyCreatorMarkets('bad-id', {
    sellerEstablishmentCountry: 'SG', sellerLegalForm: 'INDIVIDUAL',
    sellerTaxResidenceCountry: 'SG', markets: ['SG'],
  }, 'key_1')).toThrow('Merchant ID is invalid');
  const merchantId = 'mrc_' + 'b'.repeat(26);
  expect(() => api.declareMyCreatorMarkets(merchantId, {
    sellerEstablishmentCountry: 'SG', sellerLegalForm: 'INDIVIDUAL',
    sellerTaxResidenceCountry: 'SG', markets: ['SG', 'SG'],
  }, 'key_1')).toThrow('declaration terms are invalid');
  expect(calls).toHaveLength(0);
});


test('creator studio exposes market onboarding and clears market draft state on account changes', async () => {
  const { readFileSync } = await import('node:fs');
  const screen = readFileSync(new URL('../app/(drawer)/creator-studio.tsx', import.meta.url), 'utf8');
  const catalog = JSON.parse(readFileSync(new URL('../../packages/i18n/catalogs/zh.json', import.meta.url), 'utf8'));
  expect(screen).toContain("t('creator.marketOnboarding')");
  expect(catalog['creator.marketOnboarding']).toBe('创作者市场入驻');
  expect(screen).toContain('createMyMerchantProfile');
  expect(screen).toContain('declareMyCreatorMarkets');
  expect(screen).toContain('setMarketMerchantId(\'\')');
  expect(screen).toContain('setIdentityRef(\'\')');
  expect(screen).toContain('setMarketCodes(\'\')');
  expect(screen).toContain("t('creator.declarationSaved')");
  expect(catalog['creator.declarationSaved']).toContain('不会立即开放销售或收款');
});


test('reads declared creator markets and submits per-market qualification through W01', async () => {
  const merchantId = 'mrc_' + 'c'.repeat(26);
  await api.fetchMyCreatorMarkets(merchantId, 'viewer_a');
  await api.submitMyCreatorMarketQualification(merchantId, 'US-CA', {
    declarationVersion: 3, evidenceRefs: ['evidence:business:01', 'evidence:tax:02'],
  }, 'market_qualification_001', 'viewer_a');
  expect(calls[0].path).toBe('/merchants/' + merchantId + '/markets');
  expect(calls[0].options.method).toBe('GET');
  expect(calls[0].options.expectedAccountId).toBe('viewer_a');
  expect(calls[1].path).toBe('/merchants/' + merchantId + '/markets/US-CA/qualification');
  expect(calls[1].options.method).toBe('POST');
  expect(calls[1].options.idempotencyKey).toBe('market_qualification_001');
  expect(JSON.parse(calls[1].options.body)).toEqual({
    declarationVersion: 3, evidenceRefs: ['evidence:business:01', 'evidence:tax:02'],
  });
  expect(calls[1].options.expectedAccountId).toBe('viewer_a');
});

test('rejects qualification without current declaration version or opaque evidence references', () => {
  const merchantId = 'mrc_' + 'd'.repeat(26);
  expect(() => api.submitMyCreatorMarketQualification(merchantId, 'US-CA', {
    declarationVersion: 0, evidenceRefs: ['evidence:business:01'],
  }, 'key_1')).toThrow('qualification terms are invalid');
  expect(() => api.submitMyCreatorMarketQualification(merchantId, 'US-CA', {
    declarationVersion: 3, evidenceRefs: ['https://private.example/document'],
  }, 'key_1')).toThrow('qualification terms are invalid');
  expect(() => api.submitMyCreatorMarketQualification(merchantId, 'us-ca', {
    declarationVersion: 3, evidenceRefs: ['evidence:business:01'],
  }, 'key_1')).toThrow('qualification terms are invalid');
  expect(calls).toHaveLength(0);
});

test('creator studio exposes qualification review state and clears it on account changes', async () => {
  const { readFileSync } = await import('node:fs');
  const screen = readFileSync(new URL('../app/(drawer)/creator-studio.tsx', import.meta.url), 'utf8');
  const catalog = JSON.parse(readFileSync(new URL('../../packages/i18n/catalogs/zh.json', import.meta.url), 'utf8'));
  expect(screen).toContain('fetchMyCreatorMarkets');
  expect(screen).toContain('submitMyCreatorMarketQualification');
  expect(screen).toContain("t('creator.readMarkets')");
  expect(screen).toContain("t('creator.qualificationSubmitted')");
  expect(catalog['creator.readMarkets']).toBe('读取已声明市场状态');
  expect(catalog['creator.qualificationSubmitted']).toContain('资格申请已提交审核');
  expect(screen).toContain("setMarketDeclarations([])");
  expect(screen).toContain("t('creator.invalidEvidence')");
  expect(catalog['creator.invalidEvidence']).toContain('不要填写网址、证件号码或银行卡资料');
});
