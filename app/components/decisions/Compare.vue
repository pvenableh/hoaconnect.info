<script setup lang="ts">
/**
 * Two or three options next to each other: image, cost and tags
 * (docs/spec-decision-track.md, slice 4). With more than three, the reader
 * picks which. The columns share their rows, and on a phone they scroll
 * sideways. Nothing here votes or shows a count.
 */
import type { DecisionOptionOut } from "#core/shared/decisions/view";
import { costShareWords, type CostShare } from "#core/shared/decisions/cost-share";
import { COMPARE_MAX, toggleCompare } from "#core/shared/decisions/compare";
import { costWords } from "#core/shared/decisions/display";

const props = defineProps<{ options: readonly DecisionOptionOut[]; costShare?: CostShare | null }>();

const picked = ref<string[]>(props.options.slice(0, COMPARE_MAX).map((o) => o.key));
/** In ballot order, whatever order they were picked in. */
const shown = computed(() =>
  props.options
    .map((option, i) => ({ option, number: i + 1, cost: costWords(option), yours: costShareWords(option, props.costShare) }))
    .filter((c) => picked.value.includes(c.option.key))
);
</script>

<template>
  <div class="ios-card p-4 sm:p-5 space-y-3" data-testid="decision-compare">
    <div v-if="options.length > COMPARE_MAX" class="space-y-2">
      <p class="text-sm t-text-secondary">Pick two or three options to compare.</p>
      <div class="flex flex-wrap gap-2">
        <AppButton
          v-for="o in options"
          :key="o.key"
          type="button"
          size="sm"
          :variant="picked.includes(o.key) ? 'default' : 'outline'"
          :aria-pressed="picked.includes(o.key)"
          :data-testid="`compare-pick-${o.key}`"
          @click="picked = toggleCompare(picked, o.key)"
        >
          {{ o.label }}
        </AppButton>
      </div>
    </div>

    <div class="decision-compare" tabindex="0" role="group" aria-label="Options side by side">
      <section v-for="c in shown" :key="c.option.key" class="decision-compare__column" :data-compare="c.option.key">
        <div class="decision-compare__image rounded-xl overflow-hidden t-bg-subtle flex items-center justify-center">
          <img
            v-if="c.option.images[0]"
            :src="`${c.option.images[0].url}?width=640&height=480&fit=cover`"
            :alt="c.option.images[0].title || ''"
            class="size-full object-cover"
            loading="lazy"
            decoding="async"
          />
          <span v-else class="text-xs t-text-muted">No picture</span>
        </div>
        <div>
          <p class="type-label t-text-muted">Option {{ c.number }}</p>
          <h3 class="type-card t-text">{{ c.option.label }}</h3>
        </div>
        <div class="text-sm">
          <p class="t-text">{{ c.cost || "No cost given" }}</p>
          <p v-if="c.yours" class="mt-1 text-xs t-text-muted">{{ c.yours.amount }} (estimate)</p>
        </div>
        <ul v-if="c.option.tags.length" class="flex flex-wrap content-start gap-1.5" aria-label="Tags">
          <li v-for="tag in c.option.tags" :key="tag" class="rounded-md t-bg-subtle px-2.5 py-0.5 text-xs t-text-secondary">{{ tag }}</li>
        </ul>
        <span v-else />
      </section>
    </div>
  </div>
</template>

<style scoped>
.decision-compare {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(12rem, 1fr);
  grid-template-rows: repeat(4, auto);
  column-gap: 1rem;
  overflow-x: auto;
  scroll-snap-type: x proximity;
}
.decision-compare__column {
  display: grid;
  grid-row: span 4;
  grid-template-rows: subgrid;
  row-gap: 0.75rem;
  scroll-snap-align: start;
}
.decision-compare__image {
  aspect-ratio: 4 / 3;
}
</style>
