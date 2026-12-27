import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Platform, Pressable, ScrollView, Switch, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import {
  BottomSheetBackdrop,
  BottomSheetModal,
  BottomSheetView,
} from '@gorhom/bottom-sheet';
import { Stack, useRouter } from 'expo-router';
import { useColorScheme } from 'nativewind';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as SecureStore from 'expo-secure-store';
import { Image as ExpoImage } from 'expo-image';

import { type ThemePreference } from '~/lib/theme-preference';
import { useThemePreferenceStore } from '~/lib/theme-preference-store';
import { readVideoFeedAutoplayEnabled, writeVideoFeedAutoplayEnabled } from '~/lib/video-feed-autoplay-preference';
import { clearImageCaches } from '~/lib/image-cache-management';
import { useAuthStore } from '~/store/auth-store';
import { LOCALE_MANIFEST } from '~/lib/i18n/locale';
import { useLocaleStore } from '~/lib/i18n/locale-store';
import { useTranslation } from '~/lib/i18n/use-translation';

type SettingsRowProps = {
  icon: keyof typeof Feather.glyphMap;
  title: string;
  description: string;
  value?: string;
  onPress: () => void;
  isDark: boolean;
  disabled?: boolean;
};

function SettingsRow({
  icon,
  title,
  description,
  value,
  onPress,
  isDark,
  disabled = false,
}: SettingsRowProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint={description}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      className={disabled ? 'min-h-[72px] flex-row items-center px-4 py-3 opacity-60' : 'min-h-[72px] flex-row items-center px-4 py-3 active:bg-neutral-100 dark:active:bg-neutral-900'}
    >
      <View className="mr-3 h-10 w-10 items-center justify-center rounded-full bg-neutral-100 dark:bg-neutral-900">
        <Feather name={icon} size={19} color={isDark ? '#d1d5db' : '#536471'} />
      </View>
      <View className="mr-2 flex-1">
        <Text className="text-[15px] font-semibold text-neutral-900 dark:text-neutral-100">{title}</Text>
        <Text className="mt-1 text-xs leading-5 text-neutral-500 dark:text-neutral-400">{description}</Text>
      </View>
      {value ? (
        <Text className="mr-2 text-xs text-neutral-500 dark:text-neutral-400">{value}</Text>
      ) : null}
      <Feather name="chevron-right" size={19} color={isDark ? '#737373' : '#9ca3af'} />
    </Pressable>
  );
}


type SettingsSwitchRowProps = {
  title: string;
  description: string;
  value: boolean;
  disabled?: boolean;
  onValueChange: (value: boolean) => void;
  isDark: boolean;
};

function SettingsSwitchRow({
  title,
  description,
  value,
  disabled = false,
  onValueChange,
  isDark,
}: SettingsSwitchRowProps) {
  return (
    <View className="min-h-[72px] flex-row items-center px-4 py-3">
      <View className="mr-3 flex-1">
        <Text className="text-[15px] font-semibold text-neutral-900 dark:text-neutral-100">{title}</Text>
        <Text className="mt-1 text-xs leading-5 text-neutral-500 dark:text-neutral-400">{description}</Text>
      </View>
      <Switch
        accessibilityLabel={title}
        accessibilityHint={description}
        accessibilityState={{ checked: value, disabled }}
        disabled={disabled}
        value={value}
        onValueChange={onValueChange}
        trackColor={{ false: isDark ? '#404040' : '#d1d5db', true: '#1d9bf0' }}
        thumbColor={isDark ? '#f4f4f5' : '#ffffff'}
      />
    </View>
  );
}

function SettingsSection({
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

function ThemeModeOption({
  label,
  value,
  selected,
  onPress,
  disabled,
}: {
  label: string;
  value: ThemePreference;
  selected: boolean;
  onPress: (value: ThemePreference) => void;
  disabled: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected, disabled }}
      accessibilityLabel={label}
      disabled={disabled}
      onPress={() => onPress(value)}
      className={disabled ? 'min-h-[56px] flex-row items-center justify-between px-1 opacity-50' : 'min-h-[56px] flex-row items-center justify-between px-1'}
    >
      <Text className="text-[16px] text-neutral-900 dark:text-neutral-100">{label}</Text>
      <View
        className={
          'h-6 w-6 items-center justify-center rounded-full border-2 ' +
          (selected ? 'border-sky-500' : 'border-neutral-400 dark:border-neutral-500')
        }
      >
        {selected ? <View className="h-3 w-3 rounded-full bg-sky-500" /> : null}
      </View>
    </Pressable>
  );
}

