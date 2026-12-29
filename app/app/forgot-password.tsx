import React, { useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { getApiErrorMessage } from '../lib/api-client';
import { useTranslation } from '../lib/i18n/use-translation';

import {
  AuthInput,
  AuthMessage,
  AuthPrimaryButton,
  AuthScreen,
  AuthTextLink,
  AUTH_COLORS,
} from '../components/auth/AuthScreen';
import {
  isValidAuthEmail,
  normalizeAuthEmail,
  requestPasswordRecovery,
} from '../lib/auth-flow-api';

export default function ForgotPasswordScreen() {
  const router = useRouter();
  const t = useTranslation();
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const emailRevision = useRef(0);

  const submit = async () => {
    if (submitting) return;
    setMessage('');
    setErrorMessage('');
    const normalizedEmail = normalizeAuthEmail(email);
    if (!isValidAuthEmail(normalizedEmail)) {
      setErrorMessage(t('auth.forgot.invalidEmail'));
      return;
    }

    const requestRevision = emailRevision.current;
    setSubmitting(true);
    try {
      const { response, data } = await requestPasswordRecovery(normalizedEmail);
      if (emailRevision.current !== requestRevision) return;
      if (response.ok) {
        setMessage(t('auth.forgot.accepted'));
      } else if (response.status === 429) {
        setErrorMessage(t('auth.forgot.rateLimited'));
      } else if (response.status >= 500) {
        setErrorMessage(t('auth.forgot.unavailable'));
      } else {
        setErrorMessage(getApiErrorMessage(data, t('auth.forgot.failed'), response.status));
      }
    } catch (cause) {
      if (emailRevision.current === requestRevision) {
        setErrorMessage(cause instanceof Error ? cause.message : t('auth.forgot.networkError'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthScreen title={t('auth.forgot.title')} subtitle={t('auth.forgot.subtitle')}>
      <AuthInput
        label={t('auth.email')}
        accessibilityLabel={t('auth.email')}
        autoCapitalize="none"
        autoComplete="email"
        autoCorrect={false}
        keyboardType="email-address"
        maxLength={254}
        onChangeText={(value) => {
          emailRevision.current += 1;
          setEmail(value);
          setMessage('');
          setErrorMessage('');
        }}
        placeholder={t('auth.emailPlaceholder')}
        returnKeyType="go"
        onSubmitEditing={() => void submit()}
        textContentType="emailAddress"
        value={email}
        editable={!submitting}
      />
      <AuthMessage message={errorMessage} />
      <AuthMessage message={message} variant="success" />
      <AuthPrimaryButton label={t('auth.forgot.send')} busy={submitting} onPress={() => void submit()} />
      <View style={{ marginTop: 18, alignItems: 'center' }}>
        <AuthTextLink label={t('auth.backToLogin')} onPress={() => router.replace('/login' as never)} />
        <AuthTextLink label={t('auth.createAccount')} onPress={() => router.push('/register' as never)} />
      </View>
      <Text style={{ color: AUTH_COLORS.secondary, fontSize: 12, lineHeight: 18, marginTop: 16, textAlign: 'center' }}>
        {t('auth.forgot.privacyNotice')}
      </Text>
    </AuthScreen>
  );
}
