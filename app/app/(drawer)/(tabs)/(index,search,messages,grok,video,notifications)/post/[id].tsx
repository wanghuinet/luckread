import React, { useState, useRef, useMemo, useCallback, useEffect, useLayoutEffect } from 'react';
import { Alert, View, Text, ScrollView, TouchableOpacity, StyleSheet } from 'react-native';
import { useLocalSearchParams, Stack, useRouter } from 'expo-router';
import { FeedItem, FeedContent } from '~/components/FeedItem';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Grok from '~/assets/svg/tabs/grok.svg';
import AntDesign from '@expo/vector-icons/AntDesign';
import Comments from '~/components/Comments';
import { apiRequest, getApiErrorMessage } from '~/lib/api-client';
import { mapContentToFeedContent, readContentBody, unwrapApiData, type ApiContentRecord, type ApiContentSocial } from '~/lib/content-adapter';
import { readSessionToken } from '~/lib/secure-session';
import { blockUser, muteUser } from '~/lib/social-screen-api';
import { useAuthStore } from '~/store/auth-store';
import ReportPostDialog from '~/components/ReportPostDialog';
import ManualContentTranslation from '~/components/ManualContentTranslation';

import {
    BottomSheetModal,
    BottomSheetView,
    BottomSheetBackdrop
} from '@gorhom/bottom-sheet';
import { Feather } from '@expo/vector-icons';
import { MenuView, type MenuAction } from '@expo/ui/community/menu';
import { useColorScheme } from 'nativewind';
import { useTabBarScroll } from '~/components/TabBarScroll';
import { useTranslation } from '~/lib/i18n/use-translation';

type SortType = 'relevant' | 'recent' | 'liked';

