<script setup lang="ts">
import { toast } from "vue-sonner";
import { assetImageUrl } from "#core/shared/asset-url";
import { sanitizeRichText } from "#core/shared/rich-text";
import { INTERNAL_NOTES_KEY, mentionedUserIds, type CommentNode } from "#core/app/composables/useComments";
import { failureReason } from "#core/shared/failure-reason";
import { useMentionable } from "#core/app/composables/useMentionable";

const { confirm } = useConfirm();

const props = withDefaults(
  defineProps<{
    comment: CommentNode;
    targetCollection: string;
    targetId: string;
    organizationId: string | null;
    canReact?: boolean;
    canReply?: boolean;
    canPostInternal?: boolean;
    /** board/admin may hide/unhide any comment */
    canModerate?: boolean;
    depth?: number;
  }>(),
  {
    canReact: true,
    canReply: true,
    canPostInternal: false,
    canModerate: false,
    depth: 0,
  }
);

const config = useRuntimeConfig();
const { user } = useDirectusAuth();
const { getAuthUrl } = useDirectusFiles();
const {
  editComment,
  deleteComment,
  isAuthor,
  hideComment,
  unhideComment,
  reportComment,
} = useComments(props.targetCollection, () => props.targetId);

const showReply = ref(false);
const isEditing = ref(false);
const editBody = ref("");
const showReportDialog = ref(false);
// Paused posting (docs/spec-member-restrictions.md): no reply, edit or report;
// deleting their own comment stays. The reply composer and the banner say why.
const { paused: postingPaused } = usePostingPause();

// Stored from the browser, so it may hold any HTML.
const safeBody = computed(() => sanitizeRichText(props.comment.body));

// A hidden comment stays visible (greyed) to its AUTHOR and to moderators;
// other members never receive it from the API. No click-to-reveal needed.
const showBody = computed(
  () => !props.comment.is_hidden || isAuthor(props.comment) || props.canModerate
);
const hiddenNotice = computed(() => {
  if (!props.comment.is_hidden) return "";
  const reason = props.comment.hidden_reason ? ` — ${props.comment.hidden_reason}` : "";
  return isAuthor(props.comment)
    ? `Hidden by a moderator${reason}. Only you and admins can see this.`
    : `Hidden from members${reason}.`;
});

const onReport = async (payload: { reason: string; details?: string }) => {
  await reportComment(props.comment.id, payload.reason, payload.details);
  showReportDialog.value = false;
};

const author = computed(() =>
  typeof props.comment.user_created === "object" ? props.comment.user_created : null
);

// Other people by the community's name for them, not their login's
// (core/shared/members/display-name.ts).
const { nameOf } = useMemberNames();
const authorName = computed(() => {
  const a = author.value;
  if (!a) return "Member";
  return nameOf(a as any, a.email || "Member");
});

const avatarUrl = computed(() => {
  const a = author.value;
  if (a?.avatar) return assetImageUrl(config.public.directus.url, a.avatar, "thumb-sm");
  return `https://ui-avatars.com/api/?name=${encodeURIComponent(authorName.value)}&background=e2e8f0&color=475569&size=48`;
});

const mine = computed(() => isAuthor(props.comment));

const formatDate = (s: string | null | undefined): string => {
  if (!s) return "";
  const d = new Date(s);
  const diffMins = Math.floor((Date.now() - d.getTime()) / 60000);
  if (diffMins < 1) return "just now";
  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffMins < 1440) return `${Math.floor(diffMins / 60)}h ago`;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
};

// The @ list is who can read this comment as it is stored.
const { load: loadMentionable, mentionables, unreachedLine } = useMentionable({
  organizationId: () => props.organizationId,
  targetCollection: () => props.targetCollection,
  targetId: () => props.targetId,
  commentId: () => props.comment.id,
  internal: () => props.comment.is_internal === true,
  body: () => (isEditing.value ? editBody.value : ""),
});

const startEdit = () => {
  editBody.value = props.comment.body || "";
  isEditing.value = true;
  void loadMentionable();
};

// Internal notes read through a route (CommentThread's internalNotesUrl) are
// not on the Directus subscription: re-read them after the author's own change.
const internalNotes = inject(INTERNAL_NOTES_KEY, null);
const afterChange = () => (props.comment.is_internal ? internalNotes?.refresh() : undefined);

const failed = (e: any) => toast.error(failureReason(e, "That didn't go through. Try again."));
const editSaving = useSaving();
const saveEdit = () =>
  editSaving.run(async () => {
    try {
      // The mentions are the ones in the text as saved; the attachments aren't edited here.
      await editComment(props.comment.id, {
        body: editBody.value,
        mentionedUsers: mentionedUserIds(editBody.value),
      });
      isEditing.value = false;
      await afterChange();
    } catch (e) {
      failed(e);
    }
  });

