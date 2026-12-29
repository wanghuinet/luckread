import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const drawer = readFileSync(new URL('../app/(drawer)/_layout.tsx', import.meta.url), 'utf8');
const settings = readFileSync(new URL('../app/(drawer)/settings.tsx', import.meta.url), 'utf8');
const about = readFileSync(new URL('../app/(drawer)/about.tsx', import.meta.url), 'utf8');
const registration = readFileSync(new URL('../app/register.tsx', import.meta.url), 'utf8');
const login = readFileSync(new URL('../app/login.tsx', import.meta.url), 'utf8');
const appConfig = JSON.parse(readFileSync(new URL('../app.json', import.meta.url), 'utf8'));
const appPackage = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

test('About LuckRead is reachable from Settings and remains hidden from the drawer item list', () => {
  expect(settings).toContain("title={t('settings.aboutLuckRead')}");
  expect(settings).toContain("router.push('/about' as never)");
  expect(drawer).toContain('<Drawer.Screen name="about"');
  expect(drawer).toContain('name="about" options={{ headerShown: false, drawerItemStyle: { display: \'none\' } }}');
});

test('About page reuses the exact Terms and Privacy URLs already used at registration', () => {
  expect(about).toContain("const TERMS_URL = 'https://luckread.com/terms'");
  expect(about).toContain("const PRIVACY_URL = 'https://luckread.com/privacy'");
  expect(registration).toContain("openPolicy('https://luckread.com/terms')");
  expect(registration).toContain("openPolicy('https://luckread.com/privacy')");
  expect(about).toContain('Linking.openURL(url)');
  expect(about).toContain("t('about.termsOpenError')");
  expect(about).toContain("t('about.privacyOpenError')");
});

test('About page exposes only working legal information and native app metadata, not deferred help services', () => {
  expect(about).toContain("t('about.title')");
  expect(about).not.toContain('帮助中心');
  expect(about).not.toContain('在线客服');
  expect(about).not.toContain('工单系统');
  expect(about).not.toContain('mailto:');
  expect(about).not.toContain('support@luckread.com');
  expect(about).not.toContain('router.push(\'/help');
});

test('About page reads app version and platform build information from native configuration', () => {
  expect(about).toContain('Application.nativeApplicationVersion?.trim()');
  expect(about).toContain('Application.nativeBuildVersion');
  expect(about).toContain("t('about.unavailableInRuntime')");
  expect(appPackage.dependencies['expo-application']).toBe('~58.1.2');
  expect(appConfig.expo.version).toBeTruthy();
});

test('About page preserves accessibility and app theme support', () => {
  expect(about).toContain('accessibilityRole="button"');
  expect(about).toContain('accessibilityHint={description +');
  expect(about).toContain('dark:bg-black');
  expect(about).toContain('accessibilityLiveRegion="assertive"');
});

test('About page never substitutes OTA metadata for the installed native binary version or build', () => {
  expect(about).toContain('Application.nativeApplicationVersion');
  expect(about).toContain('Application.nativeBuildVersion');
  expect(about).not.toContain('Updates.manifest');
  expect(about).not.toContain('Updates.runtimeVersion');
});

test('Login legal links report failures instead of silently swallowing them', () => {
  expect(login).toContain("openPolicy('https://luckread.com/terms')");
  expect(login).toContain("openPolicy('https://luckread.com/privacy')");
  expect(login).toContain("setErrorMessage(t('auth.register.openPolicyFailed'))");
  expect(login).not.toContain("catch(() => undefined)");
});
