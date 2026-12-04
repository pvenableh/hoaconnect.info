<script setup lang="ts">
/**
 * A page's decision block (docs/spec-pages.md, "The records" › decision): the
 * question, its options with their images, the status and closing date, and
 * a button to the decision's own page, where the vote is cast. Read-only here:
 * every field is what GET /api/org/polls/:id answers this viewer (the page
 * route resolved it), so results show only when that answer carries them.
 */
import type { ResolvedDecisionBlock } from "#core/server/utils/page-blocks";
import { deadlineWords } from "#core/shared/decisions/display";

const props = defineProps<{ block: ResolvedDecisionBlock }>();
const { buildOrgPath } = useOrgNavigation();

const d = computed(() => props.block.decision);
const isBallot = computed(() => d.value.kind === "ballot");
const closed = computed(() => d.value.status === "closed");
const when = (iso: string) => new Date(iso).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
const deadline = computed(() => deadlineWords(d.value, when));
const results = computed(() => (d.value.results.visible ? d.value.results : null));
const resultOf = (key: string) => results.value?.options?.find((o) => o.key === key) ?? null;
const chosenKeys = computed<string[]>(() => {
  const you = d.value.you;
  if (isBallot.value) return you.units.flatMap((u) => (u.vote ? [u.vote.optionId] : []));
  return you.mine?.optionIds ?? [];
});
const canVote = computed(() => d.value.you.canVote && d.value.status === "open");
const href = computed(() => buildOrgPath(`/polls/${d.value.id}`));
</script>

<template>
  <section class="space-y-4" :data-page-block="block.id" data-page-block-type="decision" :aria-labelledby="`page-block-${block.id}`">
    <div class="space-y-1">
      <p class="type-label t-text-muted">{{ isBallot ? "Ballot" : "Poll" }} · {{ deadline }}</p>
      <h2 :id="`page-block-${block.id}`" class="type-section t-text">{{ block.heading || d.title }}</h2>
      <p v-if="block.heading" class="type-card t-text">{{ d.title }}</p>
      <p v-if="d.description" class="text-sm t-text-secondary whitespace-pre-line">{{ d.description }}</p>
      <p v-if="closed && d.results.outcome" class="text-sm t-text font-medium">{{ d.results.outcome.sentence }}</p>
    </div>

    <div v-if="d.options.length" class="grid gap-4 md:grid-cols-2">
      <DecisionsDecisionOption
        v-for="(opt, i) in d.options"
        :key="opt.key"
        :option="opt"
        :index="i"
        :result="results ? resultOf(opt.key) : null"
        :weight-voted="results?.turnout.weightVoted ?? 0"
        :weighting="d.weighting"
        :kind="d.kind"
        :chosen="chosenKeys.includes(opt.key)"
        :votable="false"
        :busy="false"
        :multiple="d.allow_multiple"
      />
    </div>

    <div class="flex flex-wrap items-center justify-between gap-3">
      <p class="text-sm t-text-muted">{{ d.results.turnout.sentence }}</p>
      <AppButton :variant="canVote ? 'default' : 'outline'" as-child>
        <NuxtLink :to="href" data-testid="page-decision-open">
          <Icon :name="canVote ? 'lucide:vote' : 'lucide:arrow-right'" class="size-4 mr-1.5" aria-hidden="true" />
          {{ canVote ? (chosenKeys.length ? "Change your vote" : "Vote") : "Open the decision" }}
        </NuxtLink>
      </AppButton>
    </div>
  </section>
</template>
