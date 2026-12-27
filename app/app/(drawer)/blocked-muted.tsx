import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  Pressable,
  RefreshControl,
  Text,
  View,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useColorScheme } from 'nativewind';

import { getApiErrorMessage } from '~/lib/api-client';
import {
  resolvePublicProfileById,
  unwrapApiData,
  type ApiPublicProfile,
} from '~/lib/content-adapter';
import {
  fetchManagedRelationshipsPage,
  type ManagedRelationshipKind,
} from '~/lib/block-mute-management-api';
import { unblockUser, unmuteUser } from '~/lib/social-screen-api';
import { useAuthStore } from '~/store/auth-store';
import { useTranslation } from '~/lib/i18n/use-translation';

type RelationItem = {
  relationshipId: string;
  targetUserId: string;
  createdAt: string;
};

type RelationPage = {
  items: RelationItem[];
  nextCursor: string | null;
  hasMore: boolean;
};

type RelationRow = {
  relation: RelationItem;
  profile: ApiPublicProfile | null;
};

const PRIMARY = '#1d9bf0';

export default function BlockedMutedScreen() {
  const t = useTranslation();
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const router = useRouter();
  const authStatus = useAuthStore((state) => state.status);
  const authUser = useAuthStore((state) => state.user);
  const accountId = authUser?.id ?? null;
  const authUserRef = useRef(authUser);
  authUserRef.current = authUser;
  const accountIdRef = useRef(accountId);
  accountIdRef.current = accountId;
  const [kind, setKind] = useState<ManagedRelationshipKind>('blocks');
  const [rows, setRows] = useState<RelationRow[]>([]);
  const [loadedAccountId, setLoadedAccountId] = useState<string | null>(null);
  const loadedAccountIdRef = useRef<string | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [pendingTargetId, setPendingTargetId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const requestRef = useRef<AbortController | null>(null);

  const loadPage = useCallback(async (nextCursor: string | null, append: boolean, pullRefresh = false) => {
    if (authStatus !== 'authenticated' || !accountId) {
      setRows([]);
      loadedAccountIdRef.current = null;
      setLoadedAccountId(null);
      setCursor(null);
      setHasMore(false);
      setLoading(false);
      setLoadingMore(false);
      setRefreshing(false);
      return;
    }

    if (append && requestRef.current) return;
    if (append && loadedAccountIdRef.current !== accountId) return;
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    if (append) {
      setLoadingMore(true);
    } else {
      setLoading(true);
      setLoadingMore(false);
    }
    setError('');
    setRefreshing(pullRefresh);

    try {
      const result = await fetchManagedRelationshipsPage(kind, {
        cursor: nextCursor,
        limit: 20,
        signal: controller.signal,
        expectedAccountId: accountId,
      });
      if (result.response.status === 401) {
        if (!controller.signal.aborted && accountIdRef.current === accountId && authUserRef.current === authUser) {
          router.replace(('/login?returnTo=' + encodeURIComponent('/blocked-muted')) as never);
        }
        return;
      }
      const page = result.response.ok ? unwrapApiData<RelationPage>(result.data) : null;
      if (!result.response.ok || !page || !Array.isArray(page.items) ||
          typeof page.hasMore !== 'boolean' ||
          (page.nextCursor !== null && typeof page.nextCursor !== 'string')) {
        throw new Error(getApiErrorMessage(result.data, t('blockedMuted.loadError'), result.response.status));
      }

      const resolved = await Promise.all(page.items.map(async (relation): Promise<RelationRow> => {
        const profile = await resolvePublicProfileById(relation.targetUserId, controller.signal);
        return { relation, profile };
      }));
      if (controller.signal.aborted || accountIdRef.current !== accountId || authUserRef.current !== authUser) return;

      loadedAccountIdRef.current = accountId;
      setLoadedAccountId(accountId);
      setRows((current) => {
        if (!append) return resolved;
        const known = new Set(current.map((row) => row.relation.relationshipId));
        return [...current, ...resolved.filter((row) => !known.has(row.relation.relationshipId))];
      });
      setCursor(page.nextCursor || null);
      setHasMore(page.hasMore);
    } catch (cause) {
      if (!controller.signal.aborted && accountIdRef.current === accountId && authUserRef.current === authUser) {
        setError(cause instanceof Error ? cause.message : t('blockedMuted.loadError'));
      }
    } finally {
      if (requestRef.current === controller) requestRef.current = null;
      if (!controller.signal.aborted && accountIdRef.current === accountId && authUserRef.current === authUser) {
        setLoading(false);
        setLoadingMore(false);
        setRefreshing(false);
      }
    }
  }, [accountId, authStatus, authUser, kind, router, t]);

  useEffect(() => {
    setRows([]);
    loadedAccountIdRef.current = null;
    setLoadedAccountId(null);
    setCursor(null);
    setHasMore(false);
    setLoadingMore(false);
    setRefreshing(false);
    setPendingTargetId(null);
    setError('');
    void loadPage(null, false);
    return () => requestRef.current?.abort();
  }, [accountId, loadPage]);

  const confirmRemove = useCallback((row: RelationRow) => {
    if (pendingTargetId) return;
    const targetId = row.relation.targetUserId;
    const operationAccountId = accountId;
    const operationUser = authUser;
    const name = row.profile?.displayName?.trim() || row.profile?.username || t('common.user');
    const isBlock = kind === 'blocks';

    Alert.alert(
      isBlock ? t('blockedMuted.unblock') : t('blockedMuted.unmute'),
      isBlock ? t('blockedMuted.confirmUnblock').replace('{name}', name) : t('blockedMuted.confirmUnmute').replace('{name}', name),
      [
        { text: t('blockedMuted.cancel'), style: 'cancel' },
        {
          text: isBlock ? t('blockedMuted.unblock') : t('blockedMuted.unmute'),
          onPress: () => {
            void (async () => {
              setPendingTargetId(targetId);
              setError('');
              try {
                if (!operationAccountId || accountIdRef.current !== operationAccountId || authUserRef.current !== operationUser) return;
                const result = isBlock ? await unblockUser(targetId, operationAccountId) : await unmuteUser(targetId, operationAccountId);
                if (accountIdRef.current !== operationAccountId || authUserRef.current !== operationUser) return;
                if (result.response.status === 401) {
                  router.replace(('/login?returnTo=' + encodeURIComponent('/blocked-muted')) as never);
                  return;
                }
                if (!result.response.ok) {
                  throw new Error(result.error?.message || getApiErrorMessage(
                    result.data,
                    isBlock ? t('blockedMuted.unblockError') : t('blockedMuted.unmuteError'),
                    result.response.status,
                  ));
                }
                setRows((current) => current.filter((item) => item.relation.targetUserId !== targetId));
              } catch (cause) {
                if (accountIdRef.current === operationAccountId && authUserRef.current === operationUser) {
                  setError(cause instanceof Error ? cause.message : t('blockedMuted.operationFailed'));
                }
              } finally {
                if (accountIdRef.current === operationAccountId && authUserRef.current === operationUser) setPendingTargetId(null);
              }
            })();
          },
        },
      ],
    );
  }, [accountId, authUser, kind, pendingTargetId, router, t]);

  if (authStatus === 'loading') {
    return (
      <View className="flex-1 items-center justify-center bg-white dark:bg-black">
        <ActivityIndicator color={PRIMARY} />
      </View>
    );
  }

  if (authStatus !== 'authenticated') {
    return (
      <View className="flex-1 items-center justify-center bg-white px-6 dark:bg-black">
        <StatusBar style={isDark ? 'light' : 'dark'} />
        <Feather name="shield" size={36} color={PRIMARY} />
        <Text className="mt-4 text-lg font-bold text-neutral-900 dark:text-white">{t('blockedMuted.signInTitle')}</Text>
        <Text className="mt-2 text-center text-sm text-neutral-500">{t('blockedMuted.signInDescription')}</Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push(('/login?returnTo=' + encodeURIComponent('/blocked-muted')) as never)}
          className="mt-5 rounded-full bg-sky-500 px-6 py-3"
        >
          <Text className="font-bold text-white">{t('common.signIn')}</Text>
        </Pressable>
      </View>
    );
  }

  const accountDataReady = loadedAccountId === accountId;
  const visibleRows = accountDataReady ? rows : [];
  const visibleHasMore = accountDataReady && hasMore;
  const visibleCursor = accountDataReady ? cursor : null;

  return (
    <View className="flex-1 bg-white dark:bg-black">
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <View className="flex-row items-center border-b border-neutral-100 px-4 py-3 dark:border-neutral-800">
        <Pressable accessibilityRole="button" accessibilityLabel={t('common.back')} onPress={() => router.back()} className="mr-4 rounded-full p-1">
          <Feather name="arrow-left" size={23} color="#6b7280" />
        </Pressable>
        <Text className="text-xl font-bold text-neutral-900 dark:text-white">{t('blockedMuted.title')}</Text>
      </View>

      <View className="flex-row border-b border-neutral-100 px-4 dark:border-neutral-800">
        {([
          { value: 'blocks' as const, label: t('blockedMuted.blocked') },
          { value: 'mutes' as const, label: t('blockedMuted.muted') },
        ]).map((tab) => {
          const selected = kind === tab.value;
          return (
            <Pressable
              key={tab.value}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              onPress={() => setKind(tab.value)}
              className="min-h-12 flex-1 items-center justify-center"
            >
              <Text className={selected ? 'font-bold text-neutral-900 dark:text-white' : 'font-semibold text-neutral-500'}>
                {tab.label}
              </Text>
              {selected ? <View className="absolute bottom-0 h-[3px] w-16 rounded-full bg-sky-500" /> : null}
            </Pressable>
          );
        })}
      </View>

      {error ? (
        <View className="flex-row items-center px-4 py-3">
          <Text accessibilityRole="alert" className="mr-3 flex-1 text-sm text-rose-600">{error}</Text>
          <Pressable accessibilityRole="button" onPress={() => void loadPage(null, false)} disabled={loading}>
            <Text className="font-bold text-sky-600">{t('common.retry')}</Text>
          </Pressable>
        </View>
      ) : null}

      <FlatList
        data={visibleRows}
        keyExtractor={(item) => item.relation.relationshipId}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void loadPage(null, false, true)} />}
        renderItem={({ item }) => {
          const name = item.profile?.displayName?.trim() || item.profile?.username || t('common.user');
          const username = item.profile?.username || item.relation.targetUserId;
          const working = pendingTargetId === item.relation.targetUserId;
          return (
            <View className="flex-row items-center border-b border-neutral-100 px-4 py-3 dark:border-neutral-800">
              {item.profile?.avatar ? (
                <Image source={{ uri: item.profile.avatar }} className="h-11 w-11 rounded-full bg-neutral-200 dark:bg-neutral-800" />
              ) : (
                <View className="h-11 w-11 items-center justify-center rounded-full bg-neutral-200 dark:bg-neutral-800">
                  <Feather name="user" size={21} color="#6b7280" />
                </View>
              )}
              <View className="ml-3 flex-1">
                <Text numberOfLines={1} className="font-bold text-neutral-900 dark:text-white">{name}</Text>
                <Text numberOfLines={1} className="mt-1 text-sm text-neutral-500">@{username}</Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={kind === 'blocks' ? t('blockedMuted.unblock') : t('blockedMuted.unmute')}
                disabled={pendingTargetId !== null}
                onPress={() => confirmRemove(item)}
                className={working ? 'rounded-full border border-neutral-300 px-3 py-2 opacity-50 dark:border-neutral-700' : 'rounded-full border border-neutral-300 px-3 py-2 dark:border-neutral-700'}
              >
                <Text className="text-sm font-bold text-sky-600">
                  {working ? t('blockedMuted.processing') : kind === 'blocks' ? t('blockedMuted.unblock') : t('blockedMuted.unmute')}
                </Text>
              </Pressable>
            </View>
          );
        }}
        ListEmptyComponent={(
          <View className="items-center px-8 py-14">
            {loading || (!accountDataReady && !error) ? <ActivityIndicator color={PRIMARY} /> : (
              <>
                <Feather name={kind === 'blocks' ? 'slash' : 'volume-x'} size={32} color="#9ca3af" />
                <Text className="mt-4 text-base font-semibold text-neutral-800 dark:text-neutral-100">
                  {error ? t('blockedMuted.unavailable') : kind === 'blocks' ? t('blockedMuted.emptyBlocked') : t('blockedMuted.emptyMuted')}
                </Text>
                <Text className="mt-2 text-center text-sm text-neutral-500">
                  {error ? t('bookmarks.networkRetryHint') : t('blockedMuted.emptyDescription')}
                </Text>
              </>
            )}
          </View>
        )}
        ListFooterComponent={loadingMore ? (
          <ActivityIndicator className="py-5" color={PRIMARY} />
        ) : visibleHasMore && visibleCursor ? (
          <Pressable accessibilityRole="button" onPress={() => void loadPage(visibleCursor, true)} disabled={loadingMore} className="items-center py-5">
            <Text className="font-bold text-sky-600">{t('common.loadMore')}</Text>
          </Pressable>
        ) : <View className="h-5" />}
        onEndReached={() => {
          if (visibleHasMore && visibleCursor && !loadingMore && !loading && !error) void loadPage(visibleCursor, true);
        }}
        onEndReachedThreshold={0.4}
      />
    </View>
  );
}
