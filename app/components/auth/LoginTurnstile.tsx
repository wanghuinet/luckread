import React from 'react';
import { AuthMessage } from './AuthScreen';
import { useTranslation } from '../../lib/i18n/use-translation';

type LoginTurnstileProps = {
  onTokenChange: (token: string) => void;
  resetVersion: number;
};

export default function LoginTurnstile(_props: LoginTurnstileProps) {
  const t = useTranslation();
  return <AuthMessage message={t('auth.turnstile.loginNotConfigured')} variant="info" />;
}
