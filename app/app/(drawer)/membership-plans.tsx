import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useColorScheme } from 'nativewind';

import { createIdempotencyKey, getApiErrorMessage } from '~/lib/api-client';
import { unwrapApiData } from '~/lib/content-adapter';
import {
  checkMembershipMarketEligibility,
  createMembershipOrder,
  createMembershipPaymentIntent,
  createSubscriptionTrialTerms,
  acceptSubscriptionTrialTerms,
  fetchActiveMembershipPlansPage,
  type ActiveMembershipPlan,
  type ActiveMembershipPlanPage,
  type SubscriptionTrialTerms,
} from '~/lib/subscriptions-api';
import { useAuthStore } from '~/store/auth-store';
import { assertNativeHyperswitchConfigured, presentNativeMembershipPayment } from '~/lib/hyperswitch-payment';

const PRIMARY = '#1d9bf0';
const PAGE_SIZE = 20;

function isValidBuyerMarketCode(value: string): boolean {
  if (!/^[A-Z]{2}(?:-[A-Z0-9]{1,8})?$/.test(value)) return false;
  // W01 owns authoritative ISO-country validation; APP validates syntax only.
  return true;
}

function isMembershipPlan(value: unknown): value is ActiveMembershipPlan {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return typeof item.planId === 'string' && /^plan_[a-f0-9]{64}$/.test(item.planId) &&
    typeof item.creatorId === 'string' && item.creatorId.length > 0 && item.creatorId.length <= 256 &&
    typeof item.planVersion === 'number' && Number.isSafeInteger(item.planVersion) && item.planVersion > 0 &&
    typeof item.name === 'string' && item.name.trim().length > 0 && item.name.length <= 120 &&
    typeof item.tier === 'string' && /^[a-z][a-z0-9_-]{0,63}$/.test(item.tier) &&
    (item.billingInterval === 'MONTHLY' || item.billingInterval === 'YEARLY') &&
    (item.priceMode === 'FIXED'
      ? Number.isSafeInteger(item.priceMinor) && Number(item.priceMinor) >= 0 &&
        Number(item.priceMinor) <= 2_147_483_647 && item.minimumPriceMinor === null &&
        item.suggestedPriceMinor === null && item.maximumPriceMinor === null
      : item.priceMode === 'FLEXIBLE' && item.priceMinor === null &&
        Number.isSafeInteger(item.minimumPriceMinor) && Number(item.minimumPriceMinor) >= 1 &&
        Number.isSafeInteger(item.suggestedPriceMinor) && Number(item.suggestedPriceMinor) >= Number(item.minimumPriceMinor) &&
        Number.isSafeInteger(item.maximumPriceMinor) && Number(item.maximumPriceMinor) >= Number(item.suggestedPriceMinor) &&
        Number(item.maximumPriceMinor) <= 2_147_483_647) &&
    (item.offerKind === 'STANDARD' ? item.foundingCapacity === null :
      item.offerKind === 'FOUNDING' && Number.isSafeInteger(item.foundingCapacity) &&
      Number(item.foundingCapacity) >= 1 && Number(item.foundingCapacity) <= 2_147_483_647) &&
    typeof item.currency === 'string' && /^[A-Z]{3}$/.test(item.currency) &&
    (item.trialPeriodDays === undefined || item.trialPeriodDays === null || (typeof item.trialPeriodDays === 'number' && Number.isSafeInteger(item.trialPeriodDays) && item.trialPeriodDays >= 0 && item.trialPeriodDays <= 30)) &&
    Array.isArray(item.benefits) && item.benefits.length <= 20 &&
    item.benefits.every((benefit) => typeof benefit === 'string' && benefit.trim() === benefit &&
      benefit.length > 0 && benefit.length <= 180) &&
    new Set(item.benefits).size === item.benefits.length &&
    typeof item.createdAt === 'string' && Number.isFinite(Date.parse(item.createdAt)) &&
    typeof item.updatedAt === 'string' && Number.isFinite(Date.parse(item.updatedAt));
}

function isMembershipPlanPage(value: unknown): value is ActiveMembershipPlanPage {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const page = value as Record<string, unknown>;
  return typeof page.limit === 'number' && Number.isSafeInteger(page.limit) && page.limit >= 1 && page.limit <= 50 &&
    Array.isArray(page.docs) && page.docs.length <= page.limit && page.docs.every(isMembershipPlan) &&
    typeof page.hasMore === 'boolean' &&
    (page.hasMore
      ? typeof page.nextCursor === 'string' && page.nextCursor.length > 0 && page.nextCursor.length <= 2048
      : page.nextCursor === null);
}

function isSubscriptionTrialTerms(value: unknown): value is SubscriptionTrialTerms {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return typeof item.consentId === 'string' && /^trc_(?:[a-f0-9]{32}|[a-f0-9-]{36})$/.test(item.consentId) &&
    typeof item.termsHash === 'string' && /^[a-f0-9]{64}$/.test(item.termsHash) &&
    typeof item.planId === 'string' && /^plan_[a-f0-9]{64}$/.test(item.planId) &&
    typeof item.planName === 'string' && item.planName.length > 0 &&
    typeof item.subscriberId === 'string' && item.subscriberId.length > 0 &&
    typeof item.buyerMarketCode === 'string' && /^[A-Z]{2}(?:-[A-Z0-9]{1,8})?$/.test(item.buyerMarketCode) &&
    typeof item.trialPeriodDays === 'number' && Number.isSafeInteger(item.trialPeriodDays) && item.trialPeriodDays >= 1 && item.trialPeriodDays <= 30 &&
    typeof item.trialStartsAt === 'string' && Number.isFinite(Date.parse(item.trialStartsAt)) &&
    typeof item.trialEndsAt === 'string' && Number.isFinite(Date.parse(item.trialEndsAt)) &&
    Date.parse(item.trialEndsAt) > Date.parse(item.trialStartsAt) &&
    item.firstChargeAt === item.trialEndsAt &&
    typeof item.firstChargeAmountMinor === 'number' && Number.isSafeInteger(item.firstChargeAmountMinor) && item.firstChargeAmountMinor > 0 &&
    item.firstChargeAmountBasis === 'PRE_TAX' &&
    typeof item.firstChargeTaxDisclosure === 'string' && item.firstChargeTaxDisclosure.length > 0 &&
    typeof item.currency === 'string' && /^[A-Z]{3}$/.test(item.currency) &&
    (item.billingInterval === 'MONTHLY' || item.billingInterval === 'YEARLY') &&
    item.renewalCadence === item.billingInterval &&
    item.automaticConversion === true &&
    typeof item.cancellationMethod === 'string' && item.cancellationMethod.length > 0 &&
    typeof item.presentedAt === 'string' && Number.isFinite(Date.parse(item.presentedAt)) &&
    typeof item.expiresAt === 'string' && Number.isFinite(Date.parse(item.expiresAt)) &&
    Date.parse(item.expiresAt) > Date.parse(item.presentedAt) &&
    typeof item.replayed === 'boolean';
}

