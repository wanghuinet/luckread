import React, { useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';

import { AuthMessage, AuthSecondaryButton, AUTH_COLORS } from './AuthScreen';
import { useTranslation } from '../../lib/i18n/use-translation';
import { isAllowedLoginTurnstileNavigation, parseLoginTurnstileMessage } from './login-turnstile-protocol';

type LoginTurnstileProps = {
  onTokenChange: (token: string) => void;
  resetVersion: number;
};

export default function LoginTurnstile({
  onTokenChange,
  resetVersion,
}: LoginTurnstileProps) {
  const t = useTranslation();
  const [widgetError, setWidgetError] = useState(false);
  const [challengeStatus, setChallengeStatus] = useState(t('auth.turnstile.ready'));
  const [reloadVersion, setReloadVersion] = useState(0);
  const siteKey = process.env.EXPO_PUBLIC_TURNSTILE_SITE_KEY?.trim() ?? '';

  useEffect(() => {
    onTokenChange('');
    setChallengeStatus(t('auth.turnstile.ready'));
  }, [onTokenChange, reloadVersion, resetVersion, t]);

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
        action: 'auth_login',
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
<body><div id="challenge" aria-label="Login security challenge"></div></body>
</html>`;
  }, [siteKey]);

  const handleMessage = (event: WebViewMessageEvent) => {
    const message = parseLoginTurnstileMessage(event.nativeEvent.url, event.nativeEvent.data);
    if (message.type === 'token') {
      onTokenChange(message.token);
      setWidgetError(false);
      setChallengeStatus(t('auth.turnstile.completed'));
      return;
    }
    onTokenChange('');
    if (message.type === 'expired') setChallengeStatus(t('auth.turnstile.expired'));
    if (message.type === 'error') {
      setWidgetError(true);
      setChallengeStatus(t('auth.turnstile.unavailable'));
    }
  };

  if (!siteKey) {
    return (
      <AuthMessage
        message={t('auth.turnstile.loginNotConfiguredNative')}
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
        key={`${resetVersion}:${reloadVersion}`}
        source={{ html, baseUrl: 'https://luckread.com/' }}
        originWhitelist={['about:blank', 'https://luckread.com', 'https://challenges.cloudflare.com']}
        onShouldStartLoadWithRequest={(request) => isAllowedLoginTurnstileNavigation(request.url)}
        onMessage={handleMessage}
        accessibilityLabel={t('auth.turnstile.loginWidgetLabel')}
        accessibilityHint={t('auth.turnstile.loginHint')}
        onError={() => {
          onTokenChange('');
          setWidgetError(true);
          setChallengeStatus(t('auth.turnstile.loadFailed'));
        }}
        onHttpError={() => {
          onTokenChange('');
          setWidgetError(true);
          setChallengeStatus(t('auth.turnstile.loadFailed'));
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
