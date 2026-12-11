<script setup lang="ts">
import type { FeedItem } from "#core/app/composables/useActivityFeed";
import { getCommentCapability, can } from "#core/app/config/commentCapabilities";

const props = withDefaults(
  defineProps<{
    item: FeedItem;
    organizationId: string | null;
    isBoard?: boolean;
    isMember?: boolean;
  }>(),
  { isBoard: false, isMember: true }
);

const { buildOrgPath } = useOrgNavigation();

// The comment thread (and its realtime subscription) mounts lazily on expand,
// so a long feed doesn't open a subscription per card up front.
const showComments = ref(false);
// Phones (W2.3): the thread opens in a sheet over the feed, so reading and
// replying returns you to the same scroll; at the desk it opens inline.
const { isCompact } = useWidthClass();

const accentBg: Record<string, string> = {
  red: "bg-red-50 text-red-600",
  amber: "bg-amber-50 text-amber-600",
  blue: "bg-blue-50 text-blue-600",
  purple: "bg-purple-50 text-purple-600",
  violet: "bg-violet-50 text-violet-600",
  sky: "bg-sky-50 text-sky-600",
  stone: "t-bg-subtle t-text-secondary",
};

const viewer = computed(() => ({
  isBoard: props.isBoard,
  isMember: props.isMember,
  isParticipant: false,
}));
const cap = computed(() => getCommentCapability(props.item.sourceCollection));
const canReact = computed(() => can(cap.value.react, viewer.value));

// Where a card's title points — null when the card has no elsewhere to go.
// Announcements are the case that matters: they have no detail page any more,
// and the card in front of you already carries the whole thing (excerpt,
// reactions, comment thread), so linking it sent you out of the feed you were
// reading. An unlinked heading is the honest answer.
const link = computed<string | null>(() => {
  const routes: Record<string, string> = {
    hoa_meetings: "/meetings",
    hoa_documents: `/documents/${props.item.sourceId}`,
    hoa_requests: `/requests/${props.item.sourceId}`,
    // A sent email opens as itself, the web view (W2.3).
    hoa_emails: `/announcements/email/${props.item.sourceId}`,
  };
  const target = routes[props.item.sourceCollection];
  return target ? buildOrgPath(target) : null;
});

// Requests have their own detail view + thread, so feed cards link out rather
// than embedding inline reactions/comments.
const isRequest = computed(() => props.item.kind === "request");

const formatDate = (s: string | null | undefined) => {
  if (!s) return "";
  const d = new Date(s);
  const diffH = Math.floor((Date.now() - d.getTime()) / 3600000);
  if (diffH < 1) return "Just now";
  if (diffH < 24) return `${diffH}h ago`;
  const diffD = Math.floor(diffH / 24);
  if (diffD < 7) return `${diffD}d ago`;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
};
</script>

<template>
  <!-- Polls render as an interactive vote card -->
  <PollsPollCard
    v-if="item.kind === 'poll'"
    :poll="item.raw"
    :can-manage="isBoard"
  />

  <article v-else class="ios-card p-4 md:p-5" data-testid="feed-item">
    <!-- Header -->
    <div class="flex items-start gap-3">
      <div
        class="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0"
        :class="accentBg[item.accent] || accentBg.stone"
      >
        <Icon :name="item.icon" class="w-5 h-5" />
      </div>
      <div class="flex-1 min-w-0">
        <div class="flex items-center gap-2">
          <span class="text-xs font-medium uppercase tracking-wide t-text-muted">
            {{ item.subtitle }}
          </span>
          <span
            v-if="item.isPinned"
            class="inline-flex items-center gap-0.5 text-[10px] font-medium text-amber-600"
          >
            <Icon name="lucide:pin" class="w-2.5 h-2.5" /> Pinned
          </span>
          <span class="text-xs t-text-muted opacity-60">·</span>
          <span class="text-xs t-text-muted">{{ formatDate(item.date) }}</span>
        </div>
        <NuxtLink v-if="link" :to="link" class="block mt-0.5">
          <h3 class="font-semibold t-text hover:underline">{{ item.title }}</h3>
        </NuxtLink>
        <h3 v-else class="font-semibold t-text mt-0.5">{{ item.title }}</h3>
      </div>
    </div>

    <!-- Excerpt -->
    <p v-if="item.excerpt" class="mt-2 text-sm t-text-secondary line-clamp-3">
      {{ item.excerpt }}
    </p>

    <!-- Engagement bar (community content) -->
    <div
      v-if="!isRequest"
      class="mt-3 pt-3 border-t t-border-divider flex items-center justify-between gap-3"
    >
      <CommentsReactionBar
        :target-collection="item.sourceCollection"
        :target-id="item.sourceId"
        :can-react="canReact"
      />
      <AppButton
        variant="ghost"
        size="sm"
        class="min-h-11 md:min-h-0 gap-1.5 t-text-muted hover:t-text"
        :aria-expanded="showComments"
        data-testid="feed-comment"
        @click="showComments = !showComments"
      >
        <Icon name="lucide:message-circle" class="w-4 h-4" />
        <span>{{ showComments && !isCompact ? "Hide comments" : "Comment" }}</span>
      </AppButton>
    </div>

    <!-- Request cards link to their detail/timeline -->
    <div v-else-if="link" class="mt-3 pt-3 border-t t-border-divider flex justify-end">
      <NuxtLink
        :to="link"
        class="inline-flex items-center gap-1.5 text-sm font-medium t-text-secondary hover:t-text transition-colors"
      >
        View request
        <Icon name="lucide:arrow-right" class="w-4 h-4" />
      </NuxtLink>
    </div>

    <!-- The comment thread: a sheet on a phone, inline at the desk -->
    <AppBottomSheet
      v-if="isCompact && !isRequest"
      v-model:open="showComments"
      :title="item.title"
      size="lg"
    >
      <CommentsCommentThread
        v-if="showComments"
        :target-collection="item.sourceCollection"
        :target-id="item.sourceId"
        :organization-id="organizationId"
        :is-board="isBoard"
        :is-member="isMember"
        title="Comments"
      />
    </AppBottomSheet>
    <div v-else-if="showComments && !isRequest" class="mt-4 pt-4 border-t t-border-divider">
      <CommentsCommentThread
        :target-collection="item.sourceCollection"
        :target-id="item.sourceId"
        :organization-id="organizationId"
        :is-board="isBoard"
        :is-member="isMember"
        title="Comments"
      />
    </div>
  </article>
</template>
