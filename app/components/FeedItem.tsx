import React, { useEffect, useReducer, useState } from 'react';
import {
    Text,
    TouchableOpacity,
    View,
    ActivityIndicator,
    Platform,
    Alert,
    FlatList,
    Modal,
    StatusBar,
    useWindowDimensions,
    StyleSheet,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { useColorScheme } from "nativewind";
import { StyledExpoImage as Image } from "~/components/Image"
import { Galeria } from '@nandorojo/galeria';
import Comment from "~/assets/svg/comment.svg"
import Repost from "~/assets/svg/repost.svg"
import Like from "~/assets/svg/like.svg"
import Save from "~/assets/svg/save.svg"
import Share from "~/assets/svg/share.svg"
import Views from "~/assets/svg/views.svg"
import { ImageProps } from 'expo-image';
import { router, useRouter } from 'expo-router';
import LikeButton from './LikeButton';
import FollowButton from './FollowButton';
import { VideoView, useVideoPlayer } from 'expo-video';
import { getLocaleTag, type LocaleId } from '~/lib/i18n/locale';
import { useLocaleStore } from '~/lib/i18n/locale-store';
import { EngagementActions } from './EngagementActions';
import { MenuView, type MenuAction } from '@expo/ui/community/menu';
import { apiRequest, getApiErrorMessage } from '~/lib/api-client';
import { fetchPublishedMediaAltText } from '~/lib/media-alt-text';
import { useAuthStore } from '~/store/auth-store';
import { blockUser, muteUser } from '~/lib/social-screen-api';
import { setProfilePin, useProfilePinSnapshot } from '~/lib/profile-pin-state';
import ReportPostDialog from './ReportPostDialog';
import SocialPoll from './SocialPoll';
import QuotePostPreview from './QuotePostPreview';
import PostThreadPreview from './PostThreadPreview';
import { getXDesignColors, X_DESIGN_TOKENS } from '~/constants/x-design-tokens';
import { useTranslation } from '~/lib/i18n/use-translation';


type ProfileImageSize = 'xxs' | 'xs' | 's' | 'm' | 'l';
type ProfileImageProps = ImageProps & { displaySize?: ProfileImageSize; className?: string, is_organization?: boolean };
type ProfileImageReducerState = { isLoading: boolean; hasError: boolean };
type ProfileImageReducerActions = { type: 'loaded' } | { type: 'error' };

const PROFILE_IMAGE_DIMENSIONS: Record<ProfileImageSize, number> = {
    xxs: 20,
    xs: 30,
    s: 40,
    m: 60,
    l: 100,
};

export const PROFILE_IMAGE_SIZE_MAP = { ...PROFILE_IMAGE_DIMENSIONS };


export type FeedMediaAttachment = {
    src: string;
    kind: 'image' | 'video';
    headers?: Record<string, string>;
    requiresAuthentication?: boolean;
    alt?: string;
};

export interface FeedContent {
    contentId?: string;
    isProfilePinned?: boolean;
    contentType?: 'article' | 'post' | 'video' | string;
    accessMode?: 'PUBLIC' | 'MEMBERS_ONLY';
    accessGranted?: boolean;
    etag?: string;
    ownerUserId?: string;
    creatorId?: string | null;
    poster_id: string;
    authorName?: string;
    authorHandle?: string;
    authorImageUrl?: string;
    authorImageHeaders?: Record<string, string>;
    posted_time: number;
    message: string;
    media_url?: string;
    media_items?: FeedMediaAttachment[];
    mediaWarning?: 'NUDITY' | 'VIOLENCE' | 'SENSITIVE' | null;
    like_count?: number;
    retweet_count?: number;
    reply_count?: number;
    view_count?: string;
    is_organization?: boolean;
    verified_badge?: string;
    save_count?: number;
    category?: string;
}


const formatTime = (timestamp: number, isDetailView: boolean, locale: LocaleId): string => {
    const date = new Date(timestamp * 1000);
    const localeTag = getLocaleTag(locale);

    if (isDetailView) {
        return new Intl.DateTimeFormat(localeTag, {
            hour: 'numeric',
            minute: '2-digit',
            month: 'short',
            day: 'numeric',
            year: 'numeric',
        }).format(date);
    }

    const elapsedSeconds = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
    const relative = new Intl.RelativeTimeFormat(localeTag, { numeric: 'auto', style: 'short' });

    if (elapsedSeconds < 60) return relative.format(-elapsedSeconds, 'second');
    if (elapsedSeconds < 3600) return relative.format(-Math.floor(elapsedSeconds / 60), 'minute');
    if (elapsedSeconds < 86400) return relative.format(-Math.floor(elapsedSeconds / 3600), 'hour');
    if (elapsedSeconds < 604800) return relative.format(-Math.floor(elapsedSeconds / 86400), 'day');

    return new Intl.DateTimeFormat(localeTag, { month: 'short', day: 'numeric' }).format(date);
};


export const ProfileImage: React.FC<ProfileImageProps> = ({ style, displaySize = 's', className = '', is_organization = false, ...imageProps }) => {
    const [{ isLoading, hasError }, dispatch] = useReducer(
        (state: ProfileImageReducerState, action: ProfileImageReducerActions): ProfileImageReducerState => {
            if (action.type === 'loaded') return { isLoading: false, hasError: false };
            if (action.type === 'error') return { isLoading: false, hasError: true };
            return state;
        },
        { isLoading: true, hasError: false }
    );

    const dimension = PROFILE_IMAGE_DIMENSIONS[displaySize];
    const dimensionStyle = { width: dimension, height: dimension };

    if (hasError) {
        return <Feather name="user" size={dimension} color="grey" style={dimensionStyle} />;
    }

    return (
        <View className={`py-1.5 ${is_organization ? 'rounded-md' : 'rounded-full'}  ${className}  `}>
            {isLoading && (
                <View
                    style={dimensionStyle}
                    className="absolute justify-center items-center bg-neutral-200 dark:bg-neutral-700 rounded-md"
                >
                    <ActivityIndicator size="small" color="grey" />
                </View>
            )}
            <Image
                {...imageProps}
                onError={() => dispatch({ type: 'error' })}
                onLoad={() => dispatch({ type: 'loaded' })}
                contentFit="cover"
                style={[dimensionStyle, style]}
                className={is_organization ? 'rounded-md' : 'rounded-full'}
            />
        </View>
    );
};


// Feed attachments must not allocate native decoders while merely scrolling.
// Only the attachment the reader explicitly opens creates a player.
let activeFeedVideoPlayer: { pause: () => void } | null = null;

const ActiveFeedVideoPlayer = ({ uri, headers }: { uri: string; headers?: Record<string, string> }) => {
    const source = headers ? { uri, headers } : uri;
    const player = useVideoPlayer(source, (instance) => {
        activeFeedVideoPlayer?.pause();
        activeFeedVideoPlayer = instance;
        instance.loop = false;
        instance.play();
    });

    useEffect(() => {
        // Native controls can resume a previously paused row. Observe actual
        // playback state as well as initial activation so only one feed player
        // can remain playing at a time.
        const subscription = player.addListener('playingChange', ({ isPlaying }) => {
            if (!isPlaying) return;
            if (activeFeedVideoPlayer && activeFeedVideoPlayer !== player) {
                activeFeedVideoPlayer.pause();
            }
            activeFeedVideoPlayer = player;
        });

        return () => {
            subscription.remove();
            player.pause();
            if (activeFeedVideoPlayer === player) activeFeedVideoPlayer = null;
        };
    }, [player]);

    return (
        <VideoView
            player={player}
            style={{ width: '100%', aspectRatio: 1 }}
            contentFit="contain"
            nativeControls
            fullscreenOptions={{ enable: true }}
            allowsPictureInPicture={false}
        />
    );
};

const FeedVideoAttachment = ({ uri, headers }: { uri: string; headers?: Record<string, string> }) => {
    const t = useTranslation();
    const [activated, setActivated] = useState(false);

    if (activated) return <ActiveFeedVideoPlayer uri={uri} headers={headers} />;

    return (
        <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={t('post.playVideo')}
            accessibilityHint={t('post.playVideoHint')}
            activeOpacity={0.9}
            onPress={() => setActivated(true)}
            style={{
                width: '100%',
                aspectRatio: 1,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: '#111827',
            }}
        >
            <Feather name="play-circle" size={52} color="#ffffff" />
            <Text className="mt-2 text-sm font-semibold text-white">{t('post.tapToPlayVideo')}</Text>
        </TouchableOpacity>
    );
};

const FeedMediaGallery = ({
    items,
    contentId = '',
    mediaWarning = null,
    detailView = false,
}: {
    items: FeedMediaAttachment[];
    contentId?: string;
    mediaWarning?: 'NUDITY' | 'VIOLENCE' | 'SENSITIVE' | null;
    detailView?: boolean;
}) => {
    const t = useTranslation();
    const [viewerStartIndex, setViewerStartIndex] = useState<number | null>(null);
    const [viewerIndex, setViewerIndex] = useState(0);
    const [resolvedAltText, setResolvedAltText] = useState<Record<string, string>>({});
    const mediaSourceKey = JSON.stringify(items.map((media) => media.src));
    const mediaRevealKey = contentId + ':' + (mediaWarning ?? 'none') + ':' + mediaSourceKey;
    const [revealedMediaKey, setRevealedMediaKey] = useState<string | null>(null);
    const mediaRevealed = !mediaWarning || revealedMediaKey === mediaRevealKey;
    const { width, height } = useWindowDimensions();
    const insets = useSafeAreaInsets();
    const altTextRequestKey = JSON.stringify(
        items.filter((media) => media.kind === 'image' && !media.alt?.trim()).slice(0, 4).map((media) => media.src),
    );

    useEffect(() => {
        const urls = JSON.parse(altTextRequestKey) as string[];
        setResolvedAltText({});
        // Do not fetch image descriptions before the reader explicitly reveals a warned post.
        if (mediaWarning && !mediaRevealed) return;
        if (urls.length === 0) return;
        let active = true;
        const controller = new AbortController();
        void fetchPublishedMediaAltText(urls, controller.signal).then((descriptions) => {
            if (active) setResolvedAltText(descriptions);
        }).catch(() => {
            if (active) setResolvedAltText({});
        });
        return () => {
            active = false;
            controller.abort();
        };
    }, [altTextRequestKey, mediaWarning, mediaRevealed]);

    if (items.length === 0) return null;

    const accessibleItems = items.map((media) => ({
        ...media,
        alt: media.alt || resolvedAltText[media.src] || (media.kind === 'video' ? t('post.videoAttachment') : t('post.imageAttachment')),
    }));
    const imageItems = accessibleItems.filter((media) => media.kind === 'image');
    const requiresAuthenticatedViewer = imageItems.some(
        (media) => media.requiresAuthentication || Boolean(media.headers),
    );

    let imageIndex = 0;
    const mediaContent = (
        <View className={detailView ? "mt-4 flex-row flex-wrap gap-2" : "mt-2 flex-row flex-wrap gap-2"}>
            {accessibleItems.map((media, index) => {
                const currentImageIndex = media.kind === 'image' ? imageIndex++ : -1;
                return (
                    <View
                        key={media.src + '-' + index}
                        className={items.length === 1
                            ? "w-full overflow-hidden rounded-xl bg-neutral-100 dark:bg-neutral-900"
                            : "w-[48%] overflow-hidden rounded-xl bg-neutral-100 dark:bg-neutral-900"}
                    >
                        {media.kind === 'video' ? (
                            <FeedVideoAttachment uri={media.src} headers={media.headers} />
                        ) : requiresAuthenticatedViewer ? (
                            <TouchableOpacity
                                accessibilityRole="button"
                                accessibilityLabel={t('post.viewImage').replace('{alt}', media.alt)}
                                accessibilityHint={t('post.openImageViewerHint')}
                                activeOpacity={0.9}
                                onPress={() => {
                                    setViewerStartIndex(currentImageIndex);
                                    setViewerIndex(currentImageIndex);
                                }}
                            >
                                <Image
                                    source={{ uri: media.src, headers: media.headers }}
                                    className="w-full aspect-square"
                                    contentFit="cover"
                                    accessible
                                    accessibilityLabel={media.alt}
                                />
                            </TouchableOpacity>
                        ) : (
                            <Galeria.Image index={currentImageIndex}>
                                <Image
                                    source={{ uri: media.src }}
                                    className="w-full aspect-square"
                                    contentFit="cover"
                                    accessible
                                    accessibilityLabel={media.alt}
                                />
                            </Galeria.Image>
                        )}
                    </View>
                );
            })}
        </View>
    );

    return (
        <>
            {mediaWarning && !mediaRevealed ? (
                <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel={t('post.sensitiveMediaLabel')}
                    accessibilityHint={t('post.sensitiveMediaHint')}
                    activeOpacity={0.9}
                    onPress={() => setRevealedMediaKey(mediaRevealKey)}
                    className={detailView
                        ? "mt-4 min-h-[220px] w-full items-center justify-center gap-3 rounded-xl bg-neutral-900 px-6 py-8"
                        : "mt-2 min-h-[220px] w-full items-center justify-center gap-3 rounded-xl bg-neutral-900 px-6 py-8"}
                >
                    <Feather name="eye-off" size={28} color="#d1d5db" />
                    <Text className="text-base font-semibold text-white">{t('post.sensitiveMediaTitle')}</Text>
                    <Text className="text-center text-sm leading-5 text-neutral-300">
                        {mediaWarning === 'NUDITY' ? t('post.sensitiveMediaNudity') : mediaWarning === 'VIOLENCE' ? t('post.sensitiveMediaViolence') : t('post.sensitiveMediaOther')}
                    </Text>
                    <View className="rounded-full border border-neutral-500 px-5 py-2">
                        <Text className="text-sm font-semibold text-white">{t('post.revealMedia')}</Text>
                    </View>
                </TouchableOpacity>
            ) : (
            <>
            {!requiresAuthenticatedViewer && imageItems.length > 0 ? (
                <Galeria urls={imageItems.map((media) => media.src)}>
                    {mediaContent}
                </Galeria>
            ) : mediaContent}

            {requiresAuthenticatedViewer && viewerStartIndex !== null ? (
                <Modal
                    visible
                    animationType="fade"
                    onRequestClose={() => setViewerStartIndex(null)}
                    statusBarTranslucent
                >
                    <StatusBar hidden />
                    <View style={{ flex: 1, backgroundColor: '#000000' }}>
                        <FlatList
                            data={imageItems}
                            horizontal
                            pagingEnabled
                            initialScrollIndex={viewerStartIndex}
                            getItemLayout={(_, index) => ({
                                length: width,
                                offset: width * index,
                                index,
                            })}
                            keyExtractor={(media, index) => media.src + '-' + index}
                            showsHorizontalScrollIndicator={false}
                            onMomentumScrollEnd={(event) => {
                                setViewerIndex(Math.round(event.nativeEvent.contentOffset.x / width));
                            }}
                            renderItem={({ item }) => (
                                <View
                                    style={{
                                        width,
                                        height,
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                    }}
                                >
                                    <Image
                                        source={{ uri: item.src, headers: item.headers }}
                                        style={{ width, height }}
                                        contentFit="contain"
                                        accessible
                                        accessibilityLabel={item.alt}
                                    />
                                </View>
                            )}
                        />
                        <TouchableOpacity
                            accessibilityRole="button"
                            accessibilityLabel={t('post.closeImageViewer')}
                            accessibilityHint={t('post.closeImageViewerHint')}
                            onPress={() => setViewerStartIndex(null)}
                            style={{
                                position: 'absolute',
                                top: insets.top + 12,
                                right: 20,
                                zIndex: 10,
                                width: 42,
                                height: 42,
                                borderRadius: 21,
                                alignItems: 'center',
                                justifyContent: 'center',
                                backgroundColor: '#262626',
                            }}
                        >
                            <Feather name="x" size={24} color="#ffffff" />
                        </TouchableOpacity>
                        {imageItems.length > 1 ? (
                            <Text
                                style={{
                                    position: 'absolute',
                                    top: insets.top + 22,
                                    alignSelf: 'center',
                                    color: '#ffffff',
                                    fontSize: 13,
                                }}
                            >
                                {viewerIndex + 1} / {imageItems.length}
                            </Text>
                        ) : null}
                    </View>
                </Modal>
            ) : null}
            </>
            )}
        </>
    );
};

interface FeedItemProps {
    itemData: FeedContent;
    onPress?: () => void;
    detailView?: boolean;
    onDeleted?: (contentId: string) => void;
    onCommentPress?: () => void;
    replyDisabled?: boolean;
    onReplySubmitted?: (contentId: string) => void;
}


export const FeedItem: React.FC<FeedItemProps> = ({ itemData, onPress, detailView, onDeleted, onCommentPress, replyDisabled, onReplySubmitted }) => {
    const t = useTranslation();
    const locale = useLocaleStore((state) => state.locale);
    const { colorScheme } = useColorScheme();
    const palette = getXDesignColors(colorScheme);
    const effectiveReplyDisabled = replyDisabled ?? (
        itemData.accessMode === 'MEMBERS_ONLY' && itemData.accessGranted !== true
    );


    const mediaItems = itemData.media_items?.length
        ? itemData.media_items
        : itemData.media_url
            ? [{
                src: itemData.media_url,
                kind: 'image' as const,
                requiresAuthentication: itemData.accessMode === 'MEMBERS_ONLY',
            }]
            : [];


    const authorName = itemData.authorName || t('common.user');
    const authorHandle = itemData.authorHandle || 'unknown';
    const profileIdentifier = itemData.contentId && itemData.poster_id && itemData.poster_id !== 'unknown'
        ? itemData.poster_id
        : authorHandle;
    const authorImageUrl = itemData.authorImageUrl || '';
    const authorImageHeaders = itemData.authorImageHeaders;
    const isOrganization = itemData.is_organization || false;
    const verified_badge = itemData?.verified_badge;

    const router = useRouter();
    const sessionStatus = useAuthStore((state) => state.status);
    const currentUser = useAuthStore((state) => state.user);
    const [reportDialogOpen, setReportDialogOpen] = useState(false);
    const isOwnPost = sessionStatus === 'authenticated' && Boolean(itemData.contentId && currentUser?.id && (itemData.ownerUserId === currentUser.id || itemData.creatorId === currentUser.id));
    const profilePinSnapshot = useProfilePinSnapshot(isOwnPost ? currentUser?.id : null);
    const hasAuthoritativePinState = profilePinSnapshot.userId === currentUser?.id && profilePinSnapshot.loaded;
    const isProfilePinned = hasAuthoritativePinState
        ? profilePinSnapshot.contentId === itemData.contentId
        : itemData.isProfilePinned === true;

    const toggleProfilePin = () => {
        const contentId = itemData.contentId;
        if (!contentId || !isOwnPost || !currentUser?.id) return;
        if (profilePinSnapshot.loading || profilePinSnapshot.pending) {
            Alert.alert(t('post.pinSyncing'), t('post.pinWait'));
            return;
        }
        const nextPinned = !isProfilePinned;
        void (async () => {
            const result = await setProfilePin(currentUser.id, contentId, nextPinned);
            if (!result.ok) {
                Alert.alert(
                    nextPinned ? t('post.pinFailed') : t('post.unpinFailed'),
                    result.message || t('common.tryAgain'),
                );
                return;
            }
            Alert.alert(
                nextPinned ? t('post.pinned') : t('post.unpinned'),
                nextPinned ? t('post.pinSuccess') : t('post.unpinSuccess'),
            );
        })();
    };



    const beginEditOwnPost = () => {
        const contentId = itemData.contentId;
        if (!contentId || !isOwnPost) return;
        Alert.alert(
            t('post.editConfirmTitle'),
            t('post.editConfirmDescription'),
            [
                { text: t('common.cancel'), style: 'cancel' },
                { text: t('post.unpublishAndEdit'), onPress: () => {
                    void (async () => {
                        try {
                            const readLatest = async () => {
                                const result = await apiRequest<any>('/contents/' + encodeURIComponent(contentId), { method: 'GET', expectedAccountId: currentUser?.id });
                                if (!result.response.ok) throw new Error(result.error?.message || getApiErrorMessage(result.data, t('post.loadError'), result.response.status));
                                const envelope = result.data as any;
                                const record = envelope?.data?.id ? envelope.data : envelope?.doc?.id ? envelope.doc : envelope;
                                if (!record?.id) throw new Error(t('post.loadError'));
                                if (record.ownerUserId && currentUser?.id && record.ownerUserId !== currentUser.id) {
                                    throw new Error(t('post.ownPostOnly'));
                                }
                                return {
                                    state: typeof record.state === 'string' ? record.state : '',
                                    etag: typeof record.etag === 'string' ? record.etag : result.response.headers.get('ETag') || '',
                                    contentType: record.contentType,
                                };
                            };
                            const transition = async (to: 'UNPUBLISHED' | 'DRAFT', etag: string) => {
                                assertActiveOwner();
                                const result = await apiRequest<any>('/contents/' + encodeURIComponent(contentId) + '/state', {
                                    method: 'POST',
                                    headers: { 'If-Match': etag },
                                    idempotencyKey: 'native-post-edit-' + to.toLowerCase() + ':' + contentId + ':' + etag,
                                    body: JSON.stringify({ to }),
                                    expectedAccountId: currentUser?.id,
                                });
                                if (!result.response.ok) {
                                    throw new Error(result.error?.message || getApiErrorMessage(result.data, t('post.loadError'), result.response.status));
                                }
                                assertActiveOwner();
                                const envelope = result.data as any;
                                const record = envelope?.data ?? envelope;
                                const nextEtag = typeof record?.etag === 'string' ? record.etag : result.response.headers.get('ETag') || '';
                                if (!nextEtag) throw new Error(t('post.versionMissing'));
                                return { state: typeof record?.to === 'string' ? record.to : to, etag: nextEtag, contentType: 'post' };
                            };

                            assertActiveOwner();
                            let current = await readLatest();
                            assertActiveOwner();
                            if (current.contentType !== 'post') throw new Error(t('post.unsupportedContentType'));
                            if (!current.etag) throw new Error(t('post.versionMissing'));
                            if (current.state === 'PUBLISHED') {
                                current = await transition('UNPUBLISHED', current.etag);
                            }
                            if (current.state === 'UNPUBLISHED') {
                                current = await transition('DRAFT', current.etag);
                            }
                            if (current.state !== 'DRAFT') throw new Error(t('post.editUnsupportedState'));
                            router.push(('/publish?contentId=' + encodeURIComponent(contentId)) as never);
                        } catch (error) {
                            if (useAuthStore.getState().user?.id === currentUser?.id) Alert.alert(t('post.cannotEdit'), error instanceof Error ? error.message : t('common.tryAgain'));
                        }
                    })();
                } },
            ],
        );
    };

    const assertActiveOwner = () => {
        if (sessionStatus !== 'authenticated' || !currentUser?.id || useAuthStore.getState().user?.id !== currentUser.id) {
            throw new Error(t('post.accountChanged'));
        }
    };

    const targetUserId = itemData.creatorId || itemData.ownerUserId || '';

    const muteAuthor = () => {
        if (!targetUserId || isOwnPost) {
            Alert.alert(t('post.cannotMute'), t('post.authorIdUnavailable'));
            return;
        }
        void (async () => {
            try {
                assertActiveOwner();
                const result = await muteUser(targetUserId, currentUser?.id);
                assertActiveOwner();
                if (!result.response.ok) {
                    throw new Error(result.error?.message || getApiErrorMessage(result.data, t('post.muteFailed'), result.response.status));
                }
                Alert.alert(t('post.muted'), t('post.mutedDescription').replace('{username}', authorHandle));
            } catch (error) {
                if (useAuthStore.getState().user?.id === currentUser?.id) Alert.alert(t('post.muteFailedTitle'), error instanceof Error ? error.message : t('post.muteFailed'));
            }
        })();
    };

    const confirmBlockAuthor = () => {
        if (!targetUserId || isOwnPost) {
            Alert.alert(t('post.cannotBlock'), t('post.authorIdUnavailable'));
            return;
        }
        Alert.alert(
            t('post.blockConfirmTitle').replace('{username}', authorHandle),
            t('post.blockConfirmDescription'),
            [
                { text: t('common.cancel'), style: 'cancel' },
                {
                    text: t('post.block'),
                    style: 'destructive',
                    onPress: () => {
                        void (async () => {
                            try {
                                assertActiveOwner();
                                const result = await blockUser(targetUserId, currentUser?.id);
                                assertActiveOwner();
                                if (!result.response.ok) {
                                    throw new Error(result.error?.message || getApiErrorMessage(result.data, t('post.blockFailed'), result.response.status));
                                }
                                Alert.alert(t('post.blocked'), t('post.blockedDescription').replace('{username}', authorHandle));
                            } catch (error) {
                                if (useAuthStore.getState().user?.id === currentUser?.id) Alert.alert(t('post.blockFailedTitle'), error instanceof Error ? error.message : t('post.blockFailed'));
                            }
                        })();
                    },
                },
            ],
        );
    };

    const removeOwnPost = () => {
        const contentId = itemData.contentId;
        if (!contentId || !isOwnPost) return;
        Alert.alert(t('post.deleteTitle'), t('post.deleteConfirm'), [
            { text: t('common.cancel'), style: 'cancel' },
            { text: t('post.delete'), style: 'destructive', onPress: () => {
                void (async () => {
                    try {
                        // Always read the current ETag; the timeline version may be stale.
                        assertActiveOwner();
                        const latest = await apiRequest<any>('/contents/' + encodeURIComponent(contentId), { method: 'GET', expectedAccountId: currentUser?.id });
                        assertActiveOwner();
                        if (!latest.response.ok) {
                            throw new Error(latest.error?.message || getApiErrorMessage(latest.data, t('post.loadError'), latest.response.status));
                        }
                        const payload = latest.data as any;
                        const record = payload?.data?.id ? payload.data : payload?.doc?.id ? payload.doc : payload;
                        if (!record?.id) throw new Error(t('post.loadError'));
                        if (record.contentType && record.contentType !== 'post') throw new Error(t('post.unsupportedContentType'));
                        if (record.ownerUserId && currentUser?.id && record.ownerUserId !== currentUser.id) {
                            throw new Error(t('post.ownPostOnly'));
                        }
                        const etag = typeof record.etag === 'string'
                            ? record.etag
                            : latest.response.headers.get('ETag') || '';
                        if (!etag) throw new Error(t('post.versionMissing'));
                        assertActiveOwner();
                        const result = await apiRequest('/contents/' + encodeURIComponent(contentId), {
                            method: 'DELETE',
                            headers: { 'If-Match': etag },
                            idempotencyKey: 'native-content-delete:' + contentId + ':' + etag,
                            expectedAccountId: currentUser?.id,
                        });
                        assertActiveOwner();
                        if (!result.response.ok) {
                            throw new Error(result.error?.message || getApiErrorMessage(result.data, t('post.deleteFailed'), result.response.status));
                        }
                        onDeleted?.(contentId);
                        Alert.alert(t('post.deletedTitle'), t('post.deleted'));
                    } catch (error) {
                        if (useAuthStore.getState().user?.id === currentUser?.id) Alert.alert(t('post.deleteFailedTitle'), error instanceof Error ? error.message : t('post.deleteFailed'));
                    }
                })();
            } },
        ]);
    };



    const openPostInteractions = () => {
        const postId = itemData.contentId;
        if (!postId) {
            Alert.alert(t('post.cannotViewInteractions'), t('post.idMissing'));
            return;
        }
        router.push(('/post-interactions/' + encodeURIComponent(postId)) as never);
    };

    const goToPost = () => {
        const postId = itemData.contentId;
        if (postId) {
            router.push(`/post/${postId}`);
        } else {
            console.warn("Post ID is missing, cannot navigate");
        }
    };

    const contextMenuActions: MenuAction[] = [
        { id: 'view-post', title: t('post.viewPost') },
        ...(isOwnPost ? [
            { id: 'pin-profile-post', title: isProfilePinned ? t('post.unpinProfile') : t('post.pinProfile'), attributes: { disabled: profilePinSnapshot.pending || profilePinSnapshot.loading } },
            { id: 'edit-own-post', title: t('post.edit') },
            { id: 'delete-own-post', title: t('post.delete'), attributes: { destructive: true } },
        ] : []),
    ];

    const dropdownMenuActions: MenuAction[] = [
        ...(isOwnPost ? [
            { id: 'pin-profile-post', title: isProfilePinned ? t('post.unpinProfile') : t('post.pinProfile'), attributes: { disabled: profilePinSnapshot.pending || profilePinSnapshot.loading } },
            { id: 'edit-own-post', title: t('post.edit') },
            { id: 'delete-own-post', title: t('post.delete'), attributes: { destructive: true } },
        ] : []),
        ...(itemData.contentId && itemData.contentType === 'post' ? [{ id: 'quote-post', title: t('post.quotePost') }] : []),
        { id: 'view-post', title: t('post.viewPost'), attributes: { disabled: !itemData.contentId } },
        { id: 'interactions', title: t('post.viewInteractions'), attributes: { disabled: !itemData.contentId } },
        { id: 'report', title: t('post.report'), attributes: { disabled: !itemData.contentId } },
        ...(!isOwnPost && targetUserId ? [{
            id: 'user-actions',
            title: '@' + authorHandle,
            subactions: [
                { id: 'mute', title: t('post.muteUser').replace('{username}', authorHandle) },
                { id: 'block', title: t('post.blockUser').replace('{username}', authorHandle), attributes: { destructive: true } },
            ],
        }] : []),
    ];

    const runMenuAction = (actionId: string) => {
        switch (actionId) {
            case 'quote-post':
                if (itemData.contentId) router.push({ pathname: '/publish', params: { quoteContentId: itemData.contentId } } as never);
                break;
            case 'view-post': goToPost(); break;
            case 'pin-profile-post': toggleProfilePin(); break;
            case 'edit-own-post': beginEditOwnPost(); break;
            case 'delete-own-post': removeOwnPost(); break;
            case 'interactions': openPostInteractions(); break;
            case 'report': setReportDialogOpen(true); break;
            case 'mute': muteAuthor(); break;
            case 'block': confirmBlockAuthor(); break;
        }
    };

    const feedCard = (
        <View
            style={{
                paddingHorizontal: X_DESIGN_TOKENS.spacing.feedHorizontal,
                paddingVertical: X_DESIGN_TOKENS.spacing.feedVertical,
                borderBottomWidth: StyleSheet.hairlineWidth,
                borderBottomColor: palette.border,
            }}
        >
            {isProfilePinned ? (
                <View className="ml-11 mb-1 flex-row items-center gap-1">
                    <Feather name="bookmark" size={13} color={colorScheme === 'dark' ? '#a3a3a3' : '#737373'} />
                    <Text className="text-xs font-semibold text-neutral-500 dark:text-neutral-400">{t('post.pinnedLabel')}</Text>
                </View>
            ) : null}
            <View className="flex-row">
                <ProfileImage source={{ uri: authorImageUrl, headers: authorImageHeaders }} displaySize="s" is_organization={isOrganization} />
                <View className="ml-2 flex-1">
                    <View className="flex-row items-start justify-between">
                        <TouchableOpacity
                            accessibilityRole="button"
                            accessibilityLabel={t('post.viewAuthor').replace('{username}', authorHandle)}
                            accessibilityHint={t('post.viewAuthorHint')}
                            style={{ flex: 1, marginRight: 8 }}
                            onPress={() => router.push('/profile/' + encodeURIComponent(profileIdentifier))}
                        >
                            <View className="flex-row flex-wrap items-center">
                                <Text style={{ fontSize: X_DESIGN_TOKENS.typography.author, fontWeight: '700', color: palette.text, marginRight: 4 }}>{authorName}</Text>
                                {verified_badge && (
                                    <Image
                                        source={{ uri: verified_badge }}
                                        className="w-4 h-4"
                                        onError={(e) => console.log('Failed to load verified badge:', e.error)}
                                    />
                                )}
                                <Text style={{ fontSize: X_DESIGN_TOKENS.typography.metadata, color: palette.muted, marginRight: 4, marginLeft: 2 }}>@{authorHandle}</Text>
                                <Text style={{ fontSize: X_DESIGN_TOKENS.typography.metadata, color: palette.muted }}>· {formatTime(itemData.posted_time, false, locale)}</Text>
                            </View>
                        </TouchableOpacity>
                        {!detailView && (
                            <MenuView
                                actions={dropdownMenuActions}
                                colorScheme={colorScheme === 'dark' ? 'dark' : 'light'}
                                onPressAction={({ nativeEvent }) => runMenuAction(nativeEvent.event)}
                                style={{ width: 28, height: 28 }}
                            >
                                <View
                                    accessible
                                    accessibilityRole="button"
                                    accessibilityLabel={t('post.moreActions')}
                                    accessibilityHint={t('post.openActionsMenu')}
                                    className="p-1 -m-1 opacity-70"
                                >
                                    <Feather name="more-horizontal" size={18} color={colorScheme === 'dark' ? 'white' : 'black'} />
                                </View>
                            </MenuView>
                        )}
                    </View>
                    {itemData.accessMode === 'MEMBERS_ONLY' && itemData.accessGranted !== true ? (
                        <View className="mt-2 self-start flex-row items-center gap-1 rounded-full bg-amber-50 px-2 py-1 dark:bg-amber-950/40">
                            <Feather name="lock" size={12} color="#b45309" />
                            <Text className="text-xs font-semibold text-amber-800 dark:text-amber-300">{t('post.membersOnlyTitle')}</Text>
                        </View>
                    ) : null}
                    {onPress ? (
                        <TouchableOpacity
                            accessibilityRole="button"
                            accessibilityLabel={t('post.openDetails')}
                            accessibilityHint={t('post.openDetailsHint')}
                            activeOpacity={0.85}
                            onPress={onPress}
                            style={{ marginTop: X_DESIGN_TOKENS.spacing.bodyTop }}
                        >
                            <Text style={{
                                fontSize: X_DESIGN_TOKENS.typography.body,
                                lineHeight: X_DESIGN_TOKENS.typography.bodyLineHeight,
                                color: palette.text,
                            }}>{itemData.message}</Text>
                        </TouchableOpacity>
                    ) : (
                        <Text style={{
                            marginTop: X_DESIGN_TOKENS.spacing.bodyTop,
                            fontSize: X_DESIGN_TOKENS.typography.body,
                            lineHeight: X_DESIGN_TOKENS.typography.bodyLineHeight,
                            color: palette.text,
                        }}>{itemData.message}</Text>
                    )}
                    {detailView && itemData.contentType === 'post' && itemData.contentId ? (
                        <>
                            <QuotePostPreview contentId={itemData.contentId} />
                            <PostThreadPreview contentId={itemData.contentId} />
                        </>
                    ) : null}
                    <FeedMediaGallery items={mediaItems} contentId={itemData.contentId} mediaWarning={itemData.accessGranted === false ? null : itemData.mediaWarning} />
                    {detailView && itemData.contentType === 'post' && itemData.contentId ? (
                        <SocialPoll contentId={itemData.contentId} />
                    ) : null}
                    <EngagementActions itemData={itemData} detailView={Boolean(detailView)} onCommentPress={onCommentPress} replyDisabled={effectiveReplyDisabled} onReplySubmitted={onReplySubmitted} />
                </View>
            </View>
        </View>
    );

    return (
        <>
            {Platform.OS === 'ios' ? (
                <MenuView
                    actions={contextMenuActions}
                    colorScheme={colorScheme === 'dark' ? 'dark' : 'light'}
                    onPressAction={({ nativeEvent }) => runMenuAction(nativeEvent.event)}
                    shouldOpenOnLongPress
                >
                    {feedCard}
                </MenuView>
            ) : feedCard}
            <ReportPostDialog visible={reportDialogOpen} contentId={itemData.contentId} onClose={() => setReportDialogOpen(false)} />
        </>
    );
};


export const FeedItemDetailView: React.FC<FeedItemProps> = ({ itemData, onPress, detailView, onCommentPress, replyDisabled, onReplySubmitted }) => {
    const t = useTranslation();
    const locale = useLocaleStore((state) => state.locale);
    const { colorScheme } = useColorScheme();
    const effectiveReplyDisabled = replyDisabled ?? (
        itemData.accessMode === 'MEMBERS_ONLY' && itemData.accessGranted !== true
    );


    const mediaItems = itemData.media_items?.length
        ? itemData.media_items
        : itemData.media_url
            ? [{
                src: itemData.media_url,
                kind: 'image' as const,
                requiresAuthentication: itemData.accessMode === 'MEMBERS_ONLY',
            }]
            : [];


    const authorName = itemData.authorName || t('common.user');
    const authorHandle = itemData.authorHandle || 'unknown';
    const profileIdentifier = itemData.contentId && itemData.poster_id && itemData.poster_id !== 'unknown'
        ? itemData.poster_id
        : authorHandle;
    const authorImageUrl = itemData.authorImageUrl || '';
    const authorImageHeaders = itemData.authorImageHeaders;
    const isOrganization = itemData.is_organization || false;
    const verified_badge = itemData?.verified_badge;

    const router = useRouter();


    const goToPost = () => {
        const postId = itemData.contentId;
        if (postId) {
            router.push(`/post/${postId}`);
        } else {
            console.warn("Post ID is missing, cannot navigate");
        }
    };

    return (
        <View className="px-4 dark:border-neutral-800 ">


            <View className="flex-row justify-between items-center mb-3">
                <View className="flex-row items-center">
                    <ProfileImage
                        source={{ uri: authorImageUrl, headers: authorImageHeaders }}
                        displaySize="s"
                        is_organization={isOrganization}
                    />
                    <TouchableOpacity
                        accessibilityRole="button"
                        accessibilityLabel={t('post.viewAuthor').replace('{username}', authorHandle)}
                        accessibilityHint={t('post.viewAuthorHint')}
                        onPress={() => router.push(`/profile/${encodeURIComponent(profileIdentifier)}`)}
                    >
                        <View className="flex-col">
                            <Text className="text-lg font-bold text-black dark:text-white">{authorName}</Text>
                            {verified_badge && (
                                <Image
                                    source={{ uri: verified_badge }}
                                    className="w-4 h-4 mr-1"
                                    onError={(e) => console.log('Failed to load verified badge:', e.error)}
                                />
                            )}
                            <Text className="text-lg text-neutral-500 dark:text-neutral-400  ml-1">@{authorHandle}</Text>
                        </View>
                    </TouchableOpacity>
                </View>
                <FollowButton targetUsername={authorHandle} />
            </View>

            <View className="mt-2">
                <Text className="text-lg text-black dark:text-white">{itemData.message}</Text>

                <FeedMediaGallery items={mediaItems} contentId={itemData.contentId} mediaWarning={itemData.accessGranted === false ? null : itemData.mediaWarning} detailView />


                <View className="flex-row items-center mt-2 gap-2">
                    <Text className="text-neutral-500 dark:text-neutral-400 mt-2 text-lg">{formatTime(itemData.posted_time, true, locale)}</Text>
                    <Text className="text-neutral-500 dark:text-neutral-400 mt-2 text-lg"><Text className="text-black dark:text-white font-semibold">{itemData.view_count}</Text> {t('postInteractions.views')}</Text>
                </View>


                <View className="">
                    <EngagementActions
                        itemData={itemData}
                        detailView={true}
                        onCommentPress={onCommentPress}
                        replyDisabled={effectiveReplyDisabled}
                        onReplySubmitted={onReplySubmitted}
                    />
                </View>
            </View>
        </View>
    );
};
