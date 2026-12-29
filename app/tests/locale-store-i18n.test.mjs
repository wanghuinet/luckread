import { beforeEach, expect, mock, test } from 'bun:test';

const storage = new Map();
const calls = [];
let requestHandler;

mock.module('expo-secure-store', () => ({
  getItemAsync: async (key) => storage.get(key) ?? null,
  setItemAsync: async (key, value) => { storage.set(key, value); },
  deleteItemAsync: async (key) => { storage.delete(key); },
}));

mock.module('expo-localization', () => ({
  getLocales: () => [{ languageTag: 'en-US' }],
}));

mock.module('../lib/api-client.ts', () => ({
  apiRequest: async (path, options) => {
    calls.push({ path, options });
    return requestHandler(path, options);
  },
}));

const { useLocaleStore } = await import('../lib/i18n/locale-store.ts');

const response = (locale, etag = '"locale-v1"') => ({
  response: new Response(JSON.stringify({ data: { locale } }), {
    status: 200,
    headers: { ETag: etag, 'Content-Type': 'application/json' },
  }),
  data: { data: { locale } },
});

beforeEach(() => {
  storage.clear();
  calls.length = 0;
  requestHandler = async () => response(null);
  useLocaleStore.setState({ locale: 'en', ready: false, saving: false, error: null });
});

test('migrates a guest-selected locale to an account with no explicit preference', async () => {
  await useLocaleStore.getState().changeLocale('ja', null);
  expect(storage.get('luckread.ui-locale.v1')).toBe('ja');

  requestHandler = async (_path, options) => {
    if (options?.method === 'PATCH') return response('ja');
    return response(null);
  };

  await useLocaleStore.getState().hydrate('account-1');

  expect(useLocaleStore.getState()).toMatchObject({ locale: 'ja', ready: true, error: null });
  expect(calls.map((call) => call.options?.method ?? 'GET')).toEqual(['GET', 'PATCH']);
  expect(JSON.parse(String(calls[1]?.options?.body))).toEqual({ locale: 'ja' });
  expect((calls[1]?.options?.headers)['If-Match']).toBe('"locale-v1"');
  expect(storage.has('luckread.ui-locale.v1')).toBe(false);
  expect([...storage.keys()].some((key) => key.startsWith('luckread.ui-locale.pending-account.v1:'))).toBe(false);
});

test('an explicit account preference, including English, wins over a guest choice', async () => {
  await useLocaleStore.getState().changeLocale('ja', null);
  requestHandler = async () => response('en');

  await useLocaleStore.getState().hydrate('account-2');

  expect(useLocaleStore.getState()).toMatchObject({ locale: 'en', ready: true, error: null });
  expect(calls).toHaveLength(1);
  expect(storage.size).toBe(0);
});

test('keeps the account-scoped pending guest locale available when synchronization fails', async () => {
  await useLocaleStore.getState().changeLocale('fr', null);
  requestHandler = async () => { throw new Error('network unavailable'); };

  await useLocaleStore.getState().hydrate('account-3');

  expect(useLocaleStore.getState()).toMatchObject({
    locale: 'fr',
    ready: true,
    error: 'Could not sync account language. Using the saved device language.',
  });
  expect(storage.get('luckread.ui-locale.pending-account.v1:account-3')).toBe('fr');
  expect(storage.has('luckread.ui-locale.v1')).toBe(false);
});

test('does not turn an implicit device-language fallback into an account preference', async () => {
  requestHandler = async () => response(null);

  await useLocaleStore.getState().hydrate('account-4');

  expect(useLocaleStore.getState()).toMatchObject({ locale: 'en', ready: true, error: null });
  expect(calls).toHaveLength(1);
  expect(storage.size).toBe(0);
});

test('does not migrate one account pending locale into a different account', async () => {
  await useLocaleStore.getState().changeLocale('it', null);
  requestHandler = async () => { throw new Error('network unavailable'); };
  await useLocaleStore.getState().hydrate('account-a');

  calls.length = 0;
  requestHandler = async () => response(null);
  await useLocaleStore.getState().hydrate('account-b');

  expect(useLocaleStore.getState()).toMatchObject({ locale: 'en', ready: true });
  expect(calls).toHaveLength(1);
  expect(calls[0]?.options?.method ?? 'GET').toBe('GET');
  expect(storage.get('luckread.ui-locale.pending-account.v1:account-a')).toBe('it');
});
