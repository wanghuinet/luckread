import React from 'react';
import { ActivityIndicator, FlatList, Pressable, StatusBar, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useAuthStore } from '~/store/auth-store';
import { useColorScheme } from 'nativewind';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchConversations, fetchMessageRequests, respondToMessageRequest, type MessageRequest, type MessagingConversation } from '~/lib/messaging-api';
import { resolvePublicProfileById } from '~/lib/content-adapter';
import { useTranslation } from '~/lib/i18n/use-translation';


function ConversationRow({ item }: { item: MessagingConversation }) {
  const t = useTranslation();
  const router = useRouter();
  const isGroup = item.conversation_type === 'group';
  const profile = useQuery({
    queryKey: ['public-profile', item.participant_user_id],
    queryFn: ({ signal }) => resolvePublicProfileById(item.participant_user_id!, signal),
    enabled: !isGroup && Boolean(item.participant_user_id),
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
  const displayName = isGroup
    ? (item.group_name || t('messages.group')) + ' · ' + t('messages.memberCount').replace('{count}', String(item.member_count))
    : profile.data?.displayName?.trim() ||
      (profile.data?.username ? '@' + profile.data.username : t('messages.user'));

  return (
    <Pressable onPress={() => router.push({ pathname: '/messages/[conversationId]', params: {
      conversationId: item.conversation_id, participantName: displayName,
      conversationType: item.conversation_type, groupName: item.group_name || '',
    } } as never)} className="flex-row items-center border-b border-neutral-100 px-4 py-4 dark:border-neutral-800">
      <View className="h-12 w-12 items-center justify-center rounded-full bg-sky-50 dark:bg-sky-950/40">
        <Feather name={isGroup ? 'users' : 'user'} size={22} color="#1d9bf0" />
      </View>
      <View className="ml-3 flex-1">
        <Text className="font-semibold text-neutral-900 dark:text-white" numberOfLines={1}>{displayName}</Text>
        <Text className="mt-1 text-sm text-neutral-500" numberOfLines={1}>{item.last_message_body || (isGroup ? t('messages.groupCreated') : t('messages.startChat'))}</Text>
      </View>
      {item.unread_count > 0 ? (
        <View className="mr-2 min-w-5 items-center justify-center rounded-full bg-sky-500 px-1.5 py-0.5">
          <Text className="text-xs font-bold text-white">{item.unread_count > 99 ? '99+' : item.unread_count}</Text>
        </View>
      ) : null}
      <Feather name="chevron-right" size={18} color="#9ca3af" />
    </Pressable>
  );
}


function MessageRequestRow({ item, direction, busy, onAction }: {
  item: MessageRequest; direction: 'incoming' | 'outgoing'; busy: boolean;
  onAction: (requestId: string, action: 'accept' | 'decline' | 'cancel') => void;
}) {
  const t = useTranslation();
  const peerId = direction === 'incoming' ? item.sender_user_id : item.recipient_user_id;
  const profile = useQuery({
    queryKey: ['public-profile', peerId],
    queryFn: ({ signal }) => resolvePublicProfileById(peerId, signal),
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
  const displayName = profile.data?.displayName?.trim() ||
    (profile.data?.username ? '@' + profile.data.username : t('messages.user'));
  return (
    <View className="border-b border-neutral-100 px-4 py-4 dark:border-neutral-800">
      <View className="flex-row items-center">
        <View className="h-10 w-10 items-center justify-center rounded-full bg-sky-50 dark:bg-sky-950/40">
          <Feather name="user" size={20} color="#1d9bf0" />
        </View>
        <View className="ml-3 flex-1">
          <Text className="font-semibold text-neutral-900 dark:text-white" numberOfLines={1}>{displayName}</Text>
          <Text className="mt-1 text-sm text-neutral-500">{direction === 'incoming' ? t('messages.incomingRequest') : t('messages.awaitingAcceptance')}</Text>
        </View>
      </View>
      <Text className="mt-3 rounded-2xl bg-neutral-100 px-3 py-3 text-sm leading-5 text-neutral-800 dark:bg-neutral-900 dark:text-neutral-200">{item.initial_message}</Text>
      <View className="mt-3 flex-row justify-end gap-2">
        {direction === 'incoming' ? (
          <>
            <Pressable disabled={busy} onPress={() => onAction(item.request_id, 'decline')} className="rounded-full border border-neutral-300 px-4 py-2 dark:border-neutral-700">
              <Text className="text-sm font-semibold text-neutral-700 dark:text-neutral-200">{t('messages.decline')}</Text>
            </Pressable>
            <Pressable disabled={busy} onPress={() => onAction(item.request_id, 'accept')} className="rounded-full bg-sky-500 px-4 py-2">
              <Text className="text-sm font-semibold text-white">{t('messages.accept')}</Text>
            </Pressable>
          </>
        ) : (
          <Pressable disabled={busy} onPress={() => onAction(item.request_id, 'cancel')} className="rounded-full border border-neutral-300 px-4 py-2 dark:border-neutral-700">
            <Text className="text-sm font-semibold text-neutral-700 dark:text-neutral-200">{t('messages.cancelRequest')}</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

export default function Messages() {
  const t = useTranslation();
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const router = useRouter();
  const authStatus = useAuthStore((state) => state.status);
  const userId = useAuthStore((state) => state.user?.id);
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = React.useState<'chats' | 'incoming' | 'outgoing'>('chats');
  const conversations = useInfiniteQuery({
    queryKey: ['messaging', userId, 'conversations'],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => fetchConversations(pageParam, signal, userId),
    getNextPageParam: (lastPage) => lastPage.hasMore ? lastPage.nextCursor ?? undefined : undefined,
    enabled: authStatus === 'authenticated',
    staleTime: 30_000,
  });
  const conversationItems = conversations.data?.pages.flatMap((page) => page.items) ?? [];
  const direction = activeTab === 'outgoing' ? 'outgoing' : 'incoming';
  const requests = useInfiniteQuery({
    queryKey: ['messaging', userId, 'requests', direction],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => fetchMessageRequests(direction, pageParam, signal, userId),
    getNextPageParam: (lastPage) => lastPage.hasMore ? lastPage.nextCursor ?? undefined : undefined,
    enabled: authStatus === 'authenticated' && activeTab !== 'chats',
    staleTime: 15_000,
  });
  const requestItems = requests.data?.pages.flatMap((page) => page.items) ?? [];
  const requestAction = useMutation({
    mutationFn: ({ requestId, action, expectedAccountId }: { requestId: string; action: 'accept' | 'decline' | 'cancel'; expectedAccountId?: string }) =>
      respondToMessageRequest(requestId, action, expectedAccountId),
    onSuccess: async (result, variables) => {
      if (useAuthStore.getState().user?.id !== variables.expectedAccountId) return;
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['messaging', variables.expectedAccountId, 'requests'] }),
        queryClient.invalidateQueries({ queryKey: ['messaging', variables.expectedAccountId, 'conversations'] }),
      ]);
      if (useAuthStore.getState().user?.id !== variables.expectedAccountId) return;
      if (result.conversationId) router.push({ pathname: '/messages/[conversationId]', params: { conversationId: result.conversationId } } as never);
    },
  });
  const requestActionBelongsToCurrentAccount = requestAction.variables?.expectedAccountId === userId;
  const requestActionPendingForCurrentAccount = requestAction.isPending && requestActionBelongsToCurrentAccount;
  const loadMore = () => {
    if (conversations.hasNextPage && !conversations.isFetchingNextPage && !conversations.isFetching) {
      void conversations.fetchNextPage();
    }
  };

  return (
    <View className="flex-1 bg-white dark:bg-black">
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
      <View className="flex-row items-center justify-between border-b border-neutral-100 px-4 py-3 dark:border-neutral-800">
        <Text className="text-xl font-bold text-neutral-900 dark:text-white">{t('messages.title')}</Text>
        <View className="flex-row items-center">
          <Pressable accessibilityRole="button" accessibilityLabel={t('messages.createGroup')} onPress={() => router.push('/messages/group-new' as never)} className="p-2">
            <Feather name="users" size={20} color="#1d9bf0" />
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel={t('messages.refresh')} onPress={() => conversations.refetch()} className="p-2">
            <Feather name="refresh-cw" size={20} color="#1d9bf0" />
          </Pressable>
        </View>
      </View>
      {authStatus === 'authenticated' ? (
        <View className="flex-row border-b border-neutral-100 px-3 py-2 dark:border-neutral-800">
          {([
            ['chats', t('messages.chats')],
            ['incoming', t('messages.incoming')],
            ['outgoing', t('messages.outgoing')],
          ] as const).map(([key, label]) => (
            <Pressable key={key} onPress={() => setActiveTab(key)} className={`mr-2 rounded-full px-3 py-2 ${activeTab === key ? 'bg-sky-500' : 'bg-neutral-100 dark:bg-neutral-900'}`}>
              <Text className={`text-sm font-semibold ${activeTab === key ? 'text-white' : 'text-neutral-600 dark:text-neutral-300'}`}>{label}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {authStatus !== 'authenticated' ? (
        <View className="flex-1 items-center justify-center px-8">
          <Feather name="lock" size={30} color="#1d9bf0" />
          <Text className="mt-4 text-lg font-bold text-neutral-900 dark:text-white">{t('messages.signInTitle')}</Text>
          <Pressable onPress={() => router.push('/login' as never)} className="mt-5 rounded-full bg-sky-500 px-6 py-3">
            <Text className="font-bold text-white">{t('common.signIn')}</Text>
          </Pressable>
        </View>
      ) : activeTab !== 'chats' ? (
        requests.isLoading ? (
          <View className="flex-1 items-center justify-center"><ActivityIndicator color="#1d9bf0" /></View>
        ) : requests.isError ? (
          <View className="flex-1 items-center justify-center px-8">
            <Text className="text-sm text-neutral-500">{t('messages.loadingRequestsError')}</Text>
            <Pressable onPress={() => requests.refetch()} className="mt-3 rounded-full bg-sky-500 px-5 py-2.5"><Text className="font-bold text-white">{t('common.retry')}</Text></Pressable>
          </View>
        ) : (
          <FlatList
            data={requestItems}
            keyExtractor={(item) => item.request_id}
            refreshing={requests.isRefetching}
            onRefresh={() => requests.refetch()}
            onEndReached={() => { if (requests.hasNextPage && !requests.isFetchingNextPage) void requests.fetchNextPage(); }}
            onEndReachedThreshold={0.4}
            ListHeaderComponent={requestAction.isError && requestActionBelongsToCurrentAccount ? (
              <View className="mx-4 mt-3 rounded-xl bg-red-50 px-3 py-2 dark:bg-red-950/30">
                <Text className="text-sm text-red-600 dark:text-red-300">{requestAction.error instanceof Error ? requestAction.error.message : t('messages.actionError')}</Text>
              </View>
            ) : undefined}
            ListEmptyComponent={<View className="flex-1 items-center justify-center px-8 py-20"><Feather name="mail" size={30} color="#9ca3af" /><Text className="mt-4 text-base font-semibold text-neutral-900 dark:text-white">{t('messages.noRequests')}</Text><Text className="mt-2 text-center text-sm text-neutral-500">{t('messages.requestDescription')}</Text></View>}
            renderItem={({ item }) => <MessageRequestRow item={item} direction={direction} busy={requestActionPendingForCurrentAccount} onAction={(requestId, action) => requestAction.mutate({ requestId, action, expectedAccountId: userId })} />}
            ListFooterComponent={requests.isFetchingNextPage ? <View className="py-4"><ActivityIndicator color="#1d9bf0" /></View> : undefined}
          />
        )
      ) : conversations.isLoading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color="#1d9bf0" />
          <Text className="mt-3 text-sm text-neutral-500">{t('messages.loadingConversations')}</Text>
        </View>
      ) : conversations.isError ? (
        <View className="flex-1 items-center justify-center px-8">
          <Feather name="wifi-off" size={30} color="#9ca3af" />
          <Text className="mt-4 text-base font-semibold text-neutral-900 dark:text-white">{t('messages.loadingError')}</Text>
          <Text className="mt-2 text-center text-sm text-neutral-500">{t('messages.networkHint')}</Text>
          <Pressable onPress={() => conversations.refetch()} className="mt-4 rounded-full bg-sky-500 px-5 py-2.5">
            <Text className="font-bold text-white">{t('common.retry')}</Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          data={conversationItems}
          keyExtractor={(item) => item.conversation_id}
          refreshing={conversations.isRefetching}
          onRefresh={() => conversations.refetch()}
          onEndReached={loadMore}
          onEndReachedThreshold={0.4}
          contentContainerStyle={{ flexGrow: 1 }}
          ListFooterComponent={conversations.isFetchingNextPage ? <View className="py-4"><ActivityIndicator color="#1d9bf0" /></View> : undefined}
          ListEmptyComponent={
            <View className="flex-1 items-center justify-center px-8 py-20">
              <View className="h-16 w-16 items-center justify-center rounded-full bg-sky-50 dark:bg-sky-950/40">
                <Feather name="message-circle" size={30} color="#1d9bf0" />
              </View>
              <Text className="mt-5 text-lg font-bold text-neutral-900 dark:text-white">{t('messages.emptyTitle')}</Text>
              <Text className="mt-2 text-center text-sm leading-6 text-neutral-500">{t('messages.emptyDescription')}</Text>
            </View>
          }
          renderItem={({ item }) => (
            <ConversationRow item={item} />
          )}
        />
      )}
    </View>
  );
}
