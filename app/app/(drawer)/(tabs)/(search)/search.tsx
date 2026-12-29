import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as SecureStore from 'expo-secure-store';
import {
  ActivityIndicator,
  Image,
  Keyboard,
  Linking,
  Pressable,
  ScrollView,
  StatusBar,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useColorScheme } from 'nativewind';
import { useTabBarScroll } from '~/components/TabBarScroll';

import { getApiErrorMessage } from '~/lib/api-client';
import { fetchContentSearchPage, fetchDiscoveryTopics, fetchTrendingSearches, findPublicUserByUsername } from '~/lib/social-screen-api';
import { addSearchHistoryEntry, clearSearchHistory, readSearchHistory, removeSearchHistoryEntry } from '~/lib/search-history';
import { mapContentToFeedContent, readContentAuthor, readContentSocial, unwrapApiData, type ApiContentPage, type ApiContentRecord } from '~/lib/content-adapter';
import { FeedItem, type FeedContent } from '~/components/FeedItem';
import { readSessionToken } from '~/lib/secure-session';
import { useAuthStore } from '~/store/auth-store';
import { useTranslation } from '~/lib/i18n/use-translation';

type DiscoveryTopic = {
  topicId: string;
  name: string;
  displayName: string;
  contentCount: number;
  latestContentAt: string;
};

type DiscoveryPage = {
  items: DiscoveryTopic[];
  hasMore: boolean;
  nextCursor: string | null;
};

type TrendingSearch = {
  term: string;
  count: number;
  lastSeenAt: string;
};

type TrendingSearchPage = {
  items: TrendingSearch[];
};

type PublicUser = {
  id: string;
  username?: string;
  displayName?: string | null;
  bio?: string | null;
  avatar?: string | null;
};

const PRIMARY = '#1d9bf0';
const SEARCH_PAGE_SIZE = 20;

