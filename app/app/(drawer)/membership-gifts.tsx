import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, Text, TextInput, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Feather } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useColorScheme } from 'nativewind';

import { claimMembershipGift, fetchMyMembershipGifts, type MembershipGiftSummary } from '~/lib/subscriptions-api';
import { createIdempotencyKey, getApiErrorMessage } from '~/lib/api-client';
import { unwrapApiData } from '~/lib/content-adapter';
import { useAuthStore } from '~/store/auth-store';

const PRIMARY = '#1d9bf0';
const PAGE_SIZE = 20;

function getCurrentViewerId(): string | null {
  const user: unknown = useAuthStore.getState().user;
  if (!user || typeof user !== 'object') return null;
  const id = (user as { id?: unknown }).id;
  return typeof id === 'string' ? id : null;
}

function isGift(value: unknown): value is MembershipGiftSummary {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const gift = value as Record<string, unknown>;
  return typeof gift.giftId === 'string' && /^gift_[a-f0-9]{64}$/.test(gift.giftId) &&
    typeof gift.orderId === 'string' && typeof gift.planId === 'string' &&
    ['PENDING_PAYMENT', 'READY', 'CLAIMED', 'EXPIRED', 'REFUND_PENDING', 'REFUNDED'].includes(String(gift.status)) &&
    typeof gift.durationDays === 'number' && Number.isSafeInteger(gift.durationDays) && gift.durationDays > 0 &&
    typeof gift.purchaserId === 'string' &&
    (gift.recipientId === null || typeof gift.recipientId === 'string') &&
    (gift.claimExpiresAt === null || typeof gift.claimExpiresAt === 'string') &&
    (gift.claimedAt === null || typeof gift.claimedAt === 'string') &&
    (gift.grantId === null || typeof gift.grantId === 'string') &&
    typeof gift.createdAt === 'string' && typeof gift.updatedAt === 'string' &&
    !('claimToken' in gift) && !('claimTokenDigest' in gift);
}

function statusLabel(status: MembershipGiftSummary['status']): string {
  switch (status) {
    case 'PENDING_PAYMENT': return '等待付款';
    case 'READY': return '等待领取';
    case 'CLAIMED': return '已领取';
    case 'EXPIRED': return '已过期';
    case 'REFUND_PENDING': return '退款处理中';
    case 'REFUNDED': return '已退款';
  }
}

