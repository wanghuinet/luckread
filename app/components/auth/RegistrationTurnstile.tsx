import React from 'react';

import { AuthMessage } from './AuthScreen';
import { useTranslation } from '../../lib/i18n/use-translation';

type RegistrationTurnstileProps = {
  onTokenChange: (token: string) => void;
  resetVersion: number;
};

/** Safe generic fallback; native/web bundlers resolve their platform-specific implementation first. */
export default function RegistrationTurnstile(_props: RegistrationTurnstileProps) {
  const t = useTranslation();
  return (
    <AuthMessage
      message={t('auth.turnstile.registerNotConfigured')}
      variant="info"
    />
  );
}