export default function Search() {
  const t = useTranslation();
  const contentRequestIdRef = useRef(0);
  const contentAbortRef = useRef<AbortController | null>(null);
  const userRequestIdRef = useRef(0);
  const userAbortRef = useRef<AbortController | null>(null);
  const topicsRequestIdRef = useRef(0);
  const topicsAbortRef = useRef<AbortController | null>(null);
  const trendingRequestIdRef = useRef(0);
  const trendingAbortRef = useRef<AbortController | null>(null);
  const historyRequestIdRef = useRef(0);
  const tabBarScroll = useTabBarScroll();
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const router = useRouter();
  const authStatus = useAuthStore((state) => state.status);
  const viewerId = useAuthStore((state) => state.user?.id ?? null);
  const searchViewerIdRef = useRef<string | null>(viewerId);
  searchViewerIdRef.current = viewerId;
  const historyScopeRef = useRef<string | null>(viewerId);
  historyScopeRef.current = viewerId;
  const [historyViewerId, setHistoryViewerId] = useState<string | null>(viewerId);
  const [recentSearches, setRecentSearches] = useState<string[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState('');
  const [trendingSearches, setTrendingSearches] = useState<TrendingSearch[]>([]);
  const [trendingLoading, setTrendingLoading] = useState(true);
  const [trendingError, setTrendingError] = useState('');
  const visibleRecentSearches = historyViewerId === viewerId ? recentSearches : [];
  const [contentInput, setContentInput] = useState('');
  const [contentResults, setContentResults] = useState<FeedContent[]>([]);
  const [contentCursor, setContentCursor] = useState<string | null>(null);
  const [contentHasMore, setContentHasMore] = useState(false);
  const [contentSearchSubmitted, setContentSearchSubmitted] = useState(false);
  const [contentBusy, setContentBusy] = useState(false);
  const [contentLoadingMore, setContentLoadingMore] = useState(false);
  const [contentError, setContentError] = useState('');
  const [usernameInput, setUsernameInput] = useState('');
  const [userResult, setUserResult] = useState<PublicUser | null>(null);
  const [userError, setUserError] = useState('');
  const [userBusy, setUserBusy] = useState(false);
  const [topics, setTopics] = useState<DiscoveryTopic[]>([]);
  const [topicsLoading, setTopicsLoading] = useState(true);
  const [topicsError, setTopicsError] = useState('');

  React.useLayoutEffect(() => {
    contentRequestIdRef.current += 1;
    contentAbortRef.current?.abort();
    contentAbortRef.current = null;
    userRequestIdRef.current += 1;
    userAbortRef.current?.abort();
    userAbortRef.current = null;
    setContentResults([]);
    setContentCursor(null);
    setContentHasMore(false);
    setContentBusy(false);
    setContentLoadingMore(false);
    setContentError('');
    setUserResult(null);
    setUserBusy(false);
    setUserError('');
    setContentSearchSubmitted(false);
  }, [viewerId]);

  useEffect(() => {
    const scope = viewerId;
    const requestId = ++historyRequestIdRef.current;
    let active = true;
    setHistoryViewerId(scope);
    setRecentSearches([]);
    setHistoryLoading(true);
    setHistoryError('');
    void readSearchHistory(SecureStore, viewerId).then((entries) => {
      if (active && requestId === historyRequestIdRef.current && historyScopeRef.current === scope) {
        setRecentSearches(entries);
      }
    }).finally(() => {
      if (active && requestId === historyRequestIdRef.current && historyScopeRef.current === scope) {
        setHistoryLoading(false);
      }
    });
    return () => { active = false; };
  }, [viewerId]);

  const rememberSearch = useCallback((query: string) => {
    const scope = viewerId;
    historyRequestIdRef.current += 1;
    void addSearchHistoryEntry(SecureStore, scope, query).then((entries) => {
      if (historyScopeRef.current !== scope) return;
      setHistoryViewerId(scope);
      setRecentSearches(entries);
      setHistoryLoading(false);
      setHistoryError('');
    }).catch(() => {
      if (historyScopeRef.current === scope) {
        setHistoryLoading(false);
        setHistoryError(t('search.historySaveFailed'));
      }
    });
  }, [viewerId]);

  const removeRecentSearch = useCallback(async (term: string) => {
    const scope = viewerId;
    historyRequestIdRef.current += 1;
    try {
      const entries = await removeSearchHistoryEntry(SecureStore, scope, term);
      if (historyScopeRef.current !== scope) return;
      setHistoryViewerId(scope);
      setRecentSearches(entries);
      setHistoryLoading(false);
      setHistoryError('');
    } catch {
      if (historyScopeRef.current === scope) {
        setHistoryLoading(false);
        setHistoryError(t('search.historyRemoveFailed'));
      }
    }
  }, [viewerId]);

  const clearRecentSearches = useCallback(async () => {
    const scope = viewerId;
    historyRequestIdRef.current += 1;
    try {
      const entries = await clearSearchHistory(SecureStore, scope);
      if (historyScopeRef.current !== scope) return;
      setHistoryViewerId(scope);
      setRecentSearches(entries);
      setHistoryLoading(false);
      setHistoryError('');
    } catch {
      if (historyScopeRef.current === scope) {
        setHistoryLoading(false);
        setHistoryError(t('search.historyClearFailed'));
      }
    }
  }, [viewerId]);

  const loadTrendingSearches = useCallback(async () => {
    const requestId = ++trendingRequestIdRef.current;
    trendingAbortRef.current?.abort();
    const controller = new AbortController();
    trendingAbortRef.current = controller;
    const isCurrent = () => requestId === trendingRequestIdRef.current && !controller.signal.aborted;
    setTrendingLoading(true);
    setTrendingError('');
    try {
      const result = await fetchTrendingSearches({ limit: 10, signal: controller.signal });
      if (!isCurrent()) return;
      if (!result.response.ok) {
        throw new Error(getApiErrorMessage(result.data, t('search.trendingLoadFailed'), result.response.status));
      }
      const page = unwrapApiData<TrendingSearchPage>(result.data);
      if (!page || !Array.isArray(page.items)) throw new Error(t('search.invalidTrendingResponse'));
      setTrendingSearches(page.items.filter((item): item is TrendingSearch =>
        Boolean(item && typeof item.term === 'string' && item.term.trim() &&
          typeof item.count === 'number' && Number.isSafeInteger(item.count) &&
          typeof item.lastSeenAt === 'string'),
      ).slice(0, 10));
    } catch (cause) {
      if (!isCurrent()) return;
      setTrendingError(cause instanceof Error ? cause.message : t('search.trendingLoadFailed'));
    } finally {
      if (isCurrent()) {
        setTrendingLoading(false);
        if (trendingAbortRef.current === controller) trendingAbortRef.current = null;
      }
    }
  }, []);

  const runContentSearch = useCallback(async (append = false, queryValue?: string) => {
    const query = (queryValue ?? contentInput).trim();
    Keyboard.dismiss();
    setContentSearchSubmitted(true);

    const requestId = ++contentRequestIdRef.current;
    const requestViewerId = viewerId;
    contentAbortRef.current?.abort();
    contentAbortRef.current = null;

    if (!query) {
      setContentResults([]);
      setContentCursor(null);
      setContentHasMore(false);
      setContentBusy(false);
      setContentLoadingMore(false);
      setContentError(t('search.enterSearchTerm'));
      return;
    }

    if (!append) rememberSearch(query);

    const controller = new AbortController();
    contentAbortRef.current = controller;
    const isCurrent = () => requestId === contentRequestIdRef.current && !controller.signal.aborted && searchViewerIdRef.current === requestViewerId;

    if (append) {
      setContentLoadingMore(true);
      setContentBusy(false);
    } else {
      setContentBusy(true);
      setContentLoadingMore(false);
      setContentResults([]);
      setContentCursor(null);
    }
    setContentError('');

    try {
      const result = await fetchContentSearchPage(query, {
        cursor: append ? contentCursor : null,
        limit: SEARCH_PAGE_SIZE,
        signal: controller.signal,
      });
      if (!isCurrent()) return;
      if (!result.response.ok) {
        throw new Error(getApiErrorMessage(result.data, t('search.searchUnavailable'), result.response.status));
      }
      const page = unwrapApiData<ApiContentPage>(result.data);
      if (!page || !Array.isArray(page.items)) {
        throw new Error(t('search.invalidSearchResponse'));
      }
      const sessionToken = await readSessionToken().catch(() => null);
      if (!isCurrent()) return;
      const mapped = await Promise.all(
        page.items
          .filter((item): item is ApiContentRecord => Boolean(item && typeof item.id === 'string'))
          .map(async (item) => {
            // Search returns canonical metadata only. Do not dereference bodyRef or
            // fetch media until search-serving visibility/entitlement checks exist.
            const [social, author] = await Promise.all([
              readContentSocial(item.id, controller.signal, requestViewerId ?? undefined),
              readContentAuthor(item),
            ]);
            return mapContentToFeedContent(item, undefined, social, author, sessionToken);
          }),
      );
      if (!isCurrent()) return;
      setContentResults((current) => {
        if (!append) return mapped;
        const known = new Set(current.map((item) => item.contentId));
        return [...current, ...mapped.filter((item) => !known.has(item.contentId))];
      });
      setContentCursor(page.nextCursor || null);
      setContentHasMore(page.hasMore === true);
    } catch (cause) {
      if (!isCurrent()) return;
      setContentError(cause instanceof Error ? cause.message : t('search.searchUnavailable'));
    } finally {
      if (isCurrent()) {
        setContentBusy(false);
        setContentLoadingMore(false);
        if (contentAbortRef.current === controller) contentAbortRef.current = null;
      }
    }
  }, [contentCursor, contentInput, rememberSearch, viewerId]);

  const loadTopics = useCallback(async () => {
    const requestId = ++topicsRequestIdRef.current;
    topicsAbortRef.current?.abort();
    const controller = new AbortController();
    topicsAbortRef.current = controller;
    const isCurrent = () => requestId === topicsRequestIdRef.current && !controller.signal.aborted;

    setTopicsLoading(true);
    setTopicsError('');
    try {
      const result = await fetchDiscoveryTopics(controller.signal);
      if (!isCurrent()) return;
      if (!result.response.ok) {
        throw new Error(getApiErrorMessage(result.data, t('search.topicsUnavailable'), result.response.status));
      }
      const page = unwrapApiData<DiscoveryPage>(result.data);
      if (!page || !Array.isArray(page.items)) {
        throw new Error(t('search.invalidTopicsResponse'));
      }
      setTopics(page.items);
    } catch (cause) {
      if (!isCurrent()) return;
      setTopicsError(cause instanceof Error ? cause.message : t('search.topicsUnavailable'));
    } finally {
      if (isCurrent()) {
        setTopicsLoading(false);
        if (topicsAbortRef.current === controller) topicsAbortRef.current = null;
      }
    }
  }, []);

  useEffect(() => {
    void loadTopics();
  }, [loadTopics]);

  useEffect(() => {
    void loadTrendingSearches();
  }, [loadTrendingSearches]);

  useEffect(() => {
    return () => {
      contentRequestIdRef.current += 1;
      contentAbortRef.current?.abort();
      userRequestIdRef.current += 1;
      userAbortRef.current?.abort();
      topicsRequestIdRef.current += 1;
      topicsAbortRef.current?.abort();
      trendingRequestIdRef.current += 1;
      trendingAbortRef.current?.abort();
    };
  }, []);

  const findUser = useCallback(async () => {
    const username = usernameInput.trim().replace(/^@/, '');
    Keyboard.dismiss();

    const requestId = ++userRequestIdRef.current;
    const requestViewerId = viewerId;
    userAbortRef.current?.abort();
    userAbortRef.current = null;
    setUserResult(null);
    setUserError('');
    if (!username) {
      setUserBusy(false);
      setUserError(t('search.usernameRequired'));
      return;
    }

    const controller = new AbortController();
    userAbortRef.current = controller;
    const isCurrent = () => requestId === userRequestIdRef.current && !controller.signal.aborted && searchViewerIdRef.current === requestViewerId;

    setUserBusy(true);
    try {
      // Keep username lookup separate from public-content search results.
      const result = await findPublicUserByUsername(username, controller.signal);
      if (!isCurrent()) return;
      if (!result.response.ok) {
        if (result.response.status === 404) {
          throw new Error(t('search.userNotFound'));
        }
        throw new Error(getApiErrorMessage(result.data, t('search.userLookupUnavailable'), result.response.status));
      }
      const profile = unwrapApiData<PublicUser>(result.data);
      if (!profile?.id) throw new Error(t('search.invalidUserResponse'));
      setUserResult(profile);
    } catch (cause) {
      if (!isCurrent()) return;
      setUserError(cause instanceof Error ? cause.message : t('search.userLookupUnavailable'));
    } finally {
      if (isCurrent()) {
        setUserBusy(false);
        if (userAbortRef.current === controller) userAbortRef.current = null;
      }
    }
  }, [usernameInput, viewerId]);

  const openTopic = useCallback(async (topic: DiscoveryTopic) => {
    const name = topic.name?.trim();
    if (!name) return;
    const url = 'https://luckread.com/topics/' + encodeURIComponent(name);
    try {
      await Linking.openURL(url);
    } catch {
      setTopicsError(t('search.openTopicFailed'));
    }
  }, []);

  const openProfile = useCallback((profile: PublicUser) => {
    const identifier = profile.username || profile.id;
    router.push(('/profile/' + encodeURIComponent(identifier)) as never);
  }, [router]);

  return (
    <View className="flex-1 bg-white dark:bg-black">
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: 28 }}
        onScroll={tabBarScroll.onScroll}
        scrollEventThrottle={tabBarScroll.scrollEventThrottle}
      >
        <View className="border-b border-neutral-100 px-4 py-4 dark:border-neutral-800">
          <Text className="text-xl font-bold text-neutral-900 dark:text-white">{t('search.title')}</Text>
          <Text className="mt-1 text-sm text-neutral-500">{t('search.description')}</Text>

          <Text className="mt-5 text-sm font-semibold text-neutral-800 dark:text-neutral-200">{t('search.publicContent')}</Text>
          <View className="mt-2 flex-row items-center rounded-full bg-neutral-100 px-4 dark:bg-neutral-900">
            <Feather name="search" size={18} color="#6b7280" />
            <TextInput
              accessibilityLabel={t('search.publicContent')}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
              onSubmitEditing={() => void runContentSearch(false)}
              value={contentInput}
              onChangeText={(value) => {
                setContentInput(value);
                if (!value.trim()) {
                  contentRequestIdRef.current += 1;
                  contentAbortRef.current?.abort();
                  setContentSearchSubmitted(false);
                  setContentBusy(false);
                  setContentLoadingMore(false);
                  setContentResults([]);
                  setContentCursor(null);
                  setContentHasMore(false);
                  setContentError('');
                }
              }}
              placeholder={t('search.contentPlaceholder')}
              placeholderTextColor="#9ca3af"
              className="ml-3 min-h-12 flex-1 text-base text-neutral-900 dark:text-white"
            />
            {contentInput.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('search.clearInput')}
                onPress={() => {
                  contentRequestIdRef.current += 1;
                  contentAbortRef.current?.abort();
                  setContentInput('');
                  setContentSearchSubmitted(false);
                  setContentBusy(false);
                  setContentLoadingMore(false);
                  setContentResults([]);
                  setContentCursor(null);
                  setContentHasMore(false);
                  setContentError('');
                }}
                className="ml-1 p-2"
              >
                <Feather name="x-circle" size={18} color="#9ca3af" />
              </Pressable>
            ) : null}
            <Pressable accessibilityRole="button" disabled={contentBusy} onPress={() => void runContentSearch(false)} className="ml-2 rounded-full bg-sky-500 px-4 py-2">
              {contentBusy ? <ActivityIndicator size="small" color="#fff" /> : <Text className="font-bold text-white">{t('common.search')}</Text>}
            </Pressable>
          </View>
          {!contentInput.trim() && !contentSearchSubmitted ? (
            <View className="mt-5">
              <View className="mb-5">
                <View className="flex-row items-center justify-between">
                  <Text className="text-sm font-semibold text-neutral-800 dark:text-neutral-200">{t('search.recent')}</Text>
                  {visibleRecentSearches.length > 0 ? (
                    <Pressable accessibilityRole="button" accessibilityLabel={t('common.clear')} onPress={() => { void clearRecentSearches(); }}>
                      <Text className="text-xs font-semibold text-sky-600">{t('common.clear')}</Text>
                    </Pressable>
                  ) : null}
                </View>
                {visibleRecentSearches.length > 0 ? (
                  <View className="mt-3 flex-row flex-wrap">
                    {visibleRecentSearches.map((term) => (
                      <View key={'recent-search-' + term} className="mb-2 mr-2 flex-row items-center rounded-full bg-neutral-100 pl-3 pr-1 dark:bg-neutral-900">
                        <Pressable accessibilityRole="button" accessibilityLabel={t('search.repeatSearch').replace('{term}', term)} onPress={() => { setContentInput(term); void runContentSearch(false, term); }} className="py-2">
                          <Text className="text-sm text-neutral-800 dark:text-neutral-200">{term}</Text>
                        </Pressable>
                        <Pressable accessibilityRole="button" accessibilityLabel={t('search.removeRecent').replace('{term}', term)} onPress={() => { void removeRecentSearch(term); }} className="ml-1 p-2">
                          <Feather name="x" size={13} color="#6b7280" />
                        </Pressable>
                      </View>
                    ))}
                  </View>
                ) : (
                  <Text className="mt-2 text-xs text-neutral-500">{historyLoading ? t('search.recentLoading') : viewerId ? t('search.recentAccountOnly') : t('search.recentDeviceOnly')}</Text>
                )}
                {historyError ? <Text accessibilityRole="alert" className="mt-2 text-xs text-red-600">{historyError}</Text> : null}
              </View>

              <View className="border-t border-neutral-100 pt-4 dark:border-neutral-800">
                <View className="flex-row items-center justify-between">
                  <Text className="text-sm font-semibold text-neutral-800 dark:text-neutral-200">{t('search.trending')}</Text>
                  <Pressable accessibilityRole="button" accessibilityLabel={t('search.refreshTrending')} onPress={() => { void loadTrendingSearches(); }} disabled={trendingLoading} className="p-1">
                    <Feather name="refresh-cw" size={16} color={PRIMARY} />
                  </Pressable>
                </View>
                <Text className="mt-1 text-xs text-neutral-500">{t('search.trendingDescription')}</Text>
                {trendingLoading ? <ActivityIndicator className="py-4" color={PRIMARY} /> : null}
                {!trendingLoading && trendingError ? (
                  <View className="mt-3 flex-row items-center justify-between">
                    <Text className="flex-1 text-xs text-red-600">{trendingError}</Text>
                    <Pressable accessibilityRole="button" onPress={() => { void loadTrendingSearches(); }}>
                      <Text className="ml-3 text-xs font-semibold text-sky-600">{t('common.retry')}</Text>
                    </Pressable>
                  </View>
                ) : null}
                {!trendingLoading && !trendingError && trendingSearches.length === 0 ? (
                  <Text className="py-4 text-xs text-neutral-500">{t('search.noTrending')}</Text>
                ) : null}
                {trendingSearches.map((item, index) => (
                  <Pressable
                    key={'trending-search-' + item.term}
                    accessibilityRole="button"
                    accessibilityLabel={t('search.searchTrendingTerm').replace('{term}', item.term)}
                    onPress={() => { setContentInput(item.term); void runContentSearch(false, item.term); }}
                    className="flex-row items-center border-b border-neutral-100 py-3 dark:border-neutral-800"
                  >
                    <Text className="w-7 text-sm font-bold text-neutral-400">{index + 1}</Text>
                    <Text className="flex-1 text-sm font-semibold text-neutral-800 dark:text-neutral-200">{item.term}</Text>
                    <Feather name="trending-up" size={16} color={PRIMARY} />
                  </Pressable>
                ))}
              </View>
            </View>
          ) : null}
          {contentError ? <Text accessibilityRole="alert" className="mt-3 text-sm text-red-600">{contentError}</Text> : null}
          {contentBusy ? <ActivityIndicator className="py-5" color={PRIMARY} /> : null}
          {contentSearchSubmitted && !contentBusy && !contentError && contentResults.length === 0 ? (
            <Text className="py-5 text-sm text-neutral-500">{t('search.noResults')}</Text>
          ) : null}
          {contentResults.map((item) => (
            <FeedItem
              key={item.contentId}
              itemData={item}
              onDeleted={(contentId) => setContentResults((current) => current.filter((result) => result.contentId !== contentId))}
              onPress={() => {
                if (item.contentId) router.push(('/post/' + encodeURIComponent(item.contentId)) as never);
              }}
            />
          ))}
          {contentHasMore && !contentBusy && contentResults.length > 0 ? (
            <Pressable accessibilityRole="button" disabled={contentLoadingMore} onPress={() => void runContentSearch(true)} className="items-center py-4">
              {contentLoadingMore ? <ActivityIndicator color={PRIMARY} /> : <Text className="font-semibold text-sky-600">{t('search.loadMore')}</Text>}
            </Pressable>
          ) : null}

          <View className="mt-5 border-t border-neutral-100 pt-5 dark:border-neutral-800">
            <Text className="text-sm font-semibold text-neutral-800 dark:text-neutral-200">{t('search.findUsername')}</Text>
          </View>
          <View className="mt-4 flex-row items-center rounded-full bg-neutral-100 px-4 dark:bg-neutral-900">
            <Feather name="search" size={18} color="#6b7280" />
            <TextInput
              accessibilityLabel={t('search.findUsername')}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="off"
              returnKeyType="search"
              onSubmitEditing={() => void findUser()}
              value={usernameInput}
              onChangeText={setUsernameInput}
              placeholder={t('search.usernamePlaceholder')}
              placeholderTextColor="#9ca3af"
              className="ml-3 min-h-12 flex-1 text-base text-neutral-900 dark:text-white"
            />
            <Pressable accessibilityRole="button" disabled={userBusy} onPress={() => void findUser()} className="ml-2 rounded-full bg-sky-500 px-4 py-2">
              {userBusy ? <ActivityIndicator size="small" color="#fff" /> : <Text className="font-bold text-white">{t('common.find')}</Text>}
            </Pressable>
          </View>
          {userError ? <Text accessibilityRole="alert" className="mt-3 text-sm text-red-600">{userError}</Text> : null}
          {userResult ? (
            <Pressable onPress={() => openProfile(userResult)} className="mt-4 flex-row items-center rounded-2xl border border-neutral-200 p-4 dark:border-neutral-800">
              {userResult.avatar ? (
                <Image source={{ uri: userResult.avatar }} className="h-12 w-12 rounded-full" />
              ) : (
                <View className="h-12 w-12 items-center justify-center rounded-full bg-neutral-200 dark:bg-neutral-700">
                  <Feather name="user" size={21} color="#6b7280" />
                </View>
              )}
              <View className="ml-3 flex-1">
                <Text className="font-bold text-neutral-900 dark:text-white">{userResult.displayName?.trim() || userResult.username || t('common.user')}</Text>
                <Text className="mt-1 text-sm text-neutral-500">@{userResult.username || userResult.id}</Text>
                {userResult.bio ? <Text numberOfLines={2} className="mt-1 text-sm text-neutral-600 dark:text-neutral-300">{userResult.bio}</Text> : null}
              </View>
              <Feather name="chevron-right" size={20} color="#9ca3af" />
            </Pressable>
          ) : null}
        </View>

        <View className="px-4 pt-5">
          <View className="mb-3 flex-row items-center justify-between">
            <Text className="text-lg font-bold text-neutral-900 dark:text-white">{t('search.topics')}</Text>
            <Pressable accessibilityRole="button" onPress={() => void loadTopics()} disabled={topicsLoading} className="p-1">
              <Feather name="refresh-cw" size={18} color={PRIMARY} />
            </Pressable>
          </View>
          <Text className="mb-4 text-sm text-neutral-500">{t('search.topicsDescription')}</Text>
          {topicsLoading ? <ActivityIndicator className="py-8" color={PRIMARY} /> : null}
          {!topicsLoading && topicsError ? (
            <View className="items-start rounded-2xl bg-neutral-50 p-4 dark:bg-neutral-900">
              <Text className="text-sm text-neutral-700 dark:text-neutral-200">{topicsError}</Text>
              <Pressable onPress={() => void loadTopics()} className="mt-3">
                <Text className="font-semibold text-sky-600">{t('common.retry')}</Text>
              </Pressable>
            </View>
          ) : null}
          {!topicsLoading && !topicsError && topics.length === 0 ? (
            <View className="items-center py-10">
              <Feather name="hash" size={28} color="#9ca3af" />
              <Text className="mt-3 text-sm text-neutral-500">{t('search.noTopics')}</Text>
            </View>
          ) : null}
          {topics.map((topic) => (
            <Pressable
              key={topic.topicId}
              accessibilityRole="button"
              onPress={() => void openTopic(topic)}
              className="flex-row items-center border-b border-neutral-100 py-4 dark:border-neutral-800"
            >
              <View className="h-11 w-11 items-center justify-center rounded-full bg-sky-50 dark:bg-sky-950/40">
                <Feather name="hash" size={20} color={PRIMARY} />
              </View>
              <View className="ml-3 flex-1">
                <Text className="font-bold text-neutral-900 dark:text-white">{topic.displayName || topic.name}</Text>
                <Text className="mt-1 text-sm text-neutral-500">{t('search.topicRecentCount').replace('{count}', String(topic.contentCount))}</Text>
              </View>
              <Feather name="chevron-right" size={20} color="#9ca3af" />
            </Pressable>
          ))}
        </View>
        {authStatus === 'anonymous' ? (
          <Pressable onPress={() => router.push('/login' as never)} className="mx-4 mt-6 rounded-full bg-sky-500 px-5 py-3">
            <Text className="text-center font-bold text-white">{t('search.moreFeaturesLogin')}</Text>
          </Pressable>
        ) : null}
      </ScrollView>
    </View>
  );
}
