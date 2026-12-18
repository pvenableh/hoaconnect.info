<script setup lang="ts">
/**
 * One idea on the board (docs/spec-ideas.md, "Pages" › Ideas board): its first
 * photo through the asset proxy, category, status, support with the count,
 * comments, and who shared it ("A neighbour" on an anonymous idea, which the
 * route already decided). The card opens the idea; the support button works
 * in place.
 */
import type { Idea } from "#core/app/composables/useIdeas";
import { SUPPORTABLE_STATUSES } from "#core/shared/ideas/status";

const props = defineProps<{
  idea: Idea;
  to: string;
  /** The caller may submit (an active member), so may support an idea that is not theirs. */
  canSubmit: boolean;
}>();
const emit = defineEmits<{ supportChanged: [state: { supported: boolean; supportCount: number }] }>();

const { imageUrl } = useIdeas();
const open = computed(() => SUPPORTABLE_STATUSES.includes(props.idea.status) && !props.idea.isHidden && !props.idea.mine);
const canSupport = computed(() => props.canSubmit && open.value && !props.idea.supported);
const canWithdraw = computed(() => open.value && props.idea.supported);
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "");
</script>

<template>
  <article class="ios-card overflow-hidden flex flex-col" :data-idea="idea.id">
    <NuxtLink :to="to" class="idea-card__link flex flex-col flex-1 min-w-0">
      <div v-if="idea.cover" class="idea-card__photo t-bg-subtle" :data-tone="idea.cover.tone ?? undefined">
        <img :src="imageUrl(idea.cover.id, { width: 640, height: 360, fit: 'cover' })" alt="" class="size-full object-cover" loading="lazy" decoding="async" />
      </div>
      <div class="p-4 space-y-2 flex-1">
        <div class="flex flex-wrap items-center gap-2">
          <IdeasIdeaStatusChip :status="idea.status" />
          <span class="type-label t-text-muted">{{ idea.categoryLabel }}</span>
          <span v-if="idea.isHidden" class="inline-flex items-center gap-1 text-xs t-text-muted">
            <Icon name="lucide:eye-off" class="size-3" aria-hidden="true" />Hidden
          </span>
        </div>
        <h3 class="type-card t-text">{{ idea.title }}</h3>
        <p class="text-sm t-text-secondary line-clamp-3 whitespace-pre-line">{{ idea.body }}</p>
      </div>
    </NuxtLink>
    <div class="px-4 pb-4 flex flex-wrap items-center justify-between gap-2">
      <IdeasIdeaSupportButton :idea="idea" :can-support="canSupport" :can-withdraw="canWithdraw" @changed="emit('supportChanged', $event)" />
      <p class="text-xs t-text-muted inline-flex items-center gap-2">
        <span class="inline-flex items-center gap-1" :aria-label="`${idea.commentCount} comments`">
          <Icon name="lucide:message-circle" class="size-3.5" aria-hidden="true" />{{ idea.commentCount }}
        </span>
        <span>{{ idea.mine ? "You" : idea.authorLabel }}<template v-if="idea.dateCreated"> · {{ when(idea.dateCreated) }}</template></span>
      </p>
    </div>
  </article>
</template>

<style scoped>
.idea-card__photo {
  aspect-ratio: 16 / 9;
}
</style>
