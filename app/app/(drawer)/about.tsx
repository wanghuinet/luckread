import React, { useCallback, useState } from 'react';
import {
  Linking,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { Stack, useRouter } from 'expo-router';
import { useColorScheme } from 'nativewind';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Application from 'expo-application';
import { useTranslation } from '~/lib/i18n/use-translation';

const TERMS_URL = 'https://luckread.com/terms';
const PRIVACY_URL = 'https://luckread.com/privacy';

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <View className="mx-4 mb-4 overflow-hidden rounded-2xl border border-neutral-200 bg-white dark:border-neutral-800 dark:bg-black">
      <View className="px-4 pb-2 pt-4">
        <Text className="text-xs font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
          {title}
        </Text>
      </View>
      {children}
    </View>
  );
}

function PolicyRow({
  title,
  description,
  openHint,
  busy,
  onPress,
  isDark,
}: {
  title: string;
  description: string;
  openHint: string;
  busy: boolean;
  onPress: () => void;
  isDark: boolean;
}) {
  const t = useTranslation();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint={description + ' ' + openHint}
      accessibilityState={{ disabled: busy }}
      disabled={busy}
      onPress={onPress}
      className="min-h-[68px] flex-row items-center px-4 py-3 active:bg-neutral-100 dark:active:bg-neutral-900"
    >
      <View className="mr-3 h-10 w-10 items-center justify-center rounded-full bg-neutral-100 dark:bg-neutral-900">
        <Feather name="file-text" size={18} color={isDark ? '#d1d5db' : '#536471'} />
      </View>
      <View className="mr-3 flex-1">
        <Text className="text-[15px] font-semibold text-neutral-900 dark:text-neutral-100">{title}</Text>
        <Text className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">{description}</Text>
      </View>
      <Text className="mr-2 text-xs text-neutral-500 dark:text-neutral-400">{busy ? t('about.opening') : t('about.open')}</Text>
      <Feather name="external-link" size={17} color={isDark ? '#737373' : '#9ca3af'} />
    </Pressable>
  );
}

function InformationRow({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <View className="min-h-[54px] flex-row items-center justify-between px-4 py-3">
      <Text className="text-sm text-neutral-600 dark:text-neutral-400">{label}</Text>
      <Text selectable className="ml-4 text-sm font-semibold text-neutral-900 dark:text-neutral-100">{value}</Text>
    </View>
  );
}

export default function HelpAboutScreen() {
  const t = useTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const [openingPolicy, setOpeningPolicy] = useState<'terms' | 'privacy' | null>(null);
  const [errorMessage, setErrorMessage] = useState('');

  const openPolicy = useCallback(async (kind: 'terms' | 'privacy') => {
    if (openingPolicy) return;
    setOpeningPolicy(kind);
    setErrorMessage('');
    const url = kind === 'terms' ? TERMS_URL : PRIVACY_URL;
    try {
      await Linking.openURL(url);
    } catch {
      setErrorMessage(kind === 'terms'
        ? t('about.termsOpenError')
        : t('about.privacyOpenError'));
    } finally {
      setOpeningPolicy(null);
    }
  }, [openingPolicy, t]);

  const appVersion = Application.nativeApplicationVersion?.trim() || t('about.unavailableInRuntime');
  const nativeBuildNumber = Application.nativeBuildVersion;
  const buildLabel = typeof nativeBuildNumber === 'string' || typeof nativeBuildNumber === 'number'
    ? String(nativeBuildNumber)
    : t('about.unavailableInRuntime');
  const buildKind = Platform.OS === 'android'
    ? t('about.androidBuildNumber')
    : Platform.OS === 'ios'
      ? t('about.iosBuildNumber')
      : t('about.nativeBuildNumber');

  return (
    <View className="flex-1 bg-neutral-50 dark:bg-black" style={{ paddingTop: insets.top }}>
      <Stack.Screen options={{ headerShown: false, title: t('about.title') }} />
      <View className="flex-row items-center border-b border-neutral-200 bg-white px-4 py-3 dark:border-neutral-800 dark:bg-black">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('common.back')}
          onPress={() => router.back()}
          className="mr-3 h-10 w-10 items-center justify-center rounded-full"
        >
          <Feather name="arrow-left" size={22} color={isDark ? '#d1d5db' : '#536471'} />
        </Pressable>
        <View className="flex-1">
          <Text className="text-lg font-bold text-neutral-900 dark:text-white">{t('about.title')}</Text>
          <Text className="text-xs text-neutral-500 dark:text-neutral-400">LuckRead APP 1.0 Beta</Text>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={{ paddingTop: 18, paddingBottom: Math.max(insets.bottom, 16) + 20 }}
      >
        <Section title={t('about.officialPolicies')}>
          <PolicyRow
            title={t('about.terms')}
            description={t('about.termsDescription')}
            openHint={t('about.openInBrowserHint')}
            busy={openingPolicy === 'terms'}
            onPress={() => { void openPolicy('terms'); }}
            isDark={isDark}
          />
          <View className="mx-4 h-px bg-neutral-100 dark:bg-neutral-800" />
          <PolicyRow
            title={t('about.privacy')}
            description={t('about.privacyDescription')}
            openHint={t('about.openInBrowserHint')}
            busy={openingPolicy === 'privacy'}
            onPress={() => { void openPolicy('privacy'); }}
            isDark={isDark}
          />
          {errorMessage ? (
            <Text accessibilityLiveRegion="assertive" className="px-4 pb-4 text-xs text-red-600 dark:text-red-400">
              {errorMessage}
            </Text>
          ) : null}
        </Section>

        <Section title={t('about.appInformation')}>
          <InformationRow label={t('about.appName')} value="LuckRead" />
          <View className="mx-4 h-px bg-neutral-100 dark:bg-neutral-800" />
          <InformationRow label={t('about.appVersion')} value={appVersion} />
          <View className="mx-4 h-px bg-neutral-100 dark:bg-neutral-800" />
          <InformationRow label={buildKind} value={buildLabel} />
          <View className="mx-4 h-px bg-neutral-100 dark:bg-neutral-800" />
          <InformationRow label={t('about.platform')} value={Platform.OS} />
          <View className="px-4 pb-4 pt-2">
            <Text className="text-xs leading-5 text-neutral-500 dark:text-neutral-400">
              {t('about.buildInfoDescription')}
            </Text>
          </View>
        </Section>
      </ScrollView>
    </View>
  );
}
