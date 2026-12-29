import React, { useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { WebView, type WebViewMessageEvent, type WebViewNavigation } from 'react-native-webview';

import { AuthMessage, AUTH_COLORS } from './AuthScreen';
import { useTranslation } from '../../lib/i18n/use-translation';

type RegistrationTurnstileProps = {
  onTokenChange: (token: string) => void;
  resetVersion: number;
};

type ChallengeMessage =
  | { type: 'token'; token: string }
  | { type: 'expired' }
  | { type: 'error' };

const TRUSTED_ORIGINS = new Set([
  'https://luckread.com',
  'https://challenges.cloudflare.com',
]);

function isAllowedNavigation(request: WebViewNavigation): boolean {
  try {
    const url = new URL(request.url);
    return url.protocol === 'about:' && url.href === 'about:blank'
      ? true
      : TRUSTED_ORIGINS.has(url.origin);
  } catch {
    return false;
  }
}

export default function RegistrationTurnstile({
  onTokenChange,
  resetVersion,
}: RegistrationTurnstileProps) {
  const t = useTranslation();
  const [widgetError, setWidgetError] = useState(false);
  const siteKey = process.env.EXPO_PUBLIC_TURNSTILE_SITE_KEY?.trim() ?? '';

  const html = useMemo(() => {
    if (!siteKey) return '';
    const encodedSiteKey = JSON.stringify(siteKey);
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; connect-src https://challenges.cloudflare.com; style-src 'unsafe-inline'; img-src data: https://challenges.cloudflare.com; child-src https://challenges.cloudflare.com">
  <style>
    html, body { margin: 0; padding: 0; background: transparent; overflow: hidden; }
    #challenge { min-height: 68px; }
  </style>
  <script>
    window.onLuckReadTurnstileLoad = function () {
      if (!window.turnstile) {
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'error' }));
        return;
      }
      window.turnstile.render('#challenge', {
        sitekey: ${encodedSiteKey},
        action: 'auth_register',
        theme: 'auto',
        callback: function (token) {
          window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'token', token: token }));
        },
        'expired-callback': function () {
          window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'expired' }));
        },
        'error-callback': function () {
          window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'error' }));
        },
        'timeout-callback': function () {
          window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'expired' }));
        }
      });
    };
  </script>
  <script src="https://challenges.cloudflare.com/turnstile/v0/api.js?onload=onLuckReadTurnstileLoad&render=explicit" async defer></script>
</head>
<body><div id="challenge" aria-label="Registration security challenge"></div></body>
</html>`;
  }, [siteKey]);

  const handleMessage = (event: WebViewMessageEvent) => {
    let sourceOrigin = '';
    try {
      sourceOrigin = new URL(event.nativeEvent.url).origin;
    } catch {
      onTokenChange('');
      setWidgetError(true);
      return;
    }
    if (!TRUSTED_ORIGINS.has(sourceOrigin)) {
      onTokenChange('');
      setWidgetError(true);
      return;
    }

    let message: unknown;
    try {
      message = JSON.parse(event.nativeEvent.data);
    } catch {
      onTokenChange('');
      setWidgetError(true);
      return;
    }

    if (!message || typeof message !== 'object' || Array.isArray(message)) {
      onTokenChange('');
      setWidgetError(true);
      return;
    }

    const payload = message as Record<string, unknown>;
    if (payload.type === 'token' && typeof payload.token === 'string' && payload.token.length > 0 && payload.token.length <= 2048) {
      onTokenChange(payload.token);
      setWidgetError(false);
      return;
    }

    onTokenChange('');
    if (payload.type === 'error') {
      setWidgetError(true);
    } else if (payload.type !== 'expired') {
      setWidgetError(true);
    }
  };

  if (!siteKey) {
    return (
      <AuthMessage
        message={t('auth.turnstile.registerNotConfiguredNative')}
        variant="info"
      />
    );
  }

  return (
    <View style={{ marginBottom: 12 }}>
      <Text accessibilityRole="header" style={{ color: AUTH_COLORS.text, fontSize: 14, fontWeight: '700', marginBottom: 8 }}>
        {t('auth.turnstile.title')}
      </Text>
      <WebView
        key={resetVersion}
        source={{ html, baseUrl: 'https://luckread.com/' }}
        originWhitelist={['about:blank', 'https://luckread.com', 'https://challenges.cloudflare.com']}
        onShouldStartLoadWithRequest={isAllowedNavigation}
        onMessage={handleMessage}
        accessibilityLabel={t('auth.turnstile.registerWidgetLabel')}
        accessibilityHint={t('auth.turnstile.registerHint')}
        onError={() => {
          onTokenChange('');
          setWidgetError(true);
        }}
        onHttpError={() => {
          onTokenChange('');
          setWidgetError(true);
        }}
        javaScriptEnabled
        domStorageEnabled={false}
        cacheEnabled={false}
        incognito
        allowFileAccess={false}
        allowUniversalAccessFromFileURLs={false}
        javaScriptCanOpenWindowsAutomatically={false}
        setSupportMultipleWindows={false}
        mixedContentMode="never"
        scrollEnabled={false}
        bounces={false}
        style={{ height: 76, backgroundColor: 'transparent' }}
      />
      {widgetError ? (
        <AuthMessage message={t('auth.turnstile.registerLoadFailed')} variant="error" />
      ) : null}
      <Text style={{ color: AUTH_COLORS.secondary, fontSize: 12, lineHeight: 18 }}>
        {t('auth.turnstile.registerHint')}
      </Text>
    </View>
  );
}
