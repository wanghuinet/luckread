import React, { useRef, useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Linking, Pressable, Text, View } from 'react-native';
import { useColorScheme } from 'nativewind';

import LoginTurnstile from '../components/auth/LoginTurnstile';
import {
  AuthInput,
  AuthMessage,
  AuthPrimaryButton,
  AuthScreen,
  AuthSecondaryButton,
  AuthTextLink,
  AUTH_COLORS,
} from '../components/auth/AuthScreen';
import { requestEmailVerification, normalizeAuthEmail, isValidAuthEmail } from '../lib/auth-flow-api';
import { getApiErrorMessage } from '../lib/api-client';
import { AuthStoreError, useAuthStore } from '../store/auth-store';
import { useTranslation } from '../lib/i18n/use-translation';

export default function LoginScreen() {
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const router = useRouter();
  const t = useTranslation();
  const params = useLocalSearchParams<{ verified?: string; addAccount?: string; returnTo?: string | string[] }>();
  const requestedReturnTo = Array.isArray(params.returnTo) ? params.returnTo[0] : params.returnTo;
  const safeReturnTo = requestedReturnTo && requestedReturnTo.startsWith('/') &&
    !requestedReturnTo.startsWith('//') && !requestedReturnTo.includes('\\') &&
    !/[\u0000-\u001f\u007f]/.test(requestedReturnTo)
    ? requestedReturnTo
    : '/';
  const isAddingAccount = params.addAccount === '1';
  const login = useAuthStore((state) => state.login);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [verificationMessage, setVerificationMessage] = useState('');
  const [needsVerification, setNeedsVerification] = useState(false);
  const [loginChallengeRequired, setLoginChallengeRequired] = useState(false);
  const [loginChallengeToken, setLoginChallengeToken] = useState('');
  const [loginChallengeResetVersion, setLoginChallengeResetVersion] = useState(0);
  const inputRevision = useRef(0);
  const emailRevision = useRef(0);

  const openPolicy = async (url: string) => {
    try {
      await Linking.openURL(url);
    } catch {
      setErrorMessage(t('auth.register.openPolicyFailed'));
    }
  };

  const submit = async () => {
    if (submitting) return;
    const requestRevision = inputRevision.current;
    setErrorMessage('');
    setVerificationMessage('');
    setNeedsVerification(false);

    const normalizedEmail = normalizeAuthEmail(email);
    if (!isValidAuthEmail(normalizedEmail)) {
      setErrorMessage(t('auth.login.invalidEmail'));
      return;
    }
    if (!password) {
      setErrorMessage(t('auth.login.passwordRequired'));
      return;
    }

    setSubmitting(true);
    try {
      await login(normalizedEmail, password, loginChallengeToken || undefined);
      if (inputRevision.current === requestRevision) router.replace((isAddingAccount ? '/' : safeReturnTo) as never);
    } catch (cause) {
      if (inputRevision.current !== requestRevision) return;
      if (cause instanceof AuthStoreError && cause.code === 'LOGIN_CHALLENGE_REQUIRED') {
        setLoginChallengeRequired(true);
        setLoginChallengeToken('');
        setLoginChallengeResetVersion((version) => version + 1);
        setErrorMessage(t('auth.login.challengeRequired'));
      } else if (cause instanceof AuthStoreError && cause.code === 'EMAIL_NOT_VERIFIED') {
        setNeedsVerification(true);
        setErrorMessage(t('auth.login.emailNotVerified'));
      } else {
        setErrorMessage(cause instanceof Error ? cause.message : t('auth.login.failed'));
      }
    } finally {
      if (loginChallengeToken) {
        setLoginChallengeToken('');
        setLoginChallengeResetVersion((version) => version + 1);
      }
      setSubmitting(false);
    }
  };

  const resendVerification = async () => {
    const normalizedEmail = normalizeAuthEmail(email);
    if (!isValidAuthEmail(normalizedEmail)) {
      setVerificationMessage(t('auth.login.invalidEmail'));
      return;
    }

    const requestEmailRevision = emailRevision.current;
    setResending(true);
    setVerificationMessage('');
    try {
      const { response, data } = await requestEmailVerification(normalizedEmail);
      if (emailRevision.current !== requestEmailRevision) return;
      if (response.ok) {
        setVerificationMessage(t('auth.login.verificationAccepted'));
      } else if (response.status === 429) {
        setVerificationMessage(t('auth.login.verificationRateLimited'));
      } else if (response.status >= 500) {
        setVerificationMessage(t('auth.login.verificationUnavailable'));
      } else {
        setVerificationMessage(getApiErrorMessage(data, t('auth.login.verificationFailed'), response.status));
      }
    } catch (cause) {
      if (emailRevision.current === requestEmailRevision) {
        setVerificationMessage(cause instanceof Error ? cause.message : t('auth.login.networkError'));
      }
    } finally {
      setResending(false);
    }
  };

  return (
    <AuthScreen
      title={isAddingAccount ? t('auth.login.addAccountTitle') : t('auth.login.title')}
      subtitle={isAddingAccount
        ? t('auth.login.addAccountSubtitle')
        : t('auth.login.subtitle')}
    >
      {params.verified === '1' ? <AuthMessage message={t('auth.login.emailVerified')} variant="success" /> : null}

      <AuthInput
        label={t('auth.email')}
        accessibilityLabel={t('auth.email')}
        autoCapitalize="none"
        autoComplete="email"
        autoCorrect={false}
        keyboardType="email-address"
        maxLength={254}
        onChangeText={(value) => {
          inputRevision.current += 1;
          emailRevision.current += 1;
          setEmail(value);
          setLoginChallengeRequired(false);
          setLoginChallengeToken('');
          setLoginChallengeResetVersion((version) => version + 1);
          setNeedsVerification(false);
          setVerificationMessage('');
          setErrorMessage('');
        }}
        placeholder={t('auth.emailPlaceholder')}
        returnKeyType="next"
        textContentType="emailAddress"
        value={email}
        editable={!submitting}
      />
      <AuthInput
        label={t('auth.password')}
        accessibilityLabel={t('auth.password')}
        autoCapitalize="none"
        autoComplete="current-password"
        onChangeText={(value) => {
          inputRevision.current += 1;
          setPassword(value);
          setLoginChallengeToken('');
          setLoginChallengeResetVersion((version) => version + 1);
          setErrorMessage('');
        }}
        onSubmitEditing={() => void submit()}
        placeholder={t('auth.passwordPlaceholder')}
        returnKeyType="go"
        secureTextEntry
        textContentType="password"
        value={password}
        editable={!submitting}
      />

      <View style={{ alignItems: 'flex-end', marginTop: -12, marginBottom: 8 }}>
        <AuthTextLink label={t('auth.forgotPassword')} onPress={() => router.push('/forgot-password' as never)} />
      </View>

      <AuthMessage message={errorMessage} />
      {loginChallengeRequired ? (
        <LoginTurnstile key={loginChallengeResetVersion} onTokenChange={setLoginChallengeToken} resetVersion={loginChallengeResetVersion} />
      ) : null}
      {needsVerification ? (
        <View style={{ marginBottom: 8 }}>
          <AuthSecondaryButton
            label={resending ? t('auth.sendingVerification') : t('auth.resendVerification')}
            onPress={() => void resendVerification()}
            disabled={resending}
          />
          <AuthMessage message={verificationMessage} variant="info" />
        </View>
      ) : null}

      <AuthPrimaryButton
        label={isAddingAccount ? t('auth.login.addAndSwitchAccount') : t('auth.signIn')}
        busy={submitting}
        onPress={() => void submit()}
        disabled={submitting || (loginChallengeRequired && !loginChallengeToken)}
      />
      {!isAddingAccount ? (
        <View style={{ marginTop: 20 }}>
          <Text style={{ color: isDark ? '#9ca3af' : AUTH_COLORS.secondary, fontSize: 14, lineHeight: 21 }}>{t('auth.noAccount')}</Text>
          <AuthSecondaryButton label={t('auth.createAccount')} onPress={() => router.push('/register' as never)} />
        </View>
      ) : null}

      <View style={{ marginTop: 14, alignItems: 'center' }}>
        <Pressable onPress={() => router.push('/verify-email' as never)} accessibilityRole="button" hitSlop={8}>
          <Text style={{ color: AUTH_COLORS.accent, fontSize: 13, fontWeight: '700' }}>{t('auth.login.verificationPrompt')}</Text>
        </Pressable>
      </View>

      <View style={{ marginTop: 22, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 5 }}>
        <Text style={{ color: isDark ? '#9ca3af' : '#8b98a5', fontSize: 12 }}>{t('auth.viewLuckRead')}</Text>
        <Pressable accessibilityRole="link" onPress={() => void openPolicy('https://luckread.com/terms')}>
          <Text style={{ color: AUTH_COLORS.accent, fontSize: 12, fontWeight: '700' }}>{t('auth.terms')}</Text>
        </Pressable>
        <Text style={{ color: '#8b98a5', fontSize: 12 }}>{t('auth.and')}</Text>
        <Pressable accessibilityRole="link" onPress={() => void openPolicy('https://luckread.com/privacy')}>
          <Text style={{ color: AUTH_COLORS.accent, fontSize: 12, fontWeight: '700' }}>{t('auth.privacy')}</Text>
        </Pressable>
      </View>
    </AuthScreen>
  );
}
