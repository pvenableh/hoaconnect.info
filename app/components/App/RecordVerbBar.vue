<!--
  AppRecordVerbBar — a phone record page's one verb, pinned above the tab bar
  (docs/plan-ux-rollout.md W5.4, 2.9 "Records"): the verb as the full-width
  filled button, the record's secondary verbs behind ⋯ beside it. Sticky in the
  page's flow, so it rides at the bottom while the record scrolls and never
  covers the last field. `AppSlideOverShell` draws it in page mode below 768 px
  from its `verb` and `more`; at the desk the same verbs sit in the header.
-->
<script setup lang="ts">
import type { HeaderMoreItem, RecordVerb } from "./header-types";

defineProps<{ verb?: RecordVerb | null; more?: HeaderMoreItem[] }>();
</script>

<template>
  <div v-if="verb || more?.length" class="app-record-verb-bar" data-testid="record-verb-bar">
    <AppButton
      v-if="verb"
      class="app-record-verb-bar__verb"
      :disabled="verb.disabled || verb.busy"
      :aria-busy="verb.busy || undefined"
      :data-testid="verb.testid ?? 'record-verb'"
      @click="verb.onSelect()"
    >
      <Icon v-if="verb.busy" name="lucide:loader-2" class="size-4 mr-1.5 animate-spin" aria-hidden="true" />
      <Icon v-else-if="verb.icon" :name="verb.icon" class="size-4 mr-1.5" aria-hidden="true" />
      {{ verb.label }}
    </AppButton>
    <AppHeaderMore v-if="more?.length" :items="more" all-widths />
  </div>
</template>

<style scoped>
.app-record-verb-bar {
  position: sticky;
  z-index: 5;
  bottom: calc(var(--app-dock-h, 5.5rem) + var(--float-gap) + var(--safe-bottom, 0px));
  display: flex;
  gap: 0.5rem;
  margin-top: 1.5rem;
  margin-inline: -0.75rem;
  padding: 0.5rem;
  border-radius: 1rem;
  background: var(--theme-bg-elevated);
  box-shadow: var(--card-shadow);
}
.app-record-verb-bar__verb {
  flex: 1 1 auto;
  min-height: 44px;
}
.app-record-verb-bar :deep([data-header-more]) {
  min-width: 44px;
  min-height: 44px;
}
@media (min-width: 768px) {
  .app-record-verb-bar {
    display: none;
  }
}
</style>
