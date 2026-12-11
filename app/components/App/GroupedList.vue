<!--
  AppGroupedList — a Grouped list (plan §3.5): many records of one kind on ONE
  surface, rows divided by hairlines, not a box per row. Put <AppGroupedRow>s (or
  your own rows) in the default slot. With `empty` it shows `empty*` through
  <AppEmptyState>, so a list is never a blank card.
-->
<script setup lang="ts">
withDefaults(defineProps<{
  /** The element: `dl` for a record's fields (<AppGroupedField>), `ul`/`ol` for rows that are list items. */
  as?: string;
  /** True when there are no rows: the empty state shows instead of the slot. */
  empty?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyIcon?: string;
}>(), { as: "div" });
</script>

<template>
  <component :is="as" class="grouped-list ios-card">
    <AppEmptyState
      v-if="empty"
      size="sm"
      :icon="emptyIcon ?? 'lucide:inbox'"
      :title="emptyTitle ?? 'Nothing here yet'"
      :description="emptyDescription"
    >
      <template #actions><slot name="empty-actions" /></template>
    </AppEmptyState>
    <slot v-else />
  </component>
</template>

<style scoped>
.grouped-list {
  overflow: hidden;
}
.grouped-list > :deep(* + *) {
  border-top: 0.5px solid color-mix(in srgb, var(--theme-border-primary) 70%, transparent);
}
</style>