export const MoreContextIcons = ({
    size = "lg",
    username = "unknown_user",
    targetUserId,
    contentId,
    postId,
}: {
    size?: 'sm' | 'lg';
    username?: string;
    targetUserId?: string | null;
    contentId?: string;
    postId?: string;
}) => {
    const router = useRouter();
    const { colorScheme } = useColorScheme();
    const isDark = colorScheme === 'dark';
    const [reportDialogOpen, setReportDialogOpen] = useState(false);
    const currentUserId = useAuthStore((state) => state.user?.id);
    const t = useTranslation();
    const isOwnTarget = Boolean(targetUserId && currentUserId && targetUserId === currentUserId);

    const openPostInteractions = () => {
        if (!postId) return;
        router.push(('/post-interactions/' + encodeURIComponent(postId)) as never);
    };

    const muteTarget = () => {
        if (!targetUserId || isOwnTarget) {
            Alert.alert(t('post.cannotMute'), t('post.authorIdUnavailable'));
            return;
        }
        void (async () => {
            try {
                const operationAccountId = currentUserId;
                if (!operationAccountId || useAuthStore.getState().user?.id !== operationAccountId) return;
                const result = await muteUser(targetUserId, operationAccountId);
                if (useAuthStore.getState().user?.id !== operationAccountId) return;
                if (!result.response.ok) throw new Error(result.error?.message || getApiErrorMessage(result.data, t('post.muteFailed'), result.response.status));
                Alert.alert(t('post.muted'), t('post.mutedDescription').replace('{username}', username));
            } catch (error) {
                if (useAuthStore.getState().user?.id === currentUserId) Alert.alert(t('post.muteFailedTitle'), error instanceof Error ? error.message : t('post.muteFailed'));
            }
        })();
    };

    const confirmBlockTarget = () => {
        if (!targetUserId || isOwnTarget) {
            Alert.alert(t('post.cannotBlock'), t('post.authorIdUnavailable'));
            return;
        }
        Alert.alert(t('post.blockConfirmTitle').replace('{username}', username), t('post.blockConfirmDescription'), [
            { text: t('common.cancel'), style: 'cancel' },
            {
                text: t('post.block'),
                style: 'destructive',
                onPress: () => {
                    void (async () => {
                        try {
                            const operationAccountId = currentUserId;
                            if (!operationAccountId || useAuthStore.getState().user?.id !== operationAccountId) return;
                            const result = await blockUser(targetUserId, operationAccountId);
                            if (useAuthStore.getState().user?.id !== operationAccountId) return;
                            if (!result.response.ok) throw new Error(result.error?.message || getApiErrorMessage(result.data, t('post.blockFailed'), result.response.status));
                            Alert.alert(t('post.blocked'), t('post.blockedDescription').replace('{username}', username));
                        } catch (error) {
                            if (useAuthStore.getState().user?.id === currentUserId) Alert.alert(t('post.blockFailedTitle'), error instanceof Error ? error.message : t('post.blockFailed'));
                        }
                    })();
                },
            },
        ]);
    };

    const actions: MenuAction[] = [
        { id: 'interactions', title: t('post.viewInteractions'), attributes: { disabled: !postId } },
        { id: 'report', title: t('post.report'), attributes: { disabled: !contentId } },
        { id: 'mute', title: t('post.muteUser').replace('{username}', username), attributes: { disabled: !targetUserId || isOwnTarget } },
        { id: 'block', title: t('post.blockUser').replace('{username}', username), attributes: { disabled: !targetUserId || isOwnTarget, destructive: true } },
    ];

    const runMenuAction = (id: string) => {
        switch (id) {
            case 'interactions': openPostInteractions(); break;
            case 'report': setReportDialogOpen(true); break;
            case 'mute': muteTarget(); break;
            case 'block': confirmBlockTarget(); break;
        }
    };

    return (
        <View className="flex-row items-center gap-3">
            <TouchableOpacity onPress={() => router.back()}>
                <Grok width={size === 'sm' ? 18 : 22} height={size === 'sm' ? 18 : 22} fill={isDark ? '#d1d5db' : '#536471'} />
            </TouchableOpacity>
            <MenuView
                actions={actions}
                colorScheme={isDark ? 'dark' : 'light'}
                onPressAction={({ nativeEvent }) => runMenuAction(nativeEvent.event)}
                style={{ width: size === 'sm' ? 28 : 32, height: size === 'sm' ? 28 : 32 }}
            >
                <View>
                    <Feather name="more-horizontal" size={size === 'sm' ? 18 : 22} color={isDark ? '#d1d5db' : '#536471'} />
                </View>
            </MenuView>
            <ReportPostDialog visible={reportDialogOpen} contentId={contentId} onClose={() => setReportDialogOpen(false)} />
        </View>
    );
};

const PostHeader = ({ username, targetUserId, contentId, postId }: { username?: string; targetUserId?: string | null; contentId: string; postId: string }) => {
    const { colorScheme } = useColorScheme();
    const isDark = colorScheme === 'dark';
    const t = useTranslation();
    const insets = useSafeAreaInsets();
    const router = useRouter();
    return (
        <View className="p-4  top-0 left-0 right-0 flex-row items-center justify-center">

            <TouchableOpacity onPress={() => { router.back() }} className="absolute left-4">
                <Feather name="arrow-left" size={22} color={isDark ? '#d1d5db' : '#536471'} />
            </TouchableOpacity>

            <Text className="text-xl font-bold text-black dark:text-white">{t('post.title')}</Text>

            <View className="absolute right-4">
                <MoreContextIcons username={username} targetUserId={targetUserId} contentId={contentId} postId={postId} />
            </View>
        </View>
    );
};



type ContentDetailResponse = ApiContentRecord & {
    data?: ApiContentRecord;
    error?: { code?: string; message?: string };
};
type SocialResponse = {
    data?: ApiContentSocial;
    error?: { code?: string; message?: string };
};
type PublicAuthor = {
    id: string;
    username?: string;
    displayName?: string | null;
    avatar?: string | null;
};

