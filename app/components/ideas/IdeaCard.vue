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
import { canPutToVote, ideaPath } from "#core/shared/ideas/path";
import { toast } from "vue-sonner";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{
  idea: Idea;
  to: string;
  /** The caller may submit (an active member), so may support an idea that is not theirs. */
  canSubmit: boolean;
  /** The caller runs ideas: the card offers "Put to a vote" while it can. */
  canRun?: boolean;
}>();
const emit = defineEmits<{ supportChanged: [state: { supported: boolean; supportCount: number }] }>();

const { imageUrl } = useIdeas();
const open = computed(() => SUPPORTABLE_STATUSES.includes(props.idea.status) && !props.idea.isHidden && !props.idea.mine);
const canSupport = computed(() => props.canSubmit && open.value && !props.idea.supported);
const canWithdraw = computed(() => open.value && props.idea.supported);
const path = computed(() => ideaPath(props.idea));
const showVote = computed(() => props.canRun === true && canPutToVote(props.idea));

// "Put to a vote": the server makes a draft decision filled in from the idea and links it
// (`hoa_ideas.decision`); the editor opens on it, ready for options. Nothing opens to members yet.
const { navigateToOrg } = useOrgNavigation();
const decisionsBase = useDecisionsBase();
const putting = ref(false);
async function putToVote() {
  if (putting.value) return;
  putting.value = true;
  try {
    const answer = await useIdeas().putToVote(props.idea.id, "poll");
    toast.success("Draft poll made from the idea. Add its options, then open it.");
    await navigateToOrg(decisionsBase.editor(answer.id));
  } catch (e: any) {
    toast.error(failureReason(e, "Couldn't make the decision."));
  } finally {
    putting.value = false;
  }
}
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
    <ol class="idea-path px-4 pb-3 flex flex-wrap items-center gap-x-1.5 text-xs t-text-muted" :aria-label="path.declined ? 'Not going ahead' : 'Where this idea is'" data-testid="idea-path">
      <template v-if="path.declined"><li>Not going ahead</li></template>
      <template v-else>
        <li v-for="(s, n) in path.steps" :key="s.key" :data-step="s.key" :data-state="s.state" :aria-current="s.state === 'current' ? 'step' : undefined" :class="{ 't-text font-semibold': s.state === 'current', 'opacity-70': s.state === 'done' }">
          <span v-if="n">›&nbsp;</span>{{ s.label }}
        </li>
      </template>
    </ol>
    <div v-if="showVote" class="px-4 pb-3">
      <AppButton variant="outline" size="sm" :disabled="putting" data-testid="idea-card-put-to-vote" @click="putToVote">
        <Icon name="lucide:vote" class="size-4 mr-1.5" />Put to a vote
      </AppButton>
    </div>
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
