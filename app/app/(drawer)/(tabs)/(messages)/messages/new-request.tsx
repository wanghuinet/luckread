import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StatusBar, Text, TextInput, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createMessageRequest } from '~/lib/messaging-api';
import { useColorScheme } from 'nativewind';
import { useAuthStore } from '~/store/auth-store';
import { useTranslation } from '~/lib/i18n/use-translation';

export default function NewMessageRequestScreen() {
  const t = useTranslation();
  const params = useLocalSearchParams<{ recipientUserId: string; participantName?: string }>();
  const recipientUserId = Array.isArray(params.recipientUserId) ? params.recipientUserId[0] : params.recipientUserId;
  const participantName = Array.isArray(params.participantName) ? params.participantName[0] : params.participantName;
  const [body, setBody] = useState('');
  const router = useRouter();
  const queryClient = useQueryClient();
  const userId = useAuthStore(state => state.user?.id);
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const mutation = useMutation({
    mutationFn: (variables: { recipientUserId: string; body: string; expectedAccountId?: string }) =>
      createMessageRequest(variables.recipientUserId, variables.body, undefined, variables.expectedAccountId),
    onSuccess: async (_result, variables) => {
      if (useAuthStore.getState().user?.id !== variables.expectedAccountId) return;
      await queryClient.invalidateQueries({ queryKey: ['messaging', variables.expectedAccountId, 'requests', 'outgoing'] });
      if (useAuthStore.getState().user?.id !== variables.expectedAccountId) return;
      router.back();
    },
  });
  useEffect(() => {
    setBody('');
    mutation.reset();
  }, [userId]);
  const mutationBelongsToCurrentAccount = Boolean(userId && mutation.variables?.expectedAccountId === userId);
  const isPendingForCurrentAccount = mutation.isPending && mutationBelongsToCurrentAccount;
  const canSend = Boolean(userId && recipientUserId && body.trim() && !isPendingForCurrentAccount);
  const errorCode = mutationBelongsToCurrentAccount && mutation.error instanceof Error ? mutation.error.message : '';
  const errorMessage = errorCode === 'RATE_LIMITED'
    ? t('messages.requestRateLimited')
    : errorCode === 'REQUEST_ALREADY_PENDING'
      ? t('messages.requestAlreadyPending')
      : errorCode === 'PERMISSION_DENIED'
        ? t('messages.requestPermissionDenied')
        : errorCode === 'CONTACT_POLICY_ALREADY_OPEN'
          ? t('messages.requestContactAlreadyOpen')
          : errorCode || t('messages.requestSendFailed');
  return (
    <View className="flex-1 bg-white dark:bg-black">
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
      <View className="flex-row items-center justify-between border-b border-neutral-100 px-4 py-3 dark:border-neutral-800">
        <Pressable accessibilityRole="button" accessibilityLabel={t('common.back')} onPress={() => router.back()} className="p-2"><Feather name="arrow-left" size={22} color={isDark ? '#fff' : '#111'} /></Pressable>
        <Text className="text-lg font-bold text-neutral-900 dark:text-white">{t('messages.sendRequestTitle')}</Text>
        <Pressable disabled={!canSend} onPress={() => mutation.mutate({ recipientUserId: recipientUserId ?? '', body, expectedAccountId: userId })} className={`rounded-full px-4 py-2 ${canSend ? 'bg-sky-500' : 'bg-neutral-300 dark:bg-neutral-700'}`}>
          {isPendingForCurrentAccount ? <ActivityIndicator color="#fff" size="small" /> : <Text className="font-semibold text-white">{t('messages.send')}</Text>}
        </Pressable>
      </View>
      <View className="px-4 py-5">
        <Text className="text-sm text-neutral-500">{t('messages.sendTo')} {participantName || t('common.user')}</Text>
        <Text className="mt-3 text-base leading-6 text-neutral-800 dark:text-neutral-200">{t('messages.requestIntro')}</Text>
        <TextInput
          value={body}
          onChangeText={setBody}
          accessibilityLabel={t('messages.requestBodyLabel')}
          editable={!isPendingForCurrentAccount}
          multiline
          maxLength={1000}
          autoFocus
          placeholder={t('messages.requestBodyPlaceholder')}
          placeholderTextColor="#9ca3af"
          textAlignVertical="top"
          className="mt-5 min-h-36 rounded-2xl border border-neutral-200 bg-neutral-50 px-4 py-3 text-base text-neutral-900 dark:border-neutral-800 dark:bg-neutral-950 dark:text-white"
        />
        <Text className="mt-2 text-right text-xs text-neutral-400">{body.length}/1000</Text>
        {mutation.isError && mutationBelongsToCurrentAccount ? <Text className="mt-3 text-sm text-red-500">{errorMessage}</Text> : null}
        <Text className="mt-5 text-xs leading-5 text-neutral-500">{t('messages.requestPolicy')}</Text>
      </View>
    </View>
  );
}
