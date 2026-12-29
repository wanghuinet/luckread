import { useState } from 'react';
import { ActivityIndicator, Alert, TouchableOpacity } from 'react-native';
import { useColorScheme } from 'nativewind';
import Save from '~/assets/svg/save.svg';
import { useContentBookmark } from '~/lib/content-bookmark-state';
import { useTranslation } from '~/lib/i18n/use-translation';

type BookmarkButtonProps = {
  contentId?: string;
  iconColor: string;
};

export default function BookmarkButton({ contentId, iconColor }: BookmarkButtonProps) {
  const t = useTranslation();
  const { colorScheme } = useColorScheme();
  const { bookmarked, loading, pending, loaded, error, refreshStatus, toggleBookmark } = useContentBookmark(contentId);
  const [retrying, setRetrying] = useState(false);
  const dark = colorScheme === 'dark';
  const disabled = !contentId?.trim() || loading || pending || retrying;
  const activeColor = '#1d9bf0';

  async function handlePress() {
    if (!contentId?.trim() || loading || pending || retrying) return;

    if (!loaded) {
      setRetrying(true);
      await refreshStatus();
      setRetrying(false);
      return;
    }

    const result = await toggleBookmark();
    if (!result.ok) {
      Alert.alert(
        result.status === 401 ? t('feed.bookmark.signIn') : t('feed.bookmark.failed'),
        result.message || error || t('feed.common.tryAgain'),
      );
    }
  }

  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={bookmarked ? t('feed.bookmark.remove') : t('feed.bookmark.add')}
      accessibilityState={{ disabled, selected: loaded && bookmarked }}
      disabled={disabled}
      onPress={() => void handlePress()}
      className="flex-row items-center gap-1.5"
    >
      {loading || retrying || pending ? (
        <ActivityIndicator size="small" color={dark ? '#8b98a5' : '#536471'} />
      ) : (
        <Save width={18} height={18} fill={bookmarked ? activeColor : iconColor} />
      )}
    </TouchableOpacity>
  );
}