function formatDateTime(value: string): string {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString('zh-CN') : '—';
}

function formatPrice(priceMinor: number, currency: string): string {
  if (priceMinor === 0) return '免费';
  try {
    const digits = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
    }).resolvedOptions().maximumFractionDigits ?? 2;
    return new Intl.NumberFormat('zh-CN', {
      style: 'currency',
      currency,
    }).format(priceMinor / (10 ** digits));
  } catch {
    return currency + ' ' + String(priceMinor);
  }
}

function currencyFractionDigits(currency: string): number {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency })
      .resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

function parseMinorAmount(value: string, currency: string): number | null {
  const digits = currencyFractionDigits(currency);
  const pattern = digits === 0
    ? /^(0|[1-9]\d*)$/
    : new RegExp('^(0|[1-9]\\d*)(?:\\.(\\d{1,' + digits + '}))?$');
  const match = pattern.exec(value.trim());
  if (!match) return null;
  const scale = 10 ** digits;
  const fraction = digits === 0 ? '' : (match[2] ?? '').padEnd(digits, '0');
  const amount = Number(match[1]) * scale + (fraction ? Number(fraction) : 0);
  return Number.isSafeInteger(amount) && amount <= 2_147_483_647 ? amount : null;
}

function formatMinorInput(value: number, currency: string): string {
  const digits = currencyFractionDigits(currency);
  const scale = 10 ** digits;
  const whole = Math.floor(value / scale);
  if (digits === 0) return String(whole);
  return String(whole) + '.' + String(value % scale).padStart(digits, '0');
}

