import { create } from 'zustand';
import * as SecureStore from 'expo-secure-store';
import { apiRequest } from '../api-client';
import { getDeviceLocale, normalizeLocale, type LocaleId } from './locale';

const LOCAL_LOCALE_KEY = 'luckread.ui-locale.v1';
type LocaleState = {
  locale: LocaleId; ready: boolean; saving: boolean; error: string | null;
  hydrate: (accountId: string | null) => Promise<void>;
  changeLocale: (locale: LocaleId, accountId: string | null) => Promise<boolean>;
};
let hydrationGeneration = 0;
const readProfileLocale = (value: unknown): string | null => {
  if (!value || typeof value !== 'object') return null;
  const outer = value as { data?: unknown };
  const profile = outer.data && typeof outer.data === 'object'
    ? outer.data as { locale?: unknown }
    : value as { locale?: unknown };
  return typeof profile.locale === 'string' ? profile.locale : null;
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
    try {
      const result = await apiRequest<{ data?: { locale?: string | null } }>(
        '/users/me', { method: 'GET', identityAuthority: true, expectedAccountId: accountId },
      );
      if (generation !== hydrationGeneration) return;
      if (!result.response.ok) throw new Error('Could not load account language preference.');
      const remoteLocale = readProfileLocale(result.data);
      set({ locale: remoteLocale ? normalizeLocale(remoteLocale) : deviceLocale, ready: true, saving: false, error: null });
    } catch {
      if (generation === hydrationGeneration) set({
        locale: deviceLocale, ready: true, saving: false,
        error: 'Could not sync account language. Using this device language.',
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
