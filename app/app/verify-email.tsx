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
  requestEmailVerification,
} from '../lib/auth-flow-api';

export default function VerifyEmailScreen() {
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
      setErrorMessage(t('auth.verify.invalidEmail'));
      return;
    }

    const requestRevision = emailRevision.current;
    setSubmitting(true);
    try {
      const { response, data } = await requestEmailVerification(normalizedEmail);
      if (emailRevision.current !== requestRevision) return;
      if (response.ok) {
        setMessage(t('auth.verify.accepted'));
      } else if (response.status === 429) {
        setErrorMessage(t('auth.verify.rateLimited'));
      } else if (response.status >= 500) {
        setErrorMessage(t('auth.verify.unavailable'));
      } else {
        setErrorMessage(getApiErrorMessage(data, t('auth.verify.failed'), response.status));
      }
    } catch (cause) {
      if (emailRevision.current === requestRevision) {
        setErrorMessage(cause instanceof Error ? cause.message : t('auth.verify.networkError'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthScreen title={t('auth.verify.title')} subtitle={t('auth.verify.subtitle')}>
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
        onSubmitEditing={() => void submit()}
        placeholder={t('auth.emailPlaceholder')}
        returnKeyType="go"
        textContentType="emailAddress"
        value={email}
        editable={!submitting}
      />
      <AuthMessage message={errorMessage} />
      <AuthMessage message={message} variant="success" />
      <AuthPrimaryButton label={t('auth.sendVerification')} busy={submitting} onPress={() => void submit()} />
      <View style={{ marginTop: 18, alignItems: 'center' }}>
        <AuthTextLink label={t('auth.backToLogin')} onPress={() => router.replace('/login' as never)} />
        <AuthTextLink label={t('auth.createAccount')} onPress={() => router.push('/register' as never)} />
      </View>
      <Text style={{ color: AUTH_COLORS.secondary, fontSize: 12, lineHeight: 18, marginTop: 14, textAlign: 'center' }}>
        {t('auth.verify.privacyNotice')}
      </Text>
    </AuthScreen>
  );
}
