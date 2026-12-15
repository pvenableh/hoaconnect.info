<script setup lang="ts">
/**
 * One level of a paper's numbered items, and the levels under it (docs/plan-
 * meeting-papers.md §2). A semantic list; the label ("1.", "a.", "•") comes from
 * the shared numbering, the same rows the PDF draws, never a CSS counter.
 * Only MeetingPaperView uses it.
 */
import type { ItemBlock } from "#core/shared/meetings/paper/blocks";

defineProps<{
  items: readonly ItemBlock[];
  /** Item id → its label, from `paperRows`. */
  labels: ReadonlyMap<string, string>;
  /** Meeting id → the words of its link ("Minutes of Dec 10"): only meetings the viewer can open, with minutes posted. */
  minutesLinks?: Readonly<Record<string, string>>;
}>();
defineEmits<{ "open-minutes": [meetingId: string] }>();
</script>

<template>
  <ol class="paper-items" role="list">
    <li v-for="item in items" :key="item.id" class="paper-item" data-testid="paper-item">
      <div class="paper-item__row">
        <span class="paper-item__label t-text-secondary" data-testid="paper-item-label">{{ labels.get(item.id) }}</span>
        <div class="min-w-0 flex-1">
          <p class="paper-item__text t-text">{{ item.text }}</p>
          <p v-if="item.presenter || item.minutes" class="type-meta" data-testid="paper-item-meta">
            <span v-if="item.presenter">{{ item.presenter }}</span>
            <span v-if="item.presenter && item.minutes" aria-hidden="true"> · </span>
            <span v-if="item.minutes">{{ item.minutes }} min</span>
          </p>
          <p v-if="item.note" class="paper-item__note t-text-secondary text-sm" data-testid="paper-item-note">{{ item.note }}</p>
          <AppButton
            v-if="item.minutesMeeting && minutesLinks?.[item.minutesMeeting]"
            type="button"
            variant="ghost"
            size="sm"
            class="-ml-2"
            data-testid="paper-minutes-link"
            @click="$emit('open-minutes', item.minutesMeeting!)"
          >
            <Icon name="lucide:arrow-up-right" class="size-3.5" aria-hidden="true" />{{ minutesLinks[item.minutesMeeting] }}
          </AppButton>
        </div>
      </div>
      <MeetingPaperItems v-if="item.children.length" :items="item.children" :labels="labels" :minutes-links="minutesLinks" @open-minutes="$emit('open-minutes', $event)" />
    </li>
  </ol>
</template>

<style scoped>
.paper-items {
  list-style: none;
  margin: 0;
  padding: 0;
}
.paper-items .paper-items {
  padding-left: 1.5rem;
}
.paper-item {
  padding-top: 0.375rem;
}
.paper-item__row {
  display: flex;
  gap: 0.5rem;
}
.paper-item__label {
  flex: none;
  min-width: 1.5rem;
  font-variant-numeric: tabular-nums;
}
.paper-item__text {
  overflow-wrap: anywhere;
}
.paper-item__note {
  white-space: pre-line;
  overflow-wrap: anywhere;
}
</style>
