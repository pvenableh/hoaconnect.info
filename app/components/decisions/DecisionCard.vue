<script setup lang="ts">
/**
 * One decision on the Decisions list (docs/spec-decisions.md, "Pages"): kind,
 * deadline, cover, turnout and the caller's state ("Your unit voted for
 * Option 2", "Vote by Thu, Aug 7"). The whole card opens the decision; a
 * draft opens in the editor for whoever runs it.
 */
import type { Poll } from "#core/app/composables/usePolls";
import { callerStateSentence, deadlineWords } from "#core/shared/decisions/display";

const props = defineProps<{ decision: Poll; to: string }>();

const when = (iso: string) => new Date(iso).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
const state = computed(() => callerStateSentence(props.decision, when));
const deadline = computed(() => deadlineWords(props.decision, when));
const isBallot = computed(() => props.decision.kind === "ballot");
const closed = computed(() => props.decision.status === "closed");
const draft = computed(() => props.decision.status === "draft");
</script>

<template>
  <NuxtLink :to="to" class="ios-card ios-press flex gap-4 p-4 sm:p-5" :data-decision="decision.id">
    <div class="decision-card__cover t-bg-subtle rounded-xl overflow-hidden shrink-0 flex items-center justify-center">
      <img v-if="decision.cover" :src="`${decision.cover.url}?width=240&height=240&fit=cover`" alt="" class="size-full object-cover" loading="lazy" decoding="async" />
      <Icon v-else :name="isBallot ? 'lucide:vote' : 'lucide:bar-chart-3'" class="size-6 t-text-muted" aria-hidden="true" />
    </div>
    <div class="min-w-0 flex-1 space-y-1">
      <p class="type-label t-text-muted">
        {{ isBallot ? "Ballot" : "Poll" }}<template v-if="draft"> · Draft</template><template v-else> · {{ deadline }}</template>
      </p>
      <h3 class="type-card t-text">{{ decision.title }}</h3>
      <p v-if="decision.description" class="text-sm t-text-secondary line-clamp-2">{{ decision.description }}</p>
      <p v-if="closed && decision.results.outcome" class="text-sm t-text">{{ decision.results.outcome.sentence }}</p>
      <p class="text-xs t-text-muted">
        <span v-if="!draft">{{ decision.results.turnout.sentence }}</span>
        <span v-if="state" class="font-medium" :class="draft ? 't-text-muted' : 't-text-accent'"><template v-if="!draft"> · </template>{{ state }}</span>
      </p>
    </div>
    <Icon name="lucide:chevron-right" class="size-5 t-text-muted self-center shrink-0" aria-hidden="true" />
  </NuxtLink>
</template>

<style scoped>
.decision-card__cover {
  width: 4.5rem;
  height: 4.5rem;
}
</style>
