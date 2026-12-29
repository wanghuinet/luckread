import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const drawer = readFileSync(new URL('../app/(drawer)/_layout.tsx', import.meta.url), 'utf8');
const rootLayout = readFileSync(new URL('../app/_layout.tsx', import.meta.url), 'utf8');
const login = readFileSync(new URL('../app/login.tsx', import.meta.url), 'utf8');

test('drawer lists saved accounts and exposes separate switch and remove actions', () => {
  expect(drawer).toContain("state) => state.accounts");
  expect(drawer).toContain("state) => state.switchAccount");
  expect(drawer).toContain("state) => state.removeAccount");
  expect(drawer).toContain('accounts.map((account, index) =>');
  expect(drawer).toContain('handleSwitchAccount(account.id)');
  expect(drawer).toContain('handleRemoveAccount(account.id)');
  expect(drawer).toContain("accessibilityLabel={isActiveAccount ? t('drawer.currentAccountA11y') + ' ' + account.email : t('drawer.switchToAccountA11y') + ' ' + account.email}");
  expect(drawer).toContain("accessibilityLabel={t('drawer.removeFromDeviceA11y') + ' ' + account.email}");
  expect(drawer).toContain("{signOutBusy ? t('drawer.signingOut') : t('drawer.signOut')}");
  expect(drawer).toContain('MAX_STORED_ACCOUNTS');
  expect(drawer).not.toContain('SessionToken');
});

test('removing the active account switches to a remaining saved account before deletion', () => {
  const removeHandler = drawer.slice(
    drawer.indexOf('const handleRemoveAccount'),
    drawer.indexOf('const displayName'),
  );
  expect(removeHandler).toContain('const nextAccount = isActiveAccount');
  expect(removeHandler).toContain('await switchAccount(nextAccount.id)');
  expect(removeHandler).toContain('await removeAccount(accountId)');
});

test('adding another account opens a login mode that is not redirected away', () => {
  expect(drawer).toContain("'/login?addAccount=1'");
  expect(rootLayout).toContain('useGlobalSearchParams<{ addAccount?: string; returnTo?: string | string[] }>()');
  expect(rootLayout).toContain("segments[0] === 'login' && searchParams.addAccount === '1'");
  expect(rootLayout).toContain('!isAddingAccount');
  expect(login).toContain("params.addAccount === '1'");
  expect(login).toContain("t('auth.login.addAccountTitle')");
  expect(login).toContain("t('auth.login.addAndSwitchAccount')");
});