export default function SettingsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const authStatus = useAuthStore((state) => state.status);
  const user = useAuthStore((state) => state.user);
  const locale = useLocaleStore((state) => state.locale);
  const t = useTranslation();
  const localeSaving = useLocaleStore((state) => state.saving);
  const localeError = useLocaleStore((state) => state.error);
  const changeLocale = useLocaleStore((state) => state.changeLocale);
  const themePreference = useThemePreferenceStore((state) => state.preference);
  const hydrateThemePreference = useThemePreferenceStore((state) => state.hydrate);
  const saveThemePreference = useThemePreferenceStore((state) => state.savePreference);
  const themeSaving = useThemePreferenceStore((state) => state.saving);
  const themeError = useThemePreferenceStore((state) => state.error);
  const [videoAutoPlayEnabled, setVideoAutoPlayEnabled] = useState(true);
  const [videoAutoPlayLoaded, setVideoAutoPlayLoaded] = useState(false);
  const [videoAutoPlaySaving, setVideoAutoPlaySaving] = useState(false);
  const [videoAutoPlayError, setVideoAutoPlayError] = useState('');
  const [imageCacheClearing, setImageCacheClearing] = useState(false);
  const [imageCacheError, setImageCacheError] = useState('');
  const imageCacheClearInFlight = useRef(false);
  const themeSheetRef = useRef<BottomSheetModal>(null);
  const localeSheetRef = useRef<BottomSheetModal>(null);
  const themeSnapPoints = useMemo(() => ['36%'], []);
  const localeSnapPoints = useMemo(() => ['82%'], []);

  useEffect(() => {
    void hydrateThemePreference();
  }, [hydrateThemePreference]);

  useEffect(() => {
    let active = true;
    void readVideoFeedAutoplayEnabled(SecureStore).then((enabled) => {
      if (!active) return;
      setVideoAutoPlayEnabled(enabled);
      setVideoAutoPlayLoaded(true);
    });
    return () => {
      active = false;
    };
  }, []);

  const updateVideoAutoPlay = useCallback(async (enabled: boolean) => {
    if (!videoAutoPlayLoaded || videoAutoPlaySaving) return;
    setVideoAutoPlaySaving(true);
    setVideoAutoPlayError('');
    try {
      await writeVideoFeedAutoplayEnabled(SecureStore, enabled);
      setVideoAutoPlayEnabled(enabled);
    } catch {
      setVideoAutoPlayError(t('settings.videoAutoplaySaveError'));
    } finally {
      setVideoAutoPlaySaving(false);
    }
  }, [videoAutoPlayLoaded, videoAutoPlaySaving]);

  const confirmClearImageCache = useCallback(() => {
    if (imageCacheClearing || imageCacheClearInFlight.current) return;

    Alert.alert(
      t('settings.clearImageCache'),
      t('settings.clearImageCacheDescription'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('settings.clearImageCache'),
          style: 'destructive',
          onPress: () => {
            if (imageCacheClearInFlight.current) return;
            imageCacheClearInFlight.current = true;
            setImageCacheClearing(true);
            setImageCacheError('');
            void (async () => {
              try {
                const result = await clearImageCaches({
                  clearMemoryCache: () => ExpoImage.clearMemoryCache(),
                  clearDiskCache: () => ExpoImage.clearDiskCache(),
                });
                if (result.complete) {
                  Alert.alert(t('settings.cacheCleared'), t('settings.cacheClearedDescription'));
                  return;
                }

                const failedAreas: string[] = [];
                if (!result.memoryCacheCleared) failedAreas.push(t('settings.memory'));
                if (!result.diskCacheCleared) failedAreas.push(t('settings.disk'));
                setImageCacheError(
                  failedAreas.length === 2
                    ? t('settings.cacheClearPartialError')
                    : t('settings.cacheClearAreaError').replace('{area}', failedAreas[0]),
                );
              } catch {
                setImageCacheError(t('settings.cacheClearError'));
              } finally {
                imageCacheClearInFlight.current = false;
                setImageCacheClearing(false);
              }
            })();
          },
        },
      ],
    );
  }, [imageCacheClearing]);

  const selectTheme = useCallback(async (preference: ThemePreference) => {
    const saved = await saveThemePreference(preference);
    if (saved) themeSheetRef.current?.dismiss();
  }, [saveThemePreference]);

  const localeLabel = LOCALE_MANIFEST.locales.find((item) => item.id === locale)?.label ?? 'English';
  const selectLocale = useCallback(async (nextLocale: (typeof LOCALE_MANIFEST.locales)[number]['id']) => {
    const saved = await changeLocale(nextLocale, authStatus === 'authenticated' ? user?.id ?? null : null);
    if (saved) localeSheetRef.current?.dismiss();
  }, [authStatus, changeLocale, user?.id]);

  const themeLabel = themePreference === 'light'
    ? t('settings.themeLight')
    : themePreference === 'dark'
      ? t('settings.themeDark')
      : t('settings.themeSystem');

  return (
    <View className="flex-1 bg-neutral-50 dark:bg-black" style={{ paddingTop: insets.top }}>
      <Stack.Screen options={{ headerShown: false, title: t('settings.title') }} />
      <View className="flex-row items-center border-b border-neutral-200 bg-white px-4 py-3 dark:border-neutral-800 dark:bg-black">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('settings.back')}
          onPress={() => router.back()}
          className="mr-3 h-10 w-10 items-center justify-center rounded-full"
        >
          <Feather name="arrow-left" size={22} color={isDark ? '#d1d5db' : '#536471'} />
        </Pressable>
        <View className="flex-1">
          <Text className="text-lg font-bold text-neutral-900 dark:text-white">{t('settings.title')}</Text>
          <Text className="text-xs text-neutral-500 dark:text-neutral-400">{t('settings.subtitle')}</Text>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={{ paddingTop: 18, paddingBottom: Math.max(insets.bottom, 16) + 20 }}
        keyboardShouldPersistTaps="handled"
      >
        <View className="mx-4 mb-4 rounded-2xl bg-neutral-100 px-4 py-4 dark:bg-neutral-900">
          <Text className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
            {authStatus === 'authenticated'
              ? (user?.email || t('settings.signedIn'))
              : authStatus === 'loading'
                ? t('settings.loadingAccount')
                : t('settings.loginAccount')}
          </Text>
          {authStatus !== 'authenticated' && authStatus !== 'loading' ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push(('/login?returnTo=' + encodeURIComponent('/settings')) as never)}
              className="mt-3 min-h-10 self-start justify-center rounded-full bg-sky-500 px-5"
            >
              <Text className="font-bold text-white">{t('settings.loginOrRegister')}</Text>
            </Pressable>
          ) : null}
        </View>

        <SettingsSection title={t('settings.account')}>
          <SettingsRow
            icon="user"
            title={t('settings.profile')}
            description={t('settings.profileDescription')}
            onPress={() => router.push('/profile' as never)}
            isDark={isDark}
          />
        </SettingsSection>

        <SettingsSection title={t('settings.privacySecurity')}>
          <SettingsRow
            icon="shield"
            title={t('settings.blockedMuted')}
            description={t('settings.blockedMutedDescription')}
            onPress={() => router.push('/blocked-muted' as never)}
            isDark={isDark}
          />
        </SettingsSection>

        <SettingsSection title={t('settings.notifications')}>
          <SettingsRow
            icon="bell"
            title={t('settings.notificationSettings')}
            description={t('settings.notificationDescription')}
            onPress={() => router.push('/notification-preferences' as never)}
            isDark={isDark}
          />
        </SettingsSection>

        <SettingsSection title={t('settings.display')}>
          <SettingsRow
            icon="globe"
            title={t('settings.interfaceLanguage')}
            description={t('settings.interfaceLanguageDescription')}
            value={localeLabel}
            onPress={() => localeSheetRef.current?.present()}
            isDark={isDark}
          />
          <View className="mx-4 h-px bg-neutral-100 dark:bg-neutral-800" />
          <SettingsRow
            icon="moon"
            title={t('settings.appearance')}
            description={t('settings.appearanceDescription')}
            value={themeLabel}
            onPress={() => themeSheetRef.current?.present()}
            isDark={isDark}
          />
        </SettingsSection>

        <SettingsSection title={t('settings.dataUsage')}>
          <SettingsSwitchRow
            title={t('settings.videoAutoplay')}
            description={t('settings.videoAutoplayDescription')}
            value={videoAutoPlayEnabled}
            disabled={!videoAutoPlayLoaded || videoAutoPlaySaving}
            onValueChange={(enabled) => { void updateVideoAutoPlay(enabled); }}
            isDark={isDark}
          />
          {!videoAutoPlayLoaded ? (
            <Text className="px-4 pb-3 text-xs text-neutral-500 dark:text-neutral-400">正在读取此设备的设置…</Text>
          ) : null}
          {videoAutoPlayError ? (
            <Text accessibilityLiveRegion="assertive" className="px-4 pb-3 text-xs text-red-600 dark:text-red-400">
              {videoAutoPlayError}
            </Text>
          ) : null}
          {Platform.OS === 'ios' || Platform.OS === 'android' ? (
            <>
              <View className="mx-4 h-px bg-neutral-100 dark:bg-neutral-800" />
              <SettingsRow
                icon="trash-2"
                title={imageCacheClearing ? t('settings.clearingImageCache') : t('settings.clearImageCache')}
                description={t('settings.clearImageCacheDescription')}
                value={imageCacheClearing ? t('settings.processing') : undefined}
                onPress={confirmClearImageCache}
                isDark={isDark}
                disabled={imageCacheClearing}
              />
              {imageCacheError ? (
                <Text accessibilityLiveRegion="assertive" className="px-4 pb-3 text-xs text-red-600 dark:text-red-400">
                  {imageCacheError}
                </Text>
              ) : null}
            </>
          ) : null}
        </SettingsSection>

        <SettingsSection title={t('settings.about')}>
          <SettingsRow
            icon="info"
            title={t('settings.aboutLuckRead')}
            description={t('settings.aboutDescription')}
            onPress={() => router.push('/about' as never)}
            isDark={isDark}
          />
        </SettingsSection>

        <Text className="px-6 pb-3 text-center text-xs leading-5 text-neutral-400 dark:text-neutral-500">
          {t('settings.localPreferencesNote')}
        </Text>
      </ScrollView>

      <BottomSheetModal
        ref={localeSheetRef}
        index={0}
        snapPoints={localeSnapPoints}
        backdropComponent={(sheetProps) => (
          <BottomSheetBackdrop {...sheetProps} appearsOnIndex={0} disappearsOnIndex={-1} />
        )}
        handleIndicatorStyle={{ backgroundColor: isDark ? '#333333' : '#d1d5db', height: 5, width: 36 }}
        backgroundStyle={{ backgroundColor: isDark ? '#000000' : '#ffffff', borderRadius: 26 }}
      >
        <BottomSheetView className="flex-1 bg-white px-6 pt-2 dark:bg-black">
          <Text className="mb-1 text-lg font-bold text-neutral-900 dark:text-neutral-100">{t('settings.interfaceLanguage')}</Text>
          <Text className="mb-3 text-xs text-neutral-500 dark:text-neutral-400">{t('settings.languageSheetDescription')}</Text>
          <ScrollView keyboardShouldPersistTaps="handled">
            {LOCALE_MANIFEST.locales.map((item) => (
              <Pressable
                key={item.id}
                accessibilityRole="radio"
                accessibilityState={{ selected: locale === item.id, disabled: localeSaving }}
                disabled={localeSaving}
                onPress={() => { void selectLocale(item.id); }}
                className="min-h-[48px] flex-row items-center justify-between border-b border-neutral-100 py-2 dark:border-neutral-800"
              >
                <View className="flex-1">
                  <Text className="text-[15px] font-medium text-neutral-900 dark:text-neutral-100">{item.label}</Text>
                  <Text className="text-xs text-neutral-500 dark:text-neutral-400">{item.tag}</Text>
                </View>
                {locale === item.id ? <Feather name="check" size={18} color="#1d9bf0" /> : null}
              </Pressable>
            ))}
          </ScrollView>
          {localeSaving ? <Text className="py-2 text-center text-xs text-neutral-500">{t('settings.saving')}</Text> : null}
          {localeError ? <Text accessibilityRole="alert" className="py-2 text-sm text-rose-600">{localeError}</Text> : null}
        </BottomSheetView>
      </BottomSheetModal>

      <BottomSheetModal
        ref={themeSheetRef}
        index={0}
        snapPoints={themeSnapPoints}
        backdropComponent={(sheetProps) => (
          <BottomSheetBackdrop {...sheetProps} appearsOnIndex={0} disappearsOnIndex={-1} />
        )}
        handleIndicatorStyle={{ backgroundColor: isDark ? '#333333' : '#d1d5db', height: 5, width: 36 }}
        backgroundStyle={{ backgroundColor: isDark ? '#000000' : '#ffffff', borderRadius: 26 }}
      >
        <BottomSheetView className="flex-1 bg-white px-6 pt-2 dark:bg-black">
          <Text className="mb-3 text-lg font-bold text-neutral-900 dark:text-neutral-100">外观</Text>
          <ThemeModeOption label={t('settings.themeLight')} value="light" selected={themePreference === 'light'} onPress={selectTheme} disabled={themeSaving} />
          <ThemeModeOption label={t('settings.themeDark')} value="dark" selected={themePreference === 'dark'} onPress={selectTheme} disabled={themeSaving} />
          <ThemeModeOption label={t('settings.themeSystem')} value="system" selected={themePreference === 'system'} onPress={selectTheme} disabled={themeSaving} />
          {themeSaving ? (
            <Text className="mt-2 text-center text-xs text-neutral-500">{t('settings.savingAppearance')}</Text>
          ) : null}
          {themeError ? (
            <Text accessibilityRole="alert" className="mt-2 text-sm text-rose-600">{themeError}</Text>
          ) : null}
        </BottomSheetView>
      </BottomSheetModal>
    </View>
  );
}
