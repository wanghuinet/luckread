import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  RefreshControl,
  SafeAreaView,
  Text,
  View,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useColorScheme } from 'nativewind';

import { createIdempotencyKey, getApiErrorMessage } from '~/lib/api-client';
import {
  fetchBillingDocumentsPage,
  fetchPaymentHistoryPage,
  fetchRefundHistoryPage,
  requestPaymentRefund,
  type BillingCursorPage,
  type BillingDocument,
  type PaymentHistoryItem,
  type RefundHistoryItem,
} from '~/lib/billing-api';
import { useAuthStore } from '~/store/auth-store';
import { useTranslation } from '~/lib/i18n/use-translation';
import { useLocaleStore } from '~/lib/i18n/locale-store';
import { getLocaleTag } from '~/lib/i18n/locale';

type BillingTab = 'payments' | 'documents' | 'refunds';
type BillingItem = BillingDocument | PaymentHistoryItem | RefundHistoryItem;

const PAGE_SIZE = 20;
const REFUND_PENDING_STATUSES = new Set([
  'REQUESTED',
  'PENDING',
  'REVIEW',
  'RECONCILIATION_REQUIRED',
]);

const TAB_LABELS: Record<BillingTab, string> = {
  payments: 'billing.tabPayments',
  documents: 'billing.tabDocuments',
  refunds: 'billing.tabRefunds',
};

const REFUND_STATUS_LABELS: Record<string, string> = {
  REQUESTED: 'billing.refundRequested', PENDING: 'billing.processing', SUCCEEDED: 'billing.refundSucceeded', FAILED: 'billing.refundFailed', REVIEW: 'billing.reviewPending', RECONCILIATION_REQUIRED: 'billing.reconciliationPending',
};

const PAYMENT_STATUS_LABELS: Record<string, string> = {
  succeeded: 'billing.paymentSucceeded', captured: 'billing.captured', partially_captured: 'billing.partiallyCaptured', failed: 'billing.paymentFailed', cancelled: 'billing.cancelled', processing: 'billing.processing', requires_action: 'billing.requiresAction', requires_payment_method: 'billing.paymentMethodRequired',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isBillingDocument(value: BillingItem): value is BillingDocument {
  return 'documentId' in value;
}

function isPaymentHistoryItem(value: BillingItem): value is PaymentHistoryItem {
  return 'paymentId' in value && 'refundedMinor' in value;
}

function unwrapPage<T>(value: unknown): BillingCursorPage<T> | null {
  if (!isRecord(value) || !isRecord(value.data)) return null;
  const data = value.data;
  if (!Array.isArray(data.items) || data.items.length > 50 ||
      !(data.nextCursor === null || typeof data.nextCursor === 'string') ||
      typeof data.hasMore !== 'boolean') return null;
  return {
    items: data.items as T[],
    nextCursor: data.nextCursor,
    hasMore: data.hasMore,
  };
}

function formatAmount(amountMinor: number, currency: string, localeTag: string): string {
  try {
    const fractionDigits = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
    }).resolvedOptions().maximumFractionDigits ?? 2;
    return new Intl.NumberFormat(localeTag, {
      style: 'currency',
      currency,
    }).format(amountMinor / (10 ** fractionDigits));
  } catch {
    return currency + ' ' + (amountMinor / 100).toFixed(2);
  }
}

function formatDate(value: string | null | undefined, localeTag: string): string {
  if (!value) return '—';
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toLocaleString(localeTag) : '—';
}

function paymentStatusLabel(status: string, t: (key: string) => string): string {
  const key = PAYMENT_STATUS_LABELS[status.toLowerCase()];
  return key ? t(key) : status;
}

function refundStatusLabel(status: string, t: (key: string) => string): string {
  const key = REFUND_STATUS_LABELS[status];
  return key ? t(key) : status;
}

function refundBalance(item: PaymentHistoryItem): number {
  return Math.max(0, item.amountMinor - item.refundedMinor);
}

