import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  RefreshControl,
  Text,
  View,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useColorScheme } from 'nativewind';
import { getLocaleTag } from '~/lib/i18n/locale';
import { useTranslation } from '~/lib/i18n/use-translation';
import { useLocaleStore } from '~/lib/i18n/locale-store';

import { getApiErrorMessage } from '~/lib/api-client';
import { unwrapApiData } from '~/lib/content-adapter';
import {
  fetchMySubscriptionsPage,
  fetchSavedPaymentMethods,
  revokeSavedPaymentMethod,
  type SavedPaymentMethod,
  type MySubscription,
  type MySubscriptionPage,
  type SubscriptionStatus,
} from '~/lib/subscriptions-api';
import { useAuthStore } from '~/store/auth-store';

const PRIMARY = '#1d9bf0';
const EMPTY_SUBSCRIPTIONS: MySubscription[] = [];
const EMPTY_PAYMENT_METHODS: SavedPaymentMethod[] = [];

const STATUS_KEYS: Record<SubscriptionStatus, string> = {
  PENDING: 'subscriptions.statusPending',
  TRIALING: 'subscriptions.statusTrialing',
  ACTIVE: 'subscriptions.statusActive',
  PAST_DUE: 'subscriptions.statusPastDue',
  PAUSED: 'subscriptions.statusPaused',
  CANCELED: 'subscriptions.statusCanceled',
  EXPIRED: 'subscriptions.statusExpired',
};

const statusClasses: Record<SubscriptionStatus, string> = {
  PENDING: 'border-neutral-200 bg-neutral-50 text-neutral-700 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-300',
  TRIALING: 'border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-300',
  ACTIVE: 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300',
  PAST_DUE: 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300',
  PAUSED: 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300',
  CANCELED: 'border-neutral-200 bg-neutral-50 text-neutral-600 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-400',
  EXPIRED: 'border-neutral-200 bg-neutral-50 text-neutral-600 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-400',
};

const formatDate = (value: string | null | undefined, localeTag: string): string => {
  if (!value) return '—';
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toLocaleDateString(localeTag) : '—';
};

function isSubscriptionStatus(value: unknown): value is SubscriptionStatus {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(STATUS_KEYS, value);
}

function isSubscriptionRecord(value: unknown): value is MySubscription {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return typeof item.subscriptionId === 'string' && item.subscriptionId.length > 0 &&
    typeof item.subscriberId === 'string' &&
    typeof item.planId === 'string' && item.planId.length > 0 &&
    isSubscriptionStatus(item.status) &&
    typeof item.currentPeriodStart === 'string' &&
    typeof item.currentPeriodEnd === 'string' &&
    typeof item.etag === 'string' && item.etag.length > 0;
}

