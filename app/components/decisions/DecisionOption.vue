<script setup lang="ts">
/**
 * One option on a decision's page (docs/spec-decisions.md, "Pages"): its
 * images (tap for the lightbox), summary, tags, cost with its note and PDF
 * attachments, its result when results are visible, and a Vote button that
 * asks the page to confirm. Files come through the asset proxy.
 */
import type { DecisionOptionOut } from "#core/shared/decisions/view";
import type { OptionTally } from "#core/shared/decisions/weighting";
import { costShareWords, type CostShare } from "#core/shared/decisions/cost-share";
import { costWords, sharePercent } from "#core/shared/decisions/display";
import { formatInterest } from "#core/shared/decisions/weighting";

const props = defineProps<{
  option: DecisionOptionOut;
  index: number;
  /** This option's count and weight, when results are visible. */
  result: OptionTally | null;
  weightVoted: number;
  weighting: string | null;
  kind: "poll" | "ballot";
  /** The caller's (or their unit's) current choice. */
  chosen: boolean;
  /** Show the Vote button. */
  votable: boolean;
  /** A vote is being saved: this one's when `saving`, else another option's. */
  busy: boolean;
  saving?: boolean;
  /** Whether a tap adds to a set of choices (multiple-choice poll). */
  multiple: boolean;
  /** An owner's part of a cost; null for anyone else. */
  costShare?: CostShare | null;
}>();
const emit = defineEmits<{ (e: "vote", key: string): void }>();

const lightbox = ref(false);
const shown = ref(0);
const openImage = (i: number) => {
  shown.value = i;
  lightbox.value = true;
};

const cost = computed(() => costWords(props.option));
const yours = computed(() => costShareWords(props.option, props.costShare));
const share = computed(() => (props.result ? sharePercent(props.result.weight, props.weightVoted) : 0));
const countWords = computed(() => {
  const r = props.result;
  if (!r) return "";
  const noun = props.kind === "ballot" ? (r.votes === 1 ? "unit" : "units") : r.votes === 1 ? "vote" : "votes";
  return props.weighting === "percentage" ? `${formatInterest(r.weight)} · ${r.votes} ${noun}` : `${r.votes} ${noun}`;
});
const voteLabel = computed(() => {
  if (props.multiple) return props.chosen ? "Remove my choice" : "Choose";
  if (props.chosen) return props.kind === "ballot" ? "Your unit's vote" : "Your vote";
  return "Vote for this";
});
</script>

<template>
  <article class="ios-card overflow-hidden" :class="{ 'decision-option--chosen': chosen }" :data-option="option.key">
    <div v-if="option.images.length" class="decision-option__images">
      <AppButton
        v-for="(img, i) in option.images.slice(0, 3)"
        :key="img.id"
        type="button"
        variant="ghost"
        class="decision-option__image"
        :class="{ 'decision-option__image--lead': i === 0 }"
        :aria-label="`Open image ${i + 1} of ${option.label}`"
        @click="openImage(i)"
      >
        <img
          :src="`${img.url}?width=${i === 0 ? 960 : 480}&fit=cover&height=${i === 0 ? 540 : 270}`"
          :alt="img.title || ''"
          class="size-full object-cover"
          loading="lazy"
          decoding="async"
        />
        <span v-if="i === 2 && option.images.length > 3" class="decision-option__more t-bg-subtle t-text opacity-90 type-section">+{{ option.images.length - 3 }}</span>
      </AppButton>
    </div>

    <div class="p-4 sm:p-5 space-y-3">
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0">
          <p class="type-label t-text-muted">Option {{ index + 1 }}</p>
          <h3 class="type-card t-text">{{ option.label }}</h3>
        </div>
        <span v-if="chosen" class="inline-flex items-center gap-1 rounded-md t-bg-accent/15 t-text-accent px-2 py-0.5 text-xs font-medium shrink-0">
          <Icon name="lucide:check" class="size-3.5" aria-hidden="true" />
          {{ kind === "ballot" ? "Your unit's vote" : "Your choice" }}
        </span>
      </div>

      <p v-if="option.summary" class="text-sm t-text-secondary whitespace-pre-line">{{ option.summary }}</p>

      <ul v-if="option.tags.length" class="flex flex-wrap gap-1.5" aria-label="Tags">
        <li v-for="tag in option.tags" :key="tag" class="rounded-md t-bg-subtle px-2.5 py-0.5 text-xs t-text-secondary">{{ tag }}</li>
      </ul>

      <p v-if="cost" class="text-sm t-text">
        <Icon name="lucide:receipt" class="size-4 mr-1 align-[-3px] t-text-muted" aria-hidden="true" />
        {{ cost }}
      </p>
      <p v-if="yours" class="text-sm t-text" data-testid="option-your-share">
        <strong class="font-semibold">{{ yours.amount }}</strong>
        <span class="block text-xs t-text-muted">{{ yours.how }}</span>
      </p>

      <ul v-if="option.attachments.length" class="space-y-1" aria-label="Attachments">
        <li v-for="file in option.attachments" :key="file.id">
          <a :href="file.url" target="_blank" rel="noopener" class="inline-flex items-center gap-1.5 text-sm t-accent-app underline">
            <Icon name="lucide:file-text" class="size-4" aria-hidden="true" />
            {{ file.title || file.filename || "Attachment" }}
          </a>
        </li>
      </ul>

      <div v-if="result" class="space-y-1" data-testid="option-result">
        <div class="flex items-center justify-between text-xs t-text-muted tabular-nums">
          <span>{{ countWords }}</span>
          <span class="font-semibold t-text">{{ share }}%</span>
        </div>
        <div class="h-2 rounded-full t-bg-subtle overflow-hidden" role="img" :aria-label="`${share}% of the vote`">
          <div class="h-full t-bg-accent transition-all" :style="{ width: share + '%' }" />
        </div>
      </div>

      <div v-if="votable" class="pt-1">
        <AppButton
          type="button"
          :variant="chosen ? 'outline' : 'default'"
          :saving="saving"
          :disabled="busy || (chosen && kind === 'ballot')"
          :data-testid="`vote-${option.key}`"
          @click="emit('vote', option.key)"
        >
          <Icon :name="chosen ? 'lucide:check-circle-2' : 'lucide:vote'" class="size-4 mr-1.5" />
          {{ voteLabel }}
        </AppButton>
      </div>

      <!-- The option's questions (DecisionsOptionQuestions), from the page. -->
      <slot />
    </div>

    <DecisionsImageLightbox v-if="option.images.length" v-model:open="lightbox" v-model:index="shown" :images="option.images" :title="option.label" />
  </article>
</template>

<style scoped>
.decision-option--chosen {
  box-shadow: inset 0 0 0 2px var(--theme-accent-primary);
}
.decision-option__images {
  display: grid;
  grid-template-columns: 2fr 1fr;
  grid-template-rows: 1fr 1fr;
  gap: 2px;
  aspect-ratio: 16 / 9;
}
.decision-option__images:has(> :only-child) {
  grid-template-columns: 1fr;
  grid-template-rows: 1fr;
}
.decision-option__images:has(> :nth-child(2):last-child) {
  grid-template-rows: 1fr;
}
.decision-option__image {
  position: relative;
  padding: 0;
  height: 100%;
  width: 100%;
  border-radius: 0;
  overflow: hidden;
}
.decision-option__image--lead {
  grid-row: span 2;
}
.decision-option__more {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 600;
}
</style>