function documentSummary(item: BillingDocument, t: (key: string, values?: Record<string, string>) => string, localeTag: string): string {
  const snapshot = item.snapshot;
  const lines = [
    item.documentType === 'INVOICE' ? t('billing.invoice') : t('billing.receipt'),
    t('billing.documentNumber', { value: item.documentNumber }),
    t('billing.orderNumber', { value: item.orderId }),
    t('billing.amount', { value: formatAmount(item.amountMinor, item.currency, localeTag) }),
    t('billing.issuedAt', { value: formatDate(item.issuedAt, localeTag) }),
  ];
  if (typeof snapshot.subtotalMinor === 'number') {
    lines.push(t('billing.subtotal', { value: formatAmount(snapshot.subtotalMinor, item.currency, localeTag) }));
  }
  if (typeof snapshot.taxMinor === 'number') {
    lines.push(t('billing.tax', { value: formatAmount(snapshot.taxMinor, item.currency, localeTag) }));
  }
  if (Array.isArray(snapshot.items)) {
    const names = snapshot.items.slice(0, 5).map((entry) => {
      if (!isRecord(entry)) return '';
      const name = typeof entry.name === 'string'
        ? entry.name
        : typeof entry.itemRef === 'string' ? entry.itemRef : t('billing.lineItem');
      return name;
    }).filter(Boolean);
    if (names.length > 0) lines.push(t('billing.items', { value: names.join(t('billing.listSeparator')) }));
  }
  return lines.join('\n');
}

function DocumentRow({ item, onPress, t, localeTag }: { item: BillingDocument; onPress: () => void; t: (key: string, values?: Record<string, string>) => string; localeTag: string }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('billing.viewDocument', { type: item.documentType === 'INVOICE' ? t('billing.invoice') : t('billing.receipt'), number: item.documentNumber })}
      onPress={onPress}
      className="mx-4 mb-3 rounded-2xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-950"
    >
      <View className="flex-row items-center justify-between">
        <View className="flex-row items-center gap-2">
          <Feather name="file-text" size={19} color="#1d9bf0" />
          <Text className="text-sm font-bold text-neutral-900 dark:text-white">
            {item.documentType === 'INVOICE' ? t('billing.invoice') : t('billing.receipt')}
          </Text>
        </View>
        <Text className="text-xs text-neutral-500">{formatDate(item.issuedAt, localeTag)}</Text>
      </View>
      <Text selectable className="mt-3 text-base font-extrabold text-neutral-900 dark:text-white">
        {item.documentNumber}
      </Text>
      <View className="mt-2 flex-row items-center justify-between">
        <Text className="text-xs text-neutral-500">{t('billing.orderNumber', { value: item.orderId })}</Text>
        <Text className="text-base font-bold text-neutral-900 dark:text-white">
          {formatAmount(item.amountMinor, item.currency, localeTag)}
        </Text>
      </View>
      <Text className="mt-3 text-xs text-sky-600 dark:text-sky-400">{t('billing.viewDetails')}</Text>
    </Pressable>
  );
}

