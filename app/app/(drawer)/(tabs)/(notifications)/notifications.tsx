import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Pressable,
  RefreshControl,
  StatusBar,
  Text,
  View,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useColorScheme } from 'nativewind';
import { useTabBarScroll } from '~/components/TabBarScroll';

import { getApiErrorMessage } from '~/lib/api-client';
import { fetchNotificationById, fetchNotificationsPage, markAllNotificationsRead, markNotificationRead } from '~/lib/social-screen-api';
import { resolvePublicProfileById, unwrapApiData } from '~/lib/content-adapter';
import { useAuthStore } from '~/store/auth-store';
import { useTranslation } from '~/lib/i18n/use-translation';
import type { MessageKey } from '../../../../../packages/i18n/src';

type NotificationType = 'FOLLOW' | 'LIKE' | 'COMMENT' | 'REPLY' | 'MENTION';
type NotificationFilter = 'all' | 'mentions';

type SocialNotification = {
  id: string;
  type: NotificationType;
  actorUserId: string;
  targetType: 'user' | 'content' | 'comment';
  targetId: string;
  payload?: Record<string, unknown>;
  readAt: string | null;
  createdAt: string;
};

type NotificationPage = {
  items: SocialNotification[];
  unreadCount: number;
  nextCursor: string | null;
  hasMore: boolean;
};

type PublicUser = {
  id: string;
  username?: string;
  displayName?: string | null;
  avatar?: string | null;
};

const PRIMARY = '#1d9bf0';
const EMPTY_NOTIFICATIONS: SocialNotification[] = [];
const EMPTY_PUBLIC_PROFILES: Record<string, PublicUser> = {};

function messageFor(item: SocialNotification, t: (key: MessageKey) => string): string {
  switch (item.type) {
    case 'FOLLOW': return t('notifications.follow');
    case 'LIKE': return t('notifications.like');
    case 'COMMENT': return t('notifications.comment');
    case 'REPLY': return t('notifications.reply');
    case 'MENTION': return t('notifications.mention');
    default: return t('notifications.interacted');
  }
}

