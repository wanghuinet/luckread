import { create } from 'zustand';
import * as SecureStore from 'expo-secure-store';
import { apiRequest } from '../api-client';
import { getDeviceLocale, normalizeLocale, type LocaleId } from './locale';

const LOCAL_LOCALE_KEY = 'luckread.ui-locale.v1';
const PENDING_ACCOUNT_LOCALE_KEY = 'luckread.ui-locale.pending-account.v1:';
type LocaleState = {
  locale: LocaleId; ready: boolean; saving: boolean; error: string | null;
  hydrate: (accountId: string | null) => Promise<void>;
  changeLocale: (locale: LocaleId, accountId: string | null) => Promise<boolean>;
};
let hydrationGeneration = 0;

const pendingLocaleKey = (accountId: string): string =>
  `${PENDING_ACCOUNT_LOCALE_KEY}${encodeURIComponent(accountId)}`;

const readStoredLocale = async (key: string): Promise<string | null> => {
  try {
    return await SecureStore.getItemAsync(key);
  } catch {
    return null;
  }
};

const deleteStoredLocale = async (key: string): Promise<void> => {
  try {
    await SecureStore.deleteItemAsync(key);
  } catch {
    // Local cleanup is best-effort; it must never block authentication or rendering.
  }
};

const readProfileLocale = (value: unknown): string | null => {
  if (!value || typeof value !== 'object') return null;
  const outer = value as { data?: unknown };
  const profile = outer.data && typeof outer.data === 'object'
    ? outer.data as { locale?: unknown }
    : value as { locale?: unknown };
  return typeof profile.locale === 'string' && profile.locale.trim()
    ? profile.locale.trim()
    : null;
};

export const useLocaleStore = create<LocaleState>((set, get) => ({
  locale: 'en', ready: false, saving: false, error: null,
  hydrate: async (accountId) => {
    const generation = ++hydrationGeneration;
    const deviceLocale = getDeviceLocale();

    if (!accountId) {
      try {
        const saved = await SecureStore.getItemAsync(LOCAL_LOCALE_KEY);
        if (generation !== hydrationGeneration) return;
        set({ locale: saved ? normalizeLocale(saved) : deviceLocale, ready: true, saving: false, error: null });
      } catch {
        if (generation === hydrationGeneration) set({ locale: deviceLocale, ready: true, saving: false, error: null });
      }
      return;
    }

    const pendingKey = pendingLocaleKey(accountId);
    let pendingLocale = await readStoredLocale(pendingKey);
    const guestLocale = await readStoredLocale(LOCAL_LOCALE_KEY);

    // Move a guest choice into an account-scoped pending slot before attempting
    // network synchronization. This prevents one account's pending choice from
    // leaking into another account if the user switches accounts.
    if (!pendingLocale && guestLocale) {
      const normalizedGuestLocale = normalizeLocale(guestLocale);
      try {
        await SecureStore.setItemAsync(pendingKey, normalizedGuestLocale);
        pendingLocale = normalizedGuestLocale;
        await deleteStoredLocale(LOCAL_LOCALE_KEY);
      } catch {
        // Keep the original guest value and use it locally if the API is unavailable.
      }
    }

    try {
      const result = await apiRequest<{ data?: { locale?: string | null } }>(
        '/users/me', { method: 'GET', identityAuthority: true, expectedAccountId: accountId },
      );
      if (generation !== hydrationGeneration) return;
      if (!result.response.ok) throw new Error('Could not load account language preference.');

      const remoteLocale = readProfileLocale(result.data);
      if (remoteLocale) {
        // An explicit account preference always wins over a pending guest choice.
        await deleteStoredLocale(pendingKey);
        await deleteStoredLocale(LOCAL_LOCALE_KEY);
        if (generation !== hydrationGeneration) return;
        set({ locale: normalizeLocale(remoteLocale), ready: true, saving: false, error: null });
        return;
      }

      if (pendingLocale || guestLocale) {
        const migrationLocale = normalizeLocale(pendingLocale ?? guestLocale!);
        const etag = result.response.headers.get('ETag');
        if (!etag) throw new Error('Account language preference is missing its version tag.');

        const updated = await apiRequest<{ data?: { locale?: string | null } }>(
          '/users/me', {
            method: 'PATCH', identityAuthority: true, expectedAccountId: accountId,
            headers: { 'If-Match': etag }, body: JSON.stringify({ locale: migrationLocale }),
          },
        );
        if (generation !== hydrationGeneration) return;
        if (!updated.response.ok) throw new Error('Could not migrate the guest language preference.');

        await deleteStoredLocale(pendingKey);
        await deleteStoredLocale(LOCAL_LOCALE_KEY);
        if (generation !== hydrationGeneration) return;
        set({ locale: migrationLocale, ready: true, saving: false, error: null });
        return;
      }

      // Device language is only a first-visit fallback, not an explicit account preference.
      set({ locale: deviceLocale, ready: true, saving: false, error: null });
    } catch {
      if (generation !== hydrationGeneration) return;
      const fallbackLocale = pendingLocale ?? guestLocale;
      set({
        locale: fallbackLocale ? normalizeLocale(fallbackLocale) : deviceLocale,
        ready: true,
        saving: false,
        error: 'Could not sync account language. Using the saved device language.',
      });
    }
  },
  changeLocale: async (locale, accountId) => {
    if (get().saving) return false;
    const generation = hydrationGeneration;
    const previousLocale = get().locale;
    set({ locale, saving: true, error: null });
    try {
      if (!accountId) {
        await SecureStore.setItemAsync(LOCAL_LOCALE_KEY, locale);
        if (generation !== hydrationGeneration) return false;
        set({ saving: false, ready: true });
        return true;
      }
      const current = await apiRequest<{ data?: { locale?: string | null } }>(
        '/users/me', { method: 'GET', identityAuthority: true, expectedAccountId: accountId },
      );
      if (generation !== hydrationGeneration) return false;
      if (!current.response.ok) throw new Error('Could not load account language preference.');
      const etag = current.response.headers.get('ETag');
      if (!etag) throw new Error('Account language preference is missing its version tag.');
      const updated = await apiRequest<{ data?: { locale?: string | null } }>(
        '/users/me', {
          method: 'PATCH', identityAuthority: true, expectedAccountId: accountId,
          headers: { 'If-Match': etag }, body: JSON.stringify({ locale }),
        },
      );
      if (generation !== hydrationGeneration) return false;
      if (!updated.response.ok) throw new Error('Could not save account language preference.');
      await deleteStoredLocale(pendingLocaleKey(accountId));
      await deleteStoredLocale(LOCAL_LOCALE_KEY);
      set({ locale, saving: false, ready: true, error: null });
      return true;
    } catch {
      if (generation === hydrationGeneration) {
        set({ locale: previousLocale, saving: false, error: 'Language could not be saved. Please try again.' });
      }
      return false;
    }
  },
}));