function PaymentRow({
  item,
  pendingRefund,
  refundBusy,
  onRefund,
  t,
  localeTag,
}: {
  item: PaymentHistoryItem;
  pendingRefund: boolean;
  refundBusy: boolean;
  onRefund: () => void;
  t: (key: string, values?: Record<string, string>) => string;
  localeTag: string;
}) {
  const status = item.status.toLowerCase();
  const canRefund = ['succeeded', 'captured', 'partially_captured'].includes(status) &&
    refundBalance(item) > 0 && !pendingRefund;
  return (
    <View className="mx-4 mb-3 rounded-2xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-950">
      <View className="flex-row items-start justify-between gap-3">
        <View className="min-w-0 flex-1">
          <Text className="text-xs font-bold text-neutral-500">{t('billing.paymentRecord')}</Text>
          <Text selectable className="mt-1 text-sm font-semibold text-neutral-900 dark:text-white">
            {item.orderId}
          </Text>
        </View>
        <Text className="text-xs font-bold text-neutral-600 dark:text-neutral-300">
          {paymentStatusLabel(item.status, t)}
        </Text>
      </View>
      <Text className="mt-3 text-xl font-extrabold text-neutral-900 dark:text-white">
        {formatAmount(item.amountMinor, item.currency, localeTag)}
      </Text>
      <View className="mt-2 flex-row items-center justify-between">
        <Text className="text-xs text-neutral-500">{t('billing.refundedAmount', { value: formatAmount(item.refundedMinor, item.currency, localeTag) })}</Text>
        <Text className="text-xs text-neutral-500">{formatDate(item.createdAt, localeTag)}</Text>
      </View>
      <Text selectable className="mt-2 text-[11px] text-neutral-400">{t('billing.paymentId', { value: item.paymentId })}</Text>
      {pendingRefund ? (
        <Text className="mt-3 text-xs font-semibold text-amber-600">{t('billing.refundPendingForPayment')}</Text>
      ) : canRefund ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('billing.requestFullRefund')}
          disabled={refundBusy}
          onPress={onRefund}
          className="mt-4 min-h-10 flex-row items-center justify-center rounded-full border border-rose-500 px-4 py-2"
        >
          {refundBusy ? <ActivityIndicator size="small" color="#e11d48" /> : null}
          <Text className="ml-2 text-sm font-bold text-rose-600 dark:text-rose-400">
            {t('billing.requestRefundAmount', { value: formatAmount(refundBalance(item), item.currency, localeTag) })}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function RefundRow({ item, t, localeTag }: { item: RefundHistoryItem; t: (key: string, values?: Record<string, string>) => string; localeTag: string }) {
  return (
    <View className="mx-4 mb-3 rounded-2xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-950">
      <View className="flex-row items-center justify-between">
        <Text className="text-sm font-bold text-neutral-900 dark:text-white">
          {refundStatusLabel(item.status, t)}
        </Text>
        <Text className="text-xs text-neutral-500">{formatDate(item.createdAt, localeTag)}</Text>
      </View>
      <Text className="mt-2 text-lg font-extrabold text-neutral-900 dark:text-white">
        {formatAmount(item.amountMinor, item.currency, localeTag)}
      </Text>
      <Text selectable className="mt-2 text-xs text-neutral-500">{t('billing.orderNumber', { value: item.orderId })}</Text>
      <Text selectable className="mt-1 text-xs text-neutral-500">{t('billing.paymentId', { value: item.paymentId })}</Text>
      {item.reason ? <Text className="mt-2 text-xs text-neutral-500">{t('billing.reason', { value: item.reason })}</Text> : null}
      <Text selectable className="mt-2 text-[11px] text-neutral-400">{t('billing.refundId', { value: item.refundId })}</Text>
    </View>
  );
}

export default function BillingScreen() {
  const t = useTranslation();
  const locale = useLocaleStore((state) => state.locale);
  const localeTag = getLocaleTag(locale);
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const router = useRouter();
  const authStatus = useAuthStore((state) => state.status);
  const viewerId = useAuthStore((state) => state.user?.id ?? null);
  const [activeTab, setActiveTab] = useState<BillingTab>('payments');
  const [documents, setDocuments] = useState<BillingDocument[]>([]);
  const [payments, setPayments] = useState<PaymentHistoryItem[]>([]);
  const [refunds, setRefunds] = useState<RefundHistoryItem[]>([]);
  const [cursors, setCursors] = useState<Record<BillingTab, string | null>>({
    payments: null,
    documents: null,
    refunds: null,
  });
  const [more, setMore] = useState<Record<BillingTab, boolean>>({
    payments: false,
    documents: false,
    refunds: false,
  });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [authRequired, setAuthRequired] = useState(false);
  const [error, setError] = useState('');
  const [billingDataViewerId, setBillingDataViewerId] = useState<string | null>(null);
  const [refundBusyKey, setRefundBusyKey] = useState<string | null>(null);
  const refundIdempotencyKeys = useRef(new Map<string, string>());
  const requestRef = useRef<AbortController | null>(null);
  const paginationRequestRef = useRef<AbortController | null>(null);
  const viewerIdRef = useRef<string | null>(viewerId);
  const authStatusRef = useRef(authStatus);
  const billingDataViewerIdRef = useRef<string | null>(null);
  const previousViewerIdRef = useRef<string | null>(viewerId);
  const previousAuthStatusRef = useRef(authStatus);

  useLayoutEffect(() => {
    viewerIdRef.current = viewerId;
    authStatusRef.current = authStatus;

    const identityChanged = previousViewerIdRef.current !== viewerId ||
      previousAuthStatusRef.current !== authStatus;
    if (!identityChanged) return;

    previousViewerIdRef.current = viewerId;
    previousAuthStatusRef.current = authStatus;
    requestRef.current?.abort();
    requestRef.current = null;
    paginationRequestRef.current?.abort();
    paginationRequestRef.current = null;

    billingDataViewerIdRef.current = null;
    setBillingDataViewerId(null);
    setDocuments([]);
    setPayments([]);
    setRefunds([]);
    setCursors({ payments: null, documents: null, refunds: null });
    setMore({ payments: false, documents: false, refunds: false });
    setLoading(authStatus === 'authenticated' && Boolean(viewerId));
    setRefreshing(false);
    setLoadingMore(false);
    setAuthRequired(authStatus !== 'authenticated' || !viewerId);
    setError('');
    setRefundBusyKey(null);
  }, [authStatus, viewerId, t]);

  const isCurrentViewerData = Boolean(viewerId) && billingDataViewerId === viewerId;
  const visibleDocuments = isCurrentViewerData ? documents : [];
  const visiblePayments = isCurrentViewerData ? payments : [];
  const visibleRefunds = isCurrentViewerData ? refunds : [];

  const pendingRefundPaymentIds = useMemo(() => new Set(
    visibleRefunds
      .filter((item) => REFUND_PENDING_STATUSES.has(item.status))
      .map((item) => item.paymentId),
  ), [visibleRefunds]);

  const openLogin = useCallback(() => {
    router.push(('/login?returnTo=' + encodeURIComponent('/billing')) as never);
  }, [router]);

  const loadAll = useCallback(async (pullRefresh = false) => {
    const requestViewerId = viewerId;
    if (authStatus === 'loading') return;
    if (authStatus !== 'authenticated' || !requestViewerId) {
      requestRef.current?.abort();
      requestRef.current = null;
      paginationRequestRef.current?.abort();
      paginationRequestRef.current = null;
      billingDataViewerIdRef.current = null;
      setBillingDataViewerId(null);
      setDocuments([]);
      setPayments([]);
      setRefunds([]);
      setAuthRequired(true);
      setLoading(false);
      setRefreshing(false);
      setLoadingMore(false);
      return;
    }

    requestRef.current?.abort();
    paginationRequestRef.current?.abort();
    paginationRequestRef.current = null;
    setLoadingMore(false);
    const controller = new AbortController();
    requestRef.current = controller;
    const isCurrentRequest = () => (
      !controller.signal.aborted &&
      viewerIdRef.current === requestViewerId &&
      authStatusRef.current === 'authenticated'
    );

    billingDataViewerIdRef.current = requestViewerId;
    setBillingDataViewerId(requestViewerId);
    setError('');
    if (pullRefresh) setRefreshing(true);
    else setLoading(true);

    try {
      const [documentResult, paymentResult, refundResult] = await Promise.all([
        fetchBillingDocumentsPage({ limit: PAGE_SIZE, signal: controller.signal, expectedAccountId: requestViewerId }),
        fetchPaymentHistoryPage({ limit: PAGE_SIZE, signal: controller.signal, expectedAccountId: requestViewerId }),
        fetchRefundHistoryPage({ limit: PAGE_SIZE, signal: controller.signal, expectedAccountId: requestViewerId }),
      ]);
      if (!isCurrentRequest()) return;

      const failed = [documentResult, paymentResult, refundResult].find((result) =>
        result.response.status === 401 || !result.response.ok,
      );
      if (failed) {
        if (failed.response.status === 401) {
          billingDataViewerIdRef.current = null;
          setBillingDataViewerId(null);
          setAuthRequired(true);
          setDocuments([]);
          setPayments([]);
          setRefunds([]);
          setCursors({ payments: null, documents: null, refunds: null });
          setMore({ payments: false, documents: false, refunds: false });
          return;
        }
        throw new Error(failed.error?.message || getApiErrorMessage(
          failed.data, t('billing.loadFailed'), failed.response.status,
        ));
      }

      const documentPage = unwrapPage<BillingDocument>(documentResult.data);
      const paymentPage = unwrapPage<PaymentHistoryItem>(paymentResult.data);
      const refundPage = unwrapPage<RefundHistoryItem>(refundResult.data);
      if (!documentPage || !paymentPage || !refundPage) {
        throw new Error(t('billing.invalidResponse'));
      }

      if (!isCurrentRequest()) return;
      setDocuments(documentPage.items);
      setPayments(paymentPage.items);
      setRefunds(refundPage.items);
      setCursors({
        documents: documentPage.nextCursor,
        payments: paymentPage.nextCursor,
        refunds: refundPage.nextCursor,
      });
      setMore({
        documents: documentPage.hasMore,
        payments: paymentPage.hasMore,
        refunds: refundPage.hasMore,
      });
      setAuthRequired(false);
    } catch (cause) {
      if (isCurrentRequest()) {
        setError(cause instanceof Error ? cause.message : t('billing.loadFailed'));
      }
    } finally {
      if (isCurrentRequest()) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [authStatus, viewerId, t]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => () => {
    requestRef.current?.abort();
    paginationRequestRef.current?.abort();
  }, []);

  const loadMore = useCallback(async () => {
    const requestViewerId = viewerId;
    const requestTab = activeTab;
    if (
      !requestViewerId ||
      !more[requestTab] ||
      loadingMore ||
      loading ||
      authStatus !== 'authenticated' ||
      viewerIdRef.current !== requestViewerId ||
      billingDataViewerIdRef.current !== requestViewerId
    ) return;
    const cursor = cursors[requestTab];
    if (!cursor || paginationRequestRef.current) return;

    const controller = new AbortController();
    paginationRequestRef.current = controller;
    const isCurrentRequest = () => (
      !controller.signal.aborted &&
      viewerIdRef.current === requestViewerId &&
      authStatusRef.current === 'authenticated' &&
      billingDataViewerIdRef.current === requestViewerId
    );

    setLoadingMore(true);
    setError('');
    try {
      const options = { limit: PAGE_SIZE, cursor, signal: controller.signal, expectedAccountId: requestViewerId };
      const result = requestTab === 'documents'
        ? await fetchBillingDocumentsPage(options)
        : requestTab === 'payments'
          ? await fetchPaymentHistoryPage(options)
          : await fetchRefundHistoryPage(options);
      if (!isCurrentRequest()) return;

      if (result.response.status === 401) {
        billingDataViewerIdRef.current = null;
        setBillingDataViewerId(null);
        setAuthRequired(true);
        setDocuments([]);
        setPayments([]);
        setRefunds([]);
        setCursors({ payments: null, documents: null, refunds: null });
        setMore({ payments: false, documents: false, refunds: false });
        setLoadingMore(false);
        return;
      }
      if (!result.response.ok) {
        throw new Error(result.error?.message || getApiErrorMessage(
          result.data, t('billing.loadMoreFailed'), result.response.status,
        ));
      }
      const page = unwrapPage<BillingItem>(result.data);
      if (!page) throw new Error(t('billing.invalidPage'));
      if (!isCurrentRequest()) return;

      if (requestTab === 'documents') {
        setDocuments((current) => [...current, ...(page.items as BillingDocument[])]);
      } else if (requestTab === 'payments') {
        setPayments((current) => {
          const known = new Set(current.map((item) => item.paymentId));
          return [...current, ...(page.items as PaymentHistoryItem[]).filter((item) => !known.has(item.paymentId))];
        });
      } else {
        setRefunds((current) => {
          const known = new Set(current.map((item) => item.refundId));
          return [...current, ...(page.items as RefundHistoryItem[]).filter((item) => !known.has(item.refundId))];
        });
      }
      setCursors((current) => ({ ...current, [requestTab]: page.nextCursor }));
      setMore((current) => ({ ...current, [requestTab]: page.hasMore }));
    } catch (cause) {
      if (isCurrentRequest()) {
        setError(cause instanceof Error ? cause.message : t('billing.loadMoreFailed'));
      }
    } finally {
      if (isCurrentRequest()) setLoadingMore(false);
      if (paginationRequestRef.current === controller) paginationRequestRef.current = null;
    }
  }, [activeTab, authStatus, cursors, loading, loadingMore, more, viewerId, t]);

  const handleRefund = useCallback((item: PaymentHistoryItem) => {
    const requestViewerId = viewerId;
    const amountMinor = refundBalance(item);
    if (
      amountMinor <= 0 ||
      !requestViewerId ||
      viewerIdRef.current !== requestViewerId ||
      authStatusRef.current !== 'authenticated' ||
      billingDataViewerIdRef.current !== requestViewerId
    ) return;

    const refundIdempotencyScope = requestViewerId + ':' + item.paymentId;
    const isCurrentViewer = () => (
      viewerIdRef.current === requestViewerId &&
      authStatusRef.current === 'authenticated' &&
      billingDataViewerIdRef.current === requestViewerId
    );

    Alert.alert(
      t('billing.confirmRefundTitle'),
      t('billing.refundConfirmation', { value: formatAmount(amountMinor, item.currency, localeTag) }),
      [
        { text: t('billing.notNow'), style: 'cancel' },
        {
          text: t('billing.confirmRequest'),
          style: 'destructive',
          onPress: () => {
            if (!isCurrentViewer()) return;
            void (async () => {
              if (!isCurrentViewer()) return;
              setRefundBusyKey(refundIdempotencyScope);
              try {
                const key = refundIdempotencyKeys.current.get(refundIdempotencyScope) ?? createIdempotencyKey();
                refundIdempotencyKeys.current.set(refundIdempotencyScope, key);
                const result = await requestPaymentRefund(
                  item.paymentId,
                  amountMinor,
                  item.currency,
                  key,
                  undefined,
                  requestViewerId,
                );
                // Refund is a non-cancellable write once submitted. A switched account
                // must never receive the previous viewer's result or trigger its reload.
                if (!isCurrentViewer()) return;
                if (!result.response.ok) {
                  if ([400, 401, 403, 404, 409, 422].includes(result.response.status)) {
                    refundIdempotencyKeys.current.delete(refundIdempotencyScope);
                  }
                  throw new Error(result.error?.message || getApiErrorMessage(
                    result.data, t('billing.refundSubmitFailed'), result.response.status,
                  ));
                }
                const envelope = isRecord(result.data) && isRecord(result.data.data)
                  ? result.data.data
                  : null;
                const status = typeof envelope?.status === 'string' ? envelope.status : 'PENDING';
                if (status === 'FAILED') refundIdempotencyKeys.current.delete(refundIdempotencyScope);
                Alert.alert(
                  t('billing.refundSubmitted'),
                  status === 'SUCCEEDED'
                    ? t('billing.refundConfirmed')
                    : t('billing.refundCurrentStatus', { status: refundStatusLabel(status, t) }),
                );
                await loadAll(true);
              } catch (cause) {
                if (isCurrentViewer()) {
                  Alert.alert(t('billing.refundFailedTitle'), cause instanceof Error ? cause.message : t('billing.tryAgain'));
                }
              } finally {
                if (isCurrentViewer()) {
                  setRefundBusyKey((current) => current === refundIdempotencyScope ? null : current);
                }
              }
            })();
          },
        },
      ],
    );
  }, [loadAll, viewerId, t, localeTag]);

  const visibleItems: BillingItem[] = activeTab === 'documents'
    ? visibleDocuments
    : activeTab === 'payments' ? visiblePayments : visibleRefunds;

  const renderItem = useCallback(({ item }: { item: BillingItem }) => {
    if (isBillingDocument(item)) {
      return (
        <DocumentRow item={item} t={t} localeTag={localeTag} onPress={() => Alert.alert(t('billing.documentTitle'), documentSummary(item, t, localeTag))} />
      );
    }
    if (isPaymentHistoryItem(item)) {
      return (
        <PaymentRow
          item={item}
          pendingRefund={pendingRefundPaymentIds.has(item.paymentId)}
          refundBusy={Boolean(viewerId) && refundBusyKey === viewerId + ':' + item.paymentId}
          onRefund={() => handleRefund(item)}
          t={t}
          localeTag={localeTag}
        />
      );
    }
    return <RefundRow item={item} t={t} localeTag={localeTag} />;
  }, [handleRefund, pendingRefundPaymentIds, refundBusyKey, viewerId, t, localeTag]);

  const requiresAuthentication = authRequired || authStatus !== 'authenticated' || !viewerId;
  const currentLoading = authStatus === 'loading' || (
    authStatus === 'authenticated' && !viewerId
  ) || (
    authStatus === 'authenticated' && Boolean(viewerId) && !authRequired &&
    (!isCurrentViewerData || loading)
  );

  const keyExtractor = useCallback((item: BillingItem) => {
    if (isBillingDocument(item)) return item.documentId;
    if (isPaymentHistoryItem(item)) return item.paymentId;
    return item.refundId;
  }, []);

  return (
    <SafeAreaView className="flex-1 bg-neutral-50 dark:bg-black">
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <View className="flex-row items-center border-b border-neutral-200 px-4 py-3 dark:border-neutral-800">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('common.back')}
          onPress={() => router.back()}
          className="mr-3 h-10 w-10 items-center justify-center rounded-full"
        >
          <Feather name="arrow-left" size={22} color="#64748b" />
        </Pressable>
        <View className="flex-1">
          <Text className="text-xl font-extrabold text-neutral-900 dark:text-white">{t('billing.title')}</Text>
          <Text className="mt-0.5 text-xs text-neutral-500">{t('billing.subtitle')}</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('billing.refresh')}
          onPress={() => void loadAll(true)}
          className="h-10 w-10 items-center justify-center rounded-full"
        >
          <Feather name="refresh-cw" size={18} color="#64748b" />
        </Pressable>
      </View>

      <View className="flex-row gap-2 px-4 py-3">
        {(Object.keys(TAB_LABELS) as BillingTab[]).map((tab) => {
          const selected = activeTab === tab;
          return (
            <Pressable
              key={tab}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              onPress={() => setActiveTab(tab)}
              className={'flex-1 items-center rounded-full px-2 py-3 ' +
                (selected ? 'bg-sky-500' : 'bg-neutral-200 dark:bg-neutral-900')}
            >
              <Text className={'text-xs font-bold ' +
                (selected ? 'text-white' : 'text-neutral-700 dark:text-neutral-300')}>
                {t(TAB_LABELS[tab])}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {currentLoading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator size="large" color="#1d9bf0" />
          <Text className="mt-3 text-sm text-neutral-500">{t('billing.loading')}</Text>
        </View>
      ) : requiresAuthentication ? (
        <View className="flex-1 items-center justify-center px-8">
          <Feather name="lock" size={34} color="#94a3b8" />
          <Text className="mt-4 text-base font-bold text-neutral-900 dark:text-white">{t('billing.loginRequired')}</Text>
          <Text className="mt-2 text-center text-sm text-neutral-500">{t('billing.loginDescription')}</Text>
          <Pressable onPress={openLogin} className="mt-5 rounded-full bg-sky-500 px-6 py-3">
            <Text className="font-bold text-white">{t('common.signIn')}</Text>
          </Pressable>
        </View>
      ) : error && visibleItems.length === 0 ? (
        <View className="flex-1 items-center justify-center px-8">
          <Feather name="alert-circle" size={30} color="#f59e0b" />
          <Text className="mt-3 text-center text-sm text-neutral-600 dark:text-neutral-300">{error}</Text>
          <Pressable onPress={() => void loadAll(true)} className="mt-4 rounded-full bg-sky-500 px-5 py-3">
            <Text className="font-bold text-white">{t('billing.reload')}</Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          data={visibleItems}
          keyExtractor={keyExtractor}
          renderItem={renderItem}
          contentContainerStyle={{ paddingTop: 8, paddingBottom: 32, flexGrow: 1 }}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => void loadAll(true)} tintColor="#1d9bf0" />
          }
          onEndReached={() => void loadMore()}
          onEndReachedThreshold={0.35}
          ListEmptyComponent={
            <View className="flex-1 items-center justify-center px-8 py-20">
              <Feather
                name={activeTab === 'documents' ? 'file-text' : activeTab === 'payments' ? 'credit-card' : 'rotate-ccw'}
                size={32}
                color="#94a3b8"
              />
              <Text className="mt-3 text-sm text-neutral-500">
                {activeTab === 'documents'
                  ? t('billing.emptyDocuments')
                  : activeTab === 'payments' ? t('billing.emptyPayments') : t('billing.emptyRefunds')}
              </Text>
            </View>
          }
          ListFooterComponent={
            <View className="items-center px-4 py-4">
              {loadingMore ? (
                <ActivityIndicator color="#1d9bf0" />
              ) : more[activeTab] ? (
                <Pressable onPress={() => void loadMore()} className="rounded-full border border-neutral-300 px-5 py-2 dark:border-neutral-700">
                  <Text className="text-sm font-semibold text-neutral-600 dark:text-neutral-300">{t('billing.loadMore')}</Text>
                </Pressable>
              ) : visibleItems.length > 0 ? (
                <Text className="text-xs text-neutral-400">{t('billing.allRecordsShown')}</Text>
              ) : null}
              {error ? <Text className="mt-2 text-xs text-rose-600">{error}</Text> : null}
            </View>
          }
        />
      )}
    </SafeAreaView>
  );
}
