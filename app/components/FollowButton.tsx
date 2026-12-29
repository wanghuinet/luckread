import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert } from 'react-native';
import { useColorScheme } from 'nativewind';
import { useAuthStore } from '~/store/auth-store';
import { Button } from '~/components/ui/button';
import { Text } from '~/components/ui/text';
import { useTranslation } from '~/lib/i18n/use-translation';
import {
  getUserFollowSnapshot,
  resolveUserProfileId,
  useUserFollow,
} from '~/lib/user-follow-state';

type FollowButtonProps = {
  targetUserId?: string;
  targetUsername?: string;
};

export default function FollowButton({ targetUserId, targetUsername }: FollowButtonProps) {
  const t = useTranslation();
  const { colorScheme } = useColorScheme();
  const viewerId = useAuthStore((state) => state.user?.id ?? null);
  const [resolvedTargetId, setResolvedTargetId] = useState(targetUserId?.trim() ?? '');
  const [resolvingProfile, setResolvingProfile] = useState(!targetUserId?.trim());
  const [profileResolutionError, setProfileResolutionError] = useState('');
  const [retrying, setRetrying] = useState(false);
  const {
    following,
    loaded,
    loading,
    pending,
    error,
    refreshStatus,
    toggleFollow,
  } = useUserFollow(resolvedTargetId || undefined);

  const resolveTarget = useCallback(async (): Promise<{ id: string | null; status?: number; message?: string }> => {
    const directId = targetUserId?.trim();
    if (directId) {
      setResolvedTargetId(directId);
      setProfileResolutionError('');
      setResolvingProfile(false);
      return { id: directId };
    }

    setResolvedTargetId('');
    setResolvingProfile(true);
    setProfileResolutionError('');
    const result = await resolveUserProfileId(targetUsername);
    setResolvingProfile(false);
    if (result.id) {
      setResolvedTargetId(result.id);
      setProfileResolutionError('');
      return result;
    }

    setProfileResolutionError(result.message ?? 'Could not resolve this LuckRead profile.');
    return result;
  }, [targetUserId, targetUsername]);

  useEffect(() => {
    void resolveTarget();
  }, [resolveTarget]);

  const dark = colorScheme === 'dark';
  const noTargetInput = !targetUserId?.trim() && !targetUsername?.trim();
  const disabled = noTargetInput || resolvingProfile || loading || pending || retrying;
  const label = resolvingProfile || loading || retrying
    ? t('feed.follow.loading')
    : pending
      ? t('feed.follow.saving')
      : profileResolutionError || !loaded
        ? t('feed.follow.retry')
        : following
          ? t('feed.follow.following')
           : t('feed.follow.follow');

  async function handlePress() {
    if (noTargetInput || resolvingProfile || loading || pending || retrying) return;

    if (profileResolutionError || !resolvedTargetId) {
      setRetrying(true);
      const result = await resolveTarget();
      setRetrying(false);
      if (!result.id) {
        Alert.alert(
          result.status === 404 ? t('feed.follow.profileNotFound') : t('feed.follow.loadFailed'),
          result.message || t('feed.common.tryAgain'),
        );
      }
      return;
    }

    if (!loaded) {
      setRetrying(true);
      await refreshStatus();
      setRetrying(false);
      const latest = getUserFollowSnapshot(resolvedTargetId, viewerId);
      if (!latest.loaded && latest.error) {
        Alert.alert(t('feed.follow.statusFailed'), latest.error);
      }
      return;
    }

    const result = await toggleFollow();
    if (!result.ok) {
      Alert.alert(
        result.status === 401 ? t('feed.follow.signIn') : t('feed.follow.updateFailed'),
        result.message || error || t('feed.common.tryAgain'),
      );
    }
  }

  return (
    <Button
      variant={loaded && following ? 'outline' : 'default'}
      size="default"
      accessibilityRole="button"
      accessibilityLabel={
        resolvingProfile || loading || retrying
          ? t('feed.follow.loadingA11y')
          : pending
            ? t('feed.follow.savingA11y')
            : profileResolutionError || !loaded
              ? t('feed.follow.retryA11y')
              : following
                ? t('feed.follow.unfollow')
                 : t('feed.follow.followA11y')
      }
      accessibilityHint={
        profileResolutionError || !loaded
          ? t('feed.follow.retryHint')
          : following
            ? t('feed.follow.unfollowHint')
             : t('feed.follow.followHint')
      }
      accessibilityState={{ disabled, selected: loaded && following }}
      disabled={disabled}
      onPress={() => void handlePress()}
      className={
        loaded && following
          ? 'min-w-[104px] items-center rounded-full border border-neutral-300 bg-transparent px-5 py-2 dark:border-neutral-600'
          : 'min-w-[104px] items-center rounded-full bg-black px-5 py-2 dark:bg-white'
      }
    >
      {resolvingProfile || loading || retrying || pending ? (
        <ActivityIndicator
          size="small"
          color={dark && loaded && following ? '#e7e9ea' : dark ? '#000000' : loaded && following ? '#0f1419' : '#ffffff'}
        />
      ) : (
        <Text
          className={
            loaded && following
              ? 'font-bold text-black dark:text-white'
              : 'font-bold text-white dark:text-black'
          }
        >
          {label}
        </Text>
      )}
    </Button>
  );
}
