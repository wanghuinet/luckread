import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { StyledExpoImage as Image } from '~/components/Image';
import CommentEditAction from '~/components/CommentEditAction';

import { apiRequest, createIdempotencyKey, getApiErrorMessage } from '~/lib/api-client';
import { createComment } from '~/lib/comment-create-api';
import { useReplyComposer } from '~/components/ReplyComposerProvider';
import ReportCommentDialog from '~/components/ReportCommentDialog';
import { CommentLikeApiError, toggleCommentLike as toggleCommentLikeRequest } from '~/lib/comment-likes-api';
import { CommentDeleteApiError, deleteComment as deleteCommentRequest } from '~/lib/comment-delete-api';
import { resolveNativeMediaSource, unwrapApiData } from '~/lib/content-adapter';
import { readSessionToken } from '~/lib/secure-session';
import { useAuthStore } from '~/store/auth-store';
import { useTranslation } from '~/lib/i18n/use-translation';
import { getLocaleTag, type LocaleId } from '~/lib/i18n/locale';
import { useLocaleStore } from '~/lib/i18n/locale-store';

type ApiComment = {
  id: string;
  contentId: string;
  authorUserId: string;
  parentId: string | null;
  body: string;
  state?: 'PENDING' | 'PUBLISHED' | 'REJECTED' | string;
  depth?: number;
  createdAt: string;
  updatedAt?: string;
  likedByViewer?: boolean;
  /** Batched, public author projection hydrated by W01 with the comment page. */
  author?: PublicUser | null;
};

type CommentPage = {
  items: ApiComment[];
  nextCursor?: string | null;
  hasMore?: boolean;
};

type CommentPageResponse = {
  data?: CommentPage;
  error?: { code?: string; message?: string };
};

type PublicUser = {
  id: string;
  username?: string;
  displayName?: string | null;
  avatar?: string | null;
  avatarHeaders?: Record<string, string>;
};

type PublicUserResponse = PublicUser & {
  data?: PublicUser;
  error?: { message?: string };
};

export type CommentSort = 'relevant' | 'recent' | 'liked';

type CommentsProps = {
  contentId: string;
  sort?: CommentSort;
  onReplySubmitted?: () => void;
};

const formatDate = (value: string, locale: LocaleId): string => {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp)
    ? new Intl.DateTimeFormat(getLocaleTag(locale), { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(timestamp))
    : '';
};

