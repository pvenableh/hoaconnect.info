/**
 * useComments(targetCollection, targetId) — the universal comment rail.
 *
 * A comment is a channel message scoped to an arbitrary entity. This composable
 * lists threaded comments for a (target_collection, target_id) pair, and
 * creates / edits / soft-deletes them, mirroring the hoa_channel_messages flow.
 * Real-time updates ride useRealtimeSubscription, the same as channels.
 *
 * Backed by the hoa_comments collection (scripts/create-comments-collections.ts).
 */

import type { ComputedRef, InjectionKey, Ref } from "vue";

export interface CommentUserRef {
  id: string;
  first_name?: string | null;
  last_name?: string | null;
  email?: string | null;
  avatar?: string | null;
}

export interface Comment {
  id: string;
  status: "published" | "draft" | "deleted";
  target_collection: string;
  target_id: string;
  parent_comment?: string | null;
  body?: string | null;
  attachments?: string[] | null;
  mentioned_users?: string[] | null;
  is_edited?: boolean | null;
  is_internal?: boolean | null;
  is_hidden?: boolean | null;
  hidden_reason?: string | null;
  hidden_by?: CommentUserRef | string | null;
  report_count?: number | null;
  organization?: string | null;
  user_created?: CommentUserRef | string | null;
  date_created?: string | null;
  date_updated?: string | null;
}

export interface CommentNode extends Comment {
  replies: CommentNode[];
}

const COMMENT_FIELDS = [
  "id",
  "status",
  "target_collection",
  "target_id",
  "parent_comment",
  "body",
  "attachments",
  "mentioned_users",
  "is_edited",
  "is_internal",
  "is_hidden",
  "hidden_reason",
  "report_count",
  "organization",
  "date_created",
  "date_updated",
  "user_created.id",
  "user_created.first_name",
  "user_created.last_name",
  "user_created.email",
  "user_created.avatar",
];

/**
 * A threaded tree from a flat list, in the list's order. A reply whose parent
 * is not in the list sits at the top level.
 */
export function buildCommentTree(flat: Comment[]): CommentNode[] {
  const byId = new Map<string, CommentNode>();
  flat.forEach((c) => byId.set(c.id, { ...c, replies: [] }));
  const roots: CommentNode[] = [];
  byId.forEach((node) => {
    const parentId = typeof node.parent_comment === "string" ? node.parent_comment : null;
    if (parentId && byId.has(parentId)) {
      byId.get(parentId)!.replies.push(node);
    } else {
      roots.push(node);
    }
  });
  return roots;
}

/**
 * The people @mentioned in a comment's HTML, as ChannelEditor (TipTap's
 * Mention) writes them, each once and in order. Browser only.
 */
export function mentionsIn(html: string): { id: string; label: string }[] {
  if (!html.includes("data-id")) return [];
  const doc = new DOMParser().parseFromString(html, "text/html");
  const found = new Map<string, string>();
  for (const el of doc.querySelectorAll('[data-type="mention"][data-id]')) {
    const id = el.getAttribute("data-id");
    if (id && !found.has(id)) found.set(id, (el.getAttribute("data-label") ?? "").trim());
  }
  return [...found].map(([id, label]) => ({ id, label }));
}

/** Their user ids. */
export const mentionedUserIds = (html: string): string[] => mentionsIn(html).map((m) => m.id);

/**
 * Internal notes read and written through a route instead of Directus, for a
 * viewer whose Directus role leaves them out (a helper on /manage/inquiries;
 * docs/spec-delegation.md). CommentThread provides it; its composers post
 * internal notes through `post`.
 */
export interface InternalNotesSource {
  post: (input: {
    body: string;
    parentComment?: string | null;
    attachments?: string[];
    mentionedUsers?: string[];
  }) => Promise<Comment>;
  /** Re-read the notes, after an edit or delete made through Directus. */
  refresh: () => Promise<void>;
  /**
   * Whether this thread's notes go through a route. False (staff, whom
   * Directus serves notes to) means post an internal note through Directus.
   */
  routed: () => boolean;
}

export const INTERNAL_NOTES_KEY: InjectionKey<InternalNotesSource> = Symbol("internal-notes");

