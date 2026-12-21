import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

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
  expect(native).toContain('new URL(event.nativeEvent.url).origin');
  expect(native).toContain('TRUSTED_ORIGINS.has(sourceOrigin)');
  expect(native).toContain('重新加载安全验证');
  expect(web).toContain("action: 'auth_login'");
  expect(web).toContain('process.env.EXPO_PUBLIC_TURNSTILE_SITE_KEY');
  expect(web).toContain('turnstile.render(container, {');
  expect(web).toContain('重新加载安全验证');
  expect(web).toContain('token.length > 2048');
  expect(fallback).toContain('暂不能继续登录');
  expect(registration).toContain("action: 'auth_register'");
  expect(native).not.toContain("action: 'auth_register'");
});

test('client login never includes challenge material in request JSON or persistent session state', () => {
  const store = read('../store/auth-store.ts');
  expect(store).toContain("body: JSON.stringify({ identity: normalizedIdentity, credential })");
  expect(store).toContain("headers: { 'x-captcha-response': challengeToken }");
  expect(store).not.toContain('saveAccountSession(user, challengeToken)');
});
