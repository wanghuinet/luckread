import { useRef, useState } from 'react';
import {
  ActionSheetIOS,
  ActivityIndicator,
  Alert,
  Platform,
  Share,
  TouchableOpacity,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useColorScheme } from 'nativewind';
import { Feather } from '@expo/vector-icons';
import { createContentShareLink } from '~/lib/content-share';
import { createIdempotencyKey } from '~/lib/api-client';
import { useTranslation } from '~/lib/i18n/use-translation';

type ShareButtonProps = {
  contentId?: string;
  contentText?: string;
  iconColor: string;
};

export default function ShareButton({ contentId, contentText, iconColor }: ShareButtonProps) {
  const t = useTranslation();
  const { colorScheme } = useColorScheme();
  const [sharing, setSharing] = useState(false);
  const pendingShareKeyRef = useRef<{ contentId: string; key: string } | null>(null);
  const disabled = !contentId?.trim() || sharing;
  const activityColor = colorScheme === 'dark' ? '#8b98a5' : '#536471';

  async function copyLink(url: string) {
    try {
      const copied = await Clipboard.setStringAsync(url);
      if (copied === false) {
        throw new Error(t('feed.share.copyUnavailable'));
      }
      Alert.alert(t('feed.share.linkCopied'), t('feed.share.linkCopiedDescription'));
    } catch (cause) {
      Alert.alert(
        t('feed.share.copyFailed'),
        cause instanceof Error ? cause.message : t('feed.share.copyFallback'),
      );
    }
  }

  async function openNativeShare(message: string) {
    try {
      await Share.share({ message, title: t('feed.share.title') });
    } catch (cause) {
      Alert.alert(
        t('feed.share.failed'),
        cause instanceof Error ? cause.message : t('feed.share.nativeFailed'),
      );
    }
  }

  async function handlePress() {
    if (!contentId?.trim() || sharing) return;

    setSharing(true);
    try {
      const normalizedContentId = contentId.trim();
      const pending = pendingShareKeyRef.current;
      const idempotencyKey = pending?.contentId === normalizedContentId
        ? pending.key
        : createIdempotencyKey();
      pendingShareKeyRef.current = { contentId: normalizedContentId, key: idempotencyKey };
      const result = await createContentShareLink(normalizedContentId, idempotencyKey);
      if (!result.ok) {
        const status = result.status;
        const ambiguous = status === undefined || status === 408 || status === 429 ||
          status >= 500 || (status >= 200 && status < 300);
        if (!ambiguous) pendingShareKeyRef.current = null;
        Alert.alert(
          result.status === 401 ? t('feed.share.signIn') : t('feed.share.failed'),
          result.message || t('feed.share.createLinkFailed'),
        );
        return;
      }
      pendingShareKeyRef.current = null;

      const preview = contentText?.trim();
      const message = preview
        ? preview + '\n\n' + result.url
        : 'Check out this post on LuckRead:\n' + result.url;

      if (Platform.OS === 'ios') {
        ActionSheetIOS.showActionSheetWithOptions(
          {
            options: [t('feed.share.copyLink'), t('feed.share.moreOptions'), t('feed.share.cancel')],
            cancelButtonIndex: 2,
            userInterfaceStyle: colorScheme === 'dark' ? 'dark' : 'light',
          },
          (buttonIndex) => {
            if (buttonIndex === 0) void copyLink(result.url);
            if (buttonIndex === 1) void openNativeShare(message);
          },
        );
      } else {
        Alert.alert(t('feed.share.post'), t('feed.share.choose'), [
          { text: t('feed.share.cancel'), style: 'cancel' },
          { text: t('feed.share.copyLink'), onPress: () => { void copyLink(result.url); } },
          { text: t('feed.share.moreOptions'), onPress: () => { void openNativeShare(message); } },
        ]);
      }
    } catch (cause) {
      Alert.alert(
        t('feed.share.failed'),
        cause instanceof Error ? cause.message : t('feed.share.createLinkFailed'),
      );
    } finally {
      setSharing(false);
    }
  }

  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={t('feed.share.accessibility')}
      accessibilityState={{ disabled }}
      className="flex-row items-center gap-1.5"
      disabled={disabled}
      onPress={() => void handlePress()}
      activeOpacity={0.7}
    >
      {sharing
        ? <ActivityIndicator size="small" color={activityColor} />
        : <Feather name="share" size={18} color={iconColor} />}
    </TouchableOpacity>
  );
}
