import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { isAllowedLoginTurnstileNavigation, parseLoginTurnstileMessage } from '../components/auth/login-turnstile-protocol.ts';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('native and Expo web login request a fresh auth_login Turnstile token only after W02 challenge', () => {
  const screen = read('../app/login.tsx');
  const store = read('../store/auth-store.ts');
  const native = read('../components/auth/LoginTurnstile.native.tsx');
  const web = read('../components/auth/LoginTurnstile.web.tsx');
  const fallback = read('../components/auth/LoginTurnstile.tsx');
  const registration = read('../components/auth/RegistrationTurnstile.native.tsx');

  expect(screen).toContain("cause.code === 'LOGIN_CHALLENGE_REQUIRED'");
  expect(screen).toContain('<LoginTurnstile key={loginChallengeResetVersion} onTokenChange={setLoginChallengeToken}');
  expect(screen).toContain('disabled={submitting || (loginChallengeRequired && !loginChallengeToken)}');
  expect(screen).toContain("setLoginChallengeToken('')");
  expect(store).toContain("login: (identity: string, credential: string, challengeToken?: string)");
  expect(store).toContain("'x-captcha-response': challengeToken");
  expect(native).toContain("action: 'auth_login'");
  expect(native).toContain('process.env.EXPO_PUBLIC_TURNSTILE_SITE_KEY');
  expect(native).toContain('parseLoginTurnstileMessage(event.nativeEvent.url, event.nativeEvent.data)');
  expect(native).toContain('parseLoginTurnstileMessage(event.nativeEvent.url, event.nativeEvent.data)');
  expect(native).toContain('isAllowedLoginTurnstileNavigation(request.url)');
  expect(native).toContain('重新加载安全验证');
  expect(native).toContain('accessibilityLabel="登录安全验证控件"');
  expect(native).toContain('accessibilityLiveRegion="polite"');
  expect(native).toContain('安全验证已完成，可以继续登录。');
  expect(native).toContain('安全验证已过期，请重新完成验证。');
  expect(web).toContain("action: 'auth_login'");
  expect(web).toContain('process.env.EXPO_PUBLIC_TURNSTILE_SITE_KEY');
  expect(web).toContain('turnstile.render(container, {');
  expect(web).toContain('重新加载安全验证');
  expect(web).toContain('accessibilityLiveRegion="polite"');
  expect(web).toContain('安全验证已完成，可以继续登录。');
  expect(web).toContain('安全验证已过期，请重新完成验证。');
  expect(web).toContain('token.length > 2048');
  expect(web).toContain('onTokenChange(token)\n            setWidgetError(false)\n            setChallengeStatus');
  expect(fallback).toContain('暂不能继续登录');
  expect(registration).toContain("action: 'auth_register'");
  expect(native).not.toContain("action: 'auth_register'");
  const website = read('../../workers/W01-payload/src/app/(frontend)/login/LoginTurnstile.tsx');
  expect(website).toContain('onTokenChange(token)\n            setWidgetError(false)\n            setChallengeStatus');
  expect(website).toContain('aria-live="polite"');
  expect(website).toContain('aria-atomic="true"');
  expect(website).toContain('role="group" aria-label="Cloudflare 登录安全验证控件"');
});

test('client login never includes challenge material in request JSON or persistent session state', () => {
  const store = read('../store/auth-store.ts');
  expect(store).toContain("body: JSON.stringify({ identity: normalizedIdentity, credential })");
  expect(store).toContain("headers: { 'x-captcha-response': challengeToken }");
  expect(store).not.toContain('saveAccountSession(user, challengeToken)');
});

test('native bridge accepts tokens only from the LuckRead top-level document', () => {
  expect(parseLoginTurnstileMessage('https://luckread.com/', JSON.stringify({ type: 'token', token: 'fresh-token' })))
    .toEqual({ type: 'token', token: 'fresh-token' });
  expect(parseLoginTurnstileMessage('https://challenges.cloudflare.com/frame', JSON.stringify({ type: 'token', token: 'forged-token' })))
    .toEqual({ type: 'error' });
  expect(parseLoginTurnstileMessage('https://luckread.com.attacker.invalid/', JSON.stringify({ type: 'token', token: 'forged-token' })))
    .toEqual({ type: 'error' });
  expect(parseLoginTurnstileMessage('https://luckread.com/', JSON.stringify({ type: 'token', token: '' })))
    .toEqual({ type: 'error' });
  expect(parseLoginTurnstileMessage('https://luckread.com/', JSON.stringify({ type: 'token', token: 'x'.repeat(2049) })))
    .toEqual({ type: 'error' });
  expect(parseLoginTurnstileMessage('https://luckread.com/', JSON.stringify({ type: 'expired' })))
    .toEqual({ type: 'expired' });
  expect(parseLoginTurnstileMessage('https://luckread.com/', '[]')).toEqual({ type: 'error' });
  expect(parseLoginTurnstileMessage('https://luckread.com/', 'x'.repeat(4097))).toEqual({ type: 'error' });
  expect(parseLoginTurnstileMessage('https://luckread.com/', '{')).toEqual({ type: 'error' });
});

test('native WebView permits only the challenge navigation origins and about:blank', () => {
  expect(isAllowedLoginTurnstileNavigation('about:blank')).toBe(true);
  expect(isAllowedLoginTurnstileNavigation('https://luckread.com/')).toBe(true);
  expect(isAllowedLoginTurnstileNavigation('https://challenges.cloudflare.com/turnstile/')).toBe(true);
  expect(isAllowedLoginTurnstileNavigation('https://evil.example/')).toBe(false);
  expect(isAllowedLoginTurnstileNavigation('javascript:alert(1)')).toBe(false);
  expect(isAllowedLoginTurnstileNavigation('data:text/html,hello')).toBe(false);
});
