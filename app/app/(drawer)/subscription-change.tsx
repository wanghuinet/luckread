import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useColorScheme } from 'nativewind';

import { createIdempotencyKey, getApiErrorMessage } from '~/lib/api-client';
import { unwrapApiData } from '~/lib/content-adapter';
import {
  createMembershipPaymentIntent,
  createSubscriptionPlanUpgradeCheckout,
  fetchActiveMembershipPlansPage,
  fetchMySubscription,
  fetchSubscriptionPlanChangePreview,
  scheduleSubscriptionBillingIntervalChange,
  scheduleSubscriptionPlanDowngrade,
  type ActiveMembershipPlan,
  type ActiveMembershipPlanPage,
  type MySubscription,
  type ScheduledSubscriptionPlanChange,
  type SubscriptionPlanChangePreview,
  type SubscriptionPlanUpgradeCheckout,
} from '~/lib/subscriptions-api';
import { assertNativeHyperswitchConfigured, presentNativeMembershipPayment } from '~/lib/hyperswitch-payment';
import { useAuthStore } from '~/store/auth-store';
import { getLocaleTag } from '~/lib/i18n/locale';
import { useTranslation } from '~/lib/i18n/use-translation';
import { useLocaleStore } from '~/lib/i18n/locale-store';

const PRIMARY = '#1d9bf0';
const PAGE_SIZE = 50;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPlan(value: unknown): value is ActiveMembershipPlan {
  if (!isRecord(value)) return false;
  return typeof value.planId === 'string' && /^plan_[a-f0-9]{64}$/.test(value.planId) &&
    typeof value.creatorId === 'string' && value.creatorId.length > 0 &&
    typeof value.planVersion === 'number' && Number.isSafeInteger(value.planVersion) && value.planVersion > 0 &&
    typeof value.name === 'string' && value.name.trim().length > 0 && value.name.length <= 120 &&
    typeof value.tier === 'string' && /^[a-z][a-z0-9_-]{0,63}$/.test(value.tier) &&
    (value.billingInterval === 'MONTHLY' || value.billingInterval === 'YEARLY') &&
    (value.priceMode === 'FIXED'
      ? Number.isSafeInteger(value.priceMinor) && Number(value.priceMinor) > 0 &&
        Number(value.priceMinor) <= 2_147_483_647 && value.minimumPriceMinor === null &&
        value.suggestedPriceMinor === null && value.maximumPriceMinor === null
      : value.priceMode === 'FLEXIBLE' && value.priceMinor === null &&
        Number.isSafeInteger(value.minimumPriceMinor) && Number(value.minimumPriceMinor) >= 1 &&
        Number.isSafeInteger(value.suggestedPriceMinor) && Number(value.suggestedPriceMinor) >= Number(value.minimumPriceMinor) &&
        Number.isSafeInteger(value.maximumPriceMinor) && Number(value.maximumPriceMinor) >= Number(value.suggestedPriceMinor) &&
        Number(value.maximumPriceMinor) <= 2_147_483_647) &&
    (value.offerKind === 'STANDARD' ? value.foundingCapacity === null :
      value.offerKind === 'FOUNDING' && Number.isSafeInteger(value.foundingCapacity) &&
      Number(value.foundingCapacity) >= 1 && Number(value.foundingCapacity) <= 2_147_483_647) &&
    typeof value.currency === 'string' && /^[A-Z]{3}$/.test(value.currency) &&
    Array.isArray(value.benefits) && value.benefits.length <= 20 &&
    value.benefits.every((benefit) => typeof benefit === 'string' && benefit.trim() === benefit &&
      benefit.length > 0 && benefit.length <= 180);
}

function isPlanPage(value: unknown): value is ActiveMembershipPlanPage {
  return isRecord(value) && typeof value.limit === 'number' &&
    Number.isSafeInteger(value.limit) && value.limit >= 1 && value.limit <= PAGE_SIZE &&
    Array.isArray(value.docs) && value.docs.length <= value.limit && value.docs.every(isPlan) &&
    typeof value.hasMore === 'boolean' &&
    (value.hasMore
      ? typeof value.nextCursor === 'string' && value.nextCursor.length > 0 && value.nextCursor.length <= 2048
      : value.nextCursor === null);
}

function isSubscription(value: unknown): value is MySubscription {
  return isRecord(value) &&
    typeof value.subscriptionId === 'string' && /^sub_[A-Za-z0-9_-]{1,128}$/.test(value.subscriptionId) &&
    typeof value.subscriberId === 'string' &&
    typeof value.planId === 'string' && /^plan_[a-f0-9]{64}$/.test(value.planId) &&
    typeof value.planVersion === 'number' && Number.isSafeInteger(value.planVersion) && value.planVersion > 0 &&
    (value.creatorId === null || typeof value.creatorId === 'string') &&
    ['PENDING', 'TRIALING', 'ACTIVE', 'PAST_DUE', 'PAUSED', 'CANCELED', 'EXPIRED'].includes(String(value.status)) &&
    (value.cancelAt === null || (typeof value.cancelAt === 'string' && Number.isFinite(Date.parse(value.cancelAt)))) &&
    typeof value.currentPeriodStart === 'string' && Number.isFinite(Date.parse(value.currentPeriodStart)) &&
    typeof value.currentPeriodEnd === 'string' && Number.isFinite(Date.parse(value.currentPeriodEnd)) &&
    typeof value.etag === 'string' && /^"lr-v([1-9]\d*)"$/.test(value.etag);
}