function SubscriptionCard({ item, onManage, t, localeTag }: { item: MySubscription; onManage: () => void; t: ReturnType<typeof useTranslation>; localeTag: string }) {
  return (
    <View className="mx-4 mb-3 rounded-2xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-950">
      <View className="flex-row items-start justify-between gap-3">
        <View className="min-w-0 flex-1">
          <Text className="text-xs font-bold uppercase tracking-wider text-neutral-500">{t('subscriptions.planId')}</Text>
          <Text selectable className="mt-1 text-base font-extrabold text-neutral-900 dark:text-white">
            {item.planId}
          </Text>
          {item.creatorId ? (
            <Text selectable className="mt-1 text-xs text-neutral-500">{t('subscriptions.creatorId')}{item.creatorId}</Text>
          ) : null}
        </View>
        <View className={'rounded-full border px-3 py-1 ' + statusClasses[item.status]}>
          <Text className="text-xs font-bold">{t(STATUS_KEYS[item.status] as Parameters<typeof t>[0])}</Text>
        </View>
      </View>

      <View className="mt-4 border-t border-neutral-100 pt-3 dark:border-neutral-800">
        <View className="flex-row items-start gap-3">
          <Feather name="calendar" size={16} color="#667085" />
          <View className="flex-1">
            <Text className="text-xs text-neutral-500">{t('subscriptions.currentPeriod')}</Text>
            <Text className="mt-1 text-sm font-semibold text-neutral-800 dark:text-neutral-200">
              {formatDate(item.currentPeriodStart, localeTag)} — {formatDate(item.currentPeriodEnd, localeTag)}
            </Text>
          </View>
        </View>
        <View className="mt-3 flex-row items-start gap-3">
          <Feather name="clock" size={16} color="#667085" />
          <View className="flex-1">
            <Text className="text-xs text-neutral-500">{t('subscriptions.createdAt')}</Text>
            <Text className="mt-1 text-sm text-neutral-700 dark:text-neutral-300">
              {formatDate(item.startedAt, localeTag)}
            </Text>
          </View>
        </View>
        {item.cancelAt ? (
          <View className="mt-3 flex-row items-start gap-3">
            <Feather name="calendar" size={16} color="#667085" />
            <View className="flex-1">
              <Text className="text-xs text-neutral-500">{t('subscriptions.cancelAt')}</Text>
              <Text className="mt-1 text-sm text-neutral-700 dark:text-neutral-300">
                {formatDate(item.cancelAt, localeTag)}
              </Text>
            </View>
          </View>
        ) : null}
      </View>

      <Text selectable className="mt-3 text-[11px] leading-4 text-neutral-400">
        {t('subscriptions.subscriptionId')}{item.subscriptionId}
      </Text>
      {item.status === 'ACTIVE' ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('subscriptions.manageSubscription')}
          onPress={onManage}
          className="mt-4 min-h-10 items-center justify-center rounded-full border border-sky-500 px-4 py-2"
        >
          <Text className="text-sm font-bold text-sky-600 dark:text-sky-400">{t('subscriptions.managePlan')}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export default function MySubscriptionsScreen() {
  const t = useTranslation();
  const locale = useLocaleStore((state) => state.locale);
  const localeTag = getLocaleTag(locale);
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const router = useRouter();
  const authStatus = useAuthStore((state) => state.status);
  const viewerId = useAuthStore((state) => state.user?.id ?? null);
  const viewerIdRef = useRef<string | null>(viewerId);
  const previousViewerIdRef = useRef<string | null>(viewerId);
  const [subscriptionDataViewerId, setSubscriptionDataViewerId] = useState<string | null>(viewerId);
  const [paymentMethodsViewerId, setPaymentMethodsViewerId] = useState<string | null>(viewerId);
  const [errorViewerId, setErrorViewerId] = useState<string | null>(null);
  const [items, setItems] = useState<MySubscription[]>([]);
  const [pageNumber, setPageNumber] = useState(1);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [authRequired, setAuthRequired] = useState(false);
  const [error, setError] = useState('');
  const [paymentMethods, setPaymentMethods] = useState<SavedPaymentMethod[]>([]);
  const [paymentMethodsLoading, setPaymentMethodsLoading] = useState(true);
  const [revokingPaymentMethodId, setRevokingPaymentMethodId] = useState<string | null>(null);
  const paymentMethodRequestRef = useRef<AbortController | null>(null);
  const paymentMethodIdempotencyKeys = useRef(new Map<string, string>());

  const isCurrentSubscriptionData = subscriptionDataViewerId === viewerId;
  const isCurrentPaymentMethodData = paymentMethodsViewerId === viewerId;
  const currentItems = isCurrentSubscriptionData ? items : EMPTY_SUBSCRIPTIONS;
  const currentPaymentMethods = isCurrentPaymentMethodData ? paymentMethods : EMPTY_PAYMENT_METHODS;
  const currentHasNextPage = isCurrentSubscriptionData && hasNextPage;
  const currentPageNumber = isCurrentSubscriptionData ? pageNumber : 1;
  const currentLoading = authStatus === 'loading' || (
    authStatus === 'authenticated' && Boolean(viewerId) &&
    (!isCurrentSubscriptionData || loading)
  );
  const currentLoadingMore = isCurrentSubscriptionData && loadingMore;
  const currentRefreshing = isCurrentSubscriptionData && refreshing;
  const currentPaymentMethodsLoading = authStatus === 'loading' || (
    authStatus === 'authenticated' && Boolean(viewerId) &&
    (!isCurrentPaymentMethodData || paymentMethodsLoading)
  );
  const currentError = errorViewerId === viewerId ? error : '';

  const requestRef = useRef<AbortController | null>(null);

  useLayoutEffect(() => {
    viewerIdRef.current = viewerId;
  }, [viewerId]);

  const openLogin = useCallback(() => {
    router.push(('/login?returnTo=' + encodeURIComponent('/subscriptions')) as never);
  }, [router]);

  const loadPage = useCallback(async (page: number, append: boolean, pullRefresh = false) => {
    if (authStatus === 'loading') return;
    if (authStatus !== 'authenticated' || !viewerId) {
      setAuthRequired(true);
      setSubscriptionDataViewerId(null);
      setItems([]);
      setLoading(false);
      setLoadingMore(false);
      setRefreshing(false);
      return;
    }

    const requestViewerId = viewerId;
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    const isCurrent = () => !controller.signal.aborted &&
      viewerIdRef.current === requestViewerId;
    if (append) setLoadingMore(true);
    else setLoading(true);
    if (pullRefresh) setRefreshing(true);
    setError('');

    try {
      const result = await fetchMySubscriptionsPage({ page, limit: 20, signal: controller.signal, expectedAccountId: requestViewerId });
      if (!isCurrent()) return;
      if (result.response.status === 401) {
        setAuthRequired(true);
        setSubscriptionDataViewerId(null);
        setItems([]);
        setHasNextPage(false);
        return;
      }
      if (!result.response.ok) {
        throw new Error(result.error?.message || getApiErrorMessage(
          result.data,
          t('subscriptions.errorLoadSubscriptions'),
          result.response.status,
        ));
      }
      const payload = unwrapApiData<MySubscriptionPage>(result.data);
      if (!payload || !Array.isArray(payload.docs) || typeof payload.hasNextPage !== 'boolean') {
        throw new Error(t('subscriptions.errorInvalidSubscriptionPage'));
      }
      if (!payload.docs.every(isSubscriptionRecord)) {
        throw new Error(t('subscriptions.errorInvalidSubscription'));
      }

      setItems((current) => {
        if (!append) return payload.docs;
        const known = new Set(current.map((item) => item.subscriptionId));
        return [...current, ...payload.docs.filter((item) => !known.has(item.subscriptionId))];
      });
      setPageNumber(Number.isSafeInteger(payload.page) && payload.page > 0 ? payload.page : page);
      setHasNextPage(payload.hasNextPage);
      setSubscriptionDataViewerId(requestViewerId);
      setErrorViewerId(null);
      setAuthRequired(false);
    } catch (cause) {
      if (isCurrent()) {
        setError(cause instanceof Error ? cause.message : t('subscriptions.errorLoadSubscriptions'));
        setErrorViewerId(requestViewerId);
      }
    } finally {
      if (requestRef.current === controller) requestRef.current = null;
      if (isCurrent()) {
        setLoading(false);
        setLoadingMore(false);
        setRefreshing(false);
      }
    }
  }, [authStatus, viewerId]);

  const loadPaymentMethods = useCallback(async () => {
    if (authStatus === 'loading') return;
    if (authStatus !== 'authenticated' || !viewerId) {
      setPaymentMethodsViewerId(null);
      setPaymentMethods([]);
      setPaymentMethodsLoading(false);
      return;
    }
    const requestViewerId = viewerId;
    paymentMethodRequestRef.current?.abort();
    const controller = new AbortController();
    paymentMethodRequestRef.current = controller;
    const isCurrent = () => !controller.signal.aborted &&
      viewerIdRef.current === requestViewerId;
    setPaymentMethodsLoading(true);
    try {
      const result = await fetchSavedPaymentMethods({ signal: controller.signal, expectedAccountId: requestViewerId });
      if (!isCurrent()) return;
      if (result.response.status === 401) {
        setAuthRequired(true);
        setPaymentMethodsViewerId(null);
        setPaymentMethods([]);
        return;
      }
      if (!result.response.ok) {
        throw new Error(result.error?.message || getApiErrorMessage(
          result.data,
          t('subscriptions.errorLoadPaymentMethods'),
          result.response.status,
        ));
      }
      const payload = unwrapApiData<{ docs: SavedPaymentMethod[] }>(result.data);
      if (!payload || !Array.isArray(payload.docs) || !payload.docs.every((item) =>
        item && typeof item.savedPaymentMethodId === 'string' &&
        /^spm_[A-Za-z0-9]{26}$/.test(item.savedPaymentMethodId) &&
        typeof item.paymentMethod === 'string' &&
        typeof item.status === 'string' &&
        ['ACTIVE', 'SETUP_PENDING', 'NO_RECURRING', 'REVOCATION_PENDING'].includes(item.status)
      )) {
        throw new Error(t('subscriptions.errorInvalidPaymentMethods'));
      }
      setPaymentMethods(payload.docs);
      setPaymentMethodsViewerId(requestViewerId);
      setErrorViewerId(null);
    } catch (cause) {
      if (isCurrent()) {
        setError(cause instanceof Error ? cause.message : t('subscriptions.errorLoadPaymentMethods'));
        setErrorViewerId(requestViewerId);
      }
    } finally {
      if (paymentMethodRequestRef.current === controller) paymentMethodRequestRef.current = null;
      if (isCurrent()) setPaymentMethodsLoading(false);
    }
  }, [authStatus, viewerId]);

  const confirmRevokePaymentMethod = useCallback((method: SavedPaymentMethod) => {
    const requestViewerId = viewerId;
    if (!requestViewerId || viewerIdRef.current !== requestViewerId ||
        !isCurrentPaymentMethodData || !currentPaymentMethods.some((candidate) =>
          candidate.savedPaymentMethodId === method.savedPaymentMethodId
        )) return;
    const label = method.brand
      ? method.brand + (method.last4 ? ' •••• ' + method.last4 : '')
      : t('subscriptions.paymentMethodFallback');
    Alert.alert(
      t('subscriptions.removePaymentMethodTitle'),
      t('subscriptions.removePaymentMethodMessage') + label,
      [
        { text: t('subscriptions.cancelRemove'), style: 'cancel' },
        {
          text: t('subscriptions.confirmRemove'),
          style: 'destructive',
          onPress: () => {
            if (viewerIdRef.current !== requestViewerId) return;
            setRevokingPaymentMethodId(method.savedPaymentMethodId);
            setError('');
            void (async () => {
              try {
                const idempotencyKey = paymentMethodIdempotencyKeys.current.get(method.savedPaymentMethodId) ??
                  'remove_' + method.savedPaymentMethodId;
                paymentMethodIdempotencyKeys.current.set(method.savedPaymentMethodId, idempotencyKey);
                let result = await revokeSavedPaymentMethod(method.savedPaymentMethodId, idempotencyKey, { expectedAccountId: requestViewerId });
                if (viewerIdRef.current !== requestViewerId) return;
                // The first response confirms the D1-04 MIT block. Replay the
                // same idempotent command once to perform provider-side revocation
                // in a separate request/write-budget window.
                const firstStage = result.response.status === 202
                  ? unwrapApiData<{ replayed?: boolean }>(result.data)
                  : null;
                if (result.response.status === 202 && firstStage?.replayed === false) {
                  result = await revokeSavedPaymentMethod(method.savedPaymentMethodId, idempotencyKey, { expectedAccountId: requestViewerId });
                  if (viewerIdRef.current !== requestViewerId) return;
                }
                if (!result.response.ok) {
                  throw new Error(result.error?.message || getApiErrorMessage(
                    result.data,
                    t('subscriptions.errorRemovePaymentMethod'),
                    result.response.status,
                  ));
                }
                await loadPaymentMethods();
                if (viewerIdRef.current !== requestViewerId) return;
                if (result.response.status === 202) {
                  Alert.alert(t('subscriptions.revocationPending'), t('subscriptions.revocationPendingMessage'));
                } else {
                  paymentMethodIdempotencyKeys.current.delete(method.savedPaymentMethodId);
                  Alert.alert(t('subscriptions.removed'), t('subscriptions.removedMessage'));
                }
              } catch (cause) {
                if (viewerIdRef.current !== requestViewerId) return;
                setError(cause instanceof Error ? cause.message : t('subscriptions.errorRemovePaymentMethod'));
                setErrorViewerId(requestViewerId);
                // The first request may already have committed the MIT block
                // even when the provider replay failed; refresh authoritative state.
                void loadPaymentMethods();
              } finally {
                if (viewerIdRef.current === requestViewerId) setRevokingPaymentMethodId(null);
              }
            })();
          },
        },
      ],
    );
  }, [currentPaymentMethods, isCurrentPaymentMethodData, loadPaymentMethods, viewerId]);

  useFocusEffect(useCallback(() => {
    if (previousViewerIdRef.current !== viewerId) {
      previousViewerIdRef.current = viewerId;
      requestRef.current?.abort();
      paymentMethodRequestRef.current?.abort();
      requestRef.current = null;
      paymentMethodRequestRef.current = null;
      paymentMethodIdempotencyKeys.current.clear();
      setSubscriptionDataViewerId(null);
      setPaymentMethodsViewerId(null);
      setItems([]);
      setPageNumber(1);
      setHasNextPage(false);
      setPaymentMethods([]);
      setLoading(authStatus === 'authenticated' && Boolean(viewerId));
      setPaymentMethodsLoading(authStatus === 'authenticated' && Boolean(viewerId));
      setLoadingMore(false);
      setRefreshing(false);
      setAuthRequired(authStatus !== 'authenticated' || !viewerId);
      setRevokingPaymentMethodId(null);
      setError('');
      setErrorViewerId(null);
    }
    if (authStatus !== 'loading') {
      void loadPage(1, false);
      void loadPaymentMethods();
    }
    return () => {
      requestRef.current?.abort();
      paymentMethodRequestRef.current?.abort();
    };
  }, [authStatus, loadPage, loadPaymentMethods, viewerId]));

  if (authStatus === 'loading' || (authStatus === 'authenticated' && !viewerId)) {
    return (
      <View className="flex-1 items-center justify-center bg-white dark:bg-black">
        <StatusBar style={isDark ? 'light' : 'dark'} />
        <ActivityIndicator size="large" color={PRIMARY} />
      </View>
    );
  }

  if (authRequired || authStatus !== 'authenticated' || !viewerId) {
    return (
      <View className="flex-1 items-center justify-center bg-white px-7 dark:bg-black">
        <StatusBar style={isDark ? 'light' : 'dark'} />
        <Feather name="credit-card" size={36} color={PRIMARY} />
        <Text className="mt-4 text-lg font-extrabold text-neutral-900 dark:text-white">{t('subscriptions.loginTitle')}</Text>
        <Text className="mt-2 text-center text-sm leading-6 text-neutral-500 dark:text-neutral-400">
          {t('subscriptions.loginDescription')}
        </Text>
        <Pressable accessibilityRole="button" onPress={openLogin} className="mt-5 rounded-full bg-sky-500 px-6 py-3">
          <Text className="font-bold text-white">{t('subscriptions.signIn')}</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View className="flex-1 bg-neutral-50 dark:bg-black">
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <View className="flex-row items-center justify-between border-b border-neutral-200 bg-white px-4 py-3 dark:border-neutral-800 dark:bg-black">
        <View className="flex-row items-center">
          <Pressable accessibilityRole="button" accessibilityLabel={t('subscriptions.back')} onPress={() => router.back()} className="mr-3 rounded-full p-1">
            <Feather name="arrow-left" size={23} color="#667085" />
          </Pressable>
          <Text className="text-xl font-extrabold text-neutral-900 dark:text-white">{t('subscriptions.title')}</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('subscriptions.refreshSubscriptions')}
          accessibilityState={{ disabled: currentLoading || currentLoadingMore }}
          disabled={currentLoading || currentLoadingMore}
          onPress={() => void loadPage(1, false)}
          className="rounded-full p-2"
        >
          <Feather name="refresh-cw" size={19} color={PRIMARY} />
        </Pressable>
      </View>

      <View className="border-b border-neutral-100 bg-white px-4 py-3 dark:border-neutral-800 dark:bg-black">
        <Text className="text-xs leading-5 text-neutral-500 dark:text-neutral-400">
          {t('subscriptions.policy')}
        </Text>
      </View>

      {currentError ? (
        <View className="mx-4 mt-3 flex-row items-center gap-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-3 dark:border-rose-900 dark:bg-rose-950/30">
          <Text accessibilityRole="alert" className="flex-1 text-sm leading-5 text-rose-700 dark:text-rose-300">{currentError}</Text>
          <Pressable accessibilityRole="button" onPress={() => void loadPage(1, false)} disabled={currentLoading}>
            <Text className="font-bold text-sky-600">{t('subscriptions.retry')}</Text>
          </Pressable>
        </View>
      ) : null}

      <FlatList
        data={currentItems}
        keyExtractor={(item) => item.subscriptionId}
        refreshControl={<RefreshControl refreshing={currentRefreshing || currentPaymentMethodsLoading} onRefresh={() => {
          void loadPage(1, false, true);
          void loadPaymentMethods();
        }} />}
        contentContainerStyle={{ paddingTop: 14, paddingBottom: 36, flexGrow: 1 }}
        ListHeaderComponent={(
          <View className="mx-4 mb-4 rounded-2xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-950">
            <View className="flex-row items-center justify-between">
              <Text className="text-base font-extrabold text-neutral-900 dark:text-white">{t('subscriptions.savedPaymentMethods')}</Text>
              <Pressable accessibilityRole="button" onPress={() => void loadPaymentMethods()} disabled={currentPaymentMethodsLoading}>
                <Text className="text-xs font-bold text-sky-600">{t('subscriptions.refresh')}</Text>
              </Pressable>
            </View>
            <Text className="mt-1 text-xs leading-5 text-neutral-500 dark:text-neutral-400">
              {t('subscriptions.paymentMethodsDescription')}
            </Text>
            {currentPaymentMethodsLoading ? (
              <ActivityIndicator className="mt-4" color={PRIMARY} />
            ) : currentPaymentMethods.length === 0 ? (
              <Text className="mt-4 text-sm text-neutral-500 dark:text-neutral-400">{t('subscriptions.emptyPaymentMethods')}</Text>
            ) : currentPaymentMethods.map((method) => (
              <View key={method.savedPaymentMethodId} className="mt-3 flex-row items-center justify-between border-t border-neutral-100 pt-3 dark:border-neutral-800">
                <View className="min-w-0 flex-1 pr-3">
                  <Text className="text-sm font-bold text-neutral-900 dark:text-white">
                    {method.brand || method.paymentMethod}
                    {method.last4 ? ' •••• ' + method.last4 : ''}
                  </Text>
                  <Text className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
                    {method.status === 'REVOCATION_PENDING'
                      ? t('subscriptions.paymentMethodRevocationPending')
                      : method.status === 'ACTIVE'
                        ? t('subscriptions.recurringAuthorizationActive')
                        : method.status === 'SETUP_PENDING'
                          ? t('subscriptions.authorizationPending')
                          : t('subscriptions.noRecurringAuthorization')}
                    {method.expiryMonth && method.expiryYear ? t('subscriptions.expiryPrefix') + method.expiryMonth + '/' + method.expiryYear : ''}
                  </Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  disabled={revokingPaymentMethodId !== null}
                  onPress={() => confirmRevokePaymentMethod(method)}
                  className="rounded-full border border-rose-300 px-3 py-2 disabled:opacity-50 dark:border-rose-800"
                >
                  {revokingPaymentMethodId === method.savedPaymentMethodId
                    ? <ActivityIndicator size="small" color={PRIMARY} />
                    : <Text className="text-xs font-bold text-rose-700 dark:text-rose-300">
                        {method.status === 'REVOCATION_PENDING' ? t('subscriptions.retryRemove') : t('subscriptions.remove')}
                      </Text>}
                </Pressable>
              </View>
            ))}
          </View>
        )}
        renderItem={({ item }) => <SubscriptionCard item={item} localeTag={localeTag} t={t} onManage={() => router.push(('/subscription-change?subscriptionId=' + encodeURIComponent(item.subscriptionId)) as never)} />}
        ListEmptyComponent={(
          <View className="flex-1 items-center justify-center px-8 py-12">
            {currentLoading ? <ActivityIndicator size="large" color={PRIMARY} /> : (
              <>
                <Feather name="credit-card" size={34} color="#9ca3af" />
                <Text className="mt-4 text-base font-bold text-neutral-800 dark:text-neutral-100">
                  {currentError ? t('subscriptions.unavailableTitle') : t('subscriptions.emptyTitle')}
                </Text>
                <Text className="mt-2 text-center text-sm leading-6 text-neutral-500 dark:text-neutral-400">
                  {currentError ? t('subscriptions.checkNetworkRetry') : t('subscriptions.emptyDescription')}
                </Text>
              </>
            )}
          </View>
        )}
        ListFooterComponent={currentLoadingMore ? (
          <ActivityIndicator className="py-5" color={PRIMARY} />
        ) : currentHasNextPage ? (
          <Pressable
            accessibilityRole="button"
            disabled={currentLoading || currentLoadingMore}
            onPress={() => void loadPage(currentPageNumber + 1, true)}
            className="items-center py-5"
          >
            <Text className="font-bold text-sky-600">{t('subscriptions.loadMore')}</Text>
          </Pressable>
        ) : <View className="h-5" />}
      />
    </View>
  );
}
