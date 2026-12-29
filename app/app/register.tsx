import React, { useRef, useState } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import { useColorScheme } from 'nativewind';
import { useRouter } from 'expo-router';

import RegistrationTurnstile from '../components/auth/RegistrationTurnstile';

import {
  AuthInput,
  AuthMessage,
  AuthPrimaryButton,
  AuthScreen,
  AuthSecondaryButton,
  AuthTextLink,
  AUTH_COLORS,
} from '../components/auth/AuthScreen';
import { createIdempotencyKey, getApiErrorMessage } from '../lib/api-client';
import { useTranslation } from '../lib/i18n/use-translation';
import {
  isValidAuthEmail,
  isValidAuthPassword,
  isValidAuthUsername,
  normalizeAuthEmail,
  readAuthApiErrorCode,
  registerWithEmail,
  requestEmailVerification,
} from '../lib/auth-flow-api';

type RegistrationState = 'idle' | 'submitting' | 'success' | 'error';
type VerificationState = 'idle' | 'sending' | 'accepted' | 'error';

export default function RegisterScreen() {
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const router = useRouter();
  const t = useTranslation();
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [consent, setConsent] = useState(false);
  const [challengeToken, setChallengeToken] = useState('');
  const [challengeResetVersion, setChallengeResetVersion] = useState(0);
  const [registrationState, setRegistrationState] = useState<RegistrationState>('idle');
  const [verificationState, setVerificationState] = useState<VerificationState>('idle');
  const [registeredEmail, setRegisteredEmail] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [verificationMessage, setVerificationMessage] = useState('');
  const idempotencyKeyRef = useRef<string | null>(null);

  const openPolicy = (url: string) => {
    void Linking.openURL(url).catch(() => {
      setErrorMessage(t('auth.register.openPolicyFailed'));
    });
  };

  const sendVerification = async (identity: string) => {
    setVerificationState('sending');
    setVerificationMessage('');
    try {
      const { response, data } = await requestEmailVerification(identity);
      if (response.ok) {
        setVerificationState('accepted');
        setVerificationMessage(t('auth.register.verificationAccepted'));
      } else if (response.status === 429) {
        setVerificationState('error');
        setVerificationMessage(t('auth.register.verificationRateLimited'));
      } else if (response.status >= 500) {
        setVerificationState('error');
        setVerificationMessage(t('auth.register.verificationUnavailable'));
      } else {
        setVerificationState('error');
        setVerificationMessage(getApiErrorMessage(data, t('auth.register.verificationFailed'), response.status));
      }
    } catch (cause) {
      setVerificationState('error');
      setVerificationMessage(cause instanceof Error ? cause.message : t('auth.register.networkError'));
    }
  };

  const submit = async () => {
    if (registrationState === 'submitting') return;
    setErrorMessage('');

    const normalizedEmail = normalizeAuthEmail(email);
    const normalizedUsername = username.trim();
    if (!isValidAuthEmail(normalizedEmail)) {
      setRegistrationState('error');
      setErrorMessage(t('auth.register.invalidEmail'));
      return;
    }
    if (!isValidAuthUsername(normalizedUsername)) {
      setRegistrationState('error');
      setErrorMessage(t('auth.register.invalidUsername'));
      return;
    }
    if (!isValidAuthPassword(password)) {
      setRegistrationState('error');
      setErrorMessage(t('auth.register.invalidPassword'));
      return;
    }
    if (!confirmPassword) {
      setRegistrationState('error');
      setErrorMessage(t('auth.register.confirmPasswordRequired'));
      return;
    }
    if (password !== confirmPassword) {
      setRegistrationState('error');
      setErrorMessage(t('auth.register.passwordMismatch'));
      return;
    }
    if (!consent) {
      setRegistrationState('error');
      setErrorMessage(t('auth.register.consentRequired'));
      return;
    }

    if (!challengeToken) {
      setRegistrationState('error');
      setErrorMessage(t('auth.register.challengeRequired'));
      return;
    }

    setRegistrationState('submitting');
    try {
      idempotencyKeyRef.current ||= createIdempotencyKey();
      const { response, data } = await registerWithEmail({
        email: normalizedEmail,
        username: normalizedUsername,
        password,
        challengeToken,
        idempotencyKey: idempotencyKeyRef.current,
      });

      if (!response.ok) {
        const code = readAuthApiErrorCode(data);
        // Only keep a key when a request may have committed but its result is
        // uncertain (in-progress, rate-limited, or service/transport failure).
        // A known input/identity conflict must not reuse that key after edits.
        if (response.status < 500 && response.status !== 409 && response.status !== 429) {
          idempotencyKeyRef.current = null;
        }
        if (code === 'CHALLENGE_REQUIRED') {
          idempotencyKeyRef.current = null;
          throw new Error(t('auth.register.challengeFailed'));
        }
        if (code === 'RATE_LIMITED' || response.status === 429) {
          const retryAfter = Number.parseInt(response.headers.get('retry-after') ?? '', 10);
          const wait = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 3600) : 60;
          throw new Error(t('auth.register.rateLimited').replace('{seconds}', String(wait)));
        }
        if (code === 'SERVICE_UNAVAILABLE' || response.status >= 500) {
          const retryAfter = Number.parseInt(response.headers.get('retry-after') ?? '', 10);
          const wait = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 3600) : 90;
          throw new Error(t('auth.register.serviceUnavailable').replace('{seconds}', String(wait)));
        }
        if (code === 'REGISTRATION_IN_PROGRESS') {
          throw new Error(t('auth.register.inProgress'));
        }
        if (code === 'USERNAME_TAKEN' || code === 'USERNAME_ALREADY_EXISTS') {
          idempotencyKeyRef.current = null;
          throw new Error(t('auth.register.usernameTaken'));
        }
        throw new Error(getApiErrorMessage(data, t('auth.register.validationFailed'), response.status));
      }

      const result = data as { userId?: unknown; accountState?: unknown } | null;
      if (
        response.status !== 201 ||
        !result ||
        typeof result.userId !== 'string' ||
        result.accountState !== 'PENDING_VERIFICATION'
      ) {
        throw new Error(t('auth.register.resultUncertain'));
      }

      idempotencyKeyRef.current = null;
      setRegisteredEmail(normalizedEmail);
      setEmail('');
      setUsername('');
      setPassword('');
      setConfirmPassword('');
      setConsent(false);
      setRegistrationState('success');
      await sendVerification(normalizedEmail);
    } catch (cause) {
      setRegistrationState('error');
      setErrorMessage(cause instanceof Error ? cause.message : t('auth.register.failed'));
    } finally {
      setChallengeToken('');
      setChallengeResetVersion((version) => version + 1);
    }
  };

  if (registrationState === 'success') {
    return (
      <AuthScreen title={t('auth.register.checkEmailTitle')} subtitle={t('auth.register.successMessage')}>
        <AuthMessage message={t('auth.register.successTitle')} variant="success" />
        <View style={{ borderWidth: 1, borderColor: isDark ? '#3f3f46' : '#cfd9de', backgroundColor: isDark ? '#09090b' : '#ffffff', borderRadius: 12, padding: 14, marginBottom: 12 }}>
          <Text style={{ color: isDark ? '#9ca3af' : AUTH_COLORS.secondary, fontSize: 13, marginBottom: 5 }}>{t('auth.register.verificationSentTo')}</Text>
          <Text accessibilityRole="text" style={{ color: isDark ? '#f9fafb' : AUTH_COLORS.text, fontSize: 16, fontWeight: '700' }}>
            {registeredEmail}
          </Text>
        </View>
        <AuthMessage
          message={verificationMessage || t('auth.register.checkInbox')}
          variant={verificationState === 'error' ? 'error' : 'info'}
        />
        <AuthPrimaryButton
          label={verificationState === 'sending' ? t('auth.sendingVerification') : verificationState === 'accepted' ? t('auth.resendVerification') : t('auth.sendVerification')}
          busy={verificationState === 'sending'}
          onPress={() => void sendVerification(registeredEmail)}
        />
        <AuthSecondaryButton label={t('auth.backToLogin')} onPress={() => router.replace('/login' as never)} />
      </AuthScreen>
    );
  }

  return (
    <AuthScreen title={t('auth.register.title')} subtitle={t('auth.register.subtitle')}>
      <AuthInput
        label={t('auth.email')}
        accessibilityLabel={t('auth.email')}
        autoCapitalize="none"
        autoComplete="email"
        autoCorrect={false}
        keyboardType="email-address"
        maxLength={254}
        onChangeText={(value) => {
          idempotencyKeyRef.current = null;
          setEmail(value);
        }}
        placeholder={t('auth.emailPlaceholder')}
        returnKeyType="next"
        textContentType="emailAddress"
        value={email}
        editable={registrationState !== 'submitting'}
      />
      <AuthInput
        label={t('auth.username')}
        accessibilityLabel={t('auth.username')}
        autoCapitalize="none"
        autoComplete="username"
        autoCorrect={false}
        maxLength={32}
        onChangeText={(value) => {
          idempotencyKeyRef.current = null;
          setUsername(value);
        }}
        placeholder={t('auth.usernamePlaceholder')}
        returnKeyType="next"
        value={username}
        editable={registrationState !== 'submitting'}
      />
      <Text style={{ color: AUTH_COLORS.secondary, fontSize: 12, lineHeight: 18, marginTop: -9, marginBottom: 14 }}>
        {t('auth.usernamePublicNote')}
      </Text>
      <AuthInput
        label={t('auth.password')}
        accessibilityLabel={t('auth.password')}
        autoCapitalize="none"
        autoComplete="new-password"
        maxLength={256}
        onChangeText={(value) => {
          idempotencyKeyRef.current = null;
          setPassword(value);
        }}
        placeholder={t('auth.passwordPlaceholder')}
        returnKeyType="next"
        secureTextEntry
        textContentType="newPassword"
        value={password}
        editable={registrationState !== 'submitting'}
      />
      <AuthInput
        label={t('auth.confirmPassword')}
        accessibilityLabel={t('auth.confirmPassword')}
        autoCapitalize="none"
        autoComplete="new-password"
        maxLength={256}
        onChangeText={(value) => {
          idempotencyKeyRef.current = null;
          setConfirmPassword(value);
        }}
        onSubmitEditing={() => void submit()}
        placeholder={t('auth.confirmPasswordPlaceholder')}
        returnKeyType="go"
        secureTextEntry
        textContentType="newPassword"
        value={confirmPassword}
        editable={registrationState !== 'submitting'}
      />

      <RegistrationTurnstile onTokenChange={setChallengeToken} resetVersion={challengeResetVersion} />

      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked: consent, disabled: registrationState === 'submitting' }}
        disabled={registrationState === 'submitting'}
        onPress={() => setConsent((value) => !value)}
        style={{ alignItems: 'flex-start', flexDirection: 'row', gap: 10, marginTop: 2, marginBottom: 6 }}
      >
        <View style={{
          alignItems: 'center',
          justifyContent: 'center',
          width: 22,
          height: 22,
          borderRadius: 5,
          borderWidth: 1,
          borderColor: consent ? AUTH_COLORS.accent : isDark ? '#52525b' : AUTH_COLORS.border,
          backgroundColor: consent ? AUTH_COLORS.accent : isDark ? '#18181b' : '#ffffff',
        }}>
          {consent ? <Text style={{ color: '#ffffff', fontWeight: '900', fontSize: 14 }}>✓</Text> : null}
        </View>
        <Text style={{ flex: 1, color: AUTH_COLORS.secondary, fontSize: 13, lineHeight: 20 }}>
          {t('auth.register.consent')}
        </Text>
      </Pressable>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 12 }}>
        <AuthTextLink label={t('auth.terms')} onPress={() => openPolicy('https://luckread.com/terms')} />
        <Text style={{ color: AUTH_COLORS.secondary }}>·</Text>
        <AuthTextLink label={t('auth.privacy')} onPress={() => openPolicy('https://luckread.com/privacy')} />
      </View>

      <AuthMessage message={errorMessage} />
      <AuthPrimaryButton
        label={t('auth.createAccount')}
        busy={registrationState === 'submitting'}
        disabled={!challengeToken}
        onPress={() => void submit()}
      />

      <View style={{ marginTop: 16, alignItems: 'center' }}>
        <Text style={{ color: isDark ? '#9ca3af' : AUTH_COLORS.secondary, fontSize: 14 }}>{t('auth.alreadyHaveAccount')}</Text>
        <AuthTextLink label={t('auth.signIn')} onPress={() => router.replace('/login' as never)} />
      </View>
      <Text style={{ color: isDark ? '#9ca3af' : '#8b98a5', fontSize: 12, lineHeight: 18, marginTop: 18, textAlign: 'center' }}>
        {t('auth.register.methodsNotice')}
      </Text>
    </AuthScreen>
  );
}