function isPlanSnapshot(value: unknown): boolean {
  return isRecord(value) &&
    typeof value.planId === 'string' && /^plan_[a-f0-9]{64}$/.test(value.planId) &&
    typeof value.planVersion === 'number' && Number.isSafeInteger(value.planVersion) && value.planVersion > 0 &&
    typeof value.name === 'string' && value.name.length > 0 &&
    typeof value.tier === 'string' &&
    (value.billingInterval === 'MONTHLY' || value.billingInterval === 'YEARLY') &&
    typeof value.priceMinor === 'number' && Number.isSafeInteger(value.priceMinor) && value.priceMinor >= 0 &&
    typeof value.currency === 'string' && /^[A-Z]{3}$/.test(value.currency);
}

function isPreview(value: unknown): value is SubscriptionPlanChangePreview {
  return isRecord(value) &&
    typeof value.subscriptionId === 'string' &&
    typeof value.currentPeriodStart === 'string' && Number.isFinite(Date.parse(value.currentPeriodStart)) &&
    typeof value.currentPeriodEnd === 'string' && Number.isFinite(Date.parse(value.currentPeriodEnd)) &&
    isPlanSnapshot(value.currentPlan) && isPlanSnapshot(value.targetPlan) &&
    ['NO_CHANGE', 'UPGRADE', 'DOWNGRADE', 'BILLING_INTERVAL_CHANGE', 'SAME_PRICE_CHANGE'].includes(String(value.changeType)) &&
    typeof value.effectiveAt === 'string' && Number.isFinite(Date.parse(value.effectiveAt)) &&
    typeof value.prorationBaseMinor === 'number' && Number.isSafeInteger(value.prorationBaseMinor) && value.prorationBaseMinor >= 0 &&
    typeof value.currency === 'string' && /^[A-Z]{3}$/.test(value.currency) &&
    typeof value.paymentRequired === 'boolean' &&
    value.prorationBasis === 'LIST_PRICE_DIFFERENCE_BEFORE_DISCOUNTS_AND_TAX' &&
    value.pricingFinalized === false &&
    typeof value.remainingPeriodMs === 'number' && Number.isSafeInteger(value.remainingPeriodMs) &&
    typeof value.periodDurationMs === 'number' && Number.isSafeInteger(value.periodDurationMs) &&
    typeof value.computedAt === 'string' && Number.isFinite(Date.parse(value.computedAt)) &&
    typeof value.etag === 'string' && /^"lr-v([1-9]\d*)"$/.test(value.etag);
}

function isUpgradeCheckout(value: unknown): value is SubscriptionPlanUpgradeCheckout {
  if (!isRecord(value) || !isRecord(value.order) || !isRecord(value.proration)) return false;
  return typeof value.attemptId === 'string' && /^suca_[a-f0-9]{64}$/.test(value.attemptId) &&
    typeof value.subscriptionId === 'string' &&
    (value.status === 'PENDING_PAYMENT' || value.status === 'APPLIED') &&
    typeof value.order.orderId === 'string' && /^ord_[A-Za-z0-9_-]{1,90}$/.test(value.order.orderId) &&
    typeof value.order.status === 'string' &&
    typeof value.order.totalMinor === 'number' && Number.isSafeInteger(value.order.totalMinor) && value.order.totalMinor > 0 &&
    typeof value.order.currency === 'string' && /^[A-Z]{3}$/.test(value.order.currency) &&
    typeof value.proration.amountMinor === 'number' && Number.isSafeInteger(value.proration.amountMinor) &&
    value.proration.amountMinor > 0 && value.proration.currency === value.order.currency &&
    value.proration.basis === 'LIST_PRICE_DIFFERENCE_BEFORE_DISCOUNTS_AND_TAX' &&
    value.proration.pricingFinalized === true &&
    (value.effectiveAt === null || typeof value.effectiveAt === 'string') &&
    typeof value.expiresAt === 'string' && Number.isFinite(Date.parse(value.expiresAt)) &&
    typeof value.replayed === 'boolean';
}

