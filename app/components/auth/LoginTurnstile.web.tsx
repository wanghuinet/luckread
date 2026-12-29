import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { AuthMessage, AuthSecondaryButton, AUTH_COLORS } from './AuthScreen';
import { useTranslation } from '../../lib/i18n/use-translation';

type LoginTurnstileProps = {
  onTokenChange: (token: string) => void;
  resetVersion: number;
};

type TurnstileWidget = {
  render: (container: HTMLElement, options: {
    sitekey: string;
    action: 'auth_login';
    theme: 'auto';
    callback: (token: string) => void;
    'expired-callback': () => void;
    'error-callback': () => void;
    'timeout-callback': () => void;
  }) => string;
  remove: (widgetId: string) => void;
};

const getTurnstile = () => (window as unknown as { turnstile?: TurnstileWidget }).turnstile

const SCRIPT_ID = 'luckread-login-turnstile';
const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

export default function LoginTurnstile({ onTokenChange, resetVersion }: LoginTurnstileProps) {
  const t = useTranslation();
  const containerRef = useRef<React.ElementRef<typeof View>>(null);
  const widgetIdRef = useRef<string | null>(null);
  const [widgetError, setWidgetError] = useState(false);
  const [challengeStatus, setChallengeStatus] = useState(t('auth.turnstile.ready'));
  const [reloadVersion, setReloadVersion] = useState(0);
  const siteKey = process.env.EXPO_PUBLIC_TURNSTILE_SITE_KEY?.trim() ?? '';

  useEffect(() => {
    onTokenChange('')
    setChallengeStatus(t('auth.turnstile.ready'))
    const container = containerRef.current as unknown as HTMLElement | null;
    if (!siteKey || !container) return;
    let cancelled = false;
    let script = document.getElementById(SCRIPT_ID) as HTMLScriptElement | null;

    const renderWidget = () => {
      if (cancelled || !containerRef.current || !getTurnstile()) return;
      try {
        const turnstile = getTurnstile()
        if (!turnstile) return
        if (widgetIdRef.current) turnstile.remove(widgetIdRef.current);
        widgetIdRef.current = turnstile.render(container, {
          sitekey: siteKey,
          action: 'auth_login',
          theme: 'auto',
          callback: (token) => {
            if (!token || token.length > 2048) {
              onTokenChange('')
              setWidgetError(true)
              setChallengeStatus(t('auth.turnstile.tokenInvalid'))
              return
            }
            onTokenChange(token)
            setWidgetError(false)
            setChallengeStatus(t('auth.turnstile.completed'))
          },
          'expired-callback': () => { onTokenChange(''); setChallengeStatus(t('auth.turnstile.expired')); },
          'error-callback': () => { onTokenChange(''); setWidgetError(true); setChallengeStatus(t('auth.turnstile.unavailable')); },
          'timeout-callback': () => { onTokenChange(''); setChallengeStatus(t('auth.turnstile.timeout')); },
        });
      } catch {
        onTokenChange('');
        setWidgetError(true);
        setChallengeStatus(t('auth.turnstile.initializationFailed'));
      }
    };

    if (getTurnstile()) renderWidget();
    else {
      if (!script) {
        script = document.createElement('script');
        script.id = SCRIPT_ID;
        script.src = SCRIPT_URL;
        script.async = true;
        script.defer = true;
        document.head.appendChild(script);
      }
      script.addEventListener('load', renderWidget, { once: true });
      script.addEventListener('error', () => {
        if (!cancelled) { onTokenChange(''); setWidgetError(true); setChallengeStatus(t('auth.turnstile.loadFailed')); script?.remove(); }
      }, { once: true });
    }

    return () => {
      cancelled = true;
      const turnstile = getTurnstile()
      if (widgetIdRef.current && turnstile) {
        turnstile.remove(widgetIdRef.current);
        widgetIdRef.current = null;
      }
    };
  }, [onTokenChange, reloadVersion, resetVersion, siteKey, t]);

  if (!siteKey) {
    return <AuthMessage message={t('auth.turnstile.loginNotConfiguredWeb')} variant="info" />;
  }

  return (
    <View style={{ marginBottom: 12 }}>
      <Text accessibilityRole="header" style={{ color: AUTH_COLORS.text, fontSize: 14, fontWeight: '700', marginBottom: 8 }}>
        {t('auth.turnstile.title')}
      </Text>
      <View ref={containerRef} style={{ minHeight: 68 }} accessibilityLabel={t('auth.turnstile.loginWidgetLabel')} />
      {widgetError ? (
        <>
          <AuthMessage message={t('auth.turnstile.loginLoadFailed')} variant="error" />
          <AuthSecondaryButton label={t('auth.turnstile.reload')} onPress={() => { setWidgetError(false); setReloadVersion((version) => version + 1); }} />
        </>
      ) : null}
      <Text accessibilityRole="text" accessibilityLiveRegion="polite" style={{ color: AUTH_COLORS.secondary, fontSize: 12, lineHeight: 18 }}>
        {challengeStatus}
      </Text>
    </View>
  );
}