/**
 * Targets whose comments are read and written through a route instead of
 * Directus. A meeting's thread is its audience's (docs/spec-meeting-audience.md),
 * which no Directus filter can express on a polymorphic comment, so the HOA
 * Member policy leaves meeting comments out and every viewer comes here.
 * No realtime: the thread re-reads after each write.
 */
export const COMMENT_ROUTES: Readonly<Record<string, (targetId: string) => string>> = {
  hoa_meetings: (id) => `/api/org/meetings/${encodeURIComponent(id)}/comments`,
  // A decision's thread is its audience's too (docs/spec-decisions.md).
  hoa_polls: (id) => `/api/org/polls/${encodeURIComponent(id)}/comments`,
  // An idea's thread too: a hidden idea's is its author's and its runners' (docs/spec-ideas.md).
  hoa_ideas: (id) => `/api/org/ideas/${encodeURIComponent(id)}/comments`,
};

/**
 * A routed thread, shared by every component showing it (the thread, its
 * composer, each comment) through useState: the first to mount loads it.
 */
function useRoutedComments(
  routeOf: (targetId: string) => string,
  tid: ComputedRef<string | null | undefined>,
  orgId: Ref<string | null>
) {
  const store = useState<Record<string, Comment[]>>("routed-comments", () => ({}));
  const loading = useState<Record<string, boolean>>("routed-comments-loading", () => ({}));
  const key = computed(() => (tid.value && orgId.value ? `${orgId.value}:${routeOf(String(tid.value))}` : ""));
  const data = computed<Comment[]>(() => (key.value ? store.value[key.value] ?? [] : []));
  const isLoading = computed(() => !!key.value && loading.value[key.value] === true && !(key.value in store.value));

  const refresh = async () => {
    const k = key.value;
    if (!k || !tid.value || !orgId.value) return;
    loading.value = { ...loading.value, [k]: true };
    try {
      const res = await $fetch<{ comments: Comment[] }>(routeOf(String(tid.value)), { query: { orgId: orgId.value } });
      store.value = { ...store.value, [k]: res.comments ?? [] };
    } catch (e) {
      console.error("Failed to load comments:", e);
      store.value = { ...store.value, [k]: store.value[k] ?? [] };
    } finally {
      loading.value = { ...loading.value, [k]: false };
    }
  };

  watch(
    key,
    (k) => {
      if (k && !(k in store.value) && !loading.value[k]) void refresh();
    },
    { immediate: true }
  );

  return { data, isLoading, refresh, isConnected: ref(false) };
}

