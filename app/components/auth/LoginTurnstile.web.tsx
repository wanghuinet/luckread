import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { AuthMessage, AuthSecondaryButton, AUTH_COLORS } from './AuthScreen';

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
  const containerRef = useRef<React.ElementRef<typeof View>>(null);
  const widgetIdRef = useRef<string | null>(null);
  const [widgetError, setWidgetError] = useState(false);
  const [reloadVersion, setReloadVersion] = useState(0);
  const siteKey = process.env.EXPO_PUBLIC_TURNSTILE_SITE_KEY?.trim() ?? '';

  useEffect(() => {
    onTokenChange('')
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
              return
            }
            onTokenChange(token)
            setWidgetError(false)
          },
          'expired-callback': () => onTokenChange(''),
          'error-callback': () => { onTokenChange(''); setWidgetError(true); },
          'timeout-callback': () => onTokenChange(''),
        });
      } catch {
        onTokenChange('');
        setWidgetError(true);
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
        if (!cancelled) { onTokenChange(''); setWidgetError(true); script?.remove(); }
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
  }, [onTokenChange, reloadVersion, resetVersion, siteKey]);

  if (!siteKey) {
    return <AuthMessage message="登录安全验证尚未配置。为保护账号安全，当前暂不能继续登录。" variant="info" />;
  }

  return (
    <View style={{ marginBottom: 12 }}>
      <Text accessibilityRole="header" style={{ color: AUTH_COLORS.text, fontSize: 14, fontWeight: '700', marginBottom: 8 }}>
        安全验证
      </Text>
      <View ref={containerRef} style={{ minHeight: 68 }} />
      {widgetError ? (
        <>
          <AuthMessage message="安全验证加载失败。请检查网络后重试；验证失败时不会提交登录。" variant="error" />
          <AuthSecondaryButton label="重新加载安全验证" onPress={() => { setWidgetError(false); setReloadVersion((version) => version + 1); }} />
        </>
      ) : null}
      <Text style={{ color: AUTH_COLORS.secondary, fontSize: 12, lineHeight: 18 }}>
        完成验证后继续登录。验证过期或失败时需要重新验证。
      </Text>
    </View>
  );
}
