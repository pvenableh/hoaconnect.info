<!--
  IdeasIdeaRow — one idea as a phone row in an <AppGroupedList as="ul">
  (docs/plan-ux-rollout.md W4.1): the title and one meta line (status as a dot,
  category, comments, who shared it), the row the link to the idea, and support
  as the trailing control (the heart and the count) so it stays one tap away.
  The desk keeps `IdeasIdeaCard`.
-->
<script setup lang="ts">
import type { Idea } from "#core/app/composables/useIdeas";
import { IDEA_STATUS_TEXT, IDEA_STATUS_TONE, SUPPORTABLE_STATUSES } from "#core/shared/ideas/status";

const props = defineProps<{
  idea: Idea;
  to: string;
  /** The caller may submit (an active member), so may support an idea that is not theirs. */
  canSubmit: boolean;
}>();
const emit = defineEmits<{ supportChanged: [state: { supported: boolean; supportCount: number }] }>();

// The same rule as IdeasIdeaCard: support while the idea is open and not yours.
const open = computed(() => SUPPORTABLE_STATUSES.includes(props.idea.status) && !props.idea.isHidden && !props.idea.mine);
const canSupport = computed(() => props.canSubmit && open.value && !props.idea.supported);
const canWithdraw = computed(() => open.value && props.idea.supported);

const meta = computed(() => {
  const i = props.idea;
  const parts = [i.categoryLabel, `${i.commentCount} ${i.commentCount === 1 ? "comment" : "comments"}`, i.mine ? "You" : i.authorLabel];
  if (i.isHidden) parts.push("Hidden");
  return parts.filter(Boolean).join(" · ");
});
</script>

<template>
  <li class="idea-row" data-record-row :data-idea="idea.id">
    <NuxtLink :to="to" class="idea-row__link ios-press">
      <span class="type-card block truncate t-text">{{ idea.title }}</span>
      <span class="idea-row__meta">
        <AppStatusDot :tone="IDEA_STATUS_TONE[idea.status]" :label="IDEA_STATUS_TEXT[idea.status]" />
        <span class="type-meta truncate">· {{ meta }}</span>
      </span>
    </NuxtLink>
    <IdeasIdeaSupportButton :idea="idea" :can-support="canSupport" :can-withdraw="canWithdraw" compact @changed="emit('supportChanged', $event)" />
  </li>
</template>

<style scoped>
.idea-row {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding-right: calc(var(--card-inset) + 0.125rem);
}
.idea-row__link {
  display: block;
  flex: 1;
  min-width: 0;
  padding: 0.75rem 0 0.75rem calc(var(--card-inset) + 0.375rem);
  color: inherit;
  text-decoration: none;
}
.idea-row__link:focus-visible {
  outline: 2px solid var(--theme-accent-primary);
  outline-offset: -2px;
}
.idea-row__meta {
  display: flex;
  align-items: center;
  gap: 0.25rem;
  min-width: 0;
}
</style>