export default function PostDetailScreen() {
    const t = useTranslation();
    const { colorScheme } = useColorScheme();
    const isDark = colorScheme === 'dark';
    const params = useLocalSearchParams();
    const router = useRouter();
    const insets = useSafeAreaInsets();
    const tabBarScroll = useTabBarScroll();
    const rawId = params.id;
    const postId = Array.isArray(rawId) ? rawId[0] || '' : rawId || '';
    const viewerId = useAuthStore((state) => state.user?.id ?? null);
    const viewerIdRef = useRef<string | null>(viewerId);
    const [dataViewerId, setDataViewerId] = useState<string | null>(viewerId);
    const hasCurrentViewerData = dataViewerId === viewerId;
    const [selectedSort, setSelectedSort] = useState<SortType>('relevant');
    const sortOptions: Record<SortType, string> = { relevant: t('post.sortRelevant'), recent: t('post.sortRecent'), liked: t('post.sortLiked') };
    const [findPost, setFindPost] = useState<FeedContent | null>(null);
    const [membershipRequired, setMembershipRequired] = useState(false);
    const [loading, setLoading] = useState(true);
    const [errorMessage, setErrorMessage] = useState('');
    const [retryKey, setRetryKey] = useState(0);
    const bottomSheetModalRef = useRef<BottomSheetModal>(null);
    const snapPoints = useMemo(() => ['25%', '30%'], []);

    const handlePresentModalPress = useCallback(() => {
        bottomSheetModalRef.current?.present();
    }, []);

const handleSelectSort = useCallback((sortType: SortType) => {
        setSelectedSort(sortType);
        bottomSheetModalRef.current?.dismiss();
    }, []);

    useLayoutEffect(() => {
        viewerIdRef.current = viewerId;
    }, [viewerId]);

    useEffect(() => {
        const requestViewerId = viewerId;
        if (!postId) {
            setDataViewerId(requestViewerId);
            setErrorMessage(t('post.idMissing'));
            setLoading(false);
            return;
        }

        const controller = new AbortController();
        let active = true;
        const isCurrent = () =>
            active &&
            !controller.signal.aborted &&
            viewerIdRef.current === requestViewerId;

        setLoading(true);
        setErrorMessage('');
        setFindPost(null);
        setMembershipRequired(false);

        void (async () => {
            try {
                const { response, data } = await apiRequest<ContentDetailResponse>(
                    '/contents/' + encodeURIComponent(postId),
                    { method: 'GET', signal: controller.signal },
                );
                if (!isCurrent()) return;
                const record = unwrapApiData<ApiContentRecord>(data);
                if (!response.ok || !record || typeof record.id !== 'string') {
                    throw new Error(getApiErrorMessage(data, t('post.loadError')));
                }
                if (record.id !== postId) {
                    throw new Error(t('post.contentIdMismatch'));
                }

                const creatorId = record.creatorId || record.ownerUserId || record.creator?.id || record.author?.id;
                const tasks: Promise<unknown>[] = [
                    apiRequest<SocialResponse>(
                        '/contents/' + encodeURIComponent(postId) + '/social',
                        { method: 'GET', signal: controller.signal },
                    ).catch(() => null),
                ];
                if (creatorId && !record.creator?.username && !record.author?.username) {
                    tasks.push(
                        apiRequest<PublicAuthor & { error?: { message?: string } }>(
                            '/users/' + encodeURIComponent(creatorId),
                            { method: 'GET', signal: controller.signal },
                        ).catch(() => null),
                    );
                }

                const [socialResult, authorResult] = await Promise.all(tasks);
                if (!isCurrent()) return;

                const socialResponse = socialResult as { response?: Response; data?: unknown } | null;
                const social = socialResponse?.response?.ok
                    ? unwrapApiData<ApiContentSocial>(socialResponse.data)
                    : null;
                let hydratedRecord = record;
                if (authorResult && typeof authorResult === 'object' && 'response' in authorResult) {
                    const profileResult = authorResult as { response?: Response; data?: unknown };
                    const profile = profileResult.response?.ok
                        ? unwrapApiData<PublicAuthor>(profileResult.data)
                        : null;
                    if (profile?.id) {
                        hydratedRecord = { ...record, creator: profile };
                    }
                }

                const sessionToken = await readSessionToken().catch(() => null);
                if (!isCurrent()) return;
                const accessRequired = hydratedRecord.accessMode === 'MEMBERS_ONLY' &&
                    hydratedRecord.accessGranted !== true;
                const body = await readContentBody(hydratedRecord, controller.signal, sessionToken);
                if (!isCurrent()) return;
                const mappedPost = mapContentToFeedContent(hydratedRecord, body, social, null, sessionToken);
                setMembershipRequired(accessRequired);
                setFindPost(mappedPost);
                setDataViewerId(requestViewerId);
            } catch (error) {
                if (!isCurrent()) return;
                setDataViewerId(requestViewerId);
                setErrorMessage(error instanceof Error ? error.message : 'Could not load this post. Please retry.');
            } finally {
                if (isCurrent()) setLoading(false);
            }
        })();

        return () => {
            active = false;
            controller.abort();
        };
    }, [postId, retryKey, t, viewerId]);

    const authorHandle = findPost?.authorHandle || findPost?.poster_id || undefined;
    const membershipCreatorId = findPost?.creatorId;
    const hasMembershipCreator = typeof membershipCreatorId === 'string' &&
        /^[A-Za-z0-9][A-Za-z0-9_-]{0,255}$/.test(membershipCreatorId);
    const openMembershipPlans = useCallback(() => {
        const creatorId = findPost?.creatorId;
        if (typeof creatorId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,255}$/.test(creatorId)) return;
        const query = new URLSearchParams({
            creatorId,
            returnTo: '/post/' + postId,
        });
        router.push(('/membership-plans?' + query.toString()) as never);
    }, [findPost?.creatorId, postId, router]);

    if (!hasCurrentViewerData || loading) {
        return (
            <View className="flex-1 justify-center items-center bg-white dark:bg-black" style={{ paddingTop: insets.top }}>
                <Text className="text-neutral-500 dark:text-neutral-400">{t('post.loading')}</Text>
            </View>
        );
    }

    if (errorMessage || !findPost) {
        return (
            <View className="flex-1 justify-center items-center bg-white dark:bg-black px-6" style={{ paddingTop: insets.top }}>
                <Text className="text-neutral-500 dark:text-neutral-400 text-center">{errorMessage || t('post.notFound')}</Text>
                <TouchableOpacity
                    accessibilityRole="button"
                    className="mt-4 rounded-full bg-sky-500 px-5 py-3"
                    onPress={() => setRetryKey((value) => value + 1)}
                >
                    <Text className="font-bold text-white">{t('common.retry')}</Text>
                </TouchableOpacity>
            </View>
        );
    }

    return (
        <>
            <ScrollView
                onScroll={tabBarScroll.onScroll}
                scrollEventThrottle={tabBarScroll.scrollEventThrottle}
                className="flex-1 bg-white dark:bg-black"
                style={{ paddingTop: insets.top, paddingBottom: insets.bottom }}
                contentContainerStyle={{ flexGrow: 1 }}
            >
                <PostHeader username={authorHandle} targetUserId={findPost.creatorId || findPost.ownerUserId} contentId={postId} postId={postId} />
                <FeedItem
                    itemData={findPost}
                    detailView
                    replyDisabled={membershipRequired}
                    onDeleted={() => router.back()}
                    onReplySubmitted={() => setFindPost((current) => current
                        ? { ...current, reply_count: (current.reply_count ?? 0) + 1 }
                        : current)}
                />
                {!membershipRequired ? (
                    <ManualContentTranslation
                        contentId={postId}
                        title={findPost.message}
                        viewerId={viewerId}
                    />
                ) : null}
                {membershipRequired ? (
                    <View className="mx-4 my-4 rounded-2xl border border-amber-200 bg-amber-50 p-5 dark:border-amber-900 dark:bg-amber-950/30">
                        <View className="flex-row items-center gap-2">
                            <Feather name="lock" size={19} color="#b45309" />
                            <Text className="text-base font-extrabold text-amber-900 dark:text-amber-200">{t('post.membersOnlyTitle')}</Text>
                        </View>
                        <Text className="mt-2 text-sm leading-6 text-amber-900/80 dark:text-amber-100/80">
                            {t('post.membersOnlyDescription')}
                        </Text>
                        {hasMembershipCreator ? (
                            <TouchableOpacity
                                accessibilityRole="button"
                                onPress={openMembershipPlans}
                                className="mt-4 min-h-11 items-center justify-center rounded-full bg-sky-500 px-5 py-3"
                            >
                                <Text className="font-bold text-white">{t('post.viewMembershipPlans')}</Text>
                            </TouchableOpacity>
                        ) : (
                            <Text className="mt-3 text-sm leading-5 text-amber-900 dark:text-amber-200">
                                {t('post.membershipPlansUnavailable')}
                            </Text>
                        )}
                        <TouchableOpacity
                            accessibilityRole="button"
                            onPress={() => setRetryKey((value) => value + 1)}
                            className="mt-3 min-h-10 items-center justify-center rounded-full border border-amber-300 px-5 py-2 dark:border-amber-800"
                        >
                            <Text className="font-bold text-amber-900 dark:text-amber-200">{t('post.refreshMembership')}</Text>
                        </TouchableOpacity>
                    </View>
                ) : (
                    <View
                        className="px-4 mt-2"
                    >
                        <TouchableOpacity
                            onPress={handlePresentModalPress}
                            className="flex-row items-center mb-3"
                        >
                            <Text className="text-base font-bold text-neutral-500 dark:text-blue-400 mr-1">
                                {sortOptions[selectedSort]}
                            </Text>
                            <Feather name="chevron-down" size={18} color={isDark ? '#d1d5db' : '#536471'} />
                        </TouchableOpacity>
                        <Comments
                            contentId={postId}
                            sort={selectedSort}
                            onReplySubmitted={() => setFindPost((current) => current
                                ? { ...current, reply_count: (current.reply_count ?? 0) + 1 }
                                : current)}
                        />
                    </View>
                )}
            </ScrollView>

            <BottomSheetModal
                ref={bottomSheetModalRef}
                index={1}
                snapPoints={snapPoints}backdropComponent={props => (
                    <BottomSheetBackdrop
                        {...props}
                        appearsOnIndex={0}
                        disappearsOnIndex={-1}
                    />
                )}
                handleIndicatorStyle={{ backgroundColor: isDark ? '#52525b' : '#EEF3F4', height: 5, width: 35 }}
                backgroundStyle={{ backgroundColor: isDark ? '#09090b' : '#ffffff', borderRadius: 30 }}
            >
                <BottomSheetView style={styles.contentContainer}>
                    <Text className="text-lg font-extrabold text-black dark:text-white text-center">{t('post.sortReplies')}</Text>
                    {Object.entries(sortOptions).map(([key, value]) => (
                        <TouchableOpacity
                            key={key}
                            onPress={() => handleSelectSort(key as SortType)}
                            className="flex-row justify-between items-center py-3 px-4"
                        >
                            <Text className="text-base font-semibold text-black dark:text-white">{value}</Text>
                            {selectedSort === key ? (
                                <View className="w-[22px] h-[22px] bg-[#1D9BF0] flex items-center justify-center rounded-full">
                                    <Feather name="check" size={16} color={'white'} />
                                </View>
                            ) : (
                                <View className="w-[22px] h-[22px] border-2 border-gray-400 rounded-full" />
                            )}
                        </TouchableOpacity>
                    ))}
                </BottomSheetView>
            </BottomSheetModal>
        </>
    );
}

const styles = StyleSheet.create({
    contentContainer: {
        flex: 1,
        padding: 4,
    },
});