import { useCallback } from 'react';

import { getMessage, type MessageKey } from '../../../packages/i18n/src';
import { useLocaleStore } from './locale-store';

/** Shared native-client message lookup; missing locales intentionally fall back to English. */
export const useTranslation = () => {
  const locale = useLocaleStore((state) => state.locale);
  return useCallback((key: MessageKey) => getMessage(locale, key), [locale]);
};