function PlanCard({ item, onPurchase, onStartTrial, busy, marketValid }: {
  item: ActiveMembershipPlan;
  onPurchase: (item: ActiveMembershipPlan, selectedAmountMinor?: number, gift?: boolean) => void;
  onStartTrial: (item: ActiveMembershipPlan) => void;
  busy: boolean;
  marketValid: boolean;
}) {
  const flexible = item.priceMode === 'FLEXIBLE';
  const [giftMode, setGiftMode] = useState(false);
  const [amountText, setAmountText] = useState(() => formatMinorInput(
    item.suggestedPriceMinor ?? item.minimumPriceMinor ?? 0, item.currency,
  ));
  useEffect(() => {
    if (flexible) setAmountText(formatMinorInput(
      item.suggestedPriceMinor ?? item.minimumPriceMinor ?? 0, item.currency,
    ));
  }, [flexible, item.planVersion, item.suggestedPriceMinor, item.minimumPriceMinor, item.currency]);
  const selectedAmountMinor = flexible ? parseMinorAmount(amountText, item.currency) : undefined;
  const selectionValid = !flexible || (
    selectedAmountMinor !== null && selectedAmountMinor !== undefined &&
    selectedAmountMinor >= (item.minimumPriceMinor ?? 1) &&
    selectedAmountMinor <= (item.maximumPriceMinor ?? 0)
  );
  const canPurchase = flexible ? selectionValid : (item.priceMinor ?? 0) > 0;
  const interval = item.billingInterval === 'MONTHLY' ? '每月' : '每年';

  return (
    <View className="mx-4 mb-3 rounded-2xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-950">
      <View className="flex-row items-start justify-between gap-3">
        <View className="min-w-0 flex-1">
          <Text className="text-lg font-extrabold text-neutral-900 dark:text-white">{item.name}</Text>
          <Text className="mt-1 text-xs font-semibold uppercase tracking-wider text-neutral-500">
            {item.tier} · 创作者会员
          </Text>
          {item.offerKind === 'FOUNDING' ? (
            <Text className="mt-1 text-xs font-semibold text-amber-700 dark:text-amber-300">
              创始会员 · 限量 {item.foundingCapacity}
            </Text>
          ) : null}
        </View>
        <View className="rounded-full bg-sky-50 px-3 py-1 dark:bg-sky-950/40">
          <Text className="text-xs font-bold text-sky-700 dark:text-sky-300">
            {item.billingInterval === 'MONTHLY' ? '月度方案' : '年度方案'}
          </Text>
        </View>
      </View>

      {flexible ? (
        <View className="mt-4">
          <Text className="text-sm font-semibold text-neutral-700 dark:text-neutral-200">
            自定义支持金额 · {interval}
          </Text>
          <Text className="mt-1 text-xs text-neutral-500">
            最低 {formatPrice(item.minimumPriceMinor ?? 0, item.currency)} · 建议 {formatPrice(item.suggestedPriceMinor ?? 0, item.currency)} · 最高 {formatPrice(item.maximumPriceMinor ?? 0, item.currency)}
          </Text>
          <TextInput
            accessibilityLabel={'选择 ' + item.name + ' 的付款金额'}
            keyboardType="decimal-pad"
            value={amountText}
            onChangeText={setAmountText}
            editable={!busy}
            placeholder={formatMinorInput(item.suggestedPriceMinor ?? item.minimumPriceMinor ?? 0, item.currency)}
            className="mt-3 min-h-11 rounded-xl border border-neutral-300 px-3 text-base text-neutral-900 dark:border-neutral-700 dark:bg-neutral-900 dark:text-white"
          />
          {!selectionValid ? (
            <Text className="mt-1 text-xs text-red-600 dark:text-red-400">
              请输入最低金额至最高金额之间的有效金额。
            </Text>
          ) : null}
        </View>
      ) : (
        <View className="mt-4 flex-row items-baseline gap-2">
          <Text className="text-2xl font-extrabold text-neutral-900 dark:text-white">
            {formatPrice(item.priceMinor ?? 0, item.currency)}
          </Text>
          <Text className="text-sm text-neutral-500">{interval}</Text>
        </View>
      )}

      {item.benefits.length > 0 ? (
        <View className="mt-4 border-t border-neutral-100 pt-3 dark:border-neutral-800">
          <Text className="mb-2 text-xs font-bold text-neutral-500">会员权益</Text>
          {item.benefits.map((benefit) => (
            <View key={benefit} className="mb-2 flex-row items-start gap-2">
              <Feather name="check" size={15} color={PRIMARY} style={{ marginTop: 2 }} />
              <Text className="flex-1 text-sm leading-5 text-neutral-700 dark:text-neutral-300">
                {benefit}
              </Text>
            </View>
          ))}
        </View>
      ) : (
        <Text className="mt-4 text-sm text-neutral-500">该方案尚未填写具体权益说明。</Text>
      )}

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={'订阅 ' + item.name}
        accessibilityState={{ disabled: busy || !canPurchase || !marketValid }}
        disabled={busy || !canPurchase || !marketValid}
        onPress={() => onPurchase(item, selectedAmountMinor ?? undefined, false)}
        className={'mt-5 min-h-11 items-center justify-center rounded-full px-5 py-3 ' +
          (busy || !canPurchase || !marketValid ? 'bg-neutral-300 dark:bg-neutral-800' : 'bg-sky-500')}
      >
        <Text className="font-bold text-white">
          {busy ? '正在准备支付…' : !marketValid ? '先选择账单国家/地区' : flexible ? '按所选金额订阅' : (item.priceMinor ?? 0) === 0 ? '免费方案暂未开放' : '订阅并付款'}
        </Text>
      </Pressable>
      {!flexible && item.offerKind === 'STANDARD' && (item.trialPeriodDays ?? 0) === 0 && (item.priceMinor ?? 0) > 0 ? (
        <View className="mt-3 rounded-xl border border-sky-100 p-3 dark:border-sky-900">
          <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: giftMode, disabled: busy }} disabled={busy} onPress={() => setGiftMode(value => !value)} className="flex-row items-center gap-2">
            <Feather name={giftMode ? 'check-square' : 'square'} size={18} color={PRIMARY} />
            <Text className="text-sm font-semibold text-neutral-800 dark:text-neutral-200">作为赠礼购买</Text>
          </Pressable>
          <Text className="mt-1 text-xs leading-5 text-neutral-500">付款成功后可将一次性领取码分享给接收人；领取后会员权益绑定接收人账号。</Text>
          {giftMode ? <Pressable accessibilityRole="button" disabled={busy || !marketValid} onPress={() => onPurchase(item, undefined, true)} className="mt-3 min-h-11 items-center justify-center rounded-full bg-violet-600 px-5 py-3"><Text className="font-bold text-white">{busy ? '正在创建赠礼…' : '购买会员赠礼'}</Text></Pressable> : null}
        </View>
      ) : null}
      {!flexible && (item.priceMinor ?? 0) === 0 ? (
        <Text className="mt-2 text-xs leading-5 text-neutral-500">免费方案需使用独立试用或零金额开通流程，当前不创建付费订单。</Text>
      ) : null}
      {!flexible && (item.priceMinor ?? 0) > 0 && (item.trialPeriodDays ?? 0) > 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={'查看 ' + item.name + ' 的 ' + item.trialPeriodDays + ' 天免费试用条款'}
          accessibilityState={{ disabled: busy || !marketValid }}
          disabled={busy || !marketValid}
          onPress={() => onStartTrial(item)}
          className="mt-2 min-h-11 items-center justify-center rounded-full border border-sky-500 px-5 py-3"
        >
          <Text className="font-bold text-sky-600 dark:text-sky-400">
            {busy ? '正在获取试用条款…' : '免费试用 ' + item.trialPeriodDays + ' 天'}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export default function MembershipPlansScreen() {
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const router = useRouter();
  const params = useLocalSearchParams<{ creatorId?: string | string[]; returnTo?: string | string[] }>();
  const rawCreatorId = Array.isArray(params.creatorId) ? params.creatorId[0] : params.creatorId;
  const creatorId = typeof rawCreatorId === 'string' &&
    /^[A-Za-z0-9][A-Za-z0-9_-]{0,255}$/.test(rawCreatorId)
    ? rawCreatorId
    : undefined;
  const invalidCreatorFilter = rawCreatorId !== undefined && creatorId === undefined;
  const rawReturnTo = Array.isArray(params.returnTo) ? params.returnTo[0] : params.returnTo;
  const returnTo = typeof rawReturnTo === 'string' &&
    /^\/post\/[A-Za-z0-9][A-Za-z0-9_-]{0,255}$/.test(rawReturnTo)
    ? rawReturnTo
    : undefined;
  const routeQuery = new URLSearchParams();
  if (creatorId) routeQuery.set('creatorId', creatorId);
  if (returnTo) routeQuery.set('returnTo', returnTo);
  const routeSearch = routeQuery.toString();
  const membershipPlansPath = '/membership-plans' + (routeSearch ? '?' + routeSearch : '');
  const authStatus = useAuthStore((state) => state.status);
  const viewerId = useAuthStore((state) => state.user?.id ?? null);
  const [items, setItems] = useState<ActiveMembershipPlan[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [authRequired, setAuthRequired] = useState(false);
  const [error, setError] = useState('');
  const [purchaseMessage, setPurchaseMessage] = useState('');
  const [pendingGiftClaimToken, setPendingGiftClaimToken] = useState<string | null>(null);
  const [trialTerms, setTrialTerms] = useState<SubscriptionTrialTerms | null>(null);
  const [trialPlanName, setTrialPlanName] = useState('');
  const [trialConsent, setTrialConsent] = useState(false);
  const trialAcceptanceKeysRef = useRef(new Map<string, string>());
  const [buyerMarketCode, setBuyerMarketCode] = useState('');
  const [couponCode, setCouponCode] = useState('');
  const [busyPlanId, setBusyPlanId] = useState<string | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const previousViewerIdRef = useRef<string | null>(viewerId);

  useEffect(() => {
    if (previousViewerIdRef.current !== viewerId) {
      previousViewerIdRef.current = viewerId;
      setBusyPlanId(null);
      setPurchaseMessage('');
      setPendingGiftClaimToken(null);
      setBuyerMarketCode('');
      setCouponCode('');
      setTrialTerms(null);
      setTrialPlanName('');
      setTrialConsent(false);
      trialAcceptanceKeysRef.current.clear();
    }
  }, [viewerId]);

  const loadPage = useCallback(async (cursor: string | null, append: boolean, pullRefresh = false) => {
    if (invalidCreatorFilter) {
      setError('创作者标识无效，无法加载对应会员方案。');
      setItems([]);
      setLoading(false);
      setLoadingMore(false);
      setRefreshing(false);
      return;
    }
    if (authStatus === 'loading') return;
    if (authStatus !== 'authenticated') {
      setAuthRequired(true);
      setItems([]);
      setLoading(false);
      setLoadingMore(false);
      setRefreshing(false);
      return;
    }

    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    if (append) setLoadingMore(true);
    else if (pullRefresh) setRefreshing(true);
    else setLoading(true);
    setError('');

    try {
      const result = await fetchActiveMembershipPlansPage({
        limit: PAGE_SIZE,
        cursor,
        creatorId: creatorId ?? undefined,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (result.response.status === 401) {
        setAuthRequired(true);
        setItems([]);
        setHasMore(false);
        setNextCursor(null);
        return;
      }
      if (!result.response.ok) {
        throw new Error(result.error?.message || getApiErrorMessage(
          result.data,
          '会员方案读取失败，请稍后重试。',
          result.response.status,
        ));
      }

      const payload = unwrapApiData<unknown>(result.data);
      if (!isMembershipPlanPage(payload)) {
        throw new Error('会员方案服务返回的数据格式无效，请重试。');
      }
      setItems((current) => {
        if (!append) return payload.docs;
        const known = new Set(current.map((item) => item.planId));
        return [...current, ...payload.docs.filter((item) => !known.has(item.planId))];
      });
      setHasMore(payload.hasMore);
      setNextCursor(payload.nextCursor);
      setAuthRequired(false);
    } catch (cause) {
      if (!controller.signal.aborted) {
        setError(cause instanceof Error ? cause.message : '会员方案读取失败，请稍后重试。');
      }
    } finally {
      if (requestRef.current === controller) requestRef.current = null;
      if (!controller.signal.aborted) {
        setLoading(false);
        setLoadingMore(false);
        setRefreshing(false);
      }
    }
  }, [authStatus, creatorId, invalidCreatorFilter]);

  useEffect(() => {
    if (authStatus !== 'loading') void loadPage(null, false);
    return () => requestRef.current?.abort();
  }, [authStatus, loadPage]);

  const openLogin = useCallback(() => {
    router.push(('/login?returnTo=' + encodeURIComponent(membershipPlansPath)) as never);
  }, [membershipPlansPath, router]);

  const handlePurchase = useCallback(async (item: ActiveMembershipPlan, selectedAmountMinor?: number, gift = false) => {
    if (authStatus !== 'authenticated') {
      openLogin();
      return;
    }
    if ((item.priceMode === 'FIXED' && (item.priceMinor ?? 0) <= 0) ||
        (gift && (item.priceMode !== 'FIXED' || item.offerKind !== 'STANDARD' || (item.trialPeriodDays ?? 0) !== 0 ||
          !['MONTHLY', 'YEARLY'].includes(item.billingInterval))) || busyPlanId !== null) return;
    if (item.priceMode === 'FLEXIBLE' && (
      selectedAmountMinor === undefined ||
      !Number.isSafeInteger(selectedAmountMinor) ||
      selectedAmountMinor < (item.minimumPriceMinor ?? 1) ||
      selectedAmountMinor > (item.maximumPriceMinor ?? 0)
    )) return;
    if (!isValidBuyerMarketCode(buyerMarketCode)) {
      setPurchaseMessage('请先选择有效的账单国家/地区，例如 SG 或 US-CA。该声明不代表已验证税务居民身份。');
      return;
    }
    const purchaseBuyerMarketCode = buyerMarketCode;
    const purchaseCouponCode = gift ? '' : couponCode.trim().toUpperCase()
    if (purchaseCouponCode && !/^LR[A-F0-9]{48}$/.test(purchaseCouponCode)) {
      setPurchaseMessage('优惠码格式无效，请检查后重试。')
      return
    }

    const purchaseViewerId = useAuthStore.getState().user?.id;
    if (!purchaseViewerId) {
      openLogin();
      return;
    }
    const isPurchaseViewerCurrent = () => {
      const current = useAuthStore.getState();
      return current.status === 'authenticated' && current.user?.id === purchaseViewerId;
    };

    setBusyPlanId(item.planId);
    setPurchaseMessage('');
    try {
      // Fail before creating an order if the native provider SDK is not configured.
      assertNativeHyperswitchConfigured();
      if (!isPurchaseViewerCurrent()) return;

      setPurchaseMessage('正在核验此方案在所选账单市场的可售资格…');
      const eligibilityResult = await checkMembershipMarketEligibility(
        item.planId,
        purchaseBuyerMarketCode,
        { expectedAccountId: purchaseViewerId },
      );
      if (!isPurchaseViewerCurrent()) return;
      if (!eligibilityResult.response.ok) {
        throw new Error(eligibilityResult.error?.message || getApiErrorMessage(
          eligibilityResult.data,
          '该创作者方案目前无法在所选账单市场购买。',
          eligibilityResult.response.status,
        ));
      }
      const eligibility = unwrapApiData<unknown>(eligibilityResult.data);
      if (!eligibility || typeof eligibility !== 'object' || Array.isArray(eligibility) ||
          (eligibility as Record<string, unknown>).eligible !== true ||
          (eligibility as Record<string, unknown>).marketCode !== purchaseBuyerMarketCode) {
        throw new Error('市场准入结果无效，已停止创建订单。');
      }
      setPurchaseMessage('市场资格已通过，正在创建订单…');

      const orderResult = await createMembershipOrder(item.planId, {
        buyerMarketCode: purchaseBuyerMarketCode,
        ...(!gift && selectedAmountMinor !== undefined ? { selectedAmountMinor } : {}),
        ...(!gift && purchaseCouponCode ? { couponCode: purchaseCouponCode } : {}),
        ...(gift ? { gift: true } : {}),
        expectedAccountId: purchaseViewerId,
      });
      if (!isPurchaseViewerCurrent()) return;
      if (!orderResult.response.ok) {
        throw new Error(orderResult.error?.message || getApiErrorMessage(
          orderResult.data,
          '暂时无法创建会员订单，请稍后重试。',
          orderResult.response.status,
        ));
      }
      const order = unwrapApiData<unknown>(orderResult.data);
      if (
        !order || typeof order !== 'object' || Array.isArray(order) ||
        typeof (order as Record<string, unknown>).orderId !== 'string' ||
        !/^ord_[A-Za-z0-9_-]{1,90}$/.test((order as Record<string, unknown>).orderId as string) ||
        (order as Record<string, unknown>).status !== 'CREATED' ||
        typeof (order as Record<string, unknown>).totalMinor !== 'number' ||
        !Number.isSafeInteger((order as Record<string, unknown>).totalMinor) ||
        ((order as Record<string, unknown>).totalMinor as number) <= 0 ||
        typeof (order as Record<string, unknown>).currency !== 'string' ||
        !/^[A-Z]{3}$/.test((order as Record<string, unknown>).currency as string)
      ) {
        throw new Error('订单服务返回了无效的订单或金额信息，支付已停止。');
      }
      const giftEnvelope = (order as Record<string, unknown>).gift;
      const giftClaimToken = gift ? (giftEnvelope && typeof giftEnvelope === 'object' && !Array.isArray(giftEnvelope)
        ? (giftEnvelope as Record<string, unknown>).claimToken : null) : null;
      if (gift && (typeof giftClaimToken !== 'string' || !/^[a-f0-9]{64}$/.test(giftClaimToken))) {
        throw new Error('赠礼领取码无法验证，已停止继续支付。');
      }
      if (gift && typeof giftClaimToken === 'string') setPendingGiftClaimToken(giftClaimToken);
      const orderData = order as {
        orderId: string;
        totalMinor: number;
        currency: string;
      };

      if (!isPurchaseViewerCurrent()) return;
      const intentResult = await createMembershipPaymentIntent(orderData.orderId, { expectedAccountId: purchaseViewerId });
      if (!isPurchaseViewerCurrent()) return;
      if (!intentResult.response.ok) {
        throw new Error(intentResult.error?.message || getApiErrorMessage(
          intentResult.data,
          '暂时无法启动安全支付，请稍后重试。',
          intentResult.response.status,
        ));
      }
      const intent = unwrapApiData<unknown>(intentResult.data);
      if (
        !intent || typeof intent !== 'object' || Array.isArray(intent) ||
        Object.keys(intent).length !== 9 ||
        typeof (intent as Record<string, unknown>).paymentId !== 'string' ||
        !/^pay_[a-f0-9]{26}$/.test((intent as Record<string, unknown>).paymentId as string) ||
        (intent as Record<string, unknown>).orderId !== orderData.orderId ||
        (intent as Record<string, unknown>).amountMinor !== orderData.totalMinor ||
        (intent as Record<string, unknown>).currency !== orderData.currency ||
        !['live', 'demo'].includes(String((intent as Record<string, unknown>).pricingMode)) ||
        !['requires_payment_method', 'requires_confirmation'].includes(String((intent as Record<string, unknown>).status)) ||
        typeof (intent as Record<string, unknown>).version !== 'number' ||
        !Number.isSafeInteger((intent as Record<string, unknown>).version) ||
        typeof (intent as Record<string, unknown>).clientSecret !== 'string' ||
        typeof (intent as Record<string, unknown>).sdkAuthorization !== 'string' ||
        ((intent as Record<string, unknown>).sdkAuthorization as string).length < 1 ||
        ((intent as Record<string, unknown>).sdkAuthorization as string).length > 4096 ||
        ((intent as Record<string, unknown>).sdkAuthorization as string).trim() !== (intent as Record<string, unknown>).sdkAuthorization ||
        /[\u0000-\u001f\u007f]/.test((intent as Record<string, unknown>).sdkAuthorization as string)
      ) {
        throw new Error('支付服务没有返回与当前订单匹配的有效支付会话，支付已停止。');
      }

      if (!isPurchaseViewerCurrent()) return;
      const result = await presentNativeMembershipPayment((intent as Record<string, unknown>).sdkAuthorization as string);
      if (!isPurchaseViewerCurrent()) return;
      if (result.status === 'completed') {
        setPurchaseMessage(gift
          ? '支付表单已完成提交。此回调不代表付款已由服务端确认；请等待赠礼状态变为“等待领取”后再分享领取码。'
          : '支付表单已完成提交。LuckRead 正在等待服务端验证 Hyperswitch 支付 Webhook 并完成订阅开通；此状态不代表会员权益已经生效。');
        await loadPage(null, false);
      } else if (result.status === 'canceled') {
        setPurchaseMessage('你已取消本次支付，订阅尚未开通。');
      } else {
        setPurchaseMessage('支付未完成。请核对支付方式或稍后重试；订阅权益不会因客户端回调自动开通。');
      }
    } catch (cause) {
      if (isPurchaseViewerCurrent()) {
        setPurchaseMessage(cause instanceof Error ? cause.message : '无法启动会员支付，请稍后重试。');
      }
    } finally {
      if (isPurchaseViewerCurrent()) setBusyPlanId(null);
    }
  }, [authStatus, buyerMarketCode, busyPlanId, couponCode, loadPage, openLogin]);

  const handleStartTrial = useCallback(async (item: ActiveMembershipPlan) => {
    if (authStatus !== 'authenticated') {
      openLogin();
      return;
    }
    if (item.priceMode !== 'FIXED' || (item.priceMinor ?? 0) <= 0 || (item.trialPeriodDays ?? 0) < 1 || busyPlanId !== null) return;
    if (!isValidBuyerMarketCode(buyerMarketCode)) {
      setPurchaseMessage('请先选择有效的账单国家/地区，再查看试用条款。');
      return;
    }
    const purchaseViewerId = useAuthStore.getState().user?.id;
    if (!purchaseViewerId) {
      openLogin();
      return;
    }
    const isCurrentViewer = () => {
      const current = useAuthStore.getState();
      return current.status === 'authenticated' && current.user?.id === purchaseViewerId;
    };
    setBusyPlanId(item.planId);
    setPurchaseMessage('');
    try {
      const result = await createSubscriptionTrialTerms(
        item.planId, buyerMarketCode, createIdempotencyKey(), { expectedAccountId: purchaseViewerId },
      );
      if (!isCurrentViewer()) return;
      if (!result.response.ok) {
        if (result.response.status === 412) {
          throw new Error('该账单地区尚未完成服务器核验，暂不能开启会自动转换为付费订阅的试用。');
        }
        throw new Error(result.error?.message || getApiErrorMessage(
          result.data, '当前市场暂不支持此方案的免费试用。', result.response.status,
        ));
      }
      const terms = unwrapApiData<unknown>(result.data);
      if (!isSubscriptionTrialTerms(terms) || terms.planId !== item.planId ||
          terms.planVersion !== item.planVersion || terms.planName !== item.name ||
          terms.subscriberId !== purchaseViewerId || terms.trialPeriodDays !== item.trialPeriodDays ||
          terms.firstChargeAmountMinor !== item.priceMinor || terms.buyerMarketCode !== buyerMarketCode ||
          Date.parse(terms.expiresAt) <= Date.now()) {
        throw new Error('试用条款无效或已过期，请重新获取。');
      }
      setTrialTerms(terms);
      setTrialPlanName(item.name);
      setTrialConsent(false);
    } catch (cause) {
      if (isCurrentViewer()) setPurchaseMessage(cause instanceof Error ? cause.message : '暂时无法获取试用条款。');
    } finally {
      if (isCurrentViewer()) setBusyPlanId(null);
    }
  }, [authStatus, buyerMarketCode, busyPlanId, openLogin]);

  const confirmTrialConsent = useCallback(async () => {
    const terms = trialTerms;
    if (!terms || !trialConsent || busyPlanId !== null) return;
    if (Date.parse(terms.expiresAt) <= Date.now()) {
      setTrialTerms(null);
      setTrialConsent(false);
      setPurchaseMessage('试用条款已过期，请重新获取并阅读最新条款。');
      return;
    }
    const purchaseViewerId = useAuthStore.getState().user?.id;
    if (!purchaseViewerId) {
      setTrialTerms(null);
      openLogin();
      return;
    }
    const isCurrentViewer = () => {
      const current = useAuthStore.getState();
      return current.status === 'authenticated' && current.user?.id === purchaseViewerId;
    };
    const idempotencyKey = trialAcceptanceKeysRef.current.get(terms.consentId) ?? createIdempotencyKey();
    trialAcceptanceKeysRef.current.set(terms.consentId, idempotencyKey);
    setBusyPlanId(terms.planId);
    setPurchaseMessage('');
    try {
      const result = await acceptSubscriptionTrialTerms(
        terms, true, idempotencyKey, { expectedAccountId: purchaseViewerId },
      );
      if (!isCurrentViewer()) return;
      if (!result.response.ok) {
        if (result.response.status === 412) {
          throw new Error('账单地区的服务器市场核验未通过，试用尚未开通。');
        }
        throw new Error(result.error?.message || getApiErrorMessage(
          result.data, '试用开通失败，请检查条款有效期后重试。', result.response.status,
        ));
      }
      const payload = unwrapApiData<unknown>(result.data);
      if (!payload || typeof payload !== 'object' || Array.isArray(payload) ||
          typeof (payload as Record<string, unknown>).subscriptionId !== 'string' ||
          !/^sub_[A-Za-z0-9_-]{1,128}$/.test((payload as Record<string, unknown>).subscriptionId as string) ||
          (payload as Record<string, unknown>).status !== 'TRIALING') {
        throw new Error('订阅服务未确认试用已生效，请到“我的订阅”核对状态。');
      }
      setTrialTerms(null);
      setTrialConsent(false);
      trialAcceptanceKeysRef.current.delete(terms.consentId);
      setPurchaseMessage('试用已开通：' + terms.trialPeriodDays + ' 天。首笔计划扣款时间：' +
        formatDateTime(terms.firstChargeAt) + '；金额 ' +
        formatPrice(terms.firstChargeAmountMinor, terms.currency) + '（税前）。如届时没有有效付款授权，不会自动扣款。可在“我的订阅”查看状态。');
    } catch (cause) {
      if (isCurrentViewer()) setPurchaseMessage(cause instanceof Error ? cause.message : '试用开通失败，请稍后重试。');
    } finally {
      if (isCurrentViewer()) setBusyPlanId(null);
    }
  }, [busyPlanId, openLogin, trialConsent, trialTerms]);

  if (authStatus === 'loading') {
    return (
      <View className="flex-1 items-center justify-center bg-white dark:bg-black">
        <StatusBar style={isDark ? 'light' : 'dark'} />
        <ActivityIndicator size="large" color={PRIMARY} />
      </View>
    );
  }

  if (authRequired || authStatus !== 'authenticated') {
    return (
      <View className="flex-1 items-center justify-center bg-white px-7 dark:bg-black">
        <StatusBar style={isDark ? 'light' : 'dark'} />
        <Feather name="award" size={36} color={PRIMARY} />
        <Text className="mt-4 text-lg font-extrabold text-neutral-900 dark:text-white">登录后查看会员方案</Text>
        <Text className="mt-2 text-center text-sm leading-6 text-neutral-500 dark:text-neutral-400">
          登录后可查看创作者已发布的会员方案和权益说明。
        </Text>
        <Pressable accessibilityRole="button" onPress={openLogin} className="mt-5 rounded-full bg-sky-500 px-6 py-3">
          <Text className="font-bold text-white">登录</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View className="flex-1 bg-neutral-50 dark:bg-black">
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <View className="flex-row items-center justify-between border-b border-neutral-200 bg-white px-4 py-3 dark:border-neutral-800 dark:bg-black">
        <View className="flex-row items-center">
          <Pressable accessibilityRole="button" accessibilityLabel="返回" onPress={() => router.back()} className="mr-3 rounded-full p-1">
            <Feather name="arrow-left" size={23} color="#667085" />
          </Pressable>
          <Text className="text-xl font-extrabold text-neutral-900 dark:text-white">{creatorId ? '创作者会员方案' : '会员方案'}</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="查看我的订阅"
          onPress={() => router.push('/subscriptions' as never)}
          className="rounded-full px-2 py-2"
        >
          <Text className="text-sm font-bold text-sky-600">我的订阅</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="查看我的会员赠礼"
          onPress={() => router.push('/membership-gifts' as never)}
          className="rounded-full px-2 py-2"
        >
          <Text className="text-sm font-bold text-sky-600">我的赠礼</Text>
        </Pressable>
      </View>

      <View className="border-b border-neutral-100 bg-white px-4 py-3 dark:border-neutral-800 dark:bg-black">
        <Text className="text-xs leading-5 text-neutral-500 dark:text-neutral-400">
          {creatorId
            ? '以下仅显示该创作者在 W07 发布的有效公开会员方案。价格和权益以服务端记录为准。'
            : '以下方案来自 W07 已发布的公开会员目录，价格和权益以服务端记录为准。'}付款由 Hyperswitch 原生安全表单处理；只有服务端验签并完成订阅履约后，会员权益才会生效。
        </Text>
        <Text className="mb-1 mt-3 text-sm font-semibold text-neutral-800 dark:text-neutral-200">账单国家/地区</Text>
        <TextInput
          accessibilityLabel="账单国家/地区代码"
          autoCapitalize="characters"
          autoCorrect={false}
          maxLength={11}
          value={buyerMarketCode}
          onChangeText={(value) => setBuyerMarketCode(value.toUpperCase())}
          editable={busyPlanId === null}
          placeholder="例如 SG 或 US-CA"
          className="min-h-11 rounded-xl border border-neutral-300 px-3 text-base text-neutral-900 dark:border-neutral-700 dark:bg-neutral-900 dark:text-white"
        />
        <Text className="mt-1 text-xs leading-5 text-neutral-500 dark:text-neutral-400">
          请由买家主动选择。该信息用于订单市场路由，不是居住地或税务居民身份的证明；最终可售资格由 W07 服务端重新判断。
        </Text>
        {buyerMarketCode.length > 0 && !isValidBuyerMarketCode(buyerMarketCode) ? (
          <Text className="mt-1 text-xs text-red-600 dark:text-red-400">请输入有效的 ISO 国家代码，可附加地区代码。</Text>
        ) : null}
        <Text className="mb-1 mt-3 text-sm font-semibold text-neutral-800 dark:text-neutral-200">优惠码（可选）</Text>
        <TextInput
          accessibilityLabel="优惠码"
          autoCapitalize="characters"
          autoCorrect={false}
          maxLength={50}
          value={couponCode}
          onChangeText={(value) => setCouponCode(value.toUpperCase())}
          editable={busyPlanId === null}
          placeholder="输入 LuckRead 优惠码"
          className="min-h-11 rounded-xl border border-neutral-300 px-3 text-base text-neutral-900 dark:border-neutral-700 dark:bg-neutral-900 dark:text-white"
        />
        <Text className="mt-1 text-xs leading-5 text-neutral-500 dark:text-neutral-400">
          优惠资格、折扣金额和税费均由服务器核验并计算；输入优惠码不会直接改变客户端价格。
        </Text>
      </View>

      {purchaseMessage ? (
        <View className="mx-4 mt-3 rounded-xl border border-sky-200 bg-sky-50 px-3 py-3 dark:border-sky-900 dark:bg-sky-950/30">
          <Text accessibilityRole="alert" className="text-sm leading-5 text-sky-800 dark:text-sky-200">{purchaseMessage}</Text>
          {pendingGiftClaimToken ? (
            <View className="mt-3 rounded-xl border border-sky-200 bg-white p-3 dark:border-sky-800 dark:bg-neutral-950">
              <Text className="text-xs font-bold text-neutral-500">赠礼领取码（请勿在付款确认前分享）</Text>
              <Text selectable className="mt-2 font-mono text-sm leading-6 text-neutral-900 dark:text-white">{pendingGiftClaimToken}</Text>
              <Pressable accessibilityRole="button" onPress={() => void Clipboard.setStringAsync(pendingGiftClaimToken).then(copied => setPurchaseMessage(copied === false ? '复制失败，请长按领取码手动复制。' : '领取码已复制。请先在“我的赠礼”确认状态为等待领取，再分享给接收人。')).catch(() => setPurchaseMessage('复制失败，请长按领取码手动复制。'))} className="mt-3 min-h-10 items-center justify-center rounded-full bg-sky-500 px-4 py-2">
                <Text className="font-bold text-white">复制领取码</Text>
              </Pressable>
            </View>
          ) : null}
          {returnTo ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => router.replace(returnTo as never)}
              className="mt-3 min-h-10 items-center justify-center rounded-full bg-sky-500 px-4 py-2"
            >
              <Text className="font-bold text-white">返回内容并重新检查权益</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {error ? (
        <View className="mx-4 mt-3 flex-row items-center gap-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-3 dark:border-rose-900 dark:bg-rose-950/30">
          <Text accessibilityRole="alert" className="flex-1 text-sm leading-5 text-rose-700 dark:text-rose-300">{error}</Text>
          <Pressable accessibilityRole="button" onPress={() => void loadPage(null, false)} disabled={loading}>
            <Text className="font-bold text-sky-600">重试</Text>
          </Pressable>
        </View>
      ) : null}

      <FlatList
        data={items}
        keyExtractor={(item) => item.planId}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void loadPage(null, false, true)} />}
        contentContainerStyle={{ paddingTop: 14, paddingBottom: 36, flexGrow: 1 }}
        renderItem={({ item }) => (
          <PlanCard item={item} onPurchase={handlePurchase} onStartTrial={handleStartTrial} busy={busyPlanId === item.planId || busyPlanId !== null} marketValid={isValidBuyerMarketCode(buyerMarketCode)} />
        )}
        ListEmptyComponent={(
          <View className="flex-1 items-center justify-center px-8 py-12">
            {loading ? <ActivityIndicator size="large" color={PRIMARY} /> : (
              <>
                <Feather name="award" size={34} color="#9ca3af" />
                <Text className="mt-4 text-base font-bold text-neutral-800 dark:text-neutral-100">
                  {error ? '暂时无法显示会员方案' : creatorId ? '该创作者暂无公开会员方案' : '暂无公开会员方案'}
                </Text>
                <Text className="mt-2 text-center text-sm leading-6 text-neutral-500 dark:text-neutral-400">
                  {error ? '检查网络后重试。' : creatorId ? '创作者发布公开会员方案后，会显示在这里。' : '创作者发布公开会员方案后，会显示在这里。'}
                </Text>
              </>
            )}
          </View>
        )}
        ListFooterComponent={loadingMore ? (
          <ActivityIndicator className="py-5" color={PRIMARY} />
        ) : hasMore && nextCursor ? (
          <Pressable
            accessibilityRole="button"
            disabled={loading || loadingMore}
            onPress={() => void loadPage(nextCursor, true)}
            className="items-center py-5"
          >
            <Text className="font-bold text-sky-600">加载更多方案</Text>
          </Pressable>
        ) : <View className="h-5" />}
      />

      <Modal
        visible={trialTerms !== null}
        transparent
        animationType="slide"
        onRequestClose={() => {
          if (busyPlanId === null) {
            setTrialTerms(null);
            setTrialConsent(false);
          }
        }}
      >
        <View className="flex-1 justify-end bg-black/50">
          <View className="max-h-[88%] rounded-t-3xl bg-white px-5 pb-8 pt-5 dark:bg-neutral-950">
            <View className="mb-4 flex-row items-center justify-between">
              <View className="flex-1 pr-3">
                <Text className="text-lg font-extrabold text-neutral-900 dark:text-white">试用与自动续费确认</Text>
                <Text className="mt-1 text-xs text-neutral-500">{trialPlanName}</Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="关闭试用条款"
                disabled={busyPlanId !== null}
                onPress={() => {
                  setTrialTerms(null);
                  setTrialConsent(false);
                }}
                className="rounded-full p-2"
              >
                <Feather name="x" size={22} color="#667085" />
              </Pressable>
            </View>
            {trialTerms ? (
              <>
                <ScrollView className="shrink" contentContainerStyle={{ paddingBottom: 12 }}>
                  <View className="rounded-2xl border border-sky-200 bg-sky-50 p-4 dark:border-sky-900 dark:bg-sky-950/30">
                    <Text className="text-sm font-bold text-sky-900 dark:text-sky-200">
                      免费试用 {trialTerms.trialPeriodDays} 天
                    </Text>
                    <Text className="mt-2 text-sm leading-6 text-sky-800 dark:text-sky-300">
                      开始：{formatDateTime(trialTerms.trialStartsAt)}（本地时间）
                    </Text>
                    <Text className="text-sm leading-6 text-sky-800 dark:text-sky-300">
                      结束：{formatDateTime(trialTerms.trialEndsAt)}（本地时间）
                    </Text>
                  </View>

                  <Text className="mb-1 mt-4 text-xs font-bold uppercase tracking-wider text-neutral-500">首笔付费转换</Text>
                  <Text className="text-2xl font-extrabold text-neutral-900 dark:text-white">
                    {formatPrice(trialTerms.firstChargeAmountMinor, trialTerms.currency)}
                    <Text className="text-sm font-semibold text-neutral-500"> / {trialTerms.billingInterval === 'MONTHLY' ? '月' : '年'}</Text>
                  </Text>
                  <Text className="mt-1 text-sm font-semibold text-neutral-700 dark:text-neutral-300">
                    计划扣款时间：{formatDateTime(trialTerms.firstChargeAt)}（本地时间）
                  </Text>
                  <Text className="mt-2 text-xs leading-5 text-neutral-500">
                    账单市场：{trialTerms.buyerMarketCode} · 金额口径：税前
                  </Text>
                  <Text className="mt-2 text-sm leading-6 text-neutral-600 dark:text-neutral-400">
                    {trialTerms.firstChargeTaxDisclosure}
                  </Text>

                  <View className="mt-4 border-t border-neutral-100 pt-3 dark:border-neutral-800">
                    <Text className="text-sm font-bold text-neutral-800 dark:text-neutral-200">自动转换说明</Text>
                    <Text className="mt-2 text-sm leading-6 text-neutral-600 dark:text-neutral-400">
                      你同意在试用结束时，按上方方案价格开始付费续订。届时必须存在有效付款授权；如果没有有效授权，系统不会自动扣款，试用到期后会员访问将停止。
                    </Text>
                    <Text className="mt-2 text-sm leading-6 text-neutral-600 dark:text-neutral-400">
                      取消方式：{trialTerms.cancellationMethod}。
                    </Text>
                    <Text className="mt-2 text-xs leading-5 text-neutral-500">
                      本条款快照将在 {formatDateTime(trialTerms.expiresAt)}（本地时间）失效；过期后必须重新获取并确认最新条款。
                    </Text>
                  </View>
                </ScrollView>

                <View className="mt-3 flex-row items-start gap-3 border-t border-neutral-100 pt-4 dark:border-neutral-800">
                  <Switch
                    accessibilityLabel="同意试用结束后自动转换为付费订阅"
                    value={trialConsent}
                    onValueChange={setTrialConsent}
                    disabled={busyPlanId !== null}
                    trackColor={{ true: PRIMARY }}
                  />
                  <Text className="flex-1 text-sm leading-6 text-neutral-700 dark:text-neutral-300">
                    我已阅读并理解试用期限、税前价格、首笔扣款时间及取消方式，并明确同意试用结束后按上述价格自动转为付费订阅。
                  </Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="同意条款并开始免费试用"
                  accessibilityState={{ disabled: !trialConsent || busyPlanId !== null }}
                  disabled={!trialConsent || busyPlanId !== null}
                  onPress={() => void confirmTrialConsent()}
                  className={'mt-4 min-h-12 items-center justify-center rounded-full px-5 py-3 ' +
                    (!trialConsent || busyPlanId !== null ? 'bg-neutral-300 dark:bg-neutral-800' : 'bg-sky-500')}
                >
                  <Text className="font-bold text-white">
                    {busyPlanId !== null ? '正在开通试用…' : '同意并开始试用'}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  disabled={busyPlanId !== null}
                  onPress={() => {
                    setTrialTerms(null);
                    setTrialConsent(false);
                  }}
                  className="mt-2 min-h-10 items-center justify-center rounded-full px-5 py-2"
                >
                  <Text className="text-sm font-semibold text-neutral-500">不同意，暂不开通</Text>
                </Pressable>
              </>
            ) : null}
          </View>
        </View>
      </Modal>
    </View>
  );
}
