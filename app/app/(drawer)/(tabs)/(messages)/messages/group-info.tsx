import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Image, Pressable, ScrollView, StatusBar, Text, TextInput, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { addGroupMembers, fetchConversationMembers, leaveGroupConversation, removeGroupMember, transferGroupOwnership } from '~/lib/messaging-api';
import { fetchUserRelationshipsPage } from '~/lib/social-screen-api';
import { resolvePublicProfileById, unwrapApiData, type ApiPublicProfile } from '~/lib/content-adapter';
import { useAuthStore } from '~/store/auth-store';
import { useColorScheme } from 'nativewind';
import { useTranslation } from '~/lib/i18n/use-translation';

type Candidate = ApiPublicProfile;
function extractIds(value: unknown): string[] {
  if (!value || typeof value !== 'object') return [];
  const record = value as Record<string, unknown>;
  const rawItems = Array.isArray(record.items) ? record.items : Array.isArray(record.users) ? record.users : [];
  return rawItems.map(item => {
    if (!item || typeof item !== 'object') return '';
    const row = item as Record<string, unknown>;
    const user = row.user && typeof row.user === 'object' ? row.user as Record<string, unknown> : row;
    return String(user.user_id ?? user.userId ?? user.id ?? '');
  }).filter(Boolean);
}
export default function GroupInfoScreen() {
  const t = useTranslation();
  const params = useLocalSearchParams<{ conversationId: string; groupName?: string }>();
  const conversationId = Array.isArray(params.conversationId) ? params.conversationId[0] : params.conversationId;
  const router = useRouter();
  const queryClient = useQueryClient();
  const userId = useAuthStore(state => state.user?.id);
  const { colorScheme } = useColorScheme();
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  useEffect(() => { setSelected([]); setSearch(''); }, [conversationId, userId]);
  const members = useQuery({
    queryKey: ['messaging', userId, 'members', conversationId],
    queryFn: ({ signal }) => fetchConversationMembers(conversationId, signal, userId),
    enabled: Boolean(conversationId),
  });
  const owner = members.data?.some(m => m.user_id === userId && m.member_role === 'owner') ?? false;
  const memberProfiles = useQuery({
    queryKey: ['messaging', userId, 'member-profiles', members.data?.map(m => m.user_id)],
    queryFn: async ({ signal }) => Promise.all((members.data ?? []).map(async member => ({
      userId: member.user_id, profile: await resolvePublicProfileById(member.user_id, signal),
    }))),
    enabled: Boolean(members.data?.length),
  });
  const profileById = new Map((memberProfiles.data ?? []).map(item => [item.userId, item.profile]));
  const following = useQuery({
    queryKey: ['messaging', userId, 'member-picker-following'],
    queryFn: async ({ signal }) => {
      if (!userId) return [];
      const result = await fetchUserRelationshipsPage(userId, 'following', { limit: 100, signal, expectedAccountId: userId });
      if (!result.response.ok) throw new Error('FOLLOWING_LIST_UNAVAILABLE');
      const page = unwrapApiData<unknown>(result.data);
      return extractIds(page);
    },
    enabled: owner && Boolean(userId),
  });
  const candidates = useQuery({
    queryKey: ['messaging', userId, 'member-picker-profiles', following.data],
    queryFn: async ({ signal }) => {
      const ids = following.data ?? [];
      const profiles = await Promise.all(ids.map(id => resolvePublicProfileById(id, signal)));
      return profiles.filter((p): p is ApiPublicProfile => Boolean(p));
    },
    enabled: owner && following.isSuccess,
  });
  const currentIds = new Set(members.data?.map(m => m.user_id) ?? []);
  const filteredCandidates = useMemo(() => (candidates.data ?? []).filter(p => {
    if (!p.id || currentIds.has(p.id)) return false;
    const term = search.trim().replace(/^@/, '').toLowerCase();
    if (!term) return true;
    return (p.username ?? '').toLowerCase().includes(term) || (p.displayName ?? '').toLowerCase().includes(term);
  }), [candidates.data, members.data, search, selected]);
  const addMutation = useMutation({
    mutationFn: (variables: { memberIds: string[]; expectedAccountId?: string }) => addGroupMembers(conversationId, variables.memberIds, variables.expectedAccountId),
    onSuccess: async (_result, variables) => { if (useAuthStore.getState().user?.id !== variables.expectedAccountId) return; setSelected([]); await queryClient.invalidateQueries({ queryKey: ['messaging', variables.expectedAccountId, 'members', conversationId] }); await queryClient.invalidateQueries({ queryKey: ['messaging', variables.expectedAccountId, 'conversations'] }); },
    onError: (e, variables) => { if (useAuthStore.getState().user?.id === variables.expectedAccountId) Alert.alert(t('group.addFailed'), e instanceof Error ? e.message : t('common.tryAgain')); },
  });
  const removeMutation = useMutation({
    mutationFn: (variables: { memberId: string; expectedAccountId?: string }) => removeGroupMember(conversationId, variables.memberId, variables.expectedAccountId),
    onSuccess: async (_result, variables) => { if (useAuthStore.getState().user?.id !== variables.expectedAccountId) return; await queryClient.invalidateQueries({ queryKey: ['messaging', variables.expectedAccountId, 'members', conversationId] }); await queryClient.invalidateQueries({ queryKey: ['messaging', variables.expectedAccountId, 'conversations'] }); },
    onError: (e, variables) => { if (useAuthStore.getState().user?.id === variables.expectedAccountId) Alert.alert(t('group.removeFailed'), e instanceof Error ? e.message : t('common.tryAgain')); },
  });
  const transferMutation = useMutation({
    mutationFn: (variables: { targetId: string; expectedAccountId?: string }) => transferGroupOwnership(conversationId, variables.targetId, variables.expectedAccountId),
    onSuccess: async (_result, variables) => { if (useAuthStore.getState().user?.id !== variables.expectedAccountId) return; await queryClient.invalidateQueries({ queryKey: ['messaging', variables.expectedAccountId, 'members', conversationId] }); await queryClient.invalidateQueries({ queryKey: ['messaging', variables.expectedAccountId, 'conversations'] }); if (useAuthStore.getState().user?.id !== variables.expectedAccountId) return; Alert.alert(t('group.transferSuccessTitle'), t('group.transferSuccessDescription')); },
    onError: (e, variables) => { if (useAuthStore.getState().user?.id === variables.expectedAccountId) Alert.alert(t('group.transferFailed'), e instanceof Error ? e.message : t('common.tryAgain')); },
  });
  const leaveMutation = useMutation({
    mutationFn: (variables: { expectedAccountId?: string }) => leaveGroupConversation(conversationId, variables.expectedAccountId),
    onSuccess: async (_result, variables) => { if (useAuthStore.getState().user?.id !== variables.expectedAccountId) return; await queryClient.invalidateQueries({ queryKey: ['messaging', variables.expectedAccountId, 'conversations'] }); if (useAuthStore.getState().user?.id !== variables.expectedAccountId) return; router.replace('/messages' as never); },
    onError: (e, variables) => { if (useAuthStore.getState().user?.id === variables.expectedAccountId) Alert.alert(t('group.leaveFailed'), e instanceof Error ? e.message : t('common.tryAgain')); },
  });
  const toggle = (id: string) => setSelected(current => current.includes(id) ? current.filter(v => v !== id) : current.length + (members.data?.length ?? 0) >= 50 ? current : [...current, id]);
  const display = (profile?: ApiPublicProfile | null, fallback?: string) => profile?.displayName?.trim() || (profile?.username ? '@' + profile.username : fallback || t('common.user'));
  return <View className="flex-1 bg-white dark:bg-black">
    <StatusBar barStyle={colorScheme === 'dark' ? 'light-content' : 'dark-content'} />
    <View className="flex-row items-center border-b border-neutral-100 px-4 py-3 dark:border-neutral-800">
      <Pressable onPress={() => router.back()} className="p-2"><Feather name="arrow-left" size={22} color={colorScheme === 'dark' ? '#fff' : '#111'} /></Pressable>
      <Text className="ml-2 flex-1 text-lg font-bold text-neutral-900 dark:text-white">{t('group.infoTitle')}</Text>
    </View>
    <ScrollView className="flex-1 px-4 py-4" keyboardShouldPersistTaps="handled">
      <Text className="text-xl font-bold text-neutral-900 dark:text-white">{params.groupName || t('group.titleFallback')}</Text>
      <Text className="mt-1 text-sm text-neutral-500">{members.data?.length ?? 0}/50 {t('group.members')}</Text>
      <Text className="mt-5 mb-2 font-semibold text-neutral-900 dark:text-white">{t('group.members')}</Text>
      {members.isLoading ? <ActivityIndicator color="#1d9bf0" /> : members.isError ? (
        <View className="items-center rounded-xl bg-red-50 px-4 py-4 dark:bg-red-950/30">
          <Text className="text-sm text-red-600 dark:text-red-300">{t('group.loadMembersError')}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={t('group.retryLoadMembers')} onPress={() => void members.refetch()} className="mt-3 rounded-full bg-sky-500 px-5 py-2">
            <Text className="font-semibold text-white">{t('common.retry')}</Text>
          </Pressable>
        </View>
      ) : members.data?.map(member => <View key={member.user_id} className="flex-row items-center border-b border-neutral-100 py-3 dark:border-neutral-800">
        <View className="h-9 w-9 items-center justify-center rounded-full bg-sky-50 dark:bg-sky-950/40">{profileById.get(member.user_id)?.avatar ? <Image source={{ uri: profileById.get(member.user_id)?.avatar as string }} className="h-9 w-9 rounded-full" /> : <Feather name="user" size={18} color="#1d9bf0" />}</View>
        <View className="ml-3 flex-1"><Text className="text-neutral-900 dark:text-white" numberOfLines={1}>{display(profileById.get(member.user_id), member.user_id)}</Text><Text className="text-xs text-neutral-500">{member.member_role === 'owner' ? t('group.owner') : t('group.member')} · @{profileById.get(member.user_id)?.username || member.user_id}</Text></View>
        {owner && member.member_role !== 'owner' ? <View className="flex-row"><Pressable disabled={transferMutation.isPending} onPress={() => Alert.alert(t('group.transferOwnerTitle'), t('group.transferOwnerConfirm'), [{text:t('common.cancel'),style:'cancel'},{text:t('group.transferOwnerAction'),onPress:()=>transferMutation.mutate({ targetId: member.user_id, expectedAccountId: userId })}])} className="p-2"><Feather name="award" size={18} color="#1d9bf0" /></Pressable><Pressable disabled={removeMutation.isPending} onPress={() => Alert.alert(t('group.removeMemberTitle'), t('group.removeMemberConfirm'), [{text:t('common.cancel'),style:'cancel'},{text:t('group.removeMemberAction'),style:'destructive',onPress:()=>removeMutation.mutate({ memberId: member.user_id, expectedAccountId: userId })}])} className="p-2"><Feather name="user-minus" size={18} color="#dc2626" /></Pressable></View> : null}
      </View>)}
      {owner ? <View className="mt-5">
        <Text className="mb-2 font-semibold text-neutral-900 dark:text-white">{t('group.addFollowedPeople')}</Text>
        <TextInput value={search} onChangeText={setSearch} placeholder={t('group.searchPeoplePlaceholder')} placeholderTextColor="#9ca3af" className="rounded-full border border-neutral-200 px-4 py-3 text-neutral-900 dark:border-neutral-800 dark:text-white" />
        {following.isLoading || candidates.isLoading ? <ActivityIndicator className="py-4" color="#1d9bf0" /> : null}
        {following.isError || candidates.isError ? (
          <View className="py-3">
            <Text className="text-sm text-red-500">{t('group.followingUnavailable')}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel={t('group.retryLoadFollowing')} onPress={() => {
              if (following.isError) void following.refetch();
              if (candidates.isError) void candidates.refetch();
            }} className="mt-2 self-start rounded-full bg-sky-500 px-4 py-2">
              <Text className="font-semibold text-white">{t('common.retry')}</Text>
            </Pressable>
          </View>
        ) : null}
        {filteredCandidates.map(profile => <Pressable key={profile.id} onPress={() => toggle(profile.id)} className="flex-row items-center border-b border-neutral-100 py-3 dark:border-neutral-800">
          {profile.avatar ? <Image source={{ uri: profile.avatar }} className="h-10 w-10 rounded-full" /> : <View className="h-10 w-10 items-center justify-center rounded-full bg-neutral-200 dark:bg-neutral-700"><Feather name="user" size={18} color="#6b7280" /></View>}
          <View className="ml-3 flex-1"><Text className="font-semibold text-neutral-900 dark:text-white">{display(profile)}</Text><Text className="text-xs text-neutral-500">@{profile.username || profile.id}</Text></View>
          <Feather name={selected.includes(profile.id) ? 'check-circle' : 'circle'} size={22} color={selected.includes(profile.id) ? '#1d9bf0' : '#9ca3af'} />
        </Pressable>)}
        {selected.length > 0 ? <View className="mt-3 flex-row flex-wrap items-center"><Text className="text-sm text-sky-600">{t('group.selectedCount')} {selected.length} {t('group.people')}</Text>{selected.map(id => { const profile = candidates.data?.find(p => p.id === id); return <Pressable key={id} onPress={() => toggle(id)} className="ml-2 mt-1 rounded-full border border-sky-200 px-3 py-1 dark:border-sky-900"><Text className="text-xs text-sky-600">{display(profile, id)} ×</Text></Pressable>; })}<Pressable onPress={() => setSelected([])} className="ml-3"><Text className="text-sm text-neutral-500">{t('common.clear')}</Text></Pressable></View> : null}
        <Pressable disabled={!selected.length || addMutation.isPending} onPress={() => addMutation.mutate({ memberIds: selected, expectedAccountId: userId })} className="mt-3 items-center rounded-full bg-sky-500 py-3 disabled:opacity-50">{addMutation.isPending ? <ActivityIndicator color="#fff" /> : <Text className="font-semibold text-white">{t('group.addSelectedMembers')}</Text>}</Pressable>
        <Text className="mt-2 text-xs text-neutral-500">{t('group.addMembersPolicy')}</Text>
      </View> : null}
      {owner ? <Text className="mt-6 text-sm text-neutral-500">{t('group.ownerLeaveHint')}</Text> : <Pressable disabled={leaveMutation.isPending} onPress={() => Alert.alert(t('group.leaveTitle'), t('group.leaveConfirm'), [{text:t('common.cancel'),style:'cancel'},{text:t('group.leaveAction'),style:'destructive',onPress:()=>leaveMutation.mutate({ expectedAccountId: userId })}])} className="mt-8 items-center rounded-full border border-red-300 py-3"><Text className="font-semibold text-red-500">{t('group.leaveAction')}</Text></Pressable>}
    </ScrollView>
  </View>;
}