function formatTimestamp(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function resolveContentId(item: SocialNotification): string | null {
  if (item.targetType === 'content') return item.targetId;
  if (item.targetType === 'comment' && typeof item.payload?.contentId === 'string') {
    return item.payload.contentId.trim() || null;
  }
  return null;
}

export default function Notifications() {
  const t = useTranslation();
  const tabBarScroll = useTabBarScroll();
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const router = useRouter();
  const routeParams = useLocalSearchParams<{ notificationId?: string | string[] }>();
  const rawNotificationId = Array.isArray(routeParams.notificationId)
    ? routeParams.notificationId[0]
    : routeParams.notificationId;
  const deepLinkedNotificationId = typeof rawNotificationId === 'string' &&
    /^[A-Za-z0-9_-]{1,128}$/.test(rawNotificationId)
    ? rawNotificationId
    : null;
  const handledDeepLinkIdRef = useRef<string | null>(null);
  const authStatus = useAuthStore((state) => state.status);
  const viewerId = useAuthStore((state) => state.user?.id ?? null);
  const [items, setItems] = useState<SocialNotification[]>([]);
  const [actorProfiles, setActorProfiles] = useState<Record<string, PublicUser>>({});
  const [filter, setFilter] = useState<NotificationFilter>('all');
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [readAllBusy, setReadAllBusy] = useState(false);
  const [busyIds, setBusyIds] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState('');
  const [deepLinkRetryNonce, setDeepLinkRetryNonce] = useState(0);
  const [authRequired, setAuthRequired] = useState(false);
  const requestIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const requestedActorsRef = useRef(new Set<string>());
  const previousViewerIdRef = useRef<string | null>(viewerId);
  const viewerIdRef = useRef<string | null>(viewerId);
  useLayoutEffect(() => {
    viewerIdRef.current = viewerId;
  }, [viewerId]);
  const [dataViewerId, setDataViewerId] = useState<string | null>(viewerId);
  const isCurrentViewerData = dataViewerId === viewerId;
  const currentItems = isCurrentViewerData ? items : EMPTY_NOTIFICATIONS;
  const currentActorProfiles = isCurrentViewerData ? actorProfiles : EMPTY_PUBLIC_PROFILES;
  const currentUnreadCount = isCurrentViewerData ? unreadCount : 0;
  const currentReadAllBusy = isCurrentViewerData && readAllBusy;
  const currentHasMore = isCurrentViewerData && hasMore;
  const currentCursor = isCurrentViewerData ? cursor : null;
  const currentLoading = authStatus === 'loading'
    ? true
    : isCurrentViewerData ? loading : authStatus === 'authenticated' && Boolean(viewerId);
  const currentLoadingMore = isCurrentViewerData && loadingMore;
  const currentRefreshing = isCurrentViewerData && refreshing;
  const currentError = isCurrentViewerData ? error : '';
  const currentAuthRequired = authStatus === 'anonymous' ||
    (authStatus === 'authenticated' && !viewerId) ||
    (isCurrentViewerData && authRequired);

  const loadActorProfiles = useCallback(async (notifications: SocialNotification[], signal: AbortSignal) => {
    const requestViewerId = viewerId;
    const actorIds = Array.from(new Set(notifications.map((item) => item.actorUserId)))
      .filter((id) => id && !requestedActorsRef.current.has(id));
    actorIds.forEach((id) => requestedActorsRef.current.add(id));
    const results = await Promise.all(actorIds.map(async (id) => ({
      id,
      profile: await resolvePublicProfileById(id, signal),
    })));
    if (signal.aborted || viewerIdRef.current !== requestViewerId) {
      actorIds.forEach((id) => requestedActorsRef.current.delete(id));
      return;
    }
    setActorProfiles((current) => {
      const next = { ...current };
      // Key by the notification's actor ID, not the mapped Payload profile ID.
      for (const result of results) {
        if (result.profile?.id) next[result.id] = result.profile;
      }
      return next;
    });
    // Permit retry for profile lookups that failed transiently.
    results.forEach((result) => {
      if (!result.profile) requestedActorsRef.current.delete(result.id);
    });
  }, [viewerId]);

  const loadPage = useCallback(async (nextCursor: string | null, append: boolean) => {
    if (authStatus === 'loading') return;
    if (authStatus !== 'authenticated' || !viewerId) {
      setDataViewerId(viewerId);
      setAuthRequired(true);
      setItems([]);
      setActorProfiles({});
      setCursor(null);
      setHasMore(false);
      setUnreadCount(0);
      setLoading(false);
      setLoadingMore(false);
      setRefreshing(false);
      return;
    }

    const requestViewerId = viewerId;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const requestId = ++requestIdRef.current;
    if (append) setLoadingMore(true);
    else setLoading(true);
    setError('');

    try {
      const result = await fetchNotificationsPage({
        cursor: nextCursor,
        filter,
        signal: controller.signal,
        expectedAccountId: requestViewerId,
      });
      if (requestId !== requestIdRef.current || controller.signal.aborted || viewerIdRef.current !== requestViewerId) return;

      if (result.response.status === 401) {
        setDataViewerId(requestViewerId);
        setAuthRequired(true);
        setItems([]);
        setUnreadCount(0);
        setCursor(null);
        setHasMore(false);
        return;
      }

      const page = result.response.ok ? unwrapApiData<NotificationPage>(result.data) : null;
      if (!page || !Array.isArray(page.items)) {
        throw new Error(getApiErrorMessage(result.data, t('notifications.loadError'), result.response.status));
      }

      setDataViewerId(requestViewerId);
      setAuthRequired(false);
      setItems((current) => {
        if (!append) return page.items;
        const seen = new Set(current.map((item) => item.id));
        return [...current, ...page.items.filter((item) => !seen.has(item.id))];
      });
      setUnreadCount(Math.max(0, Number(page.unreadCount) || 0));
      setCursor(page.nextCursor || null);
      setHasMore(page.hasMore === true);
      void loadActorProfiles(page.items, controller.signal);
    } catch (cause) {
      if (requestId !== requestIdRef.current || controller.signal.aborted || viewerIdRef.current !== requestViewerId) return;
      setError(cause instanceof Error ? cause.message : t('notifications.loadError'));
    } finally {
      if (requestId === requestIdRef.current && !controller.signal.aborted && viewerIdRef.current === requestViewerId) {
        setLoading(false);
        setLoadingMore(false);
        setRefreshing(false);
        if (abortRef.current === controller) abortRef.current = null;
      }
    }
  }, [authStatus, filter, loadActorProfiles, viewerId]);

  useEffect(() => {
    if (previousViewerIdRef.current === viewerId) return;
    previousViewerIdRef.current = viewerId;
    requestIdRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    requestedActorsRef.current.clear();
    handledDeepLinkIdRef.current = null;
    setDataViewerId(viewerId);
    setItems([]);
    setActorProfiles({});
    setCursor(null);
    setHasMore(false);
    setUnreadCount(0);
    setLoading(authStatus === 'authenticated' && Boolean(viewerId));
    setLoadingMore(false);
    setRefreshing(false);
    setReadAllBusy(false);
    setBusyIds(new Set());
    setError('');
    setAuthRequired(authStatus !== 'authenticated' || !viewerId);
    setDeepLinkRetryNonce(0);
  }, [authStatus, viewerId]);

  useEffect(() => {
    if (authStatus !== 'loading') void loadPage(null, false);
    return () => {
      abortRef.current?.abort();
    };
  }, [authStatus, filter, loadPage]);

  const markRead = useCallback(async (item: SocialNotification) => {
    const requestViewerId = viewerId;
    if (!requestViewerId || viewerIdRef.current !== requestViewerId || item.readAt || busyIds.has(item.id)) return;
    setBusyIds((current) => new Set(current).add(item.id));
    setError('');
    try {
      const result = await markNotificationRead(item.id, requestViewerId);
      if (!result.response.ok) {
        throw new Error(getApiErrorMessage(result.data, t('notifications.markReadError'), result.response.status));
      }
      if (viewerIdRef.current !== requestViewerId) return;
      const readAt = new Date().toISOString();
      setItems((current) => current.map((candidate) =>
        candidate.id === item.id && !candidate.readAt ? { ...candidate, readAt } : candidate,
      ));
      setUnreadCount((count) => Math.max(0, count - 1));
    } catch (cause) {
      if (viewerIdRef.current !== requestViewerId) return;
      setError(cause instanceof Error ? cause.message : t('notifications.markReadError'));
    } finally {
      if (viewerIdRef.current === requestViewerId) {
        setBusyIds((current) => {
          const next = new Set(current);
          next.delete(item.id);
          return next;
        });
      }
    }
  }, [busyIds, viewerId]);

  const markAllRead = useCallback(async () => {
    const requestViewerId = viewerId;
    if (!requestViewerId || viewerIdRef.current !== requestViewerId || !isCurrentViewerData || unreadCount <= 0 || readAllBusy) return;
    setReadAllBusy(true);
    setError('');
    try {
      const result = await markAllNotificationsRead(requestViewerId);
      if (!result.response.ok) {
        throw new Error(getApiErrorMessage(result.data, t('notifications.markAllReadError'), result.response.status));
      }
      if (viewerIdRef.current !== requestViewerId) return;
      const readAt = new Date().toISOString();
      setItems((current) => current.map((item) => item.readAt ? item : { ...item, readAt }));
      setUnreadCount(0);
    } catch (cause) {
      if (viewerIdRef.current !== requestViewerId) return;
      setError(cause instanceof Error ? cause.message : t('notifications.markAllReadError'));
    } finally {
      if (viewerIdRef.current === requestViewerId) setReadAllBusy(false);
    }
  }, [isCurrentViewerData, readAllBusy, unreadCount, viewerId]);

  const filteredItems = useMemo(
    () => filter === 'mentions' ? currentItems.filter((item) => item.type === 'MENTION') : currentItems,
    [currentItems, filter],
  );

  const openNotification = useCallback((item: SocialNotification) => {
    if (!viewerId || viewerIdRef.current !== viewerId) return;
    void markRead(item);
    const contentId = resolveContentId(item);
    if (contentId) {
      router.push(('/post/' + encodeURIComponent(contentId)) as never);
      return;
    }
    const actor = currentActorProfiles[item.actorUserId];
    const actorRoute = actor?.username || actor?.id || item.actorUserId;
    if (actorRoute) {
      router.push(('/profile/' + encodeURIComponent(actorRoute)) as never);
    }
  }, [currentActorProfiles, markRead, router, viewerId]);

  useEffect(() => {
    const notificationId = deepLinkedNotificationId;
    if (authStatus !== 'authenticated' || !viewerId || !notificationId ||
        handledDeepLinkIdRef.current === notificationId) return;

    handledDeepLinkIdRef.current = notificationId;
    const requestViewerId = viewerId;
    const controller = new AbortController();
    let active = true;
    setError('');

    void (async () => {
      const result = await fetchNotificationById(notificationId, controller.signal, requestViewerId);
      if (!active || controller.signal.aborted || viewerIdRef.current !== requestViewerId) return;
      if (!result.response.ok) {
        throw new Error(getApiErrorMessage(result.data, t('notifications.openError'), result.response.status));
      }
      const page = unwrapApiData<NotificationPage>(result.data);
      const item = page?.items?.find((candidate) => candidate.id === notificationId);
      if (!item) {
        throw new Error(t('notifications.openUnavailable'));
      }

      setDataViewerId(requestViewerId);
      setItems((current) => current.some((candidate) => candidate.id === item.id)
        ? current.map((candidate) => candidate.id === item.id ? item : candidate)
        : [item, ...current]);
      void loadActorProfiles([item], controller.signal);
      openNotification(item);
    })().catch((cause) => {
      if (active && !controller.signal.aborted && viewerIdRef.current === requestViewerId) {
        handledDeepLinkIdRef.current = null;
        setError(cause instanceof Error ? cause.message : t('notifications.openError'));
      }
    });

    return () => {
      active = false;
      controller.abort();
    };
  }, [authStatus, deepLinkRetryNonce, deepLinkedNotificationId, loadActorProfiles, openNotification, viewerId]);

  const retryNotificationLoad = useCallback(() => {
    setError('');
    if (deepLinkedNotificationId) {
      handledDeepLinkIdRef.current = null;
      setDeepLinkRetryNonce((current) => current + 1);
      return;
    }
    void loadPage(null, false);
  }, [deepLinkedNotificationId, loadPage]);

  const renderItem = useCallback(({ item }: { item: SocialNotification }) => {
    const profile = currentActorProfiles[item.actorUserId];
    const displayName = profile?.displayName?.trim() || (profile?.username ? '@' + profile.username : '') ||
      (typeof item.payload?.handle === 'string' ? '@' + item.payload.handle.replace(/^@/, '') : '') ||
      t('common.user');
    const initial = displayName.slice(0, 1).toUpperCase() || 'L';
    const icon = item.type === 'FOLLOW' ? 'user-plus'
      : item.type === 'LIKE' ? 'heart'
        : item.type === 'MENTION' ? 'at-sign' : 'message-circle';
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={displayName + '，' + (item.readAt ? t('notifications.read') : t('notifications.unread')) + '，' + messageFor(item, t)}
        accessibilityHint={t('notifications.openHint')}
        onPress={() => openNotification(item)}
        className={'flex-row gap-3 border-b border-neutral-100 px-4 py-4 dark:border-neutral-800 ' + (item.readAt ? 'bg-white dark:bg-black' : 'bg-sky-50 dark:bg-sky-950/30')}
      >
        <View className="relative h-11 w-11 items-center justify-center">
          {profile?.avatar ? (
            <Image source={{ uri: profile.avatar }} className="h-11 w-11 rounded-full" />
          ) : (
            <View className="h-11 w-11 items-center justify-center rounded-full bg-neutral-200 dark:bg-neutral-700">
              <Text className="font-bold text-neutral-700 dark:text-neutral-100">{initial}</Text>
            </View>
          )}
          <View className="absolute -bottom-1 -right-1 h-6 w-6 items-center justify-center rounded-full border-2 border-white bg-sky-50 dark:border-black dark:bg-neutral-900">
            <Feather name={icon as 'user-plus' | 'heart' | 'at-sign' | 'message-circle'} size={12} color={PRIMARY} />
          </View>
        </View>
        <View className="flex-1">
          <View className="flex-row items-start gap-2">
            <Text className="flex-1 text-base leading-6 text-neutral-900 dark:text-neutral-100">
              <Text className="font-bold">{displayName}</Text>
              {' ' + messageFor(item, t)}
            </Text>
            {!item.readAt ? <View className="mt-2 h-2 w-2 rounded-full bg-sky-500" /> : null}
          </View>
          {typeof item.payload?.excerpt === 'string' && item.payload.excerpt.trim() ? (
            <Text numberOfLines={3} className="mt-1 text-sm text-neutral-600 dark:text-neutral-300">
              {item.payload.excerpt}
            </Text>
          ) : null}
          <Text className="mt-2 text-xs text-neutral-500">{formatTimestamp(item.createdAt)}</Text>
          {!item.readAt ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('notifications.markRead')}
              accessibilityHint={t('notifications.markReadHint')}
              accessibilityState={{ disabled: busyIds.has(item.id) }}
              className="mt-2 self-start rounded-full border border-neutral-300 px-3 py-1 dark:border-neutral-700"
              disabled={busyIds.has(item.id)}
              onPress={(event) => {
                event.stopPropagation();
                void markRead(item);
              }}
            >
              <Text className="text-xs font-semibold text-neutral-700 dark:text-neutral-200">
                {busyIds.has(item.id) ? t('notifications.working') : t('notifications.markRead')}
              </Text>
            </Pressable>
          ) : null}
        </View>
      </Pressable>
    );
  }, [busyIds, currentActorProfiles, markRead, openNotification, t]);

  const header = (
    <View className="bg-white dark:bg-black">
      <View className="flex-row items-center justify-between border-b border-neutral-100 px-4 py-3 dark:border-neutral-800">
        <Text className="text-xl font-bold text-neutral-900 dark:text-white">{t('notifications.title')}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('notifications.markAllRead')}
          accessibilityHint={t('notifications.markAllRead')}
          accessibilityState={{ disabled: currentUnreadCount === 0 || currentReadAllBusy }}
          disabled={currentUnreadCount === 0 || currentReadAllBusy}
          onPress={() => void markAllRead()}
          className="rounded-full px-3 py-2"
        >
          <Text className={'text-sm font-semibold ' + (currentUnreadCount === 0 ? 'text-neutral-400' : 'text-sky-600')}>
            {currentReadAllBusy ? t('notifications.working') : currentUnreadCount > 0 ? t('notifications.markAllRead') : t('notifications.allRead')}
          </Text>
        </Pressable>
      </View>
      <View className="flex-row border-b border-neutral-100 dark:border-neutral-800">
        {(['all', 'mentions'] as const).map((tab) => (
          <Pressable
            key={tab}
            accessibilityRole="tab"
            accessibilityState={{ selected: filter === tab }}
            onPress={() => setFilter(tab)}
            className="flex-1 items-center py-3"
          >
            <Text className={'font-semibold ' + (filter === tab ? 'text-neutral-900 dark:text-white' : 'text-neutral-500')}>
              {tab === 'all' ? t('notifications.all') : t('notifications.mentions')}
            </Text>
            {filter === tab ? <View className="mt-2 h-1 w-12 rounded-full bg-sky-500" /> : null}
          </Pressable>
        ))}
      </View>
      {currentError ? (
        <View className="flex-row items-center justify-between px-4 py-3">
          <Text className="mr-3 flex-1 text-sm text-red-600">{currentError}</Text>
          <Pressable onPress={retryNotificationLoad}>
            <Text className="font-semibold text-sky-600">{t('notifications.retry')}</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );

  if (currentAuthRequired) {
    return (
      <View className="flex-1 items-center justify-center bg-white px-6 dark:bg-black">
        <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
        <Feather name="bell" size={34} color={PRIMARY} />
        <Text className="mt-4 text-lg font-bold text-neutral-900 dark:text-white">{t('notifications.signInTitle')}</Text>
        <Text className="mt-2 text-center text-sm text-neutral-500">{t('notifications.signInDescription')}</Text>
        <Pressable onPress={() => router.push('/login' as never)} className="mt-5 rounded-full bg-sky-500 px-6 py-3">
          <Text className="font-bold text-white">{t('common.signIn')}</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View className="flex-1 bg-white dark:bg-black">
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
      <FlatList
        data={filteredItems}
        onScroll={tabBarScroll.onScroll}
        scrollEventThrottle={tabBarScroll.scrollEventThrottle}
        keyExtractor={(item) => item.id}
        renderItem={renderItem}
        ListHeaderComponent={header}
        ListEmptyComponent={(
          <View className="items-center px-6 py-14">
            {currentLoading ? <ActivityIndicator color={PRIMARY} /> : (
              <>
                <Feather name="bell" size={34} color="#9ca3af" />
                <Text className="mt-4 text-base font-semibold text-neutral-800 dark:text-neutral-100">
                  {currentError ? t('notifications.unavailable') : filter === 'mentions' ? t('notifications.noMentions') : t('notifications.empty')}
                </Text>
                <Text className="mt-2 text-center text-sm text-neutral-500">
                  {currentError ? t('notifications.networkHint') : t('notifications.emptyHint')}
                </Text>
                {currentError ? <Pressable onPress={retryNotificationLoad} className="mt-4 rounded-full border border-neutral-300 px-4 py-2"><Text className="font-semibold text-neutral-800 dark:text-neutral-100">{t('notifications.retry')}</Text></Pressable> : null}
              </>
            )}
          </View>
        )}
        ListFooterComponent={currentLoadingMore ? (
          <ActivityIndicator className="py-5" color={PRIMARY} />
        ) : currentHasMore ? (
          <Pressable onPress={() => void loadPage(currentCursor, true)} className="items-center py-5">
            <Text className="font-semibold text-sky-600">{t('common.loadMore')}</Text>
          </Pressable>
        ) : <View className="h-6" />}
        refreshControl={<RefreshControl refreshing={currentRefreshing} onRefresh={() => {
          setRefreshing(true);
          void loadPage(null, false);
        }} tintColor={PRIMARY} />}
      />
    </View>
  );
}