function isScheduledChange(value: unknown): value is ScheduledSubscriptionPlanChange {
  return isRecord(value) &&
    typeof value.changeId === 'string' && /^sudc_[a-f0-9]{64}$/.test(value.changeId) &&
    typeof value.subscriptionId === 'string' &&
    (value.status === 'SCHEDULED' || value.status === 'APPLIED') &&
    (value.changeType === 'DOWNGRADE' || value.changeType === 'BILLING_INTERVAL_CHANGE') &&
    typeof value.currentPlanId === 'string' && /^plan_[a-f0-9]{64}$/.test(value.currentPlanId) &&
    typeof value.targetPlanId === 'string' && /^plan_[a-f0-9]{64}$/.test(value.targetPlanId) &&
    typeof value.targetPlanVersion === 'number' && Number.isSafeInteger(value.targetPlanVersion) &&
    typeof value.effectiveAt === 'string' && Number.isFinite(Date.parse(value.effectiveAt)) &&
    typeof value.replayed === 'boolean';
}

function isPaymentIntent(value: unknown, orderId: string, amountMinor: number, currency: string): value is {
  paymentId: string;
  orderId: string;
  amountMinor: number;
  currency: string;
  pricingMode: 'live' | 'demo';
  status: 'requires_payment_method' | 'requires_confirmation';
  version: number;
  clientSecret: string;
  sdkAuthorization: string;
} {
  if (!isRecord(value) || Object.keys(value).length !== 9) return false;
  return typeof value.paymentId === 'string' && /^pay_[a-f0-9]{26}$/.test(value.paymentId) &&
    value.orderId === orderId && value.amountMinor === amountMinor && value.currency === currency &&
    (value.pricingMode === 'live' || value.pricingMode === 'demo') &&
    (value.status === 'requires_payment_method' || value.status === 'requires_confirmation') &&
    typeof value.version === 'number' && Number.isSafeInteger(value.version) &&
    typeof value.clientSecret === 'string' &&
    typeof value.sdkAuthorization === 'string' && value.sdkAuthorization.length > 0 &&
    value.sdkAuthorization.length <= 4096 && value.sdkAuthorization.trim() === value.sdkAuthorization &&
    !/[\u0000-\u001f\u007f]/.test(value.sdkAuthorization);
}

function formatPrice(priceMinor: number, currency: string, localeTag: string): string {
  try {
    const digits = new Intl.NumberFormat('en-US', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
    return new Intl.NumberFormat(localeTag, { style: 'currency', currency }).format(priceMinor / (10 ** digits));
  } catch {
    return currency + ' ' + String(priceMinor);
  }
}

function interpolateMessage(message: string, values: Record<string, string>): string {
  return message.replace(/\\{([A-Za-z0-9_]+)\\}/g, (match, key: string) => values[key] ?? match);
}

function formatDate(value: string | null | undefined, localeTag: string): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString(localeTag) : '—';
}

function planInterval(value: 'MONTHLY' | 'YEARLY', t: ReturnType<typeof useTranslation>): string {
  return value === 'MONTHLY' ? t('subscriptionChange.monthly') : t('subscriptionChange.yearly');
}

