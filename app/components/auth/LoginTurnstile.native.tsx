import React, { useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';

import { AuthMessage, AuthSecondaryButton, AUTH_COLORS } from './AuthScreen';
import { isAllowedLoginTurnstileNavigation, parseLoginTurnstileMessage } from './login-turnstile-protocol';

type LoginTurnstileProps = {
  onTokenChange: (token: string) => void;
  resetVersion: number;
};

export default function LoginTurnstile({
  onTokenChange,
  resetVersion,
}: LoginTurnstileProps) {
  const [widgetError, setWidgetError] = useState(false);
  const [challengeStatus, setChallengeStatus] = useState('请完成安全验证。');
  const [reloadVersion, setReloadVersion] = useState(0);
  const siteKey = process.env.EXPO_PUBLIC_TURNSTILE_SITE_KEY?.trim() ?? '';

  useEffect(() => {
    onTokenChange('');
    setChallengeStatus('请完成安全验证。');
  }, [onTokenChange, reloadVersion, resetVersion]);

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
      setChallengeStatus('安全验证已完成，可以继续登录。');
      return;
    }
    onTokenChange('');
    if (message.type === 'expired') setChallengeStatus('安全验证已过期，请重新完成验证。');
    if (message.type === 'error') {
      setWidgetError(true);
      setChallengeStatus('安全验证暂时不可用，请重新加载后重试。');
    }
  };

  if (!siteKey) {
    return (
      <AuthMessage
        message="登录安全验证尚未配置。为保护账号安全，当前客户端暂不能提交登录。"
        variant="info"
      />
    );
  }

  return (
    <View style={{ marginBottom: 12 }}>
      <Text accessibilityRole="header" style={{ color: AUTH_COLORS.text, fontSize: 14, fontWeight: '700', marginBottom: 8 }}>
        安全验证
      </Text>
      <WebView
        key={`${resetVersion}:${reloadVersion}`}
        source={{ html, baseUrl: 'https://luckread.com/' }}
        originWhitelist={['about:blank', 'https://luckread.com', 'https://challenges.cloudflare.com']}
        onShouldStartLoadWithRequest={(request) => isAllowedLoginTurnstileNavigation(request.url)}
        onMessage={handleMessage}
        accessibilityLabel="登录安全验证控件"
        accessibilityHint="完成 Cloudflare 安全验证后返回登录页面继续。"
        onError={() => {
          onTokenChange('');
          setWidgetError(true);
          setChallengeStatus('安全验证加载失败，请检查网络后重新加载。');
        }}
        onHttpError={() => {
          onTokenChange('');
          setWidgetError(true);
          setChallengeStatus('安全验证加载失败，请检查网络后重新加载。');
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
          <AuthMessage message="安全验证加载失败。请检查网络后重试；验证失败时不会提交登录。" variant="error" />
          <AuthSecondaryButton label="重新加载安全验证" onPress={() => { setWidgetError(false); setReloadVersion((version) => version + 1); }} />
        </>
      ) : null}
      <Text accessibilityRole="text" accessibilityLiveRegion="polite" style={{ color: AUTH_COLORS.secondary, fontSize: 12, lineHeight: 18 }}>
        {challengeStatus}
      </Text>
    </View>
  );
}