export default function MembershipGiftsScreen() {
  const router = useRouter();
  const { colorScheme } = useColorScheme();
  const authStatus = useAuthStore(state => state.status);
  const viewerId = useAuthStore(state => state.user?.id ?? null);
  const [items, setItems] = useState<MembershipGiftSummary[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [claimToken, setClaimToken] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const requestRef = useRef<AbortController | null>(null);
  const viewerRef = useRef<string | null>(viewerId);

  useEffect(() => {
    if (viewerRef.current !== viewerId) {
      viewerRef.current = viewerId;
      requestRef.current?.abort();
      setItems([]);
      setCursor(null);
      setHasMore(false);
      setClaimToken('');
      setMessage('');
      setError('');
    }
  }, [viewerId]);

  const load = useCallback(async (next: string | null = null, append = false, refresh = false) => {
    if (authStatus !== 'authenticated' || !viewerId) {
      setItems([]);
      setLoading(false);
      return;
    }
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    if (append) setBusy(true); else if (refresh) setRefreshing(true); else setLoading(true);
    setError('');
    try {
      const result = await fetchMyMembershipGifts({
        limit: PAGE_SIZE, cursor: next, signal: controller.signal, expectedAccountId: viewerId,
      });
      if (controller.signal.aborted || getCurrentViewerId() !== viewerId) return;
      if (!result.response.ok) throw new Error(result.error?.message || getApiErrorMessage(result.data, '赠礼列表读取失败。', result.response.status));
      const payload = unwrapApiData<unknown>(result.data);
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new Error('赠礼服务返回的数据格式无效。');
      }
      const record = payload as Record<string, unknown>;
      const rawItems = record.items;
      const nextCursor = record.nextCursor;
      if (!Array.isArray(rawItems) || !rawItems.every(isGift) ||
          !(nextCursor === null || typeof nextCursor === 'string')) {
        throw new Error('赠礼服务返回的数据格式无效。');
      }
      const data: { items: MembershipGiftSummary[]; nextCursor: string | null } = {
        items: rawItems,
        nextCursor,
      };
      setItems(current => append ? [...current, ...data.items.filter(item => !current.some(existing => existing.giftId === item.giftId))] : data.items);
      setCursor(data.nextCursor);
      setHasMore(data.nextCursor !== null);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '赠礼列表读取失败。');
    } finally {
      if (requestRef.current === controller) requestRef.current = null;
      if (!controller.signal.aborted) { setLoading(false); setBusy(false); setRefreshing(false); }
    }
  }, [authStatus, viewerId]);

  useEffect(() => {
    if (authStatus !== 'loading') void load();
    return () => requestRef.current?.abort();
  }, [authStatus, load]);

  const handleClaim = useCallback(async () => {
    if (authStatus !== 'authenticated' || !viewerId) {
      router.push('/login' as never);
      return;
    }
    const token = claimToken.trim().toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(token) || busy) {
      setError('请输入有效的 64 位赠礼领取码。');
      return;
    }
    setBusy(true); setError(''); setMessage('');
    try {
      const result = await claimMembershipGift(token, createIdempotencyKey(), { expectedAccountId: viewerId });
      if (getCurrentViewerId() !== viewerId) return;
      if (!result.response.ok) throw new Error(result.error?.message || getApiErrorMessage(result.data, '领取失败，请检查领取码或稍后重试。', result.response.status));
      const payload = unwrapApiData<unknown>(result.data);
      if (!payload || typeof payload !== 'object' || Array.isArray(payload) ||
          typeof (payload as Record<string, unknown>).giftId !== 'string' ||
          !/^gift_[a-f0-9]{64}$/.test((payload as Record<string, unknown>).giftId as string) ||
          typeof (payload as Record<string, unknown>).grantId !== 'string' ||
          !/^giftgrant_[a-f0-9]{64}$/.test((payload as Record<string, unknown>).grantId as string)) {
        throw new Error('领取结果无法验证，请刷新赠礼列表。');
      }
      setClaimToken('');
      setMessage('领取成功。权益正在由服务端发放，请稍后刷新会员状态。');
      await load();
    } catch (cause) {
      if (getCurrentViewerId() === viewerId) setError(cause instanceof Error ? cause.message : '领取失败。');
    } finally {
      if (getCurrentViewerId() === viewerId) setBusy(false);
    }
  }, [authStatus, busy, claimToken, load, router, viewerId]);

  if (authStatus === 'loading' || loading) {
    return <View className="flex-1 items-center justify-center bg-white dark:bg-black"><ActivityIndicator size="large" color={PRIMARY} /></View>;
  }
  if (authStatus !== 'authenticated') {
    return <View className="flex-1 items-center justify-center bg-white px-7 dark:bg-black">
      <StatusBar style={colorScheme === 'dark' ? 'light' : 'dark'} />
      <Feather name="gift" size={36} color={PRIMARY} />
      <Text className="mt-4 text-lg font-extrabold text-neutral-900 dark:text-white">登录后查看赠礼</Text>
      <Pressable onPress={() => router.push('/login' as never)} className="mt-5 rounded-full bg-sky-500 px-6 py-3"><Text className="font-bold text-white">登录</Text></Pressable>
    </View>;
  }

  return <View className="flex-1 bg-neutral-50 dark:bg-black">
    <StatusBar style={colorScheme === 'dark' ? 'light' : 'dark'} />
    <View className="flex-row items-center border-b border-neutral-200 bg-white px-4 py-3 dark:border-neutral-800 dark:bg-black">
      <Pressable accessibilityRole="button" accessibilityLabel="返回" onPress={() => router.back()} className="mr-3 rounded-full p-1"><Feather name="arrow-left" size={23} color="#667085" /></Pressable>
      <Text className="text-xl font-extrabold text-neutral-900 dark:text-white">我的会员赠礼</Text>
    </View>
    <View className="m-4 rounded-2xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-950">
      <Text className="text-base font-bold text-neutral-900 dark:text-white">领取会员赠礼</Text>
      <Text className="mt-1 text-sm leading-5 text-neutral-500 dark:text-neutral-400">输入赠礼链接中的 64 位领取码。每份赠礼只能由一个 LuckRead 账户领取一次。</Text>
      <TextInput value={claimToken} onChangeText={setClaimToken} autoCapitalize="none" autoCorrect={false} maxLength={64} editable={!busy} placeholder="粘贴领取码" className="mt-3 min-h-11 rounded-xl border border-neutral-300 px-3 text-base text-neutral-900 dark:border-neutral-700 dark:bg-neutral-900 dark:text-white" />
      <Pressable accessibilityRole="button" disabled={busy || !/^[a-fA-F0-9]{64}$/.test(claimToken.trim())} onPress={() => void handleClaim()} className={'mt-3 min-h-11 items-center justify-center rounded-full px-4 py-3 ' + (busy || !/^[a-fA-F0-9]{64}$/.test(claimToken.trim()) ? 'bg-neutral-300 dark:bg-neutral-800' : 'bg-sky-500')}>
        <Text className="font-bold text-white">{busy ? '正在领取…' : '领取赠礼'}</Text>
      </Pressable>
      {message ? <Text accessibilityRole="alert" className="mt-3 text-sm leading-5 text-emerald-700 dark:text-emerald-300">{message}</Text> : null}
      {error ? <Text accessibilityRole="alert" className="mt-3 text-sm leading-5 text-rose-700 dark:text-rose-300">{error}</Text> : null}
    </View>
    <FlatList data={items} keyExtractor={item => item.giftId} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(null, false, true)} />} contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 32, flexGrow: 1 }} renderItem={({ item }) => <View className="mb-3 rounded-2xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-950">
      <View className="flex-row items-center justify-between"><Text className="font-bold text-neutral-900 dark:text-white">{item.planId}</Text><Text className="text-xs font-bold text-sky-600">{statusLabel(item.status)}</Text></View>
      <Text className="mt-2 text-sm text-neutral-500 dark:text-neutral-400">有效期：{item.durationDays} 天</Text>
      {item.claimExpiresAt ? <Text className="mt-1 text-xs text-neutral-500">领取截止：{new Date(item.claimExpiresAt).toLocaleString()}</Text> : null}
      {item.claimedAt ? <Text className="mt-1 text-xs text-neutral-500">领取时间：{new Date(item.claimedAt).toLocaleString()}</Text> : null}
    </View>} ListEmptyComponent={() => <View className="items-center py-8"><Text className="text-sm text-neutral-500">{error ? '暂时无法显示赠礼' : '还没有赠礼记录'}</Text></View>} ListFooterComponent={hasMore && cursor ? <Pressable disabled={busy} onPress={() => void load(cursor, true)} className="items-center py-4"><Text className="font-bold text-sky-600">加载更多</Text></Pressable> : undefined} />
  </View>;
}
