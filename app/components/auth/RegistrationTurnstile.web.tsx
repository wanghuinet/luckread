import React from 'react';

import { AuthMessage } from './AuthScreen';
import { useTranslation } from '../../lib/i18n/use-translation';

type RegistrationTurnstileProps = {
  onTokenChange: (token: string) => void;
  resetVersion: number;
};

/** The native WebView challenge is not available on web; fail closed instead of bypassing W02. */
export default function RegistrationTurnstile(_props: RegistrationTurnstileProps) {
  const t = useTranslation();
  return (
    <AuthMessage
      message={t('auth.turnstile.registerNotConfiguredWeb')}
      variant="info"
    />
  );
}
