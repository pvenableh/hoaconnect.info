<script setup lang="ts">
/**
 * How many units have voted on an open ballot (docs/spec-decision-track.md,
 * slice 4). Turnout only: it is never given a count for an option, so it
 * cannot show one. The bar counts units; the sentence, on a weighted ballot,
 * also says the share of the vote.
 */
const props = defineProps<{ voted: number; eligible: number; sentence: string }>();
const width = computed(() => (props.eligible > 0 ? Math.min(100, (props.voted / props.eligible) * 100) : 0));
</script>

<template>
  <div class="space-y-2" data-testid="decision-turnout">
    <p class="text-sm t-text">
      <Icon name="lucide:users-round" class="size-4 mr-1 align-[-3px] t-text-muted" aria-hidden="true" />
      {{ sentence }}
    </p>
    <div
      class="h-2 rounded-full t-bg-subtle overflow-hidden"
      role="meter"
      aria-label="Units that have voted"
      aria-valuemin="0"
      :aria-valuemax="eligible"
      :aria-valuenow="voted"
      :aria-valuetext="sentence"
    >
      <div class="h-full bg-[var(--theme-accent-mark)] transition-all" :style="{ width: width + '%' }" />
    </div>
  </div>
</template>
