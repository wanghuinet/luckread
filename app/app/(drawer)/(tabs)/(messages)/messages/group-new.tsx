import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StatusBar, Text, TextInput, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createGroupConversation } from '~/lib/messaging-api';
import { parseGroupMemberIds } from '~/lib/group-member-input';
import { useColorScheme } from 'nativewind';
import { useAuthStore } from '~/store/auth-store';
import { useTranslation } from '~/lib/i18n/use-translation';

export default function NewGroupScreen() {
  const t = useTranslation();
  const [name, setName] = useState('');
  const [members, setMembers] = useState('');
  const router = useRouter();
  const queryClient = useQueryClient();
  const userId = useAuthStore(state => state.user?.id);
  const { colorScheme } = useColorScheme();
  const mutation = useMutation({
    mutationFn: (variables: { name: string; memberUserIds: string[]; expectedAccountId?: string }) =>
      createGroupConversation(variables.name, variables.memberUserIds, variables.expectedAccountId),
    onSuccess: async (result, variables) => {
      if (useAuthStore.getState().user?.id !== variables.expectedAccountId) return;
      await queryClient.invalidateQueries({ queryKey: ['messaging', variables.expectedAccountId, 'conversations'] });
      if (useAuthStore.getState().user?.id !== variables.expectedAccountId) return;
      router.replace({ pathname: '/messages/[conversationId]', params: {
        conversationId: result.conversationId, participantName: variables.name, conversationType: 'group', groupName: variables.name,
      } } as never);
    },
    onError: (error, variables) => { if (useAuthStore.getState().user?.id === variables.expectedAccountId) Alert.alert(t('group.createFailed'), error instanceof Error ? error.message : t('common.tryAgain')); },
  });
  useEffect(() => {
    setName('');
    setMembers('');
    mutation.reset();
  }, [userId]);
  const mutationBelongsToCurrentAccount = Boolean(userId && mutation.variables?.expectedAccountId === userId);
  const isPendingForCurrentAccount = mutation.isPending && mutationBelongsToCurrentAccount;
  const ids = parseGroupMemberIds(members);
  const canCreate = Boolean(userId && name.trim().length > 0 && ids.length >= 2 && ids.length <= 49 && !isPendingForCurrentAccount);
  return <View className="flex-1 bg-white dark:bg-black">
    <StatusBar barStyle={colorScheme === 'dark' ? 'light-content' : 'dark-content'} />
    <View className="flex-row items-center justify-between border-b border-neutral-100 px-4 py-3 dark:border-neutral-800">
      <Pressable accessibilityLabel={t('common.back')} onPress={() => router.back()} className="p-2"><Feather name="arrow-left" size={22} color={colorScheme === 'dark' ? '#fff' : '#111'} /></Pressable>
      <Text className="text-lg font-bold text-neutral-900 dark:text-white">{t('group.createTitle')}</Text>
      <Pressable disabled={!canCreate} onPress={() => mutation.mutate({ name: name.trim(), memberUserIds: ids, expectedAccountId: userId })} className={`rounded-full px-4 py-2 ${canCreate ? 'bg-sky-500' : 'bg-neutral-300 dark:bg-neutral-700'}`}>
        {isPendingForCurrentAccount ? <ActivityIndicator color="#fff" size="small" /> : <Text className="font-semibold text-white">{t('group.createAction')}</Text>}
      </Pressable>
    </View>
    <View className="px-4 py-5">
      <Text className="mb-2 text-sm text-neutral-500">{t('group.nameLabel')}</Text>
      <TextInput value={name} onChangeText={setName} maxLength={80} placeholder={t('group.namePlaceholder')} placeholderTextColor="#9ca3af" className="rounded-xl border border-neutral-200 px-4 py-3 text-neutral-900 dark:border-neutral-800 dark:text-white" />
      <Text className="mb-2 mt-5 text-sm text-neutral-500">{t('group.memberIdsLabel')}</Text>
      <TextInput value={members} onChangeText={setMembers} multiline placeholder={t('group.memberIdsPlaceholder')} placeholderTextColor="#9ca3af" textAlignVertical="top" className="min-h-28 rounded-xl border border-neutral-200 px-4 py-3 text-neutral-900 dark:border-neutral-800 dark:text-white" />
      <Text className="mt-2 text-xs leading-5 text-neutral-500">{t('group.creationPolicy')}</Text>
      {ids.length > 49 ? <Text className="mt-2 text-sm text-red-500">{t('group.memberLimitError')}</Text> : null}
    </View>
  </View>;
}
