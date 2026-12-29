import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Linking,
  Pressable,
  ScrollView,
  Switch,
  Text,
  View,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { Stack, useRouter } from 'expo-router';
import { useColorScheme } from 'nativewind';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  fetchNotificationPreferences,
  NotificationPreferencesApiError,
  saveNotificationPreferences,
  type NotificationPreferenceKey,
  type NotificationPreferences,
} from '~/lib/notification-preferences-api';
import { useAuthStore } from '~/store/auth-store';
import { useTranslation } from '~/lib/i18n/use-translation';
import {
  getDevicePushPermission,
  requestDevicePushPermission,
  type DevicePushPermission,
} from '~/lib/push-notifications';

const PRIMARY = '#1d9bf0';

const OPTIONS: Array<{
  key: NotificationPreferenceKey;
  titleKey: string;
  descriptionKey: string;
}> = [
  {
    key: 'follow',
    titleKey: 'notification.followTitle',
    descriptionKey: 'notification.followDescription',
  },
  {
    key: 'like',
    titleKey: 'notification.likeTitle',
    descriptionKey: 'notification.likeDescription',
  },
  {
    key: 'comment',
    titleKey: 'notification.commentTitle',
    descriptionKey: 'notification.commentDescription',
  },
  {
    key: 'mention',
    titleKey: 'notification.mentionTitle',
    descriptionKey: 'notification.mentionDescription',
  },
];

function equalPreferences(
  left: NotificationPreferences | null,
  right: NotificationPreferences | null,
): boolean {
  if (!left || !right) return left === right;
  return OPTIONS.every(({ key }) => left[key] === right[key]);
}