export const useComments = (
  targetCollection: string,
  targetId: MaybeRefOrGetter<string | null | undefined>
) => {
  const { user } = useDirectusAuth();
  const selectedOrgId = useState<string | null>("selectedOrgId", () => null);
  const { create, update } = useDirectusItems<Comment>("hoa_comments");
  const { announce } = useNotifyEvent();

  const tid = computed(() => toValue(targetId));

  const filter = computed(() => ({
    target_collection: { _eq: targetCollection },
    target_id: { _eq: tid.value },
    status: { _neq: "deleted" },
  }));

  const routeOf = COMMENT_ROUTES[targetCollection];
  const {
    data: comments,
    isLoading,
    refresh,
    isConnected,
  } = routeOf
    ? useRoutedComments(routeOf, tid, selectedOrgId)
    : useRealtimeSubscription<Comment>(
        "hoa_comments",
        COMMENT_FIELDS,
        filter as unknown as Record<string, any>,
        ["date_created"]
      );

  // Whether the current viewer is allowed to see internal notes is decided by
  // the caller (detail view) — but we also filter defensively here when asked.
  const visibleComments = (includeInternal: boolean) =>
    computed<Comment[]>(() =>
      ((comments.value || []) as Comment[]).filter(
        (c) => includeInternal || !c.is_internal
      )
    );

  // Build a threaded tree from the flat list.
  const buildTree = (includeInternal = true): CommentNode[] =>
    buildCommentTree(
      ((comments.value || []) as Comment[]).filter((c) => includeInternal || !c.is_internal)
    );

  const threaded = computed(() => buildTree(true));

  const createComment = async (input: {
    body: string;
    parentComment?: string | null;
    attachments?: string[];
    isInternal?: boolean;
    mentionedUsers?: string[];
    /** Tell the people in the conversation (default). A system note whose news is sent another way says no. */
    announce?: boolean;
  }) => {
    if (!selectedOrgId.value) throw new Error("No organization selected");
    if (routeOf) {
      const { comment } = await $fetch<{ comment: Comment }>(routeOf(String(tid.value)), {
        method: "POST",
        body: {
          orgId: selectedOrgId.value,
          body: input.body,
          parentComment: input.parentComment || null,
          attachments: input.attachments?.length ? input.attachments : undefined,
          mentionedUsers: input.mentionedUsers?.length ? input.mentionedUsers : undefined,
          isInternal: input.isInternal || false,
        },
      });
      if (input.announce !== false) announce("hoa_comments", comment?.id);
      await refresh();
      return comment;
    }
    const payload: Partial<Comment> = {
      status: "published",
      target_collection: targetCollection,
      target_id: String(tid.value),
      parent_comment: input.parentComment || null,
      body: input.body,
      attachments: input.attachments && input.attachments.length ? input.attachments : null,
      mentioned_users:
        input.mentionedUsers && input.mentionedUsers.length ? input.mentionedUsers : null,
      is_internal: input.isInternal || false,
      organization: selectedOrgId.value,
    };
    const created = await create(payload as Comment);
    // Comments are written from the browser, so this is the only place the
    // server can learn a conversation moved. It reaches the people already in
    // that conversation — and, for an internal note, staff only.
    if (input.announce !== false) announce("hoa_comments", (created as Comment | undefined)?.id);
    await refresh();
    return created;
  };

  /**
   * Writes only the fields passed: a text edit keeps the comment's attachments
   * and mentions. Passing either replaces the whole list; an empty one clears it.
   */
  const editComment = async (
    id: string,
    input: { body: string; attachments?: string[]; mentionedUsers?: string[] }
  ) => {
    const payload: Partial<Comment> = { body: input.body, is_edited: true };
    if (input.attachments !== undefined) {
      payload.attachments = input.attachments.length ? input.attachments : null;
    }
    if (input.mentionedUsers !== undefined) {
      payload.mentioned_users = input.mentionedUsers.length ? input.mentionedUsers : null;
    }
    const updated = await update(id, payload);
    // The server tells only people this edit newly mentions, once each.
    if (input.mentionedUsers?.length) announce("hoa_comments", id, "update");
    await refresh();
    return updated;
  };

  // Soft-delete (matches channel message behaviour)
  const deleteComment = async (id: string) => {
    await update(id, { status: "deleted" } as Partial<Comment>);
    await refresh();
  };

  // --- Moderation (board/admin) ---
  const hideComment = async (id: string, reason?: string) => {
    await update(id, {
      is_hidden: true,
      hidden_reason: reason || null,
      hidden_by: user.value?.id || null,
    } as Partial<Comment>);
    await refresh();
  };

  const unhideComment = async (id: string) => {
    await update(id, {
      is_hidden: false,
      hidden_reason: null,
      hidden_by: null,
    } as Partial<Comment>);
    await refresh();
  };

  // --- Reporting (any member) ---
  const reportComment = async (
    commentId: string,
    reason: string,
    details?: string
  ) => {
    if (!selectedOrgId.value) throw new Error("No organization selected");
    const { create: createReport } = useDirectusItems("hoa_comment_reports");
    await createReport({
      comment: commentId,
      reason,
      details: details || null,
      status: "open",
      organization: selectedOrgId.value,
    });
    // Best-effort denormalized bump so moderators see activity quickly.
    try {
      const target = (comments.value || []).find((c) => c.id === commentId);
      await update(commentId, {
        report_count: (target?.report_count || 0) + 1,
      } as Partial<Comment>);
    } catch {
      /* non-fatal — report row is the source of truth */
    }
    await refresh();
  };

  const isAuthor = (comment: Comment): boolean => {
    const authorId =
      typeof comment.user_created === "string"
        ? comment.user_created
        : comment.user_created?.id;
    return !!user.value?.id && authorId === user.value.id;
  };

  const commentCount = computed(
    () => (comments.value || []).filter((c) => !c.is_internal).length
  );

  return {
    comments,
    threaded,
    visibleComments,
    isLoading,
    isConnected,
    commentCount,
    refresh,
    createComment,
    editComment,
    deleteComment,
    hideComment,
    unhideComment,
    reportComment,
    isAuthor,
  };
};
