<!--
  ModerationReportRow — one reported comment or idea on the Moderation page
  (docs/plan-ux-rollout.md 2.3, 2.9 and W6.3). The row opens the report's
  preview sheet; on phones a swipe right is Keep and a swipe left Hide, both
  also in the row's ⋯ (AppSwipeRow). From 768 px the row keeps its buttons
  beside the text, so nothing at the desk hides behind a tap. The verbs are
  the list's: this row only says which one was asked for.
-->
<script setup lang="ts">
import type { SwipeAction } from "#core/app/composables/useSwipeRow";

const props = defineProps<{
  /** The first line: the comment's words, or the idea's title. */
  title: string;
  /** Reason · who · age. */
  meta: string;
  /** Status words after the meta ("Hidden", "Dismissed"); none on an open report. */
  status?: string;
  /** A quote under the row at the desk (the comment), clamped. */
  quote?: string;
  leading?: SwipeAction[];
  trailing?: SwipeAction[];
  /** The desk's buttons, in order (the same verbs as the swipes). */
  buttons?: { label: string; variant: "ghost" | "outline" | "destructive"; run: () => void; testid?: string }[];
}>();
const emit = defineEmits<{ preview: [] }>();
</script>

<template>
  <AppSwipeRow as="li" :label="props.title" :leading="leading" :trailing="trailing" data-testid="moderation-row">
    <div class="flex min-h-[3.25rem] items-center gap-3 py-1 pl-1.5 pr-1">
      <!-- allow-raw-button: the row itself opens the report's preview sheet -->
      <!-- allow-shape: a full-row tap target, not a button shape -->
      <button
        type="button"
        class="min-w-0 flex-1 rounded-lg px-2.5 py-2 text-left ios-press"
        :aria-label="`Preview: ${title}`"
        data-testid="moderation-row-open"
        @click="emit('preview')"
      >
        <span class="type-card t-text block truncate">{{ title }}</span>
        <span class="type-meta block truncate">
          <Icon name="lucide:flag" class="mr-0.5 inline size-3 align-[-1px] text-destructive" aria-hidden="true" />{{ meta
          }}<template v-if="status"> · {{ status }}</template>
        </span>
        <span v-if="quote" class="type-meta mt-1 hidden md:line-clamp-2">{{ quote }}</span>
      </button>
      <div v-if="buttons?.length" class="hidden shrink-0 items-center gap-2 md:flex">
        <AppButton
          v-for="b in buttons"
          :key="b.label"
          :variant="b.variant"
          size="sm"
          :data-testid="b.testid"
          @click="b.run()"
        >{{ b.label }}</AppButton>
      </div>
    </div>
  </AppSwipeRow>
</template>
