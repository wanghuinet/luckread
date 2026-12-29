import { Alert, Text, TouchableOpacity } from 'react-native';
import Repost from '~/assets/svg/repost.svg';
import { useContentRepost } from '~/lib/content-repost-state';
import { useTranslation } from '~/lib/i18n/use-translation';

type RepostButtonProps = {
  contentId?: string;
  initialCount?: number;
  initialReposted?: boolean;
  iconColor: string;
  textColor: string;
};

export default function RepostButton({
  contentId,
  initialCount,
  initialReposted,
  iconColor,
  textColor,
}: RepostButtonProps) {
  const t = useTranslation();
  const {
    reposted,
    repostCount,
    loading,
    pending,
    toggleRepost,
  } = useContentRepost(contentId, initialCount, initialReposted);

  const handlePress = async () => {
    if (!contentId || loading || pending) return;
    const result = await toggleRepost();
    if (result.ok) return;

    const title = result.status === 401
      ? t('feed.repost.signIn')
      : result.status === 403
        ? t('feed.repost.notAllowed')
        : result.status === 409
          ? t('feed.repost.updateConflict')
          : result.status === 429
            ? t('feed.repost.slowDown')
            : t('feed.repost.failed');
    Alert.alert(title, result.message || t('feed.common.tryAgain'));
  };

  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={reposted ? t('feed.repost.undo') : t('feed.repost.action')}
      accessibilityState={{ disabled: !contentId || loading || pending, selected: reposted }}
      className="flex-row items-center gap-1.5"
      disabled={!contentId || loading || pending}
      onPress={handlePress}
      activeOpacity={0.7}
    >
      <Repost width={18} height={18} fill={reposted ? '#00ba7c' : iconColor} />
      <Text className={textColor} style={reposted ? { color: '#00ba7c' } : undefined}>
        {repostCount ?? initialCount ?? 0}
      </Text>
    </TouchableOpacity>
  );
}