export default function Comments({ contentId, sort = 'relevant', onReplySubmitted }: CommentsProps) {
  const t = useTranslation();
  const locale = useLocaleStore((state) => state.locale);
  const router = useRouter();
  const { openReplyComposer } = useReplyComposer();
  const currentUserId = useAuthStore((state) => state.user?.id ?? null);
  const viewer = useAuthStore((state) => state.user);
  const [comments, setComments] = useState<ApiComment[]>([]);
  const [profiles, setProfiles] = useState<Record<string, PublicUser>>({});
  const [likedComments, setLikedComments] = useState<Record<string, boolean>>({});
  const [likingCommentId, setLikingCommentId] = useState<string | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [body, setBody] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [deletingIds, setDeletingIds] = useState<Set<string>>(() => new Set());
  const [message, setMessage] = useState('');
  const [reportingCommentId, setReportingCommentId] = useState<string | null>(null);
  const pendingDeleteKeysRef = useRef<Record<string, string>>({});
  const requestIdRef = useRef(0);
  const pendingSubmissionRef = useRef<{ body: string; key: string } | null>(null);

  const loadComments = useCallback(async (nextCursor: string | null = null) => {
    const requestId = ++requestIdRef.current;
    const requestViewerId = currentUserId;
    const isCurrentViewer = () =>
      (useAuthStore.getState().user?.id ?? null) === requestViewerId;
    if (nextCursor) setLoadingMore(true);
    else setLoading(true);
    setMessage('');

    try {
      const params = new URLSearchParams({ limit: '50' });
      params.set('sort', sort);
      if (nextCursor) params.set('cursor', nextCursor);
      const { response, data } = await apiRequest<CommentPageResponse>(
        '/contents/' + encodeURIComponent(contentId) + '/comments?' + params.toString(),
        { method: 'GET', expectedAccountId: requestViewerId ?? undefined },
      );
      const page = unwrapApiData<CommentPage>(data);
      if (!response.ok || !page || !Array.isArray(page.items)) {
        throw new Error(getApiErrorMessage(data, t('comments.loadFailed')));
      }
      if (requestId !== requestIdRef.current || !isCurrentViewer()) return;
      setComments((current) => {
        if (!nextCursor) return page.items;
        const known = new Set(current.map((item) => item.id));
        return [...current, ...page.items.filter((item) => !known.has(item.id))];
      });
      setLikedComments((current) => {
        const next = nextCursor ? { ...current } : {};
        for (const item of page.items) next[item.id] = item.likedByViewer === true;
        return next;
      });
      setCursor(page.nextCursor || null);
      setHasMore(page.hasMore === true);
    } catch (error) {
      if (requestId !== requestIdRef.current || !isCurrentViewer()) return;
      setMessage(error instanceof Error ? error.message : t('comments.loadFailed'));
    } finally {
      if (requestId === requestIdRef.current && isCurrentViewer()) {
        setLoading(false);
        setLoadingMore(false);
        setRefreshing(false);
      }
    }
  }, [contentId, sort, currentUserId, t]);

  const viewerScopeRef = useRef<string | null>(currentUserId);
  React.useLayoutEffect(() => {
    if (viewerScopeRef.current === currentUserId) return;
    viewerScopeRef.current = currentUserId;
    requestIdRef.current += 1;
    pendingSubmissionRef.current = null;
    pendingDeleteKeysRef.current = {};
    setBody('');
    setSubmitting(false);
    setDeletingIds(new Set());
    setLikingCommentId(null);
    setReportingCommentId(null);
    setLikedComments({});
    setComments([]);
    setProfiles({});
    setCursor(null);
    setHasMore(false);
    setMessage('');
  }, [currentUserId]);

  useEffect(() => {
    void loadComments();
    return () => {
      requestIdRef.current += 1;
    };
  }, [loadComments]);

  useEffect(() => {
    let active = true;
    const requestViewerId = currentUserId;
    const isCurrentHydration = () =>
      active && (useAuthStore.getState().user?.id ?? null) === requestViewerId;
    const hasEmbeddedProfile = (comment: ApiComment) => Boolean(
      comment.author &&
      ['username', 'displayName', 'avatar'].every((key) =>
        Object.prototype.hasOwnProperty.call(comment.author, key),
      ),
    );
    const embeddedComments = comments.filter(hasEmbeddedProfile);
    const authorIds = Array.from(new Set(
      comments
        .filter((comment) => !hasEmbeddedProfile(comment))
        .map((comment) => comment.authorUserId)
        .filter(Boolean),
    ));
    if (embeddedComments.length === 0 && authorIds.length === 0) {
      return () => { active = false; };
    }

    void (async () => {
      const sessionToken = await readSessionToken().catch(() => null);
      if (!isCurrentHydration()) return;
      const next: Record<string, PublicUser> = {};

      // W01 returns author projections in the same comments page. Hydrate media
      // sources locally and avoid a separate profile request per comment author.
      for (const comment of embeddedComments) {
        const profile = comment.author;
        if (!profile) continue;
        const avatar = resolveNativeMediaSource(profile.avatar, sessionToken);
        next[comment.authorUserId] = {
          ...profile,
          avatar: avatar?.uri ?? null,
          avatarHeaders: avatar?.headers,
        };
      }

      if (Object.keys(next).length > 0 && isCurrentHydration()) {
        setProfiles((current) => ({ ...current, ...next }));
      }
      if (authorIds.length === 0) return;

      const results = await Promise.all(authorIds.map(async (authorId) => {
        try {
          const { response, data } = await apiRequest<PublicUserResponse>(
            '/users/' + encodeURIComponent(authorId),
            { method: 'GET', auth: false },
          );
          const profile = unwrapApiData<PublicUser>(data);
          if (!response.ok || !profile || typeof profile.id !== 'string') return null;
          const avatar = resolveNativeMediaSource(profile.avatar, sessionToken);
          return [authorId, {
            ...profile,
            avatar: avatar?.uri ?? null,
            avatarHeaders: avatar?.headers,
          }] as const;
        } catch {
          return null;
        }
      }));

      if (!isCurrentHydration()) return;
      const fallbackProfiles: Record<string, PublicUser> = {};
      for (const result of results) {
        if (result) fallbackProfiles[result[0]] = result[1];
      }
      if (Object.keys(fallbackProfiles).length > 0) {
        setProfiles((current) => ({ ...current, ...fallbackProfiles }));
      }
    })();

    return () => { active = false; };
  }, [comments, currentUserId]);

  const refreshComments = useCallback(() => {
    setRefreshing(true);
    void loadComments();
  }, [loadComments]);

  const submitComment = useCallback(async () => {
    const trimmed = body.trim();
    if (!trimmed || submitting || trimmed.length > 10000) return;
    const viewerIdAtStart = currentUserId;
    if (!viewerIdAtStart || useAuthStore.getState().user?.id !== viewerIdAtStart) {
      if (!viewerIdAtStart) router.push('/login' as never);
      return;
    }
    setSubmitting(true);
    setMessage('');

    const existing = pendingSubmissionRef.current;
    const key = existing && existing.body === trimmed ? existing.key : createIdempotencyKey();
    pendingSubmissionRef.current = { body: trimmed, key };

    try {
      const { response, data } = await createComment<{ data?: ApiComment; error?: { message?: string } }>({
        contentId,
        body: trimmed,
        expectedViewerId: viewerIdAtStart,
        parentId: null,
        idempotencyKey: key,
      });

      if ((useAuthStore.getState().user?.id ?? null) !== viewerIdAtStart) return;
      if (response.status === 401) {
        router.push('/login' as never);
        return;
      }
      if (!response.ok) {
        setMessage(getApiErrorMessage(data, t('comments.publishFailed')));
        return;
      }

      // Re-read W05's authoritative page instead of retaining an optimistic,
      // local-only comment. The same content ID is used for GET and POST.
      if (useAuthStore.getState().user?.id !== viewerIdAtStart) return;
      pendingSubmissionRef.current = null;
      setBody('');
      await loadComments();
    } catch (error) {
      // Retain the same idempotency key for a retry of the identical draft.
      if ((useAuthStore.getState().user?.id ?? null) === viewerIdAtStart) {
        setMessage(error instanceof Error ? error.message : t('comments.networkError'));
      }
    } finally {
      if ((useAuthStore.getState().user?.id ?? null) === viewerIdAtStart) setSubmitting(false);
    }
  }, [body, contentId, currentUserId, loadComments, router, submitting, t]);

  const deleteOwnComment = useCallback(async (comment: ApiComment) => {
    if (!currentUserId || comment.authorUserId !== currentUserId || deletingIds.has(comment.id)) return;

    const viewerIdAtStart = currentUserId;
    setDeletingIds((current) => new Set(current).add(comment.id));
    setMessage('');
    const key = pendingDeleteKeysRef.current[comment.id] || createIdempotencyKey();
    pendingDeleteKeysRef.current[comment.id] = key;

    try {
      await deleteCommentRequest(comment.id, viewerIdAtStart, key);
      if (useAuthStore.getState().user?.id !== viewerIdAtStart) return;
      delete pendingDeleteKeysRef.current[comment.id];
      setComments((current) => current.filter((candidate) => candidate.id !== comment.id));
      setMessage(t('comments.deleted'));
    } catch (cause) {
      if (useAuthStore.getState().user?.id !== viewerIdAtStart) return;
      if (cause instanceof CommentDeleteApiError && cause.status === 401) {
        router.push('/login' as never);
        return;
      }
      // Keep the same idempotency key for uncertain transport/5xx retries.
      // For definitive client errors, let a later user retry start a new attempt.
      if (
        cause instanceof CommentDeleteApiError &&
        typeof cause.status === 'number' &&
        cause.status >= 400 &&
        cause.status < 500 &&
        cause.status !== 408 &&
        cause.status !== 429
      ) {
        delete pendingDeleteKeysRef.current[comment.id];
      }
      setMessage(cause instanceof Error ? cause.message : t('comments.deleteFailed'));
    } finally {
      if ((useAuthStore.getState().user?.id ?? null) === viewerIdAtStart) {
        setDeletingIds((current) => {
          const next = new Set(current);
          next.delete(comment.id);
          return next;
        });
      }
    }
  }, [currentUserId, deletingIds, router, t]);

  const confirmDeleteOwnComment = useCallback((comment: ApiComment) => {
    if (!currentUserId || comment.authorUserId !== currentUserId || deletingIds.has(comment.id)) return;
    Alert.alert(
      t('comments.deleteConfirmTitle'),
      t('comments.deleteConfirmDescription'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('comments.delete'),
          style: 'destructive',
          onPress: () => { void deleteOwnComment(comment); },
        },
      ],
    );
  }, [currentUserId, deleteOwnComment, deletingIds, t]);

  const beginReply = useCallback((comment: ApiComment) => {
    const author = profiles[comment.authorUserId] ?? comment.author ?? undefined;
    openReplyComposer({
      contentId,
      parentId: comment.id,
      authorName: author?.displayName?.trim() || author?.username || t('common.user'),
      authorHandle: author?.username || comment.authorUserId,
      authorAvatar: author?.avatar ?? null,
      authorAvatarHeaders: author?.avatarHeaders,
      contentText: comment.body,
      onSubmitted: () => {
        void loadComments();
        onReplySubmitted?.();
      },
    });
    setMessage('');
  }, [contentId, loadComments, onReplySubmitted, openReplyComposer, profiles, t]);

  const toggleCommentLike = useCallback(async (comment: ApiComment) => {
    if (likingCommentId) return;
    const viewerIdAtStart = currentUserId;
    setLikingCommentId(comment.id);
    setMessage('');
    try {
      const result = await toggleCommentLikeRequest(comment.id, viewerIdAtStart);
      if (useAuthStore.getState().user?.id === viewerIdAtStart) {
        setLikedComments((current) => ({ ...current, [comment.id]: result.liked }));
      }
    } catch (cause) {
      if ((useAuthStore.getState().user?.id ?? null) !== viewerIdAtStart) return;
      if (cause instanceof CommentLikeApiError && cause.status === 401) {
        router.push('/login' as never);
        return;
      }
      setMessage(cause instanceof Error ? cause.message : t('comments.likeFailed'));
    } finally {
      if ((useAuthStore.getState().user?.id ?? null) === viewerIdAtStart) setLikingCommentId(null);
    }
  }, [currentUserId, likingCommentId, router, t]);

  return (
    <View className="mt-3 border-t border-neutral-200 dark:border-neutral-800 px-3 pb-5">
      <View className="flex-row items-center justify-between py-3">
        <Text className="text-lg font-extrabold text-black dark:text-white">Replies</Text>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel={refreshing || loading ? t('comments.refreshing') : t('comments.refresh')} accessibilityHint={t('comments.refreshHint')} accessibilityState={{ disabled: refreshing || loading, busy: refreshing || loading }} onPress={refreshComments} disabled={refreshing || loading}>
          <Feather name="refresh-cw" size={17} color="#536471" />
        </TouchableOpacity>
      </View>

      <View className="rounded-2xl border border-neutral-200 dark:border-neutral-700 p-3">
        <TextInput
          accessibilityLabel={t('comments.writeLabel')}
          className="min-h-20 text-base text-black dark:text-white"
          maxLength={10000}
          multiline
          onChangeText={setBody}
          placeholder={t('comments.placeholder')}
          placeholderTextColor="#8b98a5"
          textAlignVertical="top"
          value={body}
        />
        <View className="mt-2 flex-row items-center justify-between">
          <Text className="text-xs text-neutral-500">{body.length}/10000</Text>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={submitting ? t('comments.posting') : t('comments.post')}
            accessibilityHint={t('comments.publishHint')}
            accessibilityState={{ disabled: !body.trim() || submitting, busy: submitting }}
            className={`rounded-full px-4 py-2 ${body.trim() && !submitting ? 'bg-sky-500' : 'bg-neutral-300 dark:bg-neutral-700'}`}
            disabled={!body.trim() || submitting}
            onPress={() => void submitComment()}
          >
            <Text className="font-bold text-white">{submitting ? t('auth.recovery.submitting') : t('comments.post')}</Text>
          </TouchableOpacity>
        </View>
      </View>

      {message ? (
        <View className="mt-3">
          <Text accessibilityRole="alert" className="text-sm text-rose-600">{message}</Text>
          {!loading && comments.length === 0 ? (
            <TouchableOpacity accessibilityRole="button" accessibilityLabel={t('comments.retryLoading')} accessibilityHint={t('comments.retryLoadingHint')} onPress={() => void loadComments()}>
              <Text className="font-semibold text-sky-500">{t('common.retry')}</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      ) : null}

      {loading && comments.length === 0 ? (
        <View className="items-center py-6">
          <ActivityIndicator color="#1d9bf0" />
          <Text className="mt-2 text-sm text-neutral-500">{t('comments.loading')}</Text>
        </View>
      ) : null}

      {!loading && !message && comments.length === 0 ? (
        <Text className="py-5 text-center text-sm text-neutral-500">{t('comments.empty')}</Text>
      ) : null}

      {comments.map((comment) => {
        const author = profiles[comment.authorUserId] ?? comment.author ?? undefined;
        const authorName = author?.displayName?.trim() || author?.username || t('common.user');
        const authorHandle = author?.username || comment.authorUserId;
        const createdAt = formatDate(comment.createdAt, locale);
        const nestingLevel = Math.min(Math.max(comment.depth ?? (comment.parentId ? 1 : 0), 0), 3);
        return (
          <View
            key={comment.id}
            className="border-b border-neutral-100 dark:border-neutral-800 py-3"
            style={{ marginLeft: nestingLevel * 14 }}
          >
            <View className="flex-row items-start">
              <TouchableOpacity
                accessibilityRole="button"
                className="mr-2 h-9 w-9 items-center justify-center overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-700"
                onPress={() => router.push(('/profile/' + encodeURIComponent(author?.username || comment.authorUserId)) as never)}
              >
                {author?.avatar ? (
                  <Image source={{ uri: author.avatar, headers: author.avatarHeaders }} className="h-9 w-9 rounded-full" contentFit="cover" />
                ) : (
                  <Feather name="user" size={18} color="#536471" />
                )}
              </TouchableOpacity>
              <View className="min-w-0 flex-1">
                <TouchableOpacity
                  accessibilityRole="button"
                  onPress={() => router.push(('/profile/' + encodeURIComponent(author?.username || comment.authorUserId)) as never)}
                >
                  <Text className="text-sm font-bold text-black dark:text-white">
                    {authorName} <Text className="font-normal text-neutral-500">@{authorHandle}</Text>
                  </Text>
                </TouchableOpacity>
                <Text className="mt-0.5 text-xs text-neutral-500">{createdAt}</Text>
                <CommentEditAction comment={comment} onSaved={() => loadComments()} />
                <Text className="mt-2 text-base leading-6 text-black dark:text-white">{comment.body}</Text>
                <View className="mt-2 flex-row items-center gap-4">
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel={t('comments.replyTo').replace('{username}', authorName)}
                    accessibilityHint={t('comments.replyHint')}
                    className="self-start"
                    onPress={() => beginReply(comment)}
                  >
                    <Text className="text-sm font-semibold text-neutral-500">{t('comments.reply')}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel={likedComments[comment.id] ? t('comments.unlikeReply') : t('comments.likeReply')}
                    accessibilityState={{ disabled: likingCommentId !== null, selected: likedComments[comment.id] === true, busy: likingCommentId === comment.id }}
                    disabled={likingCommentId !== null}
                    onPress={() => void toggleCommentLike(comment)}
                    className="flex-row items-center"
                  >
                    <Feather
                      name="heart"
                      size={15}
                      color={likedComments[comment.id] ? '#1D9BF0' : '#536471'}
                    />
                    <Text className={likedComments[comment.id]
                      ? "ml-1 text-sm font-semibold text-sky-500"
                      : "ml-1 text-sm font-semibold text-neutral-500"}>
                      {likingCommentId === comment.id
                        ? t('comments.saving')
                        : likedComments[comment.id]
                          ? t('comments.liked')
                           : t('comments.like')}
                    </Text>
                  </TouchableOpacity>
                  {comment.authorUserId !== viewer?.id ? (
                    <TouchableOpacity
                      accessibilityRole="button"
                      accessibilityLabel={t('comments.report')}
                      className="ml-5"
                      onPress={() => setReportingCommentId(comment.id)}
                    >
                      <Text className="text-sm font-semibold text-neutral-500">Report</Text>
                    </TouchableOpacity>
                  ) : null}
                  {currentUserId && comment.authorUserId === currentUserId ? (
                    <TouchableOpacity
                      accessibilityRole="button"
                      accessibilityLabel={t('comments.deleteReply')}
                      className="self-start"
                      disabled={deletingIds.has(comment.id)}
                      onPress={() => confirmDeleteOwnComment(comment)}
                    >
                      <Text className={'text-sm font-semibold ' + (deletingIds.has(comment.id) ? 'text-neutral-400' : 'text-rose-600')}>
                        {deletingIds.has(comment.id) ? t('comments.deleting') : t('comments.delete')}
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              </View>
            </View>
          </View>
        );
      })}

      {reportingCommentId ? (
        <ReportCommentDialog
          commentId={reportingCommentId}
          expectedViewerId={currentUserId}
          onClose={() => setReportingCommentId(null)}
        />
      ) : null}

      {hasMore && cursor ? (
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={loadingMore ? t('comments.loadingMore') : t('comments.loadMore')}
          accessibilityState={{ disabled: loadingMore, busy: loadingMore }}
          className="items-center py-4"
          disabled={loadingMore}
          onPress={() => void loadComments(cursor)}
        >
          {loadingMore ? <ActivityIndicator color="#1d9bf0" /> : <Text className="font-semibold text-sky-500">{t('comments.loadMore')}</Text>}
        </TouchableOpacity>
      ) : null}
    </View>
  );
}