export default function NotificationPreferencesScreen() {
  const t = useTranslation();
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const authStatus = useAuthStore((state) => state.status);
  const accountId = useAuthStore((state) => state.user?.id ?? null);
  const [preferences, setPreferences] = useState<NotificationPreferences | null>(null);
  const [savedPreferences, setSavedPreferences] = useState<NotificationPreferences | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [authRequired, setAuthRequired] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const [devicePushPermission, setDevicePushPermission] = useState<DevicePushPermission>({
    supported: true,
    status: 'undetermined',
    canAskAgain: true,
  });
  const [devicePushBusy, setDevicePushBusy] = useState(false);
  const [devicePushError, setDevicePushError] = useState('');
  const [devicePushMessage, setDevicePushMessage] = useState('');


  useEffect(() => {
    if (authStatus === 'loading') {
      setPreferences(null);
      setSavedPreferences(null);
      setLoading(true);
      setSaving(false);
      setAuthRequired(false);
      return;
    }
    if (authStatus !== 'authenticated') {
      setAuthRequired(true);
      setPreferences(null);
      setSavedPreferences(null);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    let active = true;
    setPreferences(null);
    setSavedPreferences(null);
    setLoading(true);
    setSaving(false);
    setError('');
    setMessage('');
    setAuthRequired(false);

    void fetchNotificationPreferences(controller.signal, accountId ?? undefined)
      .then((result) => {
        if (!active || controller.signal.aborted) return;
        setPreferences(result);
        setSavedPreferences(result);
      })
      .catch((cause) => {
        if (!active || controller.signal.aborted) return;
        if (cause instanceof NotificationPreferencesApiError && cause.status === 401) {
          setAuthRequired(true);
          return;
        }
        setError(cause instanceof Error
          ? cause.message
          : t('notification.loadFailed'));
      })
      .finally(() => {
        if (active && !controller.signal.aborted) setLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [accountId, authStatus, retryKey]);


  useEffect(() => {
    let active = true;
    const refreshDevicePushPermission = () => {
      void getDevicePushPermission()
        .then((permission) => {
          if (active) setDevicePushPermission(permission);
        })
        .catch(() => {
          if (active) {
            setDevicePushPermission({
              supported: false,
              status: 'undetermined',
              canAskAgain: false,
            });
          }
        });
    };

    refreshDevicePushPermission();
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') refreshDevicePushPermission();
    });
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    setDevicePushBusy(false);
    setDevicePushError('');
    setDevicePushMessage('');
  }, [accountId]);

  const enableDevicePush = useCallback(async () => {
    if (!accountId || devicePushBusy || !devicePushPermission.supported) return;
    const operationAccountId = accountId;
    setDevicePushBusy(true);
    setDevicePushError('');
    setDevicePushMessage('');
    try {
      if (devicePushPermission.status === 'denied' && !devicePushPermission.canAskAgain) {
        await Linking.openSettings();
        return;
      }

      const result = await requestDevicePushPermission(operationAccountId);
      if (useAuthStore.getState().user?.id !== operationAccountId) return;
      const permission = await getDevicePushPermission();
      if (useAuthStore.getState().user?.id !== operationAccountId) return;
      setDevicePushPermission(permission);

      if (result === 'enabled') {
        setDevicePushMessage(t('notification.pushEnabled'));
      } else if (result === 'settings-required') {
        setDevicePushMessage(t('notification.permissionSettingsRequired'));
      } else if (result === 'denied') {
        setDevicePushMessage(t('notification.permissionDenied'));
      } else if (result === 'unsupported') {
        setDevicePushError(t('notification.pushUnsupported'));
      } else {
        setDevicePushMessage(t('notification.permissionNotGranted'));
      }
    } catch (cause) {
      if (useAuthStore.getState().user?.id === operationAccountId) {
        setDevicePushError(cause instanceof Error ? cause.message : t('notification.pushEnableFailed'));
      }
    } finally {
      if (useAuthStore.getState().user?.id === operationAccountId) setDevicePushBusy(false);
    }
  }, [accountId, devicePushBusy, devicePushPermission]);

  const openSystemNotificationSettings = useCallback(async () => {
    const operationAccountId = accountId;
    setDevicePushError('');
    try {
      await Linking.openSettings();
    } catch {
      if (useAuthStore.getState().user?.id === operationAccountId) {
        setDevicePushError(t('notification.openSettingsFailed'));
      }
    }
  }, [accountId]);

  const dirty = useMemo(
    () => !equalPreferences(preferences, savedPreferences),
    [preferences, savedPreferences],
  );

  const changePreference = useCallback((key: NotificationPreferenceKey, value: boolean) => {
    setPreferences((current) => current ? { ...current, [key]: value } : current);
    setError('');
    setMessage('');
  }, []);

  const save = useCallback(async () => {
    if (!accountId || !preferences || saving || !dirty) return;
    setSaving(true);
    setError('');
    setMessage('');
    const operationAccountId = accountId;
    try {
      const canonical = await saveNotificationPreferences(preferences, operationAccountId);
      if (useAuthStore.getState().user?.id !== operationAccountId) return;
      setPreferences(canonical);
      setSavedPreferences(canonical);
      setMessage(t('notification.saved'));
    } catch (cause) {
      if (useAuthStore.getState().user?.id !== operationAccountId) return;
      if (cause instanceof NotificationPreferencesApiError && cause.status === 401) {
        setAuthRequired(true);
        return;
      }
      setError(cause instanceof Error
        ? cause.message
        : t('notification.saveFailed'));
    } finally {
      if (useAuthStore.getState().user?.id === operationAccountId) setSaving(false);
    }
  }, [accountId, dirty, preferences, saving]);

  return (
    <View className="flex-1 bg-white dark:bg-black" style={{ paddingTop: insets.top }}>
      <Stack.Screen options={{ headerShown: false }} />
      <View className="flex-row items-center border-b border-neutral-200 px-4 py-3 dark:border-neutral-800">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('common.back')}
          onPress={() => router.back()}
          className="mr-3 h-10 w-10 items-center justify-center rounded-full"
        >
          <Feather name="arrow-left" size={22} color={isDark ? '#d1d5db' : '#536471'} />
        </Pressable>
        <View className="flex-1">
          <Text className="text-lg font-bold text-neutral-900 dark:text-white">{t('notification.title')}</Text>
          <Text className="text-xs text-neutral-500 dark:text-neutral-400">{t('notification.subtitle')}</Text>
        </View>
      </View>

      {loading ? (
        <View className="flex-1 items-center justify-center px-6">
          <ActivityIndicator color={PRIMARY} size="large" />
          <Text className="mt-3 text-sm text-neutral-500 dark:text-neutral-400">{t('notification.loading')}</Text>
        </View>
      ) : authRequired ? (
        <View className="flex-1 items-center justify-center px-6">
          <Feather name="bell" size={38} color={PRIMARY} />
          <Text className="mt-4 text-lg font-bold text-neutral-900 dark:text-white">{t('notification.loginTitle')}</Text>
          <Text className="mt-2 text-center text-sm leading-6 text-neutral-500 dark:text-neutral-400">
            {t('notification.loginDescription')}
          </Text>
          <Pressable
            accessibilityRole="button"
            className="mt-5 rounded-full bg-sky-500 px-6 py-3"
            onPress={() => router.push(('/login?returnTo=' + encodeURIComponent('/notification-preferences')) as never)}
          >
            <Text className="font-bold text-white">{t('common.signIn')}</Text>
          </Pressable>
        </View>
      ) : error && !preferences ? (
        <View className="flex-1 items-center justify-center px-6">
          <Feather name="alert-circle" size={32} color="#dc2626" />
          <Text className="mt-4 text-center text-sm text-red-600">{error}</Text>
          <Pressable
            accessibilityRole="button"
            className="mt-4 rounded-full border border-neutral-300 px-5 py-2.5 dark:border-neutral-700"
            onPress={() => setRetryKey((value) => value + 1)}
          >
            <Text className="font-bold text-neutral-900 dark:text-white">{t('common.retry')}</Text>
          </Pressable>
        </View>
      ) : preferences ? (
        <ScrollView
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 20) + 20 }}
          keyboardShouldPersistTaps="handled"
        >
          <View className="px-4 py-4">
            <Text className="text-sm leading-6 text-neutral-500 dark:text-neutral-400">
              {t('notification.intro')}
            </Text>
          </View>

          <View className="mx-4 mb-3 rounded-2xl border border-neutral-200 px-4 py-4 dark:border-neutral-800">
            <Text className="text-base font-bold text-neutral-900 dark:text-white">{t('notification.devicePushTitle')}</Text>
            <Text className="mt-1 text-sm leading-5 text-neutral-500 dark:text-neutral-400">
              {devicePushPermission.supported
                ? devicePushPermission.status === 'granted'
                  ? t('notification.systemGranted')
                  : devicePushPermission.status === 'denied'
                    ? t('notification.systemDenied')
                    : t('notification.systemUndetermined')
                : t('notification.systemUnsupported')}
            </Text>
            {devicePushError ? (
              <Text accessibilityRole="alert" className="mt-3 text-sm text-red-600">{devicePushError}</Text>
            ) : null}
            {devicePushMessage ? (
              <Text accessibilityRole="text" className="mt-3 text-sm text-emerald-600">{devicePushMessage}</Text>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: devicePushBusy || !devicePushPermission.supported || !accountId }}
              disabled={devicePushBusy || !devicePushPermission.supported || !accountId}
              onPress={() => void enableDevicePush()}
              className="mt-3 min-h-11 items-center justify-center rounded-full bg-sky-500 px-5 py-2.5"
            >
              {devicePushBusy ? <ActivityIndicator color="#ffffff" /> : (
                <Text className="font-bold text-white">
                  {devicePushPermission.status === 'denied' && !devicePushPermission.canAskAgain
                    ? t('notification.openSystemSettings')
                    : devicePushPermission.status === 'granted'
                      ? t('notification.resyncPush')
                      : t('notification.enablePush')}
                </Text>
              )}
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => void openSystemNotificationSettings()}
              className="mt-2 min-h-10 items-center justify-center rounded-full px-5 py-2"
            >
              <Text className="font-semibold text-sky-600 dark:text-sky-400">{t('notification.manageSystem')}</Text>
            </Pressable>
          </View>

          {OPTIONS.map((option) => (
            <View
              key={option.key}
              className="flex-row items-center border-t border-neutral-100 px-4 py-4 dark:border-neutral-800"
            >
              <View className="mr-3 flex-1">
                <Text className="text-base font-bold text-neutral-900 dark:text-white">
                  {t(option.titleKey as never)}
                </Text>
                <Text className="mt-1 text-sm leading-5 text-neutral-500 dark:text-neutral-400">
                  {t(option.descriptionKey as never)}
                </Text>
              </View>
              <Switch
                accessibilityLabel={t(option.titleKey as never)}
                disabled={saving}
                onValueChange={(value) => changePreference(option.key, value)}
                trackColor={{ false: isDark ? '#52525b' : '#d0d5dd', true: '#91d0fa' }}
                thumbColor={preferences[option.key] ? PRIMARY : '#f9fafb'}
                value={preferences[option.key]}
              />
            </View>
          ))}

          <View className="px-4 py-5">
            {error ? (
              <Text accessibilityRole="alert" className="mb-3 text-sm text-red-600">
                {error}
              </Text>
            ) : null}
            {message ? (
              <Text accessibilityRole="text" className="mb-3 text-sm text-emerald-600">
                {message}
              </Text>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: saving || loading || !dirty }}
              disabled={saving || loading || !dirty}
              onPress={() => void save()}
              className={
                'min-h-12 flex-row items-center justify-center rounded-full px-5 py-3 ' +
                (saving || !dirty ? 'bg-sky-300 dark:bg-sky-900' : 'bg-sky-500')
              }
            >
              {saving ? <ActivityIndicator color="#ffffff" /> : (
                <Text className="font-bold text-white">{dirty ? t('notification.save') : t('notification.saved')}</Text>
              )}
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={saving}
              onPress={() => setRetryKey((value) => value + 1)}
              className="mt-3 min-h-10 items-center justify-center"
            >
              <Text className="font-semibold text-neutral-500 dark:text-neutral-400">{t('notification.reloadServer')}</Text>
            </Pressable>
          </View>
        </ScrollView>
      ) : null}
    </View>
  );
}
