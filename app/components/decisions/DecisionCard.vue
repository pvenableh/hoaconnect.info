<script setup lang="ts">
/**
 * One decision on the Decisions list (docs/spec-decisions.md, "Pages"): kind,
 * deadline, cover, turnout and the caller's state ("Your unit voted for
 * Option 2", "Vote by Thu, Aug 7"). The whole card opens the decision; a
 * draft opens in the editor for whoever runs it.
 *
 * A decision waiting on the caller's vote shows `Vote` (docs/plan-ux-rollout.md
 * W1.5): a poll emits `vote` for the page to open the home's vote sheet; a
 * ballot is binding and voted on its page behind a confirm, so its `Vote`
 * opens the page. The title's link covers the card and the button sits above it.
 */
import type { Poll } from "#core/app/composables/usePolls";
import { awaitsYourVote, callerStateSentence, deadlineWords } from "#core/shared/decisions/display";

const props = defineProps<{ decision: Poll; to: string }>();
const emit = defineEmits<{ vote: [id: string] }>();

const when = (iso: string) => new Date(iso).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
const state = computed(() => callerStateSentence(props.decision, when));
const deadline = computed(() => deadlineWords(props.decision, when));
const isBallot = computed(() => props.decision.kind === "ballot");
const closed = computed(() => props.decision.status === "closed");
const draft = computed(() => props.decision.status === "draft");
const votable = computed(() => awaitsYourVote(props.decision));
</script>

<template>
  <article class="ios-card ios-press relative flex gap-4 p-4 sm:p-5" :data-decision="decision.id">
    <div class="decision-card__cover t-bg-subtle rounded-xl overflow-hidden shrink-0 flex items-center justify-center" :data-tone="decision.cover?.tone ?? undefined">
      <img v-if="decision.cover" :src="`${decision.cover.url}?width=240&height=240&fit=cover`" alt="" class="size-full object-cover" loading="lazy" decoding="async" />
      <Icon v-else :name="isBallot ? 'lucide:vote' : 'lucide:bar-chart-3'" class="size-6 t-text-muted" aria-hidden="true" />
    </div>
    <div class="min-w-0 flex-1 space-y-1">
      <p class="type-label t-text-muted">
        {{ isBallot ? "Ballot" : "Poll" }}<template v-if="draft"> · {{ decision.shared_at ? "Coming to a vote" : "Draft" }}</template><template v-else> · {{ deadline }}</template>
      </p>
      <h3 class="type-card t-text">
        <NuxtLink
          :to="to"
          class="after:absolute after:inset-0 after:rounded-[inherit] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring"
          data-testid="decision-card-link"
        >{{ decision.title }}</NuxtLink>
      </h3>
      <p v-if="decision.description" class="text-sm t-text-secondary line-clamp-2">{{ decision.description }}</p>
      <p v-if="closed && decision.results.outcome" class="text-sm t-text">{{ decision.results.outcome.sentence }}</p>
      <p class="text-xs t-text-muted">
        <span v-if="!draft">{{ decision.results.turnout.sentence }}</span>
        <span v-if="state" class="font-medium" :class="draft ? 't-text-muted' : 't-text-accent'"><template v-if="!draft"> · </template>{{ state }}</span>
      </p>
      <div v-if="votable" class="relative z-10 pt-2 w-fit">
        <AppButton v-if="isBallot" as-child size="sm" data-testid="decision-vote">
          <NuxtLink :to="to">Vote</NuxtLink>
        </AppButton>
        <AppButton v-else size="sm" data-testid="decision-vote" @click="emit('vote', decision.id)">Vote</AppButton>
      </div>
    </div>
    <Icon name="lucide:chevron-right" class="size-5 t-text-muted self-center shrink-0" aria-hidden="true" />
  </article>
</template>

<style scoped>
.decision-card__cover {
  width: 4.5rem;
  height: 4.5rem;
}
</style>