export default function SubscriptionChangeScreen() {
  const t = useTranslation();
  const locale = useLocaleStore((state) => state.locale);
  const localeTag = getLocaleTag(locale);
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const router = useRouter();
  const params = useLocalSearchParams<{ subscriptionId?: string | string[] }>();
  const rawSubscriptionId = Array.isArray(params.subscriptionId) ? params.subscriptionId[0] : params.subscriptionId;
  const subscriptionId = typeof rawSubscriptionId === 'string' ? rawSubscriptionId : '';
  const authStatus = useAuthStore((state) => state.status);
  const viewerId = useAuthStore((state) => state.user?.id ?? null);
  const viewerIdRef = useRef<string | null>(viewerId);
  const viewerGenerationRef = useRef(0);
  if (viewerIdRef.current !== viewerId) {
    viewerIdRef.current = viewerId;
    viewerGenerationRef.current += 1;
  }

  const [subscription, setSubscription] = useState<MySubscription | null>(null);
  const [plans, setPlans] = useState<ActiveMembershipPlan[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMorePlans, setHasMorePlans] = useState(false);
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(null);
  const [preview, setPreview] = useState<SubscriptionPlanChangePreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingPlans, setLoadingPlans] = useState(false);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [authRequired, setAuthRequired] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const requestRef = useRef<AbortController | null>(null);
  const previewRequestRef = useRef<AbortController | null>(null);
  const idempotencyKeysRef = useRef(new Map<string, string>());

  const availablePlans = useMemo(() => plans.filter((plan) =>
    subscription?.status === 'ACTIVE' &&
    subscription.cancelAt === null &&
    subscription.creatorId !== null &&
    plan.creatorId === subscription.creatorId &&
    plan.planId !== subscription.planId &&
    plan.priceMode === 'FIXED' &&
    plan.priceMinor !== null &&
    plan.priceMinor > 0
  ), [plans, subscription?.creatorId, subscription?.planId]);

  const assertCurrentViewer = useCallback((expectedViewerId: string, generation: number) => {
    if (!expectedViewerId || viewerIdRef.current !== expectedViewerId || viewerGenerationRef.current !== generation) {
      throw new Error(t('subscriptionChange.accountChanged'));
    }
  }, []);

  const readFailure = useCallback((result: { response: Response; data: unknown; error?: { message?: string } | null }, fallback: string) => {
    return result.error?.message || getApiErrorMessage(result.data, fallback, result.response.status);
  }, []);

  const loadSubscription = useCallback(async (signal?: AbortSignal, expectedViewerId = viewerId, generation = viewerGenerationRef.current) => {
    if (!subscriptionId) throw new Error(t('subscriptionChange.invalidSubscriptionId'));
    if (!expectedViewerId) throw new Error(t('subscriptionChange.loginRequired'));
    const result = await fetchMySubscription(subscriptionId, { signal, expectedAccountId: expectedViewerId });
    assertCurrentViewer(expectedViewerId, generation);
    if (signal?.aborted) return null;
    if (!result.response.ok) throw new Error(readFailure(result, t('subscriptionChange.subscriptionReadFailed')));
    const payload = unwrapApiData<unknown>(result.data);
    if (!isSubscription(payload)) throw new Error(t('subscriptionChange.invalidSubscriptionResponse'));
    setSubscription(payload);
    return payload;
  }, [assertCurrentViewer, readFailure, subscriptionId, t, viewerId]);

  const loadPlans = useCallback(async (cursor: string | null, append: boolean, signal?: AbortSignal, expectedViewerId = viewerId, generation = viewerGenerationRef.current) => {
    if (append) setLoadingPlans(true);
    const result = await fetchActiveMembershipPlansPage({ limit: PAGE_SIZE, cursor, signal, expectedAccountId: expectedViewerId ?? undefined });
    assertCurrentViewer(expectedViewerId ?? '', generation);
    if (signal?.aborted) return;
    if (!result.response.ok) throw new Error(readFailure(result, t('subscriptionChange.plansReadFailed')));
    const payload = unwrapApiData<unknown>(result.data);
    if (!isPlanPage(payload)) throw new Error(t('subscriptionChange.invalidPlansResponse'));
    setPlans((current) => {
      if (!append) return payload.docs;
      const known = new Set(current.map((plan) => plan.planId));
      return [...current, ...payload.docs.filter((plan) => !known.has(plan.planId))];
    });
    setNextCursor(payload.nextCursor);
    setHasMorePlans(payload.hasMore);
  }, [assertCurrentViewer, readFailure, t, viewerId]);

  const refresh = useCallback(async () => {
    requestRef.current?.abort();
    previewRequestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    const expectedViewerId = viewerId;
    const generation = viewerGenerationRef.current;
    setLoading(true);
    setSubscription(null);
    setPlans([]);
    setNextCursor(null);
    setHasMorePlans(false);
    setLoadingPlans(false);
    setLoadingPreview(false);
    setError('');
    setMessage('');
    setPreview(null);
    setSelectedPlanId(null);
    try {
      await Promise.all([
        loadSubscription(controller.signal, expectedViewerId, generation),
        loadPlans(null, false, controller.signal, expectedViewerId, generation),
      ]);
    } catch (cause) {
      if (!controller.signal.aborted && viewerIdRef.current === expectedViewerId && viewerGenerationRef.current === generation) setError(cause instanceof Error ? cause.message : t('subscriptionChange.subscriptionInfoFailed'));
    } finally {
      if (requestRef.current === controller) requestRef.current = null;
      if (!controller.signal.aborted && viewerIdRef.current === expectedViewerId && viewerGenerationRef.current === generation) setLoading(false);
    }
  }, [loadPlans, loadSubscription, viewerId]);

  useEffect(() => {
    if (authStatus === 'loading') return;
    if (authStatus !== 'authenticated' || !viewerId) {
      requestRef.current?.abort();
      previewRequestRef.current?.abort();
      setSubscription(null);
      setPlans([]);
      setPreview(null);
      setSelectedPlanId(null);
      setLoadingPlans(false);
      setLoadingPreview(false);
      setAuthRequired(true);
      setLoading(false);
      setBusy(false);
      return;
    }
    setAuthRequired(false);
    void refresh();
    return () => {
      requestRef.current?.abort();
      previewRequestRef.current?.abort();
    };
  }, [authStatus, refresh, viewerId]);

  const selectPlan = useCallback(async (plan: ActiveMembershipPlan) => {
    if (!subscription || busy) return;
    previewRequestRef.current?.abort();
    const controller = new AbortController();
    previewRequestRef.current = controller;
    const expectedViewerId = viewerId;
    const generation = viewerGenerationRef.current;
    setSelectedPlanId(plan.planId);
    setPreview(null);
    setMessage('');
    setError('');
    setLoadingPreview(true);
    try {
      const result = await fetchSubscriptionPlanChangePreview(subscription.subscriptionId, plan.planId, {
        signal: controller.signal,
        expectedAccountId: expectedViewerId ?? undefined,
      });
      assertCurrentViewer(expectedViewerId ?? '', generation);
      if (controller.signal.aborted) return;
      if (!result.response.ok) throw new Error(readFailure(result, t('subscriptionChange.previewFailed')));
      const payload = unwrapApiData<unknown>(result.data);
      if (!isPreview(payload) || payload.subscriptionId !== subscription.subscriptionId ||
          payload.targetPlan.planId !== plan.planId || payload.etag !== subscription.etag) {
        throw new Error(t('subscriptionChange.previewMismatch'));
      }
      setPreview(payload);
    } catch (cause) {
      if (!controller.signal.aborted && viewerIdRef.current === expectedViewerId && viewerGenerationRef.current === generation) setError(cause instanceof Error ? cause.message : t('subscriptionChange.quoteReadFailed'));
    } finally {
      if (previewRequestRef.current === controller) previewRequestRef.current = null;
      if (!controller.signal.aborted && viewerIdRef.current === expectedViewerId && viewerGenerationRef.current === generation) setLoadingPreview(false);
    }
  }, [assertCurrentViewer, busy, readFailure, subscription, t, viewerId]);

  const getIdempotencyKey = useCallback((kind: string, planId: string, etag: string) => {
    const identity = [subscriptionId, kind, planId, etag].join(':');
    const existing = idempotencyKeysRef.current.get(identity);
    if (existing) return existing;
    const created = createIdempotencyKey();
    idempotencyKeysRef.current.set(identity, created);
    return created;
  }, [subscriptionId]);

  const executeChange = useCallback(async () => {
    if (!subscription || !preview || !selectedPlanId || busy) return;
    if (preview.etag !== subscription.etag || preview.currentPlan.planId !== subscription.planId) {
      setError(t('subscriptionChange.subscriptionChanged'));
      return;
    }
    const targetPlan = availablePlans.find((plan) => plan.planId === selectedPlanId);
    if (!targetPlan) {
      setError(t('subscriptionChange.planUnavailable'));
      return;
    }
    const expectedViewerId = viewerId;
    const generation = viewerGenerationRef.current;
    if (!expectedViewerId) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      if (preview.changeType === 'UPGRADE' && preview.paymentRequired) {
        // Do not create an upgrade reservation or order if the native SDK is not installed/configured.
        assertNativeHyperswitchConfigured();
        const checkoutResult = await createSubscriptionPlanUpgradeCheckout(
          subscription.subscriptionId,
          targetPlan.planId,
          preview.etag,
          getIdempotencyKey('upgrade', targetPlan.planId, preview.etag),
          { expectedAccountId: expectedViewerId },
        );
        assertCurrentViewer(expectedViewerId, generation);
        if (!checkoutResult.response.ok) {
          throw new Error(readFailure(checkoutResult, t('subscriptionChange.checkoutStartFailed')));
        }
        const checkout = unwrapApiData<unknown>(checkoutResult.data);
        if (!isUpgradeCheckout(checkout) || checkout.subscriptionId !== subscription.subscriptionId) {
          throw new Error(t('subscriptionChange.invalidCheckout'));
        }
        if (checkout.status === 'APPLIED') {
          setMessage(t('subscriptionChange.upgradeApplied'));
          await loadSubscription(undefined, expectedViewerId, generation);
          return;
        }

        assertCurrentViewer(expectedViewerId, generation);
        const intentResult = await createMembershipPaymentIntent(checkout.order.orderId, { expectedAccountId: expectedViewerId });
        assertCurrentViewer(expectedViewerId, generation);
        if (!intentResult.response.ok) {
          throw new Error(readFailure(intentResult, t('subscriptionChange.paymentSessionFailed')));
        }
        const intent = unwrapApiData<unknown>(intentResult.data);
        if (!isPaymentIntent(intent, checkout.order.orderId, checkout.order.totalMinor, checkout.order.currency)) {
          throw new Error(t('subscriptionChange.invalidPaymentSession'));
        }
        assertCurrentViewer(expectedViewerId, generation);
        const paymentResult = await presentNativeMembershipPayment(intent.sdkAuthorization);
        assertCurrentViewer(expectedViewerId, generation);
        if (paymentResult.status === 'completed') {
          setMessage(t('subscriptionChange.paymentPending'));
          await loadSubscription(undefined, expectedViewerId, generation);
        } else if (paymentResult.status === 'canceled') {
          setMessage(t('subscriptionChange.paymentCanceled'));
        } else {
          setMessage(t('subscriptionChange.paymentIncomplete'));
        }
        return;
      }

      if (preview.changeType === 'DOWNGRADE' && !preview.paymentRequired) {
        const result = await scheduleSubscriptionPlanDowngrade(
          subscription.subscriptionId,
          targetPlan.planId,
          preview.etag,
          getIdempotencyKey('downgrade', targetPlan.planId, preview.etag),
          { expectedAccountId: expectedViewerId },
        );
        assertCurrentViewer(expectedViewerId, generation);
        if (!result.response.ok) throw new Error(readFailure(result, t('subscriptionChange.downgradeScheduleFailed')));
        const payload = unwrapApiData<unknown>(result.data);
        if (!isScheduledChange(payload) || payload.changeType !== 'DOWNGRADE' ||
            payload.subscriptionId !== subscription.subscriptionId || payload.targetPlanId !== targetPlan.planId) {
          throw new Error(t('subscriptionChange.invalidDowngradeConfirmation'));
        }
        setMessage(payload.status === 'APPLIED'
          ? t('subscriptionChange.changeApplied')
          : interpolateMessage(t('subscriptionChange.downgradeScheduled'), { date: formatDate(payload.effectiveAt, localeTag) }));
        return;
      }

      if (preview.changeType === 'BILLING_INTERVAL_CHANGE' && !preview.paymentRequired) {
        const result = await scheduleSubscriptionBillingIntervalChange(
          subscription.subscriptionId,
          targetPlan.planId,
          preview.etag,
          getIdempotencyKey('interval', targetPlan.planId, preview.etag),
          { expectedAccountId: expectedViewerId },
        );
        assertCurrentViewer(expectedViewerId, generation);
        if (!result.response.ok) throw new Error(readFailure(result, t('subscriptionChange.intervalScheduleFailed')));
        const payload = unwrapApiData<unknown>(result.data);
        if (!isScheduledChange(payload) || payload.changeType !== 'BILLING_INTERVAL_CHANGE' ||
            payload.subscriptionId !== subscription.subscriptionId || payload.targetPlanId !== targetPlan.planId) {
          throw new Error(t('subscriptionChange.invalidIntervalConfirmation'));
        }
        setMessage(payload.status === 'APPLIED'
          ? t('subscriptionChange.intervalApplied')
          : interpolateMessage(t('subscriptionChange.intervalScheduled'), { date: formatDate(payload.effectiveAt, localeTag) }));
        return;
      }

      setError(t('subscriptionChange.unsupportedCombination'));
    } catch (cause) {
      if (viewerIdRef.current === expectedViewerId && viewerGenerationRef.current === generation) {
        setError(cause instanceof Error ? cause.message : t('subscriptionChange.changeFailed'));
      }
    } finally {
      if (viewerIdRef.current === expectedViewerId && viewerGenerationRef.current === generation) setBusy(false);
    }
  }, [assertCurrentViewer, availablePlans, busy, getIdempotencyKey, loadSubscription, localeTag, preview, readFailure, selectedPlanId, subscription, t, viewerId]);

  const selectedPlan = availablePlans.find((plan) => plan.planId === selectedPlanId) ?? null;
  const canSubmit = Boolean(preview && selectedPlan && !busy && !loadingPreview &&
    ((preview.changeType === 'UPGRADE' && preview.paymentRequired) ||
      (preview.changeType === 'DOWNGRADE' && !preview.paymentRequired) ||
      (preview.changeType === 'BILLING_INTERVAL_CHANGE' && !preview.paymentRequired &&
        preview.targetPlan.tier === preview.currentPlan.tier)));

  if (authStatus === 'loading' || loading) {
    return (
      <View className="flex-1 items-center justify-center bg-white dark:bg-black">
        <StatusBar style={isDark ? 'light' : 'dark'} />
        <ActivityIndicator size="large" color={PRIMARY} />
        <Text className="mt-3 text-sm text-neutral-500">{t('subscriptionChange.loading')}</Text>
      </View>
    );
  }

  if (authRequired || authStatus !== 'authenticated') {
    return (
      <View className="flex-1 items-center justify-center bg-white px-7 dark:bg-black">
        <StatusBar style={isDark ? 'light' : 'dark'} />
        <Feather name="lock" size={34} color={PRIMARY} />
        <Text className="mt-4 text-lg font-extrabold text-neutral-900 dark:text-white">{t('subscriptionChange.loginTitle')}</Text>
        <Pressable onPress={() => router.replace(('/login?returnTo=' + encodeURIComponent('/subscriptions')) as never)} className="mt-5 rounded-full bg-sky-500 px-6 py-3">
          <Text className="font-bold text-white">{t('subscriptionChange.signIn')}</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View className="flex-1 bg-neutral-50 dark:bg-black">
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <View className="flex-row items-center justify-between border-b border-neutral-200 bg-white px-4 py-3 dark:border-neutral-800 dark:bg-black">
        <View className="flex-row items-center">
          <Pressable accessibilityRole="button" accessibilityLabel={t('subscriptionChange.back')} onPress={() => router.back()} className="mr-3 rounded-full p-1">
            <Feather name="arrow-left" size={23} color="#667085" />
          </Pressable>
          <Text className="text-xl font-extrabold text-neutral-900 dark:text-white">{t('subscriptionChange.title')}</Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={t('subscriptionChange.refreshA11y')} onPress={() => void refresh()} disabled={busy} className="rounded-full p-2">
          <Feather name="refresh-cw" size={19} color={PRIMARY} />
        </Pressable>
      </View>

      {error ? (
        <View className="mx-4 mt-3 flex-row items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-3 dark:border-rose-900 dark:bg-rose-950/30">
          <Text accessibilityRole="alert" className="flex-1 text-sm leading-5 text-rose-700 dark:text-rose-300">{error}</Text>
          <Pressable accessibilityRole="button" onPress={() => void refresh()}>
            <Text className="font-bold text-sky-600">{t('subscriptionChange.refresh')}</Text>
          </Pressable>
        </View>
      ) : null}

      <ScrollView
        refreshControl={<RefreshControl refreshing={false} onRefresh={() => void refresh()} />}
        contentContainerStyle={{ paddingTop: 14, paddingBottom: 36 }}
      >
        {subscription ? (
          <View className="mx-4 mb-4 rounded-2xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-950">
            <Text className="text-xs font-bold uppercase tracking-wider text-neutral-500">{t('subscriptionChange.currentSubscription')}</Text>
            <Text className="mt-2 text-base font-extrabold text-neutral-900 dark:text-white">{subscription.planId}</Text>
            <Text className="mt-2 text-sm text-neutral-600 dark:text-neutral-300">{interpolateMessage(t('subscriptionChange.status'), { status: subscription.status })}</Text>
            <Text className="mt-1 text-sm text-neutral-600 dark:text-neutral-300">
              {interpolateMessage(t('subscriptionChange.currentPeriod'), { start: formatDate(subscription.currentPeriodStart, localeTag), end: formatDate(subscription.currentPeriodEnd, localeTag) })}
            </Text>
            <Text className="mt-3 text-xs leading-5 text-neutral-500">
              {t('subscriptionChange.subscriptionPolicy')}
            </Text>
          </View>
        ) : null}

        <View className="mx-4 mb-3">
          <Text className="text-base font-extrabold text-neutral-900 dark:text-white">{t('subscriptionChange.availablePlans')}</Text>
          <Text className="mt-1 text-xs leading-5 text-neutral-500 dark:text-neutral-400">
            {t('subscriptionChange.availablePlansDescription')}
          </Text>
        </View>

        {subscription && (subscription.status !== 'ACTIVE' || subscription.cancelAt !== null) ? (
          <View className="mx-4 mb-3 rounded-2xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-950">
            <Text className="text-sm leading-6 text-neutral-500 dark:text-neutral-400">
              {interpolateMessage(t('subscriptionChange.inactiveStatus'), { status: subscription.status })}
            </Text>
          </View>
        ) : null}

        {availablePlans.length === 0 ? (
          <View className="mx-4 rounded-2xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-950">
            <Text className="text-sm leading-6 text-neutral-500 dark:text-neutral-400">
              {t('subscriptionChange.noPlans')}
            </Text>
          </View>
        ) : availablePlans.map((plan) => {
          const selected = selectedPlanId === plan.planId;
          return (
            <Pressable
              key={plan.planId}
              accessibilityRole="button"
              accessibilityState={{ selected, disabled: busy }}
              disabled={busy}
              onPress={() => void selectPlan(plan)}
              className={'mx-4 mb-3 rounded-2xl border bg-white p-4 dark:bg-neutral-950 ' +
                (selected ? 'border-sky-500' : 'border-neutral-200 dark:border-neutral-800')}
            >
              <View className="flex-row items-start justify-between gap-3">
                <View className="min-w-0 flex-1">
                  <Text className="text-base font-extrabold text-neutral-900 dark:text-white">{plan.name}</Text>
                  <Text className="mt-1 text-xs text-neutral-500">{plan.tier} · {planInterval(plan.billingInterval, t)}</Text>
                </View>
                <Text className="font-bold text-neutral-900 dark:text-white">{formatPrice(plan.priceMinor ?? 0, plan.currency, localeTag)}</Text>
              </View>
              {plan.benefits.length > 0 ? (
                <Text className="mt-2 text-xs leading-5 text-neutral-500">{plan.benefits.join(' · ')}</Text>
              ) : null}
              <View className="mt-3 flex-row items-center justify-between">
                <Text className="text-xs font-semibold text-sky-600">{selected ? t('subscriptionChange.selected') : t('subscriptionChange.viewQuote')}</Text>
                <Feather name={selected ? 'check-circle' : 'chevron-right'} size={17} color={PRIMARY} />
              </View>
            </Pressable>
          );
        })}

        {hasMorePlans && nextCursor ? (
          <Pressable
            accessibilityRole="button"
            disabled={loadingPlans || busy}
            onPress={() => {
              setLoadingPlans(true);
              void loadPlans(nextCursor, true).catch((cause) => {
                setError(cause instanceof Error ? cause.message : t('subscriptionChange.morePlansFailed'));
              }).finally(() => setLoadingPlans(false));
            }}
            className="mx-4 mb-4 items-center rounded-full border border-neutral-300 py-3 dark:border-neutral-700"
          >
            {loadingPlans ? <ActivityIndicator color={PRIMARY} /> : <Text className="font-bold text-sky-600">{t('subscriptionChange.loadMore')}</Text>}
          </Pressable>
        ) : null}

        {loadingPreview ? (
          <View className="mx-4 my-4 items-center rounded-2xl border border-neutral-200 bg-white p-5 dark:border-neutral-800 dark:bg-neutral-950">
            <ActivityIndicator color={PRIMARY} />
            <Text className="mt-2 text-sm text-neutral-500">{t('subscriptionChange.loadingQuote')}</Text>
          </View>
        ) : null}

        {preview && selectedPlan ? (
          <View className="mx-4 mt-2 rounded-2xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-950">
            <Text className="text-base font-extrabold text-neutral-900 dark:text-white">{t('subscriptionChange.quoteTitle')}</Text>
            <View className="mt-3 flex-row justify-between">
              <Text className="text-sm text-neutral-500">{t('subscriptionChange.changeType')}</Text>
              <Text className="text-sm font-bold text-neutral-900 dark:text-white">
                {preview.changeType === 'UPGRADE' ? t('subscriptionChange.upgrade') :
                  preview.changeType === 'DOWNGRADE' ? t('subscriptionChange.downgrade') :
                    preview.changeType === 'BILLING_INTERVAL_CHANGE' ? t('subscriptionChange.intervalChange') :
                      preview.changeType === 'NO_CHANGE' ? t('subscriptionChange.noChange') : t('subscriptionChange.unsupported')}
              </Text>
            </View>
            <View className="mt-2 flex-row justify-between">
              <Text className="text-sm text-neutral-500">{t('subscriptionChange.currentPlan')}</Text>
              <Text className="ml-4 flex-1 text-right text-sm font-semibold text-neutral-900 dark:text-white">{preview.currentPlan.name}</Text>
            </View>
            <View className="mt-2 flex-row justify-between">
              <Text className="text-sm text-neutral-500">{t('subscriptionChange.targetPlan')}</Text>
              <Text className="ml-4 flex-1 text-right text-sm font-semibold text-neutral-900 dark:text-white">{preview.targetPlan.name}</Text>
            </View>
            <View className="mt-2 flex-row justify-between">
              <Text className="text-sm text-neutral-500">{t('subscriptionChange.targetPrice')}</Text>
              <Text className="text-sm font-semibold text-neutral-900 dark:text-white">
                {formatPrice(preview.targetPlan.priceMinor, preview.targetPlan.currency, localeTag)} / {planInterval(preview.targetPlan.billingInterval, t)}
              </Text>
            </View>
            <View className="mt-2 flex-row justify-between">
              <Text className="text-sm text-neutral-500">{t('subscriptionChange.effectiveAt')}</Text>
              <Text className="ml-4 flex-1 text-right text-sm font-semibold text-neutral-900 dark:text-white">
                {preview.changeType === 'UPGRADE' ? t('subscriptionChange.upgradeEffective') : formatDate(preview.effectiveAt, localeTag)}
              </Text>
            </View>
            {preview.changeType === 'UPGRADE' ? (
              <View className="mt-3 rounded-xl bg-sky-50 p-3 dark:bg-sky-950/30">
                <Text className="text-sm font-bold text-sky-800 dark:text-sky-200">
                  {interpolateMessage(t('subscriptionChange.initialProration'), { amount: formatPrice(preview.prorationBaseMinor, preview.currency, localeTag) })}
                </Text>
                <Text className="mt-1 text-xs leading-5 text-sky-700 dark:text-sky-300">
                  {t('subscriptionChange.prorationDisclaimer')}
                </Text>
              </View>
            ) : preview.changeType === 'DOWNGRADE' || preview.changeType === 'BILLING_INTERVAL_CHANGE' ? (
              <Text className="mt-3 text-xs leading-5 text-neutral-500">
                {t('subscriptionChange.deferredChange')}
              </Text>
            ) : (
              <Text className="mt-3 text-xs leading-5 text-amber-700 dark:text-amber-300">
                {t('subscriptionChange.unsupportedPath')}
              </Text>
            )}
            {canSubmit ? (
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => void executeChange()}
                className="mt-5 min-h-12 items-center justify-center rounded-full bg-sky-500 px-5 py-3 disabled:opacity-50"
              >
                {busy ? <ActivityIndicator color="#ffffff" /> : (
                  <Text className="font-bold text-white">
                    {preview.changeType === 'UPGRADE' ? t('subscriptionChange.confirmUpgrade') :
                      preview.changeType === 'DOWNGRADE' ? t('subscriptionChange.confirmDowngrade') : t('subscriptionChange.confirmInterval')}
                  </Text>
                )}
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {message ? (
          <View className="mx-4 mt-4 rounded-xl border border-sky-200 bg-sky-50 p-3 dark:border-sky-900 dark:bg-sky-950/30">
            <Text accessibilityLiveRegion="polite" className="text-sm leading-6 text-sky-800 dark:text-sky-200">{message}</Text>
          </View>
        ) : null}

        <View className="mx-4 mt-4 rounded-2xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-950">
          <Text className="text-sm font-bold text-neutral-900 dark:text-white">{t('subscriptionChange.permissionsTitle')}</Text>
          <Text className="mt-2 text-xs leading-5 text-neutral-500 dark:text-neutral-400">
            {t('subscriptionChange.permissionsDescription')}
          </Text>
        </View>
      </ScrollView>
    </View>
  );
}