/** Delete, Hide and Unhide: one at a time on a comment. */
const acting = useSaving();
const act = (key: string, work: () => Promise<unknown>) =>
  acting.run(key, async () => {
    try {
      await work();
    } catch (e) {
      failed(e);
    }
  });

const onDelete = async () => {
  if (await confirm({ title: "Delete this comment?", confirmLabel: "Delete", destructive: true })) {
    await act("delete", async () => {
      await deleteComment(props.comment.id);
      await afterChange();
    });
  }
};
</script>

<template>
  <div class="comment-item">
  <div class="flex gap-3">
    <div class="flex flex-shrink-0 flex-col items-center">
      <img :src="avatarUrl" :alt="authorName" class="w-8 h-8 rounded-full object-cover flex-shrink-0" />
      <!-- The thread line leaves this avatar and turns into each reply's (below). -->
      <span v-if="comment.replies?.length" class="comment-item__trunk" aria-hidden="true" />
    </div>

    <div class="flex-1 min-w-0">
      <div
        class="rounded-2xl px-3 py-2"
        :class="
          comment.is_hidden
            ? 'bg-red-50/60 ring-1 ring-red-200 dark:bg-red-950/40 dark:ring-red-900'
            : comment.is_internal
            ? 'bg-amber-50 ring-1 ring-amber-200 dark:bg-amber-950/40 dark:ring-amber-800'
            : 't-bg-subtle'
        "
      >
        <div class="flex items-center gap-2 mb-0.5">
          <span class="text-sm font-medium t-text">{{ authorName }}</span>
          <span
            v-if="comment.is_internal"
            class="inline-flex items-center gap-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300"
          >
            <Icon name="lucide:lock" class="w-2.5 h-2.5" /> Internal
          </span>
          <span
            v-if="comment.is_hidden"
            class="inline-flex items-center gap-0.5 text-[10px] font-medium text-red-700"
          >
            <Icon name="lucide:eye-off" class="w-2.5 h-2.5" /> Hidden
          </span>
          <span class="text-xs t-text-muted">{{ formatDate(comment.date_created) }}</span>
          <span v-if="comment.is_edited" class="text-xs t-text-muted">(edited)</span>
          <span
            v-if="canModerate && (comment.report_count || 0) > 0"
            class="inline-flex items-center gap-0.5 text-[10px] font-medium text-red-600"
            :title="`${comment.report_count} report(s)`"
          >
            <Icon name="lucide:flag" class="w-2.5 h-2.5" /> {{ comment.report_count }}
          </span>
        </div>

        <!-- Edit mode -->
        <div v-if="isEditing" :ref="editSaving.root" class="space-y-2">
          <ChannelsChannelEditor
            v-model="editBody"
            :organization-id="organizationId"
            :show-toolbar="false"
            upload-source="comment"
            :mentionables="mentionables"
            @submit="saveEdit"
          />
          <p v-if="unreachedLine" role="status" class="text-xs t-text-muted" data-testid="comment-mention-unreached">{{ unreachedLine }}</p>
          <div class="flex gap-2">
            <AppButton size="sm" class="rounded-full" :saving="editSaving.is()" @click="saveEdit">Save</AppButton>
            <AppButton size="sm" variant="ghost" class="rounded-full" @click="isEditing = false">
              Cancel
            </AppButton>
          </div>
        </div>

        <!-- Hidden notice (shown to the author + moderators) -->
        <p
          v-else-if="comment.is_hidden && showBody"
          class="text-[11px] text-red-600/80 italic mb-1 flex items-center gap-1"
        >
          <Icon name="lucide:eye-off" class="w-3 h-3" />
          {{ hiddenNotice }}
        </p>

        <!-- Body (greyed when hidden) -->
        <div
          v-if="!isEditing && showBody"
          class="prose prose-sm prose-stone dark:prose-invert max-w-none text-sm t-text-secondary"
          :class="{ 'opacity-50': comment.is_hidden }"
          v-html="safeBody"
        />
        <div
          v-else-if="!isEditing"
          class="text-sm t-text-muted italic"
        >
          This comment was hidden by a moderator.
        </div>

        <!-- Attachments -->
        <div v-if="comment.attachments?.length && showBody" class="flex flex-wrap gap-1.5 mt-2">
          <a
            v-for="id in comment.attachments"
            :key="id"
            :href="getAuthUrl(id)"
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md t-bg-elevated ring-1 ring-[var(--theme-border-primary)] text-xs t-text-secondary hover:t-bg-subtle"
          >
            <Icon name="lucide:paperclip" class="w-3 h-3" />
            Attachment
          </a>
        </div>
      </div>

      <!-- Actions row -->
      <div class="flex flex-wrap items-center gap-1.5 mt-1 pl-1">
        <CommentsReactionBar
          :target-collection="'hoa_comments'"
          :target-id="comment.id"
          :can-react="canReact"
        />
        <!-- Per-comment actions are T3 (docs/button-type-case-system.md): a
             28px glass capsule, icon and Title Case label. Below 640px they
             drop to circles so a nested reply's row still fits at 375px. -->
        <ActionButton
          v-if="canReply && !postingPaused"
          icon="lucide:reply"
          title="Reply"
          hide-label="sm"
          :pressed="showReply"
          @click="showReply = !showReply"
        >
          Reply
        </ActionButton>
        <ActionButton v-if="mine && !postingPaused" icon="lucide:pencil" title="Edit" hide-label="sm" @click="startEdit">
          Edit
        </ActionButton>
        <ActionButton v-if="mine" variant="destructive" icon="lucide:trash-2" title="Delete" hide-label="sm" :saving="acting.is('delete')" saving-label="Deleting…" :disabled="acting.active.value" @click="onDelete">
          Delete
        </ActionButton>
        <ActionButton
          v-if="!mine && user?.id && !postingPaused"
          icon="lucide:flag"
          title="Report"
          hide-label="sm"
          @click="showReportDialog = true"
        >
          Report
        </ActionButton>
        <ActionButton
          v-if="canModerate && !comment.is_hidden"
          icon="lucide:eye-off"
          title="Hide"
          hide-label="sm"
          :saving="acting.is('hide')"
          :disabled="acting.active.value"
          @click="act('hide', () => hideComment(comment.id))"
        >
          Hide
        </ActionButton>
        <ActionButton
          v-if="canModerate && comment.is_hidden"
          icon="lucide:eye"
          title="Unhide"
          hide-label="sm"
          :saving="acting.is('unhide')"
          :disabled="acting.active.value"
          @click="act('unhide', () => unhideComment(comment.id))"
        >
          Unhide
        </ActionButton>
      </div>

      <!-- Report dialog -->
      <CommentsReportDialog
        v-if="showReportDialog"
        :send="onReport"
        @cancel="showReportDialog = false"
      />

      <!-- Reply composer -->
      <div v-if="showReply" class="mt-2">
        <CommentsCommentComposer
          :target-collection="targetCollection"
          :target-id="targetId"
          :organization-id="organizationId"
          :parent-comment="comment.id"
          :can-post-internal="canPostInternal"
          compact
          placeholder="Write a reply…"
          @posted="showReply = false"
        />
      </div>
    </div>
  </div>

  <!-- Nested replies: in line with the text above, each joined to the thread line. -->
  <div v-if="comment.replies?.length" class="comment-item__replies">
    <div v-for="reply in comment.replies" :key="reply.id" class="comment-item__reply">
      <CommentsCommentItem
        :comment="reply"
        :target-collection="targetCollection"
        :target-id="targetId"
        :organization-id="organizationId"
        :can-react="canReact"
        :can-reply="canReply"
        :can-post-internal="canPostInternal"
        :can-moderate="canModerate"
        :depth="depth + 1"
      />
    </div>
  </div>
  </div>
</template>

<style scoped>
/* The avatar is 2rem and the text starts 2.75rem in, so the line runs down the
   avatar's centre (1rem) and turns right to the reply's avatar, at its middle. */
.comment-item {
  --line: 1px solid var(--theme-border-primary);
}
.comment-item__trunk {
  flex: 1;
  border-left: var(--line);
}
.comment-item__replies {
  padding-left: 2.75rem;
}
.comment-item__reply {
  position: relative;
  padding-top: 0.75rem;
}
.comment-item__reply::before {
  content: "";
  position: absolute;
  top: 0;
  left: calc(-1.75rem - 0.5px);
  width: calc(1.75rem + 0.5px);
  height: 1.75rem; /* the 0.75rem gap and half the avatar */
  border-left: var(--line);
  border-bottom: var(--line);
  border-bottom-left-radius: 0.75rem;
}
/* On to the next reply. */
.comment-item__reply:not(:last-child)::after {
  content: "";
  position: absolute;
  top: 0;
  bottom: 0;
  left: calc(-1.75rem - 0.5px);
  border-left: var(--line);
}
</style>
